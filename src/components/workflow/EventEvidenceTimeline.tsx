import React, { useMemo } from 'react';
import { Clock3, ExternalLink } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { TIMELINE_STAGE_META, buildEvidenceTimeline } from '../../utils/eventTimeline';

interface EventEvidenceTimelineProps {
  bundle: EventBundle;
}

const VERIFICATION_LABEL: Record<string, string> = {
  quote_verified: '逐字已核',
  quote_not_found: '逐字未对上',
  linked: '待核验',
  paraphrase: '转述',
  unverified: '未核验',
};

function dateTimeLabel(value: string, timeKnown: boolean): string {
  if (!timeKnown) return '时间未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${String(day).padStart(2, '0')} ${hours}:${minutes}`;
}

/**
 * 证据与时间线：谁先说了什么、何时被第二家确认、哪一步出现相反说法。
 * 只呈现站内可核对的东西；不推断因果，也不替用户下结论。
 */
export const EventEvidenceTimeline: React.FC<EventEvidenceTimelineProps> = ({ bundle }) => {
  const nodes = useMemo(() => buildEvidenceTimeline(bundle), [bundle]);
  if (nodes.length === 0) return null;

  const firstAt = nodes.find((node) => node.isFirst)?.at || bundle.event.firstSeenAt;
  const latestAt = nodes[nodes.length - 1].at;
  const totalEvidence = nodes.reduce((sum, node) => sum + node.evidence.length, 0);
  const verified = nodes.reduce((sum, node) => sum + node.verifiedCount, 0);
  const corrections = nodes.filter((node) => node.stage === 'correction').length;

  return (
    <section aria-label="证据与时间线" className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h4 className="flex items-center gap-1.5 text-[12.5px] font-serif font-black text-stone-900">
          <Clock3 className="h-3.5 w-3.5" />
          证据与时间线
        </h4>
        <span className="text-[12px] font-mono text-stone-400">
          {dateTimeLabel(firstAt, true)} 起 · {nodes.length} 篇 · {totalEvidence} 条证据
          {verified > 0 ? ` · ${verified} 条逐字已核` : ''}
          {corrections > 0 ? ` · ${corrections} 步相反说法` : ''}
        </span>
      </div>
      <p className="mt-0.5 text-[12px] leading-snug text-stone-400">
        按报道时间排列。「多源确认」只代表出现第二家独立来源，「逐字核对」只代表引文与原文一致，都不代表官方确认。
      </p>

      <ol className="mt-2 space-y-0">
        {nodes.map((node, index) => {
          const meta = TIMELINE_STAGE_META[node.stage];
          const last = index === nodes.length - 1;
          const quotes = node.evidence.filter((entry) => entry.quote).slice(0, 2);
          return (
            <li key={node.articleId} className="relative flex gap-2 pb-2.5 last:pb-0">
              {/* 轨道 */}
              <div className="flex w-3 shrink-0 flex-col items-center">
                <span
                  className="mt-1 h-2 w-2 rounded-full ring-2 ring-white"
                  style={{ backgroundColor: meta.color }}
                />
                {!last && <span className="mt-0.5 w-px flex-1 bg-stone-200" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="font-mono text-[12px] text-stone-400">{dateTimeLabel(node.at, node.timeKnown)}</span>
                  <span
                    className="rounded px-1 py-0.5 text-[10.5px] font-serif font-bold"
                    style={{ background: `${meta.color}22`, color: meta.color }}
                    title={meta.hint}
                  >
                    {node.isFirst ? '首次披露' : meta.label}
                  </span>
                  <span className="truncate text-[12px] text-stone-500">{node.sourceName}</span>
                  {node.sourceUrl && (
                    <a
                      href={node.sourceUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-0.5 text-[12px] text-stone-400 hover:text-stone-700"
                      title="打开原始来源"
                    >
                      <ExternalLink className="h-2.5 w-2.5" />
                      原文
                    </a>
                  )}
                </div>
                <p className="mt-0.5 text-[12.5px] font-serif leading-snug text-stone-800 line-clamp-2">{node.title}</p>
                {node.evidence.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px] text-stone-500">
                    <span>{node.evidence.length} 条证据</span>
                    {node.verifiedCount > 0 && <span className="text-emerald-700">{node.verifiedCount} 条逐字已核</span>}
                    {node.contradictCount > 0 && <span className="text-amber-700">{node.contradictCount} 条相反说法</span>}
                  </div>
                )}
                {quotes.length > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[10.5px] text-stone-400 hover:text-stone-700">看引文与核验状态</summary>
                    <ul className="mt-1 space-y-1">
                      {quotes.map((entry) => (
                        <li key={entry.id} className="rounded border border-stone-100 bg-stone-50 px-1.5 py-1">
                          <p className="text-[12px] leading-snug text-stone-600 line-clamp-2">“{entry.quote}”</p>
                          <p className="mt-0.5 font-mono text-[10.5px] text-stone-400">
                            {entry.sourceName} · {VERIFICATION_LABEL[entry.verification] || entry.verification}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-1.5 border-t border-stone-100 pt-1 text-[10.5px] leading-snug text-stone-400">
        时间取报道发布时间，取不到时用事件首次入库时间兜底并标「时间未知」；最近一次 {dateTimeLabel(latestAt, nodes[nodes.length - 1].timeKnown)}。
      </p>
    </section>
  );
};
