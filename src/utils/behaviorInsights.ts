export type BehaviorCategory =
  | 'article_read'
  | 'change_review'
  | 'decision_workflow'
  | 'prediction_ledger'
  | 'knowledge_deposit'
  | 'watchlist_management'
  | 'navigation_health'
  | 'ai_analysis'
  | 'user_auth'
  | 'feed_ingestion'
  | 'system_admin'
  | 'other_activity';

export const BEHAVIOR_CATEGORY_META: Record<BehaviorCategory, { name: string; category: string }> = {
  article_read: { name: '新闻阅读与检索', category: '内容调阅' },
  change_review: { name: '关注变化与事件核验', category: '研判闭环' },
  decision_workflow: { name: '决策确认与复盘', category: '研判闭环' },
  prediction_ledger: { name: '预测契约与校准', category: '研判闭环' },
  knowledge_deposit: { name: '知识库沉淀', category: '知识沉淀' },
  watchlist_management: { name: '关注对象管理', category: '研判准备' },
  navigation_health: { name: '导航目标与失效链接', category: '产品健康' },
  ai_analysis: { name: 'AI 深度解读与推演', category: '核心智能' },
  user_auth: { name: '账户认证与权限变更', category: '安全合规' },
  feed_ingestion: { name: 'RSS 信源巡检与摄取', category: '数据采集' },
  system_admin: { name: '系统配置与后台管理', category: '后台管理' },
  other_activity: { name: '未归类行为', category: '待治理' },
};

/** Explicit event names win over broad substring heuristics. */
export function classifyBehaviorAction(action: string): BehaviorCategory {
  const value = String(action || '').trim().toLowerCase();
  if (!value) return 'other_activity';

  if (value.startsWith('article.') || value === 'article_read' || value.startsWith('search.')) {
    return 'article_read';
  }
  if (
    value.startsWith('event.')
    || value.startsWith('change.')
    || value.startsWith('brief.')
    || value === 'causal_feedback'
    || value === 'user_feedback'
  ) {
    return 'change_review';
  }
  if (value.startsWith('decision.')) return 'decision_workflow';
  if (value.startsWith('prediction.') || value.includes('contract')) return 'prediction_ledger';
  if (value.startsWith('knowledge.') || value.includes('deposit')) return 'knowledge_deposit';
  if (value.startsWith('watchlist.')) return 'watchlist_management';
  if (value.startsWith('navigation.')) return 'navigation_health';
  if (
    value.startsWith('ai.')
    || value.startsWith('advisor.')
    || value.startsWith('scenario.')
    || value.startsWith('enrich.')
    || value.includes('analysis')
    || value.includes('strategic')
    || value.includes('nuance')
  ) {
    return 'ai_analysis';
  }
  if (value.startsWith('auth.') || value.startsWith('user.') || value.includes('register') || value.includes('login')) {
    return 'user_auth';
  }
  if (value.startsWith('feeds.') || value.includes('ingest') || value.includes('source')) {
    return 'feed_ingestion';
  }
  if (
    value.startsWith('settings.')
    || value.startsWith('database.')
    || value.startsWith('backup.')
    || value.startsWith('preferences.')
    || value.includes('admin')
    || value.includes('ranking_weights')
  ) {
    return 'system_admin';
  }
  return 'other_activity';
}

export interface BehaviorEventLike {
  action?: string;
  actor?: string;
  at?: string;
  entityId?: string;
  metadata?: Record<string, any> | null;
}

export interface WorkflowMetric {
  key: 'read_to_follow' | 'follow_to_decision' | 'decision_to_review' | 'prediction_to_resolution';
  label: string;
  numerator: number;
  denominator: number;
  rate: number | null;
  note: string;
}

export type BehaviorTaskKind = 'article_judgment' | 'event_resolution' | 'scenario_judgment';

export interface TaskMetric {
  key: BehaviorTaskKind;
  label: string;
  started: number;
  completed: number;
  rate: number | null;
  medianCompletionSeconds: number | null;
  note: string;
}

