import { useState, useEffect, useCallback, useRef, type MutableRefObject } from 'react';
import { PrimaryNavTab, NewsArticle, CognitiveDetailTab } from '../types';

export type AppViewTab = PrimaryNavTab | 'detail' | 'event' | 'decision';
export type EventReturnTab = Extract<PrimaryNavTab, 'changes' | 'my_focus' | 'home'>;

function headerTabForArticleSource(activeTab: AppViewTab, eventReturnTab: EventReturnTab): PrimaryNavTab {
  if (activeTab === 'event') return eventReturnTab;
  return headerTabForView(activeTab);
}

const VALID_VIEW_TABS: PrimaryNavTab[] = ['changes', 'home', 'intelligence', 'topics', 'region', 'my_focus', 'admin', 'method'];

function decodeRouteSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function headerTabForView(tab: AppViewTab): PrimaryNavTab {
  if (tab === 'event') return 'changes';
  if (tab === 'decision') return 'my_focus';
  if (tab === 'detail') return 'home';
  return tab;
}

/** 详情页返回按钮必须描述真实来源，避免所有来源都写成“情报列表”。 */
export function detailBackLabelForView(tab: AppViewTab): string {
  switch (tab) {
    case 'event':
      return '返回事件证据画布';
    case 'decision':
      return '返回决策档案';
    case 'changes':
      return '返回看变化';
    case 'intelligence':
      return '返回情报中心';
    case 'topics':
      return '返回深度专题';
    case 'region':
      return '返回地区深潜';
    case 'my_focus':
      return '返回做判断';
    case 'admin':
      return '返回管理端';
    case 'method':
      return '返回研究方法';
    case 'home':
    case 'detail':
    default:
      return '返回情报中心';
  }
}

export function parseLocationHash(): {
  tab: AppViewTab;
  articleId: string | null;
  eventId: string | null;
  decisionId: string | null;
  /** 一级页面里的子页，例如 #/my_focus/contracts、#/intelligence/sources */
  section: string | null;
} {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [first, second] = raw.split('/');
  if (first === 'article' && second) {
    return { tab: 'detail', articleId: decodeRouteSegment(second), eventId: null, decisionId: null, section: null };
  }
  if (first === 'event' && second) {
    return { tab: 'event', articleId: null, eventId: decodeRouteSegment(second), decisionId: null, section: null };
  }
  if (first === 'decision' && second) {
    return { tab: 'decision', articleId: null, eventId: null, decisionId: decodeRouteSegment(second), section: null };
  }
  if ((VALID_VIEW_TABS as string[]).includes(first)) {
    return {
      tab: first as PrimaryNavTab,
      articleId: null,
      eventId: null,
      decisionId: null,
      section: second ? decodeRouteSegment(second) : null,
    };
  }
  return { tab: 'home', articleId: null, eventId: null, decisionId: null, section: null };
}

export function hashForView(
  tab: AppViewTab,
  article?: NewsArticle | null,
  eventId?: string | null,
  decisionId?: string | null,
  section?: string | null
): string {
  if (tab === 'detail' && article) {
    return `#/article/${encodeURIComponent(article.id)}`;
  }
  if (tab === 'event' && eventId) {
    return `#/event/${encodeURIComponent(eventId)}`;
  }
  if (tab === 'decision' && decisionId) {
    return `#/decision/${encodeURIComponent(decisionId)}`;
  }
  if (tab === 'changes') return '#/changes';
  if (tab === 'detail') return '';
  if (tab === 'event') return '#/changes';
  if (tab === 'decision') return '#/my_focus';
  // 默认子页不写进网址，避免刚打开首页就多出一段；其余子页可刷新恢复。
  const defaultSection = tab === 'my_focus' ? 'overview' : tab === 'intelligence' ? 'signals' : null;
  if (section && section !== defaultSection) {
    return `#/${tab}/${encodeURIComponent(section)}`;
  }
  return `#/${tab}`;
}

