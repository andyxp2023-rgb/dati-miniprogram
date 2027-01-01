/**
 * 「数学好玩 · MIF」判分与多维素养测评报告计算引擎
 *
 * 纯 JS 零外部依赖，既可在 Node.js 单元测试/云函数中运行，
 * 也可直接复用到微信小程序前端（原生小程序或 uni-app 均可）。
 */

const FULLWIDTH_DIGITS = '０１２３４５６７８９';

/**
 * 规范化用户输入答案，兼容全角数字、千分位逗号、前后空格及大小写
 */
export function normalizeAnswer(raw, inputType) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (!str) return '';

  // 全角数字转半角
  str = str.replace(/[０-９]/g, (ch) => String(FULLWIDTH_DIGITS.indexOf(ch)));

  if (inputType === 'choice') {
    return str.replace(/[^A-Ea-e]/g, '').toUpperCase().slice(0, 1);
  }

  // 数字填空：去除空格、逗号、中文顿号及前导加号
  str = str.replace(/[\s,，+]/g, '');
  // 若为纯整数且有前导零（如 "05"），保留 "0" 否则去前导零
  if (/^-?\d+$/.test(str)) {
    const num = Number(str);
    if (!Number.isNaN(num)) return String(num);
  }
  return str;
}

/**
 * 单题客观判分
 */
export function gradeQuestion(question, rawUserAnswer) {
  const normalizedUser = normalizeAnswer(rawUserAnswer, question.inputType);
  const normalizedKey = normalizeAnswer(question.answer, question.inputType);
  const isAnswered = normalizedUser.length > 0;
  const isCorrect = isAnswered && normalizedUser === normalizedKey;

  return {
    questionId: question.questionId,
    seq: question.seq,
    groupNo: question.groupNo,
    subNo: question.subNo,
    displayNo: question.displayNo,
    part: question.part,
    partName: question.partName,
    inputType: question.inputType,
    score: question.score,
    earnedScore: isCorrect ? question.score : 0,
    userAnswer: normalizedUser,
    correctAnswer: normalizedKey,
    isAnswered,
    isCorrect,
    competencies: question.competencies || [],
    competencyNames: question.competencyNames || [],
    soloLevel: question.soloLevel || null,
    soloName: question.soloName || null,
    image: question.image || null,
    contextImage: question.contextImage || null
  };
}

/**
 * 依据官方 2026 参考分数线与能力定级标准计算参考等级
 */
export function evaluateRating(totalScore, correctCount, thresholds, awardTiers) {
  const byCode = Object.fromEntries(awardTiers.map((t) => [t.code, t]));

  let code = 'C';
  let nextTier = null;
  let nextTierScore = null;

  if (totalScore >= thresholds.S) {
    code = 'S';
  } else if (totalScore >= thresholds['A+']) {
    code = 'A+';
    nextTier = byCode.S;
    nextTierScore = thresholds.S;
  } else if (totalScore >= thresholds.A) {
    code = 'A';
    nextTier = byCode['A+'];
    nextTierScore = thresholds['A+'];
  } else if (correctCount >= 2) {
    code = 'B+';
    nextTier = byCode.A;
    nextTierScore = thresholds.A;
  } else {
    code = 'C';
    nextTier = byCode['B+'];
    nextTierScore = null;
  }

  const tier = byCode[code];
  return {
    ...tier,
    nextTierCode: nextTier ? nextTier.code : null,
    nextTierName: nextTier ? nextTier.awardName : null,
    nextTierGap: nextTierScore !== null ? Math.max(0, nextTierScore - totalScore) : null,
    disclaimer: '本定级依据往年参考分数线测算，正式测评按全体考生百分比评奖，仅供参考。'
  };
}

function roundRate(num, den) {
  if (!den) return null;
  return Math.round((num / den) * 10000) / 10000;
}

/**
 * 生成完整《多维素养测评报告》数据结构
 */
