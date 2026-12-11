import React, { useMemo } from 'react';
import type { PredictionContract } from '../../types';
import { Flag, Trophy } from 'lucide-react';
import {
  buildSeasonStandings,
  SEASON_MIN_MATCHES,
  streakLabel,
  type MatchOutcome,
  type SeasonSideStat,
  type SeasonTable,
} from '../../utils/seasonStandings';

interface SeasonStandingsPanelProps {
  contracts: PredictionContract[];
  excludeIds?: Set<string>;
}

const OUTCOME_TEXT: Record<MatchOutcome, string> = { W: '胜', D: '平', L: '负' };

const OUTCOME_CLASS: Record<MatchOutcome, string> = {
  W: 'bg-emerald-900/60 text-emerald-300 border-emerald-800/60',
  D: 'bg-stone-800 text-stone-300 border-stone-700',
  L: 'bg-red-950/60 text-red-300 border-red-900/60',
};

const FormChips: React.FC<{ form: MatchOutcome[] }> = ({ form }) => (
  <span className="inline-flex items-center gap-1">
    {form.length === 0 ? (
      <span className="text-stone-600">—</span>
    ) : (
      form.map((outcome, index) => (
        <span
          key={`${outcome}-${index}`}
          className={`inline-flex h-4 w-4 items-center justify-center rounded border text-[9px] font-mono ${OUTCOME_CLASS[outcome]}`}
        >
          {OUTCOME_TEXT[outcome]}
        </span>
      ))
    )}
  </span>
);

const sideCells = (stat: SeasonSideStat) => ({
  played: stat.played,
  record: `${stat.wins}-${stat.draws}-${stat.losses}`,
  points: stat.points,
  ppg: stat.ppg === null ? '—' : stat.ppg.toFixed(2),
  brier: stat.brier === null ? '—' : stat.brier.toFixed(3),
});

