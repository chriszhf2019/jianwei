import type { PredictionContract } from '../types';

/**
 * 预测账本合并 —— 双端唯一规则。
 *
 * 产品承诺是「判断可证伪、可复盘」，而这只有在判断进了服务端账本（带 integrity_hash、
 * 到期由服务端结算）时才成立。localStorage 里的判断换台机器、清个缓存就没了。
 *
 * 所以合并必须以服务端为准，同时把「本地和账本不一致」当成要让用户知道的异常，
 * 而不是静默丢弃：
 *
 *   - 服务端有的条目：一律以服务端版本为准（本地派生字段可能已过期）；
 *   - 同 id 但稳定字段不同：本地版本没写进去或被别处改过 → 记为 drift，不覆盖、不丢弃；
 *   - 服务端没有的条目：留在本地并标记 ledger:'local'，等待重试；
 *   - 已结算却不在账本里的本地条目：创建接口补不回来（只接受 pending）→ 单独标记，必须可见；
 *   - 服务端返回但完整性校验失败的条目：记为 broken_integrity。
 *
 * 纯函数，不发请求：判定规则只在这里定义，hook 与界面都引用本模块，避免两处各写一套。
 */

export type LedgerIssueKind = 'pending_sync' | 'resolved_offledger' | 'drift' | 'broken_integrity';

export interface LedgerIssue {
  id: string;
  kind: LedgerIssueKind;
  question: string;
  /** 面向用户的一句话说明 */
  detail: string;
  /** 是否还能靠重新调用创建/更新接口自动修复 */
  retryable: boolean;
}

export interface LedgerMergeResult {
  contracts: PredictionContract[];
  issues: LedgerIssue[];
  /** 仍需推送服务端的本地条目 id */
  pendingSyncIds: string[];
  /** 本地与账本内容不一致，需要人工确认的 id */
  driftedIds: string[];
}

/** 参与 drift 比较的稳定字段：这些一旦写定就不该随渲染或派生逻辑变化。 */
const STABLE_FIELDS = [
  'articleId',
  'question',
  'targetVerificationDate',
  'status',
  'actualOutcome',
  'brierScore',
] as const;

function stableSignature(contract: PredictionContract): string {
  const parts = STABLE_FIELDS.map((field) => String((contract as any)[field] ?? ''));
  parts.push(
    `${contract.userPred?.direction ?? ''}/${contract.userPred?.confidence ?? ''}`,
    `${contract.aiPred?.direction ?? ''}/${contract.aiPred?.confidence ?? ''}`
  );
  return parts.join('|');
}

function issueText(kind: LedgerIssueKind): string {
  switch (kind) {
    case 'pending_sync':
      return '只在本地，尚未写入服务端账本';
    case 'resolved_offledger':
      return '已在本地标记复盘结果，但账本里没有这条契约，补录接口不接受已结算条目';
    case 'drift':
      return '本地内容与账本不一致，已按账本显示';
    case 'broken_integrity':
      return '账本完整性校验未通过';
  }
}

/** 可重试的问题排前面，同类按签发时间倒序。 */
function sortIssues(issues: LedgerIssue[]): LedgerIssue[] {
  return [...issues].sort((a, b) => {
    if (a.retryable !== b.retryable) return a.retryable ? -1 : 1;
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
    return a.id.localeCompare(b.id);
  });
}

export function mergePredictionLedger(
  localContracts: PredictionContract[],
  serverContracts: PredictionContract[]
): LedgerMergeResult {
  const serverById = new Map<string, PredictionContract>();
  for (const contract of serverContracts) {
    if (contract?.id) serverById.set(contract.id, contract);
  }

  const issues: LedgerIssue[] = [];
  const pendingSyncIds: string[] = [];
  const driftedIds: string[] = [];

  const merged: PredictionContract[] = serverContracts.map((contract) => {
    if (contract?.integrityValid === false) {
      issues.push({
        id: contract.id,
        kind: 'broken_integrity',
        question: contract.question || '',
        detail: issueText('broken_integrity'),
        retryable: false,
      });
    }
    return { ...contract, ledger: 'server' as const };
  });

  for (const local of localContracts || []) {
    if (!local?.id) continue;
    const server = serverById.get(local.id);
    const question = String(local.question || server?.question || '');

    if (server) {
      // 账本已有此条：以账本为准，只在稳定字段真的不同时报 drift。
      if (stableSignature(local) !== stableSignature(server)) {
        driftedIds.push(local.id);
        issues.push({
          id: local.id,
          kind: 'drift',
          question,
          detail: issueText('drift'),
          retryable: false,
        });
      }
      continue;
    }

    const unresolved = local.status === 'pending';
    merged.push({ ...local, ledger: 'local', integrityValid: false });
    if (unresolved) pendingSyncIds.push(local.id);
    issues.push({
      id: local.id,
      kind: unresolved ? 'pending_sync' : 'resolved_offledger',
      question,
      detail: issueText(unresolved ? 'pending_sync' : 'resolved_offledger'),
      retryable: unresolved,
    });
  }

  return { contracts: merged, issues: sortIssues(issues), pendingSyncIds, driftedIds };
}

export function ledgerIssueSummary(issues: LedgerIssue[]): string {
  const retryable = issues.filter((issue) => issue.retryable).length;
  const stuck = issues.length - retryable;
  if (!issues.length) return '全部判断均已写入服务端账本';
  return [
    retryable ? `${retryable} 条待补录` : '',
    stuck ? `${stuck} 条需人工处理` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
