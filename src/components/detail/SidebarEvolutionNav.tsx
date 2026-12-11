import { groundedTimelineFallback } from '../../utils/articleGrounding';
import React, { useState, useEffect, useRef } from 'react';
import { NewsArticle, CognitiveDetailTab } from '../../types';
import { EditorialNotice } from '../common/EditorialNotice';
import { fetchArticleTimeline } from '../../utils/articleTimeline';
import {
  Clock,
  Sparkles,
  RefreshCw,
  GitBranch,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Layers,
  Crosshair,
  GitFork,
  GitMerge,
  UserCheck,
  Compass,
  ArrowDownRight,
  Zap,
  X,
} from 'lucide-react';


interface SidebarEvolutionNavProps {
  article: NewsArticle;
  activeTab: CognitiveDetailTab;
  onSelectTab: (tab: CognitiveDetailTab) => void;
}

export interface EvolutionMilestone {
  id: string;
  phase: 'antecedent' | 'current' | 'stakeholder' | 'future';
  phaseLabel: string;
  timeLabel: string;
  title: string;
  detail: string;
  impact: string;
  keySignals?: string[];
  targetTab: CognitiveDetailTab;
  sectionName: string;
}

const TAB_ICON_MAP: Record<CognitiveDetailTab, React.ReactNode> = {
  seven_elements: <Sparkles className="w-3.5 h-3.5 text-[#E3120B]" />,
  logic_tree: <GitFork className="w-3.5 h-3.5 text-purple-600" />,
  butterfly_effect: <GitMerge className="w-3.5 h-3.5 text-amber-500" />,
  architecture_diagram: <Layers className="w-3.5 h-3.5 text-blue-600" />,
  relevance_identity: <UserCheck className="w-3.5 h-3.5 text-emerald-600" />,
  forecast_arena: <Crosshair className="w-3.5 h-3.5 text-red-600" />,
  deep_spectrum: <Layers className="w-3.5 h-3.5 text-amber-600" />,
};

