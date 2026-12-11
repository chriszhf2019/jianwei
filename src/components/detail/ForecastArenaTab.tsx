import React, { useState, useMemo, useEffect } from 'react';
import { 
  NewsArticle, 
  PresetPredictionQuestion, 
  AIPredictionOutput, 
  UserPredictionInput, 
  PredictionContract 
} from '../../types';
import { 
  PRESET_ARTICLE_PREDICTIONS, 
  SUPERFORECASTING_LESSONS
} from '../../data/intelligenceData';
import { useLocalState } from '../../hooks/useLocalState';
import { useAIProvider } from '../../hooks/useAIProvider';
import { 
  Sparkles, 
  Calendar, 
  TrendingUp, 
  TrendingDown, 
  AlertTriangle, 
  CheckCircle2, 
  HelpCircle, 
  Sliders, 
  Zap, 
  BookOpen, 
  ShieldCheck, 
  ArrowRight, 
  RefreshCw, 
  FileCheck, 
  Lock, 
  Layers, 
  Cpu, 
  Scale,
  Crosshair,
  Award,
  Terminal,
  ChevronDown,
  ChevronUp,
  BrainCircuit,
  Bot,
  Minus
} from 'lucide-react';
import { localTrendModel } from '../../utils/localTrendModel';
import { categoryBaseRate } from '../../utils/forecastReference';
import { MethodBadge } from '../common/MethodBadge';
import { ContractChecklistCard } from './ContractChecklistCard';
import { buildContractChecklist } from '../../utils/contractChecklist';
import { apiFetch } from '../../utils/apiClient';
import { groundedFollowUpChips, groundedWatchPointSet, groundedWatchPoints } from '../../utils/articleGrounding';
import {
  assessForecastAssumptionQuality,
  assessPredictionQuestionQuality,
  buildFalsifiableLine,
  buildForecastPremises,
  computeForecastGap,
  generatePredictionQuestions,
  isCrossDomainForecastText,
  normalizeBlindspotText,
  normalizePredictionQuestion,
  PREDICTION_QUESTION_RULES,
} from '../../utils/predictionQuestions';

interface ForecastArenaTabProps {
  article: NewsArticle;
  eventId?: string;
  predictionContracts?: PredictionContract[];
  onSaveContract?: (contract: PredictionContract) => Promise<PredictionContract | null>;
  onNavigateToMyFocus?: () => void;
}

// 质检规则条数由规则对象派生，避免界面文案与 predictionQuestions 内的规则漂移。
const QUALITY_RULE_COUNTS = {
  hard: PREDICTION_QUESTION_RULES.filter((rule) => rule.severity === 'hard').length,
  soft: PREDICTION_QUESTION_RULES.filter((rule) => rule.severity === 'soft').length,
};


