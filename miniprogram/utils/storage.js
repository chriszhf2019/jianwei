const { normalizeWebAppUrl } = require('./webview');

const API_BASE_URL = 'https://new.velolabs.top';
const WEB_APP_URL_KEY = 'jianwei:web-app-url';
const TOKEN_KEY = 'jianwei:auth-token';
const USER_KEY = 'jianwei:user';
const GUEST_ID_KEY = 'jianwei:guest-id';

function getGuestId() {
  let id = wx.getStorageSync(GUEST_ID_KEY) || '';
  if (!/^guest_[a-f0-9]{24}$/.test(id)) {
    id = 'guest_' + Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    wx.setStorageSync(GUEST_ID_KEY, id);
  }
  return id;
}

function setGuestId(id) {
  if (id && /^guest_[a-f0-9]{24}$/.test(id)) {
    wx.setStorageSync(GUEST_ID_KEY, id);
  }
}

function getBaseUrl() {
  return API_BASE_URL;
}

function setBaseUrl() {
  return API_BASE_URL;
}

function getWebAppUrl() {
  const stored = wx.getStorageSync(WEB_APP_URL_KEY);
  if (typeof stored !== 'string' || !stored.trim()) return API_BASE_URL;
  try {
    return normalizeWebAppUrl(stored);
  } catch {
    return API_BASE_URL;
  }
}

function setWebAppUrl(url) {
  const value = normalizeWebAppUrl(url);
  wx.setStorageSync(WEB_APP_URL_KEY, value);
  return value;
}

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) wx.setStorageSync(TOKEN_KEY, token);
  else wx.removeStorageSync(TOKEN_KEY);
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function setUser(user) {
  if (user) wx.setStorageSync(USER_KEY, user);
  else wx.removeStorageSync(USER_KEY);
}

function clearSession() {
  setToken('');
  setUser(null);
}

module.exports = {
  getBaseUrl,
  setBaseUrl,
  getWebAppUrl,
  setWebAppUrl,
  getToken,
  setToken,
  getUser,
  setUser,
  clearSession,
  getGuestId,
  setGuestId,
};