export function generateReport({
  paper,
  questions,
  answers = {},
  config,
  durationSeconds = 0
}) {
  const itemResults = questions.map((q) => gradeQuestion(q, answers[q.questionId]));

  let totalScore = 0;
  let maxScore = 0;
  let correctCount = 0;
  let answeredCount = 0;

  // 核心素养维度聚合
  const compOrder = ['n', 'l', 's', 'i', 'a', 'p'];
  const compAcc = {};
  for (const code of compOrder) {
    const meta = config.competencies[code];
    compAcc[code] = {
      code,
      name: meta.name,
      shortName: meta.shortName,
      earnedScore: 0,
      maxScore: 0,
      correctCount: 0,
      totalCount: 0
    };
  }

  // SOLO 层级聚合
  const soloOrder = ['U', 'M', 'R', 'E'];
  const soloAcc = {};
  for (const code of soloOrder) {
    const meta = config.soloTiers[code];
    soloAcc[code] = {
      code,
      name: meta.name,
      shortName: meta.shortName,
      desc: meta.desc,
      earnedScore: 0,
      maxScore: 0,
      correctCount: 0,
      totalCount: 0
    };
  }

  // 题型分部聚合
  const partOrder = ['mcq', 'fill', 'inquiry'];
  const partLabelMap = {
    mcq: '单项选择题',
    fill: '填空题',
    inquiry: '探究创新题'
  };
  const partAcc = {};
  for (const p of partOrder) {
    partAcc[p] = {
      part: p,
      partName: partLabelMap[p],
      earnedScore: 0,
      maxScore: 0,
      correctCount: 0,
      totalCount: 0
    };
  }

  const wrongQuestionIds = [];

  for (const item of itemResults) {
    totalScore += item.earnedScore;
    maxScore += item.score;
    if (item.isAnswered) answeredCount += 1;
    if (item.isCorrect) {
      correctCount += 1;
    } else {
      wrongQuestionIds.push(item.questionId);
    }

    if (partAcc[item.part]) {
      partAcc[item.part].earnedScore += item.earnedScore;
      partAcc[item.part].maxScore += item.score;
      partAcc[item.part].totalCount += 1;
      if (item.isCorrect) partAcc[item.part].correctCount += 1;
    }

    for (const c of item.competencies) {
      if (compAcc[c]) {
        compAcc[c].earnedScore += item.earnedScore;
        compAcc[c].maxScore += item.score;
        compAcc[c].totalCount += 1;
        if (item.isCorrect) compAcc[c].correctCount += 1;
      }
    }

    if (item.soloLevel && soloAcc[item.soloLevel]) {
      const s = soloAcc[item.soloLevel];
      s.earnedScore += item.earnedScore;
      s.maxScore += item.score;
      s.totalCount += 1;
      if (item.isCorrect) s.correctCount += 1;
    }
  }

  const competencyStats = compOrder.map((code) => {
    const c = compAcc[code];
    return {
      ...c,
      hasData: c.totalCount > 0,
      scoreRate: roundRate(c.earnedScore, c.maxScore),
      accuracyRate: roundRate(c.correctCount, c.totalCount)
    };
  });

  const soloStats = soloOrder.map((code) => {
    const s = soloAcc[code];
    return {
      ...s,
      hasData: s.totalCount > 0,
      scoreRate: roundRate(s.earnedScore, s.maxScore),
      accuracyRate: roundRate(s.correctCount, s.totalCount)
    };
  });

  const partStats = partOrder
    .map((p) => {
      const x = partAcc[p];
      return {
        ...x,
        scoreRate: roundRate(x.earnedScore, x.maxScore),
        accuracyRate: roundRate(x.correctCount, x.totalCount)
      };
    })
    .filter((x) => x.totalCount > 0);

  const rating = evaluateRating(totalScore, correctCount, paper.thresholds, config.awardTiers);
  const diagnosis = buildDiagnosis({
    rating,
    totalScore,
    maxScore,
    correctCount,
    totalCount: itemResults.length,
    unansweredCount: itemResults.length - answeredCount,
    competencyStats,
    soloStats
  });

  return {
    paperId: paper.paperId,
    paperTitle: paper.title,
    level: paper.level,
    paperType: paper.paperType,
    totalScore,
    maxScore,
    scoreRate: roundRate(totalScore, maxScore),
    correctCount,
    wrongCount: itemResults.length - correctCount,
    answeredCount,
    unansweredCount: itemResults.length - answeredCount,
    totalCount: itemResults.length,
    accuracy: roundRate(correctCount, itemResults.length),
    durationSeconds,
    rating,
    competencyStats,
    soloStats,
    partStats,
    itemResults,
    wrongQuestionIds,
    diagnosis
  };
}

