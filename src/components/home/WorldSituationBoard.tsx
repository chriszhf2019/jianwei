import React, { useMemo, useState } from 'react';
import {
  Globe2,
  MapPin,
  Crosshair,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Star,
  CircleHelp,
  Radio,
  AlertTriangle,
  Eye,
} from 'lucide-react';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import countriesTopo from 'world-atlas/countries-110m.json';
import { NewsArticle } from '../../types';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { getArticleCanonicalCategory } from '../../utils/categoryClassifier';
import { matchesNewsInterestGroups } from '../../utils/sectorTaxonomy';
import { locatePlace, WORLD_PLACES, type GeoPlace } from '../../utils/worldGeo';
import {
  GRADE_META,
  DEVIATION_COLOR,
  eventEvidenceGrade,
  deviationStats,
  evidenceColorForAverage,
  averageEvidenceScore,
  type DeviationStats,
} from '../../utils/evidenceGrade';

const DAY_MS = 24 * 3600 * 1000;
/** 基线窗口：今日（滚动 24h）之前 6 天 */
const BASELINE_DAYS = 6;

const MAP_WIDTH = 800;
const MAP_HEIGHT = 420;

const projection = geoNaturalEarth1().fitExtent(
  [[12, 12], [MAP_WIDTH - 12, MAP_HEIGHT - 12]],
  { type: 'Sphere' } as never
);
const pathOf = geoPath(projection);
const WORLD_TOPOLOGY = countriesTopo as unknown as {
  objects: { countries: unknown };
};
const COUNTRY_PATHS = (
  feature(WORLD_TOPOLOGY as never, WORLD_TOPOLOGY.objects.countries as never) as unknown as {
    features: unknown[];
  }
).features.map((country) => pathOf(country as never) || '');

const CATEGORY_COLOR: Record<string, string> = {
  AI: '#fb7185',
  财经: '#34d399',
  科技: '#38bdf8',
  IT: '#c084fc',
  教育: '#fbbf24',
};
const DEFAULT_COLOR = '#e11d48';

interface LocatedEvent {
  bundle: EventBundle;
  place: GeoPlace | null;
  category: string;
  interest: boolean;
}

interface PlaceGroup {
  id: string;
  name: string;
  place: GeoPlace | null;
  count: number;
  interestCount: number;
  color: string;
  events: LocatedEvent[];
  /** 前 6 日均值与该地的偏离 */
  deviation: DeviationStats | null;
  /** 该地事件的证据均分（A=4 … D=1） */
  evidenceScore: number | null;
}

type MapLayer = 'volume' | 'deviation' | 'evidence';

function eventText(bundle: EventBundle): string {
  return [
    bundle.event.canonicalTitle,
    bundle.event.summary,
    ...bundle.articles.slice(0, 3).flatMap((article) => [article.title, article.summary]),
  ]
    .filter(Boolean)
    .join(' ');
}

