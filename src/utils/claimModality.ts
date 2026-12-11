/**
 * Claim 口径（P1）：把一句话主张按“语气/状态”分成可核验的类型。
 *
 * 只做规则分类，不调用模型、不推断事实真假：
 * - 未命中任何线索时一律 unknown，不猜；
 * - 线索词与命中位置保留在 matched 里，便于复核；
 * - confidence 是“规则命中把握”，不是“事实可信度”。
 */

export type ClaimType =
  | 'announcement'
  | 'plan'
  | 'progress'
  | 'fact'
  | 'forecast'
  | 'denial'
  | 'correction'
  | 'unknown';

export type ClaimStatus =
  | 'announced'
  | 'planned'
  | 'in_progress'
  | 'completed'
  | 'denied'
  | 'corrected'
  | 'unknown';

export const CLAIM_MODALITY_VERSION = 'rule.v4';

export interface ClaimModality {
  claimType: ClaimType;
  claimStatus: ClaimStatus;
  confidence: number;
  method: typeof CLAIM_MODALITY_VERSION;
  matched: string[];
}

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  announced: '宣布',
  planned: '计划',
  in_progress: '进行中',
  completed: '已发生',
  denied: '否认',
  corrected: '更正',
  unknown: '未判定',
};

export const CLAIM_STATUS_HINT: Record<ClaimStatus, string> = {
  announced: '标题/正文是发布、公布、签署一类动作，表示“有人宣布了这件事”，不等于事情已落地。',
  planned: '出现计划、将于、预计、目标一类时间或意图线索，表示“打算做”，尚未发生。',
  in_progress: '出现正在、启动、开工、试产一类线索，表示“已经开始但未完成”。',
  completed: '出现已完成、已交付、已投产、已达成一类明确完成线索，表示“已经发生”。',
  denied: '出现否认、辟谣、驳回、撤回一类线索，表示相关说法被否认或撤销。',
  corrected: '出现更正、修正、改口一类线索，表示原说法被更正。',
  unknown: '没有足够线索判断是宣布、计划还是已发生；按未知处理，不替原文下结论。',
};

type Rule = {
  type: ClaimType;
  status: ClaimStatus;
  confidence: number;
  patterns: RegExp[];
};

/**
 * 规则顺序即优先级：否认/更正 > 明确完成 > 计划 > 进行中 > 宣布 > 预测。
 * “计划投产”这类句子先命中“计划”，不会被“投产”误判成已完成。
 */
const RULES: Rule[] = [
  {
    type: 'denial',
    status: 'denied',
    confidence: 0.85,
    patterns: [
      /否认/,
      /辟谣/,
      /驳斥/,
      /驳回/,
      /撤回(?:声明|起诉|指控|申请)?/,
      /澄清/,
      /\bden(?:y|ies|ied)\b/i,
      /\brefut/i,
      /\bretracts?\b|\bretracted\b/i,
    ],
  },
  {
    type: 'correction',
    status: 'corrected',
    confidence: 0.85,
    // 只认“更正/修正某说法”的表述；统计口径的“数据修正”“修正案”不算主张被更正
    patterns: [/更正/, /改口/, /纠错/, /修正(?:为|公告|说明)/, /\bcorrects\b/i],
  },
  {
    type: 'fact',
    status: 'completed',
    confidence: 0.8,
    patterns: [
      /已(?:经)?(?:完成|交付|投产|量产|通车|上市|生效|达成|实现|签署|批准|通过|发布|推出|发射|开港|并网)/,
      /(?:正式|成功)(?:投产|量产|交付|通车|并网|发射)/,
      /已(?:经)?[^，。；]{0,12}(?:达成|签署|签订|签约)/,
      /\b(?:completed|fulfilled|has reached|have reached)\b/i,
    ],
  },
  {
    type: 'plan',
    status: 'planned',
    confidence: 0.7,
    patterns: [
      /计划/,
      /(?:^|[^模])拟(?:于|在|再|将|建|投资|收购|推出|发布|买|卖)?/,
      /将(?:于|在|会|要|推出|发布|投资|收购|建设|实现)/,
      /预计(?:于|在)/,
      /目标(?:是|为|在于)/,
      /20\d{2}\s*年(?:前|底|内)?\s*(?:实现|推出|量产|投产|上市|建成|交付)/,
      /\bplans? to\b/i,
      /\baims? to\b/i,
      /\bset to\b/i,
      /\bexpects? to\b/i,
      /\bwill\b/i,
    ],
  },
  {
    type: 'progress',
    status: 'in_progress',
    confidence: 0.65,
    patterns: [
      /正在/,
      /进行中/,
      /推进中/,
      /已启动/,
      /启动/,
      /开工建设/,
      /已开工/,
      /试产/,
      /试运行/,
      /调试中/,
      /\bunderway\b/i,
      /\bin progress\b/i,
      /\bhas begun\b/i,
    ],
  },
  {
    type: 'announcement',
    status: 'announced',
    confidence: 0.7,
    patterns: [
      /宣布/,
      /公布/,
      /发布/,
      /披露/,
      /官宣/,
      /签署/,
      /签订/,
      /批准/,
      /核准/,
      /推出/,
      /上线/,
      /启用/,
      /开售/,
      /发售/,
      /上架/,
      /开卖/,
      /预售/,
      /任命/,
      /\bannounc/i,
      /\bunveil/i,
      /\bsign(?:s|ed)?\b/i,
      /\bapprov/i,
      /\blaunch/i,
      /\bintroduc/i,
      /\breleases?\b/i,
      /\bdebut/i,
    ],
  },
  {
    type: 'forecast',
    status: 'unknown',
    confidence: 0.55,
    patterns: [/预计/, /预测/, /有望/, /可能/, /或将/, /估值/, /\bforecast/i, /\bexpected?\b/i, /\blikely\b/i, /\bmay\b/i, /\bcould\b/i],
  },
];

const UNKNOWN: ClaimModality = {
  claimType: 'unknown',
  claimStatus: 'unknown',
  confidence: 0,
  method: CLAIM_MODALITY_VERSION,
  matched: [],
};

export function classifyClaimModality(text: string): ClaimModality {
  const source = String(text || '').trim();
  if (!source) return { ...UNKNOWN };
  for (const rule of RULES) {
    const matched: string[] = [];
    for (const pattern of rule.patterns) {
      const hit = source.match(pattern);
      if (hit && hit[0]) matched.push(hit[0].trim());
    }
    if (matched.length > 0) {
      return {
        claimType: rule.type,
        claimStatus: rule.status,
        confidence: rule.confidence,
        method: CLAIM_MODALITY_VERSION,
        matched: Array.from(new Set(matched)).slice(0, 4),
      };
    }
  }
  return { ...UNKNOWN };
}

/** 证据来源独立性：官方文件/声明算一手，媒体报道算二手，未知不冒充。 */
export type EvidenceIndependence = 'primary' | 'secondary' | 'unknown';

export function evidenceIndependence(sourceType: string): EvidenceIndependence {
  const value = String(sourceType || '').trim().toLowerCase();
  if (value === 'official_statement' || value === 'primary_document') return 'primary';
  if (value === 'reported_media' || value === 'wire' || value === 'secondary') return 'secondary';
  return 'unknown';
}

export const EVIDENCE_INDEPENDENCE_LABEL: Record<EvidenceIndependence, string> = {
  primary: '一手来源',
  secondary: '二手报道',
  unknown: '来源类型未知',
};