function buildDiagnosis({
  rating,
  totalScore,
  maxScore,
  correctCount,
  totalCount,
  unansweredCount,
  competencyStats,
  soloStats
}) {
  const activeComps = competencyStats.filter((c) => c.hasData);
  const sortedComps = [...activeComps].sort((a, b) => (b.scoreRate ?? 0) - (a.scoreRate ?? 0));

  const strengths = sortedComps
    .filter((c) => (c.scoreRate ?? 0) >= 0.75)
    .slice(0, 2)
    .map((c) => `${c.name}（得分率 ${Math.round(c.scoreRate * 100)}%）`);

  const weaknesses = [...sortedComps]
    .reverse()
    .filter((c) => (c.scoreRate ?? 0) < 0.75)
    .slice(0, 2)
    .map((c) => `${c.name}（得分率 ${Math.round(c.scoreRate * 100)}%）`);

  const activeSolo = soloStats.filter((s) => s.hasData);
  const bySolo = Object.fromEntries(activeSolo.map((s) => [s.code, s]));

  let soloInsight = '本卷暂未包含 SOLO 思维层级标注，可先按题型与错题逐题复盘。';
  if (activeSolo.length > 0) {
    const baseRates = [bySolo.U?.scoreRate, bySolo.M?.scoreRate].filter((v) => v !== null && v !== undefined);
    const highRates = [bySolo.R?.scoreRate, bySolo.E?.scoreRate].filter((v) => v !== null && v !== undefined);
    const baseAvg = baseRates.length ? baseRates.reduce((a, b) => a + b, 0) / baseRates.length : null;
    const highAvg = highRates.length ? highRates.reduce((a, b) => a + b, 0) / highRates.length : null;

    if (baseAvg !== null && highAvg !== null) {
      if (baseAvg >= 0.8 && highAvg >= 0.75) {
        soloInsight = '基础理解与高阶抽象拓展表现均衡出色，具备较强的跨条件整合与规律迁移能力。';
      } else if (baseAvg >= 0.75 && highAvg < 0.65) {
        soloInsight = '基础单点/多点结构掌握扎实，但在关联结构（R）与抽象拓展（E）层级失分较多，建议加强综合推理与分类讨论专项训练。';
      } else if (baseAvg < 0.75) {
        soloInsight = '基础结构层级仍有失分，建议优先巩固审题习惯与基本计算准确度，再逐步攻克高阶探究题。';
      } else {
        soloInsight = '各思维层级整体发挥稳定，继续通过错题复盘可进一步冲击更高评定等级。';
      }
    }
  }

  const nextSteps = [];
  if (unansweredCount > 0) {
    nextSteps.push(`本次有 ${unansweredCount} 道题未作答，建议模拟考时合理分配前 20 题与后半程压轴题时间。`);
  }
  if (weaknesses.length > 0) {
    nextSteps.push(`优先在错题本中复盘薄弱维度：${weaknesses.join('、')}。`);
  }
  if (rating.nextTierGap !== null && rating.nextTierName) {
    nextSteps.push(`距离上一档「${rating.nextTierName}（${rating.nextTierCode}）」参考分数线仅差 ${rating.nextTierGap} 分，订正本次错题即可快速突破。`);
  } else if (rating.code === 'S') {
    nextSteps.push('已达到最高档「数智通极（S）」参考分数线！可尝试挑战更高一级真题或复盘剩余错题冲击满分。');
  }

  return {
    headline: `本次得分 ${totalScore}/${maxScore}（答对 ${correctCount}/${totalCount} 题），参考评定 ${rating.code} · ${rating.awardName}`,
    strengths,
    weaknesses,
    soloInsight,
    nextSteps
  };
}
