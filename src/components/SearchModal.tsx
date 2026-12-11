import React, { useState, useMemo, useEffect, useRef } from 'react';
import localforage from 'localforage';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { motion, AnimatePresence } from 'motion/react';
import { Search, X, ArrowRight, Tag, Newspaper, Radio, Clock, Trash2, CornerDownLeft, Database, Sparkles, Cpu, FlaskConical } from 'lucide-react';
import { NewsArticle, RadarKeyword, TopicCluster, DecisionPacket, PredictionContract } from '../types';
import { formatArticleTime } from '../utils/articleTime';
import { keywordHits } from '../utils/corpusMetrics';
import { searchJudgments, JudgmentHit } from '../utils/judgmentSearch';
import { loadResearchCases, RESEARCH_CASES_CHANGED_EVENT, type ResearchCase } from '../utils/researchCase';
import { searchResearchCases, type ResearchCaseHit } from '../utils/researchSearch';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  articles: NewsArticle[];
  radarKeywords: RadarKeyword[];
  topics: TopicCluster[];
  onSelectArticle: (article: NewsArticle) => void;
  onSelectTopic: (topicId: string) => void;
  /** 我的判断档案：节点判断与预测契约，3.0.16 起可在此检索。 */
  decisionPackets?: DecisionPacket[];
  predictionContracts?: PredictionContract[];
  onOpenEvent?: (eventId: string) => void;
  /** 本机研究案：面板在「做判断」顶部，点中后回到那里继续研究 */
  onOpenResearchSpace?: (researchCaseId: string) => void;
}

type SearchTab = 'all' | 'articles' | 'topics' | 'radars' | 'judgments' | 'research';



const INDEXED_DB_CORPUS_KEY = 'jianwei:indexeddb-corpus-v2';

// 创建 IndexedDB 全量语料库读取实例
const corpusDB = localforage.createInstance({
  name: 'JianWeiIntelligenceDB',
  storeName: 'articles_corpus',
  description: '大规模新闻语料与 AI 认知拆解的 IndexedDB 持久化存储库',
});

/** 文本高亮组件：将匹配子串用醒目底色标出，保留周围文本 */
function HighlightMatch({ text, query }: { text: string; query: string }) {
  if (!query.trim() || !text) return <>{text}</>;
  const trimmed = query.trim();
  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx === -1) return <>{text}</>;

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + trimmed.length);
  const after = text.slice(idx + trimmed.length);

  return (
    <>
      {before}
      <mark className="bg-amber-200/90 text-stone-950 font-bold px-0.5 rounded text-inherit">
        {match}
      </mark>
      <HighlightMatch text={after} query={query} />
    </>
  );
}

/** 截取包含关键词的文本片段 */
function extractSnippet(text: string | undefined, query: string, maxLen = 100): string {
  if (!text) return '';
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return text.slice(0, maxLen);
  const lower = text.toLowerCase();
  const idx = lower.indexOf(trimmed);
  if (idx === -1) return text.slice(0, maxLen);

  const start = Math.max(0, idx - 25);
  const end = Math.min(text.length, idx + maxLen - 25);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return prefix + text.slice(start, end) + suffix;
}

/** 提取文章多层文本字段用于全文模糊检索 */
function extractArticleTexts(article: NewsArticle) {
  const title = article.title || '';
  const subtitle = article.subtitle || '';
  const summary = article.summary || '';
  const verdict = article.oneSentenceVerdict || '';

  // 通俗解读
  const tongsu = article.tongsuSummary
    ? `${article.tongsuSummary.simpleSay || ''} ${article.tongsuSummary.whyExplanation || ''} ${article.tongsuSummary.whatItMeans || ''}`
    : '';

  // AI 综合解读
  let aiInterp = '';
  if (article.aiInterpretation) {
    if (typeof article.aiInterpretation === 'string') {
      aiInterp = article.aiInterpretation;
    } else {
      aiInterp = `${article.aiInterpretation.core || ''} ${article.aiInterpretation.basis || ''} ${article.aiInterpretation.impact || ''} ${article.aiInterpretation.limits || ''}`;
    }
  }

  // 底层逻辑
  const coreLogic = article.coreLogic
    ? `${article.coreLogic.essence || ''} ${(article.coreLogic.points || []).join(' ')} ${article.coreLogic.counterIntuitive || ''}`
    : '';

  // 正反方博弈
  const bullBear = article.bullBearDebate
    ? `${article.bullBearDebate.coreDispute || ''} ${article.bullBearDebate.read || ''} ${(article.bullBearDebate.bull || []).map((b) => b.point).join(' ')} ${(article.bullBearDebate.bear || []).map((b) => b.point).join(' ')}`
    : '';

  // 标签与分类
  const tags = (article.tags || []).join(' ');

  return {
    title,
    subtitle,
    summary,
    verdict,
    tongsu,
    aiInterp,
    coreLogic,
    bullBear,
    tags,
  };
}

