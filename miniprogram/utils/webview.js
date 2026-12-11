const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const MAX_TARGET_LENGTH = 512;

function normalizeWebAppUrl(value) {
  const input = String(value || '').trim().replace(/\/+$/, '');
  if (!input) return '';

  const match = input.match(/^(https?):\/\/([^/?#]+)(?:[/?#].*)?$/i);
  if (!match) {
    throw new Error('Web 应用地址必须以 https:// 开头');
  }

  const protocol = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  if (protocol !== 'https' && !LOOPBACK_HOSTS.has(hostname)) {
    throw new Error('正式环境仅允许使用 HTTPS Web 应用地址');
  }

  return `${protocol}://${host}`;
}

function normalizeTargetPath(value) {
  let target = String(value || '').trim();
  if (!target) return '';

  if (target.length > MAX_TARGET_LENGTH) {
    throw new Error('分享路径过长');
  }

  try {
    target = decodeURIComponent(target);
  } catch {
    // 保留原始路径，交给 Web 应用自己的路由处理异常字符。
  }

  target = target.replace(/^#\/?/, '').replace(/^\/+/, '');
  if (/^[a-z][a-z\d+.-]*:/i.test(target)) {
    throw new Error('分享路径不能包含外部协议');
  }
  if (/[\u0000-\u001f\u007f]/.test(target)) {
    throw new Error('分享路径包含无效字符');
  }
  return target;
}

function buildWebViewUrl(baseUrl, targetPath) {
  const base = normalizeWebAppUrl(baseUrl);
  if (!base) throw new Error('未配置 Web 应用地址');
  const target = normalizeTargetPath(targetPath);
  return target ? `${base}/#/${target}` : `${base}/`;
}

function buildSharePath(targetPath) {
  const target = normalizeTargetPath(targetPath);
  return target
    ? `/pages/webview/webview?target=${encodeURIComponent(target)}`
    : '/pages/webview/webview';
}

module.exports = {
  normalizeWebAppUrl,
  normalizeTargetPath,
  buildWebViewUrl,
  buildSharePath,
};
