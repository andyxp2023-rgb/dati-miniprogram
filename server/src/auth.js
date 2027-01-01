import crypto from 'node:crypto';

const DEFAULT_DEV_SECRET = 'sxhw-mif-dev-jwt-secret-change-in-prod';

function getJwtSecret() {
  return process.env.JWT_SECRET || DEFAULT_DEV_SECRET;
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

/**
 * 签发轻量级 HS256 JWT（区分 student 与 admin 两种 scope）
 */
export function signToken(payload, expiresInSeconds = 30 * 24 * 3600) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds
    })
  );
  const signature = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(body));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function resolveWechatOpenId({ code, devUserKey }) {
  const appId = process.env.WX_APP_ID || 'wxb9182b89edc7f234';
  const appSecret = process.env.WX_APP_SECRET || '';
  const allowDev = process.env.ALLOW_DEV_LOGIN !== 'false';

  if (appSecret && code && !String(code).startsWith('dev_')) {
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', appId);
    url.searchParams.set('secret', appSecret);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');

    const res = await fetch(url);
    const data = await res.json();
    if (data.openid) {
      return { openid: data.openid, unionid: data.unionid || null, mode: 'wechat' };
    }
    if (!allowDev) {
      throw new Error(`微信登录失败: ${data.errmsg || data.errcode || 'unknown'}`);
    }
  }

  if (!allowDev) {
    throw new Error('服务器未配置 WX_APP_SECRET 且已关闭开发态登录');
  }

  const seed = String(devUserKey || code || 'local-default-student');
  const hash = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 20);
  return { openid: `dev_${hash}`, unionid: null, mode: 'dev' };
}

/**
 * 学员端鉴权中间件：实时校验账号未被冻结（后台点击冻结立即生效！）
 */
export function createStudentAuthMiddleware(db) {
  return (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifyToken(token);
    if (!payload || !payload.uid || payload.scope === 'admin') {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: '请先登录白名单学员账号' });
    }
    const user = db.prepare('SELECT id, phone, status, org_code FROM users WHERE id = ?').get(payload.uid);
    if (!user) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: '账号不存在，请重新登录' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ ok: false, code: 'ACCOUNT_FROZEN', error: '当前账号已被冻结，请联系老师处理' });
    }
    req.user = { uid: user.id, phone: user.phone, orgCode: user.org_code };
    next();
  };
}

/**
 * 管理后台鉴权中间件（支持角色校验与实时冻结拦截）
 */
export function createAdminAuthMiddleware(db, { requireSuper = false } = {}) {
  return (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifyToken(token);
    if (!payload || !payload.aid || payload.scope !== 'admin') {
      return res.status(401).json({ ok: false, code: 'ADMIN_UNAUTHORIZED', error: '请先登录管理后台' });
    }
    const admin = db
      .prepare('SELECT id, username, display_name, role, org_code, status FROM admin_users WHERE id = ?')
      .get(payload.aid);
    if (!admin || admin.status !== 'active') {
      return res.status(403).json({ ok: false, code: 'ADMIN_FROZEN', error: '管理员账号不存在或已被冻结' });
    }
    if (requireSuper && admin.role !== 'super_admin') {
      return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: '需要超级管理员权限' });
    }
    req.admin = {
      id: admin.id,
      username: admin.username,
      displayName: admin.display_name,
      role: admin.role,
      orgCode: admin.org_code || ''
    };
    next();
  };
}
