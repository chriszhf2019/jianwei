import {
  listDueWechatSubscriptions,
  markWechatSubscriptionError,
  markWechatSubscriptionSent,
  type WechatSubscription,
} from './database/wechat';
import { NO_PERSIST } from './settings';

const WECHAT_API = 'https://api.weixin.qq.com';
let accessTokenCache: { token: string; expiresAt: number } | null = null;
let schedulerStarted = false;

export function wechatReminderConfig() {
  const appId = String(process.env.WECHAT_APP_ID || '').trim();
  const appSecret = String(process.env.WECHAT_APP_SECRET || '').trim();
  const templateId = String(process.env.WECHAT_DECISION_TEMPLATE_ID || '').trim();
  return {
    appId,
    appSecret,
    templateId,
    configured: Boolean(appId && appSecret && templateId),
    miniprogramState: String(process.env.WECHAT_MINIPROGRAM_STATE || 'formal'),
  };
}

async function wechatJson(url: string, init?: RequestInit): Promise<any> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (typeof data?.errcode === 'number' && data.errcode !== 0)) {
    throw new Error(
      data?.errmsg || `wechat_request_failed_${response.status}`
    );
  }
  return data;
}

export async function exchangeWechatLoginCode(code: string): Promise<{ openid: string; sessionKey?: string }> {
  const config = wechatReminderConfig();
  if (!config.appId || !config.appSecret) {
    throw new Error('wechat_not_configured');
  }
  const params = new URLSearchParams({
    appid: config.appId,
    secret: config.appSecret,
    js_code: code,
    grant_type: 'authorization_code',
  });
  const data = await wechatJson(`${WECHAT_API}/sns/jscode2session?${params.toString()}`);
  if (!data?.openid) throw new Error('wechat_openid_missing');
  return { openid: String(data.openid), sessionKey: data.session_key };
}

async function getWechatAccessToken(): Promise<string> {
  if (accessTokenCache && accessTokenCache.expiresAt > Date.now() + 60_000) {
    return accessTokenCache.token;
  }
  const config = wechatReminderConfig();
  if (!config.appId || !config.appSecret) throw new Error('wechat_not_configured');
  const params = new URLSearchParams({
    grant_type: 'client_credential',
    appid: config.appId,
    secret: config.appSecret,
  });
  const data = await wechatJson(`${WECHAT_API}/cgi-bin/token?${params.toString()}`);
  if (!data?.access_token) throw new Error('wechat_access_token_missing');
  accessTokenCache = {
    token: String(data.access_token),
    expiresAt: Date.now() + Math.max(60, Number(data.expires_in || 7200) - 120) * 1000,
  };
  return accessTokenCache.token;
}

function clampThing(value: string, maxLength = 20): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length <= maxLength ? text : `${text.slice(0, Math.max(1, maxLength - 1))}…`;
}

function reminderTemplateData(subscription: WechatSubscription): Record<string, { value: string }> {
  const titleKey = String(process.env.WECHAT_TEMPLATE_TITLE_KEY || 'thing1');
  const timeKey = String(process.env.WECHAT_TEMPLATE_TIME_KEY || 'time2');
  const noteKey = String(process.env.WECHAT_TEMPLATE_NOTE_KEY || 'thing3');
  const dueTime = new Date(subscription.dueAt).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const isContract = subscription.decisionId.startsWith('contract:');
  return {
    [titleKey]: { value: clampThing(subscription.title) },
    [timeKey]: { value: dueTime },
    [noteKey]: { value: isContract ? '预测契约已到验证日，点击回测' : '决策包已到复盘日期，点击查看最新进展' },
  };
}

async function sendWechatReminder(subscription: WechatSubscription): Promise<void> {
  const config = wechatReminderConfig();
  if (!config.configured) throw new Error('wechat_not_configured');
  const accessToken = await getWechatAccessToken();
  await wechatJson(
    `${WECHAT_API}/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        touser: subscription.openid,
        template_id: config.templateId,
        page: subscription.decisionId.startsWith('contract:')
          ? 'pages/webview/webview?target=my_focus&section=contracts'
          : 'pages/webview/webview?target=my_focus',
        miniprogram_state: config.miniprogramState,
        lang: 'zh_CN',
        data: reminderTemplateData(subscription),
      }),
    }
  );
}

export async function runDueWechatReminders(now = new Date()): Promise<{
  scanned: number;
  sent: number;
  failed: number;
}> {
  if (NO_PERSIST || !wechatReminderConfig().configured) {
    return { scanned: 0, sent: 0, failed: 0 };
  }
  const due = listDueWechatSubscriptions(now.toISOString(), 20);
  let sent = 0;
  let failed = 0;
  for (const subscription of due) {
    if (Date.parse(subscription.dueAt) < now.getTime() - 7 * 24 * 60 * 60 * 1000) {
      markWechatSubscriptionError(subscription.id, 'reminder_expired');
      failed += 1;
      continue;
    }
    try {
      await sendWechatReminder(subscription);
      markWechatSubscriptionSent(subscription.id);
      sent += 1;
    } catch (error) {
      markWechatSubscriptionError(
        subscription.id,
        error instanceof Error ? error.message : String(error)
      );
      failed += 1;
    }
  }
  return { scanned: due.length, sent, failed };
}

export function startWechatReminderScheduler(): void {
  if (schedulerStarted || NO_PERSIST || !wechatReminderConfig().configured) return;
  schedulerStarted = true;
  const timer = setInterval(() => {
    void runDueWechatReminders().catch((error) => {
      console.error('[wechat-reminders] scheduler failed:', error);
    });
  }, 15 * 60 * 1000);
  timer.unref?.();
  setTimeout(() => {
    void runDueWechatReminders().catch((error) => {
      console.error('[wechat-reminders] initial run failed:', error);
    });
  }, 10_000).unref?.();
}