// —— 本地主线方向引擎（透明可复核；无 Key/离线/失败时的兜底口径）——
// 与「与我何干·双向预测」共用 utils/localTrendModel.ts：单一来源，保证两处口径一致。
// 不再使用已下线占位口径（信用星级/变化速度）；无逻辑树变量时诚实给中性、不装精确。
function computeLocalPrediction(
  article: NewsArticle,
  opts: { positive: string; negative: string }
): AIPredictionOutput {
  const trend = localTrendModel(article);
  const direction: 'positive' | 'negative' | 'neutral' =
    trend.kind === 'weights'
      ? trend.direction === 'mixed'
        ? trend.pPos >= trend.pNeg
          ? 'positive'
          : 'negative'
        : trend.direction
      : 'neutral';
  const directionText =
    direction === 'positive'
      ? opts.positive
      : direction === 'negative'
        ? opts.negative
        : '方向不明（暂不表态）';
  // 本地引擎输出的是方向强度指数，不是经历史样本校准的概率。
  const pBias = trend.kind === 'weights' ? Math.max(trend.pPos, trend.pNeg) : 0;
  const confidenceScore = trend.kind === 'weights' ? Math.round(Math.min(85, Math.max(25, pBias))) : 0;
  const topAssumptions = (article.logicTree?.variableWeights || []).slice(0, 3).map((w) => w.description).filter(Boolean);
  const aiVerdict =
    trend.kind === 'none'
      ? `本地引擎不估方向（本文无逻辑树驱动变量，避免伪精确）：请先生成相关要素，或切换在线引擎。`
      : `本地加权引擎判断：方向「${directionText}」，方向强度 ${confidenceScore}/100。该指数不是概率，也不能解释为事件发生几率；仅用于比较驱动变量结构的方向强弱。`;
  return {
    modelChoice: 'jianwei-local',
    modelName: '见微·本地主线加权引擎（透明可复核）',
    modelRationale:
      '不调用外部大模型：由「逻辑树驱动变量」利好/利空净动量换算方向强度（与『与我何干·双向预测』主线模型同源、单一实现）。它没有经过历史结果校准，因此不冒充概率。',
    direction,
    directionText,
    confidenceScore,
    probabilityKind: 'direction_strength',
    certificationStandard: 'heuristic',
    calibrationStatus: 'uncalibrated',
    causalLogicChain:
      trend.kind === 'weights'
        ? [
            {
              step: '1. 方向净动量测算',
              deduction: `逻辑树驱动变量上行权重合计 ${trend.upSum}、下行合计 ${trend.downSum}（总 ${trend.totalWeight}），净动量 ${trend.momentum >= 0 ? '+' : ''}${trend.momentum.toFixed(2)}，主线偏乐观 ~${trend.pPos}% / 偏悲观 ~${trend.pNeg}%。`,
            },
            {
              step: '2. 方向强度收敛',
              deduction: `按净动量得到方向强度 ${confidenceScore}/100（区间 25-85，避免把线性权重包装成极端结论）。这不是概率。`,
            },
            {
              step: '3. 收敛与证伪提示',
              deduction: `本地引擎无历史基准样本、未校准；若检验期内出现与方向相反的核心官方/供应链数据，该推演自动失效。`,
            },
          ]
        : [
            { step: '1. 数据可得性检查', deduction: '本文未提供逻辑树驱动变量，本地引擎不估计主线方向（避免伪精确）。' },
            { step: '2. 建议', deduction: '可先在详情「七要素事实」补齐底层逻辑/正反方博弈要素，或切换在线引擎做 AI 推演。' },
          ],
    keyAssumptions: topAssumptions.length > 0 ? topAssumptions : ['本文证据链与信源分级维持现状', '约定检验期内未发生突发政策或黑天鹅事件'],
    counterIntuitiveBlindspot: '本地引擎盲区提示：仅覆盖逻辑树内给出的驱动变量，未覆盖情绪面瞬间反转与突发政策冲击；请以自设可证伪指标持续跟踪。',
    falsifiableTriggers: [
      '检验期内出现与推演方向相反的官方/供应链硬数据时，该推演自动失效',
      '原文关键假设被证伪（交付、监管口径或关键主体公开数据变化）时，请立即下调方向权重',
    ],
    verdictSummary: aiVerdict,
  };
}
// —— 本地契约指纹：优先 Web Crypto SHA-256，失败时回退到 djb2 ——
async function computeContractHash(text: string): Promise<string> {
  try {
    if (globalThis.crypto?.subtle) {
      const data = new TextEncoder().encode(text);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    /* fall through */
  }
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export const ForecastArenaTab: React.FC<ForecastArenaTabProps> = ({
  article,
  eventId,
  predictionContracts = [],
  onSaveContract,
  onNavigateToMyFocus
}) => {
  // Preset questions: curated first, otherwise generate article-specific domain questions.
  const presetQuestions = useMemo(() => {
    const curated = PRESET_ARTICLE_PREDICTIONS[article.id];
    if (Array.isArray(curated) && curated.length > 0) return curated;
    return generatePredictionQuestions(article);
  }, [article]);

  // Selected question
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>(presetQuestions[0].id);
  const [isCustomQuestion, setIsCustomQuestion] = useState<boolean>(false);
  const [customQuestionText, setCustomQuestionText] = useState<string>('');

  const currentQuestionObj = useMemo(() => {
    if (isCustomQuestion) {
      return {
        id: 'custom-q',
        question: normalizePredictionQuestion(customQuestionText) || '自定义预测命题',
        category: '自定义命题',
        horizonDays: 90,
        horizonLabel: '3 个月后验证',
        baseRateHistory: '自定义命题沿用本文分类的已确认回测，不单独计算基准率。',
        defaultOptions: {
          positive: '是（事件将发生/指标将达标）',
          negative: '否（事件未发生/推迟/落空）',
          neutral: '中性震荡 / 无明显变化'
        }
      };
    }
    return presetQuestions.find(q => q.id === selectedQuestionId) || presetQuestions[0];
  }, [isCustomQuestion, customQuestionText, selectedQuestionId, presetQuestions]);

  const reference = useMemo(
    () => categoryBaseRate(predictionContracts, article.category || '未分类'),
    [predictionContracts, article.category],
  );

  const questionQuality = useMemo(
    () => assessPredictionQuestionQuality(currentQuestionObj.question),
    [currentQuestionObj.question]
  );
  const questionBlocked = questionQuality.some((issue) => issue.severity === 'hard');

  // User's Proposition Inputs
  const [userDirection, setUserDirection] = useState<'positive' | 'negative' | 'neutral'>('positive');
  const [userConfidence, setUserConfidence] = useState<number>(75);
  const [horizonDays, setHorizonDays] = useState<number>(90);
  const initialPremises = useMemo(() => buildForecastPremises(article), [article]);
  const [userPremise1, setUserPremise1] = useState<string>(initialPremises[0]);
  const [userPremise2, setUserPremise2] = useState<string>(initialPremises[1]);
  const [userFalsifiable, setUserFalsifiable] = useState<string>(() =>
    buildFalsifiableLine(article, 90)
  );

  // 切换文章时，用该文所属行业的默认前提与证伪线重置（避免电影新闻沿用科技/资本开支模板）。
  useEffect(() => {
    const [p1, p2] = buildForecastPremises(article);
    setUserPremise1(p1);
    setUserPremise2(p2);
    setUserFalsifiable(buildFalsifiableLine(article, horizonDays));
    setContractSaved(false);
    setSavedContractFingerprint('');
    setPendingContractDraft(null);
    setContractError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id]);

  const displayPremises = useMemo(() => {
    const defaults = buildForecastPremises(article);
    return [userPremise1, userPremise2].map((premise, index) =>
      isCrossDomainForecastText(premise, currentQuestionObj.domain) ? defaults[index] : premise
    );
  }, [userPremise1, userPremise2, article, currentQuestionObj.domain]);

  const displayFalsifiable = useMemo(
    () =>
      isCrossDomainForecastText(userFalsifiable, currentQuestionObj.domain)
        ? buildFalsifiableLine(article, horizonDays)
        : userFalsifiable,
    [userFalsifiable, currentQuestionObj.domain, article, horizonDays]
  );

  // 旧会话可能残留“供应链良品率/政策支持”等模板；加载时自动校准为本文行业前提。
  useEffect(() => {
    const defaults = buildForecastPremises(article);
    if (isCrossDomainForecastText(userPremise1, currentQuestionObj.domain)) setUserPremise1(defaults[0]);
    if (isCrossDomainForecastText(userPremise2, currentQuestionObj.domain)) setUserPremise2(defaults[1]);
    if (isCrossDomainForecastText(userFalsifiable, currentQuestionObj.domain)) {
      setUserFalsifiable(buildFalsifiableLine(article, horizonDays));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id, currentQuestionObj.domain]);

  const assumptionQuality = useMemo(
    () =>
      assessForecastAssumptionQuality({
        premises: [userPremise1, userPremise2],
        falsifiable: userFalsifiable,
        domain: currentQuestionObj.domain,
      }),
    [userPremise1, userPremise2, userFalsifiable, currentQuestionObj.domain]
  );
  const assumptionBlocked = assumptionQuality.some((issue) => issue.severity === 'hard');

  // Target Verification Date
  const targetVerificationDate = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + horizonDays);
    return d.toISOString().split('T')[0];
  }, [horizonDays]);

  // 人类可读契约编号：按文章稳定生成，签约前后保持一致。
  const draftContractNumber = useMemo(() => {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const idPart = String(article.id).replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || 'JW';
    const rand = String(Math.floor(Math.random() * 9000) + 1000);
    return `FC-${datePart}-${idPart}-${rand}`;
  }, [article.id]);

  // —— 推演引擎（双轨）：本地启发式即时可算；按用户偏好调用在线模型 ——
  const [aiPrediction, setAiPrediction] = useState<AIPredictionOutput>(() =>
    computeLocalPrediction(article, currentQuestionObj.defaultOptions)
  );
  const [engineMode, setEngineMode] = useState<'local' | 'online' | 'checking'>('local');
  const [enginePreference, setEnginePreference] = useLocalState<'auto' | 'local' | 'online'>(
    'forecast-engine-preference',
    'auto',
    { version: 1 }
  );
  // 服务端 AI 通道感知：gemini | deepseek | none（供引擎标签与提示语展示）
  const { provider: aiProvider } = useAIProvider();

  useEffect(() => {
    if (enginePreference === 'local') {
      setEngineMode('local');
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    setEngineMode((prev) => (prev === 'online' ? prev : 'checking'));
    apiFetch('/api/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        question: currentQuestionObj.question,
        modelChoice: enginePreference === 'online' ? 'gemini-2.5-flash' : 'auto',
        userDirection,
        userConfidence,
        premises: displayPremises.filter(Boolean),
        falsifiableIndicator: displayFalsifiable,
        articleContext: {
          title: article.title,
          summary: article.summary,
          oneSentenceVerdict: article.oneSentenceVerdict,
          category: article.category,
          logicTree: article.logicTree
            ? { rootCause: article.logicTree.rootCause, variableWeights: article.logicTree.variableWeights }
            : null,
        },
        questionOptions: currentQuestionObj.defaultOptions,
      }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`predict ${res.status}`))))
      .then((json) => {
        if (!alive) return;
        if (json && json.data) {
          setAiPrediction(json.data);
          setEngineMode(json.fallback ? 'local' : 'online');
        } else {
          setEngineMode('local');
        }
      })
      .catch(() => { if (alive) setEngineMode('local'); })
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enginePreference,
    article.id,
    currentQuestionObj.question,
    currentQuestionObj.defaultOptions.positive,
    currentQuestionObj.defaultOptions.negative,
  ]);

  // Cognitive Gap Calculations：统一折算为“正面兑现概率”，避免 75% 正向 vs 68% 反向被画成差不多。
  const gapData = useMemo(() => {
    const localStrength = aiPrediction.probabilityKind === 'direction_strength';
    const {
      userPositiveProb,
      aiPositiveProb,
      delta,
      comparable,
      directionConflict,
    } = computeForecastGap({
      userDirection,
      userConfidence,
      aiDirection: aiPrediction.direction,
      aiConfidence: aiPrediction.confidenceScore,
      probabilityKind: aiPrediction.probabilityKind,
    });
    const blindspot = normalizeBlindspotText(aiPrediction.counterIntuitiveBlindspot)
      .replace(/^【[^】]*】/, '')
      .trim();

    let sentiment = '方向不可比';
    let diagnosis = '';

    if (localStrength) {
      sentiment = directionConflict ? '方向对立 · 强度不可比' : '方向一致 · 尺度不可比';
      diagnosis = directionConflict
        ? `方向对立：您判断为【${userDirection === 'positive' ? '正面发生' : '负面落空'}】，本地引擎偏向【${aiPrediction.direction === 'positive' ? '正面' : '负面'}】。本地引擎输出的是方向强度指数，不是概率，不能换算出“兑现概率”。`
        : `方向一致，但本地引擎输出的是方向强度指数，不是概率，不能与您的主观概率直接相减。请把两者视为两种不同尺度的对照信号。`;
    } else if (directionConflict) {
      sentiment = '方向对立 · 认知撕裂';
      diagnosis = `统一到“正面兑现概率”后：您约 ${userPositiveProb}%，模型约 ${aiPositiveProb}%（模型给出 ${aiPrediction.confidenceScore}% ${aiPrediction.direction === 'negative' ? '落空' : '兑现'}，折算为兑现概率 ${aiPositiveProb}%），相差 ${Math.abs(delta ?? 0)} 个百分点。${
        blindspot ? `核心分歧变量：${blindspot}` : '核心分歧在于意图/愿景 vs 历史基础概率与披露机制。'
      }`;
    } else if (delta !== null && Math.abs(delta) <= 5) {
      sentiment = '高度共识';
      diagnosis = `统一到“正面兑现概率”后，您与模型相差 ${Math.abs(delta)} 个百分点。模型输出未经本地历史样本校准，不应当作正确答案。${
        blindspot ? `模型提示：${blindspot}` : ''
      }`;
    } else if (delta !== null && delta > 0) {
      sentiment = '内部视角乐观偏差';
      diagnosis = `同向但您更乐观：您的兑现概率 ${userPositiveProb}% vs 模型 ${aiPositiveProb}%，高出 ${delta} 个百分点。${
        blindspot ? `模型校准依据：${blindspot}` : '请检查是否高估了意图/愿景的实现速度。'
      }`;
    } else if (delta !== null) {
      sentiment = '外部视角保守折价';
      diagnosis = `同向但您更保守：您的兑现概率 ${userPositiveProb}% vs 模型 ${aiPositiveProb}%，低 ${Math.abs(delta)} 个百分点。${
        blindspot ? `模型提示：${blindspot}` : '请确认是否掌握了模型未覆盖的反向证据。'
      }`;
    } else {
      diagnosis = '当前方向为中性或缺少可比较概率，无法直接计算分歧度。';
    }

    return {
      delta,
      comparable,
      sentiment,
      diagnosis,
      userPositiveProb,
      aiPositiveProb,
      directionConflict,
    };
  }, [userConfidence, userDirection, aiPrediction]);

  // 概率校准分档：50% 才是中立先验，75% 已经是 3:1 的明确倾斜。
  const confidenceBand = useMemo(() => {
    if (userConfidence >= 85) {
      return {
        title: '🚨 极端置信 · 过度自信警示',
        className: 'bg-red-50 border-red-300 text-red-950',
        text: '概率已超过 85%，接近“几乎确定”。超级预测通常建议保留 5%–15% 的意外空间。',
      };
    }
    if (userConfidence >= 65) {
      return {
        title: '📈 明确倾斜 · 有方向判断',
        className: 'bg-amber-50 border-amber-300 text-amber-950',
        text: '概率显著高于 50% 中立线，属于有方向的判断，请确认证据强度与证伪条件。',
      };
    }
    if (userConfidence >= 45) {
      return {
        title: '⚖️ 接近中立 · Balanced Prior',
        className: 'bg-stone-100 border-stone-300 text-stone-800',
        text: '概率在 45%–55% 附近，接近无信息先验；适合与系统基线对比。',
      };
    }
    if (userConfidence >= 30) {
      return {
        title: '🔻 偏谨慎 · 反向倾斜',
        className: 'bg-sky-50 border-sky-300 text-sky-950',
        text: '概率低于 45%，代表你更倾向事件不成立/落空，请确认反向证据。',
      };
    }
    return {
      title: '🧊 强反向 · 低发生预估',
      className: 'bg-sky-50 border-sky-300 text-sky-950',
      text: '概率低于 30%，属于强反向判断；请确保有硬证据支撑，而不是情绪。',
    };
  }, [userConfidence]);

  // Contract Saving state
  const [contractSaved, setContractSaved] = useState<boolean>(false);
  const [savedContractId, setSavedContractId] = useState<string>('');
  const [savedContractHash, setSavedContractHash] = useState<string>('');
  const [savedContractNumber, setSavedContractNumber] = useState<string>('');
  const [savedContractAt, setSavedContractAt] = useState<string>('');
  const [savedContractFingerprint, setSavedContractFingerprint] = useState<string>('');
  const [pendingContractDraft, setPendingContractDraft] = useState<{ id: string; fingerprint: string } | null>(null);
  const [contractSaving, setContractSaving] = useState(false);
  const [contractError, setContractError] = useState('');

  // 起飞前检查单：与签订时同一套规则，硬性项不过就不让签。
  const signChecklist = useMemo(
    () =>
      buildContractChecklist({
        question: normalizePredictionQuestion(currentQuestionObj.question),
        falsifiable: displayFalsifiable,
        resolutionCriteria:
          currentQuestionObj.yesCriteria ||
          currentQuestionObj.resolutionCriteria ||
          displayFalsifiable,
        premises: displayPremises.filter(Boolean),
        confidence: userConfidence,
        targetVerificationDate,
      }),
    [
      currentQuestionObj.question,
      currentQuestionObj.yesCriteria,
      currentQuestionObj.resolutionCriteria,
      displayFalsifiable,
      displayPremises,
      userConfidence,
      targetVerificationDate,
    ]
  );

  const contractDraftFingerprint = useMemo(
    () => JSON.stringify({
      question: normalizePredictionQuestion(currentQuestionObj.question),
      direction: userDirection,
      confidence: userConfidence,
      horizonDays,
      premises: displayPremises.filter(Boolean),
      falsifiable: displayFalsifiable,
      aiPrediction: {
        modelName: aiPrediction.modelName,
        direction: aiPrediction.direction,
        directionText: aiPrediction.directionText,
        confidence: aiPrediction.confidenceScore,
        verdict: aiPrediction.verdictSummary,
      },
    }),
    [
      currentQuestionObj.question,
      displayFalsifiable,
      displayPremises,
      horizonDays,
      userConfidence,
      userDirection,
      aiPrediction,
    ]
  );

  useEffect(() => {
    if (!contractSaved || !savedContractFingerprint || savedContractFingerprint === contractDraftFingerprint) {
      return;
    }
    setContractSaved(false);
    setSavedContractId('');
    setSavedContractHash('');
    setSavedContractNumber('');
    setSavedContractAt('');
    setSavedContractFingerprint('');
    setContractError('预测内容已修改；上一份契约仍已留档，请按当前内容重新签订。');
  }, [contractDraftFingerprint, contractSaved, savedContractFingerprint]);

  const handleSignContract = async () => {
    const issuedAt = new Date().toISOString();
    const signedFingerprint = contractDraftFingerprint;
    const contractId =
      pendingContractDraft?.fingerprint === signedFingerprint
        ? pendingContractDraft.id
        : `contract-${article.id}-${Date.now()}`;
    if (pendingContractDraft?.fingerprint !== signedFingerprint) {
      setPendingContractDraft({ id: contractId, fingerprint: signedFingerprint });
    }
    const normalizedQuestion = normalizePredictionQuestion(currentQuestionObj.question);
    const yesCriteria =
      currentQuestionObj.yesCriteria || currentQuestionObj.resolutionCriteria || displayFalsifiable;
    const noCriteria =
      currentQuestionObj.noCriteria ||
      '官方明确否认、项目取消，或至到期日仍无官方背书 / 未满足上述“是”的条件。';
    const oracleSources =
      currentQuestionObj.evidenceSources && currentQuestionObj.evidenceSources.length > 0
        ? currentQuestionObj.evidenceSources
        : ['官方公告/声明', 'Tier 1 媒体独立报道'];
    const checklist = buildContractChecklist({
      question: normalizedQuestion,
      falsifiable: displayFalsifiable,
      resolutionCriteria: yesCriteria,
      premises: displayPremises.filter(Boolean),
      confidence: userConfidence,
      targetVerificationDate,
      createdAt: issuedAt,
      dataCutoffAt: issuedAt,
    });
    if (!checklist.ready) {
      setContractError(
        `起飞前检查单还有硬性项未通过：${checklist.requiredFails
          .map((item) => item.label)
          .join('、')}。改完再签。`
      );
      return;
    }
    const newContract: PredictionContract = {
      id: contractId,
      contractNumber: draftContractNumber,
      articleId: article.id,
      eventId,
      articleTitle: article.title,
      articleCategory: article.category,
      question: normalizedQuestion,
      resolutionCriteria: yesCriteria,
      resolutionOracle: { yesCriteria, noCriteria, sources: oracleSources },
      scoringRule:
        'Brier Score = (预测概率 - 实际结果)^2；结果命中=1，未命中=0；目标值 <0.15，成绩计入超级预测家天梯校准档案。',
      evidenceSources: oracleSources,
      domain: currentQuestionObj.domain || groundedWatchPointSet(article).domain,
      watchMetrics: groundedWatchPointSet(article).metrics,
      createdAt: issuedAt,
      dataCutoffAt: issuedAt,
      targetVerificationDate,
      userPred: {
        direction: userDirection,
        directionText: userDirection === 'positive' 
          ? currentQuestionObj.defaultOptions.positive 
          : currentQuestionObj.defaultOptions.negative,
        confidence: userConfidence,
        premises: displayPremises.filter(Boolean),
        falsifiableIndicator: displayFalsifiable,
      },
      aiPred: {
        modelName: aiPrediction.modelName,
        direction: aiPrediction.direction,
        directionText: aiPrediction.directionText,
        confidence: aiPrediction.confidenceScore,
        verdict: aiPrediction.verdictSummary
      },
      gapSummary: `${gapData.sentiment}${
        gapData.comparable && gapData.delta !== null
          ? ` (主观概率差 ${gapData.delta > 0 ? '+' : ''}${gapData.delta} 个百分点)`
          : ' (方向强度与概率不直接相减)'
      }`,
      status: 'pending'
    };

    setContractSaving(true);
    setContractError('');
    try {
      const saved = onSaveContract ? await onSaveContract(newContract) : null;
      if (!saved) {
        setContractError('契约未能写入服务端存证池，本次不标记为已锁定。');
        return;
      }
      setContractSaved(true);
      setSavedContractId(saved.id);
      setSavedContractNumber(saved.contractNumber || draftContractNumber);
      setSavedContractAt(saved.createdAt);
      setSavedContractHash(saved.integrityHash || await computeContractHash(JSON.stringify(saved)));
      setSavedContractFingerprint(signedFingerprint);
      setPendingContractDraft(null);
    } catch {
      setContractError('契约写入过程中网络中断，本次不标记为已锁定。');
    } finally {
      setContractSaving(false);
    }
  };

  // Active Methodology Lesson Tab
  const [activeLessonId, setActiveLessonId] = useState<string>(SUPERFORECASTING_LESSONS[0].id);

  return (
    <div className="space-y-8 font-sans">
      {/* 1. Header Banner */}
      <div className="bg-stone-950 text-stone-100 rounded-2xl p-6 sm:p-8 border-2 border-stone-900 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2 text-[#E3120B] text-xs font-serif font-bold uppercase tracking-wider">
              <Crosshair className="w-4 h-4" />
              <span>人机前瞻预测擂台</span>
            </div>
            <h3 className="text-xl sm:text-2xl font-serif font-black text-white">
              先锁命题，再下概率；到期用公开证据对账
            </h3>
            <MethodBadge
              methodId={aiPrediction.probabilityKind === 'direction_strength' ? 'local_sensitivity' : 'model_forecast'}
            />
            <p className="text-xs text-stone-400 max-w-3xl leading-relaxed">
              给出一个边界清晰、可客观证伪的命题，锁定验证日期；系统输出基线判断，你给出自己的概率，到期按公开证据结算。
            </p>
            <details className="text-[10px] text-stone-500">
              <summary className="cursor-pointer text-stone-400 hover:text-stone-200">
                与其它预测入口的分工
              </summary>
              <p className="mt-1 leading-relaxed border-l-2 border-stone-700 pl-2">
                正反方博弈 = 定性论据；身份化双向预测 = 对你个人的两条路径；本页 = 唯一支持“命题 + 概率 + 到期回测”的契约页。
              </p>
            </details>
          </div>

          <div className="flex items-center space-x-2 bg-stone-900 px-3.5 py-2 rounded-xl border border-stone-800 shrink-0">
            <Calendar className="w-4 h-4 text-amber-400" />
            <div className="text-left">
              <div className="text-[10px] text-stone-400 font-mono">约定检验基准日</div>
              <div className="text-xs font-serif font-bold text-amber-400 font-mono">
                {targetVerificationDate}
              </div>
            </div>
          </div>
        </div>

        {/* 4-Step Flow Indicator */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 text-xs font-serif">
          <div className="p-2.5 bg-stone-900/80 rounded-lg border border-stone-800 flex items-center space-x-2 text-stone-300">
            <span className="w-5 h-5 rounded-full bg-[#E3120B] text-white flex items-center justify-center font-mono font-bold text-[11px]">1</span>
            <span>用户独立立论</span>
          </div>
          <div className="p-2.5 bg-stone-900/80 rounded-lg border border-stone-800 flex items-center space-x-2 text-stone-300">
            <span className="w-5 h-5 rounded-full bg-amber-600 text-white flex items-center justify-center font-mono font-bold text-[11px]">2</span>
            <span>本地基线推演</span>
          </div>
          <div className="p-2.5 bg-stone-900/80 rounded-lg border border-stone-800 flex items-center space-x-2 text-stone-300">
            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center font-mono font-bold text-[11px]">3</span>
            <span>人机认知比对</span>
          </div>
          <div className="p-2.5 bg-stone-900/80 rounded-lg border border-stone-800 flex items-center space-x-2 text-stone-300">
            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center font-mono font-bold text-[11px]">4</span>
            <span>契约留档与回测</span>
          </div>
        </div>
      </div>

      {/* 1.5 对账核心命题 + 基线/用户概率 */}
      <div className="bg-white border-2 border-[#E3120B]/30 rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-mono font-bold text-[#E3120B] uppercase tracking-wider">
            对账核心命题 · Resolvable Proposition
          </span>
          <span className="text-[10px] font-mono text-stone-500">
            检验基准日 {targetVerificationDate} · 窗口 {horizonDays} 天
          </span>
        </div>
        <h4 className="text-base sm:text-lg font-serif font-black text-stone-950 leading-snug">
          {currentQuestionObj.question}
        </h4>
        {currentQuestionObj.resolutionCriteria && (
          <p className="text-[11px] text-stone-600 leading-relaxed">
            <b className="text-stone-800">判定依据：</b>
            {currentQuestionObj.resolutionCriteria}
          </p>
        )}
        {currentQuestionObj.evidenceSources && currentQuestionObj.evidenceSources.length > 0 && (
          <p className="text-[10px] text-stone-500 leading-relaxed">
            <b className="text-stone-700">核验来源：</b>
            {currentQuestionObj.evidenceSources.join(' · ')}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="rounded-xl border border-stone-800 bg-stone-950 text-stone-100 p-4 space-y-1">
            <div className="text-[10px] font-mono text-stone-400">系统基线 · Baseline</div>
            <div className="text-2xl font-mono font-black text-amber-400">
              {aiPrediction.probabilityKind === 'direction_strength'
                ? `${aiPrediction.confidenceScore}/100`
                : `${aiPrediction.confidenceScore}%`}
            </div>
            <div className="text-[11px] text-stone-300">{aiPrediction.directionText}</div>
            <div className="text-[9px] text-stone-500">
              {aiPrediction.probabilityKind === 'direction_strength'
                ? '方向强度指数，不是概率'
                : '模型估计概率 · 未校准'}
            </div>
          </div>
          <div className="rounded-xl border border-stone-200 bg-[#FAF8F5] p-4 space-y-1">
            <div className="text-[10px] font-mono text-stone-500">您的独立研判 · Your Forecast</div>
            <div className="text-2xl font-mono font-black text-[#E3120B]">{userConfidence}%</div>
            <div className="text-[11px] text-stone-700">
              {userDirection === 'positive'
                ? currentQuestionObj.defaultOptions.positive
                : userDirection === 'negative'
                  ? currentQuestionObj.defaultOptions.negative
                  : currentQuestionObj.defaultOptions.neutral || '中性'}
            </div>
            <div className="text-[9px] text-stone-500">在下方步骤 1 调整概率与前提</div>
          </div>
        </div>
      </div>

      {/* 2. Step 1: User Forecaster Wizard (用户独立立论) */}
      <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
        <div className="flex items-center justify-between border-b border-stone-200 pb-4">
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-1 bg-stone-900 text-white text-xs font-mono font-bold rounded">
              步骤 1 / 4
            </span>
            <h4 className="text-lg font-serif font-bold text-stone-950">
              设定预测命题与您的主观概率
            </h4>
          </div>
          <span className="text-xs text-stone-500 font-mono">立论阶段 · 严谨量化</span>
        </div>

        {/* Prediction Question Selector */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-serif font-bold text-stone-800">
              选择或自定义前瞻预测命题：
            </label>
            <div className="flex items-center space-x-2 text-xs">
              <button
                type="button"
                onClick={() => setIsCustomQuestion(false)}
                className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                  !isCustomQuestion ? 'bg-stone-900 text-white' : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                推荐深度命题
              </button>
              <button
                type="button"
                onClick={() => setIsCustomQuestion(true)}
                className={`px-2.5 py-1 rounded-md font-serif font-bold transition-all ${
                  isCustomQuestion ? 'bg-stone-900 text-white' : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                自拟命题
              </button>
            </div>
          </div>

          {!isCustomQuestion ? (
            <div className="space-y-2">
              {presetQuestions.map((q) => {
                const isSelected = q.id === selectedQuestionId;
                return (
                  <div
                    key={q.id}
                    onClick={() => setSelectedQuestionId(q.id)}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#E3120B] bg-[#FAF8F5] shadow-xs'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-mono font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                        {q.category}
                      </span>
                      <span className="font-mono text-stone-500 flex items-center space-x-1">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{q.horizonLabel}</span>
                      </span>
                    </div>
                    <h5 className="font-serif font-bold text-sm text-stone-950 mt-1">
                      {q.question}
                    </h5>
                    <div className="mt-2 text-[11px] text-stone-500 font-sans">
                      <strong className="text-stone-700">基准率：</strong>{reference.note}
                    </div>
                    {q.resolutionCriteria && (
                      <div className="mt-1 text-[11px] text-stone-500 font-sans leading-relaxed">
                        <strong className="text-stone-700">判定口径：</strong>
                        {q.resolutionCriteria}
                      </div>
                    )}
                    {q.evidenceSources && q.evidenceSources.length > 0 && (
                      <div className="mt-1 text-[10px] text-stone-400 font-sans leading-relaxed">
                        <strong className="text-stone-600">核验来源：</strong>
                        {q.evidenceSources.join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <input
              type="text"
              value={customQuestionText}
              onChange={(e) => setCustomQuestionText(e.target.value)}
              placeholder="例如：未来 60 天内，该公司是否会在公开场合宣布下调产品售价？"
              className="w-full p-3.5 bg-[#FAF8F5] border border-stone-300 rounded-xl text-xs sm:text-sm text-stone-900 font-sans focus:outline-hidden focus:border-stone-900"
            />
          )}
          {isCustomQuestion && (
            <p className="mt-2 text-[11px] text-stone-500">
              <strong className="text-stone-700">基准率：</strong>{reference.note}
            </p>
          )}
          {questionQuality.length > 0 && (
            <div
              className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                questionBlocked
                  ? 'border-red-300 bg-red-50 text-red-900'
                  : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="font-serif font-bold">
                {questionBlocked ? '命题未达可立约标准' : '命题可进一步完善'}
                <span className="ml-1 font-sans font-normal text-[10px] text-stone-500">
                  （判定规则：{QUALITY_RULE_COUNTS.hard} 条硬性 / {QUALITY_RULE_COUNTS.soft} 条建议）
                </span>
              </div>
              <ul className="mt-1 space-y-0.5 list-disc list-inside">
                {questionQuality.map((issue) => (
                  <li key={issue.code}>{issue.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Direction & Horizon Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          {/* Direction */}
          <div className="space-y-2">
            <label className="text-xs font-serif font-bold text-stone-800">
              您的明确判断方向：
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setUserDirection('positive')}
                className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                  userDirection === 'positive'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-950 shadow-xs'
                    : 'border-stone-200 hover:border-stone-300 bg-white text-stone-700'
                }`}
              >
                <div className="flex items-center space-x-1.5 font-serif font-bold text-xs">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <span>是 / 正面发生</span>
                </div>
                <div className="text-[11px] text-stone-600 mt-1 truncate">
                  {currentQuestionObj.defaultOptions.positive}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setUserDirection('negative')}
                className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                  userDirection === 'negative'
                    ? 'border-red-600 bg-red-50 text-red-950 shadow-xs'
                    : 'border-stone-200 hover:border-stone-300 bg-white text-stone-700'
                }`}
              >
                <div className="flex items-center space-x-1.5 font-serif font-bold text-xs">
                  <TrendingDown className="w-4 h-4 text-red-600" />
                  <span>否 / 负面落空</span>
                </div>
                <div className="text-[11px] text-stone-600 mt-1 truncate">
                  {currentQuestionObj.defaultOptions.negative}
                </div>
              </button>
            </div>
          </div>

          {/* Verification Horizon */}
          <div className="space-y-2">
            <label className="text-xs font-serif font-bold text-stone-800">
              约定检验时间窗口 (Horizon)：
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { days: 30, label: '30 天 (短期)' },
                { days: 90, label: '90 天 (季度)' },
                { days: 180, label: '180 天 (半年)' }
              ].map((h) => (
                <button
                  key={h.days}
                  type="button"
                  onClick={() => setHorizonDays(h.days)}
                  className={`p-2.5 rounded-xl border text-center font-serif text-xs font-bold transition-all ${
                    horizonDays === h.days
                      ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                      : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-stone-400'
                  }`}
                >
                  <div>{h.label}</div>
                </button>
              ))}
            </div>
            <div className="text-[11px] text-stone-500 font-mono">
              预计检验日期：<strong className="text-stone-900">{targetVerificationDate}</strong>
            </div>
          </div>
        </div>

        {/* User Confidence Slider */}
        <div className="bg-[#FAF8F5] p-5 rounded-xl border border-stone-300 space-y-3">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-xs font-serif font-bold text-stone-900 flex items-center space-x-1.5">
                <Sliders className="w-4 h-4 text-[#E3120B]" />
                <span>主观概率（0-100%，不是“确定程度”口号）</span>
              </span>
              <span className="text-[11px] text-stone-500">
                超级预测法则：尽量避免 0% 或 100% 绝对论，根据确凿证据给出精细刻度
              </span>
            </div>
            <div className="flex items-baseline space-x-1">
              <span className="text-2xl font-mono font-black text-[#E3120B]">
                {userConfidence}%
              </span>
            </div>
          </div>

          <input
            type="range"
            min="10"
            max="95"
            step="5"
            value={userConfidence}
            onChange={(e) => setUserConfidence(parseInt(e.target.value))}
            className="w-full h-2 bg-stone-300 rounded-lg appearance-none cursor-pointer accent-[#E3120B]"
          />

          <div className="flex items-center justify-between text-[11px] text-stone-500 font-mono">
            <span>低概率 (10%~30%)</span>
            <span>中立平衡 (50%)</span>
            <span>极高把握 (80%~95%)</span>
          </div>

          {/* AI 历史先验概率校准与偏误提醒 (Prior Calibration & Bias Warning) */}
          <div className={`p-3 rounded-lg border text-xs leading-relaxed space-y-1 transition-all ${confidenceBand.className}`}>
            <div className="flex items-center justify-between font-serif font-bold text-[11px]">
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#E3120B]" />
                <span>概率校准提示 (Prior Calibration Assist)：</span>
              </span>
              <span className="font-mono text-[10px] text-stone-500">50% = 中立先验</span>
            </div>
            <p className="font-sans">
              <strong>{confidenceBand.title}：</strong>
              {confidenceBand.text}
            </p>
          </div>
        </div>

        {/* User Core Premises & Falsifiable Line */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-serif font-bold text-stone-800">
                支撑您判断的核心前提 (Premises)：
              </label>
              <button
                type="button"
                onClick={() => {
                  const [p1, p2] = buildForecastPremises(article);
                  setUserPremise1(p1);
                  setUserPremise2(p2);
                  setUserFalsifiable(buildFalsifiableLine(article, horizonDays));
                }}
                className="text-[11px] font-serif text-red-700 hover:text-red-900 flex items-center gap-1 cursor-pointer font-bold"
              >
                <Sparkles className="w-3 h-3 text-red-600" />
                <span>✨ 一键智能提炼前提与证伪线</span>
              </button>
            </div>
            <input
              type="text"
              value={userPremise1}
              onChange={(e) => setUserPremise1(e.target.value)}
              placeholder="前提 1：技术成熟度已跨越临界点..."
              className="w-full p-2.5 bg-[#FAF8F5] border border-stone-300 rounded-lg text-xs font-sans text-stone-900 focus:outline-hidden focus:border-stone-900"
            />
            <input
              type="text"
              value={userPremise2}
              onChange={(e) => setUserPremise2(e.target.value)}
              placeholder="前提 2：政策与大厂资本开支支持..."
              className="w-full p-2.5 bg-[#FAF8F5] border border-stone-300 rounded-lg text-xs font-sans text-stone-900 focus:outline-hidden focus:border-stone-900"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-serif font-bold text-stone-800 flex items-center space-x-1">
              <Scale className="w-3.5 h-3.5 text-red-600" />
              <span>自设可证伪关键触发线 (Falsifiable Line)：</span>
            </label>
            <textarea
              rows={3}
              value={userFalsifiable}
              onChange={(e) => setUserFalsifiable(e.target.value)}
              placeholder="若发生什么具体事件，您将承认自己的判断被事实推翻？"
              className="w-full p-2.5 bg-[#FAF8F5] border border-stone-300 rounded-lg text-xs font-sans text-stone-900 leading-relaxed focus:outline-hidden focus:border-stone-900"
            />
          </div>
        </div>

        {assumptionQuality.length > 0 && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${
              assumptionBlocked
                ? 'border-red-300 bg-red-50 text-red-900'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="font-serif font-bold">
              {assumptionBlocked ? '前提/证伪线存在行业错配' : '前提/证伪线可进一步完善'}
            </div>
            <ul className="mt-1 space-y-0.5 list-disc list-inside">
              {assumptionQuality.map((issue, index) => (
                <li key={index}>{issue.message}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 3. Step 2 & 3: 本地基线推演区 (Local Baseline) */}
      <details className="group bg-stone-950 text-stone-100 rounded-2xl border-2 border-stone-900 shadow-xl">
        <summary className="flex cursor-pointer list-none flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="px-2.5 py-1 bg-[#E3120B] text-white text-xs font-mono font-bold rounded">
                步骤 2 / 4
              </span>
              <h4 className="text-lg font-serif font-bold text-white">
                本地基线推演引擎 (Local Baseline)
              </h4>
            </div>
            <p className="text-xs text-stone-400">
              默认先由本地启发式即时出结果（透明可复核）；配置 API Key 后自动升级为在线真实模型推演。
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-stone-700 px-3 py-1.5 text-[11px] font-serif font-bold text-stone-300 group-open:bg-stone-900 sm:self-auto">
            查看推演依据
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
          </span>
        </summary>

        <div className="space-y-6 border-t border-stone-800 p-6 sm:p-8">

        {/* 推演引擎选择（双轨：自动在线优先 / 本地 / 强制在线） */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-sans">
          <span className="text-stone-400 font-mono mr-1">推演引擎：</span>
          {(
            [
              { id: 'auto', label: '自动（在线优先）' },
              {
                id: 'online',
                label:
                  aiProvider === 'deepseek'
                    ? '在线模型（DeepSeek）'
                    : aiProvider === 'gemini'
                      ? '在线模型（Gemini）'
                      : '在线模型（需 Key）',
              },
              { id: 'local', label: '本地加权引擎' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              onClick={() => setEnginePreference(opt.id)}
              disabled={engineMode === 'checking'}
              className={`px-2.5 py-1 rounded-lg border font-serif font-bold transition-all disabled:opacity-50 ${
                enginePreference === opt.id
                  ? 'bg-amber-400/20 border-amber-500 text-amber-300'
                  : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <span className="ml-auto text-stone-500 font-mono hidden md:inline">
            {enginePreference === 'online'
              ? '强制在线：服务端无 Key/失败时将回落本地并提示'
              : enginePreference === 'local'
                ? '本地启发式：不发起网络请求'
                : '进入页签自动尝试在线，失败回落本地'}
          </span>
        </div>

        {enginePreference === 'online' && engineMode === 'local' && (
          <div className="flex items-center gap-2 px-3 py-2 bg-red-950/50 border border-red-700/60 rounded-lg text-[11px] text-red-300 font-sans">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              在线模型暂不可用：服务端未配置 DeepSeek / Gemini API Key，已回落本地加权引擎（透明可复核，结果仅供对照参考）。
            </span>
          </div>
        )}

        {/* Model Rationale Explainer Banner */}
        <div className="bg-stone-900/90 p-4 rounded-xl border border-stone-800 space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 text-amber-400 font-serif font-bold">
              <Sparkles className="w-4 h-4" />
              <span>当前推演口径：{aiPrediction.modelName}</span>
            </div>
            <span className="text-[10px] font-mono text-stone-500">
              {engineMode === 'online' ? '在线模型引擎 · 推演完成' : engineMode === 'checking' ? '正在请求在线引擎…' : '本地加权引擎 · 即时计算（无 Key/离线）'}
            </span>
          </div>
          <p className="text-stone-300 font-sans leading-relaxed">
            {aiPrediction.modelRationale}
          </p>
        </div>

        {/* AI Output Card */}
        <div className="bg-stone-900 p-6 rounded-xl border border-stone-800 space-y-6">
          {/* Top Score Comparison Dial */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-stone-800 pb-5">
            <div className="space-y-1">
              <span className="text-[11px] font-mono text-stone-400">对照引擎结论与方向</span>
              <div className="text-base font-serif font-bold text-white flex items-center space-x-1.5">
                {aiPrediction.direction === 'positive' ? (
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                ) : aiPrediction.direction === 'negative' ? (
                  <TrendingDown className="w-4 h-4 text-red-400" />
                ) : (
                  <Minus className="w-4 h-4 text-stone-400" />
                )}
                <span>{aiPrediction.directionText}</span>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-mono text-stone-400">
                {aiPrediction.probabilityKind === 'direction_strength' ? '方向强度指数（非概率）' : '模型估计概率（未校准）'}
              </span>
              <div className="flex items-baseline space-x-2">
                <span className="text-3xl font-mono font-black text-amber-400">
                  {aiPrediction.probabilityKind === 'direction_strength'
                    ? `${aiPrediction.confidenceScore}/100`
                    : `${aiPrediction.confidenceScore}%`}
                </span>
                {aiPrediction.probabilityKind !== 'direction_strength' && typeof aiPrediction.baseRatePercentage === 'number' && (
                  <span className="text-xs text-stone-400">
                    (模型先验 {aiPrediction.baseRatePercentage}%，未校准)
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-mono text-stone-400">推演状态</span>
              <div
                className={`text-xs font-serif font-bold flex items-center space-x-1 pt-1.5 ${
                  engineMode === 'checking' ? 'text-amber-400' : 'text-emerald-400'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {engineMode === 'online'
                    ? '在线模型引擎 · 推演完成'
                    : engineMode === 'checking'
                      ? '正在请求在线引擎…'
                      : '本地加权引擎 · 即时计算'}
                </span>
              </div>
            </div>
          </div>

          {/* AI 3-Step Deduction Chain */}
          <div className="space-y-3">
            <div className="text-xs font-mono text-stone-400 uppercase tracking-wider flex items-center space-x-1.5">
              <Layers className="w-4 h-4 text-stone-400" />
              <span>{engineMode === 'online' ? '在线推演链条' : '本地推演链条'} (Deduction Chain)</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {aiPrediction.causalLogicChain.map((chain, idx) => (
                <div
                  key={idx}
                  className="p-3.5 bg-stone-950 rounded-xl border border-stone-800 space-y-1"
                >
                  <span className="text-[11px] font-mono font-bold text-amber-400">
                    {chain.step}
                  </span>
                  <p className="text-xs text-stone-300 font-sans leading-relaxed">
                    {chain.deduction}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* DeepSeek reasoner 思考链（可选展示） */}
          {aiPrediction.thinkingTrace && (
            <details className="bg-stone-950 border border-blue-900/50 rounded-xl p-3 text-xs font-mono text-blue-200/80">
              <summary className="cursor-pointer text-blue-300 font-bold">
                查看在线模型思考链（reasoning_content）
              </summary>
              <pre className="mt-2 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto text-[11px]">
                {aiPrediction.thinkingTrace}
              </pre>
            </details>
          )}

          {/* AI Counter-Intuitive Blindspot Alert */}
          <div className="p-4 bg-amber-950/40 border-2 border-amber-600/60 rounded-xl space-y-1.5">
            <div className="flex items-center space-x-1.5 text-xs font-serif font-bold text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              <span>系统自检与概念修正</span>
            </div>
            <p className="text-xs text-amber-100/90 font-sans leading-relaxed">
              {normalizeBlindspotText(aiPrediction.counterIntuitiveBlindspot)}
            </p>
          </div>
        </div>
        </div>
      </details>

      {/* 4. Step 3: Side-by-Side Cognitive Gap Matrix (人机认知鸿沟比对) */}
      <details className="group bg-white border-2 border-stone-800 rounded-2xl shadow-sm">
        <summary className="flex cursor-pointer list-none flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-1 bg-stone-900 text-white text-xs font-mono font-bold rounded">
              步骤 3 / 4
            </span>
            <h4 className="text-lg font-serif font-bold text-stone-950">
              人机认知鸿沟比对与分歧诊断 (Cognitive Gap Matrix)
            </h4>
          </div>
          <span className="flex shrink-0 items-center gap-2">
            <span className="rounded bg-amber-100 px-2.5 py-1 text-xs font-mono font-bold text-amber-900">
              {gapData.sentiment}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-[11px] font-serif font-bold text-stone-600 group-open:bg-stone-100">
              查看差异诊断
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
            </span>
          </span>
        </summary>

        <div className="space-y-6 border-t border-stone-200 p-6 sm:p-8">

        {/* 人机观点冲突横幅 */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-stretch">
          <div className="rounded-xl border-2 border-[#E3120B]/30 bg-red-50/60 p-3">
            <div className="text-[10px] font-mono text-stone-500">您的判断</div>
            <div className="text-lg font-mono font-black text-[#E3120B]">{userConfidence}%</div>
            <div className="text-[11px] text-stone-700 leading-relaxed">
              {userDirection === 'positive'
                ? currentQuestionObj.defaultOptions.positive
                : userDirection === 'negative'
                  ? currentQuestionObj.defaultOptions.negative
                  : currentQuestionObj.defaultOptions.neutral || '中性'}
            </div>
            <div className="text-[9px] font-mono text-stone-500">
              兑现概率 {gapData.userPositiveProb}%
            </div>
          </div>
          <div className="flex flex-col items-center justify-center px-2">
            <div className="text-[10px] font-mono text-stone-400">VS</div>
            <div className="text-xs font-mono font-bold text-amber-700">
              {gapData.comparable && gapData.delta !== null
                ? `Δ ${Math.abs(gapData.delta)}%`
                : '方向强度不可直接相减'}
            </div>
          </div>
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50/60 p-3">
            <div className="text-[10px] font-mono text-stone-500">AI 推演</div>
            <div className="text-lg font-mono font-black text-amber-700">
              {aiPrediction.probabilityKind === 'direction_strength'
                ? `${aiPrediction.confidenceScore}/100`
                : `${gapData.aiPositiveProb}%`}
            </div>
            <div className="text-[11px] text-stone-700 leading-relaxed">{aiPrediction.directionText}</div>
            {aiPrediction.probabilityKind !== 'direction_strength' && (
              <div className="text-[9px] font-mono text-stone-500">
                原始判断 {aiPrediction.confidenceScore}% · 折算兑现概率 {gapData.aiPositiveProb}%
              </div>
            )}
          </div>
        </div>
        <p className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-[11px] text-stone-700 leading-relaxed">
          <b>认知冲突焦点：</b>
          {gapData.diagnosis}
        </p>

        {/* 统一概率坐标轴：正面兑现概率 */}
        <div className="bg-[#FAF8F5] p-5 rounded-xl border border-stone-300 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-serif font-bold text-stone-900">
              统一坐标轴：正面兑现概率（事件发生）
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-mono font-bold ${
                gapData.directionConflict
                  ? 'bg-red-100 text-red-700 border border-red-300'
                  : gapData.delta !== null && Math.abs(gapData.delta) > 10
                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              }`}
            >
              {gapData.sentiment}
              {gapData.delta !== null ? ` · Δ${gapData.delta > 0 ? '+' : ''}${gapData.delta}%` : ''}
            </span>
          </div>

          {gapData.comparable ? (
            <>
              <div className="relative h-20 pt-5">
                <div className="absolute inset-x-0 top-10 h-3 bg-stone-200 rounded-full" />
                <div className="absolute left-1/2 top-8 h-7 w-px bg-stone-400" />
                <div
                  className="absolute -translate-x-1/2 text-center"
                  style={{ left: `${gapData.userPositiveProb}%` }}
                >
                  <div className="text-[10px] font-mono font-bold text-[#E3120B]">
                    {gapData.userPositiveProb}%
                  </div>
                  <div className="w-3.5 h-3.5 rounded-full bg-[#E3120B] border-2 border-white shadow mx-auto" />
                  <div className="text-[9px] text-stone-500 whitespace-nowrap">您的兑现概率</div>
                </div>
                <div
                  className="absolute -translate-x-1/2 text-center"
                  style={{ left: `${gapData.aiPositiveProb}%` }}
                >
                  <div className="text-[10px] font-mono font-bold text-amber-700">
                    {gapData.aiPositiveProb}%
                  </div>
                  <div className="w-3.5 h-3.5 rounded-full bg-amber-500 border-2 border-white shadow mx-auto" />
                  <div className="text-[9px] text-stone-500 whitespace-nowrap">模型兑现概率</div>
                </div>
              </div>
              <div className="flex justify-between text-[10px] font-mono text-stone-400">
                <span>0% 确定不发生</span>
                <span>50% 中立</span>
                <span>100% 确定发生</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-[#E3120B]/20 bg-red-50/50 px-3 py-2 leading-relaxed">
                  <b className="text-[#E3120B]">您的原始判断：</b>
                  {userConfidence}%{' '}
                  {userDirection === 'positive'
                    ? currentQuestionObj.defaultOptions.positive
                    : userDirection === 'negative'
                      ? currentQuestionObj.defaultOptions.negative
                      : '中性'}
                </div>
                <div className="rounded-lg border border-amber-300 bg-amber-50/50 px-3 py-2 leading-relaxed">
                  <b className="text-amber-700">模型原始判断：</b>
                  {aiPrediction.confidenceScore}% {aiPrediction.directionText}
                  {aiPrediction.direction === 'negative' && (
                    <span className="text-stone-500">（折算兑现概率 {gapData.aiPositiveProb}%）</span>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-[11px] text-stone-600 leading-relaxed">
              本地引擎输出的是方向强度指数，不是概率，无法与您的主观概率放在同一坐标轴上。方向对照：您{' '}
              {userDirection === 'positive' ? '正面' : userDirection === 'negative' ? '负面' : '中性'} vs 引擎{' '}
              {aiPrediction.direction === 'positive' ? '正面' : aiPrediction.direction === 'negative' ? '负面' : '中性'}。
            </div>
          )}

          {/* Diagnosis verdict */}
          <div className="p-3.5 bg-white rounded-lg border border-stone-200 text-xs text-stone-800 font-sans leading-relaxed space-y-1">
            <div className="font-serif font-bold text-stone-950 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#E3120B]" />
              <span>分歧归因 (Root Cause Attribution)：</span>
            </div>
            <p className="text-stone-700">{gapData.diagnosis}</p>
          </div>
        </div>

        {/* Side by Side Premise Comparison */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
            <div className="text-xs font-serif font-bold text-stone-900 border-b border-stone-200 pb-2 flex items-center justify-between">
              <span>您的立论支柱 (User View)</span>
              <span className="text-[10px] font-mono text-stone-500">内部视角</span>
            </div>
            <ul className="text-xs text-stone-700 space-y-1.5 list-disc list-inside">
              <li>{displayPremises[0] || '主要看重技术突破速度'}</li>
              <li>{displayPremises[1] || '看重下游市场资本投入'}</li>
              <li className="text-stone-500 break-words">自设证伪线：{displayFalsifiable}</li>
            </ul>
          </div>

          <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
            <div className="text-xs font-serif font-bold text-stone-900 border-b border-stone-200 pb-2 flex items-center justify-between">
              <span>对照引擎的推算支柱（启发式）</span>
              <span className="text-[10px] font-mono text-stone-500">外部视角 + 本地基线</span>
            </div>
            <ul className="text-xs text-stone-700 space-y-1.5 list-disc list-inside">
              <li>
                {typeof aiPrediction.baseRatePercentage === 'number'
                  ? `模型先验估计 ${aiPrediction.baseRatePercentage}%（未接入本地历史样本校准）`
                  : '未提供可核验的历史基准率，本地引擎只输出方向强度'}
              </li>
              <li className="break-words">{normalizeBlindspotText(aiPrediction.counterIntuitiveBlindspot)}</li>
              <li className="text-stone-500 break-words">
                证伪触发：{aiPrediction.falsifiableTriggers.slice(0, 2).join('；') || '未提供'}
              </li>
            </ul>
          </div>
        </div>
        </div>
      </details>

      {/* 5. Superforecasting Methodology Academy (超级预测方法论研习课堂) */}
      <details className="group bg-[#FAF8F5] border-2 border-stone-800 rounded-2xl shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-6 py-4 sm:px-8">
          <span className="flex min-w-0 items-center space-x-2">
          <BookOpen className="w-5 h-5 text-amber-700" />
          <span className="min-w-0">
            <h4 className="text-sm sm:text-base font-serif font-bold text-stone-950">
              方法课堂：怎样把预测写得更可验证
            </h4>
            <p className="mt-0.5 text-xs text-stone-600">
              按需查看概率校准、证伪和复盘方法。
            </p>
          </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-[11px] font-serif font-bold text-stone-600 group-open:bg-white">
            展开
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
          </span>
        </summary>

        <div className="space-y-6 border-t border-stone-300 p-6 sm:p-8">

        {/* Lesson Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {SUPERFORECASTING_LESSONS.map((lesson) => {
            const isActive = lesson.id === activeLessonId;
            return (
              <button
                key={lesson.id}
                onClick={() => setActiveLessonId(lesson.id)}
                className={`p-3 rounded-xl border text-left transition-all ${
                  isActive
                    ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                    : 'bg-white text-stone-700 border-stone-300 hover:border-stone-400'
                }`}
              >
                <div className="text-[10px] font-mono opacity-80 truncate">{lesson.authorOrOrigin}</div>
                <div className="text-xs font-serif font-bold mt-0.5">{lesson.title}</div>
              </button>
            );
          })}
        </div>

        {/* Active Lesson Content */}
        {(() => {
          const lesson = SUPERFORECASTING_LESSONS.find(l => l.id === activeLessonId) || SUPERFORECASTING_LESSONS[0];
          return (
            <div className="bg-white p-5 rounded-xl border border-stone-300 space-y-3">
              <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                <span className="text-sm font-serif font-bold text-stone-950">
                  {lesson.title}
                </span>
                <span className="text-xs font-mono text-stone-500">
                  {lesson.authorOrOrigin}
                </span>
              </div>

              <div className="text-xs text-stone-700 space-y-2 font-sans leading-relaxed">
                <p>
                  <strong className="text-stone-900 font-serif">【核心原则】：</strong>
                  {lesson.principle}
                </p>
                <p>
                  <strong className="text-stone-900 font-serif">【认知逻辑】：</strong>
                  {lesson.explanation}
                </p>
              </div>

              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-950 space-y-1">
                <strong className="font-serif font-bold flex items-center space-x-1">
                  <Award className="w-3.5 h-3.5 text-red-600" />
                  <span>实战刻意练习指引：</span>
                </strong>
                <p className="font-sans leading-relaxed">
                  {lesson.actionablePractice}
                </p>
              </div>
            </div>
          );
        })()}
        </div>
      </details>

      {/* 6. Step 4: Sign Contract & Verification Archiving (签订预测检验契约) */}
      <div className="bg-stone-900 text-stone-100 rounded-2xl p-6 sm:p-8 border-2 border-stone-950 shadow-md space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="px-2.5 py-1 bg-emerald-600 text-white text-xs font-mono font-bold rounded">
                步骤 4 / 4
              </span>
              <h4 className="text-lg font-serif font-bold text-white">
                签订预测验证契约 (Seal Forecast Contract)
              </h4>
            </div>
            <p className="text-xs text-stone-400">
              锁定今日人机预测数据，系统将在约定到期日（{targetVerificationDate}）在「做判断 → 预测」触发回测裁决。
            </p>
          </div>

          <div className="shrink-0">
            {contractSaved ? (
              <div className="flex items-center space-x-2 text-xs font-serif font-bold text-emerald-400 bg-emerald-950/80 px-4 py-2.5 rounded-xl border border-emerald-700">
                <FileCheck className="w-4 h-4" />
                <span>契约已锁入存证池</span>
              </div>
            ) : (
              <button
                onClick={() => void handleSignContract()}
                disabled={contractSaving || questionBlocked || assumptionBlocked || !signChecklist.ready}
                title={
                  questionBlocked
                    ? `命题未达可立约标准：${questionQuality
                        .filter((issue) => issue.severity === 'hard')
                        .map((issue) => issue.message)
                        .join('；')}`
                    : assumptionBlocked
                      ? '前提/证伪线存在行业错配，请先修改'
                      : !signChecklist.ready
                        ? `起飞前检查单未过：${signChecklist.requiredFails
                            .map((item) => item.label)
                            .join('、')}`
                        : undefined
                }
                className="px-5 py-2.5 bg-[#E3120B] hover:bg-red-700 disabled:opacity-50 text-white text-xs font-serif font-bold rounded-xl flex items-center space-x-2 shadow-sm transition-all"
              >
                <Lock className="w-4 h-4" />
                <span>{contractSaving ? '正在写入存证池…' : '确认并签订预测验证契约'}</span>
              </button>
            )}
          </div>
        </div>
        {contractError && (
          <div className="text-xs text-red-300 bg-red-950/50 border border-red-800 rounded-lg px-3 py-2">
            {contractError}
          </div>
        )}

        <ContractChecklistCard
          question={normalizePredictionQuestion(currentQuestionObj.question)}
          falsifiable={displayFalsifiable}
          resolutionCriteria={
            currentQuestionObj.yesCriteria ||
            currentQuestionObj.resolutionCriteria ||
            displayFalsifiable
          }
          premises={displayPremises.filter(Boolean)}
          confidence={userConfidence}
          targetVerificationDate={targetVerificationDate}
        />

        {/* Contract Preview Card */}
        <div className="bg-stone-950 p-5 rounded-xl border-2 border-amber-600/40 space-y-4 text-xs">
          {/* 存证头 */}
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-800 pb-3">
            <div>
              <div className="text-[10px] font-mono text-stone-500">不可撤销预测验证契约 · 立项存证</div>
              <div className="text-sm font-serif font-black text-amber-300 tracking-wide">
                {savedContractNumber || draftContractNumber}
              </div>
            </div>
            <div className="text-right text-[10px] font-mono text-stone-500 space-y-0.5">
              <div>签发时间：{savedContractAt ? new Date(savedContractAt).toLocaleString('zh-CN') : '待签发'}</div>
              <div>
                存证指纹：
                {contractSaved
                  ? savedContractHash
                    ? `${savedContractHash.slice(0, 16)}…`
                    : '已写入'
                  : '待签名'}
              </div>
            </div>
          </div>

          {/* 裁决命题：完整展示，不截断 */}
          <div className="space-y-1">
            <div className="text-[10px] font-mono text-stone-500">裁决命题</div>
            <div className="text-sm font-serif font-bold text-stone-100 leading-relaxed whitespace-pre-wrap break-words">
              {normalizePredictionQuestion(currentQuestionObj.question)}
            </div>
          </div>

          {/* 人机立论 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg border border-[#E3120B]/40 bg-red-950/30 p-3 space-y-1">
              <div className="text-[10px] font-mono text-stone-400">您的立论 · 内部视角</div>
              <div className="text-sm font-serif font-bold text-[#E3120B]">
                {userDirection === 'positive' ? '是 / 发生' : userDirection === 'negative' ? '否 / 未发生' : '中性'}
                {' '}· 主观胜率 {userConfidence}%
              </div>
              <div className="text-[10px] text-stone-400">
                兑现概率 {gapData.userPositiveProb}%
              </div>
            </div>
            <div className="rounded-lg border border-amber-600/40 bg-amber-950/20 p-3 space-y-1">
              <div className="text-[10px] font-mono text-stone-400">对照引擎 · 外部视角</div>
              <div className="text-sm font-serif font-bold text-amber-300">
                {aiPrediction.direction === 'positive'
                  ? '是 / 发生'
                  : aiPrediction.direction === 'negative'
                    ? '否 / 落空'
                    : '方向不明'}
                {' '}·{' '}
                {aiPrediction.probabilityKind === 'direction_strength'
                  ? `${aiPrediction.confidenceScore}/100 方向强度`
                  : `模型胜率 ${aiPrediction.confidenceScore}%`}
              </div>
              {aiPrediction.probabilityKind !== 'direction_strength' && (
                <div className="text-[10px] text-stone-400">
                  折算兑现概率 {gapData.aiPositiveProb}%
                </div>
              )}
            </div>
          </div>

          {/* 仲裁条款 */}
          <div className="rounded-lg border border-stone-700 bg-stone-900/60 p-3 space-y-1.5">
            <div className="text-[10px] font-mono font-bold text-emerald-300">
              ⚖️ 仲裁与裁决标准 (Resolution Oracle)
            </div>
            <div className="text-[11px] text-stone-300 leading-relaxed">
              <b className="text-emerald-300">判定为「是」：</b>
              {currentQuestionObj.yesCriteria ||
                currentQuestionObj.resolutionCriteria ||
                displayFalsifiable}
            </div>
            <div className="text-[11px] text-stone-300 leading-relaxed">
              <b className="text-rose-300">判定为「否」：</b>
              {currentQuestionObj.noCriteria ||
                '官方明确否认、项目取消，或至到期日仍无官方背书 / 未满足上述“是”的条件。'}
            </div>
            <div className="text-[10px] text-stone-500 leading-relaxed">
              <b className="text-stone-400">核验来源：</b>
              {(currentQuestionObj.evidenceSources && currentQuestionObj.evidenceSources.length > 0
                ? currentQuestionObj.evidenceSources
                : ['官方公告/声明', 'Tier 1 媒体独立报道']
              ).join(' · ')}
            </div>
          </div>

          {/* 结算考评 */}
          <div className="rounded-lg border border-stone-700 bg-stone-900/60 p-3 space-y-1">
            <div className="text-[10px] font-mono font-bold text-amber-300">🏆 结算考评</div>
            <div className="text-[11px] text-stone-300 leading-relaxed">
              Brier Score = (预测概率 − 实际结果)²；命中 = 1，未命中 = 0；目标值 &lt; 0.15。
              成绩计入「超级预测家天梯校准档案」。
            </div>
          </div>

          {/* 签名与检验日 */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-stone-500 border-t border-stone-800 pt-2">
            <span>👤 用户签名：当前账号 / 本地立约人</span>
            <span>🤖 模型签名：{aiPrediction.modelName}</span>
            <span>约定检验日：{targetVerificationDate}（T+{horizonDays} 天）</span>
          </div>
        </div>

        {contractSaved && onNavigateToMyFocus && (
          <div className="flex items-center justify-between pt-2 border-t border-stone-800 text-xs text-stone-400">
            <span>
              契约编号：{savedContractNumber || savedContractId}
              {savedContractHash ? ` · 指纹：${savedContractHash.slice(0, 12)}…` : ''}
            </span>
            <button
              onClick={onNavigateToMyFocus}
              className="text-amber-400 hover:text-white font-serif font-bold flex items-center space-x-1 transition-colors"
            >
              <span>前往「做判断 → 预测」查看所有追踪与回测档案</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
