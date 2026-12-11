import { apiFetch } from './apiClient';
import type { PostmortemRecord, PostmortemStage } from './postmortem';

/** 判错复盘的服务端接口：只对双人确认的错判契约开放，一条契约写一次、不可修改。 */

export async function fetchPostmortems(): Promise<PostmortemRecord[] | null> {
  try {
    const response = await apiFetch('/api/postmortems');
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.records) ? (data.records as PostmortemRecord[]) : [];
  } catch {
    return null;
  }
}

export type PostmortemResult =
  | { ok: true }
  | { ok: false; reason: 'already_recorded' | 'invalid' | 'offline' | 'other' };

export async function submitPostmortem(draft: {
  contractId: string;
  stages: PostmortemStage[];
  note?: string;
}): Promise<PostmortemResult> {
  try {
    const response = await apiFetch('/api/postmortems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    });
    if (response.ok) return { ok: true };
    const payload = await response.json().catch(() => null);
    const error = String(payload?.error || '');
    if (error.includes('already_recorded')) return { ok: false, reason: 'already_recorded' };
    if (error.includes('invalid')) return { ok: false, reason: 'invalid' };
    return { ok: false, reason: 'other' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}
