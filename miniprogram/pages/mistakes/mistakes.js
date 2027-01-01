import { isLoggedIn, request } from '../../utils/api';

Page({
  data: {
    loading: true,
    loggedIn: false,
    masteredFilter: '0',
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
    items: [],
    revealMap: {},
    retryItem: null,
    retryAnswer: '',
    retryResult: null,
    reflectItem: null,
    presetReasons: ['审题不清', '计算失误', '概念模糊', '思路卡壳', '漏看条件', '粗心大意'],
    selectedReasonMap: {},
    reflectDraft: ''
  },

  onShow() {
    const loggedIn = isLoggedIn();
    this.setData({ loggedIn });
    if (loggedIn) this.loadMistakes();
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
    this.loadMistakes().finally(() => wx.stopPullDownRefresh());
  },

  async loadMistakes() {
    this.setData({ loading: true });
    try {
      const qs = [`mastered=${this.data.masteredFilter}`];
      if (this.data.levelFilter > 0) qs.push(`level=${this.data.levelFilter}`);
      const data = await request(`/api/mistakes?${qs.join('&')}`);
      this.setData({ loading: false, items: data.items || [] });
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onSwitchStatus(e) {
    this.setData({ masteredFilter: e.currentTarget.dataset.val }, () => this.loadMistakes());
  },

  onSwitchLevel(e) {
    this.setData({ levelFilter: Number(e.currentTarget.dataset.val) }, () => this.loadMistakes());
  },

  onPreviewImage(e) {
    const url = e.currentTarget.dataset.url;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  onToggleReveal(e) {
    const id = e.currentTarget.dataset.id;
    const revealMap = { ...this.data.revealMap, [id]: !this.data.revealMap[id] };
    this.setData({ revealMap });
  },

  onOpenRetry(e) {
    const item = this.data.items[Number(e.currentTarget.dataset.index)];
    this.setData({ retryItem: item, retryAnswer: '', retryResult: null });
  },

  onCloseRetry() {
    this.setData({ retryItem: null, retryAnswer: '', retryResult: null });
  },

  onPickRetryOption(e) {
    this.setData({ retryAnswer: e.currentTarget.dataset.val, retryResult: null });
  },

  onRetryInput(e) {
    this.setData({ retryAnswer: e.detail.value, retryResult: null });
  },

  async onSubmitRetry() {
    const { retryItem, retryAnswer } = this.data;
    if (!retryAnswer) {
      wx.showToast({ title: '请先输入或选择答案', icon: 'none' });
      return;
    }
    try {
      const result = await request(`/api/mistakes/${encodeURIComponent(retryItem.questionId)}/retry`, {
        method: 'POST',
        data: { answer: retryAnswer, autoMaster: true }
      });
      this.setData({ retryResult: result });
      if (result.isCorrect) {
        setTimeout(() => {
          this.setData({ retryItem: null, retryResult: null });
          this.loadMistakes();
        }, 1200);
      }
    } catch (err) {
      wx.showToast({ title: err.message || '提交失败', icon: 'none' });
    }
  },

  onOpenReflect(e) {
    const item = this.data.items[Number(e.currentTarget.dataset.index)];
    const map = {};
    (item.errorReasons || []).forEach((r) => {
      map[r] = true;
    });
    this.setData({
      reflectItem: item,
      selectedReasonMap: map,
      reflectDraft: item.reflection || ''
    });
  },

  onCloseReflect() {
    this.setData({ reflectItem: null });
  },

  onToggleReason(e) {
    const val = e.currentTarget.dataset.val;
    const map = { ...this.data.selectedReasonMap, [val]: !this.data.selectedReasonMap[val] };
    this.setData({ selectedReasonMap: map });
  },

  onReflectInput(e) {
    this.setData({ reflectDraft: e.detail.value });
  },

  async onSaveReflect() {
    const { reflectItem, selectedReasonMap, reflectDraft } = this.data;
    const errorReasons = Object.keys(selectedReasonMap).filter((k) => selectedReasonMap[k]);
    try {
      await request(`/api/mistakes/${encodeURIComponent(reflectItem.questionId)}`, {
        method: 'PATCH',
        data: { errorReasons, reflection: reflectDraft }
      });
      wx.showToast({ title: '已保存反思', icon: 'success' });
      this.setData({ reflectItem: null });
      this.loadMistakes();
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  async onToggleMastered(e) {
    const item = this.data.items[Number(e.currentTarget.dataset.index)];
    try {
      await request(`/api/mistakes/${encodeURIComponent(item.questionId)}`, {
        method: 'PATCH',
        data: { mastered: !item.mastered }
      });
      wx.showToast({ title: item.mastered ? '已移回待攻克' : '已标记掌握', icon: 'success' });
      this.loadMistakes();
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' });
    }
  },

  noop() {}
});