export const SidebarEvolutionNav: React.FC<SidebarEvolutionNavProps> = ({
  article,
  activeTab,
  onSelectTab,
}) => {
  const [loading, setLoading] = useState<boolean>(false);
  const [milestones, setMilestones] = useState<EvolutionMilestone[]>([]);
  const [summary, setSummary] = useState<string>('');
  const [timelineFallback, setTimelineFallback] = useState<string | null>(null);
  const [activeMilestoneId, setActiveMilestoneId] = useState<string>('node-1');
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);

  const fetchTimelineData = async (force = false) => {
    setLoading(true);
    try {
      const data = await fetchArticleTimeline({
        id: article.id,
        title: article.title,
        summary: article.summary,
        oneSentenceVerdict: article.oneSentenceVerdict,
        category: article.category,
        publishedAt: article.publishedAt,
      }, force);
      setSummary(data.summary || '事件全景演变脉络与深度研判导航');
      setTimelineFallback(data.fallback ? (data.fallbackNote || '本次为模板时间线，不是模型判断。') : null);

      const rawNodes = Array.isArray(data.timeline) ? data.timeline : [];
      const mapped: EvolutionMilestone[] = rawNodes.map((n, idx) => {
        let phase: 'antecedent' | 'current' | 'stakeholder' | 'future' = 'current';
        let targetTab: CognitiveDetailTab = 'logic_tree';
        let sectionName = '逻辑与影响';

        if (n.phase === 'antecedent' || idx === 0) {
          phase = 'antecedent';
          targetTab = 'seven_elements';
          sectionName = '事实与证据';
        } else if (n.phase === 'current' || idx === 1) {
          phase = 'current';
          targetTab = 'logic_tree';
          sectionName = '逻辑与影响';
        } else if (n.phase === 'stakeholder' || idx === 2) {
          phase = 'stakeholder';
          targetTab = 'relevance_identity';
          sectionName = '决策与行动';
        } else if (n.phase === 'future' || idx >= 3) {
          phase = 'future';
          targetTab = 'forecast_arena';
          sectionName = '推演与预测';
        }

        return {
          id: `node-${idx}`,
          phase,
          phaseLabel: n.phaseLabel || (phase === 'antecedent' ? '前因溯源' : phase === 'current' ? '实质爆发' : phase === 'stakeholder' ? '主体分化' : '未来外溢'),
          timeLabel: n.timeLabel || '',
          title: n.title || '关键演进节点',
          detail: n.detail || '',
          impact: n.impact || '',
          keySignals: n.keySignals || [],
          targetTab,
          sectionName,
        };
      });

      if (mapped.length < 3) {
        setTimelineFallback('返回节点不足，侧栏已用本文锚点补齐，不是模型判断。');
        setMilestones(
          groundedTimelineFallback(article).map((n, idx) => ({
            id: `node-${idx}`,
            phase: n.phase,
            phaseLabel: n.phaseLabel,
            timeLabel: n.timeLabel,
            title: n.title,
            detail: n.detail,
            impact: n.impact,
            targetTab: idx === 0 ? 'seven_elements' : idx === 1 ? 'logic_tree' : 'forecast_arena',
            sectionName: idx === 0 ? '事实与证据' : idx === 1 ? '逻辑与影响' : '推演与预测',
          }))
        );
      } else {
        setMilestones(mapped);
      }
    } catch (e) {
      console.warn('Fallback to local milestone timeline:', e);
      setTimelineFallback('时间线请求失败，侧栏使用本文锚点模板，不是模型判断。');
      setMilestones(
        groundedTimelineFallback(article).map((n, idx) => ({
          id: `node-${idx}`,
          phase: n.phase,
          phaseLabel: n.phaseLabel,
          timeLabel: n.timeLabel,
          title: n.title,
          detail: n.detail,
          impact: n.impact,
          targetTab: idx === 0 ? 'seven_elements' : idx === 1 ? 'logic_tree' : 'forecast_arena',
          sectionName: idx === 0 ? '事实与证据' : idx === 1 ? '逻辑与影响' : '推演与预测',
        }))
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTimelineData();
  }, [article.id]);

  // Sync active milestone when activeTab changes
  useEffect(() => {
    const matched = milestones.find((m) => m.targetTab === activeTab);
    if (matched) {
      setActiveMilestoneId(matched.id);
    }
  }, [activeTab, milestones]);

  // Handle jump to section
  const handleJumpToMilestone = (milestone: EvolutionMilestone) => {
    setActiveMilestoneId(milestone.id);
    onSelectTab(milestone.targetTab);
    setMobileDrawerOpen(false);

    // Smooth scroll to container
    setTimeout(() => {
      const container = document.getElementById('detail-tabs-container');
      if (container) {
        const topOffset = container.getBoundingClientRect().top + window.scrollY - 80;
        window.scrollTo({ top: topOffset, behavior: 'smooth' });
      }
    }, 50);
  };

  const nodeHeight = 84;
  const totalSvgHeight = Math.max(200, milestones.length * nodeHeight);

  return (
    <>
      {/* Desktop Sticky Sidebar Navigator (Visible on large screens) */}
      <aside className="hidden xl:block w-72 shrink-0">
        <div className="sticky top-20 bg-white/95 backdrop-blur-md border-2 border-stone-800 rounded-2xl p-4 shadow-md font-sans space-y-4">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
            <div className="flex items-center space-x-1.5">
              <Compass className="w-4 h-4 text-[#E3120B] animate-spin-slow" />
              <span className="font-serif font-black text-xs text-stone-900">
                事件演变脉络导航
              </span>
            </div>
            <button
              onClick={() => fetchTimelineData(true)}
              disabled={loading}
              title="重新生成/刷新演变脉络"
              className="p-1 rounded-md text-stone-400 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {timelineFallback && (
            <EditorialNotice title="模板时间线">{timelineFallback}</EditorialNotice>
          )}

          {/* SVG Linked Interactive Vertical Timeline */}
          <div className="relative pt-1 pb-1">
            {/* SVG Connecting Line */}
            <svg
              className="absolute left-[17px] top-4 w-4 pointer-events-none"
              style={{ height: `${totalSvgHeight - 40}px` }}
            >
              <defs>
                <linearGradient id="timeline-line-gradient" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#E3120B" stopOpacity="0.8" />
                  <stop offset="50%" stopColor="#9333ea" stopOpacity="0.7" />
                  <stop offset="100%" stopColor="#2563eb" stopOpacity="0.8" />
                </linearGradient>
              </defs>
              <line
                x1="8"
                y1="4"
                x2="8"
                y2={totalSvgHeight - 44}
                stroke="url(#timeline-line-gradient)"
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
            </svg>

            {/* Milestone Nodes List */}
            <div className="space-y-3 relative z-10">
              {milestones.map((m, idx) => {
                const isActive = activeMilestoneId === m.id || activeTab === m.targetTab;
                return (
                  <div
                    key={m.id}
                    onClick={() => handleJumpToMilestone(m)}
                    className={`group flex items-start space-x-2.5 p-2 rounded-xl transition-all cursor-pointer border ${
                      isActive
                        ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                        : 'bg-stone-50/70 hover:bg-stone-100 text-stone-700 border-transparent hover:border-stone-200'
                    }`}
                  >
                    {/* Node Dot / Circle Indicator */}
                    <div className="relative shrink-0 mt-0.5">
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center font-mono text-[10px] font-black transition-all ${
                          isActive
                            ? 'bg-[#E3120B] text-white ring-4 ring-red-500/20 shadow-xs'
                            : 'bg-stone-200 text-stone-700 group-hover:bg-stone-300'
                        }`}
                      >
                        {idx + 1}
                      </div>
                    </div>

                    {/* Milestone Information & Jump Target */}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-[10px] font-mono font-bold uppercase tracking-tight ${
                            isActive ? 'text-red-300' : 'text-stone-500'
                          }`}
                        >
                          {m.phaseLabel}
                        </span>
                        <span
                          className={`text-[9px] font-mono opacity-80 ${
                            isActive ? 'text-stone-300' : 'text-stone-400'
                          }`}
                        >
                          {m.timeLabel}
                        </span>
                      </div>

                      <div
                        className={`text-xs font-serif font-bold line-clamp-1 ${
                          isActive ? 'text-white' : 'text-stone-900 group-hover:text-stone-950'
                        }`}
                      >
                        {m.title}
                      </div>

                      <div
                        className={`text-[10px] font-serif flex items-center justify-between pt-0.5 ${
                          isActive ? 'text-stone-300' : 'text-stone-500'
                        }`}
                      >
                        <span className="flex items-center gap-1">
                          {TAB_ICON_MAP[m.targetTab]}
                          <span>跳转段落: {m.sectionName.split(' · ')[1]}</span>
                        </span>
                        <ChevronRight className="w-3 h-3 shrink-0 opacity-60 group-hover:translate-x-0.5 transition-transform" />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Quick Tip Footer */}
          <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-[10px] text-stone-400 font-serif">
            <span>💡 点击节点直达深度段落</span>
            <span className={`font-mono ${timelineFallback ? 'text-amber-800' : 'text-emerald-700'}`}>
              {timelineFallback ? '模板脉络' : '模型时间线'}
            </span>
          </div>
        </div>
      </aside>

      {/* Mobile Floating Pill & Drawer Button (Visible on screens < 1280px) */}
      <div className="xl:hidden fixed bottom-6 right-4 z-40">
        <button
          onClick={() => setMobileDrawerOpen(!mobileDrawerOpen)}
          className="px-3.5 py-2.5 bg-stone-900 hover:bg-[#E3120B] text-white rounded-full shadow-2xl border-2 border-stone-800 text-xs font-serif font-bold flex items-center space-x-1.5 transition-all cursor-pointer"
        >
          <Compass className="w-4 h-4 text-red-400 animate-spin-slow" />
          <span>事件脉络 ({milestones.length})</span>
          {mobileDrawerOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>

        {/* Mobile Expanded Drawer */}
        {mobileDrawerOpen && (
          <div className="absolute bottom-12 right-0 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-2xl border-2 border-stone-900 p-4 shadow-2xl space-y-3 animate-in fade-in slide-in-from-bottom-3 font-sans">
            <div className="flex items-center justify-between border-b border-stone-200 pb-2">
              <span className="font-serif font-bold text-xs text-stone-900 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-[#E3120B]" />
                <span>事件演化脉络 · 点击跳转</span>
              </span>
              <button
                onClick={() => setMobileDrawerOpen(false)}
                className="text-stone-400 hover:text-stone-800 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {milestones.map((m, idx) => {
                const isActive = activeTab === m.targetTab;
                return (
                  <div
                    key={m.id}
                    onClick={() => handleJumpToMilestone(m)}
                    className={`p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
                      isActive
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-stone-50 hover:bg-stone-100 text-stone-800 border-stone-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono">
                      <span className={isActive ? 'text-red-300 font-bold' : 'text-stone-500'}>
                        阶段 {idx + 1} · {m.phaseLabel}
                      </span>
                      <span className="opacity-70">{m.timeLabel}</span>
                    </div>
                    <div className="font-serif font-bold text-xs mt-0.5 line-clamp-1">{m.title}</div>
                    <div className="text-[10px] text-stone-400 mt-1 flex items-center justify-between">
                      <span>直达: {m.sectionName}</span>
                      <ChevronRight className="w-3 h-3" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
