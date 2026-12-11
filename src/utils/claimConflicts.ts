import crypto from "node:crypto";

/**
 * 可复核的冲突候选检测（3.0 A-EVD-05）。
 *
 * 只做一件事：在同一事件里，找出"文本几乎相同、但数值不同"的两条主张，
 * 把两个说法并列登记为候选。它不判断谁对、不改写主张、不生成结论；
 * 只有人工确认后才在页面上标为"已确认的冲突"。
 */

export interface ConflictEvidenceInput {
  id: string;
  quote?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  publishedAt?: string | null;
  independenceGroup?: string | null;
}

export interface ConflictClaimInput {
  id: string;
  text: string;
  evidence: ConflictEvidenceInput[];
}

export interface ConflictCandidate {
  id: string;
  leftClaimId: string;
  rightClaimId: string;
  leftEvidenceId: string | null;
  rightEvidenceId: string | null;
  field: string;
  leftValue: string;
  rightValue: string;
  reason: string;
}

const NUMBER_RE =
  /\d+(?:[.,]\d+)?\s*(?:%|％|万亿元|亿元|万元|万美元|亿美元|美元|港元|欧元|日元|万亿|亿|万|千|辆|台|家|个|名|人|天|年|月|日|小时|分钟|GB|TB|MB|Gbps|Mbps|GHz|MHz|Hz|kW|W|mAh|英寸|寸)?/g;

const UNIT_RE =
  /(%|％|万亿元|亿元|万元|万美元|亿美元|美元|港元|欧元|日元|万亿|亿|万|千|辆|台|家|个|名|人|天|年|月|日|小时|分钟|GB|TB|MB|Gbps|Mbps|GHz|MHz|Hz|kW|W|mAh|英寸|寸)$/;

function cleanText(input: unknown): string {
  return String(input || "").trim();
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function numberTokens(text: string): string[] {
  return (String(text || "").match(NUMBER_RE) || []).map((token) =>
    token.replace(/[\s,]/g, "").replace(/％/g, "%"),
  );
}

function skeleton(text: string): string {
  return normalizeText(text).replace(NUMBER_RE, "#");
}

function unitOf(token: string): string {
  const match = token.match(UNIT_RE);
  return match ? match[1] : "";
}

function unitSetsCompatible(left: string[], right: string[]): boolean {
  const leftUnits = new Set(left.map(unitOf).filter(Boolean));
  const rightUnits = new Set(right.map(unitOf).filter(Boolean));
  if (leftUnits.size === 0 || rightUnits.size === 0) return true;
  for (const unit of leftUnits) if (rightUnits.has(unit)) return true;
  return false;
}

function bigrams(text: string): Set<string> {
  const chars = [...text];
  const out = new Set<string>();
  for (let i = 0; i < chars.length - 1; i += 1) out.add(chars[i] + chars[i + 1]);
  return out;
}

function similarity(left: string, right: string): number {
  if (left === right) return 1;
  const a = bigrams(left);
  const b = bigrams(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

function isDateOnlyToken(token: string): boolean {
  return (
    /^(19|20)\d{2}$/.test(token.replace(/[^\d]/g, "")) ||
    /^\d{1,2}(日|月|年)$/.test(token)
  );
}

function claimGroups(claim: ConflictClaimInput): Set<string> {
  return new Set(
    claim.evidence
      .map((item) => String(item.independenceGroup || item.sourceName || "").trim())
      .filter(Boolean),
  );
}

function differenceTokens(left: string[], right: string[]): string[] {
  const remaining = [...right];
  return left.filter((token) => {
    const index = remaining.indexOf(token);
    if (index >= 0) {
      remaining.splice(index, 1);
      return false;
    }
    return true;
  });
}

function sameMultiset(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((value, index) => value === b[index]);
}

function pickEvidence(claim: ConflictClaimInput, values: string[]): string | null {
  const quoteBearing = claim.evidence.filter((item) => cleanText(item.quote));
  if (quoteBearing.length === 0) return claim.evidence[0]?.id || null;
  const digits = values.map((value) => value.replace(/[^\d.]/g, "")).filter(Boolean);
  const hit = quoteBearing.find((item) => digits.some((digit) => cleanText(item.quote).includes(digit)));
  return (hit || quoteBearing[0]).id;
}

function candidateId(
  leftClaimId: string,
  rightClaimId: string,
  leftValue: string,
  rightValue: string,
): string {
  return `cnf_${crypto
    .createHash("sha1")
    .update(`${leftClaimId}|${rightClaimId}|${leftValue}|${rightValue}`)
    .digest("hex")
    .slice(0, 16)}`;
}

/**
 * 返回去重后的冲突候选。判定门槛刻意保守：
 * - 文本骨架完全一致（仅数字不同），或骨架相似度 ≥ 0.86；
 * - 至少一方带数值，且数值集合不同；
 * - 单位有交集（都没有单位时放行）。
 */
export function detectConflictCandidates(claims: ConflictClaimInput[]): ConflictCandidate[] {
  const out: ConflictCandidate[] = [];
  const seen = new Set<string>();
  const seenValues = new Set<string>();
  for (let i = 0; i < claims.length; i += 1) {
    for (let j = i + 1; j < claims.length; j += 1) {
      const left = claims[i];
      const right = claims[j];
      const leftNumbers = numberTokens(left.text);
      const rightNumbers = numberTokens(right.text);
      if (leftNumbers.length === 0 || rightNumbers.length === 0) continue;
      if (sameMultiset(leftNumbers, rightNumbers)) continue;
      // 冲突必须来自不同独立来源；同一来源不同时点的快照不是冲突。
      const leftGroups = claimGroups(left);
      const rightGroups = claimGroups(right);
      if (leftGroups.size === 0 || rightGroups.size === 0) continue;
      if ([...leftGroups].some((group) => rightGroups.has(group))) continue;
      const leftSkeleton = skeleton(left.text);
      const rightSkeleton = skeleton(right.text);
      if (!leftSkeleton || !rightSkeleton) continue;
      // 只比较"去掉数字后文字完全一致"的主张；相似但不同的句子不升级为冲突。
      if (leftSkeleton !== rightSkeleton) continue;
      if (!unitSetsCompatible(leftNumbers, rightNumbers)) continue;
      // 标题里的年份（2026）常与另一条标题的省略写法不同，不构成数值冲突。
      const leftDiff = differenceTokens(leftNumbers, rightNumbers).filter((token) => !isDateOnlyToken(token));
      const rightDiff = differenceTokens(rightNumbers, leftNumbers).filter((token) => !isDateOnlyToken(token));
      if (leftDiff.length === 0 || rightDiff.length === 0) continue;
      const leftValue = leftDiff.join(" / ");
      const rightValue = rightDiff.join(" / ");
      const id = candidateId(left.id, right.id, leftValue, rightValue);
      if (seen.has(id)) continue;
      // 同一事件里三篇稿子互相重复时，只留一条并列，避免同一组数值刷屏。
      const valueKey = [leftValue, rightValue].sort().join("||");
      if (seenValues.has(valueKey)) continue;
      seen.add(id);
      seenValues.add(valueKey);
      out.push({
        id,
        leftClaimId: left.id,
        rightClaimId: right.id,
        leftEvidenceId: pickEvidence(left, leftNumbers),
        rightEvidenceId: pickEvidence(right, rightNumbers),
        field: "数值",
        leftValue,
        rightValue,
        reason: "两条主张文字相同、数值不同，且来自不同独立来源；系统未判定哪一条为准。",
      });
    }
  }
  return out;
}
