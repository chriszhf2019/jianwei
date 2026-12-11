import React, { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, MessageSquarePlus, PencilLine, RefreshCw, XCircle } from 'lucide-react';
import { useUserPrefs } from '../../state/UserPrefsContext';
import { useAuth } from '../../state/AuthContext';
import { apiFetch } from '../../utils/apiClient';
import type { JudgmentStatus, PersonalJudgment } from '../../types';
import {
  appendJudgmentReview,
  createPersonalJudgment,
  judgmentHorizonPassed,
  type EventDetailLike,
} from '../../utils/judgmentReview';

const STATUS_LABELS: Record<JudgmentStatus, string> = {
  open: '待验证',
  confirmed: '已验证',
  refuted: '已推翻',
  revised: '已修正',
  withdrawn: '已撤回',
};

const STATUS_STYLES: Record<JudgmentStatus, string> = {
  open: 'border-amber-300 bg-amber-50 text-amber-800',
  confirmed: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  refuted: 'border-rose-300 bg-rose-50 text-rose-800',
  revised: 'border-sky-300 bg-sky-50 text-sky-800',
  withdrawn: 'border-stone-300 bg-stone-100 text-stone-600',
};

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

interface EventJudgmentPanelProps {
  eventId: string;
  eventTitle: string;
  detail: EventDetailLike;
}

/**
 * 个人判断档案面板（3.0 P6）：判断写下后固定基线，复评只追加记录。
 * 复评差异来自重新拉取的真实事件数据；没有变化就如实写没有变化。
 */
