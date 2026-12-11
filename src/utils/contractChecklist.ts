import { assessPredictionQuestionQuality } from './predictionQuestions';

/**
 * 立约检查单：借航空"起飞前检查单"，把立约前必须确认的事逐项列出来核对。
 * 硬性项不过就不起飞（不签订）；建议项不过只提示，仍可签。
 * 检查只看契约里已有的字段，不引入新的填写负担。
 */

export type ChecklistSeverity = 'required' | 'recommended';

export interface ContractChecklistDraft {
  question: string;
  falsifiable: string;
  resolutionCriteria?: string;
  premises?: string[];
  confidence: number;
  targetVerificationDate?: string;
  createdAt?: string;
  dataCutoffAt?: string;
}

export interface ContractChecklistResult {
  id: string;
  label: string;
  detail: string;
  severity: ChecklistSeverity;
  pass: boolean;
  /** 未通过时的一句原因。 */
  reason: string;
}

export interface ContractChecklist {
  items: ContractChecklistResult[];
  requiredFails: ContractChecklistResult[];
  recommendedFails: ContractChecklistResult[];
  passed: number;
  total: number;
  ready: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_HORIZON_DAYS = 365;

function daysBetween(fromIso: string, toIso: string): number | null {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return (to - from) / DAY_MS;
}

export function buildContractChecklist(
  draft: ContractChecklistDraft,
  nowIso: string = new Date().toISOString(),
): ContractChecklist {
  const question = String(draft.question || '').trim();
  const falsifiable = String(draft.falsifiable || '').trim();
  const criteria = String(draft.resolutionCriteria || '').trim();
  const premises = (draft.premises || []).map((item) => String(item).trim()).filter(Boolean);
  const confidence = Number(draft.confidence);
  const createdAt = draft.createdAt || nowIso;
  const horizon = draft.targetVerificationDate
    ? daysBetween(createdAt, draft.targetVerificationDate)
    : null;
  const hardQuestionIssues = assessPredictionQuestionQuality(question).filter(
    (issue) => issue.severity === 'hard',
  );

  const items: ContractChecklistResult[] = [
    {
      id: 'question',
      label: '命题可证伪',
      detail: '有明确时间窗与可判定结果，不用"是否发展/前景如何"这类说法',
      severity: 'required',
      pass: question.length > 0 && hardQuestionIssues.length === 0,
      reason: hardQuestionIssues[0]?.message || '命题为空',
    },
    {
      id: 'falsifiable',
      label: '证伪线写清',
      detail: '写明出现什么情况算判断失效，到期只按这句话核对',
      severity: 'required',
      pass: falsifiable.length >= 8,
      reason: '证伪线太短，至少写清一个可核验的失效条件',
    },
    {
      id: 'criteria',
      label: '判定口径先定',
      detail: '到期按什么来源、什么条件算"是"与"否"，签约前定好',
      severity: 'required',
      pass: criteria.length >= 10,
      reason: '判定口径缺失或过短',
    },
    {
      id: 'horizon',
      label: '验证窗口明确',
      detail: `到期日在今天之后、且不超过 ${MAX_HORIZON_DAYS} 天`,
      severity: 'required',
      pass: horizon !== null && horizon > 0 && horizon <= MAX_HORIZON_DAYS,
      reason: '到期日缺失、已过或超过一年',
    },
    {
      id: 'cutoff',
      label: '数据截止不晚于签发',
      detail: '只用签发前已知的信息，防止前视偏差',
      severity: 'required',
      pass:
        Boolean(draft.dataCutoffAt) &&
        Date.parse(String(draft.dataCutoffAt)) <= Date.parse(createdAt),
      reason: '数据截止时间晚于签发时间或缺失',
    },
    {
      id: 'premises',
      label: '前提至少两条',
      detail: '判断依赖的前提逐条写出，哪条不成立要能对应到证伪线',
      severity: 'recommended',
      pass: premises.length >= 2,
      reason: '前提少于两条',
    },
    {
      id: 'probability',
      label: '概率留有余地',
      detail: '概率在 5%–95% 之间；极端值需要极强的证据',
      severity: 'recommended',
      pass: Number.isFinite(confidence) && confidence >= 5 && confidence <= 95,
      reason: '概率接近 0 或 100，几乎没有犯错空间',
    },
  ];

  const requiredFails = items.filter((item) => item.severity === 'required' && !item.pass);
  const recommendedFails = items.filter(
    (item) => item.severity === 'recommended' && !item.pass,
  );
  return {
    items,
    requiredFails,
    recommendedFails,
    passed: items.filter((item) => item.pass).length,
    total: items.length,
    ready: requiredFails.length === 0,
  };
}
