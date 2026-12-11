import type { ClaimRecord, EvidenceRecord } from '../types';
import type { EventBundle } from './decisionWorkflow';
import { headlineSimilarity } from './evidenceProfile';
import { buildFactLedger, FACT_SAME_THRESHOLD } from './eventCase';

/**
 * 竞争假说分析（ACH，Heuer）：不比较"哪条假说得到的支持最多"，
 * 而是逐条证据判断它与每条假说是否相容，最后取"被排除最少"的那条。
 *
 * 三条硬约定：
 *  1. 假说必须并列三条以上：主张 A、相反说法 B、以及"都不对/更复杂"的 C（避免被逼成二选一）；
 *  2. 单元格是判"矛盾"还是"相容"，不是打分；没有证据支持的假说只算"没被排除"，不算"被证实"；
 *  3. 自动判定只是草稿（按主张-证据关系与文字相似度），允许人工改判，改判单独留痕。
 */

export type AchRating = 'consistent' | 'inconsistent' | 'not-applicable';
export type AchRowKind = 'fact' | 'contradiction' | 'missing';
export type AchHypothesisKind = 'claim' | 'counter' | 'residual';

export interface AchHypothesis {
  id: string;
  code: string;
  text: string;
  kind: AchHypothesisKind;
  /** 相反说法没有具体来源、由主张逆推而来时为 true。 */
  synthesized?: boolean;
}

export interface AchRow {
  id: string;
  text: string;
  kind: AchRowKind;
  sourceCount: number;
  sources: string[];
  /** 是否来自官方声明或一手文件。 */
  official: boolean;
  /** hypothesisId → 判定。 */
  ratings: Record<string, AchRating>;
  /** 自动判定结果，用于提示"已人工改判"。 */
  auto: Record<string, AchRating>;
}

export interface AchTally {
  hypothesisId: string;
  code: string;
  inconsistent: number;
  consistent: number;
  applicable: number;
}

export interface AchMatrix {
  eventId: string;
  hypotheses: AchHypothesis[];
  rows: AchRow[];
  tally: AchTally[];
  /** 被排除最少的假说 id（可能并列）。 */
  leaders: string[];
  /** 有区分力的证据行（排除了一部分假说，但不是全部）。 */
  discriminatingIds: string[];
  /** 与所有假说都不相容的证据行，需要先复核。 */
  conflictedIds: string[];
  notes: string[];
  /** 范围说明（如"另有 k 条相反证据针对其他主张"），不随改判重算。 */
  contextNotes: string[];
  /** 人工改判的单元格数。 */
  overriddenCells: number;
}

/** 人工改判：rowId → hypothesisId → 判定。 */
export type AchOverrideMap = Record<string, Record<string, AchRating>>;

export const ACH_RATING_CYCLE: AchRating[] = ['consistent', 'inconsistent', 'not-applicable'];

export const RATING_LABEL: Record<AchRating, string> = {
  consistent: '相容',
  inconsistent: '矛盾',
  'not-applicable': '无关',
};

export const ACH_RESIDUAL_TEXT = '两种说法各自只对了一部分，或关键事实尚未披露（暂不选边）';

/** 自动判定把一条证据引为事实行时，最多纳入几条。 */
export const ACH_MAX_CONTRADICTIONS = 4;
export const ACH_MAX_FACTS = 8;
export const ACH_MAX_MISSING = 3;
/** 两行证据文字相似度达到此值时视为同一条。 */
const ROW_DEDUPE_THRESHOLD = 0.6;

export function achRowId(kind: AchRowKind, text: string): string {
  return `${kind}|${text.replace(/\s+/g, ' ').slice(0, 48)}`;
}

function cleanText(value: unknown, max = 160): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function isOfficialRecord(item: EvidenceRecord): boolean {
  return item.sourceType === 'official_statement' || item.sourceType === 'primary_document';
}

function ratingsFor(values: Partial<Record<string, AchRating>>): Record<string, AchRating> {
  return {
    A: values.A || 'not-applicable',
    B: values.B || 'not-applicable',
    C: values.C || 'not-applicable',
  };
}

