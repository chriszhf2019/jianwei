import React, { useState } from 'react';
import {
  PrimaryNavTab,
  UserPersona,
  UserPersonaId,
} from '../types';
import {
  Sparkles,
  Search,
  Radio,
  Layers,
  Compass,
  UserCheck,
  Flame,
  ChevronDown,
  Settings as SettingsIcon,
  ShieldCheck,
  MoreHorizontal,
  BookOpen,
  FlaskConical,
  Newspaper,
  Network,
  LogOut,
  LogIn,
} from 'lucide-react';
import { useAuth } from '../state/AuthContext';
import { USER_PERSONAS } from '../data/intelligenceData';
import { FEATURE_SUMMARIES } from '../utils/featureSummaries';
import { CORE_WORKFLOW } from '../config/workflowNavigation';
import type { NavigationBadges } from '../hooks/useNavigationBadges';

interface HeaderProps {
  activeTab: PrimaryNavTab;
  onSelectTab: (tab: PrimaryNavTab) => void;
  selectedPersona: UserPersona;
  onSelectPersona: (personaId: UserPersonaId) => void;
  onOpenSearch: () => void;
  onOpenNewsRequest: () => void;
  onOpenAnalyzeModal: () => void;
  onOpenNameModal?: () => void;
  onOpenCognitiveModel?: () => void;
  onOpenSettings: () => void;
  nickname?: string;
  optimistic?: number | null;
  negative?: number | null;
  sentimentScope?: 'today' | '30d';
  /** 仅管理员可见「管理端」入口 */
  isAdmin?: boolean;
  /** 导航角标：变化 = 关注事件新进展；判断 = 近期到期 */
  badges?: NavigationBadges;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  selectedPersona,
  onSelectPersona,
  onOpenSearch,
  onOpenNewsRequest,
  onOpenAnalyzeModal,
  onOpenSettings,
  isAdmin = false,
  badges,
}) => {
  const [showPersonaMenu, setShowPersonaMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const toolsMenuRef = React.useRef<HTMLDivElement>(null);
  const mobileAccountMenuRef = React.useRef<HTMLDivElement>(null);
  const desktopPersonaMenuRef = React.useRef<HTMLDivElement>(null);
  const mobilePersonaMenuRef = React.useRef<HTMLDivElement>(null);
  const auth = useAuth();
  const signedIn = Boolean(auth.authUser && !auth.authUser.isGuest);

  // All header menus share one dismissal contract so they cannot stack over each other.
  React.useEffect(() => {
    if (!showMoreMenu && !showPersonaMenu && !showToolsMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showMoreMenu && mobileAccountMenuRef.current && !mobileAccountMenuRef.current.contains(target)) {
        setShowMoreMenu(false);
      }
      if (
        showPersonaMenu
        && desktopPersonaMenuRef.current
        && !desktopPersonaMenuRef.current.contains(target)
        && mobilePersonaMenuRef.current
        && !mobilePersonaMenuRef.current.contains(target)
      ) {
        setShowPersonaMenu(false);
      }
      if (showToolsMenu && toolsMenuRef.current && !toolsMenuRef.current.contains(target)) {
        setShowToolsMenu(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShowMoreMenu(false);
      setShowPersonaMenu(false);
      setShowToolsMenu(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showMoreMenu, showPersonaMenu, showToolsMenu]);

  const navItems = [
    // 3.0.37：做判断恢复为一级入口（用户反馈找不到）；案卷里的「进入做判断」仍然保留
    ...CORE_WORKFLOW.map((stage) => ({
      ...stage,
      renderIcon: (isActive: boolean): React.ReactNode => {
        if (stage.id === 'home') return <Newspaper className="w-4 h-4 text-stone-700" />;
        if (stage.id === 'changes') return <Compass className="w-4 h-4 text-[#E3120B]" />;
        return (
          <ShieldCheck className={`w-4 h-4 ${isActive ? 'text-[#E3120B]' : 'text-emerald-600'}`} />
        );
      },
    })),
    // 情报中心已并入首页（首页就是情报中心）；信号 / 来源 / 地区 / 推演 作为深入工具放进「更多」
  ];

  const moreNavActive = ['events', 'topics', 'admin', 'method', 'intelligence', 'region'].includes(activeTab);
  // 导航锚点保持稳定；具体进入哪个延伸页面由菜单内容表达。
  const moreNavLabel = '更多';

  return (
    <header className="sticky top-0 z-40 bg-[#FAF8F5]/98 backdrop-blur-md transition-all font-sans">
      <div className="max-w-7xl mx-auto px-3 sm:px-6">
        <div className="relative flex items-center justify-between h-14 sm:h-16 gap-2 sm:gap-3">
          <button
            onClick={() => onSelectTab('home')}
            className="flex items-center space-x-2 group text-left shrink-0 cursor-pointer min-w-0"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 bg-stone-950 rounded-xl flex items-center justify-center text-white border-2 border-stone-800 shadow-xs group-hover:bg-[#E3120B] transition-colors shrink-0">
              <span className="font-serif font-black text-lg tracking-tight">微</span>
            </div>
            <div className="flex items-baseline space-x-1.5 whitespace-nowrap">
              <span className="text-xl sm:text-2xl font-serif font-black tracking-tight text-stone-950">
                见微
              </span>
              <span className="hidden sm:inline text-sm font-serif font-bold text-[#E3120B] tracking-wider">
                Genway
              </span>
            </div>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div ref={mobileAccountMenuRef} className="relative sm:hidden">
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu((v) => !v);
                  setShowPersonaMenu(false);
                }}
                className="flex h-10 w-10 items-center justify-center text-stone-700 hover:bg-stone-100 rounded-xl border border-stone-300 bg-white/80"
                title="账户与认知透镜"
                aria-label="打开账户与认知透镜"
                aria-expanded={showMoreMenu}
                aria-haspopup="menu"
              >
                <UserCheck className="w-4 h-4" />
              </button>
              {/*
                手机端只留「账户」相关内容：检索、按需新闻、结构分析、设置、管理端
                都已经在底部「更多」里，这里再放一遍会让人不知道点哪个。
              */}
              {showMoreMenu && (
                <div className="absolute right-0 mt-2 max-h-[calc(100vh-5rem)] w-64 overflow-y-auto bg-[#FAF8F5] border-2 border-stone-900 rounded-xl shadow-xl p-1.5 z-50">
                  <div className="border-b border-stone-200 px-3 py-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400">
                    账户
                  </div>
                  <div className="px-3 py-2 text-xs text-stone-600">
                    {signedIn ? (
                      <span className="block truncate" title={auth.authUser?.username}>
                        已登录 · <span className="font-bold text-stone-900">{auth.authUser?.username}</span>
                        {auth.authUser?.role === 'admin' ? ' · 管理员' : ''}
                      </span>
                    ) : (
                      <span>当前为访客，研究案与判断只存在本机浏览器。</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      setShowPersonaMenu(true);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-sm font-serif font-bold hover:bg-stone-100"
                  >
                    认知透镜 · {selectedPersona.name}
                  </button>
                  {signedIn ? (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void auth.logout();
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-sm font-serif font-bold hover:bg-rose-50 text-rose-800"
                    >
                      退出登录
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        auth.openLogin();
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-sm font-serif font-bold hover:bg-stone-100"
                    >
                      登录 / 注册
                    </button>
                  )}
                  <div className="mt-1 border-t border-stone-200 px-3 pt-2 text-[11px] leading-snug text-stone-500">
                    搜索、按需新闻、设置等入口在底部「更多」里。
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={onOpenSettings}
              className="hidden sm:inline-flex p-2 text-stone-700 hover:text-stone-950 hover:bg-stone-100 rounded-xl border border-stone-300 bg-white/80 transition-colors shrink-0 cursor-pointer shadow-2xs"
              title="系统设置"
            >
              <SettingsIcon className="w-4 h-4 text-stone-700" />
            </button>

            <button
              onClick={onOpenSearch}
              className="hidden sm:inline-flex p-2 text-stone-700 hover:text-stone-950 hover:bg-stone-100 rounded-xl border border-stone-300 bg-white/80 transition-colors shrink-0 cursor-pointer shadow-2xs"
              title="全局搜索 (⌘K)"
            >
              <Search className="w-4 h-4 text-stone-700" />
            </button>
            <button
              onClick={onOpenNewsRequest}
              className="hidden sm:inline-flex p-2 text-stone-700 hover:text-[#E3120B] hover:bg-red-50 rounded-xl border border-stone-300 bg-white/80 transition-colors shrink-0 cursor-pointer shadow-2xs"
              title="按需新闻：按主题、时间和数量整理真实新闻"
              aria-label="打开按需新闻"
            >
              <Sparkles className="w-4 h-4 text-[#E3120B]" />
            </button>

            <div ref={desktopPersonaMenuRef} className="relative shrink-0 hidden sm:block">
              <button
                onClick={() => setShowPersonaMenu(!showPersonaMenu)}
                className="px-3 py-1.5 bg-stone-50 hover:bg-stone-100 border border-stone-300 rounded-xl text-sm font-serif font-medium text-stone-900 flex items-center space-x-1.5 transition-colors cursor-pointer shadow-2xs"
                title={FEATURE_SUMMARIES.persona.purpose}
                aria-expanded={showPersonaMenu}
                aria-haspopup="menu"
              >
                <UserCheck className="w-4 h-4 text-stone-700 shrink-0" />
                <span className="font-bold whitespace-nowrap max-w-[9rem] truncate">
                  {selectedPersona.name}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-stone-500 shrink-0" />
              </button>

              {showPersonaMenu && (
                <div className="absolute right-0 mt-2 w-64 bg-[#FAF8F5] border-2 border-stone-900 rounded-xl shadow-xl p-2 z-50 font-sans">
                  <div className="text-xs font-serif font-bold text-stone-500 px-3 py-1.5 uppercase border-b border-stone-200 mb-1">
                    选择您的认知透镜
                  </div>
                  {USER_PERSONAS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        onSelectPersona(p.id);
                        setShowPersonaMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        selectedPersona.id === p.id
                          ? 'bg-stone-900 text-white font-bold'
                          : 'hover:bg-stone-200/80 text-stone-800'
                      }`}
                    >
                      <div>
                        <div className="font-bold">{p.name}</div>
                        <div
                          className={`text-xs line-clamp-1 ${
                            selectedPersona.id === p.id ? 'text-stone-300' : 'text-stone-500'
                          }`}
                        >
                          {p.tagline}
                        </div>
                      </div>
                      {selectedPersona.id === p.id && (
                        <span className="text-[10px] bg-[#E3120B] text-white px-1.5 py-0.5 rounded font-mono">
                          当前
                        </span>
                      )}
                    </button>
                  ))}
                  <div className="border-t border-stone-200 mt-1 pt-1">
                    {signedIn ? (
                      <>
                        <div className="px-3 py-1.5 text-[10px] font-mono text-stone-400 truncate" title={auth.authUser?.username}>
                          已登录 · {auth.authUser?.username}
                          {auth.authUser?.role === 'admin' ? ' · 管理员' : ''}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPersonaMenu(false);
                            void auth.logout();
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg text-xs font-serif font-bold hover:bg-rose-50 text-rose-800 flex items-center gap-2"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          退出登录
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPersonaMenu(false);
                          auth.openLogin();
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg text-xs font-serif font-bold hover:bg-stone-100 text-stone-800 flex items-center gap-2"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        登录 / 注册
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {showPersonaMenu && (
              <div ref={mobilePersonaMenuRef} className="sm:hidden absolute right-0 top-full mt-1 w-[min(18rem,calc(100vw-1.5rem))] bg-[#FAF8F5] border-2 border-stone-900 rounded-xl shadow-xl p-2 z-50 font-sans">
                <div className="text-xs font-serif font-bold text-stone-500 px-3 py-1.5 border-b border-stone-200 mb-1">
                  选择认知透镜
                </div>
                {USER_PERSONAS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      onSelectPersona(p.id);
                      setShowPersonaMenu(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                      selectedPersona.id === p.id
                        ? 'bg-stone-900 text-white font-bold'
                        : 'hover:bg-stone-200/80 text-stone-800'
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
                <div className="border-t border-stone-200 mt-1 pt-1">
                  {signedIn ? (
                    <button
                      type="button"
                      onClick={() => {
                        setShowPersonaMenu(false);
                        void auth.logout();
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-sm font-serif font-bold text-rose-800"
                    >
                      退出登录
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowPersonaMenu(false);
                        auth.openLogin();
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-sm font-serif font-bold"
                    >
                      登录 / 注册
                    </button>
                  )}
                </div>
              </div>
            )}

            <button
              onClick={onOpenAnalyzeModal}
              title={FEATURE_SUMMARIES['ai-submit'].purpose}
              aria-label="分析文章"
              className="flex h-10 items-center space-x-1.5 rounded-xl bg-[#E3120B] px-2.5 text-[13px] font-serif font-bold text-white shadow-2xs transition-all hover:bg-red-700 hover:shadow-xs active:scale-95 shrink-0 whitespace-nowrap cursor-pointer sm:px-3.5 sm:text-sm"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap sm:hidden">分析</span>
              <span className="hidden whitespace-nowrap sm:inline">分析文章</span>
            </button>
          </div>
        </div>
      </div>

      {/* 手机端主导航固定在底部（MobileTabBar），这里只在桌面显示，避免同一组入口出现两次 */}
      <div className="hidden border-t border-stone-200 border-b-2 border-stone-900 bg-[#FAF8F5] sm:block">
        <div className="max-w-7xl mx-auto px-1 sm:px-6">
          <nav className="flex items-center justify-between gap-1 py-1 sm:justify-around sm:py-1.5">
            {navItems.map((item) => {
              const isActive =
                activeTab === item.id ||
                (item.id === 'home' && (activeTab === 'intelligence' || activeTab === 'region'));
              const badgeCount =
                item.id === 'changes'
                  ? badges?.pendingChanges ?? 0
                  : item.id === 'my_focus'
                    ? badges?.dueJudgments ?? 0
                    : 0;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectTab(item.id)}
                  title={
                    badgeCount > 0
                      ? `${item.purpose} · ${item.id === 'changes' ? `${badgeCount} 条关注事件有新进展` : `${badgeCount} 条判断临近或已到期`}`
                      : item.purpose
                  }
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center py-1 px-1.5 sm:px-6 rounded-lg transition-colors cursor-pointer group min-w-[48px] sm:min-w-[88px] ${
                    isActive ? 'text-[#E3120B]' : 'text-stone-700 hover:text-stone-950'
                  }`}
                >
                  <span
                    className={`relative transition-transform group-hover:scale-110 mb-0.5 ${
                      isActive ? 'text-[#E3120B]' : ''
                    }`}
                  >
                    {item.renderIcon(isActive)}
                    {badgeCount > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full border border-white bg-[#E3120B] px-0.5 font-mono text-[9px] font-bold leading-none text-white">
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-xs font-serif tracking-tight whitespace-nowrap ${
                      isActive
                        ? 'font-black text-[#E3120B]'
                        : 'font-medium text-stone-700 group-hover:text-stone-950'
                    }`}
                  >
                    <span className="sm:hidden">{item.shortLabel}</span>
                    <span className="hidden sm:inline">
                      {item.step && (
                        <span className="mr-1 text-[9px] font-mono text-stone-400">{item.step}</span>
                      )}
                      {item.label}
                    </span>
                  </span>
                </button>
              );
            })}

            {/* 低频入口统一收纳，保留原有页面路由 */}
            <div className="relative" ref={toolsMenuRef}>
              <button
                type="button"
                onClick={() => setShowToolsMenu((v) => !v)}
                aria-expanded={showToolsMenu}
                aria-haspopup="menu"
                aria-current={moreNavActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center py-1 px-1.5 sm:px-5 rounded-lg transition-colors cursor-pointer group min-w-[48px] sm:min-w-[88px] ${
                  showToolsMenu || moreNavActive
                    ? 'text-[#E3120B] bg-red-50/50'
                    : 'text-stone-700 hover:text-stone-950'
                }`}
                title="次级入口：按需新闻、事件库、结构分析等深度工具"
              >
                <span className="flex items-center space-x-0.5 mb-0.5 group-hover:scale-110 transition-transform">
                  <MoreHorizontal className={`w-4 h-4 ${showToolsMenu || moreNavActive ? 'text-[#E3120B]' : 'text-stone-700'}`} />
                  <ChevronDown className={`w-3 h-3 transition-transform ${showToolsMenu ? 'rotate-180 text-[#E3120B]' : 'text-stone-500'}`} />
                </span>
                <span className={`text-xs font-serif tracking-tight whitespace-nowrap ${
                  showToolsMenu || moreNavActive
                    ? 'font-black text-[#E3120B]'
                    : 'font-medium text-stone-700 group-hover:text-stone-950'
                }`}>
                  <span>{moreNavLabel}</span>
                </span>
              </button>

              {showToolsMenu && (
                <div className="absolute right-0 sm:left-1/2 sm:-translate-x-1/2 mt-1.5 max-h-[calc(100vh-7rem)] w-72 overflow-y-auto bg-[#FAF8F5] border-2 border-stone-900 rounded-xl shadow-xl p-2 z-50 font-sans animate-in fade-in zoom-in-95 duration-150">
                  <div className="text-[11px] font-serif font-bold text-stone-500 px-3 py-1.5 uppercase border-b border-stone-200 mb-1">
                    <span>更多工具（不在主路径里）</span>
                  </div>

                  <div className="px-3 py-1 text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400">按需进入</div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowToolsMenu(false);
                      onOpenNewsRequest();
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start gap-2.5 group cursor-pointer hover:bg-stone-200/80"
                  >
                    <div className="p-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                        按需新闻
                      </div>
                      <div className="text-[11px] text-stone-500 leading-tight">
                        按主题、时间、数量和关注角度整理真实新闻包
                      </div>
                    </div>
                  </button>


                  <button
                    type="button"
                    aria-current={activeTab === 'events' ? 'page' : undefined}
                    onClick={() => {
                      setShowToolsMenu(false);
                      onSelectTab('events');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start gap-2.5 group cursor-pointer ${
                      activeTab === 'events' ? 'bg-stone-200/80' : 'hover:bg-stone-200/80'
                    }`}
                  >
                    <div className="p-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                      <Network className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                        事件库
                      </div>
                      <div className="text-[11px] text-stone-500 leading-tight">
                        按事件看时间线、主张证据与来源独立性
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-current={activeTab === 'intelligence' ? 'page' : undefined}
                    onClick={() => {
                      setShowToolsMenu(false);
                      onSelectTab('intelligence');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start gap-2.5 group cursor-pointer ${
                      activeTab === 'intelligence' ? 'bg-stone-200/80' : 'hover:bg-stone-200/80'
                    }`}
                  >
                    <div className="p-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                      <Flame className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                        结构分析
                      </div>
                      <div className="text-[11px] text-stone-500 leading-tight">
                        信号共振、来源健康、地区深潜与推演（态势和图表在首页）
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-current={activeTab === 'topics' ? 'page' : undefined}
                    onClick={() => {
                      setShowToolsMenu(false);
                      onSelectTab('topics');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start gap-2.5 group cursor-pointer ${
                      activeTab === 'topics' ? 'bg-stone-200/80' : 'hover:bg-stone-200/80'
                    }`}
                  >
                    <div className="p-1.5 rounded-lg bg-stone-100 border border-stone-300 text-stone-800 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                        深度专题
                      </div>
                      <div className="text-[11px] text-stone-500 leading-tight">
                        按长期议题回顾演进脉络、阶段与时间线
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-current={activeTab === 'method' ? 'page' : undefined}
                    onClick={() => {
                      setShowToolsMenu(false);
                      onSelectTab('method');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start gap-2.5 group cursor-pointer ${
                      activeTab === 'method' ? 'bg-stone-200/80' : 'hover:bg-stone-200/80'
                    }`}
                  >
                    <div className="p-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                      <FlaskConical className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                        研究方法
                      </div>
                      <div className="text-[11px] text-stone-500 leading-tight">
                        口径、可检验假设、纳入漏斗与已知局限
                      </div>
                    </div>
                  </button>

                  {isAdmin && (
                    <>
                    <div className="mt-1 border-t border-stone-200 px-3 pb-1 pt-2 text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400">管理</div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowToolsMenu(false);
                        onSelectTab('admin');
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-stone-200/80 transition-colors flex items-start gap-2.5 group cursor-pointer"
                    >
                      <div className="p-1.5 rounded-lg bg-purple-100 border border-purple-300 text-purple-900 mt-0.5 shrink-0 group-hover:scale-110 transition-transform">
                        <ShieldCheck className="w-4 h-4 text-purple-700" />
                      </div>
                      <div>
                        <div className="font-serif font-bold text-xs text-stone-900 group-hover:text-[#E3120B] transition-colors">
                          管理端
                        </div>
                        <div className="text-[11px] text-stone-500 leading-tight">
                          信源、权限、模型密钥与运行状态维护
                        </div>
                      </div>
                    </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </nav>
        </div>
      </div>
    </header>
  );
};
