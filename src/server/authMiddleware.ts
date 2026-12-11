import crypto from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import { consumeGuestDeepRead, resolveUserSession } from "./database";
import { NO_PERSIST } from "./settings";
import { SESSION_COOKIE_NAME, parseCookie } from "./sessionCookie";
import { consumeGuestIpDeepRead } from "../utils/guestQuota";
import type { RequestAuth } from "./routes/authRoutes";

export type AuthConfig = {
  authToken: string;
  authEnabled: boolean;
};

const GUEST_DEEP_READ_LIMIT = Math.max(1, Math.min(20, Number(process.env.GUEST_DEEP_READ_LIMIT || 1)));
const GUEST_COOKIE_NAME = "jw_guest_id";

/**
 * 游客深度解读的按 IP 配额。
 *
 * 游客身份来自客户端自报的 `x-jianwei-guest-id`（微信小程序没有 Cookie），
 * 只要换一个 guest_xxx 就重新获得一次深度解读——单靠 guest id 记不了账，
 * 任何人不注册也能无限调用付费 AI 接口。这里再按真实客户端 IP 记一层，
 * 默认 24 小时 20 次，超出要求注册。IP 来自反向代理还原（trust proxy），
 * 若进程前面没有代理则退化为本机地址，仅作兜底。
 */
const GUEST_DEEP_READ_IP_LIMIT = Math.max(1, Number(process.env.GUEST_DEEP_READ_IP_LIMIT || 20));
const GUEST_DEEP_READ_IP_WINDOW_MS = 24 * 60 * 60 * 1000;

