/* 访问控制：进入填名字、只读/可编辑、申请权限、管理员审批与访客日志 */
(function () {
  'use strict';
  var API = 'https://zhoulong-studio-sync.pages.dev';
  var VIEWER_KEY = 'studio-viewer-v1';   // {name, role, status}
  var NAME_KEY = 'studio-viewer-name-v1'; // 只记名字：保证只输一次
  var ADMIN_CODE_KEY = 'studio-admin-code-v1';
  var viewer = null;
  var adminCode = '';
  var savedName = '';
  try { viewer = JSON.parse(localStorage.getItem(VIEWER_KEY) || 'null'); } catch (e) {}
  try { savedName = localStorage.getItem(NAME_KEY) || ''; } catch (e) {}
  try { adminCode = localStorage.getItem(ADMIN_CODE_KEY) || ''; } catch (e) {}

  // cookie 双保险：localStorage 被清/换存储时仍能记住名字（同一浏览器/域名内）
  function setCookie(name, value, days) {
    try { var d = new Date(); d.setTime(d.getTime() + days * 86400000); document.cookie = encodeURIComponent(name) + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/;SameSite=Lax'; } catch (e) {}
  }
  function getCookie(name) {
    try { var m = document.cookie.match(new RegExp('(?:^|; )' + encodeURIComponent(name) + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
  }
  if (!savedName) savedName = getCookie(NAME_KEY); // localStorage 没有则从 cookie 恢复
  function rememberName(name) {
    try { localStorage.setItem(NAME_KEY, name); } catch (e) {}
    setCookie(NAME_KEY, name, 365); // 存一年
  }

  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function canEdit() { return viewer && (viewer.role === 'editor' || viewer.role === 'admin') && viewer.status === 'approved'; }
  function isAdmin() { return viewer && viewer.role === 'admin' && viewer.status === 'approved'; }

  function post(path, body, auth) {
    var headers = { 'Content-Type': 'application/json' };
    if (auth) headers['Authorization'] = 'Bearer ' + auth;
    return fetch(API + path, { method: 'POST', headers: headers, body: JSON.stringify(body || {}) }).then(r => r.json());
  }
  function get(path, auth) {
    var headers = {};
    if (auth) headers['Authorization'] = 'Bearer ' + auth;
    return fetch(API + path, { headers: headers }).then(r => r.json());
  }

  /* ---------- 登录遮罩（按岗位点选人名 + 其他访客输入） ---------- */
  function getStaffGroups() {
    var fallback = {
      '管理': ['阿龙'],
      '基础摄影': ['曹傲宇', '陈丽娜', '游苗'],
      '创新组': ['杨建勋', '勾应颖', '刘意', '张智'],
      '摄影助理': ['白炳锦', '张亚涛'],
      '模特': ['夏艺方', '何雨馨', '穆灿', '钱小蝶'],
      '修片': ['何梓瑜']
    };
    var inactive = {};
    var roster = fallback;
    try {
      var raw = JSON.parse(localStorage.getItem('studio-ops-settings-v1') || 'null');
      if (raw && raw.roster && typeof raw.roster === 'object') {
        roster = Object.assign({ '管理': ['阿龙'] }, raw.roster);
      }
      if (raw && Array.isArray(raw.inactiveStaff)) {
        raw.inactiveStaff.forEach(function (n) { inactive[n] = true; });
      }
    } catch (e) {}
    return Object.keys(roster).map(function (role) {
      var label = role === '基础摄影' ? '拍摄组' : role;
      var names = (roster[role] || []).filter(function (n) { return n && !inactive[n]; });
      return [label, names];
    }).filter(function (pair) { return pair[1].length > 0; });
  }

  function showLogin() {
    var groups = getStaffGroups();
    var groupsHtml = groups.map(function (pair) {
      var role = pair[0], names = pair[1];
      return '<div class="access-group"><span class="access-role">' + esc(role) + '</span><div class="access-pills">' +
        names.map(function (n) {
          var active = savedName === n ? ' is-saved' : '';
          return '<button type="button" class="access-pill' + active + '" data-pick-name="' + esc(n) + '">' + esc(n) + '</button>';
        }).join('') +
        '</div></div>';
    }).join('');

    var mask = document.createElement('div');
    mask.id = 'access-mask';
    mask.innerHTML =
      '<div class="access-card access-login-card">' +
      '<div class="access-brand">◈ CENTRAL STUDIO</div>' +
      '<h2>欢迎进入中台拍摄工作台</h2>' +
      '<p class="access-sub">请点击你的名字直接进入；如不在名单内，请在下方填写姓名（访客默认只读）。</p>' +
      '<div class="access-groups">' + groupsHtml + '</div>' +
      '<div class="access-other-label">其他访客 / 手动输入</div>' +
      '<div class="access-input-row">' +
      '<input id="access-name" type="text" maxlength="32" placeholder="输入其他姓名" autocomplete="name" value="' + esc(savedName) + '">' +
      '<button id="access-enter" class="access-btn">进入网站</button>' +
      '</div>' +
      '<div id="access-msg" class="access-msg"></div>' +
      '<p class="access-tip">首次进入默认为「只读」，如需编辑请在页面顶部申请权限。</p>' +
      '</div>';
    var style = document.createElement('style');
    style.textContent =
      '#access-mask{position:fixed;inset:0;z-index:99999;background:rgba(6,8,14,.94);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.access-card{width:min(540px,100%);max-height:90vh;overflow:auto;background:#14141c;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:28px;box-shadow:0 24px 80px #000;color:#f4f3f8}' +
      '.access-brand{color:#e8c58e;font-size:12px;letter-spacing:.14em;margin-bottom:12px}' +
      '.access-card h2{color:#f5f0fa;font-size:21px;margin:0 0 8px}' +
      '.access-sub{color:#a19eb2;font-size:13px;line-height:1.65;margin:0 0 18px}' +
      '.access-groups{display:grid;gap:10px;margin-bottom:16px}' +
      '.access-group{display:grid;grid-template-columns:72px 1fr;gap:8px;align-items:start;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06)}' +
      '.access-role{font-size:12px;color:#9d98b3;padding-top:5px;font-weight:600}' +
      '.access-pills{display:flex;flex-wrap:wrap;gap:6px}' +
      '.access-pill{padding:6px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(30,29,42,.9);color:#ece9f6;font-size:13px;cursor:pointer;transition:all .15s}' +
      '.access-pill:hover{border-color:#c4b5fd;background:rgba(196,181,253,.18);color:#fff;transform:translateY(-1px)}' +
      '.access-pill.is-saved{border-color:#e8c58e;background:rgba(232,197,142,.18);color:#f7e4c2;font-weight:700}' +
      '.access-other-label{font-size:12px;color:#8e89a4;margin-bottom:6px}' +
      '.access-input-row{display:flex;gap:8px;align-items:stretch}' +
      '#access-name{flex:1;min-width:0;box-sizing:border-box;padding:11px 13px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:#0b0b10;color:#fff;font-size:14px;outline:none}' +
      '#access-name:focus{border-color:#c4b5fd}' +
      '.access-msg{color:#e8b96b;font-size:12px;min-height:18px;margin-top:8px}' +
      '.access-btn{flex:none;padding:11px 18px;border:0;border-radius:10px;background:linear-gradient(135deg,#e2d6ff 0%,#f1d8b3 100%);color:#13111c;font-size:14px;font-weight:700;cursor:pointer}' +
      '.access-btn:disabled{opacity:.6;cursor:not-allowed}' +
      '.access-tip{color:#7d7892;font-size:11px;line-height:1.6;margin:12px 0 0;text-align:center}' +
      '@media(max-width:520px){.access-card{padding:20px}.access-group{grid-template-columns:1fr;gap:6px}.access-role{padding-top:0}}';
    document.head.appendChild(style);
    document.body.appendChild(mask);
    var input = document.getElementById('access-name');
    var btn = document.getElementById('access-enter');
    var msg = document.getElementById('access-msg');
    var submit = function (pickedName) {
      var name = String(pickedName || input.value || '').trim();
      if (!name) { msg.textContent = '请先点选或填写你的姓名'; return; }
      input.value = name;
      btn.disabled = true;
      mask.querySelectorAll('.access-pill').forEach(function (p) { p.disabled = true; });
      msg.textContent = '正在进入…';
      post('/access/visit', { name: name }).then(function (data) {
        if (!data || !data.name) {
          msg.textContent = '进入失败，请重试';
          btn.disabled = false;
          mask.querySelectorAll('.access-pill').forEach(function (p) { p.disabled = false; });
          return;
        }
        viewer = { name: data.name, role: data.role, status: data.status };
        try { localStorage.setItem(VIEWER_KEY, JSON.stringify(viewer)); } catch (e) {}
        rememberName(data.name); // 名字写入 localStorage + cookie 双保险
        mask.remove();
        // 首次进入也要挂载悬浮按钮（否则手机第一次打开看不到 AI 助手/管理）
        addAIButton();
        addAdminLauncher();
        applyMode();
        try { window.dispatchEvent(new Event('studio-team-refresh')); } catch (e) {}
      }).catch(function () {
        if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
          viewer = { name: name, role: 'viewer', status: 'readonly' };
          try { localStorage.setItem(VIEWER_KEY, JSON.stringify(viewer)); } catch (e) {}
          rememberName(name);
          mask.remove();
          addAIButton();
          addAdminLauncher();
          applyMode();
          try { window.dispatchEvent(new Event('studio-team-refresh')); } catch (e) {}
          return;
        }
        msg.textContent = '网络异常，请重试';
        btn.disabled = false;
        mask.querySelectorAll('.access-pill').forEach(function (p) { p.disabled = false; });
      });
    };
    mask.querySelectorAll('[data-pick-name]').forEach(function (pill) {
      pill.onclick = function () { submit(pill.getAttribute('data-pick-name')); };
    });
    btn.onclick = function () { submit(); };
    input.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    setTimeout(function () { input.focus(); }, 100);
  }

  /* ---------- 顶部状态条 ---------- */
  function ensureBar() {
    var bar = document.querySelector('.access-bar');
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'access-bar';
    bar.style.cssText = 'position:sticky;top:0;z-index:9000;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:9px 4%;background:rgba(12,12,18,.88);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-bottom:1px solid rgba(255,255,255,.08);color:#ece9f6;font-size:13px';
    var header = document.querySelector('header');
    if (header && header.parentNode) header.parentNode.insertBefore(bar, header);
    else document.body.insertBefore(bar, document.body.firstChild);
    return bar;
  }
  function renderBar() {
    if (!viewer) return;
    var bar = ensureBar();
    var roleText = canEdit() ? (isAdmin() ? '管理员 · 可编辑' : '已授权 · 可编辑') : (viewer.status === 'pending' ? '只读 · 待审批' : '只读');
    var html = '<span>👤 ' + esc(viewer.name) + '</span>' +
      '<span style="color:#9b8fb0">·</span>' +
      '<span style="color:' + (canEdit() ? '#7ee0b0' : '#e8b96b') + '">' + roleText + '</span>' +
      '<span style="flex:1"></span>';
    if (!canEdit()) {
      html += '<button id="access-request" style="padding:6px 12px;border:1px solid #8a6fd4;background:#2a2140;color:#d9c9ff;border-radius:7px;cursor:pointer">申请编辑权限</button>';
    }
    html += '<button id="admin-launcher" style="padding:6px 12px;border:1px solid #6b4fa0;background:#241f33;color:#d9c9ff;border-radius:7px;cursor:pointer">权限管理</button>';
    html += '<button id="access-switch" style="padding:6px 12px;border:1px solid #4a4258;background:#241f2e;color:#cfc6db;border-radius:7px;cursor:pointer">切换身份</button>';
    bar.innerHTML = html;
    var adm = document.getElementById('admin-launcher');
    if (adm) adm.onclick = openAdminModal;
    var header = document.querySelector('header');
    if (header) header.style.top = bar.offsetHeight + 'px';
    var req = document.getElementById('access-request');
    if (req) req.onclick = function () {
      req.disabled = true; req.textContent = '提交中…';
      post('/access/request', { name: viewer.name }).then(function (data) {
        viewer.status = data.status || 'pending';
        try { localStorage.setItem(VIEWER_KEY, JSON.stringify(viewer)); } catch (e) {}
        req.textContent = '已提交，等待批准';
        renderBar();
      }).catch(function () { req.disabled = false; req.textContent = '申请编辑权限'; });
    };
    document.getElementById('access-switch').onclick = function () {
      try { localStorage.removeItem(VIEWER_KEY); localStorage.removeItem(NAME_KEY); } catch (e) {}
      setCookie(NAME_KEY, '', -1);
      viewer = null;
      savedName = '';
      var oldBar = document.querySelector('.access-bar');
      if (oldBar) oldBar.remove();
      showLogin();
    };
  }

  /* ---------- 只读模式：禁用所有编辑入口 + 轻提示 ---------- */
  function showAccessToast(text) {
    var toast = document.querySelector('#access-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'access-toast';
      toast.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(12px);z-index:99000;padding:10px 18px;border-radius:999px;background:rgba(20,20,28,.94);border:1px solid rgba(232,197,142,.42);color:#f4ede0;font-size:13px;box-shadow:0 12px 36px rgba(0,0,0,.5);opacity:0;pointer-events:none;transition:opacity .2s,transform .2s';
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(-50%) translateY(12px)';
    }, 2400);
  }
  var observer = null;
  function applyMode() {
    renderBar();
    var editable = canEdit();
    document.body.classList.toggle('access-readonly', !editable);
    if (!document.body._accessReadonlyToastBound) {
      document.body._accessReadonlyToastBound = true;
      document.addEventListener('pointerdown', function (e) {
        if (canEdit()) return;
        var main = document.querySelector('main');
        if (!main) return;
        var x = e.clientX, y = e.clientY;
        var disabledEls = main.querySelectorAll('button:disabled, input:disabled, select:disabled, textarea:disabled');
        for (var i = 0; i < disabledEls.length; i++) {
          var el = disabledEls[i];
          if (el.closest('#adminUnlockForm')) continue;
          var r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            showAccessToast('当前为只读模式，如需编辑请点击顶部「申请编辑权限」');
            break;
          }
        }
      }, true);
    }
    if (!observer) {
      observer = new MutationObserver(function () { if (!canEdit()) disableEdits(); });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    if (!editable) disableEdits();
  }
  function disableEdits() {
    // 禁用保存/新增/删除/导入等操作按钮，但保留导航、标签切换、申请权限
    var keep = ['access-request', 'access-switch', 'adminCodeInput', 'adminLogin', 'adminApprove', 'adminReject', 'adminRefreshVisits', 'adminPageCode', 'adminOpenModal'];
    document.querySelectorAll('main button, main input[type=submit]').forEach(function (b) {
      if (b.closest('.tasks-page') || b.closest('#adminUnlockForm')) return; // 任务中心与管理员解锁表单放行
      if (keep.indexOf(b.id) >= 0) return;
      var txt = (b.textContent || '').trim();
      var isNav = b.hasAttribute('data-tab') || b.hasAttribute('data-home-section') || b.hasAttribute('data-report-jump') ||
        b.hasAttribute('data-photo-next') || b.hasAttribute('data-photo-prev') || b.hasAttribute('data-photo') ||
        b.getAttribute('aria-label') === '关闭相册' || b.getAttribute('type') === 'button' && /关闭|下一张|上一张|展开/.test(txt);
      if (isNav) return;
      // 保存/新增/删除/添加/导入/移除/快捷加条数等编辑动作
      if (/保存|新增|删除|添加|移除|导入|清空|重置|编辑|上传|创建|确认|^\+\d+$/.test(txt) || b.hasAttribute('data-delete') || b.hasAttribute('data-remove') || b.hasAttribute('data-add-shot')) {
        b.disabled = true;
        b.style.opacity = '.45';
        b.style.cursor = 'not-allowed';
      }
    });
    // 禁用表单输入
    document.querySelectorAll('main input, main textarea, main select').forEach(function (el) {
      if (el.closest('.tasks-page') || el.closest('#adminUnlockForm')) return; // 任务中心与管理员解锁表单放行
      if (keep.indexOf(el.id) >= 0) return;
      if (el.type === 'search') return; // 搜索允许
      el.disabled = true;
    });
  }

  /* ---------- 管理后台面板（审批 + 访客） ---------- */
  function loadAdmin() {
    var area = document.getElementById('adminArea');
    if (!area) return;
    area.style.display = 'block';
    area.innerHTML = '<div style="color:#9b8fb0;font-size:12px">加载中…</div>';
    Promise.all([get('/admin/users', adminCode), get('/admin/visits', adminCode)]).then(function (res) {
      var users = (res[0] && res[0].users) || [];
      var visits = (res[1] && res[1].visits) || [];
      if (res[0] && res[0].error) { area.innerHTML = '<div style="color:#e88">管理员码无效</div>'; return; }
      var html = '<h4 style="color:#e8e0f2;margin:6px 0">人员权限（' + users.length + '）</h4>';
      if (!users.length) html += '<div style="color:#7d748c">暂无登记人员</div>';
      users.forEach(function (u) {
        var tag = u.role === 'admin' ? '管理员' : (u.role === 'editor' ? '可编辑' : '只读');
        var st = u.status === 'approved' ? '已批准' : (u.status === 'rejected' ? '已拒绝' : '待审批');
        html += '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-top:1px solid #ffffff12">' +
          '<strong style="color:#f5f0fa;min-width:80px">' + esc(u.name) + '</strong>' +
          '<span style="color:#9b8fb0">' + tag + ' · ' + st + '</span>' +
          '<span style="flex:1"></span>' +
          '<button class="admin-act adminApprove" data-name="' + esc(u.name) + '" data-role="editor" style="padding:5px 10px;border:1px solid #3ad6bf;background:#153a37;color:#8ff0dd;border-radius:6px;cursor:pointer">批准编辑</button>' +
          '<button class="admin-act adminApprove" data-name="' + esc(u.name) + '" data-role="reader" style="padding:5px 10px;border:1px solid #5c98f4;background:#16294a;color:#9dc2ff;border-radius:6px;cursor:pointer">设只读</button>' +
          '<button class="admin-act adminApprove" data-name="' + esc(u.name) + '" data-role="admin" style="padding:5px 10px;border:1px solid #b99aff;background:#2c2145;color:#d9c9ff;border-radius:6px;cursor:pointer">设管理员</button>' +
          '<button class="admin-act adminReject" data-name="' + esc(u.name) + '" style="padding:5px 10px;border:1px solid #6b4250;background:#3a1f28;color:#ffb0bd;border-radius:6px;cursor:pointer">拒绝</button>' +
          '</div>';
      });
      var d = (res[1] && res[1].date) || '';
      html += '<h4 style="color:#e8e0f2;margin:18px 0 6px">今日访客（' + d + '，' + visits.length + ' 人）</h4>';
      if (!visits.length) html += '<div style="color:#7d748c">今日暂无访问记录</div>';
      visits.forEach(function (v) {
        var t = (v.first_at || '').replace('T', ' ').slice(0, 16);
        html += '<div style="padding:6px 0;border-top:1px solid #ffffff0e;color:#cfc6db">' + esc(v.name) + ' <span style="color:#7d748c">· 首次 ' + esc(t) + ' · 访问 ' + (v.count || 1) + ' 次</span></div>';
      });
      area.innerHTML = html;
      area.querySelectorAll('.adminApprove').forEach(function (b) {
        b.onclick = function () {
          post('/admin/approve', { name: b.dataset.name, role: b.dataset.role }, adminCode).then(loadAdmin);
        };
      });
      area.querySelectorAll('.adminReject').forEach(function (b) {
        b.onclick = function () { post('/admin/reject', { name: b.dataset.name }, adminCode).then(loadAdmin); };
      });
    }).catch(function () { area.innerHTML = '<div style="color:#e88">加载失败，请重试</div>'; });
  }

  /* ---------- AI 问答助手（免费额度内的 Llama） ---------- */
  function addAIButton() {
    if (document.querySelector('#ai-assistant-btn')) return;
    var btn = document.createElement('button');
    btn.id = 'ai-assistant-btn';
    btn.innerHTML = '✨ 中台小秘书';
    btn.setAttribute('aria-label', '打开中台小秘书');
    btn.style.cssText = 'position:fixed;right:22px;bottom:82px;z-index:90;padding:11px 16px;border:1px solid #fff8;border-radius:26px;background:linear-gradient(135deg,#a76bf0,#e05fa8,#5c98f4);background-size:200% auto;color:#fff;font-size:13px;font-weight:800;cursor:pointer;box-shadow:0 8px 24px #000a,0 0 18px #c56bff55;letter-spacing:.02em;animation:secGlow 3s linear infinite';
    var st = document.createElement('style');
    st.textContent = '@keyframes secGlow{0%{background-position:0% center}100%{background-position:200% center}}@media(max-width:760px){#ai-assistant-btn{right:112px!important;bottom:62px!important;padding:7px 12px!important;font-size:12px!important}}';
    document.head.appendChild(st);
    btn.onclick = openAI;
    document.body.appendChild(btn);
  }
  function openAI() {
    var existing = document.querySelector('#ai-box');
    if (existing) { existing.remove(); return; }
    var dbPanel = document.querySelector('.db-panel');
    if (dbPanel && !dbPanel.hidden) {
      dbPanel.hidden = true;
      var dbLaunch = document.querySelector('.db-launch');
      if (dbLaunch) dbLaunch.setAttribute('aria-expanded', 'false');
    }
    var box = document.createElement('div');
    box.id = 'ai-box';
    box.innerHTML =
      '<div class="ai-head">✨ 中台小秘书 <span style="font-size:11px;color:#d8b8ff;font-weight:400">你的拍摄搭子 · 免费</span> <button id="ai-clear" title="清空当前聊天记录" style="float:right;background:none;border:0;color:#d8b8ff;cursor:pointer;font-size:11px;margin-right:6px">清空记录</button> <button id="ai-close" style="float:right;background:none;border:0;color:#fff;cursor:pointer;font-size:18px">×</button></div>' +
      '<div class="ai-tabs"><button class="ai-tab active" data-mode="ask">随便聊聊</button><button class="ai-tab" data-mode="analyze">拆对标</button><button class="ai-tab" data-mode="image">生个图</button></div>' +
      '<div id="ai-log" class="ai-log"><div class="ai-msg ai-sys" id="ai-welcome"></div></div>' +
      '<div id="ai-attach" class="ai-attach" hidden><img id="ai-attach-img" alt="已选图片"><button type="button" id="ai-attach-remove" title="移除图片">×</button></div>' +
      '<div class="ai-input-row"><label class="ai-upload" title="添加产品图／参考图">＋<input id="ai-file" type="file" accept="image/*" hidden></label><input id="ai-q" placeholder="问我点什么…"><button id="ai-send">发送</button></div>';
    var style = document.createElement('style');
    style.textContent =
      '#ai-box{position:fixed;right:22px;bottom:136px;z-index:8600;width:min(420px,calc(100vw - 24px));height:min(560px,calc(100vh - 160px));background:#15131c;border:1px solid #5a456e;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 16px 60px #000c,0 0 30px #a76bf033}@media(max-width:600px){#ai-box{right:12px;bottom:122px;height:min(520px,calc(100vh - 140px))}}' +
      '.ai-head{padding:12px 16px;background:linear-gradient(135deg,#3a2450,#242044);color:#f3eaff;font-weight:800}' +
      '.ai-tabs{display:flex;border-bottom:1px solid #3a3348;background:#1b1826}' +
      '.ai-tab{flex:1;padding:10px 4px;background:none;border:0;color:#9b8fb0;font-size:12px;cursor:pointer;border-bottom:2px solid transparent}' +
      '.ai-tab.active{color:#e6d2ff;border-bottom-color:#a76bf0;font-weight:700}' +
      '.ai-log{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px}' +
      '.ai-msg{padding:9px 12px;border-radius:10px;font-size:13px;line-height:1.6;max-width:92%;overflow-wrap:anywhere;white-space:pre-wrap}' +
      '.ai-sys{background:#241f33;color:#cfc6db;align-self:flex-start}' +
      '.ai-user{background:#3a2f5c;color:#fff;align-self:flex-end}' +
      '.ai-reply{background:#1c2733;color:#dce9fc;align-self:flex-start}' +
      '.ai-demo{display:inline-block;margin:5px 4px 0 0;padding:7px 11px;border:1px solid #6b4fa0;border-radius:18px;background:#2a2040;color:#dcc7ff;font-size:12px;cursor:pointer;transition:.15s}' +
      '.ai-demo:hover{background:#3d2b5e;transform:translateY(-1px)}' +
      '.ai-img{background:#1c2733;padding:8px;border-radius:10px;align-self:flex-start;max-width:90%}' +
      '.ai-img img{max-width:100%;border-radius:6px;display:block}' +
      '.ai-input-row{display:flex;gap:8px;padding:10px;border-top:1px solid #3a3348;align-items:center}' +
      '.ai-upload{width:38px;height:38px;flex:none;display:flex;align-items:center;justify-content:center;font-size:22px;line-height:1;border:1px dashed #7a5fae;border-radius:8px;color:#c9b3f5;cursor:pointer;background:#1d1730}' +
      '.ai-upload:hover{background:#2a2042}' +
      '.ai-input-row input{flex:1;min-width:0;padding:10px;border-radius:8px;border:1px solid #4a4258;background:#0e0c14;color:#fff;outline:none;font-size:13px}' +
      '.ai-input-row button{padding:10px 14px;border:0;border-radius:8px;background:linear-gradient(135deg,#a76bf0,#e05fa8);color:#fff;cursor:pointer;font-weight:700}' +
      '.ai-attach{position:relative;display:inline-block;margin:10px 14px 0;padding:4px;border:1px solid #6b4fa0;border-radius:8px;background:#1d1730;align-self:flex-end;max-width:150px}' +
      '.ai-attach[hidden]{display:none!important}' +
      '.ai-attach img{max-width:140px;max-height:100px;border-radius:5px;display:block}' +
      '.ai-attach button{position:absolute;top:-8px;right:-8px;width:22px;height:22px;border:0;border-radius:50%;background:#e05fa8;color:#fff;font-size:15px;line-height:22px;cursor:pointer}' +
      '.ai-userimg{max-width:150px;border-radius:6px;display:block;margin-bottom:4px}';
    document.head.appendChild(style);
    document.body.appendChild(box);
    document.getElementById('ai-close').onclick = function () { box.remove(); };
    document.getElementById('ai-clear').onclick = function () {
      history[mode] = [];
      saveHistory();
      renderWelcome();
      sysMsg('记录清空啦，我们重新开始吧～ ✨');
    };
    var log = document.getElementById('ai-log');
    var q = document.getElementById('ai-q');
    var mode = 'ask';
    var attachedImage = ''; // 压缩后的 data URL（含头）
    /* ---------- 聊天历史（存本地，刷新不丢） ---------- */
    var HISTORY_KEY = 'studio-ai-chat-history-v1';
    var history = { ask: [], analyze: [], image: [] };
    try { var savedHistory = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null'); if (savedHistory && typeof savedHistory === 'object') history = { ask: savedHistory.ask || [], analyze: savedHistory.analyze || [], image: savedHistory.image || [] }; } catch (e) {}
    function saveHistory() {
      // 每个 tab 最多保留 30 条，避免 localStorage 撑爆（图片较占空间）
      ['ask', 'analyze', 'image'].forEach(function (m) { if (history[m].length > 30) history[m] = history[m].slice(-30); });
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch (e) {}
    }
    // 渲染一条历史消息到 log（不写存储）
    function appendMsg(msg) {
      if (msg.kind === 'user') {
        var bubble = document.createElement('div'); bubble.className = 'ai-msg ai-user';
        if (msg.image) { var im = document.createElement('img'); im.className = 'ai-userimg'; im.src = msg.image; bubble.appendChild(im); }
        if (msg.text) bubble.appendChild(document.createTextNode(msg.text));
        log.appendChild(bubble);
      } else if (msg.kind === 'reply') {
        log.insertAdjacentHTML('beforeend', '<div class="ai-msg ai-reply">' + esc(msg.text) + '</div>');
      } else if (msg.kind === 'image') {
        log.insertAdjacentHTML('beforeend', '<div class="ai-img"><img src="' + msg.img + '" alt="AI生成图"><div style="font-size:11px;color:#9b8fb0;margin-top:6px">' + (msg.caption || '中台小秘书生成 · 免费') + '</div></div>');
      }
      log.scrollTop = log.scrollHeight;
    }
    function renderHistory() {
      log.querySelectorAll('.ai-msg:not(#ai-welcome),.ai-img').forEach(function (n) { n.remove(); });
      (history[mode] || []).forEach(appendMsg);
      log.scrollTop = log.scrollHeight;
    }
    // 前端压缩图片。生图需作参考图(模型要求<512px)，压到512；其他视觉理解压到1000
    function compressImage(file, cb, maxOverride) {
      var reader = new FileReader();
      reader.onload = function (e) {
        var img = new Image();
        img.onload = function () {
          var max = maxOverride || 1000, w = img.width, h = img.height;
          if (w > max || h > max) { var s = max / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // 防透明PNG转JPEG变黑
          ctx.drawImage(img, 0, 0, w, h);
          cb(canvas.toDataURL('image/jpeg', maxOverride ? 0.8 : 0.72));
        };
        img.onerror = function () { cb(''); };
        img.src = e.target.result;
      };
      reader.onerror = function () { cb(''); };
      reader.readAsDataURL(file);
    }
    var fileInput = document.getElementById('ai-file');
    var attachBox = document.getElementById('ai-attach');
    fileInput.onchange = function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      // 统一压到512：生图需作参考图(<512px)，视觉理解512也够用，避免切换tab后超限
      compressImage(file, function (dataUrl) {
        attachedImage = dataUrl;
        document.getElementById('ai-attach-img').src = dataUrl;
        attachBox.hidden = false;
        q.focus();
      }, 512);
      fileInput.value = '';
    };
    document.getElementById('ai-attach-remove').onclick = function () {
      attachedImage = ''; attachBox.hidden = true;
    };
    var demos = {
      ask: [
        '按抖音信息流逻辑，给这个产品写一段带货文案（3秒钩子+痛点+卖点）',
        '居家场景带货要怎么打光？给我主光/辅光/轮廓光的具体补光方案',
        '新品除臭贴有哪些信息流拍摄角度和卖点钩子可以挖？',
        '给我起 5 个抓眼球的抖音带货标题'
      ],
      analyze: [
        '贴个对标链接，按抖音信息流逻辑拆它的3秒钩子、场景、灯光和转化套路',
        '这个爆款视频为什么能留住人？帮我拆镜头和打光'
      ],
      image: [
        '居家场景带货：温馨客厅、原木桌、产品陈列、暖色氛围灯+补光、竖屏9:16',
        '产品照片搭景：极简大理石台面+绿植点缀、侧逆光轮廓光、高级质感、竖屏',
        '除臭贴信息流海报：干净背景、产品特写、清晨柔光、卖点突出、竖屏广告感',
        '夜景氛围感带货：暖光台灯、木质背景、生活化陈列、竖屏9:16'
      ]
    };
    var ph = { ask: '问我点什么…（可传产品图）', analyze: '粘贴对标链接，或传参考图…', image: '描述画面，或只传产品图…' };
    function renderWelcome() {
      var w = document.getElementById('ai-welcome');
      var intro = {
        ask: '嗨～我是中台小秘书 ✨ 满脑子都是抖音信息流那点事儿：3秒钩子、搭景打光、带货文案、起标题，随叫随到 😉\n📎 点左下角「＋」上传你的产品图，我就能看图给你搭场景、教打光～',
        analyze: '把对标链接丢给我，我按抖音信息流逻辑帮你拆——3秒怎么留人、场景怎么搭、灯怎么打、怎么转化 👀\n也可以直接传一张对标截图，我照样拆给你看～',
        image: '想要啥画面直接说，我按抖音带货场景给你生成竖屏参考图 🎨\n📎 传一张你的产品图，我会把产品融进场景里出参考图，一天免费出 200 张～'
      }[mode];
      w.textContent = intro;
      if (demos[mode] && demos[mode].length) {
        var wrap = document.createElement('div');
        wrap.style.marginTop = '8px';
        demos[mode].forEach(function (d) {
          var b = document.createElement('button');
          b.className = 'ai-demo';
          b.textContent = d.length > 30 ? d.slice(0, 30) + '…' : d;
          b.title = d;
          b.onclick = function () { q.value = d; send(); };
          wrap.appendChild(b);
        });
        w.appendChild(wrap);
      }
    }
    document.querySelectorAll('.ai-tab').forEach(function (tab) {
      tab.onclick = function () {
        mode = tab.dataset.mode;
        document.querySelectorAll('.ai-tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
        renderWelcome();
        renderHistory();
        q.placeholder = ph[mode];
        q.focus();
      };
    });
    renderWelcome();
    function sysMsg(t) { log.insertAdjacentHTML('beforeend', '<div class="ai-msg ai-sys">' + esc(t) + '</div>'); log.scrollTop = log.scrollHeight; }
    // 从网站真实数据构造人效摘要，杜绝 AI 凭空编人名
    function realStats() {
      var people = [];
      try {
        var settings = JSON.parse(localStorage.getItem('studio-ops-settings-v1') || '{}');
        var roster = settings.roster || {};
        Object.keys(roster).forEach(function (g) {
          (Array.isArray(roster[g]) ? roster[g] : []).forEach(function (n) { if (n && people.indexOf(n) < 0) people.push(n); });
        });
      } catch (e) {}
      var tasks = [];
      try { tasks = JSON.parse(localStorage.getItem('studio-ops-v1') || '[]') || []; } catch (e) {}
      var stat = {};
      people.forEach(function (n) { stat[n] = { tasks: 0, shots: 0 }; });
      var roleKeys = ['lead', 'assistant', 'model', 'retouch', 'handModel'];
      tasks.forEach(function (t) {
        var participants = {};
        roleKeys.forEach(function (k) {
          var v = t[k];
          (Array.isArray(v) ? v : String(v || '').split('、')).forEach(function (n) { n = String(n).trim(); if (n) participants[n] = 1; });
        });
        var shot = (t.dailyShotCount != null && t.dailyShotCount !== '') ? Number(t.dailyShotCount) : Number(t.actual || 0);
        if (!isFinite(shot)) shot = 0;
        Object.keys(participants).forEach(function (n) { if (stat[n]) { stat[n].tasks++; stat[n].shots += shot; } });
      });
      var ranked = people.map(function (n) { return { name: n, tasks: stat[n].tasks, shots: stat[n].shots }; })
        .sort(function (a, b) { return b.tasks - a.tasks; });
      return { people: people, ranked: ranked, totalTasks: tasks.length };
    }
    function send() {
      var text = (q.value || '').trim();
      var img = attachedImage;
      if (!text && !img) return;
      q.value = '';
      // 用户气泡：有图先显示缩略图
      var bubble = document.createElement('div');
      bubble.className = 'ai-msg ai-user';
      if (img) { var im = document.createElement('img'); im.className = 'ai-userimg'; im.src = img; bubble.appendChild(im); }
      if (text) bubble.appendChild(document.createTextNode(text));
      log.appendChild(bubble);
      log.scrollTop = log.scrollHeight;
      history[mode].push({ kind: 'user', text: text, image: img || '' });
      saveHistory();
      var endpoint, payload;
      if (mode === 'analyze') {
        endpoint = '/ai/analyze'; payload = { url: text, image: img };
      } else if (mode === 'image') {
        endpoint = '/ai/image'; payload = { prompt: text, image: img };
      } else {
        var ctx = {
          leader: (function () { try { return (JSON.parse(localStorage.getItem('studio-ops-settings-v1') || '{}').leader) || ''; } catch (e) { return ''; } })(),
          name: viewer && viewer.name ? viewer.name : (savedName || ''),
          stats: realStats()
        };
        endpoint = '/ai/ask'; payload = { question: text || '看看这张图片，给我搭建和打光建议', context: ctx, image: img };
      }
      // 发送后清空附件
      attachedImage = ''; attachBox.hidden = true;
      sysMsg('让我想想哈…马上就好 😉');
      fetch(API + endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }).then(function (r) { return r.json(); }).then(function (d) {
        var t = log.querySelector('.ai-sys:last-child'); if (t) t.remove();
        if (d.image) {
          var promptLine = d.prompt ? '<div style="font-size:11px;color:#b9a7d6;margin-top:6px;line-height:1.5">✨ 实际用的画面词：<span style="color:#d9c9ff">' + esc(d.prompt) + '</span><br><span style="color:#7d748c">可复制去别的 AI 生图工具用</span></div>' : '';
          log.insertAdjacentHTML('beforeend', '<div class="ai-img"><img src="' + d.image + '" alt="AI生成图"><div style="font-size:11px;color:#9b8fb0;margin-top:6px">中台小秘书生成 · 免费</div>' + promptLine + '</div>');
          history[mode].push({ kind: 'image', img: d.image, caption: '中台小秘书生成 · 免费' + (d.prompt ? '｜画面词：' + d.prompt : '') });
        } else if (d.answer) {
          log.insertAdjacentHTML('beforeend', '<div class="ai-msg ai-reply">' + esc(d.answer) + '</div>');
          history[mode].push({ kind: 'reply', text: d.answer });
        } else {
          log.insertAdjacentHTML('beforeend', '<div class="ai-msg ai-reply">' + esc(d.error || '暂时无法处理') + '</div>');
          history[mode].push({ kind: 'reply', text: d.error || '暂时无法处理' });
        }
        saveHistory();
        log.scrollTop = log.scrollHeight;
      }).catch(function () {
        var t = log.querySelector('.ai-sys:last-child'); if (t) t.remove();
        sysMsg('哎呀网络打了个盹，再戳我一下嘛～');
      });
    }
    document.getElementById('ai-send').onclick = send;
    q.onkeydown = function (e) { if (e.key === 'Enter') send(); };
    renderHistory();
    q.focus();
  }

  /* ---------- 启动 ---------- */
  function boot() {
    // 名字只输一次：本地有 viewer 或历史名字，都静默恢复，不再弹窗
    var name = viewer && viewer.name ? viewer.name : (savedName || '');
    if (!name) { showLogin(); return; }
    // 用已记住的名字刷新权限状态（异步，不阻塞），不要求再次输入
    post('/access/visit', { name: name }).then(function (data) {
      if (data && data.name) {
        viewer = { name: data.name, role: data.role, status: data.status };
        try { localStorage.setItem(VIEWER_KEY, JSON.stringify(viewer)); } catch (e) {}
        rememberName(data.name);
      }
      applyMode();
    }).catch(function () {
      if (!viewer && (location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
        viewer = { name: name, role: 'viewer', status: 'readonly' };
      }
      applyMode();
    });
    // 先用本地缓存的 viewer 立即渲染，避免等待
    if (viewer) applyMode();
    addAIButton();
    addAdminLauncher();
  }
  function addAdminLauncher() {
    // 权限管理按钮已整合进顶部 .access-bar，避免悬浮遮挡正文与聊天发送按钮
  }
  function openAdminModal() {
    var old = document.querySelector('#admin-modal');
    if (old) { old.remove(); return; }
    if (!document.querySelector('#access-card-style')) {
      var st = document.createElement('style');
      st.id = 'access-card-style';
      st.textContent = '.access-card{width:min(460px,100%);background:#15131c;border:1px solid #3a3348;border-radius:16px;padding:34px;box-shadow:0 24px 80px #000;color:#f5f0fa}';
      document.head.appendChild(st);
    }
    var modal = document.createElement('div');
    modal.id = 'admin-modal';
    modal.innerHTML = '<div class="access-card" style="width:min(620px,100%);max-height:82vh;overflow:auto">' +
      '<div style="display:flex;align-items:center;justify-content:space-between">' +
      '<h2 style="color:#f5f0fa;font-size:19px;margin:0">权限与访问管理</h2>' +
      '<button id="admin-close" style="background:none;border:0;color:#aaa;cursor:pointer;font-size:22px">×</button></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:16px 0">' +
      '<input id="adminCodeInput" type="password" placeholder="输入管理员码" style="flex:1;min-width:160px;padding:9px;border-radius:7px;border:1px solid #4a4258;background:#0e0c14;color:#fff">' +
      '<button id="adminLogin" style="padding:9px 16px;border:0;border-radius:7px;background:#8a6fd4;color:#fff;cursor:pointer">解锁</button></div>' +
      '<div id="adminArea" style="display:none"></div></div>';
    modal.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(6,8,14,.85);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px';
    document.body.appendChild(modal);
    var closeModal = function () { modal.remove(); document.removeEventListener('keydown', onEsc); };
    var onEsc = function (e) { if (e.key === 'Escape') closeModal(); };
    document.addEventListener('keydown', onEsc);
    modal.onclick = function (e) { if (e.target === modal) closeModal(); };
    document.getElementById('admin-close').onclick = closeModal;
    document.getElementById('adminLogin').onclick = function () {
      var code = (document.getElementById('adminCodeInput').value || '').trim();
      if (!code) { alert('请输入管理员码'); return; }
      adminCode = code;
      try { localStorage.setItem(ADMIN_CODE_KEY, code); } catch (e) {}
      loadAdmin();
    };
    if (adminCode) { document.getElementById('adminCodeInput').value = adminCode; loadAdmin(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
