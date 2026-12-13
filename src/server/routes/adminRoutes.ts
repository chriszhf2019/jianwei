import path from "node:path";
import type { Express, Request, Response } from "express";
import {
  activeProvider,
  callAI,
  getAIUsage,
} from "../ai";
import { scheduledBackupStatus } from "../backupScheduler";
import {
  cacheSizes,
  clearEnrichCache,
  clearInFlightAI,
  clearPredictCache,
  RATE_MAX_PER_MIN,
  RATE_WINDOW_MS,
} from "../cache";
import {
  backupCorpus,
  backupDirectory,
  getCorpusRevision,
  getCorpusStaleness,
  lastIngest,
  reloadCorpusFromSettings,
  resetCorpus,
  serverCorpus,
} from "../corpus";
import {
  batchDeleteDatabaseAnalyses,
  databaseStats,
  deleteDatabaseAnalysis,
  getDatabaseAnalysisDetail,
  getDatabaseOverview,
  getRuntimeRankingWeights,
  listAuditEvents,
  listDatabaseAnalyses,
  listDatabaseBackups,
  recordAuditEvent,
  readCorpusQuality,
  resetRuntimeRankingWeights,
  restoreDatabaseBackup,
  saveRuntimeRankingWeights,
  verifyDatabaseBackup,
} from "../database";
import { DEFAULT_DAILY_RANKING_WEIGHTS } from "../../utils/rankingWeights";
import {
  BEHAVIOR_CATEGORY_META,
  buildChangeFeedbackMetrics,
  buildEffectBaselineMetrics,
  buildWorkflowMetrics,
  buildTaskMetrics,
  classifyBehaviorAction,
  type BehaviorCategory,
} from "../../utils/behaviorInsights";
import { feedUrls, NO_PERSIST } from "../settings";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

export type AdminRouteOptions = {
  serverStartTime: number;
  demoDataEnabled: boolean;
};

