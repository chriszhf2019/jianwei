import React from 'react';
import { Link2, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { NewsArticle } from '../../types';
import { assessEvidence } from '../../utils/evidenceGrade';
import { buildEvidenceProfile } from '../../utils/evidenceProfile';
import { EvidenceChip } from './EvidenceChip';

interface EvidenceBadgeProps {
  article: NewsArticle;
  corpus?: readonly NewsArticle[];
  compact?: boolean;
}

/**
 * 文章级可追溯性徽标。
 *
 * 档位与配色不在这里定义：先由 `buildEvidenceProfile` 算出独立来源数与逐字命中数，
 * 再交给站内唯一引擎 `assessEvidence` 定档，外观复用 `EvidenceChip`。
 * 于是资讯流里的「单源」与首页事件卡的「单源」是同一个字、同一个色、同一句悬浮说明。
 */
export const EvidenceBadge: React.FC<EvidenceBadgeProps> = ({
  article,
  corpus = [],
  compact = false,
}) => {
  const evidence = buildEvidenceProfile(article, corpus);
  const assessment = assessEvidence({
    independentSources: evidence.independentSources,
    quoteVerified: evidence.quoteVerified,
    // 徽标讲的是"能不能追溯回去"，生成方式那一轴由字段自己的 PROVENANCE_NOTE 负责，
    // 这里不替文章断言责任主体，只让缺口句指向证据轴。
    provenance: 'model',
  });
  const Icon = !evidence.hasOriginalLink ? ShieldAlert : assessment.tier === 'single-source' ? Link2 : ShieldCheck;
  // 档案长句已经以缺口句开头，这里只补后面的方法说明，避免同一句出现两遍。
  const extra = evidence.note.replace(`${evidence.gap?.missing ?? ''}`, '').trim();

  return (
    <EvidenceChip
      assessment={assessment}
      icon={<Icon className="h-3 w-3" />}
      prefix={compact ? undefined : '可追溯性 ·'}
      extraTitle={extra}
    />
  );
};