export const EventJudgmentPanel: React.FC<EventJudgmentPanelProps> = ({ eventId, eventTitle, detail }) => {
  const { personalJudgments, setPersonalJudgments } = useUserPrefs();
  const auth = useAuth();
  const ownerUserId = auth.authUser?.id || 'local';

  const [formOpen, setFormOpen] = useState(false);
  const [question, setQuestion] = useState('这件事会怎样发展？');
  const [judgmentText, setJudgmentText] = useState('');
  const [basis, setBasis] = useState('');
  const [confidence, setConfidence] = useState(60);
  const [horizonDays, setHorizonDays] = useState(90);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const judgments = useMemo(
    () => personalJudgments.filter((item) => item.eventId === eventId),
    [personalJudgments, eventId],
  );

  const handleCreate = () => {
    setError('');
    if (!judgmentText.trim()) {
      setError('先写下你的判断，再保存。');
      return;
    }
    const record = createPersonalJudgment({
      ownerUserId,
      eventId,
      eventTitle,
      question: question.trim() || '这件事会怎样发展？',
      judgment: judgmentText,
      basis,
      confidence,
      horizonDays,
      detail,
    });
    setPersonalJudgments((prev) => [record, ...prev]);
    setJudgmentText('');
    setBasis('');
    setFormOpen(false);
  };

  const fetchFreshDetail = async (): Promise<EventDetailLike | null> => {
    try {
      const response = await apiFetch(`/api/events/${encodeURIComponent(eventId)}`);
      if (!response.ok) return null;
      const body = (await response.json()) as EventDetailLike;
      if (!body?.event) return null;
      return body;
    } catch {
      return null;
    }
  };

  const handleReview = async (judgment: PersonalJudgment, statusAfter?: JudgmentStatus) => {
    if (busyId) return;
    setBusyId(judgment.id);
    setError('');
    const fresh = (await fetchFreshDetail()) || detail;
    const note =
      statusAfter === 'confirmed'
        ? '用户标记：原判断已被证实。'
        : statusAfter === 'refuted'
          ? '用户标记：原判断已被推翻。'
          : '';
    setPersonalJudgments((prev) =>
      prev.map((item) =>
        item.id === judgment.id
          ? appendJudgmentReview(item, fresh, { trigger: statusAfter ? 'outcome' : 'manual', note, statusAfter })
          : item,
      ),
    );
    setBusyId(null);
  };

  return (
    <section className="border-t border-stone-100 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
          <ClipboardCheck className="h-3.5 w-3.5 text-emerald-600" />
          我的判断（{judgments.length}）
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((value) => !value)}
          className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-bold text-stone-700 hover:bg-stone-50"
        >
          <PencilLine className="h-3 w-3" />
          {formOpen ? '收起' : '写下判断'}
        </button>
      </div>

      <p className="mt-1 text-[10px] leading-4 text-stone-500">
        判断写下后固定当时的证据基线；复评只追加记录，旧判断与旧复评不会被覆盖。
      </p>

      {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}

      {formOpen && (
        <div className="mt-2 space-y-2 border border-stone-200 bg-stone-50 p-2.5">
          <label className="block text-[10px] font-bold text-stone-600">
            你在判断什么
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              className="mt-0.5 w-full border border-stone-300 bg-white px-2 py-1 text-[12px] font-normal text-stone-800"
              placeholder="例如：这款产品会在一年内进入中国市场吗？"
            />
          </label>
          <label className="block text-[10px] font-bold text-stone-600">
            我的判断
            <textarea
              value={judgmentText}
              onChange={(event) => setJudgmentText(event.target.value)}
              rows={3}
              className="mt-0.5 w-full border border-stone-300 bg-white px-2 py-1 text-[12px] font-normal text-stone-800"
              placeholder="我认为这件事意味着什么、会怎样发展。"
            />
          </label>
          <label className="block text-[10px] font-bold text-stone-600">
            依据（可留空）
            <textarea
              value={basis}
              onChange={(event) => setBasis(event.target.value)}
              rows={2}
              className="mt-0.5 w-full border border-stone-300 bg-white px-2 py-1 text-[12px] font-normal text-stone-800"
              placeholder="基于哪些事实、证据或行业经验。"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold text-stone-600">
            <label className="flex items-center gap-1">
              信心
              <select
                value={confidence}
                onChange={(event) => setConfidence(Number(event.target.value))}
                className="border border-stone-300 bg-white px-1 py-0.5 font-normal"
              >
                {[30, 40, 50, 60, 70, 80, 90].map((value) => (
                  <option key={value} value={value}>
                    {value}%
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1">
              观察期
              <select
                value={horizonDays}
                onChange={(event) => setHorizonDays(Number(event.target.value))}
                className="border border-stone-300 bg-white px-1 py-0.5 font-normal"
              >
                {[30, 90, 180, 365].map((value) => (
                  <option key={value} value={value}>
                    {value} 天
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={handleCreate}
            className="inline-flex items-center gap-1 rounded bg-stone-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-stone-800"
          >
            <MessageSquarePlus className="h-3 w-3" />
            保存判断
          </button>
        </div>
      )}

      <ul className="mt-2 space-y-2">
        {judgments.map((item) => (
          <li key={item.id} className="border border-stone-200 bg-white px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${STATUS_STYLES[item.status]}`}>
                {STATUS_LABELS[item.status]}
              </span>
              <span className="font-mono text-[9px] text-stone-400">{item.id}</span>
              <span className="text-[9px] text-stone-400">
                信心 {item.confidence}% · 观察 {item.horizonDays} 天 · 写于 {fmt(item.createdAt)}
              </span>
              {judgmentHorizonPassed(item) && item.status === 'open' && (
                <span className="rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[9px] text-amber-800">
                  观察期已到
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] font-bold text-stone-800">{item.question}</div>
            <div className="mt-0.5 text-[12px] leading-5 text-stone-800">“{item.judgment}”</div>
            {item.basis && <div className="mt-0.5 text-[10px] leading-4 text-stone-500">依据：{item.basis}</div>}
            <div className="mt-0.5 font-mono text-[9px] text-stone-400">
              基线：文章 {item.baseline.articleCount} · 主张 {item.baseline.claims.length} · 来源分组{' '}
              {item.baseline.independenceGroups.length}（{fmt(item.baseline.capturedAt)}）
            </div>

            {item.reviews.length > 0 && (
              <ul className="mt-1.5 space-y-1 border-l-2 border-stone-200 pl-2">
                {item.reviews.map((review) => (
                  <li key={review.id} className="text-[10px] leading-4 text-stone-600">
                    <span className="font-mono text-stone-400">{fmt(review.reviewedAt)}</span>
                    {' · '}
                    {review.trigger === 'outcome' ? '结果标注' : '复评'}
                    {review.statusAfter && (
                      <span className="ml-1 rounded border border-stone-200 bg-stone-50 px-1 text-[9px]">
                        {STATUS_LABELS[review.statusAfter]}
                      </span>
                    )}
                    <div>{review.summary}</div>
                    {review.verdictChanges.length > 0 && (
                      <div className="text-stone-500">
                        {review.verdictChanges.slice(0, 3).map((change, index) => (
                          <span key={index}>
                            “{change.text.slice(0, 30)}…” {change.from}→{change.to}
                            {index < Math.min(2, review.verdictChanges.length - 1) ? '；' : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    {review.note && <div className="text-stone-500">{review.note}</div>}
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleReview(item)}
                disabled={busyId === item.id}
                className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[10px] font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${busyId === item.id ? 'animate-spin' : ''}`} />
                复评（对照当前证据）
              </button>
              <button
                type="button"
                onClick={() => void handleReview(item, 'confirmed')}
                disabled={busyId === item.id}
                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <CheckCircle2 className="h-2.5 w-2.5" />
                标记已验证
              </button>
              <button
                type="button"
                onClick={() => void handleReview(item, 'refuted')}
                disabled={busyId === item.id}
                className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
              >
                <XCircle className="h-2.5 w-2.5" />
                标记已推翻
              </button>
            </div>
          </li>
        ))}
        {judgments.length === 0 && (
          <li className="text-[11px] text-stone-500">
            还没有写下判断。判断只存在你自己的档案里，不会写进事件数据。
          </li>
        )}
      </ul>
    </section>
  );
};
