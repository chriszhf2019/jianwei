import type { Express, Request, Response } from 'express';
import { serverCorpus } from '../corpus';
import { serverDetectSectors, serverSectorList } from '../sectors';
import { taskQueue } from '../taskQueue';
import { articleEventMap } from '../database/events';
import { parseArticleDate } from '../../utils/articleTime';

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

export function registerAnalysisRoutes(app: Express, applyRateLimit: RateLimiter): void {
  // —— 异步任务查询端点 ——
  app.get('/api/tasks', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, tasks: taskQueue.listTasks() });
  });

  app.get('/api/tasks/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const task = taskQueue.getTask(String(req.params.id));
    if (!task) return res.status(404).json({ error: 'task_not_found' });
    res.json({ ok: true, task });
  });

  // —— 宏观趋势对比研判 (Trend Comparison) ——
  // 词频统计只在服务端基于 serverCorpus 计算；客户端只发窗口请求，不上传语料。
  app.get('/api/trend-comparison', applyRateLimit, async (_req, res) => {
    try {
      const articles = serverCorpus;
      const now = Date.now();
      const ONE_DAY = 24 * 3600 * 1000;
      const THREE_DAYS = 3 * ONE_DAY;
      const THIRTY_DAYS = 30 * ONE_DAY;

      let todayTotal = 0;
      let last3DaysTotal = 0;
      let last30DaysTotal = 0;

      // 按时间窗口切分
      const wordCountsToday = new Map<string, number>();
      const wordCounts3d = new Map<string, number>();
      const wordCounts30d = new Map<string, number>();
      // 独立事件口径：同一个赛道下有多少个不同的事件（同一事件多篇报道只算一个）。
      const eventsToday = new Map<string, Set<string>>();
      const events3d = new Map<string, Set<string>>();
      const articleEvents = articleEventMap();

      const rememberEvent = (map: Map<string, Set<string>>, sector: string, articleId: string) => {
        const eventId = articleEvents.get(String(articleId));
        if (!eventId) return;
        const set = map.get(sector);
        if (set) set.add(eventId);
        else map.set(sector, new Set([eventId]));
      };

      for (const article of articles) {
        const time = parseArticleDate(article.publishedAt) || now;
        const diff = now - time;
        if (diff <= ONE_DAY) todayTotal++;
        if (diff <= THREE_DAYS) last3DaysTotal++;
        if (diff <= THIRTY_DAYS) last30DaysTotal++;

        const sectors = serverDetectSectors(article);

        for (const s of sectors) {
          if (diff <= ONE_DAY) {
            wordCountsToday.set(s, (wordCountsToday.get(s) || 0) + 1);
            rememberEvent(eventsToday, s, article.id);
          }
          if (diff <= THREE_DAYS) {
            wordCounts3d.set(s, (wordCounts3d.get(s) || 0) + 1);
            rememberEvent(events3d, s, article.id);
          }
          if (diff <= THIRTY_DAYS) wordCounts30d.set(s, (wordCounts30d.get(s) || 0) + 1);
        }
      }

      const allKeywords = Array.from(new Set([...wordCounts30d.keys(), ...wordCounts3d.keys()]));
      const sectorMap = new Map(serverSectorList().map((s) => [s.id, s.name]));

      const trends = allKeywords.map((kw) => {
        const todayCount = wordCountsToday.get(kw) || 0;
        const prev3dCount = wordCounts3d.get(kw) || 0;
        const prev30dCount = wordCounts30d.get(kw) || 0;
        const kwName = sectorMap.get(kw) || kw;

        const growthRateNum = prev3dCount > 0 ? ((todayCount * 3 - prev3dCount) / prev3dCount) * 100 : todayCount > 0 ? 100 : 0;
        const growthRate = `${growthRateNum >= 0 ? '+' : ''}${Math.round(growthRateNum)}%`;

        let status: 'surge' | 'hot' | 'stable' | 'cooling' = 'stable';
        if (growthRateNum >= 50 && todayCount >= 2) status = 'surge';
        else if (todayCount >= 3) status = 'hot';
        else if (growthRateNum < -20) status = 'cooling';

        const heatIndex = Math.min(100, Math.round(todayCount * 25 + prev3dCount * 5 + (growthRateNum > 0 ? 20 : 0)));

        const todayEvents = eventsToday.get(kw)?.size || 0;
        const prev3dEvents = events3d.get(kw)?.size || 0;
        return {
          keyword: kwName,
          todayCount,
          prev3dCount,
          prev30dCount,
          todayEvents,
          prev3dEvents,
          heatIndex,
          status,
          growthRate,
          insight: `近 24 小时 ${todayEvents} 个独立事件、${todayCount} 篇报道；3 日累计 ${prev3dEvents} 个事件、${prev3dCount} 篇（同一事件的多篇报道不重复计事件）。`,
        };
      })
      .sort((a, b) => b.heatIndex - a.heatIndex)
      .slice(0, 8);

      const topKeywordsStr = trends.slice(0, 3).map((t) => `${t.keyword}(${t.status === 'surge' ? '词频上升' : '活跃'})`).join('、');
      const aiSynthesis = trends.length > 0
        ? `近 24 小时站内词频相对突出：【${topKeywordsStr}】。以上为语料篇数启发式对照，不是全网热度或市场真值。`
        : '当前语料库样本分布平稳，暂无突增赛道；不编造涨跌叙事。';

      res.json({
        ok: true,
        // 口径声明：篇数 = 命中赛道的文章数（一篇多标签文章在每个赛道各计 1 篇）；
        // 事件数 = 这些文章归入的不同事件数，取自事件归档表，与首页事件库同一份数据。
        countBasis: 'article_mentions_with_event_counts',
        timeWindow: {
          todayTotal,
          last3DaysTotal,
          last30DaysTotal,
        },
        trends,
        aiSynthesis,
      });
    } catch (e: any) {
      console.error('Trend comparison error:', e);
      res.status(500).json({ ok: false, error: 'trend_comparison_failed' });
    }
  });
}
