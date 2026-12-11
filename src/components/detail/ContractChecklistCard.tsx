import React, { useMemo } from 'react';
import { CheckCircle2, CircleAlert, PlaneTakeoff, XCircle } from 'lucide-react';
import {
  buildContractChecklist,
  type ContractChecklistDraft,
} from '../../utils/contractChecklist';

/**
 * 起飞前检查单：签订预测契约之前逐项核对。
 * 硬性项（红）不过就不能起飞；建议项（黄）只提示。
 */

interface ContractChecklistCardProps extends ContractChecklistDraft {}

export const ContractChecklistCard: React.FC<ContractChecklistCardProps> = (props) => {
  const checklist = useMemo(() => buildContractChecklist(props), [
    props.question,
    props.falsifiable,
    props.resolutionCriteria,
    props.premises,
    props.confidence,
    props.targetVerificationDate,
    props.createdAt,
    props.dataCutoffAt,
  ]);

  return (
    <div className="rounded-xl border border-stone-700 bg-stone-950 px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PlaneTakeoff className="h-3.5 w-3.5 text-emerald-400" />
          <span className="font-serif text-[11px] font-bold text-stone-100">起飞前检查单</span>
          <span className="font-mono text-[10px] text-stone-500">立约前逐项核对</span>
        </div>
        <span
          className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
            checklist.ready
              ? 'bg-emerald-900/60 text-emerald-300'
              : 'bg-red-950/60 text-red-300'
          }`}
        >
          {checklist.passed}/{checklist.total} 通过 · {checklist.ready ? '可以起飞' : '硬性项未过'}
        </span>
      </div>
      <ul className="space-y-1">
        {checklist.items.map((item) => (
          <li key={item.id} className="flex items-start gap-1.5 text-[10px] leading-snug">
            {item.pass ? (
              <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
            ) : item.severity === 'required' ? (
              <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-red-400" />
            ) : (
              <CircleAlert className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
            )}
            <span className={item.pass ? 'text-stone-400' : 'text-stone-300'}>
              <span className={item.pass ? '' : item.severity === 'required' ? 'text-red-300' : 'text-amber-300'}>
                {item.label}
              </span>
              <span className="text-stone-600"> · {item.detail}</span>
              {!item.pass && <span className="text-stone-500">（{item.reason}）</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[9px] leading-snug text-stone-500">
        硬性项全部通过才可签订；建议项不挡签字，但每一项不过都会写进这份契约的复核提示。
      </p>
    </div>
  );
};