interface ArticleSearchResult {
  article: NewsArticle;
  score: number;
  hitReasons: string[];
  matchedSnippet: string;
}

const QUICK_TAGS = ['NVIDIA', '台积电', '降息', '关税', 'AI Agent', '出海', '半导体'];
const RECENT_KEY = 'jianwei:recent-searches';

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  articles,
  radarKeywords,
  topics,
  onSelectArticle,
  onSelectTopic,
  decisionPackets = [],
  predictionContracts = [],
  onOpenEvent,
  onOpenResearchSpace,
}) => {
  useEscapeClose(isOpen, onClose);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);

  // IndexedDB 异步语料库状态
  const [idbCorpus, setIdbCorpus] = useState<NewsArticle[]>([]);

  // 本机研究案：打开搜索时读一次，之后跟随保存动作刷新
  const [researchCases, setResearchCases] = useState<ResearchCase[]>([]);

  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const listRef = useRef<HTMLDivElement>(null);

  // 弹窗打开时加载 IndexedDB 中的全量缓存语料
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    corpusDB
      .getItem<NewsArticle[]>(INDEXED_DB_CORPUS_KEY)
      .then((cached) => {
        if (!alive) return;
        if (Array.isArray(cached) && cached.length > 0) {
          setIdbCorpus(cached);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const read = () => setResearchCases(loadResearchCases());
    read();
    window.addEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, [isOpen]);

  // 合并内存传入的 articles 与 IndexedDB 的全量语料，去重保留完整 AI 拆解字段
  const mergedCorpus = useMemo(() => {
    const map = new Map<string, NewsArticle>();
    for (const art of articles) {
      map.set(art.id, art);
    }
    for (const art of idbCorpus) {
      if (!map.has(art.id)) {
        map.set(art.id, art);
      } else {
        const existing = map.get(art.id)!;
        map.set(art.id, { ...existing, ...art });
      }
    }
    return Array.from(map.values());
  }, [articles, idbCorpus]);

  // 150ms 防抖：避免高频击键卡顿
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setSelectedIndex(0);
    }, 150);
    return () => clearTimeout(timer);
  }, [query]);

  // 记录搜索词历史
  const saveSearchTerm = (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecentSearches((prev) => {
      const next = [trimmed, ...prev.filter((t) => t.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const clearRecentSearches = () => {
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // ignore
    }
    setRecentSearches([]);
  };

  // 核心：基于 IndexedDB 全量语料库的全文与 AI 解读摘要模糊检索
  const filteredArticleResults = useMemo<ArticleSearchResult[]>(() => {
    if (!debouncedQuery.trim()) return [];
    const q = debouncedQuery.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);

    const results: ArticleSearchResult[] = [];

    for (const article of mergedCorpus) {
      const texts = extractArticleTexts(article);

      const titleLower = texts.title.toLowerCase();
      const subtitleLower = texts.subtitle.toLowerCase();
      const summaryLower = texts.summary.toLowerCase();
      const verdictLower = texts.verdict.toLowerCase();
      const tongsuLower = texts.tongsu.toLowerCase();
      const aiInterpLower = texts.aiInterp.toLowerCase();
      const coreLogicLower = texts.coreLogic.toLowerCase();
      const bullBearLower = texts.bullBear.toLowerCase();
      const tagsLower = texts.tags.toLowerCase();

      // 多词 AND 匹配判定
      const matchesAllTokens = tokens.every(
        (token) =>
          titleLower.includes(token) ||
          subtitleLower.includes(token) ||
          summaryLower.includes(token) ||
          verdictLower.includes(token) ||
          tongsuLower.includes(token) ||
          aiInterpLower.includes(token) ||
          coreLogicLower.includes(token) ||
          bullBearLower.includes(token) ||
          tagsLower.includes(token)
      );

      if (!matchesAllTokens) continue;

      let score = 0;
      const hitReasons = new Set<string>();
      let matchedSnippet = '';

      // 算分逻辑与命中域标记
      if (titleLower.includes(q)) {
        score += 100;
        hitReasons.add('标题');
        if (!matchedSnippet) matchedSnippet = article.title;
      }
      if (subtitleLower.includes(q)) {
        score += 50;
        hitReasons.add('副标题');
        if (!matchedSnippet) matchedSnippet = article.subtitle || '';
      }
      if (verdictLower.includes(q) || tongsuLower.includes(q) || aiInterpLower.includes(q)) {
        score += 80;
        hitReasons.add('AI解读摘要');
        if (!matchedSnippet) {
          const matchSource = article.oneSentenceVerdict || texts.tongsu || texts.aiInterp;
          matchedSnippet = extractSnippet(matchSource, q);
        }
      }
      if (coreLogicLower.includes(q) || bullBearLower.includes(q)) {
        score += 60;
        hitReasons.add('底层逻辑');
        if (!matchedSnippet) {
          const matchSource = texts.coreLogic || texts.bullBear;
          matchedSnippet = extractSnippet(matchSource, q);
        }
      }
      if (summaryLower.includes(q)) {
        score += 40;
        hitReasons.add('正文语料');
        if (!matchedSnippet) {
          matchedSnippet = extractSnippet(article.summary, q);
        }
      }
      if (tagsLower.includes(q)) {
        score += 30;
        hitReasons.add('标签');
      }

      if (hitReasons.size === 0) {
        hitReasons.add('模糊匹配');
      }

      if (!matchedSnippet) {
        matchedSnippet = article.oneSentenceVerdict || article.subtitle || article.summary || article.title;
      }

      results.push({
        article,
        score,
        hitReasons: Array.from(hitReasons),
        matchedSnippet,
      });
    }

    // 按得分由高到低排序
    return results.sort((a, b) => b.score - a.score);
  }, [debouncedQuery, mergedCorpus]);

  const filteredTopics = useMemo(() => {
    if (!debouncedQuery.trim()) return [];
    const q = debouncedQuery.toLowerCase();
    return topics.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.subtitle?.toLowerCase().includes(q) ||
        t.summary?.toLowerCase().includes(q) ||
        t.tags?.some((tag) => tag.toLowerCase().includes(q)) ||
        t.keywords?.some((keyword) => keyword.toLowerCase().includes(q))
    );
  }, [debouncedQuery, topics]);

  const filteredRadars = useMemo(() => {
    if (!debouncedQuery.trim()) return [];
    const q = debouncedQuery.toLowerCase();
    return radarKeywords.filter((r) => r.keyword.toLowerCase().includes(q));
  }, [debouncedQuery, radarKeywords]);

  // 我的判断档案：事件档案里写下的判断、预测契约，退出页面后仍能在这里检索。
  const filteredJudgments = useMemo<JudgmentHit[]>(
    () => searchJudgments(debouncedQuery, { decisionPackets, predictionContracts }),
    [debouncedQuery, decisionPackets, predictionContracts]
  );

  // 本机研究案：标题、问题、实体、证据、解释与笔记都能搜到
  const filteredResearch = useMemo<ResearchCaseHit[]>(
    () => searchResearchCases(debouncedQuery, researchCases),
    [debouncedQuery, researchCases]
  );

  const openResearch = (hit: ResearchCaseHit) => {
    saveSearchTerm(debouncedQuery);
    onOpenResearchSpace?.(hit.researchCase.id);
    onClose();
  };

  const openJudgment = (hit: JudgmentHit) => {
    if (hit.eventId && onOpenEvent) {
      onOpenEvent(hit.eventId);
      onClose();
      return;
    }
    const article = hit.articleId ? articles.find((item) => item.id === hit.articleId) : undefined;
    if (article) {
      onSelectArticle(article);
      onClose();
    }
  };

  const radarCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of radarKeywords) {
      map.set(r.id, keywordHits(r.keyword, mergedCorpus).total);
    }
    return map;
  }, [radarKeywords, mergedCorpus]);

  // 合并可见条目供键盘导航
  const navigableItems = useMemo(() => {
    const items: Array<
      | { type: 'article'; data: ArticleSearchResult }
      | { type: 'topic'; data: TopicCluster }
      | { type: 'radar'; data: RadarKeyword }
      | { type: 'judgment'; data: JudgmentHit }
      | { type: 'research'; data: ResearchCaseHit }
    > = [];

    if (activeTab === 'all' || activeTab === 'articles') {
      for (const item of filteredArticleResults.slice(0, 30)) {
        items.push({ type: 'article', data: item });
      }
    }
    if (activeTab === 'all' || activeTab === 'topics') {
      for (const top of filteredTopics.slice(0, 10)) {
        items.push({ type: 'topic', data: top });
      }
    }
    if (activeTab === 'all' || activeTab === 'radars') {
      for (const r of filteredRadars.slice(0, 10)) {
        items.push({ type: 'radar', data: r });
      }
    }
    if (activeTab === 'all' || activeTab === 'judgments') {
      for (const hit of filteredJudgments.slice(0, 10)) {
        items.push({ type: 'judgment', data: hit });
      }
    }
    if (activeTab === 'all' || activeTab === 'research') {
      for (const hit of filteredResearch.slice(0, 10)) {
        items.push({ type: 'research', data: hit });
      }
    }
    return items;
  }, [activeTab, filteredArticleResults, filteredTopics, filteredRadars, filteredJudgments, filteredResearch]);

  // 键盘导航 (上下箭头、回车打开)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (navigableItems.length > 0 ? (prev + 1) % navigableItems.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          navigableItems.length > 0 ? (prev - 1 + navigableItems.length) % navigableItems.length : 0
        );
      } else if (e.key === 'Enter') {
        if (navigableItems.length > 0 && navigableItems[selectedIndex]) {
          e.preventDefault();
          const target = navigableItems[selectedIndex];
          saveSearchTerm(debouncedQuery);
          if (target.type === 'article') {
            onSelectArticle(target.data.article);
            onClose();
          } else if (target.type === 'topic') {
            onSelectTopic(target.data.id);
            onClose();
          } else if (target.type === 'radar') {
            setQuery(target.data.keyword);
          } else if (target.type === 'judgment') {
            openJudgment(target.data);
          } else if (target.type === 'research') {
            openResearch(target.data);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, navigableItems, selectedIndex, debouncedQuery, onSelectArticle, onSelectTopic, onClose]);

  const totalMatches =
    filteredArticleResults.length +
    filteredTopics.length +
    filteredRadars.length +
    filteredJudgments.length +
    filteredResearch.length;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-12 sm:pt-16 p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            className="w-full max-w-2xl bg-[#FAF8F5] border-2 border-stone-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            {/* 搜索输入框 */}
            <div className="p-4 border-b border-stone-300 flex items-center space-x-3 bg-white">
              <Search className="w-5 h-5 text-stone-400 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="全文检索新闻内容、AI解读摘要、底层逻辑（例：NVIDIA / 降息 / 关税）..."
                autoFocus
                className="flex-1 text-base bg-transparent border-none outline-hidden text-stone-900 placeholder:text-stone-400 font-sans"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  className="p-1 rounded-md text-stone-400 hover:text-stone-700 transition-colors"
                  title="清除输入"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={onClose}
                className="px-2.5 py-1 text-xs text-stone-500 hover:text-stone-900 border border-stone-300 rounded font-mono hover:bg-stone-100 transition-colors"
              >
                ESC
              </button>
            </div>

            {/* 分类过滤 Tab（有输入时展示） */}
            {query.trim() && (
              <div className="px-4 py-2 border-b border-stone-200 bg-stone-50 flex items-center gap-2 text-xs font-serif overflow-x-auto no-scrollbar">
                <button
                  onClick={() => setActiveTab('all')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'all'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  全部 ({totalMatches})
                </button>
                <button
                  onClick={() => setActiveTab('articles')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'articles'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  情报与AI解读 ({filteredArticleResults.length})
                </button>
                <button
                  onClick={() => setActiveTab('topics')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'topics'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  专题档案 ({filteredTopics.length})
                </button>
                <button
                  onClick={() => setActiveTab('radars')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'radars'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  关注雷达 ({filteredRadars.length})
                </button>
                <button
                  onClick={() => setActiveTab('judgments')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'judgments'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  我的判断 ({filteredJudgments.length})
                </button>
                <button
                  onClick={() => setActiveTab('research')}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 rounded-lg font-bold transition-all ${
                    activeTab === 'research'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  研究案 ({filteredResearch.length})
                </button>
              </div>
            )}

            {/* 结果主列表 */}
            <div ref={listRef} className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1 font-sans">
              {!query.trim() ? (
                <div className="space-y-6">
                  {/* 最近搜索历史 */}
                  {recentSearches.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-serif text-stone-500 uppercase tracking-wider">
                        <span className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-stone-400" />
                          最近搜索
                        </span>
                        <button
                          onClick={clearRecentSearches}
                          className="hover:text-red-600 inline-flex items-center gap-1 text-[11px] font-sans"
                        >
                          <Trash2 className="w-3 h-3" />
                          清除历史
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recentSearches.map((term) => (
                          <button
                            key={term}
                            onClick={() => setQuery(term)}
                            className="px-3 py-1.5 bg-white hover:bg-stone-100 border border-stone-200 hover:border-stone-400 rounded-lg text-xs text-stone-800 transition-all font-sans"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 快捷热门标签 */}
                  <div className="space-y-2">
                    <div className="text-xs font-serif text-stone-500 uppercase tracking-wider">
                      精选搜索热词
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {QUICK_TAGS.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => setQuery(tag)}
                          className="px-3 py-1.5 bg-white hover:bg-stone-100 border border-stone-200 hover:border-stone-400 rounded-lg text-xs font-medium text-stone-800 transition-all"
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 我的快捷关注词 */}
                  <div className="space-y-2 pt-2 border-t border-stone-200">
                    <div className="text-xs font-serif text-stone-500 uppercase tracking-wider">
                      我的快捷关注词
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {radarKeywords.length === 0 ? (
                        <span className="text-xs text-stone-400">暂未设置快捷关注词。</span>
                      ) : (
                        radarKeywords.map((rk) => (
                          <button
                            key={rk.id}
                            onClick={() => setQuery(rk.keyword)}
                            className="px-3 py-1.5 bg-white hover:bg-stone-100 border border-stone-300 rounded-lg text-xs font-medium text-stone-800 flex items-center space-x-1.5 transition-colors"
                          >
                            <Radio className="w-3 h-3 text-[#E3120B]" />
                            <span>{rk.keyword}</span>
                            <span className="text-[10px] text-stone-400 font-mono">
                              ({radarCounts.get(rk.id) ?? 0} 条)
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* 文章及 AI 解读全文匹配列表 */}
                  {(activeTab === 'all' || activeTab === 'articles') && filteredArticleResults.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                        <div className="flex items-center space-x-2 text-xs font-serif font-bold text-stone-700 uppercase tracking-wide">
                          <Newspaper className="w-4 h-4 text-[#E3120B]" />
                          <span>情报与 AI 解读全文匹配 ({filteredArticleResults.length})</span>
                        </div>
                        <span className="text-[10px] text-stone-400 font-mono flex items-center gap-1">
                          <Database className="w-3 h-3 text-emerald-600" />
                          已检索 IndexedDB 全量语料
                        </span>
                      </div>

                      <div className="space-y-2">
                        {filteredArticleResults.slice(0, 30).map((res) => {
                          const article = res.article;
                          const isHighlighted =
                            navigableItems[selectedIndex]?.type === 'article' &&
                            (navigableItems[selectedIndex]?.data as ArticleSearchResult).article.id === article.id;

                          return (
                            <div
                              key={article.id}
                              onClick={() => {
                                saveSearchTerm(debouncedQuery);
                                onSelectArticle(article);
                                onClose();
                              }}
                              className={`p-3.5 rounded-xl cursor-pointer transition-all border ${
                                isHighlighted
                                  ? 'bg-stone-100 border-stone-900 ring-1 ring-stone-900 shadow-xs'
                                  : 'bg-white border-stone-200 hover:border-stone-400 hover:shadow-xs'
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 bg-stone-100 text-stone-600 rounded">
                                    {article.category}
                                  </span>
                                  <span className="text-xs text-stone-400">{formatArticleTime(article)}</span>
                                  {article.sourceName && (
                                    <span className="text-xs text-stone-400">· {article.sourceName}</span>
                                  )}

                                  {/* 匹配命中理由标签 */}
                                  {res.hitReasons.map((reason) => (
                                    <span
                                      key={reason}
                                      className={`text-[9px] font-bold font-mono px-1.5 py-0.5 rounded border ${
                                        reason === 'AI解读摘要'
                                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                                          : reason === '底层逻辑'
                                          ? 'bg-blue-100 text-blue-900 border-blue-300'
                                          : reason === '标题'
                                          ? 'bg-red-100 text-red-900 border-red-300'
                                          : 'bg-stone-100 text-stone-600 border-stone-300'
                                      }`}
                                    >
                                      {reason === 'AI解读摘要' && <Sparkles className="w-2.5 h-2.5 inline mr-0.5 text-amber-600" />}
                                      {reason === '底层逻辑' && <Cpu className="w-2.5 h-2.5 inline mr-0.5 text-blue-600" />}
                                      {reason}匹配
                                    </span>
                                  ))}
                                </div>

                                {isHighlighted && (
                                  <span className="text-[10px] font-mono text-stone-400 flex items-center gap-0.5 shrink-0">
                                    <CornerDownLeft className="w-3 h-3" />
                                    回车打开
                                  </span>
                                )}
                              </div>

                              <h4 className="text-sm font-serif font-bold text-stone-950 mb-1 leading-snug">
                                <HighlightMatch text={article.title} query={debouncedQuery} />
                              </h4>

                              <p className="text-xs text-stone-600 line-clamp-2 leading-relaxed bg-stone-50/70 p-2 rounded-lg border border-stone-100 mt-1">
                                <HighlightMatch
                                  text={res.matchedSnippet}
                                  query={debouncedQuery}
                                />
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 专题列表 */}
                  {(activeTab === 'all' || activeTab === 'topics') && filteredTopics.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center space-x-2 text-xs font-serif font-bold text-stone-700 uppercase tracking-wide">
                        <Tag className="w-4 h-4 text-[#0284C7]" />
                        <span>深度专题档案 ({filteredTopics.length})</span>
                      </div>
                      <div className="space-y-2">
                        {filteredTopics.map((topic) => {
                          const isHighlighted =
                            navigableItems[selectedIndex]?.type === 'topic' &&
                            (navigableItems[selectedIndex]?.data as TopicCluster).id === topic.id;

                          return (
                            <div
                              key={topic.id}
                              onClick={() => {
                                saveSearchTerm(debouncedQuery);
                                onSelectTopic(topic.id);
                                onClose();
                              }}
                              className={`p-3.5 rounded-xl cursor-pointer transition-all flex items-center justify-between border ${
                                isHighlighted
                                  ? 'bg-stone-100 border-stone-900 ring-1 ring-stone-900 shadow-xs'
                                  : 'bg-white border-stone-200 hover:border-blue-300'
                              }`}
                            >
                              <div>
                                <h4 className="text-sm font-serif font-bold text-stone-950">
                                  <HighlightMatch text={topic.title} query={debouncedQuery} />
                                </h4>
                                <p className="text-xs text-stone-500 line-clamp-1">
                                  <HighlightMatch text={topic.subtitle || topic.summary || ''} query={debouncedQuery} />
                                </p>
                              </div>
                              <ArrowRight className="w-4 h-4 text-stone-400 shrink-0 ml-2" />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 快捷关注词列表 */}
                  {(activeTab === 'all' || activeTab === 'radars') && filteredRadars.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-serif text-stone-500 uppercase tracking-wider">
                        关联快捷关注词 ({filteredRadars.length})
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {filteredRadars.map((r) => (
                          <button
                            key={r.id}
                            onClick={() => {
                              saveSearchTerm(r.keyword);
                              setQuery(r.keyword);
                            }}
                            className="px-3 py-1 bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs rounded-full border border-stone-300 font-medium transition-colors"
                          >
                            <HighlightMatch text={r.keyword} query={debouncedQuery} />（{radarCounts.get(r.id) ?? 0} 条匹配）
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 我的判断档案（事件档案判断 + 预测契约） */}
                  {(activeTab === 'all' || activeTab === 'judgments') && filteredJudgments.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                        <div className="flex items-center space-x-2 text-xs font-serif font-bold text-stone-700 uppercase tracking-wide">
                          <Tag className="w-4 h-4 text-[#E3120B]" />
                          <span>我的判断档案 ({filteredJudgments.length})</span>
                        </div>
                        <span className="text-[10px] text-stone-400 font-mono">
                          节点判断与预测契约，点击回到事件档案
                        </span>
                      </div>

                      <div className="space-y-2">
                        {filteredJudgments.slice(0, 30).map((hit) => {
                          const isHighlighted =
                            navigableItems[selectedIndex]?.type === 'judgment' &&
                            (navigableItems[selectedIndex]?.data as JudgmentHit).id === hit.id;
                          return (
                            <div
                              key={`${hit.kind}-${hit.id}`}
                              onClick={() => {
                                saveSearchTerm(debouncedQuery);
                                openJudgment(hit);
                              }}
                              className={`p-3.5 rounded-xl cursor-pointer transition-all flex items-center justify-between border ${
                                isHighlighted
                                  ? 'bg-stone-100 border-stone-900 ring-1 ring-stone-900 shadow-xs'
                                  : 'bg-white border-stone-200 hover:border-amber-400 hover:shadow-xs'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border bg-amber-50 text-amber-900 border-amber-300">
                                    {hit.kind === 'packet' ? '节点判断' : '预测契约'}
                                  </span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 bg-stone-100 text-stone-600 rounded">
                                    {hit.statusLabel}
                                  </span>
                                  {hit.contractNumber && (
                                    <span className="text-[10px] font-mono text-stone-400">{hit.contractNumber}</span>
                                  )}
                                  {hit.dateLabel && <span className="text-xs text-stone-400">{hit.dateLabel}</span>}
                                </div>
                                <h4 className="text-sm font-serif font-bold text-stone-950 line-clamp-1">
                                  <HighlightMatch text={hit.title} query={debouncedQuery} />
                                </h4>
                                {hit.detail && (
                                  <p className="text-xs text-stone-500 line-clamp-1 mt-0.5">
                                    <HighlightMatch text={hit.detail} query={debouncedQuery} />
                                  </p>
                                )}
                              </div>
                              <ArrowRight className="w-4 h-4 text-stone-400 shrink-0 ml-2" />
                            </div>
                          );
                        })}
                      </div>
                      {!onOpenEvent && (
                        <p className="text-[10px] text-stone-400">未关联事件，只能定位到原文。</p>
                      )}
                    </div>
                  )}

                  {/* 本机研究案（研究空间） */}
                  {(activeTab === 'all' || activeTab === 'research') && filteredResearch.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                        <div className="flex items-center space-x-2 text-xs font-serif font-bold text-stone-700 uppercase tracking-wide">
                          <FlaskConical className="w-4 h-4 text-emerald-600" />
                          <span>本机研究案 ({filteredResearch.length})</span>
                        </div>
                        <span className="text-[10px] text-stone-400 font-mono">只保存在当前浏览器</span>
                      </div>

                      <div className="space-y-2">
                        {filteredResearch.slice(0, 30).map((hit) => {
                          const isHighlighted =
                            navigableItems[selectedIndex]?.type === 'research' &&
                            (navigableItems[selectedIndex]?.data as ResearchCaseHit).researchCase.id ===
                              hit.researchCase.id;
                          return (
                            <div
                              key={hit.researchCase.id}
                              onClick={() => openResearch(hit)}
                              className={`p-3.5 rounded-xl cursor-pointer transition-all border ${
                                isHighlighted
                                  ? 'bg-stone-100 border-stone-900 ring-1 ring-stone-900 shadow-xs'
                                  : 'bg-white border-stone-200 hover:border-emerald-400 hover:shadow-xs'
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-900 border-emerald-300">
                                    {hit.researchCase.status === 'archived' ? '已归档' : '进行中'}
                                  </span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 bg-stone-100 text-stone-600 rounded">
                                    {hit.researchCase.evidence.length} 条证据
                                  </span>
                                  {hit.hitReasons.map((reason) => (
                                    <span
                                      key={reason}
                                      className="text-[9px] font-bold font-mono px-1.5 py-0.5 rounded border bg-amber-50 text-amber-900 border-amber-300"
                                    >
                                      {reason}匹配
                                    </span>
                                  ))}
                                </div>
                                {isHighlighted && (
                                  <span className="text-[10px] font-mono text-stone-400 flex items-center gap-0.5 shrink-0">
                                    <CornerDownLeft className="w-3 h-3" />
                                    回车打开
                                  </span>
                                )}
                              </div>
                              <h4 className="text-sm font-serif font-bold text-stone-950 leading-snug line-clamp-2">
                                <HighlightMatch text={hit.researchCase.title} query={debouncedQuery} />
                              </h4>
                              <p className="text-xs text-stone-600 line-clamp-2 leading-relaxed bg-stone-50/70 p-2 rounded-lg border border-stone-100 mt-1">
                                <HighlightMatch text={hit.matchedSnippet} query={debouncedQuery} />
                              </p>
                            </div>
                          );
                        })}
                      </div>
                      {!onOpenResearchSpace && (
                        <p className="text-[10px] text-stone-400">研究案入口暂不可用，可在「做判断」顶部查看。</p>
                      )}
                    </div>
                  )}

                  {/* 空态 */}
                  {totalMatches === 0 && (
                    <div className="text-center py-12 text-stone-400 font-sans space-y-2">
                      <p className="text-sm text-stone-600">
                        未检索到与「<strong>{query}</strong>」直接匹配的情报或 AI 解读
                      </p>
                      <p className="text-xs text-stone-400">
                        您可以尝试更宽泛的关键词、切换搜索标签，或在顶部点击「分析文章」提交站外链接 / 正文。
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 键盘操作提示底部栏 */}
            <div className="px-4 py-2 bg-stone-100 border-t border-stone-200 flex items-center justify-between text-[11px] text-stone-500 font-sans">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="px-1.5 py-0.5 bg-white border border-stone-300 rounded font-mono text-[10px]">↑</kbd>{' '}
                  <kbd className="px-1.5 py-0.5 bg-white border border-stone-300 rounded font-mono text-[10px]">↓</kbd>{' '}
                  导航
                </span>
                <span>
                  <kbd className="px-1.5 py-0.5 bg-white border border-stone-300 rounded font-mono text-[10px]">↵</kbd>{' '}
                  选择
                </span>
                <span>
                  <kbd className="px-1.5 py-0.5 bg-white border border-stone-300 rounded font-mono text-[10px]">ESC</kbd>{' '}
                  关闭
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-emerald-800 font-mono">
                <Database className="w-3.5 h-3.5 text-emerald-600" />
                <span>IndexedDB 语料库：共 {mergedCorpus.length} 篇新闻 & AI 拆解</span>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
