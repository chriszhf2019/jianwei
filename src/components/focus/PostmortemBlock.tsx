import React, { useEffect, useMemo, useState } from 'react';
import { GitFork } from 'lucide-react';
import type { PredictionContract } from '../../types';
import {
  POSTMORTEM_STAGES,
  POSTMORTEM_STAGE_MAP,
  isPostmortemEligible,
  type PostmortemRecord,
  type PostmortemStage,
} from '../../utils/postmortem';
import { fetchPostmortems, submitPostmortem } from '../../utils/postmortemClient';

/**
 * 判错复盘（故障树式无责归因）：嵌在已结算的契约卡里。
 * 只对双人确认、且用户判错的契约开放；归因到判断链的某一环，写一次不可改。
 * 复盘的措辞只问"哪一环"，不问"谁的错"。
 */

interface PostmortemBlockProps {
  contract: PredictionContract;
}

export const PostmortemBlock: React.FC<PostmortemBlockProps> = ({ contract }) => {
  const eligible = isPostmortemEligible(contract);
  const [records, setRecords] = useState<PostmortemRecord[] | null>(null);
  const [open, setOpen] = useState(false);
  const [stages, setStages] = useState<PostmortemStage[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!eligible) return;
    let alive = true;
    void fetchPostmortems().then((next) => {
      if (alive) setRecords(next ?? []);
    });
    return () => {
      alive = false;
    };
  }, [eligible, contract.id]);

  const existing = useMemo(
    () => (records || []).find((record) => record.contractId === contract.id && record.integrityValid),
    [records, contract.id]
  );

  if (!eligible) return null;

  const toggleStage = (stage: PostmortemStage) => {
    setNotice(null);
    if (stage === 'random') {
      // "运气"与流程环节互斥：选它就清掉其余，反之清掉它。
      setStages((current) => (current.includes('random') ? [] : ['random']));
      return;
    }
    setStages((current) => {
      const withoutRandom = current.filter((item) => item !== 'random');
      return withoutRandom.includes(stage)
        ? withoutRandom.filter((item) => item !== stage)
        : [...withoutRandom, stage];
    });
  };

  const submit = async () => {
    if (stages.length === 0) {
      setNotice('先选至少一个环节：这条判断错在哪一环最说得通。');
      return;
    }
    const randomOnly = stages.length === 1 && stages[0] === 'random';
    if (!randomOnly && note.trim().length < 2) {
      setNotice('归到流程环节，就写一句下一步加什么检查——没有产出的复盘不记。');
      return;
    }
    setBusy(true);
    const result = await submitPostmortem({ contractId: contract.id, stages, note: note.trim() });
    setBusy(false);
    if (result.ok) {
      setNotice(null);
      setOpen(false);
      const next = await fetchPostmortems();
      setRecords(next ?? (records || []));
    } else if (result.reason === 'already_recorded') {
      setNotice('这条契约已经复盘过：归因写一次不可改，避免事后按结果重写解释。');
      const next = await fetchPostmortems();
      setRecords(next ?? (records || []));
    } else if (result.reason === 'invalid') {
      setNotice('服务端拒绝：请检查环节选择与备注内容。');
    } else if (result.reason === 'offline') {
      setNotice('连不上服务端，复盘没有保存，请稍后重试。');
    } else {
      setNotice('提交失败：只有双人确认的错判契约能复盘，或请确认已登录。');
    }
  };

  return (
    <div className="pt-2 border-t border-emerald-900">
      {existing ? (
        <div className="space-y-1">
          <span className="font-serif text-[10px] font-bold text-sky-300">复盘归因</span>
          <div className="flex flex-wrap gap-1">
            {existing.stages.map((stage) => (
              <span
                key={stage}
                className="rounded border border-sky-800 bg-sky-950/50 px-1.5 py-0.5 text-[9px] font-bold text-sky-300"
              >
                {POSTMORTEM_STAGE_MAP.get(stage)?.label || stage}
              </span>
            ))}
          </div>
          {existing.note && (
            <p className="text-[10px] leading-snug text-stone-300">{existing.note}</p>
          )}
          <p className="font-mono text-[9px] text-stone-500">
            {existing.createdAt.slice(0, 16).replace('T', ' ')} 登记 · 写一次不可改
          </p>
        </div>
      ) : open ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <GitFork className="h-3 w-3 text-sky-400" />
            <span className="font-serif text-[10px] font-bold text-sky-300">
              这条判错了 · 错在哪一环
            </span>
          </div>
          <p className="text-[9px] leading-snug text-stone-500">
            只查流程，不查人：选一到多个环节；各环节没问题才选"运气"（只能单选）。
          </p>
          <div className="flex flex-wrap gap-1">
            {POSTMORTEM_STAGES.map((item) => {
              const active = stages.includes(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  title={item.hint}
                  onClick={() => toggleStage(item.key)}
                  className={`rounded border px-1.5 py-0.5 text-[9px] font-bold transition-colors ${
                    active
                      ? 'border-sky-500 bg-sky-900/60 text-sky-200'
                      : 'border-stone-700 bg-stone-950 text-stone-400 hover:border-stone-500'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          {stages.length > 0 && (
            <ul className="space-y-0.5">
              {stages.map((stage) => (
                <li key={stage} className="text-[9px] leading-snug text-stone-500">
                  {POSTMORTEM_STAGE_MAP.get(stage)?.hint}
                </li>
              ))}
            </ul>
          )}
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            placeholder={
              stages.length === 1 && stages[0] === 'random'
                ? '运气也可以写一句（可选）：当时哪些做法事后看仍然是对的'
                : '下一步在哪一环加一道检查？（必填，一句就够）'
            }
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit()}
              className="rounded bg-sky-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-600 disabled:opacity-50"
            >
              {busy ? '提交中…' : '登记复盘'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setNotice(null);
              }}
              className="text-[10px] text-stone-500 hover:text-stone-300"
            >
              取消
            </button>
          </div>
          {notice && <p className="text-[9px] leading-snug text-amber-400">{notice}</p>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] leading-snug text-stone-500">
            判错了不必只记一笔"我错了"：把错误归到具体环节，才知道下次给哪一环加检查。
          </p>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setNotice(null);
            }}
            className="flex items-center gap-1 rounded border border-sky-800 bg-sky-950/40 px-2 py-1 text-[10px] font-bold text-sky-300 hover:bg-sky-900/50"
          >
            <GitFork className="h-3 w-3" />
            复盘这条
          </button>
        </div>
      )}
    </div>
  );
};
