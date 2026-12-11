import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Compass,
  FlaskConical,
  Globe2,
  MoreHorizontal,
  Network,
  Newspaper,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { PrimaryNavTab } from '../../types';
import type { NavigationBadges } from '../../hooks/useNavigationBadges';

interface MobileTabBarProps {
  /** 当前一级页面（详情页也会归到来源页） */
  activeTab: PrimaryNavTab;
  onSelectTab: (tab: PrimaryNavTab) => void;
  onOpenSearch: () => void;
  onOpenNewsRequest: () => void;
  onOpenSettings: () => void;
  onOpenAudioBriefing?: () => void;
  isAdmin?: boolean;
  badges?: NavigationBadges;
}

const PRIMARY_ITEMS: Array<{
  id: PrimaryNavTab;
  label: string;
  icon: React.ReactNode;
  matches: PrimaryNavTab[];
}> = [
  { id: 'home', label: '今天', icon: <Newspaper className="h-5 w-5" />, matches: ['home', 'intelligence', 'region'] },
  { id: 'changes', label: '关系', icon: <Compass className="h-5 w-5" />, matches: ['changes'] },
  { id: 'my_focus', label: '盯住', icon: <ShieldCheck className="h-5 w-5" />, matches: ['my_focus'] },
];

/**
 * 手机端底部主导航：把「今天 → 关系 → 盯住」主线固定在大拇指能点到的地方。
 * 桌面端仍用顶部导航，这里只在小屏显示。
 */
export const MobileTabBar: React.FC<MobileTabBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenSearch,
  onOpenNewsRequest,
  onOpenSettings,
  onOpenAudioBriefing,
  isAdmin = false,
  badges,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const select = (tab: PrimaryNavTab) => {
    setMoreOpen(false);
    onSelectTab(tab);
  };

  const moreItems: Array<{
    label: string;
    hint: string;
    icon: React.ReactNode;
    run: () => void;
    active?: boolean;
  }> = [
    {
      label: '结构分析',
      hint: '信号共现、来源健康、地区与推演',
      icon: <Globe2 className="h-4 w-4" />,
      run: () => select('intelligence'),
      active: activeTab === 'intelligence',
    },
    {
      label: '事件库',
      hint: '按事件看时间线、证据与来源独立性',
      icon: <Network className="h-4 w-4" />,
      run: () => select('events'),
      active: activeTab === 'events',
    },
    {
      label: '深度专题',
      hint: '长期议题的演进脉络与阶段',
      icon: <BookOpen className="h-4 w-4" />,
      run: () => select('topics'),
      active: activeTab === 'topics',
    },
    {
      label: '地区情报',
      hint: '按地区看当日热点与结构',
      icon: <Globe2 className="h-4 w-4" />,
      run: () => select('region'),
      active: activeTab === 'region',
    },
    {
      label: '研究方法',
      hint: '口径、可检验假设与已知局限',
      icon: <FlaskConical className="h-4 w-4" />,
      run: () => select('method'),
      active: activeTab === 'method',
    },
    {
      label: '按需新闻',
      hint: '按主题、时间和数量整理真实新闻包',
      icon: <Sparkles className="h-4 w-4" />,
      run: () => {
        setMoreOpen(false);
        onOpenNewsRequest();
      },
    },
    {
      label: '搜索',
      hint: '文章、事件、判断与专题',
      icon: <Search className="h-4 w-4" />,
      run: () => {
        setMoreOpen(false);
        onOpenSearch();
      },
    },
    {
      label: '设置',
      hint: '认知透镜、关注词与阅读偏好',
      icon: <SettingsIcon className="h-4 w-4" />,
      run: () => {
        setMoreOpen(false);
        onOpenSettings();
      },
    },
  ];

  if (onOpenAudioBriefing) {
    moreItems.splice(6, 0, {
      label: '晨间简报',
      hint: '用浏览器朗读今天的重点',
      icon: <Newspaper className="h-4 w-4" />,
      run: () => {
        setMoreOpen(false);
        onOpenAudioBriefing();
      },
    });
  }

  if (isAdmin) {
    moreItems.push({
      label: '管理端',
      hint: '信源、权限、模型密钥与运行状态',
      icon: <ShieldCheck className="h-4 w-4" />,
      run: () => select('admin'),
      active: activeTab === 'admin',
    });
  }

  return (
    <div className="sm:hidden">
      {moreOpen && (
        <div className="fixed inset-0 z-[55]" role="dialog" aria-modal="true" aria-label="更多入口">
          <button
            type="button"
            aria-label="关闭更多入口"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-stone-950/40"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[78vh] overflow-y-auto rounded-t-2xl border-t-2 border-stone-900 bg-[#FAF8F5] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between border-b border-stone-200 bg-[#FAF8F5] px-4 py-3">
              <div>
                <p className="font-serif text-base font-black text-stone-950">更多入口</p>
                <p className="text-[11px] text-stone-500">工具与档案都在这里；主线仍是今天 → 关系 → 盯住</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-lg border border-stone-300 bg-white p-2 text-stone-600"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="divide-y divide-stone-200 px-2 py-1">
              {moreItems.map((item) => (
                <li key={item.label}>
                  <button
                    type="button"
                    onClick={item.run}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left ${
                      item.active ? 'bg-red-50/70' : 'hover:bg-stone-100'
                    }`}
                  >
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                      item.active
                        ? 'border-red-200 bg-white text-[#E3120B]'
                        : 'border-stone-300 bg-white text-stone-600'
                    }`}>
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-serif text-sm font-bold text-stone-900">{item.label}</span>
                      <span className="block text-[11px] leading-snug text-stone-500">{item.hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <nav
        aria-label="手机主导航"
        className="fixed inset-x-0 bottom-0 z-[45] border-t-2 border-stone-900 bg-[#FAF8F5]/98 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
      >
        <div className="grid grid-cols-4">
          {PRIMARY_ITEMS.map((item) => {
            const active = item.matches.includes(activeTab);
            const badgeCount =
              item.id === 'changes'
                ? badges?.pendingChanges ?? 0
                : item.id === 'my_focus'
                  ? badges?.dueJudgments ?? 0
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => select(item.id)}
                aria-current={active ? 'page' : undefined}
                title={badgeCount > 0 ? `${item.label} · ${badgeCount} 条待处理` : item.label}
                className={`flex flex-col items-center justify-center gap-0.5 py-2 ${
                  active ? 'text-[#E3120B]' : 'text-stone-600'
                }`}
              >
                <span className="relative">
                  {item.icon}
                  {badgeCount > 0 && (
                    <span className="absolute -right-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-[#FAF8F5] bg-[#E3120B] px-0.5 font-mono text-[9px] font-bold leading-none text-white">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className={`text-[11px] font-serif ${active ? 'font-black' : 'font-medium'}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 ${
              moreOpen ? 'text-[#E3120B]' : 'text-stone-600'
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span className="text-[11px] font-serif font-medium">更多</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
