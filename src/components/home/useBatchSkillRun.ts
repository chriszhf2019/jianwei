import { useCallback, useRef, useState } from 'react';
import type { NewsArticle } from '../../types';
import type { NewsSkill } from './HomeView';
import { apiFetch } from '../../utils/apiClient';

export interface BatchSkillRunState {
  running: boolean;
  done: number;
  total: number;
  failed: number;
  /** 非空表示批处理被中止：某条调用失败（额度用尽 / 未配置 Key / 生成失败），不硬闯后续条目。 */
  stoppedReason: string | null;
}

const IDLE: BatchSkillRunState = { running: false, done: 0, total: 0, failed: 0, stoppedReason: null };

/**
 * 「本页批量生成」：顺序复用既有单条技能端点（/api/skill/*，走既有配额与诚实空态）。
 * 任一条失败即停——常见原因是配额用尽或未配置 Key，继续只会逐条刷错误；
 * 已成功条目不重跑，再次点击会从未生成的条目继续。
 */
export function useBatchSkillRun(
  onRunSkill: ((skill: NewsSkill, article: NewsArticle) => Promise<NewsArticle | null>) | undefined,
  onItemStart?: (article: NewsArticle) => void,
  onItemEnd?: (article: NewsArticle) => void
) {
  const [state, setState] = useState<BatchSkillRunState>(IDLE);
  const runningRef = useRef(false);

  const runBatch = useCallback(
    async (skill: NewsSkill, targets: NewsArticle[]) => {
      if (!onRunSkill || runningRef.current || targets.length === 0) return;
      runningRef.current = true;
      const startedAt = Date.now();
      setState({ running: true, done: 0, total: targets.length, failed: 0, stoppedReason: null });
      let failed = 0;
      let succeeded = 0;
      let stoppedReason: string | null = null;
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        onItemStart?.(target);
        let ok = false;
        try {
          ok = (await onRunSkill(skill, target)) != null;
        } catch {
          ok = false;
        }
        onItemEnd?.(target);
        if (!ok) {
          failed += 1;
          stoppedReason = '第 ' + (i + 1) + ' 条生成失败，已停止';
          break;
        }
        succeeded += 1;
        setState((prev) => ({ ...prev, done: succeeded }));
      }
      setState({ running: false, done: succeeded, total: targets.length, failed, stoppedReason });
      runningRef.current = false;
      // 埋点：成功数、失败数与耗时，失败/中止原因同时上报（不阻塞界面）
      void apiFetch('/api/metrics/batch-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skill,
          total: targets.length,
          succeeded,
          failed,
          durationMs: Date.now() - startedAt,
          stoppedReason,
        }),
      }).catch(() => undefined);
    },
    [onRunSkill, onItemStart, onItemEnd]
  );

  return { batch: state, runBatch };
}
