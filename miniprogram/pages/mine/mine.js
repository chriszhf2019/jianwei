const { fetchHealth } = require('../../utils/api');
const {
  getBaseUrl,
  getToken,
  getUser,
  clearSession,
  setUser,
} = require('../../utils/storage');

Page({
  data: {
    loggedIn: false,
    userLabel: '未登录',
    aiLabel: '未知',
    healthLabel: '未检测',
    pinging: false,
  },

  onShow() {
    this.refreshLabels();
    this.pingHealth({ silent: true });
  },

  refreshLabels(health) {
    const user = (health && health.user) || getUser();
    const token = getToken();
    const loggedIn = !!(user || token);
    let userLabel = '未登录';
    if (user && user.username) {
      userLabel = `${user.username}（${user.role || 'user'}）`;
    } else if (token) {
      userLabel = '已保存令牌';
    }
    let aiLabel = '未知';
    if (health && health.ai) {
      aiLabel = health.ai.provider || (health.hasApiKey ? '已配置' : '未配置 Key');
    }
    const healthLabel = health
      ? `ok · authRequired=${!!health.authRequired}`
      : '待检测';
    this.setData({ loggedIn, userLabel, aiLabel, healthLabel });
  },

  async pingHealth(opts = {}) {
    this.setData({ pinging: true });
    try {
      const health = await fetchHealth();
      if (health.user) setUser(health.user);
      const app = getApp();
      if (app) {
        app.globalData.health = health;
        app.globalData.user = health.user || null;
      }
      this.refreshLabels(health);
      if (!opts.silent) wx.showToast({ title: '服务正常', icon: 'success' });
    } catch (err) {
      this.setData({ healthLabel: err.message || '检测失败' });
      if (!opts.silent) wx.showToast({ title: '检测失败', icon: 'none' });
    } finally {
      this.setData({ pinging: false });
    }
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  copyWebUrl() {
    wx.setClipboardData({
      data: getBaseUrl(),
      success() {
        wx.showModal({
          title: '前往 Web 端',
          content: '链接已复制，请在浏览器粘贴打开，使用情报中心、专题档案、提交分析、我的关注、设置等完整功能。',
          showCancel: false,
        });
      },
    });
  },

  logout() {
    clearSession();
    const app = getApp();
    if (app) {
      app.globalData.user = null;
    }
    this.refreshLabels(null);
    wx.showToast({ title: '已退出', icon: 'none' });
  },
});
