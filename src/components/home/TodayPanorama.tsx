import React, { useMemo } from 'react';
import { Compass, Hash, Link2, ListOrdered, Target } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { GRADE_META, eventEvidenceGrade } from '../../utils/evidenceGrade';
import { locatePlace } from '../../utils/worldGeo';
import {
  domainDistribution,
  impactDistribution,
  relatedPriorEvents,
  relationDistribution,
  topEvents,
  topKeywords,
} from '../../utils/todayPanorama';

interface TodayPanoramaProps {
  bundles: EventBundle[];
  /** 全库事件：用来找「与过去哪些事有关联」 */
  history: EventBundle[];
  windowLabel: string;
  onOpenEvent?: (eventId: string) => void;
}

function eventText(bundle: EventBundle): string {
  return [bundle.event.canonicalTitle, bundle.event.summary, ...bundle.articles.slice(0, 3).map((article) => article.title)]
    .filter(Boolean)
    .join(' ');
}

function dateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, '0')}`;
}

const Chip: React.FC<{ children: React.ReactNode; tone?: string; title?: string }> = ({ children, tone = 'bg-stone-100 text-stone-700 border-stone-200', title }) => (
  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12.5px] ${tone}`} title={title}>
    {children}
  </span>
);

export const TodayPanorama: React.FC<TodayPanoramaProps> = ({ bundles, history, windowLabel, onOpenEvent }) => {
  const domains = useMemo(() => domainDistribution(bundles), [bundles]);
  const relations = useMemo(() => relationDistribution(bundles), [bundles]);
  const impacts = useMemo(() => impactDistribution(bundles), [bundles]);
  const keywords = useMemo(() => topKeywords(bundles, 10), [bundles]);
  const top = useMemo(() => topEvents(bundles, 5), [bundles]);
  const links = useMemo(
    () =>
      top.slice(0, 3).map((bundle) => ({
        bundle,
        place: locatePlace(eventText(bundle)),
        related: relatedPriorEvents(bundle, history, { limit: 1 }),
      })),
    [top, history]
  );

  if (bundles.length === 0) return null;

  return (
    <section aria-label="今日全景" className="mb-5 rounded-2xl border border-stone-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-stone-200 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-stone-900 text-white">
            <Compass className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-lg font-serif font-black text-stone-950 leading-tight">今日全景</h2>
            <p className="text-[12.5px] text-stone-500">
              {windowLabel} · 哪些领域在发生 · 大家在谈什么 · 前五件事 · 与过去的关联
            </p>
          </div>
        </div>
        <p className="text-[12px] text-stone-400">词频与标签是提示，不是编辑选题；关联只代表词面重合，不代表因果</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* 领域与影响 */}
        <div className="border-b border-stone-200 px-4 py-3 sm:px-5 lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-stone-500">
            <Target className="w-3.5 h-3.5" /> 领域与影响
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {domains.map((item) => (
              <Chip key={item.term} tone="bg-stone-900 text-white border-stone-900">
                {item.term} · {item.count}
              </Chip>
            ))}
          </div>
          {relations.length > 0 && (
            <div className="mt-3 text-[12.5px] text-stone-500">
              涉及机制
              <div className="mt-1 flex flex-wrap gap-1.5">
                {relations.map((item) => (
                  <Chip key={item.term} tone="bg-sky-50 text-sky-800 border-sky-200">
                    {item.term} · {item.count}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          {impacts.length > 0 && (
            <div className="mt-3 text-[12.5px] text-stone-500">
              影响范围
              <div className="mt-1 flex flex-wrap gap-1.5">
                {impacts.map((item) => (
                  <Chip key={item.term} tone="bg-amber-50 text-amber-800 border-amber-200">
                    {item.term} · {item.count}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 今日关键词 */}
        <div className="border-b border-stone-200 px-4 py-3 sm:px-5 lg:col-span-4 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-stone-500">
            <Hash className="w-3.5 h-3.5" /> 今天在谈什么
          </div>
          {keywords.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {keywords.map((item) => (
                <Chip key={item.term} tone="bg-stone-50 text-stone-700 border-stone-200" title={`出现在 ${item.count} 个事件里`}>
                  {item.term}
                  <span className="text-stone-400">{item.count}</span>
                </Chip>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-stone-400">没有可用的标签或重复出现的词。</p>
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-stone-400">
            优先取编辑标签；没有标签时用标题里跨事件重复出现的词补齐。数字是出现的事件数。
          </p>
        </div>

        {/* 前五件事 */}
        <div className="px-4 py-3 sm:px-5 lg:col-span-5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-stone-500">
            <ListOrdered className="w-3.5 h-3.5" /> 前五件事
            <span className="font-normal text-stone-400">按独立来源与今日变化排序</span>
          </div>
          <ol className="mt-2 space-y-1.5">
            {top.map((bundle, index) => {
              const event = bundle.event;
              const grade = eventEvidenceGrade(bundle);
              const place = locatePlace(eventText(bundle));
              return (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => onOpenEvent?.(event.id)}
                    className="group flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-stone-50"
                  >
                    <span className="mt-0.5 w-4 shrink-0 font-mono text-[12.5px] font-bold text-stone-400">{index + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-serif font-bold leading-snug text-stone-900 line-clamp-2 group-hover:text-black">
                        {event.canonicalTitle}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[12px] text-stone-500">
                        <span>{place?.name || '未定位'}</span>
                        <span>·</span>
                        <span>{event.independentSourceCount} 源</span>
                        <span>·</span>
                        <span>{dateLabel(event.firstSeenAt)}</span>
                        <span
                          className="rounded px-1 font-bold"
                          style={{ background: `${GRADE_META[grade.grade].color}22`, color: GRADE_META[grade.grade].color }}
                          title={`证据分级 ${grade.grade}：${GRADE_META[grade.grade].label}`}
                        >
                          证 {grade.grade}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {/* 与过去的关联 */}
      {links.some((link) => link.related.length > 0) && (
        <div className="border-t border-stone-200 bg-stone-50/60 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-stone-500">
            <Link2 className="w-3.5 h-3.5" /> 与过去 30 天的关联
          </div>
          <ul className="mt-1.5 space-y-1">
            {links.map(({ bundle, related }) =>
              related.map((match) => (
                <li key={`${bundle.event.id}-${match.bundle.event.id}`} className="flex flex-wrap items-baseline gap-1.5 text-[12.5px] leading-relaxed">
                  <button
                    type="button"
                    onClick={() => onOpenEvent?.(bundle.event.id)}
                    className="max-w-[42%] truncate font-serif font-bold text-stone-700 hover:text-stone-950"
                    title={bundle.event.canonicalTitle}
                  >
                    {bundle.event.canonicalTitle}
                  </button>
                  <span className="text-stone-400">↳ 关联</span>
                  <button
                    type="button"
                    onClick={() => onOpenEvent?.(match.bundle.event.id)}
                    className="max-w-[42%] truncate font-serif text-stone-600 underline decoration-stone-300 underline-offset-2 hover:text-stone-900"
                    title={match.bundle.event.canonicalTitle}
                  >
                    {dateLabel(match.bundle.event.firstSeenAt)}《{match.bundle.event.canonicalTitle}》
                  </button>
                  <span className="text-stone-400">共同词：{match.shared.join('、')}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </section>
  );
};
