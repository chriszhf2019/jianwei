import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import type { PredictionContract } from '../../types';
import {
  AAR_SURPRISES,
  AAR_SURPRISE_MAP,
  isAarEligible,
  suggestSurprise,
  type AarRecord,
  type AarSurprise,
} from '../../utils/aar';
import { fetchAars, submitAar } from '../../utils/aarClient';

/**
 * AAR 复盘卡：嵌在已结算契约卡的底部。
 * 四问：预期什么（自动带出）、实际什么（自动带出）、差异为什么、保持与改进什么。
 * 每条契约写一次、不可修改；与判错复盘的故障树分开，这里只问这次行动的落差。
 */

interface AarCardBlockProps {
  contract: PredictionContract;
}

export const AarCardBlock: React.FC<AarCardBlockProps> = ({ contract }) => {
  const eligible = isAarEligible(contract);
  const [records, setRecords] = useState<AarRecord[] | null>(null);
  const [open, setOpen] = useState(false);
  const [surprise, setSurprise] = useState<AarSurprise>(() => suggestSurprise(contract));
  const [why, setWhy] = useState('');
  const [keep, setKeep] = useState('');
  const [improve, setImprove] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!eligible) return;
    let alive = true;
    void fetchAars().then((next) => {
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

  const submit = async () => {
    if (why.trim().length < 2 || keep.trim().length < 2 || improve.trim().length < 2) {
      setNotice('四问都要有一句：为什么有这个差异、下次保持什么、改什么。每条至少两个字。');
      return;
    }
    setBusy(true);
    const result = await submitAar({
      contractId: contract.id,
      surprise,
      why: why.trim(),
      keep: keep.trim(),
      improve: improve.trim(),
    });
    setBusy(false);
    if (result.ok) {
      setNotice(null);
      setOpen(false);
      const next = await fetchAars();
      setRecords(next ?? (records || []));
    } else if (result.reason === 'already_recorded') {
      setNotice('这条契约已经复盘过：AAR 写一次不可改，避免事后按结果美化当时的判断。');
      const next = await fetchAars();
      setRecords(next ?? (records || []));
    } else if (result.reason === 'invalid') {
      setNotice('服务端拒绝：三问都要写，各至少两个字。');
    } else if (result.reason === 'offline') {
      setNotice('连不上服务端，复盘没有保存，请稍后重试。');
    } else {
      setNotice('提交失败：只有已结算且有结果的契约能复盘，或请确认已登录。');
    }
  };

  return (
    <div className="pt-2 border-t border-emerald-900">
      {existing ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-serif text-[10px] font-bold text-teal-300">AAR 复盘</span>
            <span className="rounded border border-teal-800 bg-teal-950/50 px-1.5 py-0.5 text-[9px] font-bold text-teal-300">
              {AAR_SURPRISE_MAP.get(existing.surprise)?.label || existing.surprise}
            </span>
          </div>
          <p className="text-[10px] leading-snug text-stone-300">
            <span className="text-stone-500">为什么：</span>
            {existing.why}
          </p>
          <p className="text-[10px] leading-snug text-stone-300">
            <span className="text-stone-500">保持：</span>
            {existing.keep}
          </p>
          <p className="text-[10px] leading-snug text-stone-300">
            <span className="text-stone-500">改进：</span>
            {existing.improve}
          </p>
          <p className="font-mono text-[9px] text-stone-500">
            {existing.createdAt.slice(0, 16).replace('T', ' ')} 登记 · 写一次不可改
          </p>
        </div>
      ) : open ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <ClipboardList className="h-3 w-3 text-teal-400" />
            <span className="font-serif text-[10px] font-bold text-teal-300">
              行动后复盘 · 四问
            </span>
          </div>
          <div className="rounded border border-stone-800 bg-stone-950/70 px-2 py-1.5 text-[9px] leading-snug text-stone-400">
            <div>
              <span className="text-stone-500">当时预期：</span>
              {contract.userPred.confidence}% · {contract.userPred.directionText}
              {contract.userPred.falsifiableIndicator ? `；证伪线：${contract.userPred.falsifiableIndicator}` : ''}
            </div>
            <div className="mt-0.5">
              <span className="text-stone-500">实际结果：</span>
              {contract.actualOutcome}
              {contract.resolutionDate ? `（${contract.resolutionDate.slice(0, 10)} 结算）` : ''}
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {AAR_SURPRISES.map((item) => {
              const active = surprise === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={item.hint}
                  onClick={() => setSurprise(item.key)}
                  className={`rounded border px-1.5 py-0.5 text-[9px] font-bold transition-colors ${
                    active
                      ? 'border-teal-500 bg-teal-900/60 text-teal-200'
                      : 'border-stone-700 bg-stone-950 text-stone-400 hover:border-stone-500'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <textarea
            value={why}
            onChange={(event) => setWhy(event.target.value)}
            rows={2}
            placeholder="差异为什么发生？是信息、假设，还是运气？（必填）"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100"
          />
          <textarea
            value={keep}
            onChange={(event) => setKeep(event.target.value)}
            rows={2}
            placeholder="这次做对了什么，下次继续保持？（必填）"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100"
          />
          <textarea
            value={improve}
            onChange={(event) => setImprove(event.target.value)}
            rows={2}
            placeholder="下次具体改一件什么？（必填，一句就够）"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit()}
              className="rounded bg-teal-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-teal-600 disabled:opacity-50"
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
            结算完别急着翻页：AAR 只问四句——预期什么、实际什么、差异为什么、下次保持与改进什么。
          </p>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setNotice(null);
            }}
            className="flex items-center gap-1 rounded border border-teal-800 bg-teal-950/40 px-2 py-1 text-[10px] font-bold text-teal-300 hover:bg-teal-900/50"
          >
            <ClipboardList className="h-3 w-3" />
            任务复盘
          </button>
        </div>
      )}
    </div>
  );
};
