import React, { useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { buildCaseEvidence } from '../../utils/eventCase';
import { fetchShadowJudgments, submitShadowJudgment } from '../../utils/shadowClient';
import type { ShadowJudgmentView } from '../../utils/shadowPool';

interface ShadowJudgmentBlockProps {
  bundle: EventBundle;
}

/**
 * 影子登记：看过、想过、但决定不立约的事件，也把判断留个底。
 * 它不占契约，到期后随事件结局的两人一致裁决一起结算，用来估计"挑题"带来的虚高。
 * 也可以登记"放弃判断"，但必须写一句为什么——没有理由的放弃和遗忘没有区别。
 */
export const ShadowJudgmentBlock: React.FC<ShadowJudgmentBlockProps> = ({ bundle }) => {
  const eventId = bundle.event.id;
  const grade = useMemo(() => buildCaseEvidence(bundle), [bundle]);
  const [items, setItems] = useState<ShadowJudgmentView[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [open, setOpen] = useState(false);
  const [probability, setProbability] = useState('');
  const [rationale, setRationale] = useState('');
  const [kind, setKind] = useState<'shadow' | 'abandon'>('shadow');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchShadowJudgments().then((next) => {
      if (!alive) return;
      if (next) {
        setItems(next);
        setLoadError(false);
      } else {
        setItems((prev) => prev ?? []);
        setLoadError(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const existing = items?.find((item) => item.eventId === eventId) || null;

  if (existing) {
    const outcomeLabel =
      existing.outcome === 'confirmed'
        ? '已裁决：说法被证实'
        : existing.outcome === 'refuted'
          ? '已裁决：说法被推翻'
          : existing.outcome === 'undetermined'
            ? '已裁决：未有定论'
            : existing.outcomeStatus === 'pending'
              ? '等待第二判定（盲态）'
              : existing.outcomeStatus === 'disputed'
                ? '结局有争议'
                : '结局未登记';
    return (
      <div className="mt-2 rounded-lg border border-stone-200 bg-white px-2.5 py-2">
        <p className="flex flex-wrap items-center gap-1.5 text-[10px] text-stone-500">
          <Eye className="h-3 w-3" />
          {existing.kind === 'shadow' ? (
            <>
              已登记影子判断：<span className="font-mono font-bold text-stone-800">{existing.probability}%</span>
              「说法最终成立」
            </>
          ) : (
            '已登记放弃判断（不进入影子样本）'
          )}
          <span className="text-stone-400">· {existing.createdAt.slice(0, 16).replace('T', ' ')}</span>
        </p>
        {existing.rationale && (
          <p className="mt-0.5 text-[10px] leading-snug text-stone-600">理由：{existing.rationale}</p>
        )}
        <p className="mt-0.5 text-[9px] text-stone-400">
          {outcomeLabel} · 登记后不可修改；结算是事件本身，不是你后来的重新解释。
        </p>
      </div>
    );
  }

  const submit = async () => {
    const value = Number(probability);
    if (kind === 'shadow' && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setNotice('先填一个 0–100 的概率。');
      return;
    }
    if (kind === 'abandon' && rationale.trim().length < 2) {
      setNotice('放弃也要写一句为什么（至少 2 个字）。');
      return;
    }
    setSubmitting(true);
    const result = await submitShadowJudgment({
      eventId,
      kind,
      ...(kind === 'shadow' ? { probability: value } : {}),
      rationale,
      title: bundle.event.canonicalTitle,
      // 落盘的是共享证据轴的档位，不是字母档：字母会把 verified 裂成 A/C 两组
      grade: grade.tier,
    });
    setSubmitting(false);
    if (result.ok) {
      setNotice('已登记。到期按事件结局的两人一致裁决结算，不占契约。');
      setOpen(false);
      const next = await fetchShadowJudgments();
      if (next) setItems(next);
    } else if (result.reason === 'already_recorded') {
      setNotice('这个事件已经登记过一次：反事实一旦能改就没有意义，不会记第二次。');
    } else if (result.reason === 'offline') {
      setNotice('提交失败：连不上服务端，没有保存。');
    } else {
      setNotice('提交失败：服务端拒绝，请确认已登录后再试。');
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-dashed border-stone-300 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <p className="text-[10px] leading-snug text-stone-600">
          <span className="font-serif font-bold text-stone-800">不签契约？把判断留个底。</span>
          影子登记不占契约，到期按事件结局结算，用来量出"挑题"挑掉了多少。
        </p>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setNotice(null);
            }}
            className="shrink-0 rounded border border-stone-300 px-2 py-0.5 text-[10px] font-bold text-stone-700 hover:border-stone-500"
          >
            登记影子判断
          </button>
        )}
      </div>

      {loadError && (
        <p className="mt-1 text-[9px] text-amber-800">暂未读到已登记记录；此刻提交会失败，请稍后刷新。</p>
      )}

      {open && (
        <div className="mt-2 space-y-1.5 rounded border border-stone-200 bg-[#FAF8F5] px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setKind('shadow')}
              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                kind === 'shadow' ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-600'
              }`}
            >
              我会怎么判
            </button>
            <button
              type="button"
              onClick={() => setKind('abandon')}
              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                kind === 'abandon' ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-600'
              }`}
            >
              放弃判断
            </button>
            <span className="text-[9px] text-stone-400">每人每条事件只能登记一次。</span>
          </div>
          {kind === 'shadow' && (
            <label className="flex items-center gap-1.5 text-[10px] text-stone-600">
              「这件事的说法最终会被证实」的概率
              <input
                value={probability}
                onChange={(event) => setProbability(event.target.value)}
                inputMode="numeric"
                placeholder="0–100"
                className="w-16 rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-[11px] text-stone-800"
              />
              %
            </label>
          )}
          <input
            value={rationale}
            onChange={(event) => setRationale(event.target.value)}
            placeholder={
              kind === 'shadow'
                ? '一句理由（可选）：为什么是这个数'
                : '为什么放弃判断（必填，至少 2 个字）：信息不足？与你无关？没有信息优势？'
            }
            className="w-full rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] text-stone-800"
          />
          {notice && <p className="text-[9px] leading-snug text-amber-800">{notice}</p>}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit()}
              className="rounded bg-stone-900 px-2 py-0.5 text-[10px] font-serif font-bold text-white hover:bg-[#E3120B] disabled:opacity-40"
            >
              {submitting ? '提交中…' : '登记'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setNotice(null);
              }}
              className="text-[10px] text-stone-500 hover:text-stone-800"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
