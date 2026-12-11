/**
 * 会话 Cookie 编解码（纯函数，便于单测）。
 *
 * 会话令牌放在 HttpOnly Cookie 里：前端 JS 读不到，XSS 无法直接窃取登录态；
 * 同时服务端仍保留 Authorization / x-jianwei-token 头路径，兼容微信小程序等
 * 无法携带 Cookie 的客户端（Cookie 与头鉴权并存，Cookie 是增量而非替换）。
 * Cookie 鉴权的写请求另由 authMiddleware 做同源校验，作为 CSRF 防线。
 */
export const SESSION_COOKIE_NAME = "jw_session";

export type SessionCookieOptions = {
  /** 是否只在 HTTPS 下回传（对外部署时为 true；本机 HTTP 调试为 false）。 */
  secure?: boolean;
  /** SameSite 策略；默认 Strict。 */
  sameSite?: "Strict" | "Lax";
  /** 有效期（秒）；缺省或 <=0 时留作会话级 Cookie。 */
  maxAgeSeconds?: number;
};

function cookieAttributes(options: SessionCookieOptions): string[] {
  const parts = ["Path=/", "HttpOnly", `SameSite=${options.sameSite || "Strict"}`];
  if (options.secure) parts.push("Secure");
  return parts;
}

/** 解析 Cookie 头中指定键的值（不存在返回空串）。 */
export function parseCookie(rawCookieHeader: string, name: string): string {
  for (const item of String(rawCookieHeader || "").split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) {
      const value = rest.join("=");
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return "";
}

/** 生成写入会话令牌的 Set-Cookie 值。 */
export function buildSessionCookie(token: string, options: SessionCookieOptions = {}): string {
  const parts = [`${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`, ...cookieAttributes(options)];
  if (options.maxAgeSeconds && options.maxAgeSeconds > 0) {
    parts.push(`Max-Age=${Math.floor(options.maxAgeSeconds)}`);
  }
  return parts.join("; ");
}

/** 生成登出/改密后立即失效会话的 Set-Cookie 值。 */
export function clearSessionCookie(options: SessionCookieOptions = {}): string {
  return [`${SESSION_COOKIE_NAME}=`, ...cookieAttributes(options), "Max-Age=0"].join("; ");
}

/** 由会话过期时间换算 Cookie 有效期（秒），下限 60 秒。 */
export function sessionCookieMaxAge(
  expiresAt?: string | number | null,
  fallbackSeconds = 30 * 24 * 3600
): number {
  const ts =
    typeof expiresAt === "number" ? expiresAt : expiresAt ? Date.parse(String(expiresAt)) : NaN;
  if (!Number.isFinite(ts)) return fallbackSeconds;
  return Math.max(60, Math.floor((ts - Date.now()) / 1000));
}
