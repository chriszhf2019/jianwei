const { request } = require('../../utils/api');

function decode(value) {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '');
  }
}

Page({
  data: {
    handoff: '',
    templateId: '',
    busy: false,
    subscribed: false,
    message: '',
    error: '',
  },

  onLoad(options) {
    const handoff = decode(options && options.handoff);
    const templateId = decode(options && options.templateId);
    if (!handoff || !templateId) {
      this.setData({ error: '提醒链接无效，请返回见微重新发起。' });
      return;
    }
    this.setData({ handoff, templateId });
  },

  requestReminder() {
    if (this.data.busy) return;
    const templateId = this.data.templateId;
    this.setData({ busy: true, error: '', message: '' });
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: (result) => {
        if (result[templateId] !== 'accept') {
          this.setData({
            busy: false,
            message: '你暂未开启提醒，仍可在“我的 → 设置”中管理订阅。',
          });
          return;
        }
        wx.login({
          success: (login) => {
            if (!login.code) {
              this.setData({ busy: false, error: '微信登录凭证获取失败，请重试。' });
              return;
            }
            request({
              path: '/api/wechat/reminders/subscribe',
              method: 'POST',
              auth: false,
              data: {
                handoff: this.data.handoff,
                loginCode: login.code,
              },
            })
              .then(() => {
                this.setData({
                  busy: false,
                  subscribed: true,
                  message: '已开启到期提醒。到期后微信会发送一次通知。',
                });
              })
              .catch((error) => {
                this.setData({
                  busy: false,
                  error: error.message || '提醒登记失败，请稍后重试。',
                });
              });
          },
          fail: () => {
            this.setData({ busy: false, error: '微信登录失败，请重试。' });
          },
        });
      },
      fail: (error) => {
        const rejected = String(error && error.errMsg || '').includes('reject');
        this.setData({
          busy: false,
          message: rejected ? '你已取消订阅。' : '',
          error: rejected ? '' : '订阅面板未能打开，请稍后重试。',
        });
      },
    });
  },

  openSettings() {
    wx.openSetting({});
  },

  goBack() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/webview/webview' }),
    });
  },
});