export interface TaskMetricSummary {
  startedTasks: number;
  completedTasks: number;
  completionRate: number | null;
  medianCompletionSeconds: number | null;
  byKind: TaskMetric[];
}

export interface ChangeFeedbackMetric {
  opened: number;
  markedIrrelevant: number;
  explicitFeedback: number;
  falsePositiveRate: number | null;
  note: string;
}

export interface EffectBaselineMetric {
  dueDecisions: number;
  reviewedDueDecisions: number;
  dueReviewRate: number | null;
  scenarioTasks: number;
  scenarioTasksUsingMethod: number;
  scenarioMethodUsageRate: number | null;
  navigationOpens: number;
  navigationFailures: number;
  navigationFailureRate: number | null;
  note: string;
}

const TASK_LABELS: Record<BehaviorTaskKind, string> = {
  article_judgment: '文章形成判断',
  event_resolution: '事件处理闭环',
  scenario_judgment: '推演后形成判断',
};

function taskMetricRate(completed: number, started: number): number | null {
  return started > 0 ? Math.round((completed / started) * 100) : null;
}

function taskMetricMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

/**
 * Correlate actions only within one browser analysis session and one article/event.
 * This answers task completion questions without pretending aggregate click ratios are conversion.
 */
export function buildTaskMetrics(events: BehaviorEventLike[]): TaskMetricSummary {
  type TaskDraft = {
    kind: BehaviorTaskKind;
    startedAt: number | null;
    completedAt: number | null;
  };

  const tasks = new Map<string, TaskDraft>();
  const taskKey = (sessionId: string, kind: BehaviorTaskKind, entityId: string) =>
    `${sessionId}|${kind}|${entityId}`;
  const timestampOf = (event: BehaviorEventLike): number | null => {
    const parsed = Date.parse(String(event.at || ''));
    return Number.isFinite(parsed) ? parsed : null;
  };
  const taskFor = (sessionId: string, actor: string, kind: BehaviorTaskKind, entityId: string) => {
    if (!sessionId || !entityId) return null;
    const key = taskKey(`${actor}|${sessionId}`, kind, entityId);
    return { key, task: tasks.get(key) };
  };
  const startTask = (
    sessionId: string,
    actor: string,
    kind: BehaviorTaskKind,
    entityId: string,
    at: number | null
  ) => {
    if (!sessionId || !entityId || at == null) return;
    const resolved = taskFor(sessionId, actor, kind, entityId);
    if (!resolved) return;
    const existing = resolved.task || { kind, startedAt: null, completedAt: null };
    tasks.set(resolved.key, {
      ...existing,
      startedAt: existing.startedAt == null ? at : Math.min(existing.startedAt, at),
    });
  };
  const completeTask = (
    sessionId: string,
    actor: string,
    kind: BehaviorTaskKind,
    entityId: string,
    at: number | null
  ) => {
    if (!sessionId || !entityId || at == null) return;
    const resolved = taskFor(sessionId, actor, kind, entityId);
    if (!resolved?.task?.startedAt || at < resolved.task.startedAt) return;
    tasks.set(resolved.key, {
      ...resolved.task,
      completedAt: resolved.task.completedAt == null
        ? at
        : Math.min(resolved.task.completedAt, at),
    });
  };

  const orderedEvents = [...events].sort((left, right) => {
    const leftTime = timestampOf(left) ?? 0;
    const rightTime = timestampOf(right) ?? 0;
    return leftTime - rightTime;
  });

  for (const event of orderedEvents) {
    const action = String(event.action || '').trim().toLowerCase();
    const actor = String(event.actor || 'unknown');
    const metadata = event.metadata && typeof event.metadata === 'object'
      ? event.metadata
      : {};
    const sessionId = String(metadata.sessionId || '').trim();
    if (!sessionId) continue;
    const at = timestampOf(event);
    const entityId = String(event.entityId || '').trim();

    if (action === 'article.read' && entityId) {
      startTask(sessionId, actor, 'article_judgment', entityId, at);
      continue;
    }

    if (action === 'event.open' && entityId) {
      startTask(sessionId, actor, 'event_resolution', entityId, at);
      continue;
    }

    if (action === 'scenario.open' && entityId) {
      startTask(sessionId, actor, 'scenario_judgment', entityId, at);
      continue;
    }

    if (action === 'prediction.save') {
      const articleId = String(metadata.articleId || '').trim();
      completeTask(sessionId, actor, 'article_judgment', articleId, at);
      const eventId = String(metadata.eventId || '').trim();
      completeTask(sessionId, actor, 'event_resolution', eventId, at);
      const scenarioTaskId = String(metadata.scenarioTaskId || '').trim();
      completeTask(sessionId, actor, 'scenario_judgment', scenarioTaskId, at);
      continue;
    }

    if (action === 'decision.save') {
      const eventId = String(metadata.eventId || '').trim();
      completeTask(sessionId, actor, 'event_resolution', eventId, at);
      const articleIds = Array.isArray(metadata.articleIds)
        ? metadata.articleIds.map((value: unknown) => String(value || '').trim())
        : [String(metadata.articleId || '').trim()];
      for (const articleId of articleIds) {
        completeTask(sessionId, actor, 'article_judgment', articleId, at);
      }
      const scenarioTaskId = String(metadata.scenarioTaskId || '').trim();
      completeTask(sessionId, actor, 'scenario_judgment', scenarioTaskId, at);
      continue;
    }

    if (action === 'event.change_acknowledged') {
      completeTask(sessionId, actor, 'event_resolution', entityId, at);
    }
  }

  const byKind = (Object.keys(TASK_LABELS) as BehaviorTaskKind[]).map((kind) => {
    const matching = [...tasks.values()].filter((task) => task.kind === kind && task.startedAt != null);
    const completed = matching.filter((task) => task.completedAt != null);
    const durations = completed.map((task) => Math.max(0,
      Math.round(((task.completedAt as number) - (task.startedAt as number)) / 1000)
    ));
    return {
      key: kind,
      label: TASK_LABELS[kind],
      started: matching.length,
      completed: completed.length,
      rate: taskMetricRate(completed.length, matching.length),
      medianCompletionSeconds: taskMetricMedian(durations),
      note: kind === 'scenario_judgment'
        ? '同一浏览器会话内，从打开做推演到在核对过的原文上形成预测或决策'
        : '同一浏览器会话内按同一文章或事件归并',
    };
  });
  const startedTasks = [...tasks.values()].filter((task) => task.startedAt != null).length;
  const completedTasks = [...tasks.values()].filter((task) => task.completedAt != null).length;
  const allDurations = [...tasks.values()]
    .filter((task) => task.startedAt != null && task.completedAt != null)
    .map((task) => Math.max(0,
      Math.round(((task.completedAt as number) - (task.startedAt as number)) / 1000)
    ));

  return {
    startedTasks,
    completedTasks,
    completionRate: taskMetricRate(completedTasks, startedTasks),
    medianCompletionSeconds: taskMetricMedian(allDurations),
    byKind,
  };
}

