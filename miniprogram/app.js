const { getWebAppUrl } = require('./utils/storage');

App({
  globalData: {
    webAppUrl: '',
  },

  onLaunch() {
    const webAppUrl = getWebAppUrl();
    this.globalData.webAppUrl = webAppUrl;
    if (!webAppUrl) {
      console.warn('[见微] 未配置 Web 应用地址');
    }
  },
});
