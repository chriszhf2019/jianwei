import React, { useMemo } from 'react';
import { RotateCcw, Scale } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { useLocalState } from '../../hooks/useLocalState';
import {
  ACH_RATING_CYCLE,
  RATING_LABEL,
  applyAchOverrides,
  buildAchMatrix,
  type AchOverrideMap,
  type AchRating,
} from '../../utils/ach';

const RATING_STYLE: Record<AchRating, { symbol: string; cls: string }> = {
  consistent: { symbol: '✓', cls: 'bg-emerald-50 text-emerald-700' },
  inconsistent: { symbol: '✕', cls: 'bg-red-50 text-red-700' },
  'not-applicable': { symbol: '–', cls: 'bg-stone-50 text-stone-400' },
};

const KIND_LABEL = {
  claim: '主张',
  counter: '相反说法',
  residual: '其他可能',
} as const;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 案卷 ③ 里的竞争假说矩阵：把"两种说法哪个准"升级为假说 × 证据的排除表。
 * 自动判定是草稿，点格子可改判；改判存在本机，不改变服务端数据。
 */
export const AchBlock: React.FC<{ bundle: EventBundle }> = ({ bundle }) => {
  const [allOverrides, setAllOverrides] = useLocalState<Record<string, AchOverrideMap>>(
    'ach-judgments',
    {},
    { version: 1 }
  );
  const eventId = bundle.event.id;
  const eventOverrides = allOverrides[eventId];

  const matrix = useMemo(() => {
    const base = buildAchMatrix(bundle);
    return base ? applyAchOverrides(base, eventOverrides) : null;
  }, [bundle, eventOverrides]);

  if (!matrix) return null;

  const cycle = (rowId: string, hypothesisId: string, current: AchRating) => {
    const next = ACH_RATING_CYCLE[(ACH_RATING_CYCLE.indexOf(current) + 1) % ACH_RATING_CYCLE.length];
    setAllOverrides((prev) => {
      const eventMap = prev[eventId] || {};
      const rowMap = eventMap[rowId] || {};
      return { ...prev, [eventId]: { ...eventMap, [rowId]: { ...rowMap, [hypothesisId]: next } } };
    });
  };

  const resetOverrides = () => {
    setAllOverrides((prev) => {
      const next = { ...prev };
      delete next[eventId];
      return next;
    });
  };

  const applicableRows = matrix.rows.filter((row) =>
    Object.values(row.ratings).some((value) => value !== 'not-applicable')
  ).length;
  const leaderLabel = (hypothesisId: string) => {
    const item = matrix.tally.find((entry) => entry.hypothesisId === hypothesisId);
    return `${item?.code || hypothesisId}（${item?.inconsistent ?? 0} 条）`;
  };
  const touchedCount = matrix.tally.filter((entry) => entry.applicable > 0).length;
  const excludedLabel = matrix.tally
    .filter((entry) => entry.applicable > 0 && !matrix.leaders.includes(entry.hypothesisId))
    .map((entry) => `${entry.code}（${entry.inconsistent} 条）`);

  let summary: string;
  if (applicableRows === 0) {
    summary = '还没有证据行能对假说作出判定；先补来源，或点格子人工改判。';
  } else if (matrix.leaders.length === touchedCount && touchedCount > 1) {
    summary = '现有证据对每条被触及的假说态度相同，暂时分不开。';
  } else {
    summary = `被排除最少：${matrix.leaders.map(leaderLabel).join('、')}${
      excludedLabel.length > 0 ? `；已被排除：${excludedLabel.join('、')}` : ''
    }。`;
  }

  const missingRows = matrix.rows.filter((row) => row.kind === 'missing');

  return (
    <div className="mt-2 rounded-lg border border-stone-200 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <p className="inline-flex items-center gap-1 text-[10px] font-serif font-bold text-stone-700">
          <Scale className="h-3 w-3" />
          竞争假说矩阵（ACH）
        </p>
        <span className="text-[9px] text-stone-400">先排除，后比较</span>
      </div>
      <p className="mt-0.5 text-[9px] leading-snug text-stone-500">
        逐条问"这条证据与哪条假说矛盾"，取被排除最少的一条；不是投票，也不看谁得到的支持多。
      </p>

      <div className="mt-1.5 overflow-x-auto">
        <table className="w-full min-w-[340px] border-collapse text-[10px]">
          <thead>
            <tr>
              <th className="w-[44%] border-b border-stone-200 py-1 pr-1 text-left font-serif font-normal text-stone-500">
                证据
              </th>
              {matrix.hypotheses.map((hypothesis) => (
                <th key={hypothesis.id} className="w-[18%] border-b border-stone-200 px-1 py-1 align-top text-center">
                  <span className="block text-[8px] font-normal text-stone-400">{KIND_LABEL[hypothesis.kind]}</span>
                  <span className="block font-mono text-[11px] font-bold text-stone-800">{hypothesis.code}</span>
                  <span
                    className="mt-0.5 block text-[9px] font-normal leading-tight text-stone-500"
                    title={hypothesis.text}
                  >
                    {clip(hypothesis.text, 24)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => (
              <tr key={row.id} className="border-b border-stone-100 last:border-b-0">
                <td className="py-1 pr-1 align-top">
                  <p className="text-[10px] leading-snug text-stone-700" title={row.text}>
                    {clip(row.text, 60)}
                  </p>
                  <p className="mt-0.5 text-[9px] text-stone-400">
                    {row.kind === 'missing'
                      ? '待补证据'
                      : row.kind === 'contradiction'
                        ? '相反证据'
                        : row.sourceCount > 0
                          ? `${row.sourceCount} 个来源`
                          : '报道'}
                    {row.official ? ' · 官方/一手' : ''}
                  </p>
                </td>
                {matrix.hypotheses.map((hypothesis) => {
                  const rating = row.ratings[hypothesis.id];
                  const style = RATING_STYLE[rating];
                  const manual = Boolean(eventOverrides?.[row.id]?.[hypothesis.id]);
                  return (
                    <td key={hypothesis.id} className="p-0.5 text-center align-middle">
                      <button
                        type="button"
                        onClick={() => cycle(row.id, hypothesis.id, rating)}
                        title={`${RATING_LABEL[rating]}${manual ? '（已人工改判）' : '（自动草稿）'}；点击切换`}
                        aria-label={`${hypothesis.code} 列：${RATING_LABEL[rating]}，点击切换`}
                        className={`h-6 w-full rounded border text-[10px] font-bold ${style.cls} ${
                          manual ? 'border-dashed border-stone-400' : 'border-transparent'
                        }`}
                      >
                        {style.symbol}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            {matrix.rows.length === 0 && (
              <tr>
                <td colSpan={matrix.hypotheses.length + 1} className="py-2 text-center text-[10px] text-stone-400">
                  还没有证据行。
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="pt-1 pr-1 text-[9px] font-serif font-bold text-stone-500">被排除（条）</td>
              {matrix.tally.map((entry) => (
                <td
                  key={entry.hypothesisId}
                  className={`pt-1 text-center font-mono text-[10px] ${
                    matrix.leaders.includes(entry.hypothesisId) ? 'font-bold text-emerald-800' : 'text-stone-600'
                  }`}
                >
                  {entry.inconsistent}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="mt-1 text-[10px] leading-snug text-stone-700">{summary}</p>
      {matrix.notes.map((note) => (
        <p key={note} className="mt-0.5 text-[9px] leading-snug text-amber-800">
          {note}
        </p>
      ))}

      {missingRows.length > 0 && (
        <div className="mt-1 rounded bg-stone-50 px-1.5 py-1">
          <p className="text-[9px] font-serif font-bold text-stone-500">能区分假说的证据还缺什么</p>
          <ul className="mt-0.5 list-disc space-y-0.5 pl-3 text-[10px] leading-snug text-stone-600">
            {missingRows.map((row) => (
              <li key={row.id}>{clip(row.text, 70)}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[9px] text-stone-400">
        <span>
          自动草稿按主张-证据关系与相似度 ≥ 0.5 判定；点格子改判
          {matrix.overriddenCells > 0 ? `（本事件已改 ${matrix.overriddenCells} 处）` : ''}
        </span>
        {matrix.overriddenCells > 0 && (
          <button
            type="button"
            onClick={resetOverrides}
            className="inline-flex items-center gap-0.5 hover:text-stone-700"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            恢复自动
          </button>
        )}
      </div>
      <p className="mt-0.5 text-[9px] leading-snug text-stone-400">
        如果一方有动机误导，最"支持"某条假说的证据也可能是被安排的——先查出处，再决定信不信。
      </p>
    </div>
  );
};
