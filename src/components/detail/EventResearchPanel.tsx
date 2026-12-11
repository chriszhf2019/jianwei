import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Clock, ExternalLink, GitBranch, History, Network, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import { CLAIM_STATUS_HINT, CLAIM_STATUS_LABEL, type ClaimStatus } from '../../utils/claimModality';
import { modalityCountsText, summarizeEventModality } from '../../utils/expressionWording';
import { EntityDossierModal } from './EntityDossierModal';

interface EventRow {
  id: string;
  title: string;
  articleCount: number;
  sourceCount: number;
  independentSourceCount: number;
  lastChangedAt: string;
}

interface EvidenceView {
  id: string;
  relation: string;
  sourceName: string;
  sourceUrl: string | null;
  quote: string | null;
  verification: string;
  independenceGroup: string | null;
  sourceCategory?: string;
  sourceCategoryLabel?: string;
}

interface ReviewStatusView {
  status: 'confirmed' | 'partially_confirmed' | 'disputed' | 'unverified';
  label: string;
  reason: string;
}

interface ClaimView {
  id: string;
  text: string;
  verdict: string;
  claimStatus?: string;
  evidence: EvidenceView[];
  reviewStatus?: ReviewStatusView;
}

interface TimelineEntry {
  id: string;
  kind: string;
  at: string;
  label: string;
  sourceUrl: string | null;
}

interface ConflictView {
  id: string;
  leftClaimId: string;
  rightClaimId: string;
  leftClaimText: string;
  rightClaimText: string;
  leftQuote: string | null;
  rightQuote: string | null;
  leftSourceName: string | null;
  rightSourceName: string | null;
  leftSourceUrl: string | null;
  rightSourceUrl: string | null;
  leftPublishedAt: string | null;
  rightPublishedAt: string | null;
  field: string;
  leftValue: string;
  rightValue: string;
  reason: string;
  status: string;
}

interface RevisionView {
  id: string;
  field: string;
  oldValue: string;
  newValue: string;
  note: string;
  createdAt: string;
  supersededQuote: string | null;
  supersededSourceName: string | null;
  supersededSourceUrl: string | null;
  supersededPublishedAt: string | null;
}

interface EventDetail {
  event: EventRow;
  claims: ClaimView[];
  timeline: TimelineEntry[];
  conflicts: ConflictView[];
  revisions: RevisionView[];
  contestedClaimIds: string[];
  independence: Array<{ group: string; evidenceCount: number }>;
  subject?: string;
  entities?: string[];
  relatedEvents?: Array<{
    id: string;
    title: string;
    state: string;
    lastChangedAt: string;
    independentSourceCount: number;
    sharedEntities: string[];
    sameSubject: boolean;
  }>;
  note: string;
}

const TIMELINE_KIND_LABELS: Record<string, string> = {
  published_at: '媒体报道',
  first_public_at: '首次公开披露',
  ingested_at: '首次入库',
  event_first_seen: '事件首次出现',
  snapshot_written: '快照写入',
  event_time: '事件发生（标题明示）',
  correction: '后续确认/修正',
};

const REVIEW_STATUS_CLASSES: Record<string, string> = {
  confirmed: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  partially_confirmed: 'border-amber-300 bg-amber-50 text-amber-800',
  disputed: 'border-rose-300 bg-rose-50 text-rose-800',
  unverified: 'border-stone-300 bg-stone-100 text-stone-600',
};

const VERDICT_LABELS: Record<string, string> = {
  supported: '有证据支持',
  contested: '存在矛盾',
  unsupported: '暂无证据',
  unknown: '未核实',
  inference: '推断（无直接证据）',
};

const VERIFICATION_LABELS: Record<string, string> = {
  quote_verified: '引文已核验',
  quote_not_found: '原文未找到该引文',
  quote_too_short: '引文过短',
  blocked: '来源不可达',
  paraphrase: '摘要转述（非原文引句）',
  linked: '仅登记链接',
  unverified: '未核验',
};

const VERIFICATION_CLASSES: Record<string, string> = {
  quote_verified: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  quote_not_found: 'border-rose-300 bg-rose-50 text-rose-800',
  quote_too_short: 'border-amber-300 bg-amber-50 text-amber-800',
  blocked: 'border-stone-300 bg-stone-100 text-stone-600',
  paraphrase: 'border-stone-300 bg-stone-50 text-stone-600',
  linked: 'border-stone-200 bg-white text-stone-500',
  unverified: 'border-stone-200 bg-white text-stone-500',
};

