import React, { lazy, Suspense, useEffect, useCallback, useRef } from 'react';
import { NewsArticle } from './types';

import { TOPIC_SEARCH_ENTRIES } from './data/topicDossiers';
import { Header } from './components/Header';
import { MobileTabBar } from './components/common/MobileTabBar';
import { HomeView } from './components/home/HomeView';
import { AuthGate } from './components/AuthGate';
import { MissingTargetView } from './components/common/MissingTargetView';
import { useAppStorage } from './hooks/useAppStorage';
import { useAppRouter } from './hooks/useAppRouter';
import { useNavigationBadges } from './hooks/useNavigationBadges';
import { useModalStack } from './hooks/useModalStack';
import { useSnapshot } from './hooks/useSnapshot';
import { useAuth } from './state/AuthContext';
import { Sparkles } from 'lucide-react';
import { findEventBundleById, findEventBundleForArticle } from './utils/decisionWorkflow';
import { createFollowedEvent, createHistoricalBundle } from './utils/eventFollow';
import { resolveArticleReference, type ArticleReference } from './utils/navigationTargets';
import { logUserActivity } from './utils/activityTracker';
import type { FocusSection, WatchlistPanel } from './components/focus/MyFocusView';
import type { HubSection } from './components/intelligence/IntelligenceHubView';
import {
  DEFAULT_REGION_VIEW_CONTEXT,
  type RegionViewContext,
} from './config/regionViewContext';

const IntelligenceHubView = lazy(() =>
  import('./components/intelligence/IntelligenceHubView').then((module) => ({ default: module.IntelligenceHubView }))
);
const ChangeBriefView = lazy(() =>
  import('./components/workflow/ChangeBriefView').then((module) => ({ default: module.ChangeBriefView }))
);
const EventCanvasView = lazy(() =>
  import('./components/workflow/EventCanvasView').then((module) => ({ default: module.EventCanvasView }))
);
const EventLibraryView = lazy(() =>
  import('./components/events/EventLibraryView').then((module) => ({ default: module.EventLibraryView }))
);