/** 管理端：复位、状态、数据库、备份、审计、行为洞察。 */
export function registerAdminRoutes(
  app: Express,
  applyRateLimit: RateLimiter,
  options: AdminRouteOptions
): void {
  const { serverStartTime, demoDataEnabled: DEMO_DATA_ENABLED } = options;
  // 管理：复位内存语料与缓存（测试/演示环境用；不影响 data/settings.json）
  app.post("/api/admin/reset", applyRateLimit, (_req, res) => {
    const backupPath = backupCorpus("before-reset");
    resetCorpus();
    clearEnrichCache();
    clearPredictCache();
    clearInFlightAI();
    res.json({ ok: true, corpusSize: serverCorpus.length, backupPath });
  });

  // 公共：首页读取当前生效的排序权重（游客可读，失败时前端回落代码默认值）
  app.get("/api/ranking-weights", (_req, res) => {
    const runtime = getRuntimeRankingWeights();
    res.setHeader("Cache-Control", "no-cache");
    res.json({
      ok: true,
      weights: runtime.weights,
      updatedAt: runtime.updatedAt,
      isDefault: runtime.isDefault,
    });
  });

  // 管理：首页排序权重运行时查看 / 保存 / 重置
  app.get("/api/admin/ranking-weights", (_req, res) => {
    const runtime = getRuntimeRankingWeights();
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      ok: true,
      weights: runtime.weights,
      defaults: DEFAULT_DAILY_RANKING_WEIGHTS,
      updatedAt: runtime.updatedAt,
      isDefault: runtime.isDefault,
    });
  });

  app.put("/api/admin/ranking-weights", applyRateLimit, (req, res) => {
    const saved = saveRuntimeRankingWeights(req.body?.weights ?? req.body);
    recordAuditEvent({
      actor: (req as any).auth?.username || "local",
      action: "ranking_weights_update",
      entityType: "app_settings",
      entityId: "daily_ranking_weights",
      metadata: { weights: saved },
    });
    res.json({ ok: true, weights: saved });
  });

  app.delete("/api/admin/ranking-weights", applyRateLimit, (req, res) => {
    const weights = resetRuntimeRankingWeights();
    recordAuditEvent({
      actor: (req as any).auth?.username || "local",
      action: "ranking_weights_reset",
      entityType: "app_settings",
      entityId: "daily_ranking_weights",
    });
    res.json({ ok: true, weights });
  });

  app.get("/api/admin/status", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      server: {
        startedAt: new Date(serverStartTime).toISOString(),
        uptimeSec: Math.round((Date.now() - serverStartTime) / 1000),
      },
      rateLimit: {
        maxPerMinute: RATE_MAX_PER_MIN,
        windowMs: RATE_WINDOW_MS,
      },
      aiUsage: getAIUsage(),
      caches: cacheSizes(),
      corpus: {
        corpus: feedUrls().length > 0 ? "live" : serverCorpus.length > 0 ? "runtime" : "empty",
        demo: DEMO_DATA_ENABLED,
        corpusSize: serverCorpus.length,
        revision: getCorpusRevision(),
        staleness: getCorpusStaleness(),
        storage: databaseStats(),
        quality: readCorpusQuality(),
      },
      databaseOverview: getDatabaseOverview(),
      feeds: {
        enabled: feedUrls().length > 0,
        urls: feedUrls(),
        lastIngest,
      },
      backups: scheduledBackupStatus(),
    });
  });

  // 后台管理：数据库概览
  app.get("/api/admin/database/overview", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(getDatabaseOverview());
  });

  // 后台管理：语料质量体检（三条核心承诺的兑现比值）
  app.get("/api/admin/corpus/quality", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ok: true, quality: readCorpusQuality() });
  });

  // 后台管理：接管库内语料。闸门判定本进程视图已过期时，用它重载并解除拒写状态；
  // 不做静默合并——重载意味着放弃本进程尚未落盘的增量，必须由人确认。
  app.post("/api/admin/corpus/reload", applyRateLimit, (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const before = getCorpusStaleness();
    const size = reloadCorpusFromSettings();
    recordAuditEvent({
      actor: "admin",
      action: "corpus.reload",
      entityType: "corpus",
      entityId: "serverCorpus",
      metadata: { size, wasStale: Boolean(before), localRevision: before?.localRevision ?? null },
    });
    res.json({ ok: true, size, revision: getCorpusRevision(), wasStale: Boolean(before) });
  });

  // 后台管理：获取数据库中已保存的 AI 分析语料列表
  app.get("/api/admin/database/analyses", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const q = String(req.query.q || "").trim();
    const category = String(req.query.category || "").trim();
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const result = listDatabaseAnalyses({ q, category, limit, offset });
    res.json({ ok: true, ...result });
  });

  // 后台管理：获取特定 AI 分析语料的完整 JSON 数据
  app.get("/api/admin/database/analyses/:key", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const key = String(req.params.key || "").trim();
    const detail = getDatabaseAnalysisDetail(key);
    if (!detail) return res.status(404).json({ error: "analysis_not_found" });
    res.json({ ok: true, analysis: detail });
  });

  // 后台管理：从数据库删除某条已分析语料
  app.delete("/api/admin/database/analyses/:key", applyRateLimit, (req, res) => {
    const key = String(req.params.key || "").trim();
    const success = deleteDatabaseAnalysis(key);
    if (!success) return res.status(404).json({ error: "analysis_not_found" });
    recordAuditEvent({
      actor: String((req as any).auth?.username || "admin"),
      action: "database.analysis.delete",
      entityType: "article_analysis",
      entityId: key,
    });
    res.json({ ok: true });
  });

  // 后台管理：批量删除已分析语料
  app.post("/api/admin/database/analyses/batch-delete", applyRateLimit, (req, res) => {
    const keys = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [];
    const deletedCount = batchDeleteDatabaseAnalyses(keys);
    recordAuditEvent({
      actor: String((req as any).auth?.username || "admin"),
      action: "database.analysis.batch_delete",
      entityType: "article_analysis",
      metadata: { count: deletedCount },
    });
    res.json({ ok: true, deletedCount });
  });

  app.get("/api/admin/backups", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      backups: NO_PERSIST ? [] : listDatabaseBackups(backupDirectory()),
      scheduler: scheduledBackupStatus(),
    });
  });

  app.get("/api/admin/audit", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ events: [], chain: { valid: true, checked: 0, brokenAt: null } });
    const result = listAuditEvents(Number(req.query.limit || 200));
    res.json(result);
  });

  // 用户行为事件打点与记录
  app.post("/api/activity/log", applyRateLimit, (req, res) => {
    const actor = String((req as any).auth?.username || req.body?.actor || "analyst_guest").slice(0, 120);
    const action = String(req.body?.action || "unknown").slice(0, 120);
    const entityType = req.body?.entityType ? String(req.body.entityType).slice(0, 80) : undefined;
    const entityId = req.body?.entityId ? String(req.body.entityId).slice(0, 160) : undefined;
    const metadata = req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {};

    recordAuditEvent({
      actor,
      action,
      entityType,
      entityId,
      status: "success",
      metadata,
    });
    res.json({ ok: true });
  });

  // 后台管理：分析用户行为日志，生成模式挖掘与洞察报告
  app.post("/api/admin/behavior-insights", applyRateLimit, async (req, res) => {
    try {
      const rawAudit = listAuditEvents(1000);
      const events = rawAudit.events || [];

      // 1. 24小时时段分布计算
      const hourlyDistribution: Record<number, number> = {};
      for (let i = 0; i < 24; i++) hourlyDistribution[i] = 0;

      // 2. 动作分类与偏好计算
      const actionCounts: Record<BehaviorCategory, number> = {
        article_read: 0,
        change_review: 0,
        decision_workflow: 0,
        prediction_ledger: 0,
        knowledge_deposit: 0,
        watchlist_management: 0,
        navigation_health: 0,
        ai_analysis: 0,
        user_auth: 0,
        feed_ingestion: 0,
        system_admin: 0,
        other_activity: 0,
      };

      const userMap: Record<string, number> = {};

      for (const evt of events) {
        if (evt.at) {
          const d = new Date(evt.at);
          if (!isNaN(d.getTime())) {
            const hour = d.getHours();
            hourlyDistribution[hour] = (hourlyDistribution[hour] || 0) + 1;
          }
        }

        const actor = evt.actor || "unknown";
        userMap[actor] = (userMap[actor] || 0) + 1;

        const category = classifyBehaviorAction(String(evt.action || ""));
        actionCounts[category] += 1;
      }

      // 找出高峰 3 小时段
      let max3Sum = 0;
      let peakStart = 9;
      for (let h = 0; h < 24; h++) {
        const sum = (hourlyDistribution[h] || 0) + (hourlyDistribution[(h + 1) % 24] || 0) + (hourlyDistribution[(h + 2) % 24] || 0);
        if (sum > max3Sum) {
          max3Sum = sum;
          peakStart = h;
        }
      }
      const peakEnd = (peakStart + 3) % 24;
      const totalCount = events.length;
      const hasData = totalCount > 0;
      const peakPercent = hasData ? Math.round((max3Sum / totalCount) * 100) : 0;
      const peakHoursText = hasData
        ? `${String(peakStart).padStart(2, "0")}:00 - ${String(peakEnd).padStart(2, "0")}:00 (集中了 ${peakPercent}% 的活跃流水)`
        : "暂无可分析时段";
      const workflow = buildWorkflowMetrics(events);
      const taskMetrics = buildTaskMetrics(events);
      const changeFeedbackMetrics = buildChangeFeedbackMetrics(events);
      const effectBaselineMetrics = buildEffectBaselineMetrics(events);

      const actionPreferences = Object.entries(actionCounts)
        .map(([key, count]) => ({
          key,
          name: BEHAVIOR_CATEGORY_META[key as BehaviorCategory]?.name || key,
          category: BEHAVIOR_CATEGORY_META[key as BehaviorCategory]?.category || "其他",
          count,
          percentage: totalCount > 0 ? Math.round((count / totalCount) * 100) : 0,
        }))
        .sort((a, b) => b.count - a.count);

      const topUsers = Object.entries(userMap)
        .map(([username, count]) => ({
          username,
          count,
          percentage: totalCount > 0 ? Math.round((count / totalCount) * 100) : 0,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

      let fallbackRecommendations: string[];
      if (!hasData) {
        fallbackRecommendations = ["先验证关键动作埋点是否成功写入行为日志。", "积累真实用户样本后再评估转化率和复盘效果。"];
      } else if (taskMetrics.startedTasks === 0) {
        fallbackRecommendations = ["当前任务指标还没有同会话样本；先验证阅读、事件打开与保存判断是否携带同一 sessionId。", "积累至少一周的同任务样本后，再比较完成率和首次形成判断耗时。"];
      } else if (
        changeFeedbackMetrics.falsePositiveRate !== null
        && changeFeedbackMetrics.explicitFeedback > 0
        && changeFeedbackMetrics.falsePositiveRate >= 25
      ) {
        fallbackRecommendations = ["变化误报率偏高，优先检查事件聚类与“关注对象—事件”匹配规则，而不是继续增加提醒入口。", "抽样查看被标记无关的版本，区分聚类错误、增量误判和关注对象本身写得过宽。"];
      } else if (
        effectBaselineMetrics.dueDecisions >= 3
        && effectBaselineMetrics.dueReviewRate !== null
        && effectBaselineMetrics.dueReviewRate < 50
      ) {
        fallbackRecommendations = ["到期复盘率偏低，优先检查复盘入口、提醒时机与决策量是否超过用户可处理范围。", "抽样比较已复盘和未复盘决策，区分遗忘、结论已失效和缺少可执行下一步。"];
      } else if (
        effectBaselineMetrics.navigationFailureRate !== null
        && effectBaselineMetrics.navigationFailureRate >= 10
      ) {
        fallbackRecommendations = ["失效导航率偏高，优先修复旧文章、旧事件和旧决策深链，而不是继续扩展入口。", "按文章、事件、决策三类失效目标拆分原因，区分语料淘汰、聚类变化和客户端持久化损坏。"];
      } else if (taskMetrics.completionRate !== null && taskMetrics.completionRate < 30) {
        fallbackRecommendations = ["优先排查任务从阅读或事件进入后未形成预测、决策或变化确认的断点。", "结合中位完成时间定位是理解成本、保存摩擦还是缺少下一步动作。"];
      } else {
        fallbackRecommendations = ["保持主流程不再增加并列入口，继续观察到期复盘率与结果命中。", "按任务类型比较完成率和中位耗时，避免把点击次数当成效果。"];
      }

      // AI 模式挖掘与研判兜底。没有样本时明确返回“无数据”，不生成虚假评分。
      let insights = hasData
        ? {
            executiveSummary: `共分析 ${totalCount} 条行为流水，样本仅代表已记录操作，不等同于用户完成率。当前最高频模块为 ${actionPreferences[0]?.name || "未归类行为"}。`,
            peakPatternAnalysis: `核心活跃时段为 ${peakHoursText}。该结论只描述行为发生时间，不代表任务效率或业务价值。`,
            featurePreferenceAnalysis: `高频模块包括 ${actionPreferences.filter((item) => item.count > 0).slice(0, 3).map((item) => item.name).join("、") || "暂未形成偏好"}。关注“阅读→关注→决策→复盘”是否存在断点，比单看点击量更有意义。`,
            workflowEfficiencyScore: null,
            workflowCoverageScore: workflow.workflowCoverageScore,
            anomaliesOrRisks: actionCounts.other_activity > 0
              ? `有 ${actionCounts.other_activity} 条动作尚未归类，建议先补充埋点或动作命名，再判断真实效果。`
              : "当前动作均已归类；日志量仍不足以单独证明业务效果。",
            recommendations: fallbackRecommendations,
          }
        : {
            executiveSummary: "暂无可分析的行为日志。当前不能判断功能使用效果，也不应生成效率评分。",
            peakPatternAnalysis: "样本量为 0，无法识别使用高峰。",
            featurePreferenceAnalysis: "尚无真实功能偏好数据。请先完成阅读、关注、决策或复盘等关键动作。",
            workflowEfficiencyScore: null,
            workflowCoverageScore: 0,
            anomaliesOrRisks: "没有样本，无法进行异常或风险判断。",
            recommendations: fallbackRecommendations,
          };

      const provider = activeProvider();
      if (provider && hasData) {
        try {
          const prompt = `你是一个顶级企业级 SaaS 平台与政经智库系统的用户行为模式与团队效率数据挖掘专家。
  请根据以下真实的用户行为审计日志汇总数据，产出一份精辟、深刻的《团队行为模式与功能偏好挖掘洞察报告》。

  【行为数据概览】
  - 审计流水总数：${totalCount} 条
  - 核心高峰时段：${peakHoursText}
  - 24小时时段分布 (小时: 次数)：${JSON.stringify(hourlyDistribution)}
  - 功能偏好分布：${JSON.stringify(actionPreferences)}
  - 活跃用户占比：${JSON.stringify(topUsers)}
	  - 工作流行为次数比：${JSON.stringify(workflow.metrics)}
	  - 同一会话任务指标：${JSON.stringify(taskMetrics)}
	  - 变化误报明确反馈：${JSON.stringify(changeFeedbackMetrics)}
	  - 效果基线指标：${JSON.stringify(effectBaselineMetrics)}
	  - 未归类动作数：${actionCounts.other_activity}

  请严格输出合法的 JSON 格式，结构如下：
  {
    "executiveSummary": "100-150字管理层摘要：精辟总结团队整体使用习惯、平台粘性与研究节奏",
    "peakPatternAnalysis": "关于活跃时段与工作流节奏的深度剖析（解释为什么在这个时段集中）",
    "featurePreferenceAnalysis": "关于主要功能模块（如 AI 深度分析、知识库沉淀、预测契约）偏好的透视与诉求洞察",
    "anomaliesOrRisks": "行为风控或异常观察（若无则填：未发现异常高频或越权风控隐患）",
    "recommendations": [
      "建议1：针对高峰时段与高频模块的具体优化方案",
      "建议2：针对低频模块或产品链路联动的改进方案",
      "建议3：针对管理层配置与数据安全的落地建议"
    ]
	  }
	  注意：行为次数比不是任务完成率，不得据此宣称产品“效果很好”或给出虚构效率分。`;

          const text = await callAI(prompt, { json: true, temperature: 0.3 });
          if (text) {
            let parsed;
            try {
              parsed = JSON.parse(text);
            } catch {
              const cleaned = text.replace(/```json/g, "").replace(/```/g, "").trim();
              parsed = JSON.parse(cleaned);
            }
            if (parsed && parsed.executiveSummary) {
              insights = {
                ...insights,
                ...parsed,
                workflowEfficiencyScore: null,
                workflowCoverageScore: workflow.workflowCoverageScore,
              };
            }
          }
        } catch (aiErr) {
          console.warn("AI behavior insights fallback to stats:", aiErr);
        }
      }

      res.json({
        ok: true,
        generatedAt: new Date().toISOString(),
        totalEventsAnalyzed: totalCount,
        hourlyDistribution,
        peakHoursText,
        actionPreferences,
        topUsers,
        hasData,
        workflowActions: workflow.actions,
        workflowMetrics: workflow.metrics,
        taskMetrics,
        changeFeedbackMetrics,
        effectBaselineMetrics,
        insights,
      });
    } catch (err: any) {
      console.error("Behavior insights error:", err);
      res.status(500).json({ error: "failed_to_generate_behavior_insights" });
    }
  });

  // 管理端：用户登录与使用情况聚合分析
  app.get("/api/admin/user-activity", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (NO_PERSIST) return res.json({ stats: null, userSummaries: [], recentLogs: [] });

    const rawAudit = listAuditEvents(1000);
    const events = rawAudit.events || [];

    const userMap: Record<string, {
      username: string;
      totalLogins: number;
      totalAiAnalysis: number;
      totalArticleReads: number;
      totalDeposits: number;
      totalPredictions: number;
      lastActiveAt: string;
      recentActions: Array<{ action: string; at: string; detail?: string }>;
    }> = {};

    const hourlyDistribution: Record<number, number> = {};
    for (let i = 0; i < 24; i++) hourlyDistribution[i] = 0;

    let totalLogins = 0;
    let totalAiCalls = 0;
    let totalReads = 0;
    let totalDeposits = 0;
    const activeActors = new Set<string>();

    for (const evt of events) {
      const actor = evt.actor || "analyst_guest";
      activeActors.add(actor);

      if (!userMap[actor]) {
        userMap[actor] = {
          username: actor,
          totalLogins: 0,
          totalAiAnalysis: 0,
          totalArticleReads: 0,
          totalDeposits: 0,
          totalPredictions: 0,
          lastActiveAt: evt.at,
          recentActions: [],
        };
      }

      const u = userMap[actor];
      if (new Date(evt.at) > new Date(u.lastActiveAt)) {
        u.lastActiveAt = evt.at;
      }

      if (u.recentActions.length < 15) {
        const meta = typeof evt.metadata === "object" && evt.metadata ? (evt.metadata as any) : {};
        u.recentActions.push({
          action: evt.action,
          at: evt.at,
          detail: evt.entityId || meta.title || meta.question || meta.tag || undefined,
        });
      }

      try {
        const hour = new Date(evt.at).getHours();
        hourlyDistribution[hour] = (hourlyDistribution[hour] || 0) + 1;
      } catch {}

      const act = evt.action.toLowerCase();
      if (act.includes("login") || act.includes("auth")) {
        u.totalLogins += 1;
        totalLogins += 1;
      } else if (act.includes("enrich") || act.includes("ai") || act.includes("analysis") || act.includes("predict.create")) {
        u.totalAiAnalysis += 1;
        totalAiCalls += 1;
      } else if (act.includes("read") || act.includes("article") || act.includes("view")) {
        u.totalArticleReads += 1;
        totalReads += 1;
      } else if (act.includes("knowledge") || act.includes("deposit")) {
        u.totalDeposits += 1;
        totalDeposits += 1;
      } else if (act.includes("contract") || act.includes("prediction")) {
        u.totalPredictions += 1;
      }
    }

    res.json({
      stats: {
        totalLogins,
        totalAiCalls,
        totalReads,
        totalDeposits,
        activeUsersCount: activeActors.size,
        totalEventsLogged: events.length,
      },
      hourlyDistribution,
      userSummaries: Object.values(userMap),
      recentLogs: events.slice(0, 150),
    });
  });


  app.post("/api/admin/backups", applyRateLimit, (_req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const backupPath = backupCorpus("manual");
    if (!backupPath) return res.status(500).json({ error: "backup_failed" });
    recordAuditEvent({
      actor: "local",
      action: "backup.create",
      entityType: "database_backup",
      entityId: path.basename(backupPath),
      metadata: { corpusSize: serverCorpus.length },
    });
    res.status(201).json({ ok: true, backups: listDatabaseBackups(backupDirectory()) });
  });

  app.post("/api/admin/backups/verify", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const filename = path.basename(String(req.body?.file || ""));
    if (!filename.endsWith(".db")) return res.status(400).json({ error: "invalid_backup_file" });
    const result = verifyDatabaseBackup(path.join(backupDirectory(), filename));
    res.status(result.ok ? 200 : 409).json(result);
  });

  app.post("/api/admin/backups/restore", applyRateLimit, (req, res) => {
    if (NO_PERSIST) return res.status(503).json({ error: "persistence_disabled" });
    const filename = path.basename(String(req.body?.file || ""));
    if (!filename.endsWith(".db")) return res.status(400).json({ error: "invalid_backup_file" });
    const result = restoreDatabaseBackup(path.join(backupDirectory(), filename), {
      confirmation: String(req.body?.confirmation || ""),
    });
    if (!result.ok) return res.status(409).json(result);
    recordAuditEvent({
      actor: "local",
      action: "backup.restore",
      entityType: "database_backup",
      entityId: filename,
      metadata: { articles: result.articles, rollbackFile: result.rollbackFile || null },
    });
    res.json({ ...result, restarting: true });
    setTimeout(() => process.exit(0), 1200);
  });

}
