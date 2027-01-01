import { phoneLogin } from '../../utils/api';

Page({
  data: {
    phone: '',
    password: '',
    showPwd: false,
    submitting: false,
    errorMsg: '',
    redirect: ''
  },

  onLoad(options) {
    const redirect = options && options.redirect ? decodeURIComponent(options.redirect) : '';
    const lastPhone = wx.getStorageSync('last_login_phone') || '';
    this.setData({ redirect, phone: lastPhone });
  },

  onPhoneInput(e) {
    this.setData({ phone: e.detail.value, errorMsg: '' });
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value, errorMsg: '' });
  },

  onTogglePwd() {
    this.setData({ showPwd: !this.data.showPwd });
  },

  async onSubmit() {
    const { phone, password, submitting, redirect } = this.data;
    if (submitting) return;
    const cleanPhone = String(phone || '').trim();
    if (!cleanPhone || !password) {
      this.setData({ errorMsg: '请输入手机号和密码' });
      return;
    }

    this.setData({ submitting: true, errorMsg: '' });
    try {
      await phoneLogin(cleanPhone, password);
      wx.setStorageSync('last_login_phone', cleanPhone);
      wx.showToast({ title: '登录成功', icon: 'success' });

      setTimeout(() => {
        if (redirect) {
          wx.redirectTo({ url: redirect });
        } else {
          const pages = getCurrentPages();
          if (pages.length > 1) wx.navigateBack();
          else wx.switchTab({ url: '/pages/index/index' });
        }
      }, 450);
    } catch (err) {
      this.setData({ submitting: false, errorMsg: err.message || '登录失败' });
    }
  },

  onBackHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