/**
 * Measure noisy change detection only from explicit per-version feedback.
 * A plain back navigation is ambiguous, so it is deliberately excluded from
 * both the numerator and denominator.
 */
export function buildChangeFeedbackMetrics(events: BehaviorEventLike[]): ChangeFeedbackMetric {
  const opened = new Set<string>();
  const markedIrrelevant = new Set<string>();

  for (const event of events) {
    const action = String(event.action || '').trim().toLowerCase();
    if (action !== 'change.judgment_started' && action !== 'change.marked_irrelevant') continue;

    const metadata = event.metadata && typeof event.metadata === 'object'
      ? event.metadata
      : {};
    const sessionId = String(metadata.sessionId || '').trim();
    const entityId = String(event.entityId || '').trim();
    if (!sessionId || !entityId) continue;

    const revisionKey = String(metadata.revisionKey || '').trim();
    if (!revisionKey) continue;
    const actor = String(event.actor || 'unknown');
    const feedbackKey = `${actor}|${sessionId}|${revisionKey}`;
    if (action === 'change.judgment_started') opened.add(feedbackKey);
    if (action === 'change.marked_irrelevant') markedIrrelevant.add(feedbackKey);
  }

  const explicitFeedback = new Set([...opened, ...markedIrrelevant]).size;
  return {
    opened: opened.size,
    markedIrrelevant: markedIrrelevant.size,
    explicitFeedback,
    falsePositiveRate: explicitFeedback > 0
      ? Math.round((markedIrrelevant.size / explicitFeedback) * 100)
      : null,
    note: '按同一会话、同一事件版本归并；只统计打开核对或明确标记无关的版本，直接返回不计为误报。',
  };
}

