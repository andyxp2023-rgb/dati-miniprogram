import { isLoggedIn, request } from '../../utils/api';
import { formatDateTime, formatDurationText, ratingBadgeColor, toPercent } from '../../utils/format';

Page({
  data: {
    loading: true,
    loggedIn: false,
    levelFilter: 0,
    levelTabs: [
      { label: '全部', value: 0 },
      { label: 'L1', value: 1 },
      { label: 'L2', value: 2 },
      { label: 'L3', value: 3 },
      { label: 'L4', value: 4 },
      { label: 'L5', value: 5 },
      { label: 'L6', value: 6 }
    ],
    items: []
  },

  onShow() {
    const loggedIn = isLoggedIn();
    this.setData({ loggedIn });
    if (loggedIn) this.loadRecords();
    else this.setData({ loading: false, items: [] });
  },

  onGoLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  onPullDownRefresh() {
    if (!isLoggedIn()) {
      wx.stopPullDownRefresh();
      return;
    }
    this.loadRecords().finally(() => wx.stopPullDownRefresh());
  },

  async loadRecords() {
    this.setData({ loading: true });
    try {
      const qs = this.data.levelFilter > 0 ? `?level=${this.data.levelFilter}` : '';
      const data = await request(`/api/attempts${qs}`);
      const items = (data.items || []).map((r) => ({
        ...r,
        accuracyText: toPercent(r.accuracy),
        durationText: formatDurationText(r.durationSeconds),
        timeText: formatDateTime(r.submittedAt),
        ratingColor: ratingBadgeColor(r.ratingCode)
      }));
      this.setData({ loading: false, items });
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onSwitchLevel(e) {
    this.setData({ levelFilter: Number(e.currentTarget.dataset.val) }, () => this.loadRecords());
  },

  onOpenReport(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/report/report?attemptId=${encodeURIComponent(id)}`
    });
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
