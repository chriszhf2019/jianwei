import React from 'react';
import { ArrowLeft, FileQuestion, Search, Waypoints } from 'lucide-react';

export type MissingTargetKind = 'article' | 'event' | 'decision';

const COPY: Record<MissingTargetKind, {
  title: string;
  description: string;
  primary: string;
  secondary?: string;
  icon: React.ReactNode;
}> = {
  article: {
    title: '这篇文章无法打开',
    description: '目标文章可能已下线、被新语料替换，或链接不完整。你仍可在当前语料中重新搜索。',
    primary: '返回今日新闻',
    secondary: '搜索当前语料',
    icon: <FileQuestion className="h-9 w-9" />,
  },
  event: {
    title: '这个事件暂时不可用',
    description: '事件聚类可能已随新文章更新。返回看变化可继续检查关注对象，或到做判断查看已有案件。',
    primary: '返回看变化',
    secondary: '去用做判断',
    icon: <Waypoints className="h-9 w-9" />,
  },
  decision: {
    title: '这份决策档案不存在',
    description: '决策包可能已被删除，或同步状态尚未恢复。返回做判断重新选择，不会丢失其他本地档案。',
    primary: '返回做判断',
    secondary: '去看变化',
    icon: <Search className="h-9 w-9" />,
  },
};

interface MissingTargetViewProps {
  kind: MissingTargetKind;
  targetId?: string | null;
  onPrimary: () => void;
  onSecondary?: () => void;
}

export const MissingTargetView: React.FC<MissingTargetViewProps> = ({
  kind,
  targetId,
  onPrimary,
  onSecondary,
}) => {
  const copy = COPY[kind];
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <section className="rounded-2xl border-2 border-stone-800 bg-white p-7 sm:p-10">
        <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
          {copy.icon}
        </div>
        <h1 className="mt-5 text-2xl font-serif font-black tracking-tight text-stone-950">
          {copy.title}
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-stone-600">
          {copy.description}
        </p>
        {targetId && (
          <p className="mt-3 break-all font-mono text-[10px] text-stone-400">
            目标标识：{targetId}
          </p>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onPrimary}
            className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-serif font-bold text-white hover:bg-stone-800"
          >
            <ArrowLeft className="h-4 w-4" />
            {copy.primary}
          </button>
          {copy.secondary && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-sm font-serif font-bold text-stone-800 hover:bg-stone-50"
            >
              <Search className="h-4 w-4" />
              {copy.secondary}
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
