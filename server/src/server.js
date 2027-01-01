import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import {
  ADMIN_WEB_DIR,
  ASSETS_DIR,
  MINI_ROOT,
  getDb,
  hydratePaperRow,
  hydrateQuestionRow,
  loadLevelConfig,
  seedDatabase
} from './db.js';
import { createStudentAuthMiddleware, resolveWechatOpenId, signToken } from './auth.js';
import { maskPhone, verifyPassword } from './password.js';
import { generateReport, gradeQuestion } from './score-engine.js';
import { createAdminRouter } from './admin-routes.js';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (process.env[k] === undefined) {
      process.env[k] = v;
    }
  }
}

loadDotEnv();

export function createApp({ dbPath = null } = {}) {
  const db = getDb(dbPath);
  const config = loadLevelConfig();
  const authMiddleware = createStudentAuthMiddleware(db);

  const existingPapers = db.prepare('SELECT COUNT(*) AS cnt FROM papers').get().cnt;
  if (existingPapers === 0) {
    const seeded = seedDatabase(db);
    console.log(`[sxhw-api] Auto-seeded ${seeded.papers} papers & ${seeded.questions} questions.`);
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  // 静态高清题图服务
  app.use(
    '/static/questions',
    express.static(ASSETS_DIR, {
      maxAge: '365d',
      immutable: true
    })
  );

  // 静态毛毡机器人等图标资源（供管理后台使用）
  const mascotDir = path.join(MINI_ROOT, 'miniprogram', 'assets', 'mascot');
  if (fs.existsSync(mascotDir)) {
    app.use('/static/mascot', express.static(mascotDir, { maxAge: '30d' }));
  }

  // 托管业务管理后台网页 (/admin)
  if (fs.existsSync(ADMIN_WEB_DIR)) {
    app.use('/admin', express.static(ADMIN_WEB_DIR));
    app.get('/admin', (_req, res) => {
      res.sendFile(path.join(ADMIN_WEB_DIR, 'index.html'));
    });
  }

  function toImageUrl(req, relPath) {
    if (!relPath) return null;
    if (/^https?:\/\//i.test(relPath)) return relPath;
    const base = (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const cleaned = relPath.replace(/^\/+/, '');
    if (cleaned.startsWith('questions/')) {
      return `${base}/static/${cleaned}`;
    }
    return `${base}/static/questions/${cleaned}`;
  }

  function decorateQuestionUrls(req, q) {
    return {
      ...q,
      imageUrl: toImageUrl(req, q.image),
      contextImageUrl: toImageUrl(req, q.contextImage)
    };
  }

  function upsertMistake(userId, question, wrongAnswer, now) {
    const existing = db
      .prepare('SELECT id, wrong_count FROM mistakes WHERE user_id = ? AND question_id = ?')
      .get(userId, question.questionId);
    if (existing) {
      db.prepare(
        `UPDATE mistakes
         SET wrong_count = wrong_count + 1,
             last_wrong_answer = ?,
             mastered = 0,
             updated_at = ?
         WHERE id = ?`
      ).run(wrongAnswer || '', now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO mistakes (
          user_id, question_id, paper_id, level, paper_type,
          wrong_count, last_wrong_answer, mastered, error_reasons_json, reflection,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, 0, '[]', '', ?, ?)`
      ).run(
        userId,
        question.questionId,
        question.paperId,
        question.level,
        question.paperType,
        wrongAnswer || '',
        now,
        now
      );
    }
  }

  // 挂载业务管理后台接口 (/api/admin/*)
  app.use('/api/admin', createAdminRouter({ db, config, toImageUrl }));

  // 1. 健康检查
  app.get('/api/health', (_req, res) => {
    const pCnt = db.prepare('SELECT COUNT(*) AS cnt FROM papers').get().cnt;
    const qCnt = db.prepare('SELECT COUNT(*) AS cnt FROM questions').get().cnt;
    res.json({
      ok: true,
      service: 'sxhw-mif-api',
      papers: pCnt,
      questions: qCnt,
      adminPortal: '/admin',
      time: new Date().toISOString()
    });
  });

  // 2. 全局级别与维度配置（公开可读）
  app.get('/api/config', (_req, res) => {
    res.json({ ok: true, data: config });
  });

  // 3. 公开试卷目录（未登录也可浏览首页结构，100% 符合微信审核不强制拦截首页规范！）
  app.get('/api/public/papers', (_req, res) => {
    const rows = db.prepare('SELECT * FROM papers ORDER BY level ASC, paper_type DESC').all();
    res.json({
      ok: true,
      data: {
        papers: rows.map((r) => ({ ...hydratePaperRow(r), userStats: null })),
        levels: config.levels
      }
    });
  });

  // 4. 白名单学员手机号 + 密码登录（核心登录接口）
  app.post('/api/auth/phone-login', async (req, res) => {
    try {
      const { phone, password } = req.body || {};
      const cleanPhone = String(phone || '').replace(/[\s-]/g, '').trim();
      const pwd = String(password || '');

      if (!cleanPhone || !pwd) {
        return res.status(400).json({ ok: false, error: '请输入手机号和密码' });
      }

      const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(cleanPhone);
      if (!user) {
        return res.status(401).json({ ok: false, error: '该账号不在白名单内，请联系老师开通' });
      }
      if (user.status !== 'active') {
        return res.status(403).json({ ok: false, code: 'ACCOUNT_FROZEN', error: '该账号已被冻结，请联系老师处理' });
      }
      if (!verifyPassword(pwd, user.password_hash)) {
        return res.status(401).json({ ok: false, error: '账号或密码错误' });
      }

      const now = Date.now();
      db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, user.id);

      const token = signToken({ uid: user.id, phone: user.phone, scope: 'student' });
      res.json({
        ok: true,
        data: {
          token,
          loginMode: 'whitelist_phone',
          user: {
            id: user.id,
            phone: user.phone,
            maskedPhone: maskPhone(user.phone),
            realName: user.real_name || user.nickname,
            nickname: user.real_name || user.nickname,
            currentLevel: user.current_level,
            orgCode: user.org_code || ''
          }
        }
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message || '登录失败' });
    }
  });

  // 兼容保留：微信静默登录（当后台关闭强制白名单模式时可用）
  app.post('/api/auth/wx-login', async (req, res) => {
    try {
      const setting = db.prepare("SELECT value FROM system_settings WHERE key = 'require_whitelist_login'").get();
      if (setting && setting.value === 'true') {
        return res.status(403).json({
          ok: false,
          code: 'WHITELIST_REQUIRED',
          error: '请使用白名单手机号与密码登录'
        });
      }
      const { code, devUserKey, orgCode } = req.body || {};
      const resolved = await resolveWechatOpenId({ code, devUserKey });
      const now = Date.now();

      let user = db.prepare('SELECT * FROM users WHERE openid = ?').get(resolved.openid);
      if (!user) {
        const info = db
          .prepare(
            `INSERT INTO users (openid, unionid, nickname, current_level, org_code, status, created_at, updated_at)
             VALUES (?, ?, '数学小达人', 1, ?, 'active', ?, ?)`
          )
          .run(resolved.openid, resolved.unionid, String(orgCode || '').slice(0, 32), now, now);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      }

      const token = signToken({ uid: user.id, openid: user.openid, scope: 'student' });
      res.json({
        ok: true,
        data: {
          token,
          loginMode: resolved.mode,
          user: {
            id: user.id,
            nickname: user.nickname,
            currentLevel: user.current_level,
            orgCode: user.org_code
          }
        }
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message || '登录失败' });
    }
  });

  // 5. 个人学习档案与统计
  app.get('/api/profile', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!user) return res.status(404).json({ ok: false, error: '用户不存在' });

    const attemptStats = db
      .prepare(
        `SELECT COUNT(*) AS attemptCount,
                COUNT(DISTINCT paper_id) AS completedPapers,
                COALESCE(SUM(total_count), 0) AS totalQuestionsAnswered,
                COALESCE(SUM(correct_count), 0) AS totalCorrect
         FROM attempt_records
         WHERE user_id = ?`
      )
      .get(uid);

    const mistakeStats = db
      .prepare(
        `SELECT COUNT(*) AS totalMistakes,
                COALESCE(SUM(CASE WHEN mastered = 0 THEN 1 ELSE 0 END), 0) AS pendingMistakes,
                COALESCE(SUM(CASE WHEN mastered = 1 THEN 1 ELSE 0 END), 0) AS masteredMistakes
         FROM mistakes
         WHERE user_id = ?`
      )
      .get(uid);

    res.json({
      ok: true,
      data: {
        user: {
          id: user.id,
          phone: user.phone || '',
          maskedPhone: maskPhone(user.phone),
          realName: user.real_name || user.nickname,
          nickname: user.nickname || user.real_name,
          currentLevel: user.current_level,
          orgCode: user.org_code || ''
        },
        stats: {
          attemptCount: attemptStats.attemptCount,
          completedPapers: attemptStats.completedPapers,
          totalQuestionsAnswered: attemptStats.totalQuestionsAnswered,
          totalCorrect: attemptStats.totalCorrect,
          overallAccuracy:
            attemptStats.totalQuestionsAnswered > 0
              ? Math.round((attemptStats.totalCorrect / attemptStats.totalQuestionsAnswered) * 1000) / 1000
              : 0,
          totalMistakes: mistakeStats.totalMistakes,
          pendingMistakes: mistakeStats.pendingMistakes,
          masteredMistakes: mistakeStats.masteredMistakes
        }
      }
    });
  });

  app.patch('/api/profile', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const { nickname, currentLevel, orgCode } = req.body || {};
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!user) return res.status(404).json({ ok: false, error: '用户不存在' });

    const nextNick =
      typeof nickname === 'string' && nickname.trim() ? nickname.trim().slice(0, 24) : user.nickname;
    const nextLevel =
      Number.isInteger(Number(currentLevel)) && Number(currentLevel) >= 1 && Number(currentLevel) <= 6
        ? Number(currentLevel)
        : user.current_level;
    const nextOrg =
      typeof orgCode === 'string' && !user.org_code ? orgCode.trim().slice(0, 32) : user.org_code;

    db.prepare(
      'UPDATE users SET nickname = ?, current_level = ?, org_code = ?, updated_at = ? WHERE id = ?'
    ).run(nextNick, nextLevel, nextOrg, Date.now(), uid);

    res.json({
      ok: true,
      data: {
        id: uid,
        phone: user.phone || '',
        maskedPhone: maskPhone(user.phone),
        nickname: nextNick,
        currentLevel: nextLevel,
        orgCode: nextOrg
      }
    });
  });

  // 6. 获取 L1-L6 全部 12 套试卷及当前学员作答概览
  app.get('/api/papers', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const levelFilter = req.query.level ? Number(req.query.level) : null;

    const rows = levelFilter
      ? db.prepare('SELECT * FROM papers WHERE level = ? ORDER BY level ASC, paper_type DESC').all(levelFilter)
      : db.prepare('SELECT * FROM papers ORDER BY level ASC, paper_type DESC').all();

    const bestRows = db
      .prepare(
        `SELECT paper_id,
                COUNT(*) AS attemptCount,
                MAX(total_score) AS bestScore,
                MAX(submitted_at) AS lastSubmittedAt
         FROM attempt_records
         WHERE user_id = ?
         GROUP BY paper_id`
      )
      .all(uid);
    const bestMap = new Map(bestRows.map((r) => [r.paper_id, r]));

    const ratingMap = new Map();
    for (const pid of bestMap.keys()) {
      const top = db
        .prepare(
          `SELECT rating_code, award_name, attempt_id
           FROM attempt_records
           WHERE user_id = ? AND paper_id = ?
           ORDER BY total_score DESC, submitted_at DESC
           LIMIT 1`
        )
        .get(uid, pid);
      if (top) ratingMap.set(pid, top);
    }

    const papers = rows.map((row) => {
      const p = hydratePaperRow(row);
      const stat = bestMap.get(p.paperId);
      const top = ratingMap.get(p.paperId);
      return {
        ...p,
        userStats: stat
          ? {
              attemptCount: stat.attemptCount,
              bestScore: stat.bestScore,
              bestRatingCode: top?.rating_code || null,
              bestAwardName: top?.award_name || null,
              bestAttemptId: top?.attempt_id || null,
              lastSubmittedAt: stat.lastSubmittedAt
            }
          : null
      };
    });

    res.json({ ok: true, data: { papers, levels: config.levels } });
  });

  // 7. 获取单套试卷的题目列表（不含标准答案！）
  app.get('/api/papers/:paperId/questions', authMiddleware, (req, res) => {
    const paperRow = db.prepare('SELECT * FROM papers WHERE paper_id = ?').get(req.params.paperId);
    if (!paperRow) return res.status(404).json({ ok: false, error: '试卷不存在' });

    const qRows = db
      .prepare('SELECT * FROM questions WHERE paper_id = ? ORDER BY seq ASC')
      .all(req.params.paperId);

    const paper = hydratePaperRow(paperRow);
    const questions = qRows.map((r) => decorateQuestionUrls(req, hydrateQuestionRow(r, { includeAnswer: false })));

    res.json({ ok: true, data: { paper, questions } });
  });

  // 8. 自由练习模式：单题即时校验
  app.post('/api/attempts/check-one', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const { questionId, answer } = req.body || {};
    if (!questionId) return res.status(400).json({ ok: false, error: '缺少 questionId' });

    const qRow = db.prepare('SELECT * FROM questions WHERE question_id = ?').get(questionId);
    if (!qRow) return res.status(404).json({ ok: false, error: '题目不存在' });

    const question = hydrateQuestionRow(qRow, { includeAnswer: true });
    const result = gradeQuestion(question, answer);

    if (result.isAnswered && !result.isCorrect) {
      upsertMistake(uid, question, result.userAnswer, Date.now());
    }

    res.json({ ok: true, data: result });
  });

  // 9. 交卷判分 + 生成《多维素养测评报告》+ 自动沉淀错题本
  app.post('/api/attempts/submit', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const { paperId, answers = {}, mode = 'exam', durationSeconds = 0 } = req.body || {};
    if (!paperId) return res.status(400).json({ ok: false, error: '缺少 paperId' });

    const paperRow = db.prepare('SELECT * FROM papers WHERE paper_id = ?').get(paperId);
    if (!paperRow) return res.status(404).json({ ok: false, error: '试卷不存在' });

    const qRows = db
      .prepare('SELECT * FROM questions WHERE paper_id = ? ORDER BY seq ASC')
      .all(paperId);

    const paper = hydratePaperRow(paperRow);
    const questions = qRows.map((r) => hydrateQuestionRow(r, { includeAnswer: true }));
    const report = generateReport({
      paper,
      questions,
      answers,
      config,
      durationSeconds: Math.max(0, Math.round(Number(durationSeconds) || 0))
    });

    const enrichedItems = report.itemResults.map((item) => ({
      ...item,
      imageUrl: toImageUrl(req, item.image),
      contextImageUrl: toImageUrl(req, item.contextImage)
    }));
    const fullReport = {
      ...report,
      paperThemeColor: paper.themeColor,
      paperBgColor: paper.bgColor,
      thresholds: paper.thresholds,
      itemResults: enrichedItems
    };

    const attemptId = `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const now = Date.now();
    const user = db.prepare('SELECT org_code FROM users WHERE id = ?').get(uid);
    const qMap = new Map(questions.map((q) => [q.questionId, q]));

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO attempt_records (
          attempt_id, user_id, paper_id, level, paper_type, mode,
          total_score, max_score, correct_count, total_count,
          rating_code, award_name, duration_seconds, answers_json, report_json,
          org_code, submitted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        attemptId,
        uid,
        paper.paperId,
        paper.level,
        paper.paperType,
        mode === 'practice' ? 'practice' : 'exam',
        report.totalScore,
        report.maxScore,
        report.correctCount,
        report.totalCount,
        report.rating.code,
        report.rating.awardName,
        report.durationSeconds,
        JSON.stringify(answers),
        JSON.stringify(fullReport),
        user?.org_code || '',
        now
      );

      for (const item of report.itemResults) {
        if (!item.isCorrect) {
          const q = qMap.get(item.questionId);
          if (q) upsertMistake(uid, q, item.userAnswer, now);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.json({
      ok: true,
      data: {
        attemptId,
        submittedAt: now,
        mode: mode === 'practice' ? 'practice' : 'exam',
        report: fullReport
      }
    });
  });

  // 10. 作答记录列表 & 单份报告详情
  app.get('/api/attempts', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const level = req.query.level ? Number(req.query.level) : null;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    const sql = level
      ? `SELECT a.attempt_id, a.paper_id, a.level, a.paper_type, a.mode,
                a.total_score, a.max_score, a.correct_count, a.total_count,
                a.rating_code, a.award_name, a.duration_seconds, a.submitted_at,
                p.title AS paper_title, p.theme_color, p.bg_color
         FROM attempt_records a
         LEFT JOIN papers p ON p.paper_id = a.paper_id
         WHERE a.user_id = ? AND a.level = ?
         ORDER BY a.submitted_at DESC
         LIMIT ?`
      : `SELECT a.attempt_id, a.paper_id, a.level, a.paper_type, a.mode,
                a.total_score, a.max_score, a.correct_count, a.total_count,
                a.rating_code, a.award_name, a.duration_seconds, a.submitted_at,
                p.title AS paper_title, p.theme_color, p.bg_color
         FROM attempt_records a
         LEFT JOIN papers p ON p.paper_id = a.paper_id
         WHERE a.user_id = ?
         ORDER BY a.submitted_at DESC
         LIMIT ?`;

    const rows = level ? db.prepare(sql).all(uid, level, limit) : db.prepare(sql).all(uid, limit);
    const items = rows.map((r) => ({
      attemptId: r.attempt_id,
      paperId: r.paper_id,
      paperTitle: r.paper_title,
      level: r.level,
      paperType: r.paper_type,
      mode: r.mode,
      totalScore: r.total_score,
      maxScore: r.max_score,
      correctCount: r.correct_count,
      totalCount: r.total_count,
      accuracy: r.total_count ? Math.round((r.correct_count / r.total_count) * 1000) / 1000 : 0,
      ratingCode: r.rating_code,
      awardName: r.award_name,
      durationSeconds: r.duration_seconds,
      themeColor: r.theme_color,
      bgColor: r.bg_color,
      submittedAt: r.submitted_at
    }));

    res.json({ ok: true, data: { items } });
  });

  app.get('/api/attempts/:attemptId', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const row = db
      .prepare('SELECT * FROM attempt_records WHERE attempt_id = ? AND user_id = ?')
      .get(req.params.attemptId, uid);
    if (!row) return res.status(404).json({ ok: false, error: '作答报告不存在' });

    const report = JSON.parse(row.report_json);
    if (Array.isArray(report.itemResults)) {
      report.itemResults = report.itemResults.map((item) => ({
        ...item,
        imageUrl: toImageUrl(req, item.image),
        contextImageUrl: toImageUrl(req, item.contextImage)
      }));
    }

    res.json({
      ok: true,
      data: {
        attemptId: row.attempt_id,
        mode: row.mode,
        submittedAt: row.submitted_at,
        report
      }
    });
  });

  // 11. 错题本列表、三栏反思更新、错题重练
  app.get('/api/mistakes', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const level = req.query.level ? Number(req.query.level) : null;
    const masteredParam = req.query.mastered;
    const competency = req.query.competency ? String(req.query.competency).trim() : null;

    const where = ['m.user_id = ?'];
    const params = [uid];
    if (level) {
      where.push('m.level = ?');
      params.push(level);
    }
    if (masteredParam === '0' || masteredParam === '1') {
      where.push('m.mastered = ?');
      params.push(Number(masteredParam));
    }

    const rows = db
      .prepare(
        `SELECT m.*,
                q.seq, q.display_no, q.part, q.part_name, q.input_type, q.options_json,
                q.score, q.answer, q.competencies_json, q.competency_names_json,
                q.solo_level, q.solo_name, q.image, q.context_image,
                p.title AS paper_title, p.theme_color, p.bg_color
         FROM mistakes m
         JOIN questions q ON q.question_id = m.question_id
         JOIN papers p ON p.paper_id = m.paper_id
         WHERE ${where.join(' AND ')}
         ORDER BY m.mastered ASC, m.updated_at DESC`
      )
      .all(...params);

    let items = rows.map((r) => {
      const comps = JSON.parse(r.competencies_json);
      return {
        id: r.id,
        questionId: r.question_id,
        paperId: r.paper_id,
        paperTitle: r.paper_title,
        level: r.level,
        paperType: r.paper_type,
        seq: r.seq,
        displayNo: r.display_no,
        part: r.part,
        partName: r.part_name,
        inputType: r.input_type,
        options: JSON.parse(r.options_json),
        score: r.score,
        correctAnswer: r.answer,
        competencies: comps,
        competencyNames: JSON.parse(r.competency_names_json),
        soloLevel: r.solo_level,
        soloName: r.solo_name,
        imageUrl: toImageUrl(req, r.image),
        contextImageUrl: toImageUrl(req, r.context_image),
        themeColor: r.theme_color,
        bgColor: r.bg_color,
        wrongCount: r.wrong_count,
        lastWrongAnswer: r.last_wrong_answer,
        mastered: Boolean(r.mastered),
        errorReasons: JSON.parse(r.error_reasons_json || '[]'),
        reflection: r.reflection || '',
        updatedAt: r.updated_at
      };
    });

    if (competency) {
      items = items.filter((it) => it.competencies.includes(competency));
    }

    res.json({ ok: true, data: { items } });
  });

  app.patch('/api/mistakes/:questionId', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const { questionId } = req.params;
    const existing = db
      .prepare('SELECT * FROM mistakes WHERE user_id = ? AND question_id = ?')
      .get(uid, questionId);
    if (!existing) return res.status(404).json({ ok: false, error: '错题记录不存在' });

    const { errorReasons, reflection, mastered } = req.body || {};
    const nextReasons = Array.isArray(errorReasons)
      ? JSON.stringify(errorReasons.map((s) => String(s).slice(0, 20)).slice(0, 8))
      : existing.error_reasons_json;
    const nextReflection =
      typeof reflection === 'string' ? reflection.slice(0, 500) : existing.reflection;
    const nextMastered =
      typeof mastered === 'boolean' ? (mastered ? 1 : 0) : existing.mastered;
    const now = Date.now();

    db.prepare(
      `UPDATE mistakes
       SET error_reasons_json = ?, reflection = ?, mastered = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextReasons, nextReflection, nextMastered, now, existing.id);

    res.json({
      ok: true,
      data: {
        questionId,
        errorReasons: JSON.parse(nextReasons),
        reflection: nextReflection,
        mastered: Boolean(nextMastered),
        updatedAt: now
      }
    });
  });

  app.post('/api/mistakes/:questionId/retry', authMiddleware, (req, res) => {
    const uid = req.user.uid;
    const { questionId } = req.params;
    const { answer, autoMaster = true } = req.body || {};

    const existing = db
      .prepare('SELECT * FROM mistakes WHERE user_id = ? AND question_id = ?')
      .get(uid, questionId);
    if (!existing) return res.status(404).json({ ok: false, error: '错题记录不存在' });

    const qRow = db.prepare('SELECT * FROM questions WHERE question_id = ?').get(questionId);
    if (!qRow) return res.status(404).json({ ok: false, error: '题目不存在' });

    const question = hydrateQuestionRow(qRow, { includeAnswer: true });
    const result = gradeQuestion(question, answer);
    const now = Date.now();

    if (result.isCorrect && autoMaster) {
      db.prepare('UPDATE mistakes SET mastered = 1, updated_at = ? WHERE id = ?').run(now, existing.id);
    } else if (result.isAnswered && !result.isCorrect) {
      db.prepare(
        'UPDATE mistakes SET wrong_count = wrong_count + 1, last_wrong_answer = ?, mastered = 0, updated_at = ? WHERE id = ?'
      ).run(result.userAnswer, now, existing.id);
    }

    res.json({
      ok: true,
      data: {
        ...result,
        mastered: result.isCorrect && autoMaster ? true : false
      }
    });
  });

  return app;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp();
  app.listen(port, host, () => {
    console.log(`🚀 [sxhw-mif-api] listening on http://${host}:${port}`);
    console.log(`   Admin Portal: http://${host}:${port}/admin`);
    console.log(`   Assets dir:   ${ASSETS_DIR}`);
  });
}
