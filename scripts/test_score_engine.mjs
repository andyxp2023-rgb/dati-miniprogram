#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAnswer, generateReport } from './score_engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');

const config = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config', 'levels.json'), 'utf8'));
const { papers } = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'papers.json'), 'utf8'));

function loadPaperQuestions(paper) {
  const { questions } = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, paper.dataFile), 'utf8')
  );
  return questions.filter((q) => q.paperId === paper.paperId);
}

// 1. 测试答案规范化（大小写、空格、全角数字、千分位逗号）
assert.equal(normalizeAnswer(' c ', 'choice'), 'C');
assert.equal(normalizeAnswer('（b）', 'choice'), 'B');
assert.equal(normalizeAnswer(' ７８,９２４ ', 'number'), '78924');
assert.equal(normalizeAnswer('005', 'number'), '5');
assert.equal(normalizeAnswer('0', 'number'), '0');
assert.equal(normalizeAnswer('', 'number'), '');

// 2. 测试全部 12 套试卷满分答卷 => 必得满分且评定 S（数智通极）
for (const paper of papers) {
  const questions = loadPaperQuestions(paper);
  const perfectAnswers = Object.fromEntries(questions.map((q) => [q.questionId, q.answer]));
  const report = generateReport({
    paper,
    questions,
    answers: perfectAnswers,
    config,
    durationSeconds: 1800
  });
  assert.equal(report.totalScore, paper.totalScore, `${paper.paperId} perfect score`);
  assert.equal(report.correctCount, paper.questionCount, `${paper.paperId} perfect count`);
  assert.equal(report.wrongQuestionIds.length, 0);
  assert.equal(report.rating.code, 'S');
  assert.equal(report.rating.awardName, '数智通极');
}

// 3. 测试 L3 真题真实模拟答卷（含全角数字填空 + 部分错题 + 未答题）
const l3Exam = papers.find((p) => p.paperId === 'L3-exam-202611');
const l3Questions = loadPaperQuestions(l3Exam);
const mockAnswers = {};
for (const q of l3Questions) {
  if (q.seq <= 18) {
    mockAnswers[q.questionId] = q.answer.toLowerCase(); // 1-10(30) + 11-18(32) = 62 分
  } else if (q.seq === 21) {
    mockAnswers[q.questionId] = ' １３ '; // 全角数字填空正确 (+6 => 68 分)
  } else if (q.seq === 22) {
    mockAnswers[q.questionId] = '3'; // 正确 (+6 => 74 分)
  } else if (q.seq === 26) {
    mockAnswers[q.questionId] = 'C'; // 探究(1)正确 (+7 => 81 分)
  } else if (q.seq === 19 || q.seq === 20) {
    mockAnswers[q.questionId] = 'A'; // 模拟答错
  }
  // 23, 24, 25, 27 留空
}

const l3Report = generateReport({
  paper: l3Exam,
  questions: l3Questions,
  answers: mockAnswers,
  config,
  durationSeconds: 3210
});

assert.equal(l3Report.totalScore, 81);
assert.equal(l3Report.maxScore, 115);
assert.equal(l3Report.correctCount, 21);
assert.equal(l3Report.unansweredCount, 4);
assert.equal(l3Report.rating.code, 'A'); // L3 分数线 S=100, A+=86, A=69 => 81 为 A
assert.equal(l3Report.rating.awardName, '数智开蒙');
assert.equal(l3Report.rating.nextTierCode, 'A+');
assert.equal(l3Report.rating.nextTierGap, 5);
assert.ok(l3Report.competencyStats.some((c) => c.hasData && c.code === 'l'));
assert.ok(l3Report.soloStats.some((s) => s.hasData && s.code === 'E'));
assert.ok(l3Report.diagnosis.headline.includes('81/115'));

// 4. 测试交白卷与仅答对 2 题边界
const l1Exam = papers.find((p) => p.paperId === 'L1-exam-202611');
const l1Questions = loadPaperQuestions(l1Exam);
const blankReport = generateReport({ paper: l1Exam, questions: l1Questions, answers: {}, config });
assert.equal(blankReport.totalScore, 0);
assert.equal(blankReport.rating.code, 'C');

const twoCorrect = {
  [l1Questions[0].questionId]: l1Questions[0].answer,
  [l1Questions[1].questionId]: l1Questions[1].answer
};
const bPlusReport = generateReport({ paper: l1Exam, questions: l1Questions, answers: twoCorrect, config });
assert.equal(bPlusReport.totalScore, 6);
assert.equal(bPlusReport.rating.code, 'B+');
assert.equal(bPlusReport.rating.awardName, '数智之星');

console.log('✅ All score_engine unit tests passed!');
console.log('   Sample L3 exam diagnosis:', l3Report.diagnosis.headline);
console.log('   Strengths:', l3Report.diagnosis.strengths.join(' | '));
console.log('   Weaknesses:', l3Report.diagnosis.weaknesses.join(' | '));
console.log('   SOLO Insight:', l3Report.diagnosis.soloInsight);