export function safeTokenEqual(received: string, expected: string): boolean {
  if (!received || !expected) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function cookieValue(req: Request, name: string): string {
  return parseCookie(String(req.header("cookie") || ""), name);
}

function ensureGuestId(req: Request, res: Response): string {
  const headerGuestId = String(req.header("x-jianwei-guest-id") || "").trim();
  if (/^guest_[a-f0-9]{24}$/.test(headerGuestId)) {
    res.setHeader("x-jianwei-guest-id", headerGuestId);
    return headerGuestId;
  }
  const existing = cookieValue(req, GUEST_COOKIE_NAME);
  if (/^guest_[a-f0-9]{24}$/.test(existing)) {
    res.setHeader("x-jianwei-guest-id", existing);
    return existing;
  }
  const guestId = `guest_${crypto.randomBytes(12).toString("hex")}`;
  res.append(
    "Set-Cookie",
    `${GUEST_COOKIE_NAME}=${encodeURIComponent(guestId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
  );
  res.setHeader("x-jianwei-guest-id", guestId);
  return guestId;
}

function isGuestReadRoute(pathname: string): boolean {
  // 游客可读的情报浏览接口：首页/情报中心背景拉取不应 401 弹注册门。
  return (
    pathname === "/corpus" ||
    pathname === "/snapshot" ||
    pathname === "/auth/me" ||
    pathname === "/preferences" ||
    pathname === "/decision-cases" ||
    pathname === "/causal-feedback" ||
    pathname === "/predictions" ||
    pathname === "/syndication/graph" ||
    pathname === "/source/archive" ||
    pathname === "/entities" ||
    pathname.startsWith("/entities/") ||
    pathname === "/conflicts" ||
    pathname === "/regions/status" ||
    pathname === "/evaluation/summary" ||
    pathname === "/ranking-weights" ||
    pathname === "/trend-comparison" ||
    pathname === "/events" ||
    pathname.startsWith("/events/") ||
    pathname === "/processing/summary" ||
    pathname === "/processing/queue" ||
    pathname.startsWith("/processing/article/") ||
    pathname.startsWith("/predictions/")
  );
}

/** 游客可写的轻量埋点 / 只读派生接口（不消耗深度额度，失败不弹注册门）。 */
function isGuestSoftWriteRoute(pathname: string): boolean {
  return (
    pathname === "/activity/log" ||
    pathname === "/sentiment/classify" ||
    pathname === "/article-timeline" ||
    pathname === "/feeds/ping" ||
    pathname === "/feeds/diagnose-contract"
  );
}

/** 「大白话」等轻量试读：不消耗游客唯一深度解读额度。 */
export function isGuestLightSkillRoute(pathname: string): boolean {
  return pathname === "/skill/plain";
}

export function isGuestDeepRoute(pathname: string): boolean {
  if (isGuestLightSkillRoute(pathname)) return false;
  return (
    pathname === "/enrich" ||
    pathname.startsWith("/skill/") ||
    pathname === "/analyze" ||
    pathname === "/fetch-article" ||
    pathname === "/ask-nuance" ||
    pathname === "/strategic-advisor" ||
    pathname === "/predict" ||
    pathname === "/source/inspect" ||
    pathname === "/source/reextract-evidence" ||
    pathname === "/region/interpret" ||
    pathname === "/intelligence/frequency"
  );
}

/** 会话令牌的来源：Header（浏览器外的客户端）还是 HttpOnly Cookie（浏览器）。 */
export type AuthSource = "header" | "cookie" | "none";

/** 提取请求里三种承载方式的令牌：Authorization、x-jianwei-token、会话 Cookie。 */
function presentedTokens(req: Request): { bearer: string; header: string; cookie: string } {
  return {
    bearer: (req.header("authorization") || "").replace(/^Bearer\s+/i, "").trim(),
    header: String(req.header("x-jianwei-token") || "").trim(),
    cookie: cookieValue(req, SESSION_COOKIE_NAME),
  };
}

/** 按优先级列出请求携带的会话令牌（Header 优先于 Cookie）。 */
export function authTokenCandidates(req: Request): Array<{ token: string; source: AuthSource }> {
  const { bearer, header, cookie } = presentedTokens(req);
  const candidates: Array<{ token: string; source: AuthSource }> = [];
  for (const token of [bearer, header]) {
    if (token) candidates.push({ token, source: "header" });
  }
  if (cookie) candidates.push({ token: cookie, source: "cookie" });
  return candidates;
}

/**
 * 解析请求身份，并标注令牌来源。
 * 来源为 cookie 时，中间件会对写请求追加同源校验（CSRF 防线）。
 */
export function resolveRequestAuth(
  req: Request,
  authToken: string
): { auth: RequestAuth | null; source: AuthSource } {
  const { bearer, header } = presentedTokens(req);
  const fromHeader = bearer || header;
  if (safeTokenEqual(fromHeader, authToken)) {
    return {
      source: "header",
      auth: {
        userId: "legacy-token",
        username: "token-admin",
        role: "admin",
        legacyToken: true,
        mustChangePassword: false,
      },
    };
  }
  // 头优先于 Cookie：小程序等客户端只能带头，且头鉴权不受 CSRF 影响。
  for (const { token, source } of authTokenCandidates(req)) {
    if (!token.startsWith("jw_")) continue;
    const user = resolveUserSession(token);
    if (!user) continue;
    return {
      source,
      auth: {
        userId: user.id,
        username: user.username,
        role: user.role,
        legacyToken: false,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }
  return { source: "none", auth: null };
}

/** 兼容既有调用点（healthRoutes 等）只要身份的用法。 */
export function requestAuth(req: Request, authToken: string): RequestAuth | null {
  return resolveRequestAuth(req, authToken).auth;
}

export function isStateChangingMethod(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(String(method || "").toUpperCase());
}

/**
 * 是否为跨站请求（CSRF 探测）。
 * 浏览器一定会在跨站写请求上带 Origin，因此「带 Origin 且与 Host 不同源」
 * 或「Sec-Fetch-Site: cross-site」即判定为跨站；非浏览器客户端（无 Origin）不受影响。
 */
export function isCrossSiteRequest(req: Request): boolean {
  const fetchSite = String(req.header("sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite === "cross-site") return true;
  const origin = String(req.header("origin") || "").trim();
  if (!origin) return false;
  if (origin === "null") return true;
  try {
    return new URL(origin).host !== String(req.header("host") || "");
  } catch {
    return true;
  }
}

/** 挂载 /api 鉴权、游客限流与角色门禁。 */
export function mountAuthMiddleware(app: Express, config: AuthConfig): void {
  const { authToken, authEnabled } = config;

  app.use("/api", (req, res, next) => {
    if (req.path === "/health" || req.path === "/auth/login" || req.path === "/auth/register") {
      return next();
    }
    if (!authEnabled) {
      (req as any).auth = {
        userId: "local",
        username: "local",
        role: "admin",
        legacyToken: false,
        mustChangePassword: false,
      } satisfies RequestAuth;
      return next();
    }
    const { auth, source } = resolveRequestAuth(req, authToken);
    // Cookie 承载的登录态会被浏览器自动附带，因此写请求必须来自同源，防止 CSRF。
    if (source === "cookie" && isStateChangingMethod(req.method) && isCrossSiteRequest(req)) {
      return res.status(403).json({
        error: "csrf_origin_mismatch",
        message: "跨站请求被拒绝，请从见微站点内发起该操作。",
      });
    }
    if (!auth) {
      const guestId = ensureGuestId(req, res);
      const guestAuth: RequestAuth = {
        userId: `guest:${guestId}`,
        username: "guest",
        role: "viewer",
        legacyToken: false,
        mustChangePassword: false,
        isGuest: true,
        guestId,
      };
      (req as any).auth = guestAuth;
      if (["GET", "HEAD", "OPTIONS"].includes(req.method) && isGuestReadRoute(req.path)) {
        return next();
      }
      if (req.method === "POST" && isGuestLightSkillRoute(req.path)) {
        return next();
      }
      if (req.method === "POST" && isGuestSoftWriteRoute(req.path)) {
        return next();
      }
      if (req.method === "POST" && req.path === "/wechat/reminders/subscribe") {
        return next();
      }
      if (req.method === "POST" && isGuestDeepRoute(req.path)) {
        if (
          !consumeGuestIpDeepRead(
            String(req.ip || req.socket?.remoteAddress || ""),
            GUEST_DEEP_READ_IP_LIMIT,
            GUEST_DEEP_READ_IP_WINDOW_MS
          )
        ) {
          return res.status(403).json({
            error: "guest_deep_read_ip_limit",
            message: "当前网络的游客深度解读次数已达上限，请注册并等待管理员审批。",
          });
        }
        const usage = NO_PERSIST
          ? { allowed: true, deepReads: 1, remaining: 0 }
          : consumeGuestDeepRead(guestId, GUEST_DEEP_READ_LIMIT);
        if (!usage.allowed) {
          return res.status(403).json({
            error: "guest_deep_read_limit",
            message: "游客只能使用一次深度解读，请注册并等待管理员审批。",
          });
        }
        return next();
      }
      return res.status(401).json({
        error: "registration_required",
        message: "该功能需要注册并完成审批。",
      });
    }
    (req as any).auth = auth;
    const passwordChangeAllowed =
      req.path === "/auth/me" ||
      req.path === "/auth/logout" ||
      req.path === "/auth/change-password";
    if (auth.mustChangePassword && !passwordChangeAllowed) {
      return res.status(403).json({ error: "password_change_required" });
    }
    const adminOnly =
      req.path.startsWith("/admin") ||
      req.path.startsWith("/users") ||
      (req.path === "/settings" && req.method !== "GET");
    if (adminOnly && auth.role !== "admin") {
      return res.status(403).json({ error: "forbidden: admin role required" });
    }
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !req.path.startsWith("/auth/") &&
      req.path !== "/preferences" &&
      req.path !== "/causal-feedback" &&
      req.path !== "/feedback" &&
      !req.path.startsWith("/wechat/reminders") &&
      auth.role === "viewer"
    ) {
      return res.status(403).json({ error: "forbidden: editor role required" });
    }
    next();
  });
}

/**
 * 未配置访问令牌时：破坏性端点仅允许本机回环访问，
 * 防止局域网/公网误删语料或外发 Key。
 */
export function mountDestructiveLocalOnlyGuard(app: Express, authEnabled: boolean): void {
  if (authEnabled) return;

  const DESTRUCTIVE_ROUTES: Array<{ method: string; path: string }> = [
    { method: "POST", path: "/settings" },
    { method: "POST", path: "/admin/reset" },
    { method: "POST", path: "/admin/backups" },
    { method: "POST", path: "/admin/backups/restore" },
    { method: "POST", path: "/feeds/ingest" },
    { method: "POST", path: "/source/inspect" },
    { method: "POST", path: "/source/reextract-evidence" },
    { method: "POST", path: "/evaluation/import" },
    { method: "POST", path: "/evaluation/freeze" },
  ];

  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    const isDestructive = DESTRUCTIVE_ROUTES.some(
      (r) => r.method === req.method.toUpperCase() && r.path === req.path
    );
    if (!isDestructive) return next();
    const ip = String(req.ip || "").replace(/^::ffff:/, "");
    if (ip === "::1" || ip === "localhost" || ip.startsWith("127.")) return next();
    res.status(403).json({
      error: "forbidden: destructive endpoint is local-only unless JIANWEI_AUTH_TOKEN is set",
    });
  });
}
