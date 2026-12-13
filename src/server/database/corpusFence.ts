import { openDatabase } from "./connection";

/**
 * 语料写入闸门（corpus fence）。
 *
 * 要解决的问题在 2026-12-12 真实发生过一次：`persistArticlesToDatabase` 刻意只写不删
 * （见 articles.ts 里 2026-11-24 那段注释），而 `openDatabase()` 每次调用都新开再关闭连接，
 * 所以一个长期运行的服务**不会出现在 lsof 的文件句柄里**。当天一次 6626 → 1247 的语料清理，
 * 被一个 11-29 启动、内存里仍是旧语料的服务在下一次落盘时静默写回 5015 篇，日志里一个字都没有。
 *
 * 闸门不试图阻止外部修改库——那是正当操作（清理、迁移、演练）。它做的是让「谁最后写过」
 * 变成一个可比较的数字：内存视图带着它加载时的修订号，落盘前必须证明库里的修订号没变过；
 * 变过就拒写并挂出过期状态，而不是把旧视图盖回去。
 *
 * 修订号存在 app_settings 里（key/value 表，已有），不新建表、不动 schema。
 */

export const FENCE_KEY = "corpus_fence";

export type { CorpusFence, CorpusStaleness } from "../../shared/corpusFence";
import type { CorpusFence } from "../../shared/corpusFence";

/** 解析存储值。任何异常都返回 null（视为「没有闸门」），因为闸门缺失时不应阻断写入。 */
export function parseFence(raw: unknown): CorpusFence | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed: any = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const revision = Number(parsed.revision);
  if (!Number.isFinite(revision) || revision < 0) return null;
  const articles = Number(parsed.articles);
  return {
    revision: Math.floor(revision),
    writer: typeof parsed.writer === "string" ? parsed.writer : "unknown",
    at: typeof parsed.at === "string" ? parsed.at : "",
    articles: Number.isFinite(articles) ? Math.floor(articles) : 0,
  };
}

function readRow(db: any): CorpusFence | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(FENCE_KEY) as
    | { value: string }
    | undefined;
  return row ? parseFence(row.value) : null;
}

/** 只读当前闸门；库不可用时返回 null（调用方按「无闸门」放行）。 */
export function readCorpusFence(): CorpusFence | null {
  let db: any;
  try {
    db = openDatabase();
  } catch {
    return null;
  }
  try {
    return readRow(db);
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      /* 关闭失败不影响结果 */
    }
  }
}

export interface FenceClaim {
  ok: boolean;
  /** 抢占失败时，库里实际的闸门状态 */
  current: CorpusFence | null;
  /** 库里原本没有闸门行（首次运行） */
  firstRun: boolean;
}

/**
 * 一个事务内完成「校验 expected → 写入 next」。
 * expected 与库内修订号不一致时不写，返回 current，调用方据此判定自己已经过期。
 * 库内没有闸门行时视为放行（首次建立基线）。
 */
export function claimFenceOn(db: any, expected: number, next: CorpusFence): FenceClaim {
  const current = readRow(db);
  if (current && current.revision !== expected) {
    return { ok: false, current, firstRun: false };
  }
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(FENCE_KEY, JSON.stringify(next), next.at);
  return { ok: true, current, firstRun: !current };
}

/** 服务端落盘前调用：开一次库、抢一次闸门。 */
export function claimCorpusFence(expected: number, next: Omit<CorpusFence, "revision"> & { revision: number }): FenceClaim {
  let db: any;
  try {
    db = openDatabase();
  } catch (error: any) {
    // 库都打不开时不额外阻断——persistCorpus 自己的 try/catch 会处理写入失败。
    return { ok: true, current: null, firstRun: false };
  }
  try {
    return claimFenceOn(db, expected, next);
  } catch {
    return { ok: true, current: null, firstRun: false };
  } finally {
    try {
      db.close();
    } catch {
      /* 同上 */
    }
  }
}

/**
 * 库外工具（清理脚本、迁移脚本）改完语料后调用：把修订号推进一格并署名。
 * 返回的 revision 即「现在谁拥有下一次写入」。
 */
export function bumpCorpusFence(writer: string, articles: number): CorpusFence {
  const at = new Date().toISOString();
  const previous = readCorpusFence();
  const next: CorpusFence = {
    revision: (previous?.revision ?? 0) + 1,
    writer,
    at,
    articles,
  };
  let db: any;
  try {
    db = openDatabase();
  } catch {
    return next;
  }
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(FENCE_KEY, JSON.stringify(next), at);
  } catch {
    /* 推进失败只降级为「外部修改未被感知」，不影响已完成的清理 */
  } finally {
    try {
      db.close();
    } catch {
      /* 忽略 */
    }
  }
  return next;
}
