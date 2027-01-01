#!/usr/bin/env node
/**
 * 「数学好玩 · MIF」小程序题库结构化底座构建脚本
 *
 * 读取项目已核验的正式源文件：
 *   1. D:\数学好玩视频\00_项目入口\99_临时文件\PDF校样\2026-12-27_印前复核\keys.json
 *      （6 册印刷版 PDF 全部 12 套试卷、304 道计分小题的官方标准答案）
 *   2. D:\数学好玩视频\00_项目入口\03_制作工程\试题手册\batch6\make.py
 *      （L1–L6 真题逐题核心素养与 SOLO 思维结构标签、官方配色）
 *   3. D:\数学好玩视频\L1..L6\*_new\*.mp4
 *      （292 条已完成精讲动画视频文件，用于预留二期 videoFile 映射）
 *
 * 输出至 D:\数学好玩视频\小程序开发\data\：
 *   - config/levels.json
 *   - papers.json
 *   - questions/L1.json .. L6.json
 *   - summary.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MINI_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(MINI_ROOT, 'data');

const KEYS_JSON_PATH = path.join(
  PROJECT_ROOT,
  '00_项目入口',
  '99_临时文件',
  'PDF校样',
  '2026-12-27_印前复核',
  'keys.json'
);

const MAKE_PY_PATH = path.join(
  PROJECT_ROOT,
  '00_项目入口',
  '03_制作工程',
  '试题手册',
  'batch6',
  'make.py'
);

// 六大核心素养维度（与印刷版官方手册完全一致）
const COMPETENCIES = {
  s: { code: 's', name: '空间想象', shortName: '空间想象', en: 'Spatial Imagination' },
  l: { code: 'l', name: '逻辑推理', shortName: '逻辑推理', en: 'Logical Reasoning' },
  n: { code: 'n', name: '数感与计算', shortName: '数感计算', en: 'Number Sense & Calculation' },
  i: { code: 'i', name: '信息处理与统计', shortName: '信息统计', en: 'Information & Statistics' },
  a: { code: 'a', name: '生活应用与常识', shortName: '生活应用', en: 'Real-World Application' },
  p: { code: 'p', name: '问题解决', shortName: '问题解决', en: 'Problem Solving' }
};

// SOLO 思维结构四层级（与印刷版官方手册完全一致）
const SOLO_TIERS = {
  U: { code: 'U', name: 'U(单点结构)', shortName: '单点结构', order: 1, desc: '提取并运用单一条件直接作答' },
  M: { code: 'M', name: 'M(多点结构)', shortName: '多点结构', order: 2, desc: '结合多个独立信息分步处理' },
  R: { code: 'R', name: 'R(关联结构)', shortName: '关联结构', order: 3, desc: '整合多条件建立内在逻辑关联' },
  E: { code: 'E', name: 'E(抽象拓展结构)', shortName: '抽象拓展', order: 4, desc: '抽象规律、分类讨论与高阶迁移' }
};

// 官方奖项与能力定级标准（源自 revise_awards.py）
const AWARD_TIERS = [
  {
    code: 'S',
    awardName: '数智通极',
    awardEn: 'High Distinction',
    proficiency: '卓越',
    percentileHint: '排名前 10%',
    promotion: '自动晋级，下次可任意跳级、计入连击',
    badgeColor: '#D97706'
  },
  {
    code: 'A+',
    awardName: '数智穷理',
    awardEn: 'Distinction',
    proficiency: '优秀',
    percentileHint: '排名前 10%-30%',
    promotion: '自动晋级，可进行下一等级挑战',
    badgeColor: '#2563EB'
  },
  {
    code: 'A',
    awardName: '数智开蒙',
    awardEn: 'Credit',
    proficiency: '良好',
    percentileHint: '排名前 30%-60%',
    promotion: '自动晋级，可进行下一等级挑战',
    badgeColor: '#059669'
  },
  {
    code: 'B+',
    awardName: '数智之星',
    awardEn: 'Proficiency',
    proficiency: '合格',
    percentileHint: '至少答对 2 题',
    promotion: '留在本级继续夯实基础',
    badgeColor: '#6366F1'
  },
  {
    code: 'C',
    awardName: '继续探索',
    awardEn: 'Keep Exploring',
    proficiency: '起步',
    percentileHint: '答对不足 2 题',
    promotion: '建议结合错题本逐题复盘',
    badgeColor: '#64748B'
  }
];

// L1–L6 官方配置（配色由印刷版 CMYK 色板近似转换并做屏幕可读性优化，分数线来自 press_1219.py）
const LEVEL_CONFIGS = [
  {
    level: 1,
    levelName: 'LEVEL 1',
    gradeLabel: '1年级',
    durationMinutes: 60,
    totalScore: 95,
    questionCount: 22,
    themeColor: '#1BA8DC',
    themeDark: '#0E7CA8',
    bgColor: '#EBF8FD',
    thresholds: { S: 69, 'A+': 54, A: 41 },
    scoringSummary: '1-5题每题3分，6-15题每题4分，16-20题每题5分，探究创新题(7+8)共15分，答错/不答0分。'
  },
  {
    level: 2,
    levelName: 'LEVEL 2',
    gradeLabel: '2年级',
    durationMinutes: 60,
    totalScore: 95,
    questionCount: 22,
    themeColor: '#2563EB',
    themeDark: '#1D4ED8',
    bgColor: '#EEF4FF',
    thresholds: { S: 81, 'A+': 69, A: 53 },
    scoringSummary: '1-5题每题3分，6-15题每题4分，16-20题每题5分，探究创新题(7+8)共15分，答错/不答0分。'
  },
  {
    level: 3,
    levelName: 'LEVEL 3',
    gradeLabel: '3年级',
    durationMinutes: 75,
    totalScore: 115,
    questionCount: 27,
    themeColor: '#4BA829',
    themeDark: '#367E1C',
    bgColor: '#EFF9EA',
    thresholds: { S: 100, 'A+': 86, A: 69 },
    scoringSummary: '1-10题每题3分，11-20题每题4分，21-25填空题每题6分，探究创新题(7+8)共15分，答错/不答0分。'
  },
  {
    level: 4,
    levelName: 'LEVEL 4',
    gradeLabel: '4年级',
    durationMinutes: 75,
    totalScore: 115,
    questionCount: 27,
    themeColor: '#E08E1B',
    themeDark: '#B36A0B',
    bgColor: '#FFF7E8',
    thresholds: { S: 105, 'A+': 91, A: 72 },
    scoringSummary: '1-10题每题3分，11-20题每题4分，21-25填空题每题6分，探究创新题(7+8)共15分，答错/不答0分。'
  },
  {
    level: 5,
    levelName: 'LEVEL 5',
    gradeLabel: '5年级',
    durationMinutes: 75,
    totalScore: 115,
    questionCount: 27,
    themeColor: '#7339E5',
    themeDark: '#5521BA',
    bgColor: '#F4EEFF',
    thresholds: { S: 95, 'A+': 75, A: 59 },
    scoringSummary: '1-10题每题3分，11-20题每题4分，21-25填空题每题6分，探究创新题(7+8)共15分，答错/不答0分。'
  },
  {
    level: 6,
    levelName: 'LEVEL 6',
    gradeLabel: '6年级',
    durationMinutes: 75,
    totalScore: 115,
    questionCount: 27,
    themeColor: '#DF1D7A',
    themeDark: '#B0125E',
    bgColor: '#FFF0F7',
    thresholds: { S: 92, 'A+': 75, A: 59 },
    scoringSummary: '1-10题每题3分，11-20题每题4分，21-25填空题每题6分，探究创新题(7+8)共15分，答错/不答0分。'
  }
];

// 152 道样题（L1–L6）已逐题核验的官方核心素养与 SOLO 思维层级标签（源自 6 册印刷版 PDF 题头）
const SAMPLE_TAGS = {
  1: [
    'lM', 'sU', 'nM', 'iaM', 'aU', 'sM', 'nU', 'sM', 'sR', 'iaU',
    'lsM', 'inR', 'lpR', 'sR', 'nR', 'sE', 'ilR', 'sM', 'lR', 'sR',
    'lE', 'sU'
  ],
  2: [
    'iR', 'nM', 'nR', 'anM', 'lR', 'lsR', 'ilM', 'slE', 'ilM', 'sU',
    'lR', 'slM', 'lnR', 'lnR', 'lR', 'liR', 'lnE', 'lnE', 'laR', 'lsR',
    'lR', 'lE'
  ],
  3: [
    'sM', 'isM', 'iM', 'snM', 'lR', 'nlR', 'sR', 'lnR', 'nilR', 'sniR',
    'lsR', 'nlM', 'inR', 'lR', 'saR', 'sR', 'lnR', 'laE', 'lE', 'sR',
    'lE', 'nlM', 'lsR', 'nR', 'lR',
    'nlE', 'nlE'
  ],
  4: [
    'iM', 'sR', 'slR', 'snR', 'iM', 'nlR', 'sR', 'snR', 'anM', 'ilR',
    'slR', 'lnR', 'sE', 'nlR', 'alE', 'sR', 'lR', 'anR', 'sR', 'saR',
    'iM', 'lE', 'nlR', 'lnR', 'lE',
    'slE', 'slE'
  ],
  5: [
    'sM', 'sM', 'nR', 'nR', 'nR', 'iM', 'sR', 'inR', 'iM', 'liR',
    'sR', 'nM', 'lR', 'nlR', 'lnR', 'lnR', 'lnR', 'iM', 'snE', 'lR',
    'aR', 'nE', 'lnR', 'slE', 'snE',
    'slE', 'slE'
  ],
  6: [
    'lnR', 'slR', 'nM', 'lnR', 'inM', 'snR', 'ilM', 'slR', 'lR', 'nlR',
    'nlR', 'lnR', 'lR', 'snM', 'lR', 'lnR', 'inE', 'lnR', 'snR', 'snR',
    'nlR', 'lnR', 'slE', 'lnR', 'lsE',
    'lnE', 'lnE'
  ]
};

function parseExamTagsFromMakePy(makePyContent) {
  const tagsMatch = makePyContent.match(/tags=\{int\(z\[0\]\):z\.split\(\)\[1:\] for z in """([\s\S]*?)"""\.splitlines\(\)\}/);
  if (!tagsMatch) {
    throw new Error('Failed to parse `tags` block from batch6/make.py');
  }
  const regularTags = {};
  for (const line of tagsMatch[1].trim().split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    const lvl = Number(parts[0]);
    regularTags[lvl] = parts.slice(1);
  }

  const exmetaMatch = makePyContent.match(/exmeta=(\{[^\n]+\})/);
  if (!exmetaMatch) {
    throw new Error('Failed to parse `exmeta` block from batch6/make.py');
  }
  const exmeta = {};
  for (const m of exmetaMatch[1].matchAll(/(\d+):\['([^']+)','([^']+)'\]/g)) {
    exmeta[Number(m[1])] = [m[2], m[3]];
  }

  return { regularTags, exmeta };
}

function decodeTag(tagStr) {
  if (!tagStr) {
    return {
      competencies: [],
      competencyNames: [],
      soloLevel: null,
      soloName: null
    };
  }
  const soloCode = tagStr.slice(-1);
  const compCodes = tagStr.slice(0, -1).split('');
  if (!SOLO_TIERS[soloCode]) {
    throw new Error(`Unknown SOLO code "${soloCode}" in tag "${tagStr}"`);
  }
  for (const c of compCodes) {
    if (!COMPETENCIES[c]) {
      throw new Error(`Unknown competency code "${c}" in tag "${tagStr}"`);
    }
  }
  return {
    competencies: compCodes,
    competencyNames: compCodes.map((c) => COMPETENCIES[c].name),
    soloLevel: soloCode,
    soloName: SOLO_TIERS[soloCode].name
  };
}

function getQuestionMeta(level, index0, answer) {
  const isLow = level <= 2;
  const inquiryStart = isLow ? 20 : 25;
  const groupNo = index0 < inquiryStart ? index0 + 1 : inquiryStart + 1;
  const isInquiry = index0 >= inquiryStart;
  const subNo = isInquiry ? index0 - inquiryStart + 1 : null;

  let part;
  let partName;
  let score;
  if (isLow) {
    if (index0 < 5) {
      part = 'mcq';
      partName = '单项选择题';
      score = 3;
    } else if (index0 < 15) {
      part = 'mcq';
      partName = '单项选择题';
      score = 4;
    } else if (index0 < 20) {
      part = 'mcq';
      partName = '单项选择题';
      score = 5;
    } else {
      part = 'inquiry';
      partName = '探究创新题';
      score = subNo === 1 ? 7 : 8;
    }
  } else {
    if (index0 < 10) {
      part = 'mcq';
      partName = 'Part 1：单项选择题';
      score = 3;
    } else if (index0 < 20) {
      part = 'mcq';
      partName = 'Part 1：单项选择题';
      score = 4;
    } else if (index0 < 25) {
      part = 'fill';
      partName = 'Part 2：填空题';
      score = 6;
    } else {
      part = 'inquiry';
      partName = '探究创新题';
      score = subNo === 1 ? 7 : 8;
    }
  }

  const trimmedAnswer = String(answer).trim();
  const isChoice = /^[A-E]$/i.test(trimmedAnswer);
  const inputType = isChoice ? 'choice' : 'number';
  const displayNo = isInquiry ? `探究(${subNo})` : String(groupNo);
  const idSuffix = isInquiry
    ? `${String(groupNo).padStart(2, '0')}-${subNo}`
    : String(groupNo).padStart(2, '0');
  const imageFileName = isInquiry
    ? `q${String(groupNo).padStart(2, '0')}_${subNo}.webp`
    : `q${String(groupNo).padStart(2, '0')}.webp`;
  const contextImageFileName = isInquiry
    ? `q${String(groupNo).padStart(2, '0')}_context.webp`
    : null;

  return {
    seq: index0 + 1,
    groupNo,
    subNo,
    displayNo,
    idSuffix,
    part,
    partName,
    inputType,
    options: isChoice ? ['A', 'B', 'C', 'D', 'E'] : [],
    score,
    answer: isChoice ? trimmedAnswer.toUpperCase() : trimmedAnswer,
    imageFileName,
    contextImageFileName
  };
}

function findVideoMap(level, paperType) {
  const levelDir = path.join(PROJECT_ROOT, `L${level}`);
  const folderName = paperType === 'sample' ? `L${level}样题_new` : `L${level}真题_new`;
  const folderPath = path.join(levelDir, folderName);
  const map = new Map();
  if (!fs.existsSync(folderPath)) return map;

  const files = fs.readdirSync(folderPath).filter((f) => f.toLowerCase().endsWith('.mp4'));
  const inquiryNo = level <= 2 ? 21 : 26;
  for (const file of files) {
    const relPath = `L${level}/${folderName}/${file}`;
    const numMatch = file.match(/第(\d+)题/);
    if (numMatch) {
      map.set(Number(numMatch[1]), relPath);
    } else if (file.includes('探究创新')) {
      map.set(inquiryNo, relPath);
    }
  }
  return map;
}

function main() {
  const keysRaw = JSON.parse(fs.readFileSync(KEYS_JSON_PATH, 'utf8'));
  const makePyContent = fs.readFileSync(MAKE_PY_PATH, 'utf8');
  const { regularTags, exmeta } = parseExamTagsFromMakePy(makePyContent);

  fs.mkdirSync(path.join(DATA_DIR, 'config'), { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, 'questions'), { recursive: true });

  const buildVersion = '2026.12.28';
  const papers = [];
  const summary = {
    generatedAt: new Date().toISOString(),
    buildVersion,
    totalLevels: 6,
    totalPapers: 0,
    totalScorableQuestions: 0,
    taggedQuestions: 0,
    pendingTagQuestions: 0,
    matchedVideos: 0,
    paperChecks: []
  };

  for (const cfg of LEVEL_CONFIGS) {
    const { level } = cfg;
    const [sampleKeys, examKeys] = keysRaw[level - 1];
    const levelQuestions = [];

    const paperDefs = [
      {
        paperType: 'sample',
        paperTypeSlug: 'sample',
        paperTypeName: '官方样题',
        keys: sampleKeys
      },
      {
        paperType: 'exam',
        paperTypeSlug: 'exam_202611',
        paperTypeName: '2026年11月真题',
        keys: examKeys
      }
    ];

    for (const def of paperDefs) {
      const paperId = `L${level}-${def.paperType === 'sample' ? 'sample' : 'exam-202611'}`;
      const videoMap = findVideoMap(level, def.paperType);
      const expectedCount = cfg.questionCount;
      if (def.keys.length !== expectedCount) {
        throw new Error(`${paperId}: expected ${expectedCount} answers, got ${def.keys.length}`);
      }

      const paperQuestions = [];
      let sumScore = 0;

      for (let i = 0; i < def.keys.length; i++) {
        const meta = getQuestionMeta(level, i, def.keys[i]);
        sumScore += meta.score;

        let tagInfo;
        let tagSource;
        if (def.paperType === 'exam') {
          const isInquiry = meta.part === 'inquiry';
          const rawTag = isInquiry
            ? exmeta[level][meta.subNo - 1]
            : regularTags[level][i];
          tagInfo = decodeTag(rawTag);
          tagSource = 'batch6_verified';
          summary.taggedQuestions += 1;
        } else {
          const rawTag = SAMPLE_TAGS[level][i];
          tagInfo = decodeTag(rawTag);
          tagSource = 'pdf_verified';
          summary.taggedQuestions += 1;
        }

        const videoFile = videoMap.get(meta.groupNo) || null;
        if (videoFile) summary.matchedVideos += 1;

        paperQuestions.push({
          questionId: `${paperId}-${meta.idSuffix}`,
          paperId,
          level,
          paperType: def.paperType,
          seq: meta.seq,
          groupNo: meta.groupNo,
          subNo: meta.subNo,
          displayNo: meta.displayNo,
          part: meta.part,
          partName: meta.partName,
          inputType: meta.inputType,
          options: meta.options,
          score: meta.score,
          answer: meta.answer,
          competencies: tagInfo.competencies,
          competencyNames: tagInfo.competencyNames,
          soloLevel: tagInfo.soloLevel,
          soloName: tagInfo.soloName,
          image: `questions/L${level}/${def.paperTypeSlug}/${meta.imageFileName}`,
          contextImage: meta.contextImageFileName
            ? `questions/L${level}/${def.paperTypeSlug}/${meta.contextImageFileName}`
            : null,
          summary: '',
          videoFile,
          tagSource
        });
      }

      if (sumScore !== cfg.totalScore) {
        throw new Error(`${paperId}: total score mismatch (${sumScore} vs ${cfg.totalScore})`);
      }

      papers.push({
        paperId,
        level,
        levelName: cfg.levelName,
        gradeLabel: cfg.gradeLabel,
        paperType: def.paperType,
        paperTypeName: def.paperTypeName,
        title: `${cfg.levelName} · ${def.paperTypeName}`,
        durationMinutes: cfg.durationMinutes,
        totalScore: cfg.totalScore,
        questionCount: paperQuestions.length,
        choiceCount: paperQuestions.filter((q) => q.inputType === 'choice').length,
        numberCount: paperQuestions.filter((q) => q.inputType === 'number').length,
        themeColor: cfg.themeColor,
        themeDark: cfg.themeDark,
        bgColor: cfg.bgColor,
        thresholds: cfg.thresholds,
        scoringSummary: cfg.scoringSummary,
        dataFile: `questions/L${level}.json`,
        version: buildVersion
      });

      levelQuestions.push(...paperQuestions);
      summary.totalPapers += 1;
      summary.totalScorableQuestions += paperQuestions.length;
      summary.paperChecks.push({
        paperId,
        questionCount: paperQuestions.length,
        totalScore: sumScore,
        choiceCount: paperQuestions.filter((q) => q.inputType === 'choice').length,
        numberCount: paperQuestions.filter((q) => q.inputType === 'number').length,
        taggedCount: paperQuestions.filter((q) => q.competencies.length > 0).length,
        videoMappedCount: paperQuestions.filter((q) => Boolean(q.videoFile)).length
      });
    }

    fs.writeFileSync(
      path.join(DATA_DIR, 'questions', `L${level}.json`),
      JSON.stringify({ level, version: buildVersion, questions: levelQuestions }, null, 2),
      'utf8'
    );
  }

  fs.writeFileSync(
    path.join(DATA_DIR, 'config', 'levels.json'),
    JSON.stringify(
      {
        version: buildVersion,
        competencies: COMPETENCIES,
        soloTiers: SOLO_TIERS,
        awardTiers: AWARD_TIERS,
        levels: LEVEL_CONFIGS
      },
      null,
      2
    ),
    'utf8'
  );

  fs.writeFileSync(
    path.join(DATA_DIR, 'papers.json'),
    JSON.stringify({ version: buildVersion, papers }, null, 2),
    'utf8'
  );

  fs.writeFileSync(
    path.join(DATA_DIR, 'summary.json'),
    JSON.stringify(summary, null, 2),
    'utf8'
  );

  console.log('✅ Question bank built and verified successfully!');
  console.log(`   Papers: ${summary.totalPapers}`);
  console.log(`   Scorable Questions: ${summary.totalScorableQuestions}`);
  console.log(`   Verified Competency/SOLO Tags (Exam): ${summary.taggedQuestions}`);
  console.log(`   Pending PDF Tag Extraction (Sample): ${summary.pendingTagQuestions}`);
  console.log(`   Video-Linked Questions (Phase 2 ready): ${summary.matchedVideos}/${summary.totalScorableQuestions}`);
}

main();
