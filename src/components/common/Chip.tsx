import React from 'react';

/**
 * 统一的元信息徽章。
 *
 * 此前每张卡片都把徽章样式就地写死（text-[10px] + bg-stone-100 + border-stone-300 的组合
 * 在首页两种卡片里各写一遍，颜色还混用 #E3120B / #0284C7 字面量），导致同一层信息
 * 在不同卡片里字号、边框、语义色都不一致，改一处漏一处。
 *
 * 四种语气对应四类信息，界面上只允许「身份」层抢注意力：
 *   identity 这条新闻是什么（地区 / 赛道 / 媒体）
 *   relation 它牵动什么（政策、供应链等关联标签）
 *   state    系统处理到哪一步（仅摘要 / 已离线 / 通俗已生成）——刻意弱化成灰底无边框
 *   flag     需要用户注意的异常（冲突、待核验）
 */
export type ChipTone = 'identity' | 'relation' | 'state' | 'flag';

const TONE_CLASSES: Record<ChipTone, string> = {
  identity: 'bg-stone-100 text-stone-800 border-stone-300/80 font-semibold',
  relation: 'bg-amber-50 text-amber-900 border-amber-200 font-medium',
  state: 'bg-transparent text-stone-400 border-transparent font-normal',
  flag: 'bg-rose-50 text-rose-900 border-rose-200 font-semibold',
};

export function Chip({
  tone = 'identity',
  title,
  icon,
  className = '',
  children,
}: {
  tone?: ChipTone;
  title?: string;
  icon?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-micro leading-tight ${TONE_CLASSES[tone]} ${className}`}
    >
      {icon}
      {children}
    </span>
  );
}

/** 一排徽章：内容层在左，系统状态层靠右收成一条弱化的尾巴。 */
export function ChipRail({
  children,
  align = 'start',
  className = '',
}: {
  children: React.ReactNode;
  align?: 'start' | 'end';
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${
        align === 'end' ? 'justify-end text-stone-400' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}
