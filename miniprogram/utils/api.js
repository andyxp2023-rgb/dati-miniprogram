// ==========================================================
// 接口地址配置（域名备案通过后只需把这一行改为 https://api.andyxp.cn！）
//   1. 本地联调（微信开发者工具）: http://127.0.0.1:3000
//   2. 北京服务器 IP 联调（当前）: http://8.152.213.123
//   3. 域名备案通过正式上线      : https://api.andyxp.cn
// ==========================================================
const DEFAULT_BASE_URL = 'http://8.152.213.123';

export function getBaseUrl() {
  const custom = wx.getStorageSync('api_base_url');
  return (custom || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function isLoggedIn() {
  return Boolean(wx.getStorageSync('auth_token'));
}

export function getCachedUser() {
  return wx.getStorageSync('user_profile') || null;
}

export function logoutStudent() {
  wx.removeStorageSync('auth_token');
  wx.removeStorageSync('user_profile');
  const app = getApp();
  if (app && app.globalData) {
    app.globalData.user = null;
  }
}

export function phoneLogin(phone, password) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${getBaseUrl()}/api/auth/phone-login`,
      method: 'POST',
      header: { 'Content-Type': 'application/json' },
      data: { phone, password },
      success: (res) => {
        if (res.statusCode === 200 && res.data && res.data.ok) {
          const { token, user } = res.data.data;
          wx.setStorageSync('auth_token', token);
          wx.setStorageSync('user_profile', user);
          const app = getApp();
          if (app && app.globalData) {
            app.globalData.user = user;
            if (user && user.currentLevel) app.globalData.selectedLevel = user.currentLevel;
          }
          resolve({ token, user });
        } else {
          reject(new Error((res.data && res.data.error) || '账号或密码错误'));
        }
      },
      fail: () => {
        reject(new Error(`无法连接服务 (${getBaseUrl()})`));
      }
    });
  });
}

let redirectingLogin = false;
function handleAuthFailure(code, message) {
  logoutStudent();
  if (code === 'ACCOUNT_FROZEN') {
    wx.showModal({
      title: '账号已冻结',
      content: message || '当前账号已被管理员冻结，请联系老师处理。',
      showCancel: false
    });
  }
  if (!redirectingLogin) {
    const pages = getCurrentPages();
    const cur = pages[pages.length - 1];
    if (!cur || cur.route !== 'pages/login/login') {
      redirectingLogin = true;
      wx.navigateTo({
        url: '/pages/login/login',
        complete: () => {
          setTimeout(() => {
            redirectingLogin = false;
          }, 800);
        }
      });
    }
  }
}

export function request(path, { method = 'GET', data = null, auth = true, silentAuthFail = false } = {}) {
  const token = wx.getStorageSync('auth_token');
  if (auth && !token) {
    if (!silentAuthFail) handleAuthFailure('UNAUTHORIZED', '请先登录白名单账号');
    return Promise.reject(new Error('请先登录白名单账号'));
  }

  return new Promise((resolve, reject) => {
    const header = { 'Content-Type': 'application/json' };
    if (auth && token) {
      header.Authorization = `Bearer ${token}`;
    }

    wx.request({
      url: `${getBaseUrl()}${path}`,
      method,
      data: data || undefined,
      header,
      success: (res) => {
        if ((res.statusCode === 401 || (res.statusCode === 403 && res.data && res.data.code === 'ACCOUNT_FROZEN')) && auth) {
          const code = (res.data && res.data.code) || 'UNAUTHORIZED';
          const msg = (res.data && res.data.error) || '登录已失效，请重新登录';
          if (!silentAuthFail) handleAuthFailure(code, msg);
          reject(new Error(msg));
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data && res.data.ok) {
          resolve(res.data.data);
        } else {
          const msg = (res.data && res.data.error) || `请求失败 (${res.statusCode})`;
          reject(new Error(msg));
        }
      },
      fail: () => {
        reject(new Error(`网络异常：无法连接 ${getBaseUrl()}`));
      }
    });
  });
}

export { DEFAULT_BASE_URL };
