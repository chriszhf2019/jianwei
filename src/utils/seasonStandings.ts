import type { PredictionContract } from '../types';
import { predictionOutcomes } from './predictionCalibration';

/**
 * 判断赛季积分榜：借体育联赛的赛季制，给"持续出题、按时结算"一个过程激励。
 * 规则刻意保持简单：一场契约＝一场比赛；胜 3 平 1 负 0；按结算日归入自然季度；
 * 每季重新计分，旧功不保新季；满 SEASON_MIN_MATCHES 场才进榜（类比最佳射手的最低出场数）。
 * 注意：积分只衡量参与与稳定，准确度仍看 Brier 与校准区间；积分不进入研究方法的主分析。
 */

export const SEASON_MIN_MATCHES = 10;
export const SEASON_POINT_WIN = 3;
export const SEASON_POINT_DRAW = 1;

export type MatchOutcome = 'W' | 'D' | 'L';

export interface SeasonSideStat {
  played: number;
  wins: number;
  draws: number;
  /** 判负场次，含双方都判错的双负。 */
  losses: number;
  /** 双方都判错的场次（双方各记 0 分）。 */
  doubleLosses: number;
  points: number;
  /** 场均积分；0 场为 null。 */
  ppg: number | null;
  /** 该侧 probabilities 的 Brier；场次不足也展示，因为它不参与排名。 */
  brier: number | null;
  /** 最近 5 场，按结算日期升序（最后一场在末尾）。 */
  form: MatchOutcome[];
  streak: { outcome: MatchOutcome; count: number } | null;
}

export interface SeasonTable {
  key: string;
  label: string;
  start: string;
  end: string;
  matches: number;
  gateMet: boolean;
  /** 还差多少场进榜；已进榜为 0。 */
  needed: number;
  user: SeasonSideStat;
  ai: SeasonSideStat;
  /** 进榜后才有名次与领跑方；未进榜为 null。 */
  ranks: { user: number; ai: number } | null;
  leader: 'user' | 'ai' | 'tie' | null;
}

export interface SeasonStandings {
  current: SeasonTable | null;
  previous: SeasonTable | null;
  /** 按赛季倒序，最新在前。 */
  seasons: SeasonTable[];
  /** 已确认且有结果、但缺结算日期，无法归属赛季的场次。 */
  undated: number;
  /** 已结算但尚未双人复核确认，不进场。 */
  pendingReview: number;
  /** 已结算但缺结果证据，不进场。 */
  missingEvidence: number;
}

interface SeasonBoundary {
  key: string;
  label: string;
  start: string;
  end: string;
}

interface MatchRow {
  contract: PredictionContract;
  date: string;
  user: 0 | 1;
  ai: 0 | 1;
}

function parseDate(value?: string): { year: number; month: number; day: number } | null {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** 结算日 → 自然季度。 */
export function seasonOf(dateStr?: string): SeasonBoundary | null {
  const parsed = parseDate(dateStr);
  if (!parsed) return null;
  const quarter = Math.floor((parsed.month - 1) / 3) + 1;
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = quarter * 3;
  const endDay = new Date(Date.UTC(parsed.year, endMonth, 0)).getUTCDate();
  return {
    key: `${parsed.year}-Q${quarter}`,
    label: `${parsed.year} 年第 ${quarter} 季`,
    start: `${parsed.year}-${pad(startMonth)}-01`,
    end: `${parsed.year}-${pad(endMonth)}-${pad(endDay)}`,
  };
}

function sideOutcome(side: 'user' | 'ai', row: MatchRow): MatchOutcome {
  const own = side === 'user' ? row.user : row.ai;
  const other = side === 'user' ? row.ai : row.user;
  if (own === 1 && other === 0) return 'W';
  if (own === 1 && other === 1) return 'D';
  return 'L';
}

function sideProbability(contract: PredictionContract, side: 'user' | 'ai'): number {
  const raw = side === 'user' ? contract.userPred.confidence : contract.aiPred.confidence;
  const probability = Number(raw) / 100;
  if (!Number.isFinite(probability)) return 0;
  return Math.max(0, Math.min(1, probability));
}

/** 一场契约的两侧结算结果，与校准面板同口径。 */
function buildSide(rows: MatchRow[], side: 'user' | 'ai'): SeasonSideStat {
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let doubleLosses = 0;
  let brierSum = 0;
  for (const row of rows) {
    const outcome = sideOutcome(side, row);
    if (outcome === 'W') wins += 1;
    else if (outcome === 'D') draws += 1;
    else {
      losses += 1;
      if (row.user === 0 && row.ai === 0) doubleLosses += 1;
    }
    const own = side === 'user' ? row.user : row.ai;
    brierSum += (sideProbability(row.contract, side) - own) ** 2;
  }
  const played = rows.length;
  const points = wins * SEASON_POINT_WIN + draws * SEASON_POINT_DRAW;
  const form = rows
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-5)
    .map((row) => sideOutcome(side, row));
  let streak: SeasonSideStat['streak'] = null;
  for (let i = form.length - 1; i >= 0; i -= 1) {
    if (!streak) streak = { outcome: form[i], count: 1 };
    else if (form[i] === streak.outcome) streak.count += 1;
    else break;
  }
  return {
    played,
    wins,
    draws,
    losses,
    doubleLosses,
    points,
    ppg: played > 0 ? Math.round((points / played) * 100) / 100 : null,
    brier: played > 0 ? Math.round((brierSum / played) * 1000) / 1000 : null,
    form,
    streak,
  };
}

