import { request } from '../../utils/api';
import { formatClock } from '../../utils/format';

Page({
  data: {
    loading: true,
    paperId: '',
    mode: 'exam',
    paper: null,
    questions: [],
    currentIndex: 0,
    currentQuestion: null,
    answers: {},
    currentAnswer: '',
    flaggedMap: {},
    feedbackMap: {},
    currentFeedback: null,
    answeredCount: 0,
    progressPercent: 0,
    elapsedSeconds: 0,
    timerDisplay: '00:00',
    showContext: true,
    showSheet: false,
    scrollTop: 0,
    submitting: false,
    numKeys: ['1', '2', '3', '4', '5', '6', '7', '8', '9']
  },

  timerHandle: null,

  onLoad(options) {
    const paperId = decodeURIComponent(options.paperId || '');
    const mode = options.mode === 'practice' ? 'practice' : 'exam';
    this.setData({ paperId, mode });
    this.loadPaper(paperId);
  },

  onUnload() {
    this.stopTimer();
    this.saveDraft();
  },

  onHide() {
    this.saveDraft();
  },

  async loadPaper(paperId) {
    this.setData({ loading: true });
    try {
      const { paper, questions } = await request(`/api/papers/${encodeURIComponent(paperId)}/questions`);
      wx.setNavigationBarTitle({ title: paper.title });

      // 恢复本地未交卷草稿
      const draft = wx.getStorageSync(`draft_${paperId}`);
      const answers = (draft && draft.answers) || {};
      const flaggedMap = (draft && draft.flaggedMap) || {};
      const elapsedSeconds = (draft && draft.elapsedSeconds) || 0;
      const startIndex = Math.min(Math.max(0, (draft && draft.currentIndex) || 0), Math.max(0, questions.length - 1));

      this.setData(
        {
          loading: false,
          paper,
          questions,
          answers,
          flaggedMap,
          elapsedSeconds
        },
        () => {
          this.goToIndex(startIndex);
          this.recalcSummary();
          this.startTimer();
        }
      );
    } catch (err) {
      this.setData({ loading: false });
      wx.showModal({
        title: '加载试卷失败',
        content: err.message || '请检查网络连接',
        showCancel: false,
        success: () => wx.navigateBack()
      });
    }
  },

  startTimer() {
    this.stopTimer();
    this.updateTimerDisplay(this.data.elapsedSeconds);
    this.timerHandle = setInterval(() => {
      const next = this.data.elapsedSeconds + 1;
      this.data.elapsedSeconds = next;
      this.updateTimerDisplay(next);
      if (next % 15 === 0) this.saveDraft();
    }, 1000);
  },

  stopTimer() {
    if (this.timerHandle) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  },

  updateTimerDisplay(elapsed) {
    const { mode, paper } = this.data;
    if (mode === 'exam' && paper) {
      const total = paper.durationMinutes * 60;
      const remain = Math.max(0, total - elapsed);
      this.setData({ timerDisplay: `剩余 ${formatClock(remain)}` });
    } else {
      this.setData({ timerDisplay: `用时 ${formatClock(elapsed)}` });
    }
  },

  saveDraft() {
    const { paperId, answers, flaggedMap, currentIndex, elapsedSeconds, submitting } = this.data;
    if (!paperId || submitting) return;
    const count = Object.keys(answers).filter((k) => answers[k]).length;
    if (count > 0 || elapsedSeconds > 10) {
      wx.setStorageSync(`draft_${paperId}`, {
        answers,
        flaggedMap,
        currentIndex,
        elapsedSeconds,
        updatedAt: Date.now()
      });
    }
  },

  goToIndex(idx) {
    const { questions, answers, feedbackMap } = this.data;
    if (idx < 0 || idx >= questions.length) return;
    const q = questions[idx];
    this.setData({
      currentIndex: idx,
      currentQuestion: q,
      currentAnswer: answers[q.questionId] || '',
      currentFeedback: feedbackMap[q.questionId] || null,
      progressPercent: Math.round(((idx + 1) / questions.length) * 100),
      scrollTop: 0
    });
  },

  recalcSummary() {
    const { answers, questions } = this.data;
    const answeredCount = questions.filter((q) => Boolean(answers[q.questionId])).length;
    this.setData({ answeredCount });
  },

  setAnswerForCurrent(val) {
    const q = this.data.currentQuestion;
    if (!q) return;
    const answers = { ...this.data.answers, [q.questionId]: val };
    const feedbackMap = { ...this.data.feedbackMap };
    delete feedbackMap[q.questionId];
    this.setData({ answers, currentAnswer: val, feedbackMap, currentFeedback: null }, () => {
      this.recalcSummary();
      this.saveDraft();
    });
  },

  onChooseOption(e) {
    const val = e.currentTarget.dataset.val;
    this.setAnswerForCurrent(val);
  },

  onNumTap(e) {
    const key = String(e.currentTarget.dataset.key);
    const prev = String(this.data.currentAnswer || '');
    if (prev.length >= 10) return;
    this.setAnswerForCurrent(prev + key);
  },

  onNumBackspace() {
    const prev = String(this.data.currentAnswer || '');
    this.setAnswerForCurrent(prev.slice(0, -1));
  },

  onNumClear() {
    this.setAnswerForCurrent('');
  },

  onToggleFlag() {
    const q = this.data.currentQuestion;
    if (!q) return;
    const flaggedMap = { ...this.data.flaggedMap, [q.questionId]: !this.data.flaggedMap[q.questionId] };
    this.setData({ flaggedMap });
    this.saveDraft();
  },

  onToggleContext() {
    this.setData({ showContext: !this.data.showContext });
  },

  onPreviewImage(e) {
    const url = e.currentTarget.dataset.url;
    if (!url) return;
    const urls = [];
    if (this.data.currentQuestion.contextImageUrl) urls.push(this.data.currentQuestion.contextImageUrl);
    if (this.data.currentQuestion.imageUrl) urls.push(this.data.currentQuestion.imageUrl);
    wx.previewImage({ current: url, urls: urls.length ? urls : [url] });
  },

  onPrev() {
    this.goToIndex(this.data.currentIndex - 1);
  },

  onNext() {
    this.goToIndex(this.data.currentIndex + 1);
  },

  onToggleSheet() {
    this.setData({ showSheet: !this.data.showSheet });
  },

  onJumpQuestion(e) {
    const idx = Number(e.currentTarget.dataset.index);
    this.setData({ showSheet: false });
    this.goToIndex(idx);
  },

  noop() {},

  async onCheckCurrent() {
    const q = this.data.currentQuestion;
    if (!q) return;
    const ans = this.data.currentAnswer;
    if (!ans) {
      wx.showToast({ title: '请先选择或输入答案', icon: 'none' });
      return;
    }
    try {
      const result = await request('/api/attempts/check-one', {
        method: 'POST',
        data: { questionId: q.questionId, answer: ans }
      });
      const feedbackMap = { ...this.data.feedbackMap, [q.questionId]: result };
      this.setData({ feedbackMap, currentFeedback: result });
    } catch (err) {
      wx.showToast({ title: err.message || '核对失败', icon: 'none' });
    }
  },

  onConfirmSubmit() {
    const { questions, answeredCount } = this.data;
    const unanswered = questions.length - answeredCount;
    const content =
      unanswered > 0
        ? `当前还有 ${unanswered} 道题未作答，未答题将按 0 分计入报告。确认现在交卷吗？`
        : '所有题目均已完成，确认交卷并生成多维素养测评报告吗？';

    wx.showModal({
      title: '确认交卷',
      content,
      confirmText: '确认交卷',
      success: (res) => {
        if (res.confirm) this.submitPaper();
      }
    });
  },

  async submitPaper() {
    if (this.data.submitting) return;
    this.setData({ submitting: true, showSheet: false });
    this.stopTimer();
    wx.showLoading({ title: '正在生成测评报告...' });

    try {
      const { paperId, mode, answers, elapsedSeconds } = this.data;
      const data = await request('/api/attempts/submit', {
        method: 'POST',
        data: { paperId, mode, answers, durationSeconds: elapsedSeconds }
      });
      wx.removeStorageSync(`draft_${paperId}`);
      wx.hideLoading();
      wx.redirectTo({
        url: `/pages/report/report?attemptId=${encodeURIComponent(data.attemptId)}`
      });
    } catch (err) {
      wx.hideLoading();
      this.setData({ submitting: false });
      this.startTimer();
      wx.showToast({ title: err.message || '交卷失败，请重试', icon: 'none' });
    }
  }
});
