import React from 'react';
import {
  AlertTriangle,
  CheckCheck,
  CircleHelp,
  CirclePlus,
  History,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type { FollowedEvent } from '../../types';
import {
  buildEventVersionDiff,
  followedEventHasUpdate,
  markFollowedEventSeen,
} from '../../utils/eventFollow';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { formatDateTimeZh } from '../../utils/dateUtils';

interface EventVersionDiffPanelProps {
  follow: FollowedEvent;
  bundle: EventBundle;
  onMarkSeen: (follow: FollowedEvent) => void;
}

export const EventVersionDiffPanel: React.FC<EventVersionDiffPanelProps> = ({
  follow,
  bundle,
  onMarkSeen,
}) => {
  const diff = buildEventVersionDiff(follow, bundle);
  const hasUpdate = followedEventHasUpdate(follow, bundle);
  const versions = [...(
    follow.versions?.length
      ? follow.versions
      : [{
          id: `${follow.eventId}_legacy`,
          capturedAt: follow.followedAt,
          articleIds: follow.knownArticleIds,
          facts: follow.knownFacts,
          claims: follow.knownClaims || [],
          diff: {
            newArticleCount: 0,
            newFacts: [],
            strengthenedClaims: [],
            challengedClaims: [],
            resolvedQuestions: [],
            openQuestions: [],
          },
        }]
  )].sort(
    (left, right) => Date.parse(right.capturedAt) - Date.parse(left.capturedAt)
  );

  return (
    <section className="overflow-hidden rounded-xl border border-stone-300 bg-white">
      <div className="flex flex-col gap-3 border-b border-stone-200 bg-stone-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-emerald-700" />
          <div>
            <h2 className="text-sm font-serif font-black text-stone-950">事件进展对比</h2>
            <p className="text-[10px] text-stone-500">
              自上次确认以来，{diff.newArticleCount} 篇新增来源
            </p>
          </div>
        </div>
        {hasUpdate && (
          <button
            type="button"
            onClick={() => onMarkSeen(markFollowedEventSeen(follow, bundle))}
            className="inline-flex items-center gap-1.5 self-start rounded-lg bg-stone-900 px-3 py-1.5 text-[11px] font-serif font-bold text-white hover:bg-[#E3120B] sm:self-auto"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            标记本次进展已读
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 divide-y divide-stone-200 lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <p className="flex items-center gap-1.5 text-[10px] font-serif font-bold text-emerald-800">
            <CirclePlus className="h-3.5 w-3.5" />
            新增事实
          </p>
          {diff.newFacts.length > 0 ? (
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-stone-700">
              {diff.newFacts.slice(0, 5).map((fact) => (
                <li key={fact} className="border-l-2 border-emerald-300 pl-2">{fact}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-stone-400">暂无新增事实。</p>
          )}
        </div>

        <div className="p-4">
          <p className="flex items-center gap-1.5 text-[10px] font-serif font-bold text-sky-800">
            <TrendingUp className="h-3.5 w-3.5" />
            判断变化
          </p>
          <div className="mt-2 space-y-2">
            {diff.strengthenedClaims.map((claim) => (
              <p key={`up-${claim}`} className="rounded bg-emerald-50 px-2 py-1.5 text-[11px] leading-relaxed text-emerald-950">
                <span className="font-serif font-bold">证据增强：</span>{claim}
              </p>
            ))}
            {diff.challengedClaims.map((claim) => (
              <p key={`down-${claim}`} className="rounded bg-red-50 px-2 py-1.5 text-[11px] leading-relaxed text-red-950">
                <span className="font-serif font-bold">受到挑战：</span>{claim}
              </p>
            ))}
            {diff.strengthenedClaims.length === 0 && diff.challengedClaims.length === 0 && (
              <p className="text-xs text-stone-400">暂无可比较的判断变化。</p>
            )}
          </div>
        </div>

        <div className="p-4">
          <p className="flex items-center gap-1.5 text-[10px] font-serif font-bold text-amber-800">
            <CircleHelp className="h-3.5 w-3.5" />
            仍未解决
          </p>
          {diff.openQuestions.length > 0 ? (
            <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-stone-700">
              {diff.openQuestions.slice(0, 5).map((question) => (
                <li key={question} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                  <span>{question}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-stone-400">当前没有明确的信息缺口。</p>
          )}
        </div>
      </div>

      {versions.length > 0 && (
        <details className="border-t border-stone-200 bg-stone-50/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-xs font-serif font-bold text-stone-700">
            <span className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-stone-500" />
              版本记录 ({versions.length})
            </span>
            <span className="font-sans text-[10px] font-normal text-stone-400">按确认时间倒序</span>
          </summary>
          <div className="space-y-2 border-t border-stone-200 p-3">
            {versions.slice(0, 8).map((version, index) => (
              <div key={version.id} className="rounded-lg border border-stone-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-stone-500">
                    {formatDateTimeZh(version.capturedAt, '版本时间未知')}
                  </span>
                  <span className="text-[10px] text-stone-400">
                    {index === versions.length - 1 ? '初始基线' : `${version.diff.newArticleCount} 篇新增来源`}
                  </span>
                </div>
                {(version.diff.newFacts.length > 0
                  || version.diff.strengthenedClaims.length > 0
                  || version.diff.challengedClaims.length > 0
                  || version.diff.resolvedQuestions.length > 0) ? (
                  <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-stone-700">
                    {version.diff.newFacts.length > 0 && (
                      <p><b className="text-emerald-800">新增事实：</b>{version.diff.newFacts.slice(0, 2).join('；')}</p>
                    )}
                    {version.diff.strengthenedClaims.length > 0 && (
                      <p><b className="text-sky-800">证据增强：</b>{version.diff.strengthenedClaims.slice(0, 2).join('；')}</p>
                    )}
                    {version.diff.challengedClaims.length > 0 && (
                      <p><b className="text-red-800">判断反转：</b>{version.diff.challengedClaims.slice(0, 2).join('；')}</p>
                    )}
                    {version.diff.resolvedQuestions.length > 0 && (
                      <p><b className="text-amber-800">问题解决：</b>{version.diff.resolvedQuestions.slice(0, 2).join('；')}</p>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-stone-400">初始事件基线。</p>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
};
