import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import dotenv from "dotenv";
import {
  DEFAULT_NEWS_FEED_URLS,
  LEGACY_DEFAULT_NEWS_FEED_URLS,
  SOURCE_CATALOG_VERSION,
} from "../data/sourceCatalog";

dotenv.config();

export type AIChoice = "auto" | "gemini" | "deepseek";

/**
 * API Key 落盘策略：
 * - `encrypted`：配置了 JIANWEI_SECRET，Key 以 AES-256-GCM 加密落盘；
 * - `memory-only`：未配置 JIANWEI_SECRET，Key 只驻留内存，任何情况下都不写入明文。
 */
export type SecretStorageMode = "encrypted" | "memory-only";

export interface RuntimeSettings {
  aiChoice: AIChoice;
  geminiApiKey: string;
  deepseekApiKey: string;
  deepseekBaseUrl: string;
  geminiModel: string;
  deepseekModel: string;
  feeds: string[];
  feedCatalogVersion: number;
  userName: string;
  sectorOverrides: Record<string, { keywords: string[] }>;
}

export const NO_PERSIST = process.env.JIANWEI_NO_SETTINGS === "1";
export const SETTINGS_FILE = path.join(process.cwd(), "data", "settings.json");
const ENCRYPTION_SECRET = process.env.JIANWEI_SECRET || "";

function encryptWith(value: string, secret: string): string | null {
  if (!value || !secret) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", crypto.createHash("sha256").update(secret).digest(), iv);
  const enc = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

function encryptValue(value: string): string | null {
  return encryptWith(value, ENCRYPTION_SECRET);
}

function decryptValue(payload: string): string {
  if (!payload.startsWith("v1:")) return payload;
  if (!ENCRYPTION_SECRET) return "";
  const [, ivB64, tagB64, dataB64] = payload.split(":");
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      crypto.createHash("sha256").update(ENCRYPTION_SECRET).digest(),
      Buffer.from(ivB64, "base64")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function encryptedFieldName(name: string): string {
  return `${name}Encrypted`;
}

function defaultSettings(): RuntimeSettings {
  const envFeeds = (process.env.NEWS_FEED_URLS || "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return {
    aiChoice: (process.env.AI_PROVIDER as AIChoice | undefined) || "auto",
    geminiApiKey:
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"
        ? process.env.GEMINI_API_KEY
        : "",
    deepseekApiKey: process.env.DEEPSEEK_API_KEY || "",
    deepseekBaseUrl: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
    geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    deepseekModel: process.env.DEEPSEEK_MODEL || "deepseek-chat",
    feeds: envFeeds.length > 0 ? envFeeds : [...DEFAULT_NEWS_FEED_URLS],
    feedCatalogVersion: SOURCE_CATALOG_VERSION,
    userName: "",
    sectorOverrides: {},
  };
}

function loadSettings(): RuntimeSettings {
  const base = defaultSettings();
  if (NO_PERSIST) {
    return { ...base, aiChoice: "auto", geminiApiKey: "", deepseekApiKey: "", feeds: [] };
  }
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8")) as Partial<RuntimeSettings> & Record<string, unknown>;
      const hasEncryptedKeys = Boolean(
        raw[encryptedFieldName("geminiApiKey")] || raw[encryptedFieldName("deepseekApiKey")]
      );
      if (hasEncryptedKeys && !ENCRYPTION_SECRET) {
        console.warn(
          "data/settings.json 内的 API Key 是加密存储的，但当前未配置 JIANWEI_SECRET，无法解密，已按未配置处理。"
        );
      }
      const rawFeeds = Array.isArray(raw?.feeds)
        ? raw.feeds.map((item) => String(item || "").trim()).filter(Boolean)
        : base.feeds;
      const legacyDefaults =
        rawFeeds.length === LEGACY_DEFAULT_NEWS_FEED_URLS.length &&
        LEGACY_DEFAULT_NEWS_FEED_URLS.every((url) => rawFeeds.includes(url));
      const shouldUpgradeFeedCatalog =
        Number(raw.feedCatalogVersion || 1) < SOURCE_CATALOG_VERSION && legacyDefaults;
      return {
        ...base,
        ...raw,
        geminiApiKey: ENCRYPTION_SECRET
          ? decryptValue(String(raw[encryptedFieldName("geminiApiKey")] || raw.geminiApiKey || ""))
          : String(raw.geminiApiKey || ""),
        deepseekApiKey: ENCRYPTION_SECRET
          ? decryptValue(String(raw[encryptedFieldName("deepseekApiKey")] || raw.deepseekApiKey || ""))
          : String(raw.deepseekApiKey || ""),
        feeds: shouldUpgradeFeedCatalog ? [...DEFAULT_NEWS_FEED_URLS] : rawFeeds,
        feedCatalogVersion: SOURCE_CATALOG_VERSION,
        sectorOverrides:
          raw?.sectorOverrides && typeof raw.sectorOverrides === "object"
            ? raw.sectorOverrides
            : {},
      };
    }
  } catch (e) {
    console.error("settings file unreadable, using defaults:", e);
  }
  return base;
}

export const settings: RuntimeSettings = loadSettings();

export function secretStorageMode(): SecretStorageMode {
  return ENCRYPTION_SECRET ? "encrypted" : "memory-only";
}

/**
 * 构造落盘载荷。安全约束：**永不包含明文 API Key**。
 * - 有加密密钥 → 写入 `*Encrypted` 字段；
 * - 无加密密钥 → 直接剔除密钥字段（只保留在内存），顺带清掉历史遗留的明文字段。
 * 作为纯函数导出，便于单测直接验证“落盘内容不含明文”。
 */
export function buildPersistedPayload(
  source: RuntimeSettings = settings,
  secret: string = ENCRYPTION_SECRET
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...source };
  delete payload.geminiApiKey;
  delete payload.deepseekApiKey;
  if (secret) {
    payload[encryptedFieldName("geminiApiKey")] = encryptWith(source.geminiApiKey, secret) || "";
    payload[encryptedFieldName("deepseekApiKey")] = encryptWith(source.deepseekApiKey, secret) || "";
  }
  return payload;
}

/**
 * 落盘设置。返回 `secretsPersisted` 表示“内存中的 API Key 是否会随重启保留”：
 * 只有在配置了 JIANWEI_SECRET（加密落盘）时才为 true。
 */
export function persistSettings(): { secretsPersisted: boolean } {
  if (NO_PERSIST) return { secretsPersisted: false };
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    const payload = buildPersistedPayload();
    const secretsPersisted = !!ENCRYPTION_SECRET;
    if (!secretsPersisted && (settings.geminiApiKey || settings.deepseekApiKey)) {
      console.warn(
        "JIANWEI_SECRET 未配置：API Key 不会写入 data/settings.json，重启后需重新填写。" +
          " 配置 JIANWEI_SECRET（建议 ≥32 位随机串）即可加密保存。"
      );
    }
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(payload, null, 2), "utf-8");
    try {
      fs.chmodSync(SETTINGS_FILE, 0o600);
    } catch {
      /* 某些文件系统不支持 POSIX 权限。 */
    }
    return { secretsPersisted };
  } catch (e) {
    console.error("failed to persist settings:", e);
    return { secretsPersisted: false };
  }
}

export function encryptionConfigured(): boolean {
  return !!ENCRYPTION_SECRET;
}

if (ENCRYPTION_SECRET) {
  // 启动时自动迁移：旧的明文 Key 文件会在下次落盘时转为加密字段。
  persistSettings();
}

export function feedUrls(): string[] {
  return settings.feeds;
}
