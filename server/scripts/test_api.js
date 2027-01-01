#!/usr/bin/env node
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';

const app = createApp({ dbPath: ':memory:' });
const server = http.createServer(app);

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function api(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

try {
  // 1. Health & Public paper catalog + Admin Portal HTML
  const health = await api('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.papers, 12);
  assert.equal(health.data.questions, 304);

  const pubPapers = await api('GET', '/api/public/papers');
  assert.equal(pubPapers.status, 200);
  assert.equal(pubPapers.data.data.papers.length, 12);

  const adminHtml = await api('GET', '/admin');
  assert.equal(adminHtml.status, 200);
  assert.ok(String(adminHtml.data).includes('数学好玩 · 管理后台'));

  // 2. Non-whitelist phone MUST be rejected
  const badLogin = await api('POST', '/api/auth/phone-login', {
    body: { phone: '13999999999', password: 'wrong' }
  });
  assert.equal(badLogin.status, 401);

  // 3. Super Admin Login + Create Org Admin + RBAC Enforcement
  const adminLogin = await api('POST', '/api/admin/login', {
    body: { username: 'admin', password: process.env.INIT_ADMIN_PASSWORD || 'Sxhw@2026' }
  });
  assert.equal(adminLogin.status, 200);
  const superToken = adminLogin.data.data.token;

  const createOrgAdmin = await api('POST', '/api/admin/admins', {
    token: superToken,
    body: {
      username: 'teacher_a',
      password: 'Password123',
      displayName: 'A机构老师',
      role: 'org_admin',
      orgCode: 'CLIENT3000'
    }
  });
  assert.equal(createOrgAdmin.status, 200);

  const orgLogin = await api('POST', '/api/admin/login', {
    body: { username: 'teacher_a', password: 'Password123' }
  });
  assert.equal(orgLogin.status, 200);
  const orgToken = orgLogin.data.data.token;

  // org_admin must NOT access super-only admin management or edit questions
  const forbidAdmins = await api('GET', '/api/admin/admins', { token: orgToken });
  assert.equal(forbidAdmins.status, 403);
  const forbidEditQ = await api('PATCH', '/api/admin/questions/L1-exam-202611-01', {
    token: orgToken,
    body: { score: 5 }
  });
  assert.equal(forbidEditQ.status, 403);

  // 4. Batch import whitelist students (under CLIENT3000)
  const batchRes = await api('POST', '/api/admin/students/batch', {
    token: orgToken,
    body: {
      defaultPassword: 'pass888',
      items: [
        { phone: '13900001111', realName: '王小明', currentLevel: 3 },
        { phone: '13900002222', realName: '李小红', currentLevel: 4 }
      ]
    }
  });
  assert.equal(batchRes.status, 200);
  assert.equal(batchRes.data.data.created, 2);

  // 5. Whitelist student login + quiz flow
  const stuLogin = await api('POST', '/api/auth/phone-login', {
    body: { phone: '13900001111', password: 'pass888' }
  });
  assert.equal(stuLogin.status, 200);
  assert.equal(stuLogin.data.data.user.orgCode, 'CLIENT3000');
  const stuToken = stuLogin.data.data.token;

  const qRes = await api('GET', '/api/papers/L3-exam-202611/questions', { token: stuToken });
  assert.equal(qRes.status, 200);
  assert.equal(qRes.data.data.questions[0].answer, undefined);

  const submit = await api('POST', '/api/attempts/submit', {
    token: stuToken,
    body: {
      paperId: 'L3-exam-202611',
      mode: 'exam',
      durationSeconds: 1800,
      answers: {
        'L3-exam-202611-01': 'E',
        'L3-exam-202611-02': 'C',
        'L3-exam-202611-21': ' １３ '
      }
    }
  });
  assert.equal(submit.status, 200);
  const { attemptId, report } = submit.data.data;
  assert.equal(report.totalScore, 12);

  // 6. Admin Dashboard, Report Visualization & CSV Export
  const dash = await api('GET', '/api/admin/dashboard', { token: orgToken });
  assert.equal(dash.status, 200);
  assert.equal(dash.data.data.kpis.totalStudents, 2);
  assert.equal(dash.data.data.kpis.totalAttempts, 1);

  const adminReport = await api('GET', `/api/admin/attempts/${attemptId}`, { token: orgToken });
  assert.equal(adminReport.status, 200);
  assert.equal(adminReport.data.data.studentName, '王小明');

  const csv = await api('GET', '/api/admin/attempts/export.csv', { token: orgToken });
  assert.equal(csv.status, 200);
  assert.ok(String(csv.data).includes('王小明'));
  assert.ok(String(csv.data).includes('13900001111'));

  // 7. Super Admin live edits question bank
  const editQ = await api('PATCH', '/api/admin/questions/L1-exam-202611-01', {
    token: superToken,
    body: { answer: 'C', score: 3, summary: '数积木块' }
  });
  assert.equal(editQ.status, 200);
  assert.equal(editQ.data.data.summary, '数积木块');

  // 8. Freeze student -> existing JWT MUST be immediately rejected with 403 ACCOUNT_FROZEN!
  const stuList = await api('GET', '/api/admin/students?q=13900001111', { token: orgToken });
  const stuId = stuList.data.data.items[0].id;
  const freeze = await api('PATCH', `/api/admin/students/${stuId}`, {
    token: orgToken,
    body: { status: 'frozen' }
  });
  assert.equal(freeze.status, 200);

  const blocked = await api('GET', '/api/profile', { token: stuToken });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'ACCOUNT_FROZEN');

  const blockedLogin = await api('POST', '/api/auth/phone-login', {
    body: { phone: '13900001111', password: 'pass888' }
  });
  assert.equal(blockedLogin.status, 403);

  console.log('✅ All 8 Full-Stack Whitelist + RBAC Admin Portal + Freeze + CSV tests passed!');
} finally {
  server.close();
}