function writeHash(hash: string): void {
  if (hash) {
    window.location.hash = hash;
  } else if (window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
}

/** Hash 路由：主导航与文章详情可刷新恢复。 */
export function useAppRouter(articles: NewsArticle[], articlesRef: MutableRefObject<NewsArticle[]>) {
  const [activeTab, setActiveTab] = useState<AppViewTab>(() => parseLocationHash().tab);
  const [headerTab, setHeaderTab] = useState<PrimaryNavTab>(() => headerTabForView(parseLocationHash().tab));
  const [tabSection, setTabSection] = useState<string | null>(() => parseLocationHash().section);
  const [pendingArticleId, setPendingArticleId] = useState<string | null>(() =>
    parseLocationHash().tab === 'detail' ? parseLocationHash().articleId : null
  );
  const [pendingEventId, setPendingEventId] = useState<string | null>(() =>
    parseLocationHash().tab === 'event' ? parseLocationHash().eventId : null
  );
  const [pendingDecisionPacketId, setPendingDecisionPacketId] = useState<string | null>(() =>
    parseLocationHash().tab === 'decision' ? parseLocationHash().decisionId : null
  );
  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(() =>
    parseLocationHash().tab === 'event' ? parseLocationHash().eventId : null
  );
  const [selectedDecisionPacketId, setSelectedDecisionPacketId] = useState<string | null>(() =>
    parseLocationHash().tab === 'decision' ? parseLocationHash().decisionId : null
  );
  const [detailBackLabel, setDetailBackLabel] = useState<string>('返回今日新闻');
  const [eventReturnTab, setEventReturnTab] = useState<EventReturnTab>('changes');
  const articleReturnViewRef = useRef<{
    tab: AppViewTab;
    eventId: string | null;
    decisionId: string | null;
  }>({
    tab: 'home',
    eventId: null,
    decisionId: null,
  });
  const ignoreNextInternalHashChangeRef = useRef(false);
  const [detailInitialTab, setDetailInitialTab] = useState<CognitiveDetailTab>('seven_elements');

  useEffect(() => {
    if (activeTab === 'detail' && !selectedArticle) return;
    if (activeTab === 'event' && !selectedEventId) return;
    if (activeTab === 'decision' && !selectedDecisionPacketId) return;
    const nextHash = hashForView(activeTab, selectedArticle, selectedEventId, selectedDecisionPacketId, tabSection);
    if (window.location.hash !== nextHash) {
      ignoreNextInternalHashChangeRef.current = true;
      writeHash(nextHash);
    }
  }, [activeTab, selectedArticle, selectedEventId, selectedDecisionPacketId, tabSection]);

  useEffect(() => {
    if (!pendingArticleId) return;
    const found = articles.find((a) => a.id === pendingArticleId);
    if (!found) return;
    setSelectedArticle(found);
    setHeaderTab('home');
    setActiveTab('detail');
    setPendingArticleId(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [articles, pendingArticleId]);

  useEffect(() => {
    if (!pendingEventId) return;
    setSelectedEventId(pendingEventId);
    setHeaderTab('changes');
    setActiveTab('event');
    setPendingEventId(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pendingEventId]);

  useEffect(() => {
    if (!pendingDecisionPacketId) return;
    setSelectedDecisionPacketId(pendingDecisionPacketId);
    setSelectedEventId(null);
    setHeaderTab('my_focus');
    setActiveTab('decision');
    setPendingDecisionPacketId(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pendingDecisionPacketId]);

  useEffect(() => {
    const onHashChange = () => {
      if (ignoreNextInternalHashChangeRef.current) {
        ignoreNextInternalHashChangeRef.current = false;
        return;
      }
      const view = parseLocationHash();
      if (view.tab === 'detail') {
        setDetailBackLabel('返回今日新闻');
        if (view.articleId) {
          const found = articlesRef.current.find((a) => a.id === view.articleId);
          if (found) {
            setSelectedArticle(found);
            setHeaderTab('home');
            setActiveTab('detail');
            setPendingArticleId(null);
          } else {
            setHeaderTab('home');
            setActiveTab('detail');
            setSelectedArticle(null);
            setPendingArticleId(view.articleId);
          }
        } else {
          setHeaderTab('changes');
          setActiveTab('changes');
          setSelectedArticle(null);
          setPendingArticleId(null);
        }
      } else if (view.tab === 'event') {
        setHeaderTab('changes');
        setEventReturnTab('changes');
        setSelectedEventId(view.eventId);
        setSelectedDecisionPacketId(null);
        setSelectedArticle(null);
        setPendingEventId(view.eventId);
        setActiveTab('event');
      } else if (view.tab === 'decision') {
        setHeaderTab('my_focus');
        setSelectedDecisionPacketId(view.decisionId);
        setSelectedEventId(null);
        setSelectedArticle(null);
        setPendingDecisionPacketId(view.decisionId);
        setActiveTab('decision');
      } else {
        setHeaderTab(view.tab);
        setActiveTab(view.tab);
        setTabSection(view.section);
        setSelectedArticle(null);
        setPendingArticleId(null);
        setSelectedEventId(null);
        setSelectedDecisionPacketId(null);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [articlesRef]);

  const handleSelectArticle = useCallback((art: NewsArticle) => {
    setHeaderTab(activeTab === 'detail' ? headerTab : headerTabForArticleSource(activeTab, eventReturnTab));
    if (activeTab !== 'detail') {
      setDetailBackLabel(detailBackLabelForView(activeTab));
    }
    articleReturnViewRef.current =
      activeTab === 'detail'
        ? articleReturnViewRef.current
        : activeTab === 'event'
        ? { tab: 'event', eventId: selectedEventId, decisionId: null }
        : activeTab === 'decision'
          ? { tab: 'decision', eventId: null, decisionId: selectedDecisionPacketId }
          : { tab: activeTab, eventId: null, decisionId: null };
    setSelectedArticle(art);
    setSelectedDecisionPacketId(null);
    setDetailInitialTab('seven_elements');
    setActiveTab('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeTab, eventReturnTab, headerTab, selectedEventId, selectedDecisionPacketId]);

  const handleSelectArticleWithTab = useCallback(
    (art: NewsArticle, tab: CognitiveDetailTab = 'seven_elements') => {
      setHeaderTab(activeTab === 'detail' ? headerTab : headerTabForArticleSource(activeTab, eventReturnTab));
      if (activeTab !== 'detail') {
        setDetailBackLabel(detailBackLabelForView(activeTab));
      }
      articleReturnViewRef.current =
        activeTab === 'detail'
          ? articleReturnViewRef.current
          : activeTab === 'event'
          ? { tab: 'event', eventId: selectedEventId, decisionId: null }
          : activeTab === 'decision'
            ? { tab: 'decision', eventId: null, decisionId: selectedDecisionPacketId }
            : { tab: activeTab, eventId: null, decisionId: null };
      setSelectedArticle(art);
      setSelectedDecisionPacketId(null);
      setDetailInitialTab(tab);
      setActiveTab('detail');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeTab, eventReturnTab, headerTab, selectedEventId, selectedDecisionPacketId]
  );

  const handleBackToList = useCallback(() => {
    const returnView = articleReturnViewRef.current;
    if (returnView.tab === 'event' && returnView.eventId) {
      setHeaderTab(eventReturnTab);
      setSelectedEventId(returnView.eventId);
      setSelectedDecisionPacketId(null);
      setActiveTab('event');
    } else if (returnView.tab === 'decision' && returnView.decisionId) {
      setHeaderTab('my_focus');
      setSelectedDecisionPacketId(returnView.decisionId);
      setSelectedEventId(null);
      setActiveTab('decision');
    } else {
      const returnTab = returnView.tab === 'event' || returnView.tab === 'detail' ? 'changes' : returnView.tab;
      setHeaderTab(headerTabForView(returnTab));
      setActiveTab(returnTab);
      setSelectedEventId(null);
      setSelectedDecisionPacketId(null);
    }
    setSelectedArticle(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [eventReturnTab]);

  const handleSelectEvent = useCallback((eventId: string, returnTab: EventReturnTab = 'changes') => {
    setEventReturnTab(returnTab);
    setHeaderTab(returnTab);
    setSelectedEventId(eventId);
    setSelectedDecisionPacketId(null);
    setSelectedArticle(null);
    setActiveTab('event');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSelectDecisionPacket = useCallback((packetId: string) => {
    setHeaderTab('my_focus');
    setSelectedDecisionPacketId(packetId);
    setSelectedEventId(null);
    setSelectedArticle(null);
    setActiveTab('decision');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleBackFromEvent = useCallback(() => {
    setHeaderTab(eventReturnTab);
    setActiveTab(eventReturnTab);
    setSelectedEventId(null);
    setSelectedDecisionPacketId(null);
    setSelectedArticle(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [eventReturnTab]);

  const goTab = useCallback((tab: PrimaryNavTab, section: string | null = null) => {
    setHeaderTab(tab);
    setActiveTab(tab);
    setTabSection(section);
    setSelectedArticle(null);
    setSelectedEventId(null);
    setSelectedDecisionPacketId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return {
    activeTab,
    headerTab,
    tabSection,
    setTabSection,
    setActiveTab,
    selectedArticle,
    detailBackLabel,
    eventBackLabel: eventReturnTab === 'my_focus' ? '返回做判断' : '返回看变化',
    setSelectedArticle,
    detailInitialTab,
    pendingArticleId,
    pendingEventId,
    pendingDecisionPacketId,
    selectedEventId,
    selectedDecisionPacketId,
    handleSelectArticle,
    handleSelectArticleWithTab,
    handleSelectEvent,
    handleSelectDecisionPacket,
    handleBackToList,
    handleBackFromEvent,
    goTab,
  };
}
