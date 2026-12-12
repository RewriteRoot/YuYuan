/**
 * 共享运行时（无框架）：登录态、请求封装、下拉、轻提示、记录渲染
 * 挂载到 window.KAI，供登录页 / 教师端 / 家长端三个页面复用
 */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  /* ---------- 通用小工具 ---------- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* ---------- 登录态（localStorage + JWT） ---------- */
  const KAI = {
    $, $$, escapeHtml,
    /** 统计计数：纯数字最多两位，超过 99 只显示概数加单位（如 99+条） */
    fmtCount(n, unit) {
      return n > 99 ? '99+' + (unit || '') : String(n);
    },
    /** 点击学生姓名：弹 Toast 显示「姓名 / 学籍编号 / 家长」（名字支持「、」分隔的多人，首次查询自动随机生成） */
    async showStudentCode(names) {
      const list = String(names || '').split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
      if (!list.length) return;
      try {
        const parts = await Promise.all(list.map(async (n) => {
          const d = await KAI.api('/api/students/code/' + encodeURIComponent(n));
          const ps = (d.parents || []).join('、') || '未绑定';
          return `姓名：${n}　学籍：${d.code}　家长：${ps}`;
        }));
        KAI.showMsg(parts.join('\n'), 'info');
      } catch (err) { KAI.showMsg(err.message, 'err'); }
    },
    /** 长按 0.5 秒弹 Toast 显示学籍编号（用于点击=选择/切换的姓名 chips，长按不干扰点选；须先于原有点击逻辑绑定） */
    bindLongPressCode(el, name) {
      let timer = null;
      let fired = false;
      el.addEventListener('pointerdown', () => {
        fired = false;
        clearTimeout(timer);
        timer = setTimeout(() => { fired = true; KAI.showStudentCode(name); }, 500);
      });
      const cancel = () => clearTimeout(timer);
      el.addEventListener('pointerup', cancel);
      el.addEventListener('pointerleave', cancel);
      el.addEventListener('pointercancel', cancel);
      // 长按触发后吞掉随后的 click，避免误勾选/误切换（stopImmediatePropagation 同时阻止冒泡到委托容器）
      el.addEventListener('click', (e) => {
        if (!fired) return;
        fired = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      });
      // 长按期间屏蔽系统右键/长按菜单与文字选中干扰
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    },
    getToken: () => localStorage.getItem('kai_token') || '',
    getUser: () => {
      try { return JSON.parse(localStorage.getItem('kai_user') || 'null'); } catch { return null; }
    },
    setAuth(token, user) {
      localStorage.setItem('kai_token', token);
      localStorage.setItem('kai_user', JSON.stringify(user));
    },
    logout() {
      localStorage.removeItem('kai_token');
      localStorage.removeItem('kai_user');
      location.href = '/login.html';
    },
    /** 页面入口鉴权：expectRole 为 'teacher' / 'parent'，不匹配则跳转 */
    guard(expectRole) {
      const user = KAI.getUser();
      if (!KAI.getToken() || !user) { location.href = '/login.html'; return null; }
      if (expectRole && user.role !== expectRole) {
        location.href = user.role === 'teacher' ? '/teacher.html' : '/parent.html';
        return null;
      }
      return user;
    }
  };

  /* ---------- 请求封装：自动带 JWT，统一错误提示 ---------- */
  KAI.api = async function (url, options) {
    const opts = options || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    const token = KAI.getToken();
    if (token) headers.Authorization = 'Bearer ' + token;

    const res = await fetch(url, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { KAI.logout(); return Promise.reject(new Error('登录已过期')); }
    if (!res.ok || data.ok === false) return Promise.reject(new Error(data.msg || '请求失败'));
    return data;
  };

  /* ---------- 轻提示 ---------- */
  const MSG_ICONS = {
    ok: '<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><path d="M9 11l3 3L22 4"/>',
    err: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'
  };
  KAI.showMsg = function (text, type) {
    const t = type || 'info';
    let layer = $('.ui-msg-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'ui-msg-layer';
      document.body.appendChild(layer);
    }
    const el = document.createElement('div');
    el.className = 'ui-msg ui-msg--' + t;
    el.innerHTML = '<svg class="ic ui-msg__i" viewBox="0 0 24 24">' + MSG_ICONS[t] + '</svg><span></span>';
    el.lastElementChild.textContent = text;
    layer.appendChild(el);
    setTimeout(() => {
      el.classList.add('is-out');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }, 2200);
  };

  /* ---------- 下拉（互斥、Esc / 点外部关闭） ---------- */
  function closeSelects() {
    $$('.ui-select.is-open').forEach((s) => {
      s.classList.remove('is-open');
      const tg = $('.ui-select__tg', s);
      const panel = $('.ui-pop__panel', s);
      if (tg) tg.setAttribute('aria-expanded', 'false');
      if (panel) panel.hidden = true;
    });
  }
  document.addEventListener('click', closeSelects);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSelects(); });

  /** 初始化下拉：root 内需有 .ui-select__tg / .ui-pop__panel / [data-select-label] */
  KAI.initSelect = function (root, onChange) {
    const tg = $('.ui-select__tg', root);
    const panel = $('.ui-pop__panel', root);
    const label = $('[data-select-label]', root);
    root.classList.add('is-empty');

    tg.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = root.classList.contains('is-open');
      closeSelects();
      if (!open) {
        root.classList.add('is-open');
        tg.setAttribute('aria-expanded', 'true');
        panel.hidden = false;
      }
    });

    panel.addEventListener('click', (e) => {
      const opt = e.target.closest('.ui-opt');
      if (!opt) return;
      e.stopPropagation();
      $$('.ui-opt', panel).forEach((o) => { o.classList.remove('is-sel'); o.removeAttribute('aria-selected'); });
      opt.classList.add('is-sel');
      opt.setAttribute('aria-selected', 'true');
      label.textContent = opt.textContent.trim();
      root.dataset.value = opt.dataset.value || opt.textContent.trim();
      root.classList.remove('is-empty');
      closeSelects();
      if (onChange) onChange(root.dataset.value);
    });
  };

  /* ---------- 记录卡片渲染（教师端 / 家长端共用） ---------- */
  const ACTIVITY_TAG = {
    '综合记录': 'tag--primary',
    '集体教学': 'tag--primary',
    '户外运动': 'tag--green',
    '区域游戏': 'tag--amber',
    '生活自理': 'tag--violet',
    '艺术创作': 'tag--primary',
    '社交互动': 'tag--green'
  };

  KAI.renderRecord = function (r, opts = {}) {
    const el = document.createElement('article');
    el.className = 'rec';
    const kids = r.children.map((n) => '<span class="tag kid-name" data-kid="' + escapeHtml(n) + '">' + escapeHtml(n) + '</span>').join('');
    const advice = r.advice.map((a) => `
      <li class="advice__i">
        <p>${escapeHtml(a)}</p>
      </li>`).join('');
    const delBtn = typeof opts.onDelete === 'function'
      ? '<button class="rec__del" type="button">删除</button>'
      : '';
    el.innerHTML = `
      <div class="rec__meta">
        <span class="tag ${ACTIVITY_TAG[r.activity] || ''}">${escapeHtml(r.activity)}</span>
        ${kids}
        <span>${escapeHtml(r.createdAt)}</span>
        ${r.teacherName ? `<span>记录人：${escapeHtml(r.teacherName)}</span>` : ''}
        ${delBtn}
      </div>
      <p class="rec__content">${escapeHtml(r.content)}</p>
      <div class="rec__advice-t">
        <svg class="ic" viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>
        AI 教育建议
      </div>
      <ul>${advice}</ul>`;
    if (delBtn) {
      $('.rec__del', el).addEventListener('click', () => opts.onDelete());
    }
    // 孩子姓名可点击：弹 Toast 显示学籍编号
    $$('.kid-name', el).forEach((kid) => kid.addEventListener('click', (e) => {
      e.stopPropagation();
      KAI.showStudentCode(kid.dataset.kid);
    }));
    return el;
  };

  /* ---------- 按钮加载态 ---------- */
  KAI.setLoading = function (btn, on) {
    if (on) {
      btn.dataset.label = btn.textContent;
      btn.classList.add('is-loading');
      btn.innerHTML = '<span class="btn__spin"></span><span>处理中…</span>';
    } else {
      btn.classList.remove('is-loading');
      btn.textContent = btn.dataset.label || '提交';
    }
  };

  /* ---------- 开发者名片：双击页脚「Developer ZhaoEntang」打开（数据存库）；右键卡片背景输密码（Developer）进入编辑，署名固定不可改 ---------- */
  const DEV_NAME = 'Developer ZhaoEntang';
  const DEV_PW = 'Developer';
  const DEV_DEFAULT = {
    intro: '我是芋圆的开发者。用心让每个孩子的成长都被温柔看见。',
    info: '专注于极简设计与优雅交互的创作者',
    site: 'https://izet.top'
  };
  KAI.initDevCard = function () {
    const foot = $$('.page-foot').find((f) => f.textContent.indexOf(DEV_NAME) >= 0);
    if (!foot || $('#devCardModal')) return;
    foot.title = '双击查看开发者信息';
    foot.style.cursor = 'pointer';

    // 名片弹窗（注入 body，所有页面复用同一套 DOM）
    const card = document.createElement('div');
    card.className = 'modal';
    card.id = 'devCardModal';
    card.hidden = true;
    card.innerHTML = `
      <div class="modal__mask"></div>
      <div class="modal__card dev-card" role="dialog" aria-modal="true">
        <button class="modal__x dev-card__x" type="button" aria-label="关闭">
          <svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
        <div class="dev-card__head">
          <b class="dev-card__name">${DEV_NAME}</b>
          <a class="dev-card__site" target="_blank" rel="noopener" hidden></a>
        </div>
        <div class="dev-card__body"></div>
        <div class="dev-card__acts" hidden>
          <button class="btn btn--ghost dev-card__cancel" type="button">取消</button>
          <button class="btn btn--primary dev-card__save" type="button">保存</button>
        </div>
      </div>`;
    document.body.appendChild(card);

    // 密码验证小弹窗（右键卡片背景弹出）
    const auth = document.createElement('div');
    auth.className = 'modal';
    auth.id = 'devAuthModal';
    auth.hidden = true;
    auth.innerHTML = `
      <div class="modal__mask"></div>
      <div class="modal__card dev-auth" role="dialog" aria-modal="true">
        <div class="modal__head">
          <h2 class="card__t">开发者验证</h2>
          <button class="modal__x" type="button" aria-label="关闭">
            <svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <input class="input dev-auth__pw" type="password" placeholder="请输入开发者密码" autocomplete="off" />
        <button class="btn btn--primary btn--block dev-auth__ok" type="button">确定</button>
      </div>`;
    document.body.appendChild(auth);

    let d = Object.assign({}, DEV_DEFAULT);
    const cardEl = $('.dev-card', card);
    const bodyEl = $('.dev-card__body', card);
    const siteEl = $('.dev-card__site', card);
    const actsEl = $('.dev-card__acts', card);
    const pwEl = $('.dev-auth__pw', auth);

    const open = (el) => { el.hidden = false; };
    const close = (el) => { el.hidden = true; };

    const renderView = () => {
      cardEl.classList.remove('is-editing');
      actsEl.hidden = true;
      // 网站仅接受 http(s) 链接，否则按纯文本展示
      if (d.site && /^https?:\/\//i.test(d.site)) {
        siteEl.hidden = false;
        siteEl.href = d.site;
        siteEl.textContent = d.site;
      } else if (d.site) {
        siteEl.hidden = false;
        siteEl.removeAttribute('href');
        siteEl.textContent = d.site;
      } else {
        siteEl.hidden = true;
      }
      bodyEl.innerHTML = `
        <div class="dev-row"><span class="dev-row__k">个人介绍</span><p class="dev-row__v">${escapeHtml(d.intro) || '—'}</p></div>
        <div class="dev-row"><span class="dev-row__k">个人信息</span><p class="dev-row__v">${escapeHtml(d.info) || '—'}</p></div>`;
    };
    const renderEdit = () => {
      cardEl.classList.add('is-editing');
      actsEl.hidden = false;
      bodyEl.innerHTML = `
        <div class="field">
          <label class="field__label">个人介绍</label>
          <textarea class="textarea dev-e-intro" maxlength="500" rows="3">${escapeHtml(d.intro)}</textarea>
        </div>
        <div class="field">
          <label class="field__label">个人信息</label>
          <input class="input dev-e-info" maxlength="100" value="${escapeHtml(d.info)}" />
        </div>
        <div class="field">
          <label class="field__label">个人网站</label>
          <input class="input dev-e-site" maxlength="200" placeholder="https://…" value="${escapeHtml(d.site)}" />
        </div>
        <p class="card__hint">开发者署名「${DEV_NAME}」不可修改</p>`;
    };

    // 双击页脚打开名片（打开时拉取库中最新数据，失败沿用当前展示）
    foot.addEventListener('dblclick', async () => {
      renderView();
      open(card);
      try {
        const r = await KAI.api('/api/dev-card');
        d = { intro: r.intro || '', info: r.info || '', site: r.site || '' };
        if (!cardEl.classList.contains('is-editing')) renderView();
      } catch { /* 拉取失败沿用默认展示 */ }
    });
    // 关闭：点遮罩或右上角 ✕
    $('.modal__mask', card).addEventListener('click', () => close(card));
    $('.dev-card__x', card).addEventListener('click', () => close(card));
    // 右键卡片背景（遮罩）：弹出密码验证（屏蔽系统菜单）
    $('.modal__mask', card).addEventListener('contextmenu', (e) => {
      e.preventDefault();
      pwEl.value = '';
      open(auth);
      pwEl.focus();
    });
    // 密码验证：正确进入编辑态，错误轻提示
    const tryAuth = () => {
      if (pwEl.value === DEV_PW) {
        close(auth);
        renderEdit();
      } else {
        KAI.showMsg('密码错误', 'err');
      }
    };
    $('.dev-auth__ok', auth).addEventListener('click', tryAuth);
    pwEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryAuth(); });
    $('.modal__mask', auth).addEventListener('click', () => close(auth));
    $('.modal__x', auth).addEventListener('click', () => close(auth));
    // 编辑态：保存写数据库（携带进入编辑时验证过的密码），取消回到查看态
    $('.dev-card__save', card).addEventListener('click', async () => {
      const next = {
        intro: $('.dev-e-intro', card).value.trim(),
        info: $('.dev-e-info', card).value.trim(),
        site: $('.dev-e-site', card).value.trim()
      };
      const btn = $('.dev-card__save', card);
      KAI.setLoading(btn, true);
      try {
        const r = await KAI.api('/api/dev-card', { method: 'PUT', body: JSON.stringify(Object.assign({ password: DEV_PW }, next)) });
        d = { intro: r.intro, info: r.info, site: r.site };
        renderView();
        KAI.showMsg('开发者信息已保存', 'ok');
      } catch (err) {
        KAI.showMsg(err.message, 'err');
      } finally {
        KAI.setLoading(btn, false);
      }
    });
    $('.dev-card__cancel', card).addEventListener('click', renderView);
    // Esc 关闭最上层弹窗
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!auth.hidden) close(auth);
      else if (!card.hidden) close(card);
    });
  };
  // 各页面 script 位于 body 底部，页脚已存在，直接初始化
  KAI.initDevCard();

  /* ---------- 联系方式选择器（我的信息弹窗：六种联系方式添加/删除，教师家长共用） ---------- */
  const CT_TYPES = [
    { k: 'phone', label: 'MobilePhone', ph: '请输入手机号' },
    { k: 'wechat', label: 'WeChat', ph: '请输入微信号' },
    { k: 'dingtalk', label: 'DingTalk', ph: '请输入钉钉号' },
    { k: 'whatsapp', label: 'WhatsApp', ph: '请输入 WhatsApp 号' },
    { k: 'line', label: 'LINE', ph: '请输入 LINE ID' },
    { k: 'telegram', label: 'Telegram', ph: '请输入 Telegram 用户名' }
  ];
  KAI.CT_LABEL = Object.fromEntries(CT_TYPES.map((t) => [t.k, t.label]));   // 类型 → 显示名（展示联系方式用）
  /**
   * 绑定一个联系方式编辑器。root 内需有：[data-ct-list] 已有列表、[data-ct-add] 添加按钮、
   * [data-ct-editor] 编辑块（内含 [data-ct-type] 类型下拉、[data-ct-val] 值输入、[data-ct-ok]/[data-ct-no] 按钮）。
   * 返回 { get, set }：get() 取当前数据对象；set(data) 整体覆盖并重渲染。
   */
  KAI.contactPicker = function (root) {
    const listEl = root.querySelector('[data-ct-list]');
    const addBtn = root.querySelector('[data-ct-add]');
    const editor = root.querySelector('[data-ct-editor]');
    const typeEl = root.querySelector('[data-ct-type]');
    const valEl = root.querySelector('[data-ct-val]');
    let data = {};

    const restTypes = () => CT_TYPES.filter((t) => !data[t.k]);

    function renderTypes() {
      const rest = restTypes();
      typeEl.innerHTML = rest.map((t) => `<option value="${t.k}">${t.label}</option>`).join('');
      // 全部添加后收起入口；编辑中保持展开
      if (editor.hidden) addBtn.hidden = rest.length === 0;
      const cur = rest.find((t) => t.k === typeEl.value) || rest[0];
      if (cur) { typeEl.value = cur.k; valEl.placeholder = cur.ph; }
    }
    function renderList() {
      listEl.innerHTML = CT_TYPES.filter((t) => data[t.k]).map((t) => `
        <span class="ct-item">
          <b class="ct-item__k">${t.label}</b>
          <span class="ct-item__v">${escapeHtml(data[t.k])}</span>
          <button class="ct-item__x" type="button" data-ct-del="${t.k}" aria-label="删除${t.label}">
            <svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </span>`).join('');
      renderTypes();
    }
    function openEditor() {
      editor.hidden = false;
      addBtn.hidden = true;
      valEl.value = '';
      renderTypes();
      valEl.focus();
    }
    function closeEditor() { editor.hidden = true; renderTypes(); }

    listEl.addEventListener('click', (e) => {
      const del = e.target.closest('[data-ct-del]');
      if (!del) return;
      delete data[del.dataset.ctDel];
      renderList();
    });
    addBtn.addEventListener('click', openEditor);
    // 切换类型时同步占位文案
    typeEl.addEventListener('change', () => {
      const cur = CT_TYPES.find((t) => t.k === typeEl.value);
      if (cur) valEl.placeholder = cur.ph;
    });
    root.querySelector('[data-ct-no]').addEventListener('click', closeEditor);
    root.querySelector('[data-ct-ok]').addEventListener('click', () => {
      const v = valEl.value.trim();
      if (!v) { valEl.focus(); return; }
      data[typeEl.value] = v.slice(0, 100);
      closeEditor();
      renderList();
    });

    renderList();
    return {
      get: () => Object.assign({}, data),
      set: (d) => {
        data = Object.assign({}, d || {});
        editor.hidden = true;
        renderList();
      }
    };
  };

  window.KAI = KAI;
})();
