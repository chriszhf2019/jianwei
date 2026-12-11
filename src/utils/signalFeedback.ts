/**
 * 信号反馈：用户对一条信号（事件或共现候选）的判断——
 * 有价值 / 不相关 / 重复 / 证据不足 / 误判关联。
 * 仅保存在本机浏览器，用来让用户自己回看哪些信号被证明没用；
 * 不冒充模型训练数据，也不假装已经影响服务端排序。
 */

export type SignalVerdict = 'valuable' | 'irrelevant' | 'duplicate' | 'weak_evidence' | 'false_link';

export const SIGNAL_VERDICT_LABEL: Record<SignalVerdict, string> = {
  valuable: '有价值',
  irrelevant: '不相关',
  duplicate: '重复',
  weak_evidence: '证据不足',
  false_link: '误判关联',
};

export const SIGNAL_FEEDBACK_KEY = 'jianwei:signal-feedback-v1';
export const SIGNAL_FEEDBACK_CHANGED_EVENT = 'jianwei:signal-feedback-changed';

export type SignalFeedbackMap = Record<string, { verdict: SignalVerdict; at: string }>;

export function loadSignalFeedback(): SignalFeedbackMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(SIGNAL_FEEDBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const next: SignalFeedbackMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      const verdict = entry.verdict as SignalVerdict;
      if (!SIGNAL_VERDICT_LABEL[verdict]) continue;
      next[key] = { verdict, at: String(entry.at || '') };
    }
    return next;
  } catch {
    return {};
  }
}

function persist(map: SignalFeedbackMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.setItem(SIGNAL_FEEDBACK_KEY, JSON.stringify(map));
  window.dispatchEvent(new CustomEvent(SIGNAL_FEEDBACK_CHANGED_EVENT));
}

/** 再点一次同一个评价＝撤回；换一个评价＝覆盖 */
export function toggleSignalFeedback(
  key: string,
  verdict: SignalVerdict,
  nowIso = new Date().toISOString()
): SignalFeedbackMap {
  const map = loadSignalFeedback();
  if (map[key]?.verdict === verdict) {
    delete map[key];
  } else {
    map[key] = { verdict, at: nowIso };
  }
  persist(map);
  return map;
}

export function clearSignalFeedback(key: string): SignalFeedbackMap {
  const map = loadSignalFeedback();
  delete map[key];
  persist(map);
  return map;
}
