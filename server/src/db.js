import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './password.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SERVER_ROOT = path.resolve(__dirname, '..');
export const MINI_ROOT = path.resolve(SERVER_ROOT, '..');
export const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : path.join(SERVER_ROOT, 'storage');

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(MINI_ROOT, 'data');

export const ASSETS_DIR = process.env.ASSETS_DIR
  ? path.resolve(process.env.ASSETS_DIR)
  : path.join(MINI_ROOT, 'assets', 'questions');

export const ADMIN_WEB_DIR = path.join(SERVER_ROOT, 'admin-web');

let dbInstance = null;

function ensureColumn(db, tableName, colName, colDef) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDef}`);
  }
}

export function getDb(customPath = null) {
  if (dbInstance && !customPath) return dbInstance;
  const dbPath = customPath || process.env.DB_PATH || path.join(STORAGE_DIR, 'sxhw.db');
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      openid TEXT UNIQUE,
      unionid TEXT,
      phone TEXT UNIQUE,
      password_hash TEXT DEFAULT '',
      real_name TEXT DEFAULT '',
      nickname TEXT DEFAULT '数学小达人',
      current_level INTEGER DEFAULT 1,
      org_code TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      remark TEXT DEFAULT '',
      last_login_at INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'org_admin',
      org_code TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      last_login_at INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS papers (
      paper_id TEXT PRIMARY KEY,
      level INTEGER NOT NULL,
      level_name TEXT NOT NULL,
      grade_label TEXT NOT NULL,
      paper_type TEXT NOT NULL,
      paper_type_name TEXT NOT NULL,
      title TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      total_score INTEGER NOT NULL,
      question_count INTEGER NOT NULL,
      choice_count INTEGER NOT NULL,
      number_count INTEGER NOT NULL,
      theme_color TEXT NOT NULL,
      theme_dark TEXT NOT NULL,
      bg_color TEXT NOT NULL,
      thresholds_json TEXT NOT NULL,
      scoring_summary TEXT NOT NULL,
      version TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      question_id TEXT PRIMARY KEY,
      paper_id TEXT NOT NULL,
      level INTEGER NOT NULL,
      paper_type TEXT NOT NULL,
      seq INTEGER NOT NULL,
      group_no INTEGER NOT NULL,
      sub_no INTEGER,
      display_no TEXT NOT NULL,
      part TEXT NOT NULL,
      part_name TEXT NOT NULL,
      input_type TEXT NOT NULL,
      options_json TEXT NOT NULL,
      score INTEGER NOT NULL,
      answer TEXT NOT NULL,
      competencies_json TEXT NOT NULL,
      competency_names_json TEXT NOT NULL,
      solo_level TEXT,
      solo_name TEXT,
      image TEXT NOT NULL,
      context_image TEXT,
      summary TEXT DEFAULT '',
      video_file TEXT,
      tag_source TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_questions_paper_seq ON questions(paper_id, seq);

    CREATE TABLE IF NOT EXISTS attempt_records (
      attempt_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      paper_id TEXT NOT NULL,
      level INTEGER NOT NULL,
      paper_type TEXT NOT NULL,
      mode TEXT NOT NULL,
      total_score INTEGER NOT NULL,
      max_score INTEGER NOT NULL,
      correct_count INTEGER NOT NULL,
      total_count INTEGER NOT NULL,
      rating_code TEXT NOT NULL,
      award_name TEXT NOT NULL,
      duration_seconds INTEGER DEFAULT 0,
      answers_json TEXT NOT NULL,
      report_json TEXT NOT NULL,
      org_code TEXT DEFAULT '',
      submitted_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_user_time ON attempt_records(user_id, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_attempts_user_paper ON attempt_records(user_id, paper_id);

    CREATE TABLE IF NOT EXISTS mistakes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      question_id TEXT NOT NULL,
      paper_id TEXT NOT NULL,
      level INTEGER NOT NULL,
      paper_type TEXT NOT NULL,
      wrong_count INTEGER NOT NULL DEFAULT 1,
      last_wrong_answer TEXT DEFAULT '',
      mastered INTEGER NOT NULL DEFAULT 0,
      error_reasons_json TEXT NOT NULL DEFAULT '[]',
      reflection TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(user_id, question_id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_mistakes_user_level ON mistakes(user_id, mastered, level);
  `);

  // 兼容旧版北京服务器数据库：平滑增量加列，不丢任何历史数据
  ensureColumn(db, 'users', 'phone', 'TEXT');
  ensureColumn(db, 'users', 'password_hash', "TEXT DEFAULT ''");
  ensureColumn(db, 'users', 'real_name', "TEXT DEFAULT ''");
  ensureColumn(db, 'users', 'status', "TEXT NOT NULL DEFAULT 'active'");
  ensureColumn(db, 'users', 'remark', "TEXT DEFAULT ''");
  ensureColumn(db, 'users', 'last_login_at', 'INTEGER DEFAULT 0');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique ON users(phone) WHERE phone IS NOT NULL AND phone != ''`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_org_status ON users(org_code, status)`);

  bootstrapDefaults(db);

  if (!customPath) dbInstance = db;
  return db;
}