/**
 * Summarize the baseline outcomes that can be derived from existing audited
 * actions without asking clients to submit derived scores.
 */
export function buildEffectBaselineMetrics(
  events: BehaviorEventLike[],
  nowMs = Date.now()
): EffectBaselineMetric {
  type DecisionSave = { id: string; dueAt: number; savedAt: number };
  type ScenarioTask = { openedAt: number; usedAt: number | null };

  const timestampOf = (event: BehaviorEventLike): number | null => {
    const parsed = Date.parse(String(event.at || ''));
    return Number.isFinite(parsed) ? parsed : null;
  };
  const orderedEvents = [...events].sort((left, right) => (
    (timestampOf(left) ?? 0) - (timestampOf(right) ?? 0)
  ));
  const decisions = new Map<string, DecisionSave>();
  const reviewedDecisionIds = new Set<string>();
  const scenarioTasks = new Map<string, ScenarioTask>();
  let navigationOpens = 0;
  let navigationFailures = 0;

  for (const event of orderedEvents) {
    const action = String(event.action || '').trim().toLowerCase();
    const metadata = event.metadata && typeof event.metadata === 'object'
      ? event.metadata
      : {};
    const actor = String(event.actor || 'unknown');
    const sessionId = String(metadata.sessionId || '').trim();
    const entityId = String(event.entityId || '').trim();
    const at = timestampOf(event);

    if (action === 'decision.save' && entityId && at != null) {
      const dueAt = Date.parse(String(metadata.reviewAt || ''));
      if (!Number.isFinite(dueAt)) continue;
      const existing = decisions.get(entityId);
      if (!existing || at >= existing.savedAt) {
        decisions.set(entityId, { id: entityId, dueAt, savedAt: at });
      }
      continue;
    }

    if (action === 'decision.review') {
      const decisionId = String(metadata.decisionId || '').trim();
      if (decisionId) reviewedDecisionIds.add(decisionId);
      continue;
    }

    if (action === 'scenario.open' && entityId && sessionId && at != null) {
      const key = `${actor}|${sessionId}|${entityId}`;
      if (!scenarioTasks.has(key)) scenarioTasks.set(key, { openedAt: at, usedAt: null });
      continue;
    }

    if (action === 'scenario.method_used' && entityId && sessionId && at != null) {
      const key = `${actor}|${sessionId}|${entityId}`;
      const task = scenarioTasks.get(key);
      if (task && task.usedAt == null && at >= task.openedAt) task.usedAt = at;
      continue;
    }

    if (action === 'navigation.target_unavailable') {
      navigationFailures += 1;
      continue;
    }

    if (action === 'article.read' || action === 'event.open' || action === 'decision.open') {
      navigationOpens += 1;
    }
  }

  const dueDecisions = [...decisions.values()].filter((decision) => decision.dueAt <= nowMs);
  const reviewedDueDecisions = dueDecisions.filter((decision) => reviewedDecisionIds.has(decision.id)).length;
  const scenarioTaskValues = [...scenarioTasks.values()];
  const scenarioTasksUsingMethod = scenarioTaskValues.filter((task) => task.usedAt != null).length;
  const navigationAttempts = navigationOpens + navigationFailures;

  return {
    dueDecisions: dueDecisions.length,
    reviewedDueDecisions,
    dueReviewRate: taskMetricRate(reviewedDueDecisions, dueDecisions.length),
    scenarioTasks: scenarioTaskValues.length,
    scenarioTasksUsingMethod,
    scenarioMethodUsageRate: taskMetricRate(scenarioTasksUsingMethod, scenarioTaskValues.length),
    navigationOpens,
    navigationFailures,
    navigationFailureRate: taskMetricRate(navigationFailures, navigationAttempts),
    note: '复盘率只统计含 reviewAt 的新决策流水；导航失败率以文章、事件、决策打开和失效目标为页面级分母。历史缺字段流水不补造。',
  };
}

