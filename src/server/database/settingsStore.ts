/**
 * 运行时配置存储：目前用于首页「每日重点」排序权重。
 * 代码默认值仍是唯一基线；后台保存的值只覆盖实际生效口径，可随时重置。
 */
import { NO_PERSIST } from "../settings";
import {
  DEFAULT_DAILY_RANKING_WEIGHTS,
  sanitizeDailyRankingWeights,
  type DailyRankingWeights,
} from "../../utils/rankingWeights";
import { openDatabase } from "./connection";

const RANKING_WEIGHTS_KEY = "daily_ranking_weights";

// 非持久化模式（演示/测试）下只在内存生效
let memoryWeights: DailyRankingWeights | null = null;

export function getRuntimeRankingWeights(): {
  weights: DailyRankingWeights;
  updatedAt: string | null;
  isDefault: boolean;
} {
  if (NO_PERSIST) {
    return {
      weights: memoryWeights || DEFAULT_DAILY_RANKING_WEIGHTS,
      updatedAt: null,
      isDefault: !memoryWeights,
    };
  }
  const db = openDatabase();
  try {
    const row = db
      .prepare("SELECT value, updated_at FROM app_settings WHERE key = ?")
      .get(RANKING_WEIGHTS_KEY) as { value: string; updated_at: string } | undefined;
    if (!row) {
      return { weights: DEFAULT_DAILY_RANKING_WEIGHTS, updatedAt: null, isDefault: true };
    }
    try {
      return {
        weights: sanitizeDailyRankingWeights(JSON.parse(row.value)),
        updatedAt: row.updated_at || null,
        isDefault: false,
      };
    } catch {
      return { weights: DEFAULT_DAILY_RANKING_WEIGHTS, updatedAt: row.updated_at || null, isDefault: true };
    }
  } finally {
    db.close();
  }
}

export function saveRuntimeRankingWeights(input: unknown): DailyRankingWeights {
  const weights = sanitizeDailyRankingWeights(input);
  if (NO_PERSIST) {
    memoryWeights = weights;
    return weights;
  }
  const db = openDatabase();
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(RANKING_WEIGHTS_KEY, JSON.stringify(weights), new Date().toISOString());
    return weights;
  } finally {
    db.close();
  }
}

export function resetRuntimeRankingWeights(): DailyRankingWeights {
  if (NO_PERSIST) {
    memoryWeights = null;
    return DEFAULT_DAILY_RANKING_WEIGHTS;
  }
  const db = openDatabase();
  try {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(RANKING_WEIGHTS_KEY);
    return DEFAULT_DAILY_RANKING_WEIGHTS;
  } finally {
    db.close();
  }
}
