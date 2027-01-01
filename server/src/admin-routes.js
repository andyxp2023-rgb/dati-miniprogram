import express from 'express';
import { createAdminAuthMiddleware, signToken } from './auth.js';
import { hashPassword, verifyPassword } from './password.js';
import { hydratePaperRow, hydrateQuestionRow } from './db.js';

function normalizePhone(raw) {
  return String(raw || '').replace(/[\s-]/g, '').trim();
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function createAdminRouter({ db, config, toImageUrl }) {
  const router = express.Router();
  const requireAdmin = createAdminAuthMiddleware(db, { requireSuper: false });
  const requireSuper = createAdminAuthMiddleware(db, { requireSuper: true });

  // 1. 管理员登录
  router.post('/login', (req, res) => {
    const { username, password } = req.body || {};
    const uname = String(username || '').trim();
    const pwd = String(password || '');
    if (!uname || !pwd) {
      return res.status(400).json({ ok: false, error: '请输入管理员账号和密码' });
    }

    const admin = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(uname);
    if (!admin || !verifyPassword(pwd, admin.password_hash)) {
      return res.status(401).json({ ok: false, error: '账号或密码错误' });
    }
    if (admin.status !== 'active') {
      return res.status(403).json({ ok: false, error: '该管理员账号已被冻结' });
    }

    const now = Date.now();
    db.prepare('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, admin.id);

    const token = signToken(
      { aid: admin.id, username: admin.username, role: admin.role, scope: 'admin' },
      7 * 24 * 3600
    );

    res.json({
      ok: true,
      data: {
        token,
        admin: {
          id: admin.id,
          username: admin.username,
          displayName: admin.display_name,
          role: admin.role,
          orgCode: admin.org_code || ''
        }
      }
    });
  });

  // 2. 当前管理员信息 & 修改自己密码
  router.get('/me', requireAdmin, (req, res) => {
    res.json({ ok: true, data: { admin: req.admin, config } });
  });

  router.post('/change-password', requireAdmin, (req, res) => {
    const { oldPassword, newPassword } = req.body || {};
    if (!oldPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ ok: false, error: '新密码至少 6 位' });
    }
    const admin = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(req.admin.id);
    if (!verifyPassword(oldPassword, admin.password_hash)) {
      return res.status(400).json({ ok: false, error: '原密码不正确' });
    }
    db.prepare('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      Date.now(),
      req.admin.id
    );
    res.json({ ok: true, data: { updated: true } });
  });

  // 3. 数据总览仪表盘
  router.get('/dashboard', requireAdmin, (req, res) => {
    const isOrgScoped = req.admin.role !== 'super_admin' && req.admin.orgCode;
    const orgFilterSql = isOrgScoped ? ' AND org_code = ?' : '';
    const orgParams = isOrgScoped ? [req.admin.orgCode] : [];

    const studentStats = db
      .prepare(
        `SELECT COUNT(*) AS totalStudents,
                COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS activeStudents,
                COALESCE(SUM(CASE WHEN status = 'frozen' THEN 1 ELSE 0 END), 0) AS frozenStudents
         FROM users
         WHERE phone IS NOT NULL AND phone != '' ${orgFilterSql}`
      )
      .get(...orgParams);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const attemptStats = db
      .prepare(
        `SELECT COUNT(*) AS totalAttempts,
                COUNT(DISTINCT user_id) AS activeTakers,
                COALESCE(SUM(CASE WHEN submitted_at >= ? THEN 1 ELSE 0 END), 0) AS todayAttempts,
                COALESCE(SUM(correct_count), 0) AS sumCorrect,
                COALESCE(SUM(total_count), 0) AS sumTotal
         FROM attempt_records
         WHERE 1=1 ${orgFilterSql}`
      )
      .get(todayStart.getTime(), ...orgParams);

    const byLevel = db
      .prepare(
        `SELECT level, COUNT(*) AS count, ROUND(AVG(total_score * 1.0 / max_score), 4) AS avgRate
         FROM attempt_records
         WHERE 1=1 ${orgFilterSql}
         GROUP BY level
         ORDER BY level ASC`
      )
      .all(...orgParams);

    const byRating = db
      .prepare(
        `SELECT rating_code AS ratingCode, award_name AS awardName, COUNT(*) AS count
         FROM attempt_records
         WHERE 1=1 ${orgFilterSql}
         GROUP BY rating_code, award_name`
      )
      .all(...orgParams);

    const recent = db
      .prepare(
        `SELECT a.attempt_id, a.paper_id, a.level, a.total_score, a.max_score,
                a.rating_code, a.award_name, a.submitted_at, a.org_code,
                u.phone, u.real_name, u.nickname, p.title AS paper_title
         FROM attempt_records a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN papers p ON p.paper_id = a.paper_id
         WHERE 1=1 ${isOrgScoped ? 'AND a.org_code = ?' : ''}
         ORDER BY a.submitted_at DESC
         LIMIT 10`
      )
      .all(...orgParams);

    res.json({
      ok: true,
      data: {
        kpis: {
          totalStudents: studentStats.totalStudents,
          activeStudents: studentStats.activeStudents,
          frozenStudents: studentStats.frozenStudents,
          totalAttempts: attemptStats.totalAttempts,
          activeTakers: attemptStats.activeTakers,
          todayAttempts: attemptStats.todayAttempts,
          avgAccuracy:
            attemptStats.sumTotal > 0
              ? Math.round((attemptStats.sumCorrect / attemptStats.sumTotal) * 1000) / 1000
              : 0
        },
        byLevel,
        byRating,
        recent: recent.map((r) => ({
          attemptId: r.attempt_id,
          paperTitle: r.paper_title,
          level: r.level,
          studentName: r.real_name || r.nickname || '未命名',
          phone: r.phone || '',
          orgCode: r.org_code || '',
          totalScore: r.total_score,
          maxScore: r.max_score,
          ratingCode: r.rating_code,
          awardName: r.award_name,
          submittedAt: r.submitted_at
        }))
      }
    });
  });

  // 4. 管理员角色与账号管理（仅超级管理员）
  router.get('/admins', requireSuper, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, username, display_name, role, org_code, status, last_login_at, created_at
         FROM admin_users
         ORDER BY id ASC`
      )
      .all();
    res.json({
      ok: true,
      data: {
        items: rows.map((r) => ({
          id: r.id,
          username: r.username,
          displayName: r.display_name,
          role: r.role,
          orgCode: r.org_code || '',
          status: r.status,
          lastLoginAt: r.last_login_at,
          createdAt: r.created_at
        }))
      }
    });
  });

  router.post('/admins', requireSuper, (req, res) => {
    const { username, password, displayName, role = 'org_admin', orgCode = '' } = req.body || {};
    const uname = String(username || '').trim();
    if (!uname || uname.length < 3) return res.status(400).json({ ok: false, error: '账号至少 3 位字符' });
    if (!password || String(password).length < 6) {
      return res.status(400).json({ ok: false, error: '密码至少 6 位' });
    }
    const validRole = role === 'super_admin' ? 'super_admin' : 'org_admin';
    const exists = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(uname);
    if (exists) return res.status(409).json({ ok: false, error: '该管理员账号已存在' });

    const now = Date.now();
    const info = db
      .prepare(
        `INSERT INTO admin_users (username, password_hash, display_name, role, org_code, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
      )
      .run(uname, hashPassword(password), String(displayName || uname).trim(), validRole, String(orgCode).trim(), now, now);

    res.json({ ok: true, data: { id: info.lastInsertRowid, username: uname, role: validRole } });
  });

  router.patch('/admins/:id', requireSuper, (req, res) => {
    const targetId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(targetId);
    if (!existing) return res.status(404).json({ ok: false, error: '管理员不存在' });

    const { displayName, role, orgCode, status, newPassword } = req.body || {};
    if (targetId === req.admin.id && status === 'frozen') {
      return res.status(400).json({ ok: false, error: '不能冻结当前正在登录的超级管理员账号' });
    }

    const nextDisplay = displayName !== undefined ? String(displayName).trim() : existing.display_name;
    const nextRole = role === 'super_admin' || role === 'org_admin' ? role : existing.role;
    const nextOrg = orgCode !== undefined ? String(orgCode).trim() : existing.org_code;
    const nextStatus = status === 'active' || status === 'frozen' ? status : existing.status;
    const nextHash = newPassword && String(newPassword).length >= 6 ? hashPassword(newPassword) : existing.password_hash;

    db.prepare(
      `UPDATE admin_users
       SET display_name = ?, role = ?, org_code = ?, status = ?, password_hash = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextDisplay, nextRole, nextOrg, nextStatus, nextHash, Date.now(), targetId);

    res.json({ ok: true, data: { id: targetId, status: nextStatus, role: nextRole } });
  });

  // 5. 学员白名单账号管理（支持单条创建、千人级批量导入、冻结/解冻、改密）
  router.get('/students', requireAdmin, (req, res) => {
    const keyword = String(req.query.q || '').trim();
    const status = String(req.query.status || '').trim();
    const level = req.query.level ? Number(req.query.level) : null;
    const orgQuery = String(req.query.orgCode || '').trim();
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const where = ["u.phone IS NOT NULL AND u.phone != ''"];
    const params = [];

    if (req.admin.role !== 'super_admin' && req.admin.orgCode) {
      where.push('u.org_code = ?');
      params.push(req.admin.orgCode);
    } else if (orgQuery) {
      where.push('u.org_code = ?');
      params.push(orgQuery);
    }

    if (status === 'active' || status === 'frozen') {
      where.push('u.status = ?');
      params.push(status);
    }
    if (level) {
      where.push('u.current_level = ?');
      params.push(level);
    }
    if (keyword) {
      where.push('(u.phone LIKE ? OR u.real_name LIKE ? OR u.nickname LIKE ? OR u.org_code LIKE ?)');
      const like = `%${keyword}%`;
      params.push(like, like, like, like);
    }

    const whereSql = where.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM users u WHERE ${whereSql}`).get(...params).cnt;
    const rows = db
      .prepare(
        `SELECT u.id, u.phone, u.real_name, u.nickname, u.current_level, u.org_code,
                u.status, u.remark, u.last_login_at, u.created_at,
                (SELECT COUNT(*) FROM attempt_records a WHERE a.user_id = u.id) AS attempt_count,
                (SELECT COUNT(*) FROM mistakes m WHERE m.user_id = u.id AND m.mastered = 0) AS pending_mistakes
         FROM users u
         WHERE ${whereSql}
         ORDER BY u.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({
      ok: true,
      data: {
        total,
        items: rows.map((r) => ({
          id: r.id,
          phone: r.phone,
          realName: r.real_name || r.nickname || '',
          nickname: r.nickname || '',
          currentLevel: r.current_level,
          orgCode: r.org_code || '',
          status: r.status,
          remark: r.remark || '',
          attemptCount: r.attempt_count,
          pendingMistakes: r.pending_mistakes,
          lastLoginAt: r.last_login_at,
          createdAt: r.created_at
        }))
      }
    });
  });

  router.post('/students', requireAdmin, (req, res) => {
    const { phone, password, realName = '', currentLevel = 1, orgCode = '', remark = '' } = req.body || {};
    const cleanPhone = normalizePhone(phone);
    if (!/^1\d{10}$/.test(cleanPhone) && cleanPhone.length < 5) {
      return res.status(400).json({ ok: false, error: '请输入有效的手机号（11位数字）或账号' });
    }
    const pwd = String(password || '').trim();
    if (pwd.length < 4) return res.status(400).json({ ok: false, error: '初始密码至少 4 位' });

    const finalOrg = req.admin.role !== 'super_admin' && req.admin.orgCode ? req.admin.orgCode : String(orgCode).trim();
    const lvl = Math.min(6, Math.max(1, Number(currentLevel) || 1));
    const name = String(realName || '').trim() || `学员${cleanPhone.slice(-4)}`;

    const exists = db.prepare('SELECT id FROM users WHERE phone = ?').get(cleanPhone);
    if (exists) return res.status(409).json({ ok: false, error: `账号 ${cleanPhone} 已在白名单中` });

    const now = Date.now();
    const info = db
      .prepare(
        `INSERT INTO users (openid, phone, password_hash, real_name, nickname, current_level, org_code, status, remark, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(`wl_${cleanPhone}`, cleanPhone, hashPassword(pwd), name, name, lvl, finalOrg, String(remark).trim(), now, now);

    res.json({
      ok: true,
      data: { id: info.lastInsertRowid, phone: cleanPhone, realName: name, currentLevel: lvl, orgCode: finalOrg }
    });
  });

  // 批量导入白名单（适配 3,000 学员一键开号！）
  // 每项格式：{ phone, password?, realName?, currentLevel?, orgCode?, remark? }
  router.post('/students/batch', requireAdmin, (req, res) => {
    const { items = [], defaultPassword = '', defaultOrgCode = '', defaultLevel = 1 } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: '请提供要导入的学员列表' });
    }
    if (items.length > 5000) {
      return res.status(400).json({ ok: false, error: '单次最多批量导入 5,000 条' });
    }

    const scopedOrg = req.admin.role !== 'super_admin' && req.admin.orgCode ? req.admin.orgCode : null;
    const findStmt = db.prepare('SELECT id FROM users WHERE phone = ?');
    const insertStmt = db.prepare(
      `INSERT INTO users (openid, phone, password_hash, real_name, nickname, current_level, org_code, status, remark, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    );

    let created = 0;
    let skipped = 0;
    const errors = [];
    const now = Date.now();

    db.exec('BEGIN');
    try {
      for (let i = 0; i < items.length; i++) {
        const row = items[i] || {};
        const phone = normalizePhone(row.phone);
        if (!phone || phone.length < 5) {
          errors.push(`第 ${i + 1} 行手机号无效`);
          continue;
        }
        if (findStmt.get(phone)) {
          skipped += 1;
          continue;
        }
        const pwd = String(row.password || defaultPassword || phone.slice(-6)).trim();
        const name = String(row.realName || '').trim() || `学员${phone.slice(-4)}`;
        const lvl = Math.min(6, Math.max(1, Number(row.currentLevel || defaultLevel) || 1));
        const org = scopedOrg !== null ? scopedOrg : String(row.orgCode || defaultOrgCode || '').trim();
        const remark = String(row.remark || '').trim();

        insertStmt.run(`wl_${phone}`, phone, hashPassword(pwd), name, name, lvl, org, remark, now, now);
        created += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      return res.status(500).json({ ok: false, error: err.message || '批量导入失败' });
    }

    res.json({ ok: true, data: { created, skipped, errors: errors.slice(0, 20) } });
  });

  router.patch('/students/:id', requireAdmin, (req, res) => {
    const uid = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!existing) return res.status(404).json({ ok: false, error: '学员不存在' });

    if (req.admin.role !== 'super_admin' && req.admin.orgCode && existing.org_code !== req.admin.orgCode) {
      return res.status(403).json({ ok: false, error: '无权修改其他机构的学员' });
    }

    const { realName, currentLevel, orgCode, status, newPassword, remark } = req.body || {};
    const nextName = realName !== undefined ? String(realName).trim() : existing.real_name;
    const nextLevel =
      currentLevel !== undefined ? Math.min(6, Math.max(1, Number(currentLevel) || 1)) : existing.current_level;
    const nextOrg =
      req.admin.role === 'super_admin' && orgCode !== undefined ? String(orgCode).trim() : existing.org_code;
    const nextStatus = status === 'active' || status === 'frozen' ? status : existing.status;
    const nextRemark = remark !== undefined ? String(remark).trim() : existing.remark;
    const nextHash =
      newPassword && String(newPassword).trim().length >= 4
        ? hashPassword(String(newPassword).trim())
        : existing.password_hash;

    db.prepare(
      `UPDATE users
       SET real_name = ?, nickname = ?, current_level = ?, org_code = ?, status = ?, remark = ?, password_hash = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextName, nextName || existing.nickname, nextLevel, nextOrg, nextStatus, nextRemark, nextHash, Date.now(), uid);

    res.json({ ok: true, data: { id: uid, status: nextStatus, realName: nextName, currentLevel: nextLevel, orgCode: nextOrg } });
  });

  // 6. 题库可视化管理（查看全部 12 卷 304 题含答案 + 超级管理员在线勘误）
  router.get('/papers', requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM papers ORDER BY level ASC, paper_type DESC').all();
    res.json({ ok: true, data: { papers: rows.map(hydratePaperRow) } });
  });

  router.get('/papers/:paperId/questions', requireAdmin, (req, res) => {
    const paperRow = db.prepare('SELECT * FROM papers WHERE paper_id = ?').get(req.params.paperId);
    if (!paperRow) return res.status(404).json({ ok: false, error: '试卷不存在' });

    const qRows = db
      .prepare('SELECT * FROM questions WHERE paper_id = ? ORDER BY seq ASC')
      .all(req.params.paperId);

    const questions = qRows.map((r) => {
      const q = hydrateQuestionRow(r, { includeAnswer: true });
      return {
        ...q,
        imageUrl: toImageUrl(req, q.image),
        contextImageUrl: toImageUrl(req, q.contextImage)
      };
    });

    res.json({ ok: true, data: { paper: hydratePaperRow(paperRow), questions } });
  });

  router.patch('/questions/:questionId', requireSuper, (req, res) => {
    const qid = req.params.questionId;
    const existing = db.prepare('SELECT * FROM questions WHERE question_id = ?').get(qid);
    if (!existing) return res.status(404).json({ ok: false, error: '题目不存在' });

    const { answer, score, competencies, soloLevel, summary } = req.body || {};
    const nextAnswer = answer !== undefined ? String(answer).trim().toUpperCase() : existing.answer;
    const nextScore = score !== undefined ? Math.max(1, Number(score) || existing.score) : existing.score;

    let nextComps = JSON.parse(existing.competencies_json);
    let nextCompNames = JSON.parse(existing.competency_names_json);
    if (Array.isArray(competencies)) {
      const valid = competencies.filter((c) => config.competencies[c]);
      nextComps = valid;
      nextCompNames = valid.map((c) => config.competencies[c].name);
    }

    let nextSolo = existing.solo_level;
    let nextSoloName = existing.solo_name;
    if (soloLevel && config.soloTiers[soloLevel]) {
      nextSolo = soloLevel;
      nextSoloName = config.soloTiers[soloLevel].name;
    }

    const nextSummary = summary !== undefined ? String(summary).trim() : existing.summary;

    db.prepare(
      `UPDATE questions
       SET answer = ?, score = ?, competencies_json = ?, competency_names_json = ?,
           solo_level = ?, solo_name = ?, summary = ?
       WHERE question_id = ?`
    ).run(
      nextAnswer,
      nextScore,
      JSON.stringify(nextComps),
      JSON.stringify(nextCompNames),
      nextSolo,
      nextSoloName,
      nextSummary,
      qid
    );

    res.json({
      ok: true,
      data: {
        questionId: qid,
        answer: nextAnswer,
        score: nextScore,
        competencies: nextComps,
        competencyNames: nextCompNames,
        soloLevel: nextSolo,
        soloName: nextSoloName,
        summary: nextSummary
      }
    });
  });

  // 7. 测评记录与报告可视化 + 一键导出 CSV 成绩总表
  function buildAttemptsQuery(req) {
    const keyword = String(req.query.q || '').trim();
    const level = req.query.level ? Number(req.query.level) : null;
    const paperId = String(req.query.paperId || '').trim();
    const ratingCode = String(req.query.ratingCode || '').trim();
    const orgQuery = String(req.query.orgCode || '').trim();

    const where = ['1=1'];
    const params = [];

    if (req.admin.role !== 'super_admin' && req.admin.orgCode) {
      where.push('a.org_code = ?');
      params.push(req.admin.orgCode);
    } else if (orgQuery) {
      where.push('a.org_code = ?');
      params.push(orgQuery);
    }

    if (level) {
      where.push('a.level = ?');
      params.push(level);
    }
    if (paperId) {
      where.push('a.paper_id = ?');
      params.push(paperId);
    }
    if (ratingCode) {
      where.push('a.rating_code = ?');
      params.push(ratingCode);
    }
    if (keyword) {
      where.push('(u.phone LIKE ? OR u.real_name LIKE ? OR u.nickname LIKE ?)');
      const like = `%${keyword}%`;
      params.push(like, like, like);
    }
    return { whereSql: where.join(' AND '), params };
  }

  router.get('/attempts/export.csv', requireAdmin, (req, res) => {
    const { whereSql, params } = buildAttemptsQuery(req);
    const rows = db
      .prepare(
        `SELECT a.attempt_id, a.level, a.paper_type, a.mode, a.total_score, a.max_score,
                a.correct_count, a.total_count, a.rating_code, a.award_name, a.duration_seconds,
                a.org_code, a.submitted_at, u.phone, u.real_name, u.nickname, p.title AS paper_title
         FROM attempt_records a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN papers p ON p.paper_id = a.paper_id
         WHERE ${whereSql}
         ORDER BY a.submitted_at DESC
         LIMIT 10000`
      )
      .all(...params);

    const header = [
      '交卷时间',
      '学员姓名',
      '手机号',
      '机构码',
      '等级',
      '试卷名称',
      '模式',
      '得分',
      '满分',
      '答对题数',
      '总题数',
      '正确率',
      '评定等级',
      '奖项名称',
      '用时(秒)'
    ];
    const lines = [header.map(csvEscape).join(',')];
    for (const r of rows) {
      const dt = new Date(r.submitted_at).toISOString().replace('T', ' ').slice(0, 19);
      const acc = r.total_count ? `${Math.round((r.correct_count / r.total_count) * 100)}%` : '0%';
      lines.push(
        [
          dt,
          r.real_name || r.nickname || '',
          r.phone || '',
          r.org_code || '',
          `L${r.level}`,
          r.paper_title || '',
          r.mode === 'practice' ? '自由练习' : '模拟测评',
          r.total_score,
          r.max_score,
          r.correct_count,
          r.total_count,
          acc,
          r.rating_code,
          r.award_name,
          r.duration_seconds
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sxhw-attempts-export.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}`);
  });

  router.get('/attempts', requireAdmin, (req, res) => {
    const { whereSql, params } = buildAttemptsQuery(req);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const total = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM attempt_records a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE ${whereSql}`
      )
      .get(...params).cnt;

    const rows = db
      .prepare(
        `SELECT a.attempt_id, a.paper_id, a.level, a.paper_type, a.mode,
                a.total_score, a.max_score, a.correct_count, a.total_count,
                a.rating_code, a.award_name, a.duration_seconds, a.org_code, a.submitted_at,
                u.phone, u.real_name, u.nickname, p.title AS paper_title
         FROM attempt_records a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN papers p ON p.paper_id = a.paper_id
         WHERE ${whereSql}
         ORDER BY a.submitted_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({
      ok: true,
      data: {
        total,
        items: rows.map((r) => ({
          attemptId: r.attempt_id,
          paperId: r.paper_id,
          paperTitle: r.paper_title,
          level: r.level,
          mode: r.mode,
          studentName: r.real_name || r.nickname || '未命名',
          phone: r.phone || '',
          orgCode: r.org_code || '',
          totalScore: r.total_score,
          maxScore: r.max_score,
          correctCount: r.correct_count,
          totalCount: r.total_count,
          accuracy: r.total_count ? Math.round((r.correct_count / r.total_count) * 1000) / 1000 : 0,
          ratingCode: r.rating_code,
          awardName: r.award_name,
          durationSeconds: r.duration_seconds,
          submittedAt: r.submitted_at
        }))
      }
    });
  });

  router.get('/attempts/:attemptId', requireAdmin, (req, res) => {
    const row = db
      .prepare(
        `SELECT a.*, u.phone, u.real_name, u.nickname
         FROM attempt_records a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.attempt_id = ?`
      )
      .get(req.params.attemptId);
    if (!row) return res.status(404).json({ ok: false, error: '作答记录不存在' });
    if (req.admin.role !== 'super_admin' && req.admin.orgCode && row.org_code !== req.admin.orgCode) {
      return res.status(403).json({ ok: false, error: '无权查看其他机构的测评报告' });
    }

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
        studentName: row.real_name || row.nickname || '',
        phone: row.phone || '',
        orgCode: row.org_code || '',
        mode: row.mode,
        submittedAt: row.submitted_at,
        report
      }
    });
  });

  return router;
}