export function buildWorkflowMetrics(events: BehaviorEventLike[]): {
  actions: Record<string, number>;
  workflowCoverageScore: number;
  metrics: WorkflowMetric[];
} {
  const actions: Record<string, number> = {
    article_read: 0,
    event_follow: 0,
    change_opened: 0,
    change_irrelevant: 0,
    change_acknowledged: 0,
    decision_saved: 0,
    decision_confirmed: 0,
    decision_reviewed: 0,
    prediction_saved: 0,
    prediction_resolved: 0,
  };

  for (const event of events) {
    const action = String(event.action || '').toLowerCase();
    if (action === 'article.read' || action === 'article_read') actions.article_read += 1;
    if (action === 'event.follow') actions.event_follow += 1;
    if (action === 'change.judgment_started') actions.change_opened += 1;
    if (action === 'change.marked_irrelevant') actions.change_irrelevant += 1;
    if (action === 'event.change_acknowledged' || action === 'brief.acknowledge') actions.change_acknowledged += 1;
    if (action === 'decision.save' || action === 'decision.created') actions.decision_saved += 1;
    if (action === 'decision.confirm') actions.decision_confirmed += 1;
    if (action === 'decision.review') actions.decision_reviewed += 1;
    if (action === 'prediction.save' || action === 'prediction.create') actions.prediction_saved += 1;
    if (action === 'prediction.resolve') actions.prediction_resolved += 1;
  }

  const rate = (numerator: number, denominator: number): number | null =>
    denominator > 0 ? Math.round((numerator / denominator) * 100) : null;

  const metrics: WorkflowMetric[] = [
    {
      key: 'read_to_follow',
      label: '阅读后进入关注',
      numerator: actions.event_follow,
      denominator: actions.article_read,
      rate: rate(actions.event_follow, actions.article_read),
      note: '行为次数比，不是同一批任务的逐步完成率',
    },
    {
      key: 'follow_to_decision',
      label: '关注后形成决策',
      numerator: actions.decision_saved,
      denominator: actions.event_follow,
      rate: rate(actions.decision_saved, actions.event_follow),
      note: '关注事件与决策包来自不同入口，仅用于发现链路断点',
    },
    {
      key: 'decision_to_review',
      label: '决策后完成复盘',
      numerator: actions.decision_reviewed,
      denominator: actions.decision_saved,
      rate: rate(actions.decision_reviewed, actions.decision_saved),
      note: '需结合到期决策数量，不能单独视为效果结论',
    },
    {
      key: 'prediction_to_resolution',
      label: '预测后完成验证',
      numerator: actions.prediction_resolved,
      denominator: actions.prediction_saved,
      rate: rate(actions.prediction_resolved, actions.prediction_saved),
      note: '仅统计已保存且有验证结果的行为流水',
    },
  ];

  const stages = [
    actions.article_read > 0,
    actions.event_follow > 0,
    actions.prediction_saved > 0,
    actions.decision_saved > 0,
    actions.decision_reviewed + actions.prediction_resolved > 0,
  ];
  const workflowCoverageScore = Math.round((stages.filter(Boolean).length / stages.length) * 100);

  return { actions, workflowCoverageScore, metrics };
}
