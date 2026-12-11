import { useState } from 'react';
import type { ServerSettings } from '../adminTypes';
import { apiFetch } from '../../../utils/apiClient';

export type ShowToast = (type: 'success' | 'error' | 'info', text: string) => void;

/** 全局 AI 密钥与模型表单。 */
export function useAdminKeys() {
  const [aiChoice, setAiChoice] = useState<'auto' | 'gemini' | 'deepseek'>('auto');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [deepseekKeyInput, setDeepseekKeyInput] = useState('');
  const [deepseekBaseUrlInput, setDeepseekBaseUrlInput] = useState('https://api.deepseek.com');
  const [geminiModelInput, setGeminiModelInput] = useState('gemini-2.5-flash');
  const [deepseekModelInput, setDeepseekModelInput] = useState('deepseek-chat');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showDeepseekKey, setShowDeepseekKey] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const hydrateFromSettings = (setts: ServerSettings) => {
    setAiChoice(setts.ai?.choice || 'auto');
    setDeepseekBaseUrlInput(setts.ai?.deepseekBaseUrl || 'https://api.deepseek.com');
    setGeminiModelInput(setts.ai?.geminiModel || 'gemini-2.5-flash');
    setDeepseekModelInput(setts.ai?.deepseekModel || 'deepseek-chat');
  };

  const buildSavePayload = () => {
    const payload: Record<string, unknown> = {
      aiChoice,
      geminiModel: geminiModelInput,
      deepseekModel: deepseekModelInput,
      deepseekBaseUrl: deepseekBaseUrlInput,
    };
    if (geminiKeyInput.trim()) payload.geminiApiKey = geminiKeyInput.trim();
    if (deepseekKeyInput.trim()) payload.deepseekApiKey = deepseekKeyInput.trim();
    return payload;
  };

  const clearKeyInputs = () => {
    setGeminiKeyInput('');
    setDeepseekKeyInput('');
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/health');
      if (!res.ok) {
        setTestResult({
          ok: false,
          message: `健康检查失败（HTTP ${res.status}）。请确认服务已启动且当前账号有权访问 /api/health。`,
        });
        return;
      }
      const data = await res.json();
      const gemini = Boolean(data?.ai?.gemini);
      const deepseek = Boolean(data?.ai?.deepseek);
      const provider = String(data?.ai?.provider || 'none');
      if (data.hasApiKey || gemini || deepseek) {
        setTestResult({
          ok: true,
          message: `诊断完成：Gemini ${gemini ? '就绪' : '未配置'} · DeepSeek ${deepseek ? '就绪' : '未配置'} · 当前调度 ${provider}。此为密钥就绪检查，不是计费/配额实测。`,
        });
      } else {
        setTestResult({
          ok: false,
          message: '诊断完成：未检测到可用 API 密钥。请填写 Gemini 或 DeepSeek Key 并保存后再测。',
        });
      }
    } catch (e: any) {
      setTestResult({ ok: false, message: `诊断测试异常: ${e?.message || e}` });
    } finally {
      setTestingAi(false);
    }
  };

  return {
    aiChoice,
    setAiChoice,
    geminiKeyInput,
    setGeminiKeyInput,
    deepseekKeyInput,
    setDeepseekKeyInput,
    deepseekBaseUrlInput,
    setDeepseekBaseUrlInput,
    geminiModelInput,
    setGeminiModelInput,
    deepseekModelInput,
    setDeepseekModelInput,
    showGeminiKey,
    setShowGeminiKey,
    showDeepseekKey,
    setShowDeepseekKey,
    testingAi,
    testResult,
    hydrateFromSettings,
    buildSavePayload,
    clearKeyInputs,
    handleTestAi,
  };
}