function buildTable(boundary: SeasonBoundary, rows: MatchRow[]): SeasonTable {
  const user = buildSide(rows, 'user');
  const ai = buildSide(rows, 'ai');
  const gateMet = rows.length >= SEASON_MIN_MATCHES;
  let ranks: SeasonTable['ranks'] = null;
  let leader: SeasonTable['leader'] = null;
  if (gateMet) {
    const userFirst =
      user.points !== ai.points
        ? user.points > ai.points
        : (user.brier ?? 0) <= (ai.brier ?? 0);
    ranks = userFirst ? { user: 1, ai: 2 } : { user: 2, ai: 1 };
    leader =
      user.points === ai.points && user.brier === ai.brier
        ? 'tie'
        : userFirst
          ? 'user'
          : 'ai';
  }
  return {
    ...boundary,
    matches: rows.length,
    gateMet,
    needed: Math.max(0, SEASON_MIN_MATCHES - rows.length),
    user,
    ai,
    ranks,
    leader,
  };
}

/**
 * 只收与校准面板同一纳入口径的契约：服务端存证、完整性通过、双人复核确认、有结果证据。
 * 未能进场的记录单独计数，不静默丢弃。
 */
export function buildSeasonStandings(
  contracts: PredictionContract[],
  excludeIds: Set<string> = new Set(),
): SeasonStandings {
  const rowsBySeason = new Map<string, { boundary: SeasonBoundary; rows: MatchRow[] }>();
  let undated = 0;
  let pendingReview = 0;
  let missingEvidence = 0;

  for (const contract of contracts) {
    if (excludeIds.has(contract.id)) continue;
    if (contract.status === 'pending') continue;
    const resolved = predictionOutcomes(contract);
    if (!resolved) {
      missingEvidence += 1;
      continue;
    }
    if (contract.reviewStatus !== 'confirmed') {
      pendingReview += 1;
      continue;
    }
    if (contract.ledger !== 'server' || contract.integrityValid !== true) continue;
    const boundary = seasonOf(contract.resolutionDate);
    if (!boundary) {
      undated += 1;
      continue;
    }
    const entry = rowsBySeason.get(boundary.key) || { boundary, rows: [] };
    entry.rows.push({ contract, date: contract.resolutionDate || boundary.end, ...resolved });
    rowsBySeason.set(boundary.key, entry);
  }

  const seasons = [...rowsBySeason.values()]
    .sort((a, b) => b.boundary.key.localeCompare(a.boundary.key))
    .map((entry) => buildTable(entry.boundary, entry.rows));

  return {
    current: seasons[0] || null,
    previous: seasons[1] || null,
    seasons,
    undated,
    pendingReview,
    missingEvidence,
  };
}

/** 连胜 / 连平 / 连负的中文写法。 */
export function streakLabel(streak: SeasonSideStat['streak']): string | null {
  if (!streak) return null;
  const word = streak.outcome === 'W' ? '连胜' : streak.outcome === 'D' ? '连平' : '连负';
  return `${streak.count} ${word}`;
}
