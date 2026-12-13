import React, { useMemo, useState } from 'react';
import { ArrowRight, ExternalLink, FileText, Target } from 'lucide-react';
import type { ClaimRecord, ClaimVerdict } from '../../types';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { articleSortTime } from '../../utils/articleTime';
import { deriveSmartBrief } from '../../utils/smartBrief';
import {
  buildCaseOverview,
  buildEventCaseDays,
  buildCaseEvidence,
  buildFactLedger,
} from '../../utils/eventCase';
import { AchBlock } from './AchMatrix';
import { ShadowJudgmentBlock } from './ShadowJudgmentBlock';
import { EventEvidenceTimeline } from './EventEvidenceTimeline';
import { EventRelationMap } from './EventRelationMap';
import { JudgmentChecklist } from './JudgmentChecklist';
import { RevealLadderStrip } from './RevealLadderStrip';

interface FollowCaseFileProps {
  bundle: EventBundle;
  onOpenJudgment: () => void;
  /** 打开最新一篇报道的预测擂台，签一份可结算的契约。 */
  onOpenContract?: (articleId: string) => void;
  /** 打开事件档案：关联图、影响链与竞争性解释的完整版在那里。 */
  onOpenEvent?: () => void;
  /** 全库事件：给关联图找词面重合的过去事件 */
  history?: EventBundle[];
  /** 点击关联图里的相关事件，进入对方档案 */
  onOpenRelatedEvent?: (eventId: string) => void;
  /** 用户是否已在这条事件上留下判断；未知就留空，第 5 层会如实显示"还没记" */
  judged?: boolean;
}

const VERDICT_STYLE: Record<ClaimVerdict, { label: string; cls: string }> = {
  supported: { label: '有支持证据', cls: 'border-emerald-200 bg-emerald-50 text-emerald-900' },
  contested: { label: '有相反证据', cls: 'border-amber-200 bg-amber-50 text-amber-900' },
  unsupported: { label: '未被支持', cls: 'border-red-200 bg-red-50 text-red-900' },
  inference: { label: '推断', cls: 'border-stone-200 bg-stone-100 text-stone-600' },
  unknown: { label: '待验证', cls: 'border-stone-200 bg-stone-100 text-stone-600' },
};

const STAGE_CLS: Record<string, string> = {
  reversal: 'border-[#E3120B]/25 bg-red-50 text-[#B00D08]',
  active: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  stalled: 'border-stone-200 bg-stone-100 text-stone-600',
};

