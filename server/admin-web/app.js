(() => {
  const state = {
    token: localStorage.getItem('sxhw_admin_token') || '',
    admin: null,
    config: null,
    tab: 'dashboard',
    papers: [],
    selectedPaperId: 'L1-exam-202611'
  };

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function fmtTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  async function api(path, { method = 'GET', body = null } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(`/api/admin${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      logout();
      throw new Error(json.error || '请重新登录');
    }
    if (!res.ok || !json.ok) {
      throw new Error(json.error || `请求失败 (${res.status})`);
    }
    return json.data;
  }

  function openModal(title, html, { wide = false } = {}) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = html;
    $('#modalBox').classList.toggle('wide', wide);
    $('#modalOverlay').classList.remove('hidden');
  }

  function closeModal() {
    $('#modalOverlay').classList.add('hidden');
    $('#modalBody').innerHTML = '';
  }

  $('#modalClose').onclick = closeModal;
  $('#modalOverlay').onclick = (e) => {
    if (e.target.id === 'modalOverlay') closeModal();
  };

  function logout() {
    state.token = '';
    state.admin = null;
    localStorage.removeItem('sxhw_admin_token');
    $('#appShell').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
  }

  $('#btnLogout').onclick = logout;

  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    $('#loginError').textContent = '';
    try {
      const data = await api('/login', {
        method: 'POST',
        body: {
          username: $('#loginUsername').value.trim(),
          password: $('#loginPassword').value
        }
      });
      state.token = data.token;
      localStorage.setItem('sxhw_admin_token', data.token);
      await bootAuthenticated();
    } catch (err) {
      $('#loginError').textContent = err.message;
    }
  };

  $('#btnChangeMyPwd').onclick = () => {
    openModal(
      '修改我的密码',
      `<form id="myPwdForm" class="stack-form">
        <label><span>原密码</span><input type="password" name="oldPassword" required /></label>
        <label><span>新密码（至少6位）</span><input type="password" name="newPassword" minlength="6" required /></label>
        <button type="submit" class="btn btn-primary">保存新密码</button>
      </form>`
    );
    $('#myPwdForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/change-password', {
          method: 'POST',
          body: { oldPassword: fd.get('oldPassword'), newPassword: fd.get('newPassword') }
        });
        toast('密码修改成功');
        closeModal();
      } catch (err) {
        toast(err.message);
      }
    };
  };

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  async function bootAuthenticated() {
    try {
      const data = await api('/me');
      state.admin = data.admin;
      state.config = data.config;

      $('#adminNameDisplay').textContent = state.admin.displayName;
      $('#adminRoleDisplay').textContent =
        state.admin.role === 'super_admin'
          ? '超级管理员 · 全局权限'
          : `机构管理员 · ${state.admin.orgCode || '未绑定机构'}`;

      document.querySelectorAll('.super-only').forEach((el) => {
        el.classList.toggle('hidden', state.admin.role !== 'super_admin');
      });

      $('#loginView').classList.add('hidden');
      $('#appShell').classList.remove('hidden');
      await switchTab('dashboard');
    } catch {
      logout();
    }
  }

  async function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#topbarActions').innerHTML = '';
    if (tab === 'dashboard') await renderDashboard();
    else if (tab === 'students') await renderStudents();
    else if (tab === 'questions') await renderQuestions();
    else if (tab === 'attempts') await renderAttempts();
    else if (tab === 'admins') await renderAdmins();
  }

  // ==================== 1. 数据总览 ====================
  async function renderDashboard() {
    $('#pageHeading').textContent = '数据总览';
    $('#contentArea').innerHTML = '<div class="panel">加载统计数据中...</div>';
    const data = await api('/dashboard');
    const k = data.kpis;
    const maxLvl = Math.max(1, ...data.byLevel.map((x) => x.count));

    $('#contentArea').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">白名单学员总数</div>
          <div class="kpi-value">${k.totalStudents}</div>
          <div class="kpi-sub">正常 ${k.activeStudents} · 已冻结 ${k.frozenStudents}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">累计交卷次数</div>
          <div class="kpi-value">${k.totalAttempts}</div>
          <div class="kpi-sub">今日新增 ${k.todayAttempts} 次</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">已参测学员数</div>
          <div class="kpi-value">${k.activeTakers}</div>
          <div class="kpi-sub">有交卷记录人数</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">全平台平均正确率</div>
          <div class="kpi-value">${Math.round((k.avgAccuracy || 0) * 100)}%</div>
          <div class="kpi-sub">基于全部已交卷小题</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3 class="panel-title">L1–L6 各等级交卷热度</h3></div>
        ${
          data.byLevel.length === 0
            ? '<div style="color:#64748b">暂无交卷数据</div>'
            : data.byLevel
                .map(
                  (x) => `
                <div class="bar-row">
                  <div style="display:flex;justify-content:space-between;font-size:13px">
                    <b>LEVEL ${x.level}</b>
                    <span>${x.count} 次交卷 · 平均得分率 ${Math.round((x.avgRate || 0) * 100)}%</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.round((x.count / maxLvl) * 100)}%"></div></div>
                </div>`
                )
                .join('')
        }
      </div>

      <div class="panel">
        <div class="panel-head"><h3 class="panel-title">最近 10 条交卷记录</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>时间</th><th>学员</th><th>手机号</th><th>机构码</th><th>试卷</th><th>得分</th><th>评级</th><th>操作</th></tr></thead>
            <tbody>
              ${
                data.recent.length === 0
                  ? '<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px">暂无记录</td></tr>'
                  : data.recent
                      .map(
                        (r) => `
                    <tr>
                      <td>${fmtTime(r.submittedAt)}</td>
                      <td><b>${esc(r.studentName)}</b></td>
                      <td>${esc(r.phone)}</td>
                      <td>${esc(r.orgCode || '-')}</td>
                      <td>${esc(r.paperTitle)}</td>
                      <td><b>${r.totalScore}</b> / ${r.maxScore}</td>
                      <td><span class="pill pill-info">${esc(r.ratingCode)} · ${esc(r.awardName)}</span></td>
                      <td><button class="btn btn-outline btn-sm" onclick="window.__viewReport('${esc(r.attemptId)}')">看报告</button></td>
                    </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==================== 2. 学员白名单管理 ====================
  async function renderStudents() {
    $('#pageHeading').textContent = '学员白名单管理';
    $('#topbarActions').innerHTML = `
      <button id="btnBatchStudent" class="btn btn-outline">📥 批量导入（支持3000人）</button>
      <button id="btnAddStudent" class="btn btn-primary">+ 新增白名单学员</button>
    `;
    $('#btnAddStudent').onclick = openCreateStudentModal;
    $('#btnBatchStudent').onclick = openBatchStudentModal;

    $('#contentArea').innerHTML = `
      <div class="panel">
        <div class="toolbar">
          <input id="stuQ" placeholder="搜索手机号 / 姓名 / 机构码" style="min-width:220px" />
          <select id="stuStatus">
            <option value="">全部状态</option>
            <option value="active">正常</option>
            <option value="frozen">已冻结</option>
          </select>
          <select id="stuLevel">
            <option value="">全部年级</option>
            ${[1, 2, 3, 4, 5, 6].map((l) => `<option value="${l}">L${l} (${l}年级)</option>`).join('')}
          </select>
          <button id="stuSearchBtn" class="btn btn-primary">查询</button>
        </div>
        <div id="stuTableBox">加载中...</div>
      </div>
    `;

    async function loadList() {
      const qs = new URLSearchParams();
      if ($('#stuQ').value.trim()) qs.set('q', $('#stuQ').value.trim());
      if ($('#stuStatus').value) qs.set('status', $('#stuStatus').value);
      if ($('#stuLevel').value) qs.set('level', $('#stuLevel').value);
      const data = await api(`/students?${qs.toString()}`);

      $('#stuTableBox').innerHTML = `
        <div style="margin-bottom:10px;color:#64748b;font-size:13px">共 <b>${data.total}</b> 位白名单学员（当前展示前 ${data.items.length} 条）</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>手机号(账号)</th><th>姓名</th><th>年级</th><th>机构码</th><th>状态</th><th>交卷/待改错题</th><th>最近登录</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${
                data.items.length === 0
                  ? '<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px">暂无匹配学员</td></tr>'
                  : data.items
                      .map(
                        (s) => `
                  <tr>
                    <td><b>${esc(s.phone)}</b></td>
                    <td>${esc(s.realName)}</td>
                    <td>L${s.currentLevel}</td>
                    <td>${esc(s.orgCode || '-')}</td>
                    <td><span class="pill ${s.status === 'active' ? 'pill-active' : 'pill-frozen'}">${s.status === 'active' ? '正常' : '已冻结'}</span></td>
                    <td>${s.attemptCount} 次 / ${s.pendingMistakes} 错</td>
                    <td>${fmtTime(s.lastLoginAt)}</td>
                    <td style="white-space:nowrap">
                      <button class="btn btn-outline btn-sm" onclick='window.__editStudent(${JSON.stringify(s).replace(/'/g, '&#39;')})'>编辑/改密</button>
                      <button class="btn ${s.status === 'active' ? 'btn-danger' : 'btn-success'} btn-sm" onclick="window.__toggleStudentStatus(${s.id}, '${s.status === 'active' ? 'frozen' : 'active'}')">
                        ${s.status === 'active' ? '冻结' : '解冻'}
                      </button>
                    </td>
                  </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      `;
    }

    $('#stuSearchBtn').onclick = loadList;
    $('#stuQ').onkeydown = (e) => {
      if (e.key === 'Enter') loadList();
    };
    window.__reloadStudents = loadList;
    await loadList();
  }

  function openCreateStudentModal() {
    openModal(
      '新增白名单学员',
      `<form id="createStuForm" class="stack-form">
        <div class="form-row-2">
          <label><span>手机号（登录账号）*</span><input name="phone" placeholder="11位手机号" required /></label>
          <label><span>初始密码 *</span><input name="password" value="123456" required /></label>
        </div>
        <div class="form-row-2">
          <label><span>学员姓名</span><input name="realName" placeholder="如：张小明" /></label>
          <label><span>年级</span>
            <select name="currentLevel">${[1, 2, 3, 4, 5, 6].map((l) => `<option value="${l}">LEVEL ${l} (${l}年级)</option>`).join('')}</select>
          </label>
        </div>
        <div class="form-row-2">
          <label><span>机构码（选填）</span><input name="orgCode" value="${esc(state.admin.orgCode || '')}" placeholder="如：ORG2026" /></label>
          <label><span>备注</span><input name="remark" placeholder="班级/来源备注" /></label>
        </div>
        <button type="submit" class="btn btn-primary">创建白名单账号</button>
      </form>`
    );
    $('#createStuForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/students', {
          method: 'POST',
          body: Object.fromEntries(fd.entries())
        });
        toast('白名单账号已创建');
        closeModal();
        window.__reloadStudents?.();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  function openBatchStudentModal() {
    openModal(
      '批量导入白名单学员（支持千人一键开号）',
      `<form id="batchStuForm" class="stack-form">
        <div style="font-size:13px;color:#475569;line-height:1.6;background:#faf6f0;padding:12px;border-radius:10px">
          每行 1 位学员，用英文逗号或 Tab 分隔（可直接从 Excel 复制粘贴）：<br/>
          <b>手机号, 姓名, 密码(可留空默认后6位), 年级(1-6), 机构码</b><br/>
          示例：<code>13900001111,王小红,123456,3,CLIENT3000</code>
        </div>
        <div class="form-row-2">
          <label><span>默认统一密码（留空则取手机号后6位）</span><input name="defaultPassword" placeholder="如：123456" /></label>
          <label><span>默认机构码</span><input name="defaultOrgCode" value="${esc(state.admin.orgCode || '')}" placeholder="如：CLIENT3000" /></label>
        </div>
        <label><span>粘贴学员列表（单次最多 5000 行）</span>
          <textarea name="rawLines" rows="9" placeholder="13900001111,王小红,123456,3,CLIENT3000&#10;13900002222,李小刚,,4,CLIENT3000" required></textarea>
        </label>
        <button type="submit" class="btn btn-primary">开始一键批量导入</button>
      </form>`,
      { wide: true }
    );
    $('#batchStuForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const raw = String(fd.get('rawLines') || '').trim();
      const items = raw
        .split(/\r?\n/)
        .map((ln) => ln.trim())
        .filter(Boolean)
        .map((ln) => {
          const cols = ln.split(/[,\t，]+/).map((c) => c.trim());
          return {
            phone: cols[0] || '',
            realName: cols[1] || '',
            password: cols[2] || '',
            currentLevel: cols[3] ? Number(cols[3]) : undefined,
            orgCode: cols[4] || ''
          };
        });
      try {
        const res = await api('/students/batch', {
          method: 'POST',
          body: {
            items,
            defaultPassword: fd.get('defaultPassword'),
            defaultOrgCode: fd.get('defaultOrgCode')
          }
        });
        toast(`导入完成：成功 ${res.created} 人，跳过已存在 ${res.skipped} 人`);
        closeModal();
        window.__reloadStudents?.();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  window.__editStudent = (s) => {
    openModal(
      `编辑学员 · ${s.phone}`,
      `<form id="editStuForm" class="stack-form">
        <div class="form-row-2">
          <label><span>姓名</span><input name="realName" value="${esc(s.realName)}" /></label>
          <label><span>年级</span>
            <select name="currentLevel">${[1, 2, 3, 4, 5, 6].map((l) => `<option value="${l}" ${l === s.currentLevel ? 'selected' : ''}>LEVEL ${l}</option>`).join('')}</select>
          </label>
        </div>
        <div class="form-row-2">
          <label><span>机构码</span><input name="orgCode" value="${esc(s.orgCode)}" ${state.admin.role !== 'super_admin' ? 'disabled' : ''} /></label>
          <label><span>重置新密码（不改请留空）</span><input name="newPassword" placeholder="留空则保持原密码" /></label>
        </div>
        <label><span>备注</span><input name="remark" value="${esc(s.remark)}" /></label>
        <button type="submit" class="btn btn-primary">保存修改</button>
      </form>`
    );
    $('#editStuForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/students/${s.id}`, { method: 'PATCH', body: Object.fromEntries(fd.entries()) });
        toast('已保存学员信息');
        closeModal();
        window.__reloadStudents?.();
      } catch (err) {
        toast(err.message);
      }
    };
  };

  window.__toggleStudentStatus = async (id, nextStatus) => {
    const label = nextStatus === 'frozen' ? '冻结该账号（将立即无法登录与作答）' : '解冻恢复该账号';
    if (!confirm(`确定要${label}吗？`)) return;
    try {
      await api(`/students/${id}`, { method: 'PATCH', body: { status: nextStatus } });
      toast(nextStatus === 'frozen' ? '账号已冻结' : '账号已解冻');
      window.__reloadStudents?.();
    } catch (err) {
      toast(err.message);
    }
  };

  // ==================== 3. 题库可视化管理 ====================
  async function renderQuestions() {
    $('#pageHeading').textContent = '题库可视化管理（12套卷 · 304小题）';
    if (state.papers.length === 0) {
      const pData = await api('/papers');
      state.papers = pData.papers;
    }

    $('#contentArea').innerHTML = `
      <div class="paper-tabs" id="paperTabs">
        ${state.papers
          .map(
            (p) => `
          <button class="paper-tab ${p.paperId === state.selectedPaperId ? 'active' : ''}" data-pid="${esc(p.paperId)}">
            L${p.level} ${p.paperType === 'exam' ? '真题' : '样题'}
          </button>`
          )
          .join('')}
      </div>
      <div id="questionGridBox">加载题目中...</div>
    `;

    document.querySelectorAll('.paper-tab').forEach((btn) => {
      btn.onclick = () => {
        state.selectedPaperId = btn.dataset.pid;
        renderQuestions();
      };
    });

    const data = await api(`/papers/${encodeURIComponent(state.selectedPaperId)}/questions`);
    const isSuper = state.admin.role === 'super_admin';

    $('#questionGridBox').innerHTML = `
      <div class="panel" style="padding:14px 18px;margin-bottom:16px">
        <b>${esc(data.paper.title)}</b> · 共 ${data.questions.length} 题 · 满分 ${data.paper.totalScore} 分 · 时长 ${data.paper.durationMinutes} 分钟
      </div>
      <div class="q-grid">
        ${data.questions
          .map(
            (q) => `
          <div class="q-card">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div>
                <b>第 ${esc(q.displayNo)} 题</b>
                <span class="pill pill-warn" style="margin-left:6px">${q.score}分</span>
                <span class="pill pill-active" style="margin-left:6px">答案：${esc(q.answer)}</span>
              </div>
              ${
                isSuper
                  ? `<button class="btn btn-outline btn-sm" onclick='window.__editQuestion(${JSON.stringify(q).replace(/'/g, '&#39;')})'>编辑</button>`
                  : ''
              }
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${q.competencyNames.map((n) => `<span class="pill pill-info">${esc(n)}</span>`).join('')}
              ${q.soloLevel ? `<span class="pill" style="background:#eef2ff;color:#4f46e5">${esc(q.soloName)}</span>` : ''}
            </div>
            ${
              q.contextImageUrl
                ? `<div style="font-size:12px;color:#b45309">含探究材料图（点击下方放大）</div>
                   <img src="${esc(q.contextImageUrl)}" class="q-thumb" style="max-height:140px" onclick="window.__zoomImg('${esc(q.contextImageUrl)}')" loading="lazy" />`
                : ''
            }
            <img src="${esc(q.imageUrl)}" class="q-thumb" onclick="window.__zoomImg('${esc(q.imageUrl)}')" loading="lazy" />
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  window.__zoomImg = (url) => {
    openModal('高清题图预览', `<img src="${esc(url)}" style="width:100%;display:block;border-radius:10px" />`, { wide: true });
  };

  window.__editQuestion = (q) => {
    const comps = state.config.competencies;
    const solos = state.config.soloTiers;
    openModal(
      `编辑题目 · ${q.paperId} 第${q.displayNo}题`,
      `<form id="editQForm" class="stack-form">
        <div class="form-row-2">
          <label><span>标准答案 *</span><input name="answer" value="${esc(q.answer)}" required /></label>
          <label><span>分值 *</span><input name="score" type="number" min="1" value="${q.score}" required /></label>
        </div>
        <label><span>SOLO 思维层级</span>
          <select name="soloLevel">
            ${Object.values(solos)
              .map((s) => `<option value="${s.code}" ${s.code === q.soloLevel ? 'selected' : ''}>${esc(s.name)}</option>`)
              .join('')}
          </select>
        </label>
        <div>
          <div style="font-size:13px;font-weight:600;margin-bottom:8px">核心素养标签（可多选）</div>
          <div class="check-group">
            ${Object.values(comps)
              .map(
                (c) => `
              <label class="check-chip" style="flex-direction:row">
                <input type="checkbox" name="comp" value="${c.code}" ${q.competencies.includes(c.code) ? 'checked' : ''} />
                <span>${esc(c.name)}</span>
              </label>`
              )
              .join('')}
          </div>
        </div>
        <button type="submit" class="btn btn-primary">保存修改（即时生效）</button>
      </form>`
    );

    $('#editQForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const selectedComps = Array.from(e.target.querySelectorAll('input[name="comp"]:checked')).map((i) => i.value);
      try {
        await api(`/questions/${encodeURIComponent(q.questionId)}`, {
          method: 'PATCH',
          body: {
            answer: fd.get('answer'),
            score: Number(fd.get('score')),
            soloLevel: fd.get('soloLevel'),
            competencies: selectedComps
          }
        });
        toast('题目已更新并即时生效');
        closeModal();
        renderQuestions();
      } catch (err) {
        toast(err.message);
      }
    };
  };

  // ==================== 4. 测评记录与报告可视化 ====================
  async function renderAttempts() {
    $('#pageHeading').textContent = '用户测评记录与报告';
    $('#topbarActions').innerHTML = `<button id="btnExportCsv" class="btn btn-primary">📤 导出 Excel (CSV)</button>`;

    $('#contentArea').innerHTML = `
      <div class="panel">
        <div class="toolbar">
          <input id="attQ" placeholder="搜索学员姓名 / 手机号" style="min-width:200px" />
          <input id="attOrg" placeholder="机构码" style="width:130px" value="${esc(state.admin.role !== 'super_admin' ? state.admin.orgCode : '')}" ${state.admin.role !== 'super_admin' ? 'disabled' : ''} />
          <select id="attLevel">
            <option value="">全部等级</option>
            ${[1, 2, 3, 4, 5, 6].map((l) => `<option value="${l}">LEVEL ${l}</option>`).join('')}
          </select>
          <select id="attRating">
            <option value="">全部评级</option>
            ${['S', 'A+', 'A', 'B+', 'C'].map((r) => `<option value="${r}">${r}</option>`).join('')}
          </select>
          <button id="attSearchBtn" class="btn btn-primary">查询</button>
        </div>
        <div id="attTableBox">加载中...</div>
      </div>
    `;

    function buildQs() {
      const qs = new URLSearchParams();
      if ($('#attQ').value.trim()) qs.set('q', $('#attQ').value.trim());
      if ($('#attOrg').value.trim()) qs.set('orgCode', $('#attOrg').value.trim());
      if ($('#attLevel').value) qs.set('level', $('#attLevel').value);
      if ($('#attRating').value) qs.set('ratingCode', $('#attRating').value);
      return qs;
    }

    $('#btnExportCsv').onclick = async () => {
      try {
        const res = await fetch(`/api/admin/attempts/export.csv?${buildQs().toString()}`, {
          headers: { Authorization: `Bearer ${state.token}` }
        });
        if (!res.ok) throw new Error('导出失败');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `数学好玩测评记录_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        toast('已开始下载 CSV 成绩总表');
      } catch (err) {
        toast(err.message);
      }
    };

    async function loadList() {
      const data = await api(`/attempts?${buildQs().toString()}`);
      $('#attTableBox').innerHTML = `
        <div style="margin-bottom:10px;color:#64748b;font-size:13px">共 <b>${data.total}</b> 条作答记录</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>交卷时间</th><th>学员</th><th>手机号</th><th>机构码</th><th>试卷</th><th>模式</th><th>得分</th><th>正确率</th><th>评级</th><th>操作</th></tr></thead>
            <tbody>
              ${
                data.items.length === 0
                  ? '<tr><td colspan="10" style="text-align:center;color:#94a3b8;padding:24px">暂无作答记录</td></tr>'
                  : data.items
                      .map(
                        (r) => `
                  <tr>
                    <td>${fmtTime(r.submittedAt)}</td>
                    <td><b>${esc(r.studentName)}</b></td>
                    <td>${esc(r.phone)}</td>
                    <td>${esc(r.orgCode || '-')}</td>
                    <td>${esc(r.paperTitle)}</td>
                    <td>${r.mode === 'practice' ? '练习' : '测评'}</td>
                    <td><b>${r.totalScore}</b> / ${r.maxScore}</td>
                    <td>${Math.round(r.accuracy * 100)}%</td>
                    <td><span class="pill pill-info">${esc(r.ratingCode)} · ${esc(r.awardName)}</span></td>
                    <td><button class="btn btn-outline btn-sm" onclick="window.__viewReport('${esc(r.attemptId)}')">完整报告</button></td>
                  </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      `;
    }

    $('#attSearchBtn').onclick = loadList;
    await loadList();
  }

  window.__viewReport = async (attemptId) => {
    try {
      const data = await api(`/attempts/${encodeURIComponent(attemptId)}`);
      const rp = data.report;
      const comps = (rp.competencyStats || []).filter((c) => c.hasData);
      const solos = (rp.soloStats || []).filter((s) => s.hasData);

      openModal(
        `多维素养测评报告 · ${data.studentName} (${data.phone || '匿名'})`,
        `
        <div style="display:flex;justify-content:space-between;align-items:center;background:#f8fafc;padding:16px 20px;border-radius:14px;margin-bottom:18px;flex-wrap:wrap;gap:12px">
          <div>
            <div style="font-size:17px;font-weight:800">${esc(rp.paperTitle)}</div>
            <div style="font-size:12px;color:#64748b;margin-top:4px">交卷：${fmtTime(data.submittedAt)} · 机构：${esc(data.orgCode || '-')} · 用时：${Math.floor((rp.durationSeconds || 0) / 60)}分${(rp.durationSeconds || 0) % 60}秒</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:26px;font-weight:900;color:#0f172a">${rp.totalScore} <span style="font-size:14px;color:#64748b">/ ${rp.maxScore}</span></div>
            <span class="pill pill-info">${esc(rp.rating.code)} · ${esc(rp.rating.awardName)}（正确率 ${Math.round((rp.accuracy || 0) * 100)}%）</span>
          </div>
        </div>

        <div class="form-row-2" style="margin-bottom:18px">
          <div style="background:#fffdf9;border:1px solid #f1ebe0;padding:14px;border-radius:12px">
            <div style="font-weight:800;margin-bottom:10px">核心素养得分率</div>
            ${comps
              .map(
                (c) => `
              <div class="bar-row">
                <div style="display:flex;justify-content:space-between;font-size:12px"><span>${esc(c.name)}</span><b>${c.correctCount}/${c.totalCount} (${Math.round((c.scoreRate || 0) * 100)}%)</b></div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round((c.scoreRate || 0) * 100)}%"></div></div>
              </div>`
              )
              .join('')}
          </div>
          <div style="background:#fffdf9;border:1px solid #f1ebe0;padding:14px;border-radius:12px">
            <div style="font-weight:800;margin-bottom:10px">SOLO 思维结构层级</div>
            ${solos
              .map(
                (s) => `
              <div class="bar-row">
                <div style="display:flex;justify-content:space-between;font-size:12px"><span>${esc(s.name)}</span><b>${s.correctCount}/${s.totalCount} (${Math.round((s.scoreRate || 0) * 100)}%)</b></div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.scoreRate || 0) * 100)}%;background:#6366f1"></div></div>
              </div>`
              )
              .join('')}
            <div style="font-size:12px;color:#475569;margin-top:12px;line-height:1.6">${esc(rp.diagnosis?.soloInsight || '')}</div>
          </div>
        </div>

        <div style="font-weight:800;margin-bottom:10px">逐题作答明细（${rp.correctCount}/${rp.totalCount} 正确）</div>
        <div class="matrix">
          ${(rp.itemResults || [])
            .map(
              (it) => `
            <div class="m-cell ${it.isCorrect ? 'm-ok' : 'm-err'}" title="你的答案：${esc(it.userAnswer || '未答')} / 标准答案：${esc(it.correctAnswer)}">
              <div>${esc(it.displayNo)}</div>
              <div>${it.isCorrect ? '✓' : '✗'} ${esc(it.userAnswer || '-')}/${esc(it.correctAnswer)}</div>
            </div>`
            )
            .join('')}
        </div>
        `,
        { wide: true }
      );
    } catch (err) {
      toast(err.message);
    }
  };

  // ==================== 5. 管理员角色与权限 ====================
  async function renderAdmins() {
    $('#pageHeading').textContent = '管理员账号与角色权限';
    $('#topbarActions').innerHTML = `<button id="btnAddAdmin" class="btn btn-primary">+ 新增管理员</button>`;
    $('#btnAddAdmin').onclick = () => {
      openModal(
        '新增后台管理员',
        `<form id="addAdminForm" class="stack-form">
          <div class="form-row-2">
            <label><span>登录账号 *</span><input name="username" required minlength="3" /></label>
            <label><span>初始密码（至少6位）*</span><input name="password" required minlength="6" /></label>
          </div>
          <div class="form-row-2">
            <label><span>显示名称</span><input name="displayName" placeholder="如：合作机构教务老师" /></label>
            <label><span>角色权限</span>
              <select name="role">
                <option value="org_admin">机构管理员（仅管理本机构学员与报告）</option>
                <option value="super_admin">超级管理员（全局权限 + 题库编辑）</option>
              </select>
            </label>
          </div>
          <label><span>绑定机构码（机构管理员必填，超管可留空）</span><input name="orgCode" placeholder="如：CLIENT3000" /></label>
          <button type="submit" class="btn btn-primary">创建管理员</button>
        </form>`
      );
      $('#addAdminForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/admins', { method: 'POST', body: Object.fromEntries(fd.entries()) });
          toast('管理员创建成功');
          closeModal();
          renderAdmins();
        } catch (err) {
          toast(err.message);
        }
      };
    };

    const data = await api('/admins');
    $('#contentArea').innerHTML = `
      <div class="panel">
        <div class="table-wrap">
          <table>
            <thead><tr><th>账号</th><th>显示名</th><th>角色权限</th><th>绑定机构</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead>
            <tbody>
              ${data.items
                .map(
                  (a) => `
                <tr>
                  <td><b>${esc(a.username)}</b></td>
                  <td>${esc(a.displayName)}</td>
                  <td><span class="pill ${a.role === 'super_admin' ? 'pill-warn' : 'pill-info'}">${a.role === 'super_admin' ? '超级管理员' : '机构管理员'}</span></td>
                  <td>${esc(a.orgCode || '全部机构')}</td>
                  <td><span class="pill ${a.status === 'active' ? 'pill-active' : 'pill-frozen'}">${a.status === 'active' ? '正常' : '已冻结'}</span></td>
                  <td>${fmtTime(a.lastLoginAt)}</td>
                  <td>
                    <button class="btn btn-outline btn-sm" onclick="window.__resetAdminPwd(${a.id}, '${esc(a.username)}')">重置密码</button>
                    ${
                      a.id !== state.admin.id
                        ? `<button class="btn ${a.status === 'active' ? 'btn-danger' : 'btn-success'} btn-sm" onclick="window.__toggleAdmin(${a.id}, '${a.status === 'active' ? 'frozen' : 'active'}')">${a.status === 'active' ? '冻结' : '解冻'}</button>`
                        : ''
                    }
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  window.__toggleAdmin = async (id, status) => {
    try {
      await api(`/admins/${id}`, { method: 'PATCH', body: { status } });
      toast('操作成功');
      renderAdmins();
    } catch (err) {
      toast(err.message);
    }
  };

  window.__resetAdminPwd = async (id, uname) => {
    const pwd = prompt(`请输入管理员 ${uname} 的新密码（至少6位）：`);
    if (!pwd || pwd.length < 6) return;
    try {
      await api(`/admins/${id}`, { method: 'PATCH', body: { newPassword: pwd } });
      toast('管理员密码已重置');
    } catch (err) {
      toast(err.message);
    }
  };

  // Boot
  if (state.token) {
    bootAuthenticated();
  }
})();
