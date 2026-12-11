/**
 * 统一 API 客户端。
 *
 * 所有 `/api/*` 请求都应走 `apiFetch`：它把「游客深度额度用尽 / 需改密」
 * 以及显式要求弹窗的 401/403 广播为 `jianwei:auth-required` 事件。
 *
 * 背景轮询（trend-comparison、preferences、regions、activity/log、timeline、
 * sentiment、syndication、archive 等）的 registration_required 默认静默，
 * 避免首页加载就弹出全屏「注册申请」。需要弹窗的显式动作传 authPrompt:true。
 */

export const AUTH_REQUIRED_EVENT = 'jianwei:auth-required';

/** 始终弹出鉴权门的错误码（显式用户动作失败）。 */
const ALWAYS_PROMPT_ERRORS = new Set([
  'guest_deep_read_limit',
  'guest_deep_read_ip_limit',
  'password_change_required',
]);

/** 仅在调用方声明 authPrompt 时才弹窗。 */
const OPT_IN_PROMPT_ERRORS = new Set([
  'registration_required',
]);

export type ApiFetchInit = RequestInit & {
  /** true：registration_required 也弹注册门；默认 false（背景失败静默）。 */
  authPrompt?: boolean;
};

/** 统一的 /api 请求入口：携带会话 Cookie，并把鉴权失效信号广播为事件。 */
export async function apiFetch(input: RequestInfo | URL, init?: ApiFetchInit): Promise<Response> {
  const { authPrompt = false, ...fetchInit } = init || {};
  const response = await fetch(input, { credentials: 'same-origin', ...fetchInit });
  if (response.status === 401 || response.status === 403) {
    response
      .clone()
      .json()
      .then((payload: any) => {
        const error = String(payload?.error || '');
        const shouldPrompt =
          ALWAYS_PROMPT_ERRORS.has(error) || (authPrompt && OPT_IN_PROMPT_ERRORS.has(error));
        if (shouldPrompt) {
          window.dispatchEvent(
            new CustomEvent(AUTH_REQUIRED_EVENT, {
              detail: { error, message: payload.message || '' },
            })
          );
        }
      })
      .catch(() => undefined);
  }
  return response;
}