function formatShortTime(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hour}:${minute}`;
}

function clip(text: string, max = 90): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function ArticleRow({ article }: { article: EventBundle['articles'][number] }) {
  return (
    <li className="flex items-start gap-1.5 text-[12.5px] leading-snug">
      <span className="w-[78px] shrink-0 font-mono text-[12px] text-stone-400">
        {formatShortTime(articleSortTime(article))}
      </span>
      <span className="line-clamp-1 min-w-0 flex-1 text-stone-700">{article.title}</span>
      <span className="shrink-0 text-[12px] text-stone-400">{article.sourceName}</span>
      {article.sourceUrl && (
        <a
          href={article.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="打开原文"
          className="shrink-0 text-stone-400 hover:text-stone-700"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </li>
  );
}

/**
 * 跟进案卷：不是把资料摆齐，而是回答三个问题 ——
 * ① 我们知道什么（事实台账，按来源数分级）② 事情往哪走（按天变化 + 反转标记）③ 凭什么下注（主张、证伪条件、待补证据）。
 */
export const FollowCaseFile: React.FC<FollowCaseFileProps> = ({
  bundle,
  onOpenJudgment,
  onOpenContract,
  onOpenEvent,
  history = [],
  onOpenRelatedEvent,
  judged,
}) => {
  const data = useMemo(() => {
    const articles = [...bundle.articles].sort(
      (left, right) => articleSortTime(right) - articleSortTime(left)
    );
    const latest = articles[0];

    const contradictionsByClaim = new Map<string, string[]>();
    bundle.evidence.forEach((item) => {
      if (item.relation !== 'contradicts' || !item.claimId) return;
      const text = (item.quote || item.note || `${item.sourceName} 提出了相反说法`).trim();
      if (!text) return;
      const list = contradictionsByClaim.get(item.claimId) || [];
      list.push(text);
      contradictionsByClaim.set(item.claimId, list);
    });

    return {
      articles,
      days: buildEventCaseDays(bundle, 5),
      ledger: buildFactLedger(bundle, 10),
      overview: buildCaseOverview(bundle),
      grade: buildCaseEvidence(bundle),
      brief: latest ? deriveSmartBrief(latest) : null,
      contradictionsByClaim,
    };
  }, [bundle]);

  const { overview } = data;
  const claims = bundle.claims.slice(0, 3);
  const missing = bundle.event.delta.missingEvidence.slice(0, 2);
  const multiSource = data.ledger.filter((entry) => entry.sources.length >= 2);
  const singleSource = data.ledger.filter((entry) => entry.sources.length < 2);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const falsifierFor = (claim: ClaimRecord): string | null => {
    const contradictions = data.contradictionsByClaim.get(claim.id) || [];
    return contradictions.length > 0 ? clip(contradictions[0]) : null;
  };

  const dueLabel = (() => {
    const due = new Date();
    due.setDate(due.getDate() + 30);
    return `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
  })();

  const predictionDraft = (claim: ClaimRecord): string => {
    const verdict = (VERDICT_STYLE[claim.verdict] || VERDICT_STYLE.unknown).label;
    return [
      `预测（${dueLabel} 到期核对）：${claim.text}`,
      `当前证据状态：${verdict}`,
      `推翻条件：${falsifierFor(claim) || '出现与上述说法相反的一手材料或官方说法'}`,
    ].join('\n');
  };

  const copyPrediction = async (claim: ClaimRecord) => {
    try {
      await navigator.clipboard.writeText(predictionDraft(claim));
      setCopiedId(claim.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === claim.id ? null : current));
      }, 1800);
    } catch {
      setCopiedId(null);
    }
  };

  // 这份案卷还回答不了的问题：证据缺口 + 只有单一来源的事实
  // （"两种说法哪个准"已由竞争假说矩阵逐条排除回答，不再重复列出）
  const openQuestions: string[] = [];
  missing.forEach((item) => openQuestions.push(`「${clip(item, 70)}」是否成立？目前没有来源能证实。`));
  if (singleSource[0]) {
    openQuestions.push(
      `「${clip(singleSource[0].text, 50)}」只有 ${singleSource[0].sources[0] || '一个来源'} 一个来源，能否找到第二家独立来源？`
    );
  }

  return (
    <details className="mt-3 rounded-xl border border-stone-200 bg-[#FAF8F5]">
      <summary className="flex cursor-pointer select-none flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[12.5px] font-serif font-bold text-stone-700">
        <span className="inline-flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5" />
          案卷 · 事实 / 变化 / 判断
        </span>
        <span className="text-[12px] font-sans font-normal text-stone-400">
          {overview.stageLabel} · {data.articles.length} 篇 · {overview.dayCount} 天
        </span>
      </summary>

      <div className="space-y-4 border-t border-stone-200 px-3 py-3">
        {/* 案卷摘要：一句话说清现在到哪一步 */}
        <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded border px-1.5 py-0.5 text-[10.5px] font-serif font-bold ${STAGE_CLS[overview.stage]}`}>
              {overview.stageLabel}
            </span>
            <span className="text-[12.5px] leading-snug text-stone-700">{overview.note}</span>
          </div>
          <p className="mt-1 text-[12px] font-mono text-stone-500">
            {overview.factsTotal} 条事实（{overview.multiSourceFacts} 条多源） · {overview.contradictions} 条相反证据 · {overview.sourceCount} 个来源名（同集团只算一家）
          </p>
          <p className="mt-1 text-[12px] leading-snug text-stone-600">
            <span className="font-serif font-bold">
              证据强度：{data.grade.tierLabel}（{data.grade.grade} · {data.grade.label}）
            </span>
            <span className="text-stone-400"> · {data.grade.reasons.join(' · ')}</span>
          </p>
          <p className="text-[12px] leading-snug text-stone-400">{data.grade.upgrade}</p>
        </div>

        {/* 揭开阶梯：这件事被查到了第几层，每层差什么（判据在 utils/revealLadder） */}
        <RevealLadderStrip
          bundle={bundle}
          grade={data.grade}
          judged={judged}
          onOpenJudgment={onOpenJudgment}
          onOpenEvent={onOpenEvent}
        />

        {/* 证据与时间线：谁先说了什么，何时被确认或修正 */}
        <EventEvidenceTimeline bundle={bundle} />

        {/* 事件关联图：机制、地点、影响、来源、词面相关事件 */}
        <EventRelationMap bundle={bundle} history={history} onOpenEvent={onOpenRelatedEvent} />

        {/* ① 我们知道什么 */}
        <section aria-label="已知事实">
          <h4 className="flex items-center gap-1.5 text-[12.5px] font-serif font-black text-stone-900">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-stone-900 font-mono text-[10.5px] text-white">1</span>
            我们知道什么
          </h4>
          <p className="mt-1 text-[12px] text-stone-500">同一事实只记一条；两个以上来源才算多源一致。</p>

          {data.ledger.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-stone-400">还没有结构化事实，只有报道。</p>
          ) : (
            <>
              {multiSource.length > 0 && (
                <ul className="mt-1.5 space-y-1.5">
                  {multiSource.slice(0, 4).map((entry) => (
                    <li key={entry.text} className="rounded-lg border border-emerald-100 bg-emerald-50/50 px-2 py-1.5">
                      <p className="text-[12.5px] leading-snug text-stone-800">{entry.text}</p>
                      <p className="mt-0.5 text-[12px] text-emerald-800">
                        {entry.sources.length} 个来源一致 · 起于 {entry.firstSeenLabel}
                        {entry.fresh ? ' · 新' : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {singleSource.length > 0 && (
                <details className="mt-1.5" open={multiSource.length === 0}>
                  <summary className="cursor-pointer text-[12px] text-stone-500 hover:text-stone-800">
                    仅一个来源（{singleSource.length} 条）· 先当线索，不当结论
                  </summary>
                  <ul className="mt-1 space-y-1.5">
                    {singleSource.slice(0, 4).map((entry) => (
                      <li key={entry.text} className="rounded-lg border border-stone-200 bg-white px-2 py-1.5">
                        <p className="text-[12.5px] leading-snug text-stone-700">{entry.text}</p>
                        <p className="mt-0.5 text-[12px] text-stone-400">
                          {entry.sources[0] || '来源未标注'} · 起于 {entry.firstSeenLabel}
                          {entry.fresh ? ' · 新' : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}

          <details className="mt-2">
            <summary className="cursor-pointer text-[12px] text-stone-500 hover:text-stone-800">
              原始报道 {data.articles.length} 篇 · 按时间倒序
            </summary>
            <ul className="mt-1 space-y-1">
              {data.articles.slice(0, 8).map((article) => (
                <ArticleRow key={article.id} article={article} />
              ))}
            </ul>
            {data.articles.length > 8 && (
              <details className="mt-1">
                <summary className="cursor-pointer text-[12px] text-stone-500 hover:text-stone-800">
                  查看全部 {data.articles.length} 篇
                </summary>
                <ul className="mt-1 space-y-1">
                  {data.articles.slice(8).map((article) => (
                    <ArticleRow key={article.id} article={article} />
                  ))}
                </ul>
              </details>
            )}
          </details>
        </section>

        {/* ② 事情往哪走 */}
        <section aria-label="每日变化">
          <h4 className="flex items-center gap-1.5 text-[12.5px] font-serif font-black text-stone-900">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-stone-900 font-mono text-[10.5px] text-white">2</span>
            事情往哪走
          </h4>
          {data.days.length === 0 ? (
            <p className="mt-1 text-[12.5px] text-stone-400">暂无跨天记录。</p>
          ) : (
            <ol className="mt-1.5 space-y-2">
              {data.days.map((day) => {
                const isReversal = overview.reversalDate === day.date;
                return (
                  <li
                    key={day.date}
                    className={`rounded-lg border bg-white px-2.5 py-2 ${isReversal ? 'border-[#E3120B]/30' : 'border-stone-200'}`}
                  >
                    <div className="flex items-center justify-between text-[12px] font-mono text-stone-500">
                      <span className="inline-flex items-center gap-1">
                        {day.label}
                        {isReversal && (
                          <span className="rounded bg-[#E3120B] px-1 py-px text-[10.5px] font-serif font-bold text-white">
                            反转
                          </span>
                        )}
                      </span>
                      <span>{day.articleCount} 篇</span>
                    </div>
                    {day.newFacts.map((fact) => (
                      <p key={fact} className="mt-1 text-[12.5px] leading-snug text-stone-800">
                        <span className="font-serif font-bold text-stone-500">新事实：</span>
                        {fact}
                      </p>
                    ))}
                    {day.contradictions > 0 && (
                      <p className="mt-1 text-[12.5px] leading-snug text-amber-900">
                        出现 {day.contradictions} 条相反证据。
                      </p>
                    )}
                    {day.newFacts.length === 0 && day.contradictions === 0 && (
                      <p className="mt-1 text-[12.5px] leading-snug text-stone-400">只有报道，没有新事实。</p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* ③ 凭什么下注 */}
        <section aria-label="判断与预测">
          <h4 className="flex items-center gap-1.5 text-[12.5px] font-serif font-black text-stone-900">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-stone-900 font-mono text-[10.5px] text-white">3</span>
            凭什么下注
          </h4>
          <div className="mt-1.5 space-y-2">
            <JudgmentChecklist bundle={bundle} />
            {onOpenEvent && (
              <button
                type="button"
                onClick={onOpenEvent}
                className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-0.5 text-[12px] font-serif font-bold text-stone-600 hover:border-stone-500 hover:text-stone-900"
                title="在事件档案里看蝴蝶效应关联图、影响链与完整证据画布"
              >
                <Target className="h-3 w-3" />
                看关联与影响（事件档案）
              </button>
            )}
            {claims.length === 0 ? (
              <p className="text-[12.5px] text-stone-400">还没有可核对的主张。</p>
            ) : (
              claims.map((claim) => {
                const style = VERDICT_STYLE[claim.verdict] || VERDICT_STYLE.unknown;
                const falsifier = falsifierFor(claim);
                return (
                  <div key={claim.id} className="rounded-lg border border-stone-200 bg-white px-2 py-1.5">
                    <div className="flex items-start gap-1.5 text-[12.5px] leading-snug">
                      <span className={`shrink-0 rounded border px-1 py-0.5 text-[10.5px] font-serif font-bold ${style.cls}`}>
                        {style.label}
                      </span>
                      <span className="line-clamp-2 text-stone-800">{claim.text}</span>
                    </div>
                    <p className="mt-1 text-[12px] leading-snug text-stone-500">
                      <span className="font-serif font-bold">什么会推翻它：</span>
                      {falsifier || '目前没有相反证据，推翻条件待补。'}
                    </p>
                    <button
                      type="button"
                      onClick={() => copyPrediction(claim)}
                      className="mt-1 rounded border border-stone-300 px-1.5 py-0.5 text-[12px] text-stone-600 hover:border-stone-500 hover:text-stone-900"
                    >
                      {copiedId === claim.id ? '已复制' : `复制为预测（${dueLabel} 到期核对）`}
                    </button>
                  </div>
                );
              })
            )}
          </div>
          <AchBlock bundle={bundle} />
          {openQuestions.length > 0 && (
            <div className="mt-2 rounded-lg border border-stone-200 bg-white px-2 py-1.5">
              <p className="text-[12px] font-serif font-bold text-stone-600">这份案卷还回答不了的问题</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-[12.5px] leading-snug text-stone-700">
                {openQuestions.slice(0, 3).map((question) => (
                  <li key={question}>{question}</li>
                ))}
              </ul>
            </div>
          )}
          {data.brief?.watchNext && (
            <p className="mt-1 text-[12.5px] leading-relaxed text-sky-900">
              <span className="font-serif font-bold">接下来看什么：</span>
              {data.brief.watchNext}
            </p>
          )}
          <button
            type="button"
            onClick={onOpenJudgment}
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-[12.5px] font-serif font-bold text-white hover:bg-[#E3120B]"
          >
            打开事件画布去做判断
            <ArrowRight className="h-3 w-3" />
          </button>
          {onOpenContract && data.articles[0] && (
            <button
              type="button"
              onClick={() => onOpenContract(data.articles[0].id)}
              title="打开最新一篇报道的预测擂台，签一份带验证日期、可结算的契约"
              className="mt-2 ml-2 inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-[12.5px] font-serif font-bold text-stone-700 hover:border-stone-500 hover:text-stone-900"
            >
              <Target className="h-3 w-3" />
              拿去立约
            </button>
          )}
          <ShadowJudgmentBlock bundle={bundle} />
          <p className="mt-2 text-[10.5px] leading-relaxed text-stone-400">
            口径 v1：事实只取 AI 一句话结论或七要素「发生了什么」，标题不计入；相似度 &lt; 0.5 判新事实；两个以上来源算多源；证据强度按来源数、官方/一手文件与相反证据分级；竞争假说矩阵按证据逐条排除假说，取被排除最少的一条。
          </p>
        </section>
      </div>
    </details>
  );
};
