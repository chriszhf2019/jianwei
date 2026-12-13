import React from 'react';
import type { EvidenceAssessment, GradeLetter } from '../../utils/evidenceGrade';
import { GRADE_META } from '../../utils/evidenceGrade';
import { tierCountSuffix } from '../../shared/judgmentVocabulary';
import { PROVENANCE_NOTE } from '../../shared/judgmentProvenance';

/**
 * 证据档位徽标：站内唯一的一处配色与文案。
 *
 * 之前每个面板各写一遍：首页全景写「证 D」、态势板写「D · 单源仅线索」、
 * 资讯流徽标写「单一信源」、方法页写「证据中」——同一件事四种外观，
 * 用户没法判断这是四个保证还是一个保证的四种说法。
 * 现在外观只在这里定义，文字一律来自共享词表（judgmentVocabulary / evidenceGrade）。
 *
 * 配色按**字母档**（A 绿 / B 蓝 / C 琥珀 / D 灰），与地图的「证据层级」图层、
 * 图例、平均证据分着色是同一套色；文字用档位词（已逐字核验 / 多源印证 / 单源）。
 * 于是同一件事在任何面板都是"同一个颜色 + 同一个词"，字母作为更细的读数可选显示：
 * A 与 C 同为「已逐字核验」，颜色差别只表示有没有第二家印证，不表示两种不同的保证。
 */
const LETTER_TONE: Record<GradeLetter, { light: string; dark: string }> = {
  A: {
    light: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dark: 'bg-emerald-400/15 text-emerald-200 border-emerald-400/40',
  },
  B: {
    light: 'bg-sky-50 text-sky-800 border-sky-300',
    dark: 'bg-sky-400/15 text-sky-200 border-sky-400/40',
  },
  C: {
    light: 'bg-amber-50 text-amber-900 border-amber-300',
    dark: 'bg-amber-400/15 text-amber-200 border-amber-400/40',
  },
  D: {
    light: 'bg-stone-100 text-stone-600 border-stone-300',
    dark: 'bg-stone-400/15 text-stone-300 border-stone-400/40',
  },
};

/** 句子结尾统一不加句号，由 join 补，避免出现「。。」 */
function stripPeriod(text: string): string {
  return text.replace(/[。.]\s*$/, '').trim();
}

export function evidenceChipColor(assessment: EvidenceAssessment): string {
  return GRADE_META[assessment.grade].color;
}

/** 悬浮句：档位 → 依据 → 生成方式 → 还差什么。首页、态势板、徽标共用这一句，不得各自拼写。 */
export function evidenceTooltip(assessment: EvidenceAssessment): string {
  return [
    `证据档位：${assessment.tierLabel}${assessment.grade ? `（${assessment.grade} · ${assessment.label}）` : ''}`,
    `独立来源 ${assessment.independentSources} · 逐字命中 ${assessment.quoteVerified}`,
    PROVENANCE_NOTE[assessment.provenance],
    assessment.contested ? '有相反说法，未当作已证实' : '',
    // 证据轴与生成方式各说一次，不让第二轴顶掉第一轴：库里 549 条主张全是
    // deterministic，若只说主行动，「查来源 / 核对原文」在事件卡上一个都出不来。
    assessment.evidenceGap ? `下一步：${assessment.evidenceGap.action}——${stripPeriod(assessment.evidenceGap.missing)}` : '证据轴上已到顶。',
  ]
    .filter(Boolean)
    .map(stripPeriod)
    .join('。');
}

export function EvidenceChip({
  assessment,
  surface = 'light',
  showLetter = false,
  showCount = false,
  icon,
  prefix,
  extraTitle,
  className = '',
}: {
  assessment: EvidenceAssessment;
  /** 深色面板（态势板）与浅色卡片用同一族色的不同明度 */
  surface?: 'light' | 'dark';
  showLetter?: boolean;
  showCount?: boolean;
  icon?: React.ReactNode;
  /** 徽标前缀，例如文章级的「可追溯性 ·」 */
  prefix?: string;
  /** 追加到悬浮句后面的内容（文章级档案说明） */
  extraTitle?: string;
  className?: string;
}) {
  const tone = LETTER_TONE[assessment.grade];
  // 计数写法也走共享词表，避免徽标写「多源印证 3 源」、档案写「多源印证· 3 源」
  const suffix = showCount ? tierCountSuffix(assessment.tier, assessment.independentSources) : '';
  const title = extraTitle ? `${evidenceTooltip(assessment)}。${extraTitle}` : evidenceTooltip(assessment);
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[12px] font-bold ${
        surface === 'dark' ? tone.dark : tone.light
      } ${className}`}
    >
      {icon}
      {prefix && <span className="font-normal opacity-70">{prefix}</span>}
      {assessment.tierLabel}
      {suffix}
      {showLetter && <span className="opacity-70">{assessment.grade}</span>}
      {assessment.contested && (
        // 相反说法只点一个标：它是"有争议"，不是"证据更少"，不能混进档位配色
        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" title="有相反说法" />
      )}
    </span>
  );
}

/**
 * 缺口提示语。列表行本身已是按钮时不能再嵌按钮，就用这句作为行内文案，
 * 点击行为与打开事件档案一致（证据画布里有逐条「核验」按钮）。
 *
 * 用证据轴缺口而不是主行动：主行动在库里几乎总是"看生成依据"（549 条主张全是
 * deterministic），那一句没有落点可跳，而 查来源 / 核对原文 正是打开档案能做的事。
 */
export function evidenceGapHint(assessment: EvidenceAssessment): string {
  return assessment.evidenceGap ? `${assessment.evidenceGap.action} →` : '';
}
