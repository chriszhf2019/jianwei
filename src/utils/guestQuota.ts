/**
 * 游客深度解读的按 IP 记账（进程内）。
 *
 * 游客身份来自客户端自报的 `x-jianwei-guest-id`（微信小程序没有 Cookie），
 * 换一个 guest_xxx 就重新获得一次深度解读；只按 guest id 记不了账，
 * 任何人不注册也能反复调用付费 AI 接口。鉴权层再按真实客户端 IP 记一层。
 * 计数窗口与上限由调用方传入，便于单测与按环境调整。
 */
const guestDeepReadsByIp = new Map<string, number[]>();

/** 记一次游客深度解读的 IP 用量；返回 false 表示该 IP 在窗口内已超限。 */
export function consumeGuestIpDeepRead(
  ip: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): boolean {
  const key = String(ip || '').replace(/^::ffff:/, '').trim() || 'unknown';
  const recent = (guestDeepReadsByIp.get(key) || []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    guestDeepReadsByIp.set(key, recent);
    return false;
  }
  recent.push(now);
  guestDeepReadsByIp.set(key, recent);
  while (guestDeepReadsByIp.size > 5000) {
    const oldest = guestDeepReadsByIp.keys().next().value;
    if (!oldest) break;
    guestDeepReadsByIp.delete(oldest);
  }
  return true;
}