function finalize(
  core: {
    eventId: string;
    hypotheses: AchHypothesis[];
    rows: AchRow[];
    contextNotes?: string[];
  },
  overriddenCells = 0
): AchMatrix {
  const tally: AchTally[] = core.hypotheses.map((hypothesis) => {
    let inconsistent = 0;
    let consistent = 0;
    core.rows.forEach((row) => {
      const rating = row.ratings[hypothesis.id];
      if (rating === 'inconsistent') inconsistent += 1;
      else if (rating === 'consistent') consistent += 1;
    });
    return {
      hypothesisId: hypothesis.id,
      code: hypothesis.code,
      inconsistent,
      consistent,
      applicable: inconsistent + consistent,
    };
  });

  // 只在实际被证据触及过的假说里比较"被排除最少"；一条证据都没指向的假说单列提示，
  // 否则"没人反驳它"会被误读成"它最可能"。
  const touched = tally.filter((item) => item.applicable > 0);
  const leaderPool = touched.length > 0 ? touched : tally;
  const minInconsistent = Math.min(...leaderPool.map((item) => item.inconsistent));
  const leaders = leaderPool
    .filter((item) => item.inconsistent === minInconsistent)
    .map((item) => item.hypothesisId);

  const discriminatingIds: string[] = [];
  const conflictedIds: string[] = [];
  core.rows.forEach((row) => {
    const values = Object.values(row.ratings);
    const inconsistent = values.filter((value) => value === 'inconsistent').length;
    const applicable = values.filter((value) => value !== 'not-applicable').length;
    if (applicable > 0 && inconsistent === applicable) conflictedIds.push(row.id);
    else if (inconsistent > 0) discriminatingIds.push(row.id);
  });

  const notes: string[] = [];
  if (core.rows.length === 0) {
    notes.push('目前还没有可用作判断的证据行，矩阵先只有假说。');
  } else if (tally.every((item) => item.inconsistent === 0)) {
    notes.push(
      '现有证据没有排除任何假说——它们要么太笼统，要么同时符合所有说法。去找能"打死"其中一条的证据。'
    );
  }
  if (conflictedIds.length > 0) {
    notes.push(`${conflictedIds.length} 行证据与所有假说都不相容：先复核这些证据本身，或补一条新假说。`);
  }
  const untouched = tally.filter((item) => item.applicable === 0);
  if (core.rows.length > 0 && untouched.length > 0) {
    notes.push(
      `${untouched.map((item) => item.code).join('、')} 还没有被任何一条证据触及：没被排除，只是因为还没有证据指向它。`
    );
  }

  return {
    eventId: core.eventId,
    hypotheses: core.hypotheses,
    rows: core.rows,
    tally,
    leaders,
    discriminatingIds,
    conflictedIds,
    notes: [...notes, ...(core.contextNotes || [])],
    contextNotes: core.contextNotes || [],
    overriddenCells,
  };
}

/**
 * 从事件包里构造 ACH 矩阵。没有主张时返回 null（没有可竞争的命题）。
 */
