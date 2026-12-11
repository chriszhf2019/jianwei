import React, { useState } from 'react';
import { CheckCircle2, Loader2, MessageSquareWarning, X } from 'lucide-react';
import { apiFetch } from '../utils/apiClient';

type FeedbackKind = 'category_correction' | 'watch_alias';

interface FeedbackCorrectionFormProps {
  kind: FeedbackKind;
  targetType: string;
  targetId: string;
  /** 当前被质疑的值（当前分类 / 当前监控词） */
  fromValue?: string;
  /** 分类纠偏的目标分类选项 */
  options?: string[];
  buttonLabel: string;
  notePlaceholder?: string;
  payload?: Record<string, unknown>;
}

/**
 * 纠偏反馈入口：只收集供人工复核。
 * 提交成功后如实提示「不会即时改变线上结果」，避免用户误以为已经生效。
 */
export const FeedbackCorrectionForm: React.FC<FeedbackCorrectionFormProps> = ({
  kind,
  targetType,
  targetId,
  fromValue,
  options,
  buttonLabel,
  notePlaceholder = '请说明具体哪里不对，便于人工复核。',
  payload,
}) => {
  const [open, setOpen] = useState(false);
  const [toValue, setToValue] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const close = () => {
    setOpen(false);
    setStatus('idle');
    setMessage('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (status === 'sending') return;
    setStatus('sending');
    setMessage('');
    try {
      const response = await apiFetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        authPrompt: true,
        body: JSON.stringify({
          kind,
          targetType,
          targetId,
          fromValue,
          toValue: toValue || undefined,
          note: note.trim() || undefined,
          payload,
        }),
      });
      const data: any = await response.json().catch(() => ({}));
      if (response.ok && data?.ok) {
        setStatus('ok');
        setMessage(String(data.message || '反馈已提交，供人工复核；不会即时改变线上结果。'));
        setNote('');
        setToValue('');
      } else {
        setStatus('error');
        setMessage(String(data?.message || data?.error || '提交失败，请稍后重试。'));
      }
    } catch {
      setStatus('error');
      setMessage('网络异常，反馈未提交。');
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] text-stone-500 hover:border-stone-500 hover:text-stone-800 transition-colors"
        title="只收集供人工复核，不会即时改变线上结果"
      >
        <MessageSquareWarning className="h-3 w-3" />
        {buttonLabel}
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="mt-2 w-full rounded-lg border border-amber-300 bg-amber-50/80 p-2.5 space-y-2 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-serif font-bold text-amber-900">
          {kind === 'category_correction' ? '反馈分类有误' : '反馈别名匹配有误'}
        </span>
        <button type="button" onClick={close} className="p-0.5 text-amber-800 hover:text-amber-950" title="收起">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {options && options.length > 0 && (
        <label className="block space-y-1">
          <span className="text-amber-900/80">你认为正确的分类</span>
          <select
            value={toValue}
            onChange={(event) => setToValue(event.target.value)}
            className="w-full rounded border border-amber-300 bg-white px-2 py-1 text-[11px]"
            required
          >
            <option value="">请选择</option>
            {options.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
      )}

      <label className="block space-y-1">
        <span className="text-amber-900/80">补充说明</span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={2}
          required={kind === 'watch_alias'}
          placeholder={notePlaceholder}
          className="w-full resize-y rounded border border-amber-300 bg-white px-2 py-1 text-[11px]"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={status === 'sending' || status === 'ok'}
          className="inline-flex items-center gap-1 rounded bg-stone-900 px-2 py-1 text-[10px] font-bold text-white hover:bg-[#E3120B] disabled:opacity-50"
        >
          {status === 'sending' ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
          提交反馈
        </button>
        <span className="text-[10px] text-amber-900/70">仅收集供人工复核，不即时改变线上结果</span>
      </div>

      {message && (
        <p className={`text-[10px] leading-relaxed ${status === 'ok' ? 'text-emerald-800' : 'text-rose-700'}`}>
          {message}
        </p>
      )}
    </form>
  );
};
