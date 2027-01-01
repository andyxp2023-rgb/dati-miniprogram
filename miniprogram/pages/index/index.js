import { isLoggedIn, request } from '../../utils/api';

const app = getApp();

Page({
  data: {
    loading: true,
    errorMsg: '',
    loggedIn: false,
    levels: [],
    allPapers: [],
    selectedLevel: 1,
    activeLevelObj: null,
    filteredPapers: [],
    showRules: false
  },

  onShow() {
    const preferred = app.globalData.selectedLevel || this.data.selectedLevel || 1;
    this.setData({ selectedLevel: preferred, loggedIn: isLoggedIn() });
    this.loadData();
  },

  onPullDownRefresh() {
    this.loadData().finally(() => wx.stopPullDownRefresh());
  },

  async loadData() {
    this.setData({ loading: this.data.allPapers.length === 0, errorMsg: '' });
    try {
      let data;
      if (isLoggedIn()) {
        try {
          data = await request('/api/papers', { silentAuthFail: true });
        } catch {
          data = await request('/api/public/papers', { auth: false });
          this.setData({ loggedIn: false });
        }
      } else {
        data = await request('/api/public/papers', { auth: false });
      }
      const levels = data.levels || [];
      const allPapers = data.papers || [];
      this.setData({ levels, allPapers, loading: false }, () => {
        this.applyLevelFilter(this.data.selectedLevel);
      });
    } catch (err) {
      this.setData({
        loading: false,
        errorMsg: err.message || '加载失败'
      });
    }
  },

  applyLevelFilter(level) {
    const activeLevelObj = this.data.levels.find((l) => l.level === level) || this.data.levels[0] || null;
    const filteredPapers = this.data.allPapers
      .filter((p) => p.level === level)
      .map((p) => {
        const draft = wx.getStorageSync(`draft_${p.paperId}`);
        const draftCount =
          draft && draft.answers
            ? Object.keys(draft.answers).filter((k) => draft.answers[k]).length
            : 0;
        return {
          ...p,
          hasDraft: draftCount > 0,
          draftCount
        };
      });

    this.setData({
      selectedLevel: level,
      activeLevelObj,
      filteredPapers
    });
    app.globalData.selectedLevel = level;
  },

  onSelectLevel(e) {
    const level = Number(e.currentTarget.dataset.level);
    this.applyLevelFilter(level);
  },

  onOpenRules() {
    this.setData({ showRules: true });
  },

  onCloseRules() {
    this.setData({ showRules: false });
  },

  noop() {},

  onStartPaper(e) {
    const { paperid, mode } = e.currentTarget.dataset;
    const targetUrl = `/pages/quiz/quiz?paperId=${encodeURIComponent(paperid)}&mode=${mode}`;
    if (!isLoggedIn()) {
      wx.navigateTo({
        url: `/pages/login/login?redirect=${encodeURIComponent(targetUrl)}`
      });
      return;
    }
    wx.navigateTo({ url: targetUrl });
  },

  onViewBestReport(e) {
    const { attemptid } = e.currentTarget.dataset;
    wx.navigateTo({
      url: `/pages/report/report?attemptId=${encodeURIComponent(attemptid)}`
    });
  }
});
