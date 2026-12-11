const { getWebAppUrl } = require('../../utils/storage');
const {
  buildSharePath,
  buildWebViewUrl,
  normalizeTargetPath,
} = require('../../utils/webview');

Page({
  data: {
    url: '',
    failedUrl: '',
    baseUrl: '',
    error: '',
    targetPath: '',
  },

  onLoad(options) {
    try {
      const targetPath = normalizeTargetPath(options && options.target);
      this.setData({ targetPath }, () => this.openWebApp());
    } catch (error) {
      this.setData({
        baseUrl: getWebAppUrl(),
        error: error.message || '分享路径无效',
      });
    }
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
    });
  },

  onShow() {
    const nextBaseUrl = getWebAppUrl();
    if (!this.data.baseUrl || this.data.baseUrl !== nextBaseUrl) {
      this.openWebApp();
    }
  },

  openWebApp() {
    try {
      const baseUrl = getWebAppUrl();
      const url = buildWebViewUrl(baseUrl, this.data.targetPath);
      wx.showNavigationBarLoading();
      this.setData({ url, failedUrl: '', baseUrl, error: '' });
    } catch (error) {
      wx.hideNavigationBarLoading();
      this.setData({
        url: '',
        failedUrl: '',
        baseUrl: '',
        error: error.message || 'Web 应用地址无效',
      });
    }
  },

  onWebLoad() {
    wx.hideNavigationBarLoading();
    this.setData({ error: '', failedUrl: '' });
  },

  onWebError(e) {
    wx.hideNavigationBarLoading();
    const failedUrl = this.data.url;
    const message =
      (e && e.detail && (e.detail.errMsg || e.detail.message)) ||
      '无法加载 Web 应用';
    // web-view 会覆盖普通节点，错误时必须卸载它才能展示原生兜底页。
    this.setData({ url: '', failedUrl: failedUrl, error: message });
    wx.showModal({
      title: 'Web 应用加载失败',
      content:
        '请检查 HTTPS、微信业务域名和网络连接。开发阶段可在微信开发者工具中关闭合法域名校验。',
      confirmText: '复制地址',
      success: (res) => {
        if (res.confirm && failedUrl) {
          wx.setClipboardData({ data: failedUrl });
        }
      },
    });
  },

  onMessage(e) {
    const data = e && e.detail && e.detail.data;
    if (!Array.isArray(data)) return;
    data.forEach((message) => {
      if (message && message.type === 'copy' && typeof message.text === 'string') {
        wx.setClipboardData({ data: message.text });
      }
    });
  },

  copyUrl() {
    const url = this.data.failedUrl || this.data.url;
    if (!url) return;
    wx.setClipboardData({
      data: url,
      success: () => wx.showToast({ title: '地址已复制', icon: 'success' }),
    });
  },

  retry() {
    this.setData({ url: '', failedUrl: '', error: '' }, () => this.openWebApp());
  },

  onShareAppMessage() {
    return {
      title: '见微 Genway · 于细微处，读懂新闻背后',
      path: buildSharePath(this.data.targetPath),
    };
  },

  onShareTimeline() {
    return {
      title: '见微 Genway · 于细微处，读懂新闻背后',
      query: this.data.targetPath
        ? `target=${encodeURIComponent(this.data.targetPath)}`
        : '',
    };
  },
});