export const SeasonStandingsPanel: React.FC<SeasonStandingsPanelProps> = ({
  contracts,
  excludeIds = new Set(),
}) => {
  const standings = useMemo(
    () => buildSeasonStandings(contracts, excludeIds),
    [contracts, excludeIds],
  );
  const current = standings.current;

  const leaderText = (season: SeasonTable): string => {
    if (!season.gateMet) return '未进榜';
    if (season.leader === 'tie') return '并列';
    return season.leader === 'user' ? '你领跑' : '模型领跑';
  };

  return (
    <div className="bg-stone-900/80 border border-stone-700 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-serif font-bold text-stone-100">判断赛季积分榜</span>
        </div>
        <span className="text-[10px] font-mono text-stone-400">
          {current ? `${current.label} · ${current.start.slice(5)} ~ ${current.end.slice(5)}` : '尚无赛季'}
        </span>
      </div>

      <p className="text-[10px] font-mono leading-relaxed text-stone-500">
        一场契约＝一场比赛：判对且对手判错记 3 分，双方都判对记 1 分，其余 0 分（双方都判错记双负，各 0 分）。
        按结算日归入自然季度，每季重新计分，旧功不保新季；满 {SEASON_MIN_MATCHES} 场才进榜，与最佳射手的最低出场数同理。
      </p>

      {!current ? (
        <p className="text-xs leading-relaxed text-stone-400">
          本季还没有可结算的比赛。契约到期、双人复核确认后，这里会按结算季度记分。
          {standings.pendingReview > 0 ? ` 另有 ${standings.pendingReview} 场已结算但尚未双人复核确认，不进场。` : ''}
          {standings.missingEvidence > 0 ? ` 另有 ${standings.missingEvidence} 场缺结果证据，不进场。` : ''}
        </p>
      ) : (
        <>
          {!current.gateMet && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
              <Flag className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>
                本季已赛 {current.matches} 场，还差 {current.needed} 场才进榜。达到门槛前只记场次，不排名、不宣布领跑。
              </span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="text-stone-500 font-mono">
                <tr className="border-b border-stone-700">
                  <th className="py-1.5 text-left">名次</th>
                  <th className="py-1.5 text-left">选手</th>
                  <th className="py-1.5 text-right">场</th>
                  <th className="py-1.5 text-right">胜-平-负</th>
                  <th className="py-1.5 text-right">积分</th>
                  <th className="py-1.5 text-right">场均</th>
                  <th className="py-1.5 text-right">Brier</th>
                  <th className="py-1.5 text-right">近五场</th>
                </tr>
              </thead>
              <tbody className="text-stone-300">
                {[
                  { key: 'user' as const, label: '你', stat: current.user, cls: 'text-red-300', rank: current.ranks?.user ?? null },
                  { key: 'ai' as const, label: '模型', stat: current.ai, cls: 'text-amber-300', rank: current.ranks?.ai ?? null },
                ].map((row) => {
                  const cells = sideCells(row.stat);
                  return (
                    <tr key={row.key} className="border-b border-stone-800/70">
                      <td className="py-1.5 font-mono text-stone-400">{row.rank ?? '—'}</td>
                      <td className="py-1.5">
                        <span className={`font-serif font-bold ${row.cls}`}>{row.label}</span>
                        {streakLabel(row.stat.streak) && (
                          <span className="ml-2 text-[10px] font-mono text-stone-500">{streakLabel(row.stat.streak)}</span>
                        )}
                      </td>
                      <td className="py-1.5 text-right font-mono">{cells.played}</td>
                      <td className="py-1.5 text-right font-mono">{cells.record}</td>
                      <td className="py-1.5 text-right font-mono text-stone-100">{cells.points}</td>
                      <td className="py-1.5 text-right font-mono">{cells.ppg}</td>
                      <td className="py-1.5 text-right font-mono">{cells.brier}</td>
                      <td className="py-1.5 text-right">
                        <FormChips form={row.stat.form} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-[10px] leading-relaxed text-stone-500">
            {current.gateMet
              ? `${leaderText(current)}：积分 ${current.user.points} : ${current.ai.points}。积分只衡量胜负次数，准确度以 Brier 与校准面板为准。`
              : `积分暂为 ${current.user.points} : ${current.ai.points}，只作记录，不作排名。`}
            {current.user.doubleLosses > 0 ? ` 本赛季有 ${current.user.doubleLosses} 场双方都判错，各记 0 分。` : ''}
          </p>

          {standings.previous && (
            <div className="rounded-lg border border-stone-800 bg-stone-950 px-3 py-2 text-[10px] font-mono text-stone-400">
              上赛季（{standings.previous.label}）：你 {standings.previous.user.points} 分 · 场均{' '}
              {standings.previous.user.ppg?.toFixed(2) ?? '—'} · Brier{' '}
              {standings.previous.user.brier?.toFixed(3) ?? '—'} · 共 {standings.previous.matches} 场；
              {standings.previous.gateMet ? `${leaderText(standings.previous)}` : '未进榜'}。
            </div>
          )}

          {standings.seasons.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-serif font-bold text-stone-200">历届赛季</div>
              <div className="overflow-x-auto">
                <table className="w-full text-[10px]">
                  <thead className="text-stone-500 font-mono">
                    <tr className="border-b border-stone-700">
                      <th className="py-1 text-left">赛季</th>
                      <th className="py-1 text-right">场次</th>
                      <th className="py-1 text-right">你</th>
                      <th className="py-1 text-right">模型</th>
                      <th className="py-1 text-right">结果</th>
                    </tr>
                  </thead>
                  <tbody className="text-stone-400">
                    {standings.seasons.map((season) => (
                      <tr key={season.key} className="border-b border-stone-800/70">
                        <td className="py-1 font-mono">{season.label}</td>
                        <td className="py-1 text-right font-mono">{season.matches}</td>
                        <td className="py-1 text-right font-mono">{season.user.points} 分</td>
                        <td className="py-1 text-right font-mono">{season.ai.points} 分</td>
                        <td className="py-1 text-right font-mono">{leaderText(season)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(standings.pendingReview > 0 || standings.missingEvidence > 0 || standings.undated > 0) && (
            <p className="text-[10px] font-mono text-stone-500">
              {standings.pendingReview > 0 ? `待双人复核 ${standings.pendingReview} 场；` : ''}
              {standings.missingEvidence > 0 ? `缺结果证据 ${standings.missingEvidence} 场；` : ''}
              {standings.undated > 0 ? `缺结算日期 ${standings.undated} 场（无法归属赛季）；` : ''}
              以上均未进场。
            </p>
          )}

          <p className="text-[10px] leading-relaxed text-stone-500">
            口径说明：积分是过程激励，奖励持续出题与按时结算，不奖励"敢下重注"；它不进入研究方法的主分析，
            不改变校准纳入条件。一个赛季的结论仍要满 {SEASON_MIN_MATCHES} 场才看，且需结合 Brier 与置信区间。
          </p>
        </>
      )}
    </div>
  );
};