function clip(text: string | null | undefined, max = 160): string {
  const value = String(text || '').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

/**
 * 文章详情页的事件档案（3.0：文章是入口，事件才是研究对象）。
 * 数据全部来自落库的事件/主张/证据/时间线；文章没有归属事件时不显示任何占位。
 */
export const EventResearchPanel: React.FC<{ articleId: string; onOpenEvent?: (eventId: string) => void }> = ({ articleId, onOpenEvent }) => {
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [entityDossier, setEntityDossier] = useState<{ id: string; name: string } | null>(null);
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [showAllClaims, setShowAllClaims] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setShowAllTimeline(false);
    setShowAllClaims(false);
    if (!articleId) return;
    apiFetch(`/api/events/by-article/${encodeURIComponent(articleId)}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as EventDetail;
      })
      .then((body) => {
        if (!cancelled && body?.event) setDetail(body);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  if (!detail) return null;

  const timeline = showAllTimeline ? detail.timeline : detail.timeline.slice(0, 6);
  const claims = showAllClaims ? detail.claims : detail.claims.slice(0, 3);
  const contested = new Set(detail.contestedClaimIds || []);
  const wording = summarizeEventModality(detail.claims);
  const reviewCounts = { confirmed: 0, partially_confirmed: 0, disputed: 0, unverified: 0 };
  for (const claim of detail.claims) {
    if (claim.reviewStatus) reviewCounts[claim.reviewStatus.status] += 1;
  }
  const hypotheses = detail.claims
    .filter((claim) => claim.verdict === 'inference' && claim.evidence.length > 0)
    .slice(0, 3);
  const openQuestions = detail.claims
    .filter(
      (claim) =>
        claim.verdict === 'unsupported' ||
        claim.verdict === 'unknown' ||
        (claim.reviewStatus?.status === 'unverified' && claim.evidence.length === 0),
    )
    .slice(0, 5);

  return (
    <>
    <section className="overflow-hidden rounded-xl border-2 border-stone-900 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-stone-950 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-indigo-300" />
          <span className="font-serif text-sm font-black">事件档案 · 系统聚合</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-stone-300">
          <span className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5">id {detail.event.id}</span>
          <span className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5">文章 {detail.event.articleCount}</span>
          <span className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5">来源 {detail.event.sourceCount}</span>
          <span className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5">
            独立来源 {detail.event.independentSourceCount}
          </span>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        <p className="font-serif text-sm font-bold leading-6 text-stone-900">{detail.event.title}</p>
        {(detail.subject || (detail.entities && detail.entities.length > 0)) && (
          <div className="flex flex-wrap items-center gap-1 text-[10px] text-stone-500">
            <span className="font-bold text-stone-600">事件主体</span>
            {detail.subject && (
              <button
                type="button"
                onClick={() => setEntityDossier({ id: '', name: detail.subject as string })}
                className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-bold text-indigo-800 hover:border-indigo-400"
                title={`查看「${detail.subject}」的实体档案`}
              >
                {detail.subject}
              </button>
            )}
            {(detail.entities || [])
              .filter((name) => name !== detail.subject)
              .slice(0, 5)
              .map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setEntityDossier({ id: '', name })}
                  className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 hover:border-indigo-300 hover:text-indigo-800"
                  title={`查看「${name}」的实体档案`}
                >
                  {name}
                </button>
              ))}
          </div>
        )}

        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
            <Clock className="h-3.5 w-3.5 text-indigo-600" />
            时间线（{detail.timeline.length} 条，按明确来源）
          </div>
          <ul className="mt-1 space-y-0.5">
            {timeline.map((entry) => (
              <li key={entry.id} className="flex items-baseline gap-1.5 text-[11px] text-stone-600">
                <span className="w-[7.5rem] shrink-0 font-mono text-[10px] text-stone-500">{fmt(entry.at)}</span>
                <span className="shrink-0 rounded border border-stone-200 bg-stone-50 px-1 py-0.5 text-[9px] text-stone-500">
                  {TIMELINE_KIND_LABELS[entry.kind] || entry.kind}
                </span>
                <span className="min-w-0 truncate" title={entry.label}>
                  {entry.sourceUrl ? (
                    <a href={entry.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">
                      {entry.label}
                    </a>
                  ) : (
                    entry.label
                  )}
                </span>
              </li>
            ))}
            {detail.timeline.length === 0 && (
              <li className="text-[11px] text-stone-500">暂无带明确来源的时间条目。</li>
            )}
          </ul>
          {!detail.timeline.some((entry) => entry.kind === 'correction') && (
            <p className="mt-1 text-[10px] text-stone-400">
              官方确认 / 修正：暂未记录。只登记有出处的公开澄清或更正报道，没有来源时不推测。
            </p>
          )}
          {detail.timeline.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllTimeline((value) => !value)}
              className="mt-1 inline-flex items-center gap-0.5 text-[10px] font-bold text-stone-600 hover:text-stone-950"
            >
              {showAllTimeline ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {showAllTimeline ? '收起' : `展开全部 ${detail.timeline.length} 条`}
            </button>
          )}
        </div>

        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
            <GitBranch className="h-3.5 w-3.5 text-amber-600" />
            主张与证据（{detail.claims.length} 条主张）
          </div>
          {wording && (
            <div
              className={`mt-1 flex flex-wrap items-center gap-1.5 rounded border px-2 py-1 text-[10px] leading-4 ${
                wording.key === 'contested'
                  ? 'border-rose-200 bg-rose-50/70'
                  : 'border-amber-200 bg-amber-50/60'
              }`}
            >
              <span
                className={`rounded border px-1 py-0.5 font-bold ${
                  wording.key === 'contested'
                    ? 'border-rose-300 bg-white text-rose-900'
                    : 'border-amber-300 bg-white text-amber-900'
                }`}
                title={wording.caution}
              >
                表述口径：{wording.label}
              </span>
              <span className="text-stone-700">{wording.phrase}</span>
              <span className="text-stone-500">（{modalityCountsText(wording.counts)}）</span>
            </div>
          )}
          <ul className="mt-1 space-y-1">
            {claims.map((claim) => (
              <li key={claim.id} className="border border-stone-100 bg-stone-50/70 px-2 py-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-stone-800">{claim.text}</span>
                  <span className="rounded border border-stone-300 bg-white px-1 py-0.5 text-[9px] text-stone-600">
                    {contested.has(claim.id) ? VERDICT_LABELS.contested : VERDICT_LABELS[claim.verdict] || claim.verdict}
                  </span>
                  {claim.claimStatus && (
                    <span
                      title={CLAIM_STATUS_HINT[claim.claimStatus as ClaimStatus] || claim.claimStatus}
                      className={`rounded border px-1 py-0.5 text-[9px] ${
                        claim.claimStatus === 'unknown'
                          ? 'border-stone-200 bg-stone-50 text-stone-500'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                      }`}
                    >
                      口径：{CLAIM_STATUS_LABEL[claim.claimStatus as ClaimStatus] || claim.claimStatus}
                    </span>
                  )}
                  {claim.reviewStatus && (
                    <span
                      className={`rounded border px-1 py-0.5 text-[9px] font-bold ${
                        REVIEW_STATUS_CLASSES[claim.reviewStatus.status] || REVIEW_STATUS_CLASSES.unverified
                      }`}
                      title={claim.reviewStatus.reason}
                    >
                      {claim.reviewStatus.label}
                    </span>
                  )}
                  <span className="text-[9px] text-stone-400">证据 {claim.evidence.length}</span>
                </div>
                {claim.evidence[0] && (
                  <div className="mt-0.5 text-[10px] leading-4 text-stone-500">
                    {claim.evidence[0].relation} · {claim.evidence[0].sourceName}
                    {claim.evidence[0].sourceCategoryLabel && (
                      <span className="ml-1 inline-block rounded border border-stone-200 bg-white px-1 py-0.5 align-middle text-[9px] leading-3 text-stone-500">
                        {claim.evidence[0].sourceCategoryLabel}
                      </span>
                    )}
                    <span
                      className={`ml-1 inline-block rounded border px-1.5 py-0.5 align-middle text-[10px] leading-3 whitespace-nowrap ${
                        VERIFICATION_CLASSES[claim.evidence[0].verification] || VERIFICATION_CLASSES.unverified
                      }`}
                      title="按来源页面正文逐字比对引句；来源不可达时不冒充已核验"
                    >
                      {VERIFICATION_LABELS[claim.evidence[0].verification] || claim.evidence[0].verification}
                    </span>
                    {claim.evidence[0].sourceUrl && (
                      <a
                        href={claim.evidence[0].sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-1 inline-flex items-center gap-0.5 text-indigo-600 hover:underline"
                      >
                        原文 <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    {claim.evidence[0].quote && (
                      <div className="border-l border-stone-300 pl-1.5 text-stone-500">“{claim.evidence[0].quote}”</div>
                    )}
                  </div>
                )}
              </li>
            ))}
            {detail.claims.length === 0 && <li className="text-[11px] text-stone-500">该事件暂无落库主张。</li>}
          </ul>
          {detail.claims.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllClaims((value) => !value)}
              className="mt-1 inline-flex items-center gap-0.5 text-[10px] font-bold text-stone-600 hover:text-stone-950"
            >
              {showAllClaims ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {showAllClaims ? '收起' : `展开全部 ${detail.claims.length} 条`}
            </button>
          )}
        </div>

        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            核验清单（四态，按证据确定性推导）
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
            {(
              [
                ['confirmed', '已证实'],
                ['partially_confirmed', '部分证实'],
                ['disputed', '存在争议'],
                ['unverified', '尚未证实'],
              ] as const
            ).map(([status, label]) => (
              <span
                key={status}
                className={`rounded border px-1.5 py-0.5 font-bold ${REVIEW_STATUS_CLASSES[status]}`}
                title="已证实需 ≥2 个独立来源逐字引句；公告/立案等重大事项需 ≥3 个"
              >
                {label} {reviewCounts[status]}
              </span>
            ))}
            <span className="text-stone-400">「已证实」要求逐字引句且独立来源达标，单一来源最多「部分证实」</span>
          </div>
          {hypotheses.length > 0 && (
            <div className="mt-2 text-[10px] text-stone-600">
              <span className="font-bold text-stone-700">推断与假设（未证实）</span>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {hypotheses.map((claim) => (
                  <li key={claim.id}>{clip(claim.text, 120)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-2 text-[10px] text-stone-600">
            <span className="font-bold text-stone-700">待验证问题</span>
            {openQuestions.length > 0 ? (
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {openQuestions.map((claim) => (
                  <li key={claim.id}>
                    {clip(claim.text, 120)}
                    {claim.reviewStatus?.reason ? `（${claim.reviewStatus.reason}）` : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="ml-1 text-stone-500">暂无登记为「无证据/未核实」的主张。</span>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
            <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
            冲突与修订（{detail.conflicts.length} 条冲突 / {detail.revisions.length} 条修订）
          </div>
          {detail.conflicts.length === 0 && detail.revisions.length === 0 && (
            <p className="mt-1 text-[10px] text-stone-500">
              未发现已确认的冲突或修订；系统不会自动替任何一方下结论。
            </p>
          )}
          <ul className="mt-1 space-y-1.5">
            {detail.conflicts.map((conflict) => (
              <li
                key={conflict.id}
                className={`border px-2 py-1.5 ${
                  conflict.status === 'confirmed'
                    ? 'border-rose-200 bg-rose-50/60'
                    : 'border-dashed border-amber-300 bg-amber-50/50'
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span
                    className={`rounded border px-1 py-0.5 text-[9px] ${
                      conflict.status === 'confirmed'
                        ? 'border-rose-300 bg-white text-rose-700'
                        : 'border-amber-300 bg-white text-amber-800'
                    }`}
                  >
                    {conflict.status === 'confirmed' ? '已确认冲突 · 两说并列' : '候选差异 · 未判定'}
                  </span>
                  <span className="text-stone-500">{conflict.field}</span>
                  <span className="text-stone-400">{conflict.reason}</span>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {[
                    {
                      side: '说法 A',
                      value: conflict.leftValue,
                      claim: conflict.leftClaimText,
                      quote: conflict.leftQuote,
                      source: conflict.leftSourceName,
                      url: conflict.leftSourceUrl,
                      at: conflict.leftPublishedAt,
                    },
                    {
                      side: '说法 B',
                      value: conflict.rightValue,
                      claim: conflict.rightClaimText,
                      quote: conflict.rightQuote,
                      source: conflict.rightSourceName,
                      url: conflict.rightSourceUrl,
                      at: conflict.rightPublishedAt,
                    },
                  ].map((item) => (
                    <div key={item.side} className="border border-stone-200 bg-white px-1.5 py-1">
                      <div className="flex flex-wrap items-baseline gap-1 text-[10px]">
                        <span className="font-bold text-stone-700">{item.side}</span>
                        <span className="font-mono text-[11px] font-black text-stone-950">{item.value || '—'}</span>
                        <span className="text-[9px] text-stone-400">{fmt(item.at)}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] leading-4 text-stone-600">{clip(item.claim, 100)}</div>
                      {item.quote && (
                        <div className="mt-0.5 border-l border-stone-300 pl-1.5 text-[10px] leading-4 text-stone-500">
                          “{clip(item.quote, 140)}”
                        </div>
                      )}
                      <div className="mt-0.5 flex items-center gap-1 text-[9px] text-stone-500">
                        <span>{item.source || '未标注来源'}</span>
                        {item.url && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-indigo-600 hover:underline"
                          >
                            原文 <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </li>
            ))}
            {detail.revisions.map((revision) => (
              <li key={revision.id} className="border border-sky-200 bg-sky-50/50 px-2 py-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <History className="h-3 w-3 text-sky-700" />
                  <span className="rounded border border-sky-300 bg-white px-1 py-0.5 text-[9px] text-sky-800">
                    修订保留 · 旧值未删除
                  </span>
                  <span className="text-stone-600">{revision.field}</span>
                  <span className="font-mono text-[10px] text-stone-500">
                    {revision.oldValue || '—'} → {revision.newValue || '—'}
                  </span>
                  <span className="text-[9px] text-stone-400">{fmt(revision.createdAt)}</span>
                </div>
                {revision.supersededQuote && (
                  <div className="mt-0.5 text-[10px] leading-4 text-stone-500">
                    旧值原文：“{clip(revision.supersededQuote, 140)}”
                    {revision.supersededSourceUrl && (
                      <a
                        href={revision.supersededSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-1 inline-flex items-center gap-0.5 text-indigo-600 hover:underline"
                      >
                        旧来源 <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    {revision.note && <span className="ml-1 text-stone-400">{revision.note}</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span className="text-[10px] text-stone-500">来源独立性：</span>
          {detail.independence.length > 0 ? (
            detail.independence.map((group) => (
              <span
                key={group.group}
                className="rounded border border-stone-200 bg-stone-50 px-1 py-0.5 font-mono text-[9px] text-stone-600"
                title="同一通讯社/同一来源地址归为一组，转载不计为独立信源"
              >
                {group.group} · {group.evidenceCount}
              </span>
            ))
          ) : (
            <span className="text-[10px] text-stone-500">暂无带来源分组的证据。</span>
          )}
        </div>

        {detail.relatedEvents && detail.relatedEvents.length > 0 && (
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
              <Network className="h-3.5 w-3.5 text-indigo-600" />
              相关事件（同一主体或共享实体）
            </div>
            <ul className="mt-1 space-y-0.5">
              {detail.relatedEvents.map((related) => (
                <li key={related.id} className="flex flex-wrap items-baseline gap-1 text-[10px] text-stone-600">
                  <span className="min-w-0 truncate" title={related.title}>{related.title}</span>
                  <span className="rounded border border-stone-200 bg-stone-50 px-1 py-0.5 text-[9px] text-stone-500">
                    {related.sameSubject ? '同主体' : (related.sharedEntities.slice(0, 2).join(' / ') || '共享实体')}
                  </span>
                  <span className="text-[9px] text-stone-400">
                    {related.independentSourceCount} 独立来源 · {fmt(related.lastChangedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="border-t border-stone-100 pt-1.5 text-[10px] text-stone-400">{detail.note}</p>
      </div>
    </section>
    {entityDossier && (
      <EntityDossierModal
        entityId={entityDossier.id}
        entityName={entityDossier.name}
        onClose={() => setEntityDossier(null)}
        onOpenEvent={onOpenEvent}
      />
    )}
    </>
  );
};
