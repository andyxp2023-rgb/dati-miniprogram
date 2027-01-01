import crypto from 'node:crypto';

/**
 * 使用 Node 内置 scrypt + 随机盐进行密码哈希（零外部依赖，抗暴力破解）
 */
export function hashPassword(plainPassword) {
  const pwd = String(plainPassword || '');
  if (!pwd) throw new Error('密码不能为空');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pwd, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword, storedHash) {
  if (!plainPassword || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, keyHex] = parts;
  const derived = crypto.scryptSync(String(plainPassword), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length >= 7) return `${s.slice(0, 3)}****${s.slice(-4)}`;
  return s;
}