const TopicsView = lazy(() =>
  import('./components/topics/TopicsView').then((module) => ({ default: module.TopicsView }))
);
const MyFocusView = lazy(() =>
  import('./components/focus/MyFocusView').then((module) => ({ default: module.MyFocusView }))
);
const RegionIntelligencePage = lazy(() =>
  import('./components/RegionIntelligencePage').then((module) => ({ default: module.RegionIntelligencePage }))
);
const MethodologyView = lazy(() =>
  import('./components/research/MethodologyView').then((module) => ({ default: module.MethodologyView }))
);
const NewsDetailView = lazy(() =>
  import('./components/detail/NewsDetailView').then((module) => ({ default: module.NewsDetailView }))
);
const TermExplainModal = lazy(() =>
  import('./components/TermExplainModal').then((module) => ({ default: module.TermExplainModal }))
);
const AudioBriefingModal = lazy(() =>
  import('./components/AudioBriefingModal').then((module) => ({ default: module.AudioBriefingModal }))
);
const ResearchCaseModal = lazy(() =>
  import('./components/research/ResearchCaseModal').then((module) => ({ default: module.ResearchCaseModal }))
);
const SearchModal = lazy(() =>
  import('./components/SearchModal').then((module) => ({ default: module.SearchModal }))
);
const NewsRequestModal = lazy(() =>
  import('./components/NewsRequestModal').then((module) => ({ default: module.NewsRequestModal }))
);
const AddRadarModal = lazy(() =>
  import('./components/AddRadarModal').then((module) => ({ default: module.AddRadarModal }))
);
const NameExplanationModal = lazy(() =>
  import('./components/NameExplanationModal').then((module) => ({ default: module.NameExplanationModal }))
);
const AnalyzeModal = lazy(() =>
  import('./components/AnalyzeModal').then((module) => ({ default: module.AnalyzeModal }))
);
const CognitiveModelModal = lazy(() =>
  import('./components/CognitiveModelModal').then((module) => ({ default: module.CognitiveModelModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((module) => ({ default: module.SettingsModal }))
);
const ShareCardModal = lazy(() =>
  import('./components/common/ShareCardModal').then((module) => ({ default: module.ShareCardModal }))
);
const AdminConsoleView = lazy(() =>
  import('./components/admin/AdminConsoleView').then((module) => ({ default: module.AdminConsoleView }))
);
const ViewLoading = () => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center text-xs text-stone-400">
    正在加载页面…
  </div>
);

const FOCUS_SECTIONS: FocusSection[] = [
  'overview', 'butterfly', 'knowledge', 'graph', 'contracts', 'watchlist', 'decisions', 'evaluation',
];
const HUB_SECTIONS: HubSection[] = ['overview', 'signals', 'sources', 'regions', 'advisor'];

function focusSectionFromRoute(section: string | null): FocusSection {
  return section && (FOCUS_SECTIONS as string[]).includes(section)
    ? (section as FocusSection)
    : 'overview';
}

function hubSectionFromRoute(section: string | null): HubSection {
  return section && (HUB_SECTIONS as string[]).includes(section)
    ? (section as HubSection)
    : 'signals';
}

/** 屏幕顶部微细红色进度条指示器 (Top Loading Bar) */
const TopLoadingBar: React.FC<{ loading: boolean }> = ({ loading }) => {
  if (!loading) return null;
  return (
    <div className="fixed top-0 left-0 right-0 z-[100] h-0.5 sm:h-1 bg-stone-200/30 pointer-events-none overflow-hidden">
      <div className="h-full bg-gradient-to-r from-red-600 via-[#E3120B] to-amber-500 animate-pulse transition-all duration-300 w-full shadow-[0_0_10px_rgba(227,18,11,0.9)]" />
    </div>
  );
};

export const App: React.FC = () => {
  const {
    homeReadingMode,
    setHomeReadingMode,
    setSelectedPersonaId,
    selectedPersona,
    articles,
    articlesRef,
    corpusReady,
    radarKeywords,
    bookmarkedIds,
    bookmarkedArticles,
    followedTags,
    setFollowedTags,
    interestGroups,
    setInterestGroups,
    personalNotes,
    setPersonalNotes,
    predictionContracts,
    knowledgeItems,
    watchlistItems,
    decisionPackets,
    personalJudgments,
    followedEvents,
    eventOutcomes,
    setEventOutcomes,
    nickname,
    setNickname,
    readingDensity,
    setReadingDensity,
    defaultRhythm,
    setDefaultRhythm,
    preferencesHydrated,
    derived,
    activeRequests,
    handleAddKnowledge,
    researchLogs,
    handleAddResearchLog,
    handleUpdateKnowledge,
    handleRemoveKnowledge,
    handleAddWatchlist,
    handleUpdateWatchlist,
    handleArchiveWatchlist,
    handleSaveDecisionPacket,
    handleUpdateDecisionPacket,
    handleRemoveDecisionPacket,
    handleToggleFollowEvent,
    handleMarkFollowedEventSeen,
    handleRemoveFollowedEvent,
    handleToggleBookmark,
    handleToggleFollowTag,
    handleAddRadar,
    handleRemoveRadar,
    handleSaveContract,
    handleResolveContract,
    handleRemoveContract,
    handleReviewContract,
    handleEnrichArticle: storageHandleEnrichArticle,
    handleAnalysisComplete: storageHandleAnalysisComplete,
    runNewsSkill,
    runPersonaForecast,
  } = useAppStorage();

  const {
    activeTab,
    headerTab,
    tabSection,
    setTabSection,
    setActiveTab,
    selectedArticle,
    pendingArticleId,
    detailBackLabel,
    eventBackLabel,
    setSelectedArticle,
    detailInitialTab,
    selectedEventId,
    selectedDecisionPacketId,
    handleSelectArticle,
    handleSelectArticleWithTab,
    handleSelectEvent,
    handleSelectDecisionPacket,
    handleBackToList,
    handleBackFromEvent,
    goTab,
  } = useAppRouter(articles, articlesRef);

  const modals = useModalStack();
  const { authUser, authLoading } = useAuth();
  const isAdmin = authUser?.role === 'admin' && !authUser?.isGuest;
  const navigationBadges = useNavigationBadges(articles, followedEvents, predictionContracts);
  const [navigationNotice, setNavigationNotice] = React.useState<string | null>(null);
  const navigationNoticeTimerRef = useRef<number | null>(null);
  const loggedUnavailableTargetsRef = useRef(new Set<string>());
  const [corpusTargetWaitElapsed, setCorpusTargetWaitElapsed] = React.useState(false);
  const [decisionTargetWaitElapsed, setDecisionTargetWaitElapsed] = React.useState(false);
  const [radarDraftKeyword, setRadarDraftKeyword] = React.useState('');
  const [researchDraft, setResearchDraft] = React.useState<import('./utils/researchCase').ResearchCaseDraft | null>(null);
  const [focusInitialWatchlistPanel, setFocusInitialWatchlistPanel] = React.useState<WatchlistPanel>('objects');
  // 子页也写进网址：做判断 / 结构分析 刷新或分享后回到同一屏。
  const focusInitialSection = focusSectionFromRoute(tabSection);
  const intelligenceInitialSection = hubSectionFromRoute(tabSection);
  const [initialTopicId, setInitialTopicId] = React.useState<string | null>(null);
  const [regionViewContext, setRegionViewContext] = React.useState<RegionViewContext>(DEFAULT_REGION_VIEW_CONTEXT);
  const activeDecisionPacket = React.useMemo(
    () => (selectedDecisionPacketId
      ? decisionPackets.find((packet) => packet.id === selectedDecisionPacketId) || null
      : null),
    [decisionPackets, selectedDecisionPacketId]
  );
  const activeEventBundle = React.useMemo(
    () => {
      if (activeDecisionPacket?.eventSnapshot) {
        const snapshot = activeDecisionPacket.eventSnapshot;
        return {
          event: snapshot.event,
          claims: snapshot.claims,
          evidence: snapshot.evidence,
          articles: snapshot.articles.map((item) => {
            const current = articles.find((article) => article.id === item.id);
            return current || (item as NewsArticle);
          }),
        };
      }
      if (activeDecisionPacket) {
        return findEventBundleById(articles, activeDecisionPacket.primaryEventId);
      }
      if (!selectedEventId) return null;
      const current = findEventBundleById(articles, selectedEventId);
      if (current) return current;
      const historical = followedEvents.find((follow) => follow.eventId === selectedEventId);
      return historical ? createHistoricalBundle(historical) : null;
    },
    [activeDecisionPacket, articles, followedEvents, selectedEventId]
  );
  const selectedArticleEventBundle = React.useMemo(
    () => (selectedArticle
      ? findEventBundleForArticle(articles, selectedArticle.id)
      : null),
    [articles, selectedArticle?.id]
  );
  const selectedArticleEventFollowed = Boolean(
    selectedArticleEventBundle
      && followedEvents.some((follow) => follow.eventId === selectedArticleEventBundle.event.id)
  );
  const activeEventFollow = React.useMemo(
    () => (activeEventBundle
      ? followedEvents.find((follow) => follow.eventId === activeEventBundle.event.id) || null
      : null),
    [activeEventBundle, followedEvents]
  );

  useEffect(() => {
    if (activeTab !== 'detail' || !selectedArticle) return;
    logUserActivity({
      action: 'article.read',
      entityType: 'article',
      entityId: selectedArticle.id,
      metadata: {
        title: selectedArticle.title,
        category: selectedArticle.category,
        isExternal: !!selectedArticle.isExternal,
      },
    });
  }, [activeTab, selectedArticle?.id]);

  useEffect(() => {
    if (activeTab !== 'event' || !activeEventBundle) return;
    logUserActivity({
      action: 'event.open',
      entityType: 'event',
      entityId: activeEventBundle.event.id,
      metadata: {
        title: activeEventBundle.event.canonicalTitle,
        articleCategories: [...new Set(activeEventBundle.articles.map((article) => article.category))].slice(0, 5),
        articleCount: activeEventBundle.articles.length,
        source: eventBackLabel,
      },
    });
  }, [activeTab, activeEventBundle?.event.id]);

  useEffect(() => {
    if (activeTab !== 'decision' || !activeDecisionPacket) return;
    logUserActivity({
      action: 'decision.open',
      entityType: 'decision',
      entityId: activeDecisionPacket.id,
      metadata: {
        title: activeDecisionPacket.title,
        eventId: activeDecisionPacket.primaryEventId,
        status: activeDecisionPacket.status,
        route: window.location.hash,
      },
    });
  }, [activeDecisionPacket?.id, activeTab]);

  const notifyNavigationIssue = useCallback((message: string) => {
    if (navigationNoticeTimerRef.current !== null) {
      window.clearTimeout(navigationNoticeTimerRef.current);
    }
    setNavigationNotice(message);
    navigationNoticeTimerRef.current = window.setTimeout(() => {
      setNavigationNotice(null);
      navigationNoticeTimerRef.current = null;
    }, 4200);
  }, []);

  useEffect(() => () => {
    if (navigationNoticeTimerRef.current !== null) {
      window.clearTimeout(navigationNoticeTimerRef.current);
    }
  }, []);

  useEffect(() => {
    setCorpusTargetWaitElapsed(false);
    if (corpusReady || (!pendingArticleId && !selectedEventId)) return;
    const timer = window.setTimeout(() => setCorpusTargetWaitElapsed(true), 8000);
    return () => window.clearTimeout(timer);
  }, [corpusReady, pendingArticleId, selectedEventId]);

  useEffect(() => {
    setDecisionTargetWaitElapsed(false);
    if (!selectedDecisionPacketId || activeDecisionPacket) return;
    const timer = window.setTimeout(
      () => setDecisionTargetWaitElapsed(true),
      preferencesHydrated ? 600 : 4000
    );
    return () => window.clearTimeout(timer);
  }, [activeDecisionPacket, preferencesHydrated, selectedDecisionPacketId]);

  const openArticleReference = useCallback((reference: ArticleReference) => {
    const resolution = resolveArticleReference(articles, reference);
    if (resolution.status === 'found') {
      handleSelectArticle(resolution.article);
      return true;
    }
    logUserActivity({
      action: 'navigation.target_unavailable',
      entityType: 'article',
      entityId: reference.id || undefined,
      metadata: {
        referenceTitle: reference.title || undefined,
        reason: resolution.status,
        ambiguousCount: resolution.status === 'ambiguous' ? resolution.count : undefined,
      },
    });
    notifyNavigationIssue(
      resolution.status === 'ambiguous'
        ? `这条关联命中 ${resolution.count} 篇文章，暂时无法确定要打开哪一篇。`
        : '这条关联文章暂时不在当前语料中，可能已下线或尚未加载。'
    );
    return false;
  }, [articles, handleSelectArticle, notifyNavigationIssue]);

  useEffect(() => {
    const articleMissing = activeTab === 'detail'
      && Boolean(pendingArticleId)
      && !selectedArticle
      && (corpusReady || corpusTargetWaitElapsed);
    const eventMissing = activeTab === 'event'
      && Boolean(selectedEventId)
      && !activeEventBundle
      && (corpusReady || corpusTargetWaitElapsed);
    const decisionMissing = activeTab === 'decision'
      && Boolean(selectedDecisionPacketId)
      && !activeDecisionPacket
      && decisionTargetWaitElapsed;
    const target = articleMissing
      ? { kind: 'article' as const, id: pendingArticleId! }
      : eventMissing
        ? { kind: 'event' as const, id: selectedEventId! }
        : decisionMissing
          ? { kind: 'decision' as const, id: selectedDecisionPacketId! }
          : null;
    if (!target) return;
    const key = `${target.kind}:${target.id}`;
    if (loggedUnavailableTargetsRef.current.has(key)) return;
    loggedUnavailableTargetsRef.current.add(key);
    logUserActivity({
      action: 'navigation.target_unavailable',
      entityType: target.kind,
      entityId: target.id,
      metadata: {
        route: window.location.hash,
        reason: corpusReady ? 'not_found' : 'corpus_wait_timeout',
      },
    });
  }, [
    activeDecisionPacket,
    activeEventBundle,
    activeTab,
    corpusReady,
    corpusTargetWaitElapsed,
    decisionTargetWaitElapsed,
    pendingArticleId,
    selectedArticle,
    selectedDecisionPacketId,
    selectedEventId,
  ]);

  const goToFocusSection = useCallback(
    (section: FocusSection, watchlistPanel: WatchlistPanel = 'objects') => {
      if (section === 'watchlist') setFocusInitialWatchlistPanel(watchlistPanel);
      goTab('my_focus', section);
    },
    [goTab]
  );

  const handleSelectMainTab = useCallback((tab: Parameters<typeof goTab>[0]) => {
    if (tab === 'topics') setInitialTopicId(null);
    if (tab === 'my_focus') setFocusInitialWatchlistPanel('objects');
    const section = tab === 'my_focus' ? 'overview' : tab === 'intelligence' ? 'signals' : null;
    goTab(tab, section);
  }, [goTab]);

  useEffect(() => {
    // 等会话恢复完成后再判断权限，避免管理员刷新深链时被游客态提前踢走。
    if (authLoading) return;
    if (activeTab === 'admin' && !isAdmin) {
      goTab('changes');
    }
  }, [activeTab, authLoading, isAdmin, goTab]);

  useEffect(() => {
    const preloadLazyViews = () => {
      import('./components/detail/NewsDetailView');
      import('./components/workflow/ChangeBriefView');
      import('./components/workflow/EventCanvasView');
      import('./components/intelligence/IntelligenceHubView');
      import('./components/topics/TopicsView');
      import('./components/focus/MyFocusView');
      import('./components/SearchModal');
      import('./components/AnalyzeModal');
      import('./components/AudioBriefingModal');
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
        preloadLazyViews,
        { timeout: 1500 }
      );
    } else {
      setTimeout(preloadLazyViews, 800);
    }
  }, []);

  const handleEnrichArticle = useCallback(
    (updated: NewsArticle) => {
      storageHandleEnrichArticle(updated);
      setSelectedArticle((prev) => (prev && prev.id === updated.id ? updated : prev));
    },
    [storageHandleEnrichArticle, setSelectedArticle]
  );

  const handleAnalysisComplete = useCallback(
    (newArticle: NewsArticle) => {
      storageHandleAnalysisComplete(newArticle);
      setSelectedArticle(newArticle);
      setActiveTab('detail');
    },
    [storageHandleAnalysisComplete, setSelectedArticle, setActiveTab]
  );

  const handleSaveDecisionPacketAndOpen = useCallback(
    (packet: Parameters<typeof handleSaveDecisionPacket>[0]) => {
      handleSaveDecisionPacket(packet);
      handleSelectDecisionPacket(packet.id);
    },
    [handleSaveDecisionPacket, handleSelectDecisionPacket]
  );

  const { snapshot, status: snapshotStatus, refresh: refreshSnapshot } = useSnapshot();

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-stone-900 font-sans flex flex-col selection:bg-red-100 selection:text-red-950">
      <TopLoadingBar loading={activeRequests > 0} />
      <Header
        activeTab={headerTab}
        onSelectTab={handleSelectMainTab}
        selectedPersona={selectedPersona}
        onSelectPersona={setSelectedPersonaId}
        onOpenSearch={modals.openSearch}
        onOpenNewsRequest={modals.openNewsRequest}
        onOpenAnalyzeModal={modals.openAnalyze}
        onOpenNameModal={modals.openNameModal}
        onOpenCognitiveModel={modals.openCognitiveModel}
        optimistic={derived.value.net}
        negative={derived.value.scanned > 0 ? derived.value.negativeHits : null}
        sentimentScope={derived.scope}
        nickname={nickname}
        onOpenSettings={modals.openSettings}
        isAdmin={isAdmin}
        badges={navigationBadges}
      />

      <AuthGate />

      {navigationNotice && (
        <div className="fixed left-1/2 top-20 z-[80] w-[min(92vw,34rem)] -translate-x-1/2" role="alert">
          <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-lg">
            <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-amber-600" />
            <p className="min-w-0 flex-1 leading-relaxed">{navigationNotice}</p>
            <button
              type="button"
              onClick={() => setNavigationNotice(null)}
              className="shrink-0 text-xs font-bold text-amber-800 hover:text-amber-950"
            >
              关闭
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        <Suspense fallback={<ViewLoading />}>
          {activeTab === 'detail' && selectedArticle && (
            <NewsDetailView
              article={selectedArticle}
              eventId={selectedArticleEventBundle?.event.id}
              initialTab={detailInitialTab}
              backLabel={detailBackLabel}
              onBack={handleBackToList}
              isBookmarked={bookmarkedIds.includes(selectedArticle.id)}
              onToggleBookmark={() => handleToggleBookmark(selectedArticle.id)}
              isEventFollowed={selectedArticleEventFollowed}
              onToggleEventFollow={selectedArticleEventBundle
                ? () => handleToggleFollowEvent(createFollowedEvent(selectedArticleEventBundle))
                : undefined}
              activePersona={selectedPersona}
              onSelectPersona={setSelectedPersonaId}
              onOpenTermExplain={(term) => modals.setActiveTermExplain(term)}
              onNavigateTab={goTab}
              onOpenPredictionLedger={() => goToFocusSection('contracts')}
              onOpenDecisionWorkspace={() => goToFocusSection('decisions')}
              onOpenEventCanvas={(eventId) => handleSelectEvent(eventId, 'my_focus')}
              onSaveContract={handleSaveContract}
              onEnrichArticle={handleEnrichArticle}
              onRunSkill={runNewsSkill}
              onRunPersonaForecast={runPersonaForecast}
              contextArticles={articles}
              onOpenArticle={handleSelectArticle}
              onOpenShareCard={(art) => modals.setShareCardArticle(art)}
              isDepositedInKnowledge={knowledgeItems.some((k) => k.articleId === selectedArticle.id)}
              onDepositToKnowledge={handleAddKnowledge}
              predictionContracts={predictionContracts}
              researchLogs={researchLogs}
              onRecordResearch={handleAddResearchLog}
              readingDensity={readingDensity}
              defaultRhythm={defaultRhythm}
              onAppendActionMemo={(entry) =>
                setPersonalNotes((prev) => (prev ? `${prev.trim()}\n${entry}` : entry))
              }
            />
          )}

          {activeTab === 'detail' && !selectedArticle && (
            pendingArticleId && (corpusReady || corpusTargetWaitElapsed) ? (
              <MissingTargetView
                kind="article"
                targetId={pendingArticleId}
                onPrimary={() => goTab('home')}
                onSecondary={modals.openSearch}
              />
            ) : (
              <ViewLoading />
            )
          )}

          {activeTab === 'changes' && (
            <ChangeBriefView
              articles={articles}
              watchlists={watchlistItems}
              followedEvents={followedEvents}
              personalJudgments={personalJudgments}
              decisionPackets={decisionPackets}
              predictionContracts={predictionContracts}
              onOpenEvent={(eventId) => handleSelectEvent(eventId, 'changes')}
              onManageWatchlists={() => goToFocusSection('watchlist')}
              onOpenAllNews={() => goTab('home')}
              onOpenJudgment={() => goToFocusSection('overview')}
              onOpenCalibration={() => goToFocusSection('contracts')}
              onOpenContract={(articleId) => {
                const article = articles.find((item) => item.id === articleId);
                if (article) handleSelectArticleWithTab(article, 'forecast_arena');
              }}
            />
          )}

          {activeTab === 'event' && activeEventBundle && (
            <EventCanvasView
              key={selectedEventId || 'event'}
              bundle={activeEventBundle}
              followedEvent={activeEventFollow}
              watchlists={watchlistItems}
              backLabel={eventBackLabel}
              onBack={handleBackFromEvent}
              onOpenArticle={handleSelectArticle}
              onOpenForecast={(article) => handleSelectArticleWithTab(article, 'forecast_arena')}
              onCreateWatchlist={handleAddWatchlist}
              onSaveDecisionPacket={handleSaveDecisionPacketAndOpen}
              onMarkFollowedEventSeen={handleMarkFollowedEventSeen}
              onToggleFollow={activeEventBundle
                ? () => handleToggleFollowEvent(createFollowedEvent(activeEventBundle))
                : undefined}
              decisionPackets={decisionPackets}
              predictionContracts={predictionContracts}
            />
          )}

          {activeTab === 'event' && !activeEventBundle && selectedEventId && (
            corpusReady || corpusTargetWaitElapsed ? (
              <MissingTargetView
                kind="event"
                targetId={selectedEventId}
                onPrimary={() => goTab('changes')}
                onSecondary={() => goToFocusSection('overview')}
              />
            ) : (
              <ViewLoading />
            )
          )}

          {activeTab === 'decision' && activeDecisionPacket && (
            <EventCanvasView
              key={selectedDecisionPacketId || 'decision'}
              bundle={activeEventBundle}
              watchlists={watchlistItems}
              frozenPacket={activeDecisionPacket}
              onBack={() => goToFocusSection('decisions')}
              onOpenArticle={handleSelectArticle}
              onCreateWatchlist={handleAddWatchlist}
              onSaveDecisionPacket={handleSaveDecisionPacket}
            />
          )}

          {activeTab === 'decision' && !activeDecisionPacket && selectedDecisionPacketId && (
            decisionTargetWaitElapsed ? (
              <MissingTargetView
                kind="decision"
                targetId={selectedDecisionPacketId}
                onPrimary={() => goToFocusSection('decisions')}
                onSecondary={() => goTab('changes')}
              />
            ) : (
              <ViewLoading />
            )
          )}

          {activeTab === 'home' && (
            <HomeView
              articles={articles}
              readingMode={homeReadingMode}
              onSelectReadingMode={setHomeReadingMode}
              selectedPersona={selectedPersona}
              radarKeywords={radarKeywords}
              bookmarkedIds={bookmarkedIds}
              followedEventIds={followedEvents.map((follow) => follow.eventId)}
              followedTags={followedTags}
              interestGroups={interestGroups}
              onSelectArticle={handleSelectArticle}
              onSelectArticleWithTab={handleSelectArticleWithTab}
              onToggleBookmark={handleToggleBookmark}
              onToggleFollowEvent={(bundle) =>
                handleToggleFollowEvent(createFollowedEvent(bundle))
              }
              onOpenChanges={() => goTab('changes')}
              onOpenEvent={(eventId) => handleSelectEvent(eventId, 'home')}
              onOpenProcessing={() => goTab('intelligence', 'sources')}
              onOpenIntelligence={() => goTab('intelligence', 'signals')}
              onOpenHubSection={(section) => goTab('intelligence', section)}
              onOpenArticleReference={openArticleReference}
              onToggleFollowTag={handleToggleFollowTag}
              onRunSkill={runNewsSkill}
              onOpenAudioBriefing={modals.openAudioBriefing}
              onOpenAnalyze={modals.openAnalyze}
              onOpenAddRadar={modals.openAddRadar}
              onRemoveRadar={handleRemoveRadar}
              onOpenTermExplain={(term) => modals.setActiveTermExplain(term)}
              onOpenSettings={modals.openSettings}
              onOpenShareCard={(art) => modals.setShareCardArticle(art)}
              onOpenRegion={() => goTab('region')}
              readingDensity={readingDensity}
              onStartResearch={setResearchDraft}
              corpusReady={corpusReady}
              isGuest={Boolean(authUser?.isGuest)}
              onOpenResearchSpace={() => goTab('my_focus', 'overview')}
              onSelectPersona={setSelectedPersonaId}
              onAddRadar={handleAddRadar}
            />
          )}

          {activeTab === 'intelligence' && (
            <IntelligenceHubView
              selectedPersona={selectedPersona}
              contextArticles={articles}
              snapshot={snapshot}
              snapshotStatus={snapshotStatus}
              onRefreshSnapshot={refreshSnapshot}
              onOpenSettings={modals.openSettings}
              onSelectArticleTitle={(title) => openArticleReference({ title })}
              onOpenArticleById={(articleId) => openArticleReference({ id: articleId })}
              onOpenTermExplain={(term) => modals.setActiveTermExplain(term)}
              onGoRegion={(target) => {
                setRegionViewContext(
                  target
                    ? { ...DEFAULT_REGION_VIEW_CONTEXT, drill: target, section: 'matrix' }
                    : DEFAULT_REGION_VIEW_CONTEXT
                );
                goTab('region');
              }}
              initialSection={intelligenceInitialSection}
              onSectionChange={(section) => setTabSection(section)}
              onStartResearch={setResearchDraft}
            />
          )}

          {activeTab === 'events' && <EventLibraryView />}

          {activeTab === 'topics' && (
            <TopicsView
              articles={articles}
              onSelectArticle={handleSelectArticle}
              initialTopicId={initialTopicId}
              onTopicChange={setInitialTopicId}
            />
          )}

          {activeTab === 'region' && (
            <RegionIntelligencePage
              articles={articles}
              onBackToHub={() => goTab('intelligence')}
              initialContext={regionViewContext}
              onContextChange={setRegionViewContext}
              onOpenArticleById={(articleId) => openArticleReference({ id: articleId })}
            />
          )}

          {activeTab === 'my_focus' && (
            <MyFocusView
              selectedPersona={selectedPersona}
              onSelectPersona={setSelectedPersonaId}
              articles={articles}
              onOpenAddRadar={modals.openAddRadar}
              followedTags={followedTags}
              onRemoveTag={handleToggleFollowTag}
              bookmarkedArticles={bookmarkedArticles}
              onSelectArticle={handleSelectArticle}
              onSelectArticleWithTab={handleSelectArticleWithTab}
              onRemoveBookmark={handleToggleBookmark}
              predictionContracts={predictionContracts}
              onResolveContract={handleResolveContract}
              onReviewContract={handleReviewContract}
              onRemoveContract={handleRemoveContract}
              personalNotes={personalNotes}
              onPersonalNotesChange={setPersonalNotes}
              knowledgeItems={knowledgeItems}
              onAddKnowledge={handleAddKnowledge}
              onUpdateKnowledge={handleUpdateKnowledge}
              onRemoveKnowledge={handleRemoveKnowledge}
              onOpenArticleById={(articleId) => openArticleReference({ id: articleId })}
              onOpenTermExplain={(term) => modals.setActiveTermExplain(term)}
              watchlistItems={watchlistItems}
              onAddWatchlist={handleAddWatchlist}
              onUpdateWatchlist={handleUpdateWatchlist}
              onArchiveWatchlist={handleArchiveWatchlist}
              onOpenChanges={() => goTab('changes')}
              onOpenNews={() => goTab('home')}
              decisionPackets={decisionPackets}
              onRemoveDecisionPacket={handleRemoveDecisionPacket}
              onUpdateDecisionPacket={handleUpdateDecisionPacket}
              onOpenDecisionPacket={handleSelectDecisionPacket}
              followedEvents={followedEvents}
              onTrackKeyword={(keyword) => {
                setRadarDraftKeyword(keyword);
                modals.openAddRadar();
              }}
              onOpenFollowedEvent={(eventId) => handleSelectEvent(eventId, 'my_focus')}
              onRemoveFollowedEvent={handleRemoveFollowedEvent}
              initialSection={focusInitialSection}
              initialWatchlistPanel={focusInitialWatchlistPanel}
              onContextChange={(nextSection, nextWatchlistPanel) => {
                setTabSection(nextSection);
                if (nextSection === 'watchlist' && nextWatchlistPanel) {
                  setFocusInitialWatchlistPanel(nextWatchlistPanel);
                }
              }}
            />
          )}

          {activeTab === 'method' && (
            <MethodologyView
              contracts={predictionContracts}
              followedEvents={followedEvents}
              eventOutcomes={eventOutcomes}
              articles={articles}
              onClearOutcome={(eventId) =>
                setEventOutcomes((prev) => prev.filter((item) => item.eventId !== eventId))
              }
              onOpenCalibration={() => goToFocusSection('contracts')}
              onOpenChanges={() => goTab('changes')}
            />
          )}

          {activeTab === 'admin' && authLoading && <ViewLoading />}
          {activeTab === 'admin' && !authLoading && isAdmin && <AdminConsoleView />}
        </Suspense>
      </main>

      <footer className="bg-stone-900 text-stone-300 border-t-2 border-stone-950 mt-16 font-sans pb-14 sm:pb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <span className="w-7 h-7 bg-[#E3120B] rounded text-white flex items-center justify-center font-serif font-black text-sm">
                  微
                </span>
                <span className="text-xl font-serif font-bold text-white tracking-tight">
                  见微 Genway
                </span>
                <span className="text-xs font-serif text-stone-400">
                  · 于细微处，读懂新闻背后
                </span>
              </div>
              <p className="text-xs text-stone-400 font-serif max-w-lg">
                报刊为骨，数据为翼，光谱拆解为记。服务于严肃决策者、投资机构与产业开拓者的 AI 新闻情报与认知分析平台。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-stone-400">
              <button
                onClick={modals.openNameModal}
                className="px-3.5 py-1.5 rounded-lg border border-stone-700 bg-stone-900 hover:bg-stone-800 text-stone-200 hover:text-white font-serif font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs"
                title="查看见微产品全景图文白皮书、命名与设计哲学及 90 秒发布视频分镜"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#E3120B]" />
                <span>产品说明与设计哲学 (Genway)</span>
              </button>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-stone-800 flex flex-col sm:flex-row sm:items-center sm:justify-between text-[11px] text-stone-500 font-mono">
            <div>© 2026 见微 Genway Intelligence Platform. All rights reserved.</div>
            <div className="mt-2 sm:mt-0">
              {articles.some((a) => a.isExternal)
                ? '运行时语料 · 外部信源条目保留原文链接；AI 解读与自评分未校准'
                : '当前没有真实语料；请在设置中配置 RSS 源并摄取'}
            </div>
          </div>
        </div>
      </footer>

      <MobileTabBar
        activeTab={headerTab}
        onSelectTab={handleSelectMainTab}
        onOpenSearch={modals.openSearch}
        onOpenNewsRequest={modals.openNewsRequest}
        onOpenSettings={modals.openSettings}
        onOpenAudioBriefing={modals.openAudioBriefing}
        isAdmin={isAdmin}
        badges={navigationBadges}
      />

      <Suspense fallback={null}>
        {modals.isSettingsOpen && (
          <SettingsModal
            isOpen
            onClose={() => modals.setIsSettingsOpen(false)}
            nickname={nickname}
            onNicknameChange={setNickname}
            radarKeywords={radarKeywords}
            articles={articles}
            interestGroups={interestGroups}
            onInterestGroupsChange={setInterestGroups}
            followedTags={followedTags}
            onFollowedTagsChange={setFollowedTags}
            onRemoveRadar={handleRemoveRadar}
            onAddRadarOpen={modals.openAddRadar}
            selectedPersona={selectedPersona}
            readingDensity={readingDensity}
            onReadingDensityChange={setReadingDensity}
            defaultRhythm={defaultRhythm}
            onDefaultRhythmChange={setDefaultRhythm}
          />
        )}

        {modals.isCognitiveModelOpen && (
          <CognitiveModelModal
            isOpen
            onClose={() => modals.setIsCognitiveModelOpen(false)}
            onNavigateTab={goTab}
          />
        )}

        {modals.activeTermExplain && (
          <TermExplainModal
            term={modals.activeTermExplain}
            onClose={() => modals.setActiveTermExplain(null)}
          />
        )}

        {modals.isAudioBriefingOpen && (
          <AudioBriefingModal
            isOpen
            onClose={() => modals.setIsAudioBriefingOpen(false)}
            articles={articles}
            selectedPersona={selectedPersona}
          />
        )}

        {modals.isSearchOpen && (
          <SearchModal
            isOpen
            onClose={() => modals.setIsSearchOpen(false)}
            articles={articles}
            radarKeywords={radarKeywords}
            topics={TOPIC_SEARCH_ENTRIES}
            onSelectArticle={handleSelectArticle}
            onSelectTopic={(topicId) => {
              setInitialTopicId(topicId);
              goTab('topics');
            }}
            decisionPackets={decisionPackets}
            predictionContracts={predictionContracts}
            onOpenEvent={(eventId) => handleSelectEvent(eventId, 'my_focus')}
            onOpenResearchSpace={() => {
              goTab('my_focus', 'overview');
              // 研究空间面板在「做判断」顶部，切页后滚到那里
              window.setTimeout(() => {
                document
                  .getElementById('research-space')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 80);
            }}
          />
        )}

        {modals.isNewsRequestOpen && (
          <NewsRequestModal
            isOpen
            onClose={() => modals.setIsNewsRequestOpen(false)}
            articles={articles}
            onSelectArticle={handleSelectArticle}
          />
        )}

        {modals.isAddRadarOpen && (
          <AddRadarModal
            isOpen
            initialKeyword={radarDraftKeyword}
            onClose={() => {
              modals.setIsAddRadarOpen(false);
              setRadarDraftKeyword('');
            }}
            onAddRadar={handleAddRadar}
          />
        )}

        {modals.isNameModalOpen && (
          <NameExplanationModal isOpen onClose={() => modals.setIsNameModalOpen(false)} />
        )}

        {researchDraft && (
          <ResearchCaseModal
            draft={researchDraft}
            onClose={() => setResearchDraft(null)}
            onOpenSpace={() => {
              setResearchDraft(null);
              goTab('my_focus');
            }}
          />
        )}

        {modals.isAnalyzeOpen && (
          <AnalyzeModal
            isOpen
            onClose={() => modals.setIsAnalyzeOpen(false)}
            onAnalysisComplete={handleAnalysisComplete}
          />
        )}

        {modals.shareCardArticle && (
          <ShareCardModal
            isOpen={!!modals.shareCardArticle}
            onClose={() => modals.setShareCardArticle(null)}
            article={modals.shareCardArticle}
            selectedPersona={selectedPersona}
          />
        )}

      </Suspense>
    </div>
  );
};

export default App;