function dominantCategory(events: LocatedEvent[]): string {
  const counts = new Map<string, number>();
  for (const item of events) counts.set(item.category, (counts.get(item.category) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'AI';
}

function preliminaryOf(item: LocatedEvent) {
  const { bundle } = item;
  const event = bundle.event;
  const names = [...new Set(bundle.articles.map((article) => article.sourceName).filter(Boolean))];
  const verified = bundle.evidence.filter((entry) => entry.verification === 'quote_verified').length;
  const fact = (event.summary || event.canonicalTitle || '').replace(/\s+/g, ' ').trim();
  const sourcesLine =
    names.length > 1
      ? `${names.length} 家媒体：${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}`
      : `目前只有 ${names[0] || '单一来源'} 一家报道`;
  const grade = eventEvidenceGrade(bundle);
  const evidenceLine = `${
    event.independentSourceCount >= 2
      ? `独立来源 ${event.independentSourceCount} 家；${bundle.claims.length} 条主张里 ${verified} 条有逐字引文`
      : `单一来源，先当线索；${bundle.claims.length} 条主张，${verified} 条有逐字引文`
  } · 证据分级 ${grade.grade}（${GRADE_META[grade.grade].label}）`;
  let watch = '等第二家媒体跟进或官方回应';
  if (event.delta.contradictions.length > 0) {
    watch = `有 ${event.delta.contradictions.length} 条相反说法，先核对矛盾点`;
  } else if (event.delta.missingEvidence.length > 0) {
    watch = `还缺 ${event.delta.missingEvidence.length} 项关键证据`;
  } else if (event.state === 'changed') {
    watch = '事件刚有新进展，优先看时间线变化';
  }
  return { fact, sourcesLine, evidenceLine, watch };
}

/**
 * 头条卡片的「为什么值得看」：只用站内可核对的字段组织一句话，
 * 先回答「凭什么值得我花时间」，证据成色放在角标，不占主句。
 */
function headlineWhy(item: LocatedEvent, dev: DeviationStats | null): string {
  const event = item.bundle.event;
  const verified = item.bundle.evidence.filter((entry) => entry.verification === 'quote_verified').length;
  const parts: string[] = [];
  if (event.delta.contradictions.length > 0) {
    parts.push(`有 ${event.delta.contradictions.length} 条相反说法，先核对矛盾点`);
  } else if (event.independentSourceCount >= 2) {
    parts.push(`${event.independentSourceCount} 家独立来源同时报道${verified > 0 ? `，${verified} 处逐字可查` : ''}`);
  } else {
    parts.push('单一来源，先当线索');
  }
  if (dev && (dev.tone === 'high' || dev.tone === 'above')) {
    const ratio = Number.isFinite(dev.ratio) ? `${dev.ratio.toFixed(1)}×` : '新出现';
    parts.push(`${item.place?.name || '该地'}今日活跃度为基线的 ${ratio}`);
  }
  if (event.state === 'changed') parts.push('今天有新进展');
  return parts.join('；');
}

function deviationLine(dev: DeviationStats): string {
  const ratio = Number.isFinite(dev.ratio) ? `${dev.ratio.toFixed(1)}×` : '新出现';
  const sigma = dev.sigma === null ? '' : ` · ${dev.sigma >= 0 ? '+' : ''}${dev.sigma.toFixed(1)}σ`;
  return `${ratio}${sigma}`;
}

function timeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

type HubJumpSection = 'signals' | 'sources' | 'regions' | 'advisor';

interface WorldSituationBoardProps {
  events: EventBundle[];
  windowLabel: string;
  interestGroups: string[];
  /** 全库事件（用于算「今日 vs 前 6 日」基线）；不传则偏离图层不可用 */
  baselineEvents?: EventBundle[];
  /** 已关注的事件数：在状态条里显示，并可跳到下方进展区 */
  followedEventCount?: number;
  /** 已关注的事件 id：头条卡上标出「你已关注」 */
  followedEventIds?: string[];
  /** 待补正文篇数（来自情报中心队列）；不传就不显示这一项 */
  pendingBackfill?: number;
  onOpenEvent?: (eventId: string) => void;
  onSelectArticle: (article: NewsArticle) => void;
  /** 深挖入口：信号 / 来源健康 / 地区 / 推演 */
  onOpenHubSection?: (section: HubJumpSection) => void;
}

export const WorldSituationBoard: React.FC<WorldSituationBoardProps> = ({
  events,
  windowLabel,
  interestGroups,
  baselineEvents,
  followedEventCount = 0,
  followedEventIds,
  pendingBackfill,
  onOpenEvent,
  onSelectArticle,
  onOpenHubSection,
}) => {
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [onlyInterest, setOnlyInterest] = useState(false);
  const followedIdSet = useMemo(() => new Set(followedEventIds || []), [followedEventIds?.join('|')]);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [layer, setLayer] = useState<MapLayer>('volume');
  const interestSignature = interestGroups.join('|');
  const isRolling24h = windowLabel.includes('24');
  const baselineAvailable = Boolean(baselineEvents && baselineEvents.length > 0 && isRolling24h);

  const located = useMemo<LocatedEvent[]>(
    () =>
      events.map((bundle) => ({
        bundle,
        place: locatePlace(eventText(bundle)),
        category: getArticleCanonicalCategory(bundle.articles[0] || ({} as NewsArticle)),
        interest:
          interestGroups.length > 0 &&
          bundle.articles.some((article) => matchesNewsInterestGroups(article, interestGroups)),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, interestSignature]
  );

  const pool = useMemo(
    () => (onlyInterest ? located.filter((item) => item.interest) : located),
    [located, onlyInterest]
  );

  // 基线：今日之前 6 天里，每个地点每天平均出现多少事件（同口径：事件聚类 + 地点词典）
  const baseline = useMemo(() => {
    if (!baselineAvailable || !baselineEvents) return null;
    const now = Date.now();
    const prevStart = now - 7 * DAY_MS;
    const prevEnd = now - DAY_MS;
    const perPlace = new Map<string, number>();
    let previousTotal = 0;
    for (const bundle of baselineEvents) {
      const ts = Date.parse(bundle.event.firstSeenAt);
      if (!Number.isFinite(ts) || ts < prevStart || ts >= prevEnd) continue;
      previousTotal += 1;
      const place = locatePlace(eventText(bundle));
      const key = place?.id || 'unknown';
      perPlace.set(key, (perPlace.get(key) || 0) + 1);
    }
    return { perPlace, previousTotal, days: BASELINE_DAYS };
  }, [baselineEvents, baselineAvailable]);

  const globalDeviation = useMemo(() => {
    if (!baseline) return null;
    return deviationStats(located.length, baseline.previousTotal, baseline.days);
  }, [baseline, located.length]);

  const groups = useMemo<PlaceGroup[]>(() => {
    const map = new Map<string, LocatedEvent[]>();
    for (const item of pool) {
      const key = item.place?.id || 'unknown';
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()].map(([id, list]) => {
      const sorted = [...list].sort((a, b) => {
        if (a.interest !== b.interest) return a.interest ? -1 : 1;
        if (b.bundle.event.independentSourceCount !== a.bundle.event.independentSourceCount) {
          return b.bundle.event.independentSourceCount - a.bundle.event.independentSourceCount;
        }
        return b.bundle.event.firstSeenAt.localeCompare(a.bundle.event.firstSeenAt);
      });
      const category = dominantCategory(sorted);
      const prevCount = baseline?.perPlace.get(id) || 0;
      return {
        id,
        name: sorted[0]?.place?.name || '未定位',
        place: sorted[0]?.place || null,
        count: sorted.length,
        interestCount: sorted.filter((item) => item.interest).length,
        color: CATEGORY_COLOR[category] || DEFAULT_COLOR,
        events: sorted,
        deviation: baseline ? deviationStats(sorted.length, prevCount, baseline.days) : null,
        evidenceScore: averageEvidenceScore(sorted.map((item) => item.bundle)),
      };
    });
  }, [pool, baseline]);

  const markerGroups = useMemo(
    () => groups.filter((group) => group.place).sort((a, b) => b.count - a.count),
    [groups]
  );
  const unknownGroup = groups.find((group) => group.id === 'unknown');
  const hottest = markerGroups[0] || unknownGroup || null;
  const active = groups.find((group) => group.id === selectedPlaceId) || hottest;

  const stats = useMemo(() => {
    const sources = new Set<string>();
    for (const item of pool) {
      for (const article of item.bundle.articles) {
        if (article.sourceName) sources.add(article.sourceName);
      }
    }
    return {
      events: pool.length,
      places: markerGroups.length,
      sources: sources.size,
      interest: pool.filter((item) => item.interest).length,
      multiSource: pool.filter((item) => item.bundle.event.independentSourceCount >= 2).length,
    };
  }, [pool, markerGroups.length]);

  // 风险与缺口计数：只用现成事件派生，读不到就不硬编。
  const overview = useMemo(() => {
    const rankByEvidence = [...pool].sort((a, b) => {
      const bySource = b.bundle.event.independentSourceCount - a.bundle.event.independentSourceCount;
      if (bySource !== 0) return bySource;
      return (b.bundle.articles.length || 0) - (a.bundle.articles.length || 0);
    });
    const topMulti = rankByEvidence.find((item) => item.bundle.event.independentSourceCount >= 2) || null;
    const contradictory = pool.filter((item) => item.bundle.event.delta.contradictions.length > 0).length;
    const singleSource = pool.filter((item) => item.bundle.event.independentSourceCount <= 1).length;
    return { topMulti, contradictory, singleSource };
  }, [pool]);

  // 今日头条：大屏第一屏先讲「是什么」，排序看独立来源、今日变化、兴趣与地点偏离；
  // 优先覆盖不同地点，避免三件事全在一个城市。
  const headlines = useMemo(() => {
    const devByPlace = new Map(groups.map((group) => [group.id, group.deviation]));
    const scored = pool
      .map((item) => {
        const event = item.bundle.event;
        const dev = item.place ? devByPlace.get(item.place.id) || null : null;
        let score = event.independentSourceCount * 3 + Math.min(3, item.bundle.articles.length);
        if (event.state === 'changed') score += 2;
        if (item.interest) score += 2;
        if (event.delta.contradictions.length > 0) score += 1;
        if (dev && (dev.tone === 'high' || dev.tone === 'above')) score += 2;
        return { item, dev, score };
      })
      .sort((a, b) => b.score - a.score);
    const picked: { item: LocatedEvent; dev: DeviationStats | null }[] = [];
    const usedPlaces = new Set<string>();
    for (const candidate of scored) {
      if (picked.length >= 3) break;
      const key = candidate.item.place?.id || 'unknown';
      if (usedPlaces.has(key)) continue;
      usedPlaces.add(key);
      picked.push(candidate);
    }
    for (const candidate of scored) {
      if (picked.length >= 3) break;
      if (!picked.includes(candidate)) picked.push(candidate);
    }
    return picked.map(({ item, dev }) => ({ item, dev, why: headlineWhy(item, dev) }));
  }, [pool, groups]);

  const topPlace = markerGroups[0] || null;

  const jumpToFocusProgress = () => {
    if (typeof document === 'undefined') return;
    document.getElementById('focus-progress')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const labelIds = new Set(markerGroups.slice(0, 5).map((group) => group.id));
  if (active?.place) labelIds.add(active.id);

  return (
    <section
      aria-label="今日世界态势大屏"
      className="mb-5 rounded-2xl border-2 border-stone-900 bg-stone-950 text-stone-100 shadow-lg overflow-hidden"
    >
      <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-stone-800 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#E3120B] text-white shrink-0 mt-0.5">
            <Globe2 className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl sm:text-2xl font-serif font-black text-white tracking-tight">
                今日世界态势
              </h2>
              <span className="px-2 py-0.5 rounded bg-stone-800 border border-stone-700 font-mono text-[12.5px] text-emerald-400">
                {windowLabel} · 滚动窗口
              </span>
            </div>
            <p className="text-[13px] text-stone-400 mt-0.5">
              先看今天最该知道的事，再看地图分布 · 点地点看初步分析，点事件进档案核对证据
            </p>
          </div>
        </div>

        {interestGroups.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setOnlyInterest((value) => !value);
              setSelectedPlaceId(null);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[13px] font-serif font-bold transition-colors shrink-0 ${
              onlyInterest
                ? 'bg-amber-400 text-stone-950 border-amber-300'
                : 'bg-stone-900 text-amber-200 border-amber-700/60 hover:bg-stone-800'
            }`}
            title="只看与设置里兴趣领域相关的事件"
          >
            <Star className="w-3.5 h-3.5" />
            只看我的兴趣{stats.interest > 0 ? ` · ${stats.interest}` : ''}
          </button>
        )}
      </div>

      {stats.events > 0 && (
        <div className="border-b border-stone-800 bg-stone-900/30 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex items-center gap-1.5 text-[12.5px] font-serif font-bold text-amber-200">
              <Radio className="w-3.5 h-3.5" /> 今天最该知道的 {headlines.length} 件事
            </div>
            <div className="text-[12px] text-stone-500">
              按独立来源、今日变化与你的兴趣排序 · 证据分级只是角标
            </div>
          </div>
          <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-2">
            {headlines.map(({ item, why }) => {
              const event = item.bundle.event;
              const info = eventEvidenceGrade(item.bundle);
              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => onOpenEvent?.(event.id)}
                  className="group rounded-lg border border-stone-800 bg-stone-950/70 px-3 py-2 text-left transition-colors hover:border-stone-600 hover:bg-stone-900"
                  title="进入事件档案看全部报道与证据"
                >
                  <div className="flex items-start gap-2">
                    <span className="flex-1 min-w-0 text-[13px] font-serif font-bold leading-snug text-stone-100 line-clamp-2 group-hover:text-white">
                      {event.canonicalTitle}
                    </span>
                    <span
                      className="mt-0.5 shrink-0 rounded px-1 py-0.5 font-mono text-[12px] font-bold"
                      style={{ background: `${GRADE_META[info.grade].color}22`, color: GRADE_META[info.grade].color }}
                      title={`证据分级 ${info.grade}：${GRADE_META[info.grade].label}（独立来源 ${info.independentSources}，逐字引文 ${info.quoteVerified}）`}
                    >
                      {info.grade}
                    </span>
                  </div>
                  <div className="mt-1 text-[12.5px] leading-snug text-stone-400 line-clamp-2">{why}</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-[12px] text-stone-500">
                    <MapPin className="w-3 h-3" />
                    <span>{item.place?.name || '未定位'}</span>
                    <span>·</span>
                    <span>{timeLabel(event.firstSeenAt)}</span>
                    {followedIdSet.has(event.id) ? (
                      <span className="text-sky-300">· 你已关注</span>
                    ) : (
                      item.interest && <span className="text-amber-300">· 与关注词相关</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12.5px] text-stone-400">
            <span className="text-stone-300">
              {stats.events} 件 · {stats.places} 地 · {stats.sources} 源 · {stats.multiSource} 件多源印证
            </span>
            {globalDeviation && (
              <span
                title={`今日事件数 vs 前 ${BASELINE_DAYS} 日日均（${globalDeviation.baselineMean.toFixed(1)} 件/日）`}
              >
                <span style={{ color: DEVIATION_COLOR[globalDeviation.tone] }}>●</span> 活跃度 {deviationLine(globalDeviation)} · {globalDeviation.label}
              </span>
            )}
            <span className={overview.contradictory > 0 ? 'text-rose-300' : ''}>
              {overview.contradictory > 0 ? `${overview.contradictory} 件有相反说法` : '无相反说法'}
            </span>
            <span className={overview.singleSource > 0 ? 'text-amber-200' : ''}>{overview.singleSource} 件单源</span>
            {pendingBackfill && pendingBackfill > 0 && <span>{pendingBackfill} 篇待补正文</span>}
            <button
              type="button"
              onClick={jumpToFocusProgress}
              className="inline-flex items-center gap-0.5 font-serif font-bold text-sky-300 hover:text-sky-200"
            >
              关注事件 {followedEventCount} 件 · 看进展 <ChevronDown className="w-3 h-3" />
            </button>
            {onOpenHubSection && (
              <button
                type="button"
                onClick={() => onOpenHubSection('sources')}
                className="inline-flex items-center gap-0.5 font-serif font-bold text-stone-300 hover:text-white"
              >
                来源健康与缺口 <ChevronRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {stats.events === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-stone-400">
          当前时间窗没有可定位的事件。今天若是安静的，这里就如实空着。
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-8 relative bg-[#0c0a09]">
            <svg
              viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
              className="w-full h-auto block"
              role="img"
              aria-label="世界地图，圆点表示今天事件的主要涉事地点"
            >
              <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="#0c0a09" />
              {COUNTRY_PATHS.map((d, index) =>
                d ? <path key={index} d={d} fill="#1c1917" stroke="#44403c" strokeWidth={0.4} /> : null
              )}
              {markerGroups.map((group) => {
                const place = group.place!;
                const point = projection([place.lon, place.lat]);
                if (!point) return null;
                const [x, y] = point;
                const radius = Math.min(26, 7 + Math.sqrt(group.count) * 4.5);
                const isActive = active?.id === group.id;
                const markerColor =
                  layer === 'deviation' && group.deviation
                    ? DEVIATION_COLOR[group.deviation.tone]
                    : layer === 'evidence'
                      ? evidenceColorForAverage(group.evidenceScore)
                      : group.color;
                return (
                  <g
                    key={group.id}
                    onClick={() => {
                      setSelectedPlaceId(group.id);
                      setExpandedEventId(null);
                    }}
                    className="cursor-pointer"
                  >
                    <circle cx={x} cy={y} r={radius + 6} fill={markerColor} opacity={isActive ? 0.28 : 0.12} />
                    <circle
                      cx={x}
                      cy={y}
                      r={radius}
                      fill={markerColor}
                      fillOpacity={0.85}
                      stroke={isActive ? '#ffffff' : '#0c0a09'}
                      strokeWidth={isActive ? 2.2 : 1}
                    />
                    {group.interestCount > 0 && (
                      <circle cx={x} cy={y} r={radius + 3.5} fill="none" stroke="#fbbf24" strokeWidth={1.2} strokeDasharray="3 2" />
                    )}
                    {labelIds.has(group.id) && (
                      <>
                        <text
                          x={x}
                          y={y + 3.5}
                          textAnchor="middle"
                          fontSize={Math.min(13, 9 + Math.sqrt(group.count))}
                          fontWeight={800}
                          fill="#ffffff"
                          className="pointer-events-none select-none"
                        >
                          {group.count}
                        </text>
                        <text
                          x={x}
                          y={y + radius + 13}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={700}
                          fill={isActive ? '#ffffff' : '#d6d3d1'}
                          className="pointer-events-none select-none"
                        >
                          {group.name}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
            {/* 图层切换：体量 / 相对基线的偏离 / 证据层级 */}
            <div className="absolute right-3 top-3 flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950/85 p-1 backdrop-blur">
              {(
                [
                  { id: 'volume' as const, label: '体量', title: '圆点 = 今日事件数，颜色 = 主要领域' },
                  {
                    id: 'deviation' as const,
                    label: '偏离基线',
                    title: `今日事件数相对前 ${BASELINE_DAYS} 日日均的偏离`,
                  },
                  { id: 'evidence' as const, label: '证据层级', title: '按该地事件的平均证据分级着色（A 最稳，D 仅线索）' },
                ] as const
              ).map((item) => {
                const disabled = item.id === 'deviation' && !baselineAvailable;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    title={disabled ? '切换「近 3 日 / 全库」窗口时不吃基线' : item.title}
                    onClick={() => setLayer(item.id)}
                    className={`px-2 py-0.5 rounded text-[12.5px] font-serif font-bold transition-colors ${
                      layer === item.id
                        ? 'bg-stone-100 text-stone-900'
                        : disabled
                          ? 'text-stone-600 cursor-not-allowed'
                          : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="absolute left-3 bottom-2.5 flex flex-wrap items-center gap-2 text-[12.5px] text-stone-500">
              {layer === 'volume' && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3" /> 圆点 = 事件数，颜色 = 主要领域
                </span>
              )}
              {layer === 'deviation' && (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {[
                    { c: DEVIATION_COLOR.high, t: '≥2× 显著高' },
                    { c: DEVIATION_COLOR.above, t: '1.3–2× 偏高' },
                    { c: DEVIATION_COLOR.near, t: '0.7–1.3× 接近' },
                    { c: DEVIATION_COLOR.below, t: '<0.7× 偏低' },
                  ].map((item) => (
                    <span key={item.t} className="inline-flex items-center gap-1">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: item.c }} />
                      {item.t}
                    </span>
                  ))}
                </span>
              )}
              {layer === 'evidence' && (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {(['A', 'B', 'C', 'D'] as const).map((grade) => (
                    <span key={grade} className="inline-flex items-center gap-1">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ background: GRADE_META[grade].color }}
                      />
                      {grade} · {GRADE_META[grade].label}
                    </span>
                  ))}
                </span>
              )}
              {unknownGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlaceId('unknown');
                    setExpandedEventId(null);
                  }}
                  className={`px-1.5 py-0.5 rounded border font-mono ${
                    active?.id === 'unknown'
                      ? 'bg-stone-100 text-stone-900 border-white'
                      : 'bg-stone-900/80 text-stone-400 border-stone-700 hover:text-white'
                  }`}
                >
                  未定位 {unknownGroup.count}
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-stone-800 bg-stone-900/50 p-4 space-y-3 max-h-[520px] overflow-y-auto">
            {active ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Crosshair className="w-4 h-4 text-[#E3120B] shrink-0" />
                    <span className="font-serif font-black text-white truncate">{active.name}</span>
                    <span className="text-[12.5px] font-mono text-stone-400 shrink-0">
                      {active.count} 个事件
                    </span>
                  </div>
                  {active.interestCount > 0 && (
                    <span className="text-[12.5px] font-mono px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-700/60 text-amber-200 shrink-0">
                      与你相关 {active.interestCount}
                    </span>
                  )}
                </div>
                {active.deviation && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] font-mono">
                    <span style={{ color: DEVIATION_COLOR[active.deviation.tone] }}>●</span>
                    <span className="text-stone-300">
                      今日 {active.count} 件 · 前 {BASELINE_DAYS} 日均 {active.deviation.baselineMean.toFixed(1)} 件
                    </span>
                    <span style={{ color: DEVIATION_COLOR[active.deviation.tone] }}>
                      {deviationLine(active.deviation)} · {active.deviation.label}
                    </span>
                  </div>
                )}
                {(() => {
                  const counts: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
                  for (const item of active.events) counts[eventEvidenceGrade(item.bundle).grade] += 1;
                  return (
                    <div className="flex flex-wrap items-center gap-1 text-[12px] font-mono">
                      <span className="text-stone-500">证据结构</span>
                      {(['A', 'B', 'C', 'D'] as const)
                        .filter((grade) => counts[grade] > 0)
                        .map((grade) => (
                          <span
                            key={grade}
                            className="rounded px-1 py-0.5 font-bold"
                            style={{ background: `${GRADE_META[grade].color}22`, color: GRADE_META[grade].color }}
                            title={GRADE_META[grade].label}
                          >
                            {grade}×{counts[grade]}
                          </span>
                        ))}
                      {active.events.length > 0 && (
                        <span className="text-stone-500">
                          · 均分 {active.evidenceScore?.toFixed(1) ?? '—'}/4
                        </span>
                      )}
                    </div>
                  );
                })()}
                <div className="text-[12.5px] text-stone-500 leading-relaxed">
                  初步分析只做三件事：这地方发生了什么、谁在说、证据成色如何。判断要看清，再点「深度分析」进事件档案。
                </div>

                <div className="space-y-2">
                  {active.events.slice(0, 8).map((item) => {
                    const event = item.bundle.event;
                    const expanded = expandedEventId === event.id;
                    const detail = expanded ? preliminaryOf(item) : null;
                    const sources = [...new Set(item.bundle.articles.map((article) => article.sourceName).filter(Boolean))];
                    return (
                      <div
                        key={event.id}
                        className={`rounded-lg border transition-colors ${
                          expanded
                            ? 'border-[#E3120B]/70 bg-stone-950'
                            : 'border-stone-800 bg-stone-950/60 hover:border-stone-600'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedEventId(expanded ? null : event.id)}
                          className="w-full text-left px-3 py-2"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            <span
                              className="px-1.5 py-0.5 rounded text-[12px] font-mono text-stone-950 font-bold"
                              style={{ background: CATEGORY_COLOR[item.category] || DEFAULT_COLOR }}
                            >
                              {item.category}
                            </span>
                            {(() => {
                              const info = eventEvidenceGrade(item.bundle);
                              return (
                                <span
                                  className="px-1 py-0.5 rounded text-[12px] font-mono font-bold"
                                  style={{
                                    background: `${GRADE_META[info.grade].color}22`,
                                    color: GRADE_META[info.grade].color,
                                  }}
                                  title={`证据分级 ${info.grade}：${GRADE_META[info.grade].label}（独立来源 ${info.independentSources}，逐字引文 ${info.quoteVerified}${info.contested ? '，有相反说法' : ''}）`}
                                >
                                  证 {info.grade}
                                </span>
                              );
                            })()}
                            <span className="text-[12px] font-mono text-stone-400">
                              {sources.length > 1 ? `${sources.length} 家来源` : '单一来源'}
                            </span>
                            <span className="text-[12px] font-mono text-stone-500">{timeLabel(event.firstSeenAt)}</span>
                            {item.interest && <Star className="w-3 h-3 text-amber-300 fill-amber-300" />}
                            <span className="ml-auto text-stone-500">
                              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </span>
                          </div>
                          <div className="text-sm font-serif font-bold text-stone-100 leading-snug line-clamp-2">
                            {event.canonicalTitle}
                          </div>
                        </button>

                        {detail && (
                          <div className="px-3 pb-2.5 space-y-1.5 border-t border-stone-800 pt-2">
                            <p className="text-[13px] text-stone-300 leading-relaxed">
                              <span className="text-stone-500 font-mono text-[12px] mr-1">发生了什么</span>
                              {detail.fact.length > 150 ? `${detail.fact.slice(0, 150)}…` : detail.fact}
                            </p>
                            <p className="text-[13px] text-stone-400 leading-relaxed">
                              <span className="text-stone-500 font-mono text-[12px] mr-1">谁在说</span>
                              {detail.sourcesLine}
                            </p>
                            <p className="text-[13px] text-stone-400 leading-relaxed">
                              <span className="text-stone-500 font-mono text-[12px] mr-1">证据成色</span>
                              {detail.evidenceLine}
                            </p>
                            <p className="text-[13px] text-amber-200/90 leading-relaxed">
                              <span className="text-stone-500 font-mono text-[12px] mr-1">接下来看什么</span>
                              {detail.watch}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                if (onOpenEvent) onOpenEvent(event.id);
                                else if (item.bundle.articles[0]) onSelectArticle(item.bundle.articles[0]);
                              }}
                              className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E3120B] hover:bg-red-700 text-white text-[13px] font-serif font-bold"
                            >
                              深度分析
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {active.events.length > 8 && (
                  <p className="text-[12.5px] text-stone-500">
                    这里还有 {active.events.length - 8} 个事件，可在下方资讯流按该地点继续看。
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-stone-500">点击地图上的圆点，看这个地方今天发生了什么。</p>
            )}
          </div>
        </div>
      )}

      <details className="group border-t border-stone-800 px-4 py-2 text-[12.5px] text-stone-500">
        <summary className="flex cursor-pointer select-none flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <CircleHelp className="w-3 h-3" />
            口径与边界
          </span>
          <span className="font-mono">
            多源事件 {stats.multiSource}/{stats.events}
          </span>
          <span className="font-mono">
            未定位 {unknownGroup?.count ?? 0} 件
            {stats.events > 0 ? `（${Math.round(((unknownGroup?.count ?? 0) / stats.events) * 100)}%）` : ''}
          </span>
          <span className="font-mono">
            单源 {stats.events > 0 ? `${Math.round(((stats.events - stats.multiSource) / stats.events) * 100)}%` : '—'}
          </span>
          <span className="font-mono hidden sm:inline">{WORLD_PLACES.length} 个地点词典</span>
          <span className="ml-auto text-stone-600 group-open:hidden">展开看定义</span>
        </summary>
        <ul className="mt-2 grid gap-1.5 leading-relaxed sm:grid-cols-2">
          <li>事件：同一事件的多篇报道按标题相似度与「同源同一故事线」合并，窗口 72 小时；不同媒体转载同一稿只算一篇。</li>
          <li>地点：取标题/摘要中最早出现的国家或城市词，是启发式代理，不是地理编码；一个事件可能涉及多个国家，匹配不到归「未定位」。</li>
          <li>基线：当前窗口之前的 6 天，同一套事件聚类与地点词典；σ 为泊松近似（(今日−日均)/√日均），样本少时只作参考，不构成因果或预测。</li>
          <li>证据分级：A 多源且有逐字引文 / B 多源无逐字引文 / C 单源但有逐字引文 / D 单源且仅摘要——是阅读辅助，不是对事实真伪的裁决；出现相反说法会单独标注。</li>
          <li>图层：体量看今天多少、偏离看比平时多多少、证据层级看有多稳；三者切换只改着色，不改数据。</li>
          <li>正文覆盖：来源侧统计，正文未抓全的事件会在深度分析里标「仅摘要」。</li>
        </ul>
      </details>
    </section>
  );
};