function bootstrapDefaults(db) {
  const now = Date.now();

  // 默认超级管理员（首次部署自动创建，建议登录后在后台修改密码）
  const adminCnt = db.prepare('SELECT COUNT(*) AS cnt FROM admin_users').get().cnt;
  if (adminCnt === 0) {
    const initUser = process.env.INIT_ADMIN_USER || 'admin';
    const initPass = process.env.INIT_ADMIN_PASSWORD || 'Sxhw@2026';
    db.prepare(
      `INSERT INTO admin_users (username, password_hash, display_name, role, org_code, status, created_at, updated_at)
       VALUES (?, ?, '超级管理员', 'super_admin', '', 'active', ?, ?)`
    ).run(initUser, hashPassword(initPass), now, now);
    console.log(`[sxhw-api] Bootstrapped default super_admin: ${initUser}`);
  }

  // 默认开启白名单手机号+密码登录，并预置 1 个体验/审核演示白名单账号
  const hasSetting = db.prepare("SELECT key FROM system_settings WHERE key = 'require_whitelist_login'").get();
  if (!hasSetting) {
    db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES ('require_whitelist_login', 'true', ?)"
    ).run(now);
  }

  const demoPhone = '13800138000';
  const hasDemo = db.prepare('SELECT id FROM users WHERE phone = ?').get(demoPhone);
  if (!hasDemo) {
    db.prepare(
      `INSERT INTO users (openid, phone, password_hash, real_name, nickname, current_level, org_code, status, remark, created_at, updated_at)
       VALUES (?, ?, ?, '体验学员', '体验学员', 1, 'DEMO', 'active', '预置体验与微信审核测试账号', ?, ?)`
    ).run(`wl_${demoPhone}`, demoPhone, hashPassword('123456'), now, now);
  }
}

export function loadLevelConfig() {
  const cfgPath = path.join(DATA_DIR, 'config', 'levels.json');
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
}