export function buildAchMatrix(bundle: EventBundle): AchMatrix | null {
  const claims = bundle.claims;
  if (claims.length === 0) return null;

  const counterEvidence = bundle.evidence.filter((item) => item.relation === 'contradicts');
  const countFor = (claimId: string) => counterEvidence.filter((item) => item.claimId === claimId).length;
  const focus: ClaimRecord = claims.slice().sort((left, right) => countFor(right.id) - countFor(left.id))[0];

  const focusContradictions = counterEvidence.filter((item) => item.claimId === focus.id);
  const counterText =
    cleanText(focusContradictions[0]?.quote || focusContradictions[0]?.note, 140) ||
    cleanText(bundle.event.delta.contradictions[0], 140);

  const hypotheses: AchHypothesis[] = [
    { id: 'A', code: 'A', text: cleanText(focus.text, 160), kind: 'claim' },
    {
      id: 'B',
      code: 'B',
      text: counterText || `「${cleanText(focus.text, 56)}」不成立，或其前提不存在`,
      kind: 'counter',
      synthesized: !counterText,
    },
    { id: 'C', code: 'C', text: ACH_RESIDUAL_TEXT, kind: 'residual' },
  ];

  const rows: AchRow[] = [];
  const pushRow = (row: AchRow) => {
    if (rows.some((existing) => existing.id === row.id)) return;
    if (rows.some((existing) => headlineSimilarity(existing.text, row.text) >= ROW_DEDUPE_THRESHOLD)) return;
    rows.push(row);
  };

  // 1) 相反证据：指向主张 A 的，判 A 矛盾、B 相容
  focusContradictions.slice(0, ACH_MAX_CONTRADICTIONS).forEach((item) => {
    const text = cleanText(item.quote || item.note, 140) || `${item.sourceName} 提出了相反说法`;
    const auto = ratingsFor({ A: 'inconsistent', B: 'consistent' });
    pushRow({
      id: achRowId('contradiction', text),
      text,
      kind: 'contradiction',
      sourceCount: item.sourceName ? 1 : 0,
      sources: item.sourceName ? [item.sourceName] : [],
      official: isOfficialRecord(item),
      ratings: { ...auto },
      auto,
    });
  });

  // 2) 事件级相反说法（没有挂到具体证据记录上的）
  bundle.event.delta.contradictions.forEach((raw) => {
    if (rows.filter((row) => row.kind === 'contradiction').length >= ACH_MAX_CONTRADICTIONS) return;
    const text = cleanText(raw, 140);
    if (!text) return;
    const auto = ratingsFor({ A: 'inconsistent', B: 'consistent' });
    pushRow({
      id: achRowId('contradiction', text),
      text,
      kind: 'contradiction',
      sourceCount: 0,
      sources: [],
      official: false,
      ratings: { ...auto },
      auto,
    });
  });

  // 3) 直接支持主张 A 的证据记录
  bundle.evidence
    .filter((item) => item.relation === 'supports' && item.claimId === focus.id)
    .slice(0, 3)
    .forEach((item) => {
      const text = cleanText(item.quote || item.note, 140) || `${item.sourceName} 的报道支持该说法`;
      const auto = ratingsFor({ A: 'consistent', B: 'inconsistent' });
      pushRow({
        id: achRowId('fact', text),
        text,
        kind: 'fact',
        sourceCount: item.sourceName ? 1 : 0,
        sources: item.sourceName ? [item.sourceName] : [],
        official: isOfficialRecord(item),
        ratings: { ...auto },
        auto,
      });
    });

  // 4) 事实台账：与某条假说文字高度重合才判"相容"，否则如实标"无关"
  const facts = buildFactLedger(bundle, Number.MAX_SAFE_INTEGER);
  const factRows = facts
    .map((entry) => {
      const simA = headlineSimilarity(entry.text, hypotheses[0].text);
      const simB = hypotheses[1].synthesized ? 0 : headlineSimilarity(entry.text, hypotheses[1].text);
      let auto: Record<string, AchRating>;
      if (simA >= FACT_SAME_THRESHOLD && simB >= FACT_SAME_THRESHOLD) {
        auto = ratingsFor({ A: 'consistent', B: 'consistent' });
      } else if (simA >= FACT_SAME_THRESHOLD && simA >= simB) {
        auto = ratingsFor({ A: 'consistent', B: 'inconsistent' });
      } else if (simB >= FACT_SAME_THRESHOLD) {
        auto = ratingsFor({ A: 'inconsistent', B: 'consistent' });
      } else {
        auto = ratingsFor({});
      }
      const rated = Object.values(auto).some((value) => value !== 'not-applicable');
      return { entry, auto, rated };
    })
    .sort((left, right) => {
      if (left.rated !== right.rated) return left.rated ? -1 : 1;
      return right.entry.sources.length - left.entry.sources.length;
    });

  factRows.forEach(({ entry, auto }) => {
    if (rows.filter((row) => row.kind === 'fact').length >= ACH_MAX_FACTS) return;
    pushRow({
      id: achRowId('fact', entry.text),
      text: entry.text,
      kind: 'fact',
      sourceCount: entry.sources.length,
      sources: entry.sources,
      official: false,
      ratings: { ...auto },
      auto,
    });
  });

  // 5) 待补证据：现在没有来源，但一旦出现会直接区分假说
  bundle.event.delta.missingEvidence.slice(0, ACH_MAX_MISSING).forEach((raw) => {
    const text = cleanText(raw, 140);
    if (!text) return;
    const auto = ratingsFor({});
    pushRow({
      id: achRowId('missing', text),
      text,
      kind: 'missing',
      sourceCount: 0,
      sources: [],
      official: false,
      ratings: { ...auto },
      auto,
    });
  });

  const contextNotes: string[] = [];
  const otherClaimContradictions = counterEvidence.filter((item) => item.claimId && item.claimId !== focus.id).length;
  if (otherClaimContradictions > 0) {
    contextNotes.push(`另有 ${otherClaimContradictions} 条相反证据针对其他主张，未进入本矩阵。`);
  }
  if (hypotheses[1].synthesized) {
    contextNotes.push('相反说法还没有具体来源，B 是按主张逆推的；出现第一家相反报道后以报道原文替换。');
  }

  return finalize({ eventId: bundle.event.id, hypotheses, rows, contextNotes });
}

/** 应用人工改判并重新计算排除数与结论。 */
export function applyAchOverrides(base: AchMatrix, overrides: AchOverrideMap | undefined): AchMatrix {
  if (!overrides || Object.keys(overrides).length === 0) return base;
  let overriddenCells = 0;
  const rows = base.rows.map((row) => {
    const patch = overrides[row.id];
    if (!patch) return row;
    const ratings = { ...row.ratings };
    Object.entries(patch).forEach(([hypothesisId, value]) => {
      if (!(hypothesisId in ratings)) return;
      if (!ACH_RATING_CYCLE.includes(value)) return;
      if (ratings[hypothesisId] !== value) overriddenCells += 1;
      ratings[hypothesisId] = value;
    });
    return { ...row, ratings };
  });

  return finalize(
    {
      eventId: base.eventId,
      hypotheses: base.hypotheses,
      rows,
      contextNotes: base.contextNotes,
    },
    overriddenCells
  );
}
