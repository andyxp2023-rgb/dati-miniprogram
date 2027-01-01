import { getBaseUrl, isLoggedIn, logoutStudent, request } from '../../utils/api';
import { toPercent } from '../../utils/format';

const app = getApp();

Page({
  data: {
    loggedIn: false,
    user: { nickname: '数学小达人', maskedPhone: '', currentLevel: 1, orgCode: '' },
    stats: {
      attemptCount: 0,
      completedPapers: 0,
      totalQuestionsAnswered: 0,
      overallAccuracy: 0,
      totalMistakes: 0,
      masteredMistakes: 0
    },
    accuracyText: '0%',
    apiBaseUrl: ''
  },

  onShow() {
    const loggedIn = isLoggedIn();
    this.setData({ loggedIn, apiBaseUrl: getBaseUrl() });
    if (loggedIn) {
      this.loadProfile();
    } else {
      this.setData({
        stats: {
          attemptCount: 0,
          completedPapers: 0,
          totalQuestionsAnswered: 0,
          overallAccuracy: 0,
          totalMistakes: 0,
          masteredMistakes: 0
        },
        accuracyText: '0%'
      });
    }
  },

  async loadProfile() {
    try {
      const data = await request('/api/profile', { silentAuthFail: true });
      app.globalData.user = data.user;
      app.globalData.selectedLevel = data.user.currentLevel || 1;
      wx.setStorageSync('user_profile', data.user);
      this.setData({
        loggedIn: true,
        user: data.user,
        stats: data.stats,
        accuracyText: toPercent(data.stats.overallAccuracy)
      });
    } catch {
      this.setData({ loggedIn: false });
    }
  },

  onGoLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: '确认退出当前学员账号吗？',
      success: (res) => {
        if (!res.confirm) return;
        logoutStudent();
        this.setData({ loggedIn: false });
        wx.showToast({ title: '已退出', icon: 'success' });
      }
    });
  },

  onPickLevel() {
    const labels = ['LEVEL 1（1年级）', 'LEVEL 2（2年级）', 'LEVEL 3（3年级）', 'LEVEL 4（4年级）', 'LEVEL 5（5年级）', 'LEVEL 6（6年级）'];
    wx.showActionSheet({
      itemList: labels,
      success: async (res) => {
        const level = res.tapIndex + 1;
        try {
          const updated = await request('/api/profile', { method: 'PATCH', data: { currentLevel: level } });
          app.globalData.selectedLevel = level;
          this.setData({ user: updated });
          wx.showToast({ title: `已切换为 LEVEL ${level}`, icon: 'success' });
        } catch (err) {
          wx.showToast({ title: err.message || '保存失败', icon: 'none' });
        }
      }
    });
  },

  onEditNickname() {
    wx.showModal({
      title: '修改昵称',
      editable: true,
      placeholderText: '输入你的学习昵称',
      content: this.data.user.nickname || '',
      success: async (res) => {
        if (res.confirm && res.content && res.content.trim()) {
          try {
            const updated = await request('/api/profile', {
              method: 'PATCH',
              data: { nickname: res.content.trim() }
            });
            this.setData({ user: updated });
            wx.showToast({ title: '已更新', icon: 'success' });
          } catch (err) {
            wx.showToast({ title: err.message || '更新失败', icon: 'none' });
          }
        }
      }
    });
  },

  onShowPrivacy() {
    wx.showModal({
      title: '隐私保护与关于',
      content:
        '本小程序内置 L1–L6 共 12 套样题与真题（304 计分小题），仅保存白名单账号的学习与错题记录，不读取通讯录或位置信息。参考评级仅供学习评估使用。',
      showCancel: false,
      confirmText: '我知道了'
    });
  },

  onClearDrafts() {
    wx.showModal({
      title: '清理本地草稿',
      content: '将清除所有尚未交卷的本地作答草稿，确认吗？',
      success: (res) => {
        if (!res.confirm) return;
        const info = wx.getStorageInfoSync();
        (info.keys || []).forEach((k) => {
          if (k.startsWith('draft_')) wx.removeStorageSync(k);
        });
        wx.showToast({ title: '已清理', icon: 'success' });
      }
    });
  }
});
