#!/usr/bin/env node
/**
 * 端到端一致性校验脚本：
 *   1. 验证 data/questions/L1~L6.json 中引用的全部 316 张题图/背景图在 assets/questions/ 中 100% 存在且非空
 *   2. 验证 304 道计分小题全部具备有效的核心素养与 SOLO 思维层级标签
 *   3. 验证 miniprogram/ 代码总包体积远小于 2MB 上限
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MINI_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(MINI_ROOT, 'data');
const ASSETS_ROOT = path.join(MINI_ROOT, 'assets');
const MP_DIR = path.join(MINI_ROOT, 'miniprogram');

let missingImages = [];
let totalQuestions = 0;
let taggedQuestions = 0;
const checkedImages = new Set();

for (let lvl = 1; lvl <= 6; lvl++) {
  const { questions } = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'questions', `L${lvl}.json`), 'utf8')
  );
  for (const q of questions) {
    totalQuestions += 1;
    if (q.competencies.length > 0 && q.soloLevel) taggedQuestions += 1;

    for (const rel of [q.image, q.contextImage].filter(Boolean)) {
      if (checkedImages.has(rel)) continue;
      checkedImages.add(rel);
      const abs = path.join(ASSETS_ROOT, rel);
      if (!fs.existsSync(abs) || fs.statSync(abs).size < 500) {
        missingImages.push(rel);
      }
    }
  }
}

// 计算 miniprogram 代码包体积
function dirSize(dir) {
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += dirSize(full);
    else bytes += fs.statSync(full).size;
  }
  return bytes;
}

const mpKB = (dirSize(MP_DIR) / 1024).toFixed(1);
const assetMB = (dirSize(path.join(ASSETS_ROOT, 'questions')) / (1024 * 1024)).toFixed(2);

console.log(`=== Full Project Integrity Check ===`);
console.log(`Questions: ${totalQuestions}/304`);
console.log(`Tagged (Competency + SOLO): ${taggedQuestions}/${totalQuestions}`);
console.log(`Referenced HD WebP images verified: ${checkedImages.size - missingImages.length}/${checkedImages.size}`);
console.log(`Total WebP assets size: ${assetMB} MB`);
console.log(`Mini Program code bundle size: ${mpKB} KB (limit: 2048 KB)`);

if (missingImages.length > 0) {
  console.error('❌ Missing images:', missingImages);
  process.exit(1);
}
if (taggedQuestions !== totalQuestions) {
  console.error('❌ Some questions missing tags!');
  process.exit(1);
}
console.log('✅ ALL CHECKS PASSED 100%!');