export function seedDatabase(db) {
  const papersJson = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'papers.json'), 'utf8'));

  const upsertPaper = db.prepare(`
    INSERT INTO papers (
      paper_id, level, level_name, grade_label, paper_type, paper_type_name, title,
      duration_minutes, total_score, question_count, choice_count, number_count,
      theme_color, theme_dark, bg_color, thresholds_json, scoring_summary, version
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
    ON CONFLICT(paper_id) DO UPDATE SET
      level = excluded.level,
      level_name = excluded.level_name,
      grade_label = excluded.grade_label,
      paper_type = excluded.paper_type,
      paper_type_name = excluded.paper_type_name,
      title = excluded.title,
      duration_minutes = excluded.duration_minutes,
      total_score = excluded.total_score,
      question_count = excluded.question_count,
      choice_count = excluded.choice_count,
      number_count = excluded.number_count,
      theme_color = excluded.theme_color,
      theme_dark = excluded.theme_dark,
      bg_color = excluded.bg_color,
      thresholds_json = excluded.thresholds_json,
      scoring_summary = excluded.scoring_summary,
      version = excluded.version
  `);

  const upsertQuestion = db.prepare(`
    INSERT INTO questions (
      question_id, paper_id, level, paper_type, seq, group_no, sub_no, display_no,
      part, part_name, input_type, options_json, score, answer,
      competencies_json, competency_names_json, solo_level, solo_name,
      image, context_image, summary, video_file, tag_source
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?
    )
    ON CONFLICT(question_id) DO UPDATE SET
      paper_id = excluded.paper_id,
      level = excluded.level,
      paper_type = excluded.paper_type,
      seq = excluded.seq,
      group_no = excluded.group_no,
      sub_no = excluded.sub_no,
      display_no = excluded.display_no,
      part = excluded.part,
      part_name = excluded.part_name,
      input_type = excluded.input_type,
      options_json = excluded.options_json,
      score = excluded.score,
      answer = excluded.answer,
      competencies_json = excluded.competencies_json,
      competency_names_json = excluded.competency_names_json,
      solo_level = excluded.solo_level,
      solo_name = excluded.solo_name,
      image = excluded.image,
      context_image = excluded.context_image,
      summary = excluded.summary,
      video_file = excluded.video_file,
      tag_source = excluded.tag_source
  `);

  db.exec('BEGIN');
  try {
    for (const p of papersJson.papers) {
      upsertPaper.run(
        p.paperId,
        p.level,
        p.levelName,
        p.gradeLabel,
        p.paperType,
        p.paperTypeName,
        p.title,
        p.durationMinutes,
        p.totalScore,
        p.questionCount,
        p.choiceCount,
        p.numberCount,
        p.themeColor,
        p.themeDark,
        p.bgColor,
        JSON.stringify(p.thresholds),
        p.scoringSummary,
        p.version
      );
    }

    let qCount = 0;
    for (let lvl = 1; lvl <= 6; lvl++) {
      const qFile = path.join(DATA_DIR, 'questions', `L${lvl}.json`);
      const { questions } = JSON.parse(fs.readFileSync(qFile, 'utf8'));
      for (const q of questions) {
        upsertQuestion.run(
          q.questionId,
          q.paperId,
          q.level,
          q.paperType,
          q.seq,
          q.groupNo,
          q.subNo ?? null,
          q.displayNo,
          q.part,
          q.partName,
          q.inputType,
          JSON.stringify(q.options || []),
          q.score,
          q.answer,
          JSON.stringify(q.competencies || []),
          JSON.stringify(q.competencyNames || []),
          q.soloLevel ?? null,
          q.soloName ?? null,
          q.image,
          q.contextImage ?? null,
          q.summary || '',
          q.videoFile ?? null,
          q.tagSource || ''
        );
        qCount += 1;
      }
    }
    db.exec('COMMIT');
    return { papers: papersJson.papers.length, questions: qCount };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function hydratePaperRow(row) {
  if (!row) return null;
  return {
    paperId: row.paper_id,
    level: row.level,
    levelName: row.level_name,
    gradeLabel: row.grade_label,
    paperType: row.paper_type,
    paperTypeName: row.paper_type_name,
    title: row.title,
    durationMinutes: row.duration_minutes,
    totalScore: row.total_score,
    questionCount: row.question_count,
    choiceCount: row.choice_count,
    numberCount: row.number_count,
    themeColor: row.theme_color,
    themeDark: row.theme_dark,
    bgColor: row.bg_color,
    thresholds: JSON.parse(row.thresholds_json),
    scoringSummary: row.scoring_summary,
    version: row.version
  };
}

export function hydrateQuestionRow(row, { includeAnswer = false } = {}) {
  if (!row) return null;
  const obj = {
    questionId: row.question_id,
    paperId: row.paper_id,
    level: row.level,
    paperType: row.paper_type,
    seq: row.seq,
    groupNo: row.group_no,
    subNo: row.sub_no,
    displayNo: row.display_no,
    part: row.part,
    partName: row.part_name,
    inputType: row.input_type,
    options: JSON.parse(row.options_json),
    score: row.score,
    competencies: JSON.parse(row.competencies_json),
    competencyNames: JSON.parse(row.competency_names_json),
    soloLevel: row.solo_level,
    soloName: row.solo_name,
    image: row.image,
    contextImage: row.context_image,
    summary: row.summary || ''
  };
  if (includeAnswer) {
    obj.answer = row.answer;
    obj.videoFile = row.video_file;
  }
  return obj;
}
