/**
 * 见微 Genway · 用户使用与登录行为打点工具
 */
import { apiFetch } from './apiClient';

const ACTIVITY_SESSION_KEY = 'jianwei:activity-session-v1';
const SCENARIO_CONTEXT_KEY = 'jianwei:scenario-task-context-v1';
let memorySessionId: string | null = null;

function createSessionId(): string {
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** One browser tab keeps one analysis session so task-level metrics can correlate related actions. */
function getActivitySessionId(): string {
  try {
    const existing = sessionStorage.getItem(ACTIVITY_SESSION_KEY);
    if (existing) return existing;
    const next = createSessionId();
    sessionStorage.setItem(ACTIVITY_SESSION_KEY, next);
    memorySessionId = next;
    return next;
  } catch {
    memorySessionId ||= createSessionId();
    return memorySessionId;
  }
}

export interface TrackActivityParams {
  action: string;
  actor?: string;
  entityType?: 'article' | 'topic' | 'event' | 'decision' | 'review' | 'prediction' | 'knowledge' | 'watchlist' | 'radar' | 'scenario' | 'auth';
  entityId?: string;
  metadata?: Record<string, any>;
}

export interface ScenarioTaskContext {
  taskId: string;
  articleId: string;
  articleTitle?: string;
}

/** Attach a推演 task only while the user continues from its evidence article. */
export function setScenarioTaskContext(context: ScenarioTaskContext): void {
  try {
    sessionStorage.setItem(SCENARIO_CONTEXT_KEY, JSON.stringify(context));
  } catch {
    // Analytics context is optional; saving the article must still work without storage.
  }
}

export function clearScenarioTaskContext(): void {
  try {
    sessionStorage.removeItem(SCENARIO_CONTEXT_KEY);
  } catch {
    // ignore
  }
}

function readScenarioTaskContext(): ScenarioTaskContext | null {
  try {
    const raw = sessionStorage.getItem(SCENARIO_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScenarioTaskContext>;
    const taskId = String(parsed.taskId || '').trim();
    const articleId = String(parsed.articleId || '').trim();
    if (!taskId || !articleId) return null;
    return {
      taskId,
      articleId,
      articleTitle: parsed.articleTitle ? String(parsed.articleTitle) : undefined,
    };
  } catch {
    return null;
  }
}

function shouldAttachScenarioContext(
  params: TrackActivityParams,
  context: ScenarioTaskContext
): boolean {
  const action = String(params.action || '').trim().toLowerCase();
  if (action === 'article.read') return params.entityId === context.articleId;

  const metadata = params.metadata && typeof params.metadata === 'object' ? params.metadata : {};
  if (action === 'prediction.save') {
    return String(metadata.articleId || '').trim() === context.articleId;
  }
  if (action === 'decision.save') {
    const articleIds = Array.isArray(metadata.articleIds)
      ? metadata.articleIds.map((value: unknown) => String(value || '').trim())
      : [String(metadata.articleId || '').trim()];
    return articleIds.includes(context.articleId);
  }
  return false;
}

export async function logUserActivity(params: TrackActivityParams): Promise<void> {
  try {
    const actor = params.actor || localStorage.getItem('jianwei-user-name') || 'analyst_guest';
    const action = String(params.action || '').trim().toLowerCase();
    const scenarioContext = readScenarioTaskContext();
    const includesScenarioTask = scenarioContext
      ? shouldAttachScenarioContext(params, scenarioContext)
      : false;
    const payload = {
      actor,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      metadata: {
        ...params.metadata,
        ...(includesScenarioTask && scenarioContext
          ? {
              scenarioTaskId: scenarioContext.taskId,
              scenarioEvidenceArticleId: scenarioContext.articleId,
            }
          : {}),
        sessionId: getActivitySessionId(),
        clientTimestamp: new Date().toISOString(),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : '',
      },
    };

    // Fire and forget, non-blocking
    apiFetch('/api/activity/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {
      // ignore transient network errors
    });
    if (includesScenarioTask && (action === 'prediction.save' || action === 'decision.save')) {
      clearScenarioTaskContext();
    }
  } catch {
    // ignore
  }
}
