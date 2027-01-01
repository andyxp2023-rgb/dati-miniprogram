import { request } from '../../utils/api';
import { formatDateTime, formatDurationText, ratingBadgeColor, toPercent } from '../../utils/format';

Page({
  data: {
    loading: true,
    attemptId: '',
    mode: 'exam',
    submittedAtText: '',
    durationText: '',
    accuracyText: '0%',
    ratingColor: '#2563EB',
    report: null,
    activeCompetencies: [],
    activeSolo: [],
    partStats: [],
    strengthsText: '',
    weaknessesText: '',
    previewItem: null
  },

  onLoad(options) {
    const attemptId = decodeURIComponent(options.attemptId || '');
    this.setData({ attemptId });
    this.loadReport(attemptId);
  },

  async loadReport(attemptId) {
    this.setData({ loading: true });
    try {
      const data = await request(`/api/attempts/${encodeURIComponent(attemptId)}`);
      const report = data.report;

      const activeCompetencies = (report.competencyStats || [])
        .filter((c) => c.hasData)
        .map((c) => ({
          ...c,
          rateText: toPercent(c.scoreRate),
          ratePercent: Math.round((c.scoreRate || 0) * 100)
        }));

      const activeSolo = (report.soloStats || [])
        .filter((s) => s.hasData)
        .map((s) => ({
          ...s,
          rateText: toPercent(s.scoreRate),
          ratePercent: Math.round((s.scoreRate || 0) * 100)
        }));

      this.setData(
        {
          loading: false,
          mode: data.mode || 'exam',
          submittedAtText: formatDateTime(data.submittedAt),
          durationText: formatDurationText(report.durationSeconds),
          accuracyText: toPercent(report.accuracy),
          ratingColor: ratingBadgeColor(report.rating && report.rating.code),
          report,
          activeCompetencies,
          activeSolo,
          partStats: report.partStats || [],
          strengthsText: ((report.diagnosis && report.diagnosis.strengths) || []).join('、'),
          weaknessesText: ((report.diagnosis && report.diagnosis.weaknesses) || []).join('、')
        },
        () => {
          setTimeout(() => this.drawRadarChart(activeCompetencies, report.paperThemeColor || '#1BA8DC'), 120);
        }
      );
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载报告失败', icon: 'none' });
    }
  },

  drawRadarChart(dims, themeColor) {
    if (!dims || dims.length < 3) return;
    const query = wx.createSelectorQuery();
    query
      .select('#radarCanvas')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0] || !res[0].node) return;
        const canvas = res[0].node;
        const width = res[0].width;
        const height = res[0].height;
        const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2;
        canvas.width = width * dpr;
        canvas.height = height * dpr;

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        const cx = width / 2;
        const cy = height / 2 + 4;
        const radius = Math.min(width, height) * 0.34;
        const count = dims.length;
        const startAngle = -Math.PI / 2;

        // 1. 绘制 4 层同心多边形网格
        const levels = [0.25, 0.5, 0.75, 1.0];
        levels.forEach((lv, li) => {
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const angle = startAngle + (i * 2 * Math.PI) / count;
            const r = radius * lv;
            const x = cx + r * Math.cos(angle);
            const y = cy + r * Math.sin(angle);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.strokeStyle = li === 3 ? '#CBD5E1' : '#E2E8F0';
          ctx.lineWidth = li === 3 ? 1.5 : 1;
          ctx.stroke();
        });

        // 2. 绘制辐射轴线与维度标签
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = '#334155';
        for (let i = 0; i < count; i++) {
          const angle = startAngle + (i * 2 * Math.PI) / count;
          const x = cx + radius * Math.cos(angle);
          const y = cy + radius * Math.sin(angle);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(x, y);
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = 1;
          ctx.stroke();

          // 文字标签
          const labelR = radius + 22;
          const lx = cx + labelR * Math.cos(angle);
          const ly = cy + labelR * Math.sin(angle);
          ctx.textAlign = Math.abs(Math.cos(angle)) < 0.2 ? 'center' : Math.cos(angle) > 0 ? 'left' : 'right';
          ctx.textBaseline = Math.abs(Math.sin(angle)) < 0.2 ? 'middle' : Math.sin(angle) > 0 ? 'top' : 'bottom';
          ctx.fillText(dims[i].shortName || dims[i].name, lx, ly);
        }

        // 3. 绘制学生得分率多边形
        ctx.beginPath();
        const points = [];
        for (let i = 0; i < count; i++) {
          const angle = startAngle + (i * 2 * Math.PI) / count;
          const rate = Math.max(0.08, Math.min(1, dims[i].scoreRate || 0));
          const r = radius * rate;
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          points.push({ x, y });
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `${themeColor}33`;
        ctx.fill();
        ctx.strokeStyle = themeColor;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // 4. 绘制顶点圆点
        points.forEach((pt) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = themeColor;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        });
      });
  },

  onOpenItemModal(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const item = this.data.report.itemResults[idx];
    if (item) this.setData({ previewItem: item });
  },

  onCloseItemModal() {
    this.setData({ previewItem: null });
  },

  onZoomImage(e) {
    const url = e.currentTarget.dataset.url;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  noop() {},

  onGoMistakes() {
    wx.switchTab({ url: '/pages/mistakes/mistakes' });
  },

  onRetryPaper() {
    const { report, mode } = this.data;
    if (!report) return;
    wx.redirectTo({
      url: `/pages/quiz/quiz?paperId=${encodeURIComponent(report.paperId)}&mode=${mode}`
    });
  },

  onGoHome() {
    wx.switchTab({ url: '/pages/index/index' });
  }
});
