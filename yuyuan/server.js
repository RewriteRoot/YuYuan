/**
 * 幼儿园 AI 观察记录系统 · 服务端
 * 技术栈：Express + node:sqlite（Node 内置）+ JWT + bcrypt + DeepSeek(OpenAI 兼容) AI 建议
 * 启动：npm install && npm start   （需 Node >= 22.5，node:sqlite 依赖）
 */
'use strict';

require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const bcrypt = require('bcryptjs');        // bcrypt 算法的纯 JS 实现，API 与 bcrypt 一致
const jwt = require('jsonwebtoken');
const { DatabaseSync } = require('node:sqlite');

/* ========== 1. 配置（来自 .env） ========== */
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'kai-dev-secret-please-change';
const DEEPSEEK_BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const TEACHER_REGISTER_CODE = process.env.TEACHER_REGISTER_CODE || '默认';        // 教师注册口令
const PARENT_REGISTER_CODE = process.env.PARENT_REGISTER_CODE || '默认';        // 家长注册口令

/* ========== 2. 数据库（首次运行自动建表，生成 data/data.db） ========== */
const DB_DIR = process.env.DB_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DB_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DB_DIR, 'data.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT UNIQUE NOT NULL,              -- 登录姓名（教师=教师姓名；家长=家长姓名主号）
    password   TEXT NOT NULL,                     -- bcrypt 哈希
    role       TEXT NOT NULL CHECK (role IN ('teacher', 'parent')),
    children   TEXT NOT NULL DEFAULT '[]',        -- 家长姓名绑定的孩子姓名 JSON 数组（可多个）
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS records (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id   INTEGER NOT NULL,                -- 提交教师 id
    teacher_name TEXT NOT NULL,
    children     TEXT NOT NULL,                   -- JSON 数组：本次涉及的孩子姓名
    activity     TEXT NOT NULL,                   -- 活动类型
    content      TEXT NOT NULL,                   -- 观察记录正文
    advice       TEXT NOT NULL DEFAULT '[]',      -- JSON 数组：3 条 AI 教育建议
    created_at   TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS classes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,             -- 班级名称（教师自定义，可重命名）
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS students (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id   INTEGER NOT NULL,                 -- 所属班级
    name       TEXT NOT NULL UNIQUE,             -- 学生姓名（全园唯一，家长注册与教师评价都按姓名定位）
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS announcement (    -- 系统公告（单行：教师编辑，全体家长可读）
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    title      TEXT NOT NULL DEFAULT '',
    content    TEXT NOT NULL DEFAULT '',
    updated_at TEXT,
    updated_by TEXT
  );
  CREATE TABLE IF NOT EXISTS mails (           -- 站内邮件（教师 ↔ 家长互发）
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id   INTEGER NOT NULL,              -- 发件人
    receiver_id INTEGER NOT NULL,              -- 收件人
    content     TEXT NOT NULL,
    read_at     TEXT,                          -- 收件人标记已读的时间（NULL = 未读）
    created_at  TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS surveys (         -- 问卷调查（教师针对某孩子制作）
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id   INTEGER NOT NULL,             -- 制作教师 id
    teacher_name TEXT NOT NULL,
    title        TEXT NOT NULL,
    child        TEXT NOT NULL,                -- 针对的孩子姓名（花名册内，全园唯一）
    questions    TEXT NOT NULL,                -- JSON：[{id, stem, type:'single'|'multi'|'boolean'|'text', options:[]}]（boolean 选项固定为「是」「否」）
    ai_note      TEXT NOT NULL DEFAULT '',     -- 老师对 AI 说的附加要求（生成分析时遵循，如：请按题型分别分析）
    ai_result    TEXT,                         -- JSON：{ analysis, suggestions:[...] }（确认后生成）
    status       TEXT NOT NULL DEFAULT 'collecting', -- collecting|submitted|reviewing|reviewed|finalized
    created_at   TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at   TEXT
  );
  CREATE TABLE IF NOT EXISTS survey_answers (  -- 问卷作答（家长提交，每家长每问卷一份）
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    survey_id    INTEGER NOT NULL,
    parent_id    INTEGER NOT NULL,
    parent_name  TEXT NOT NULL,
    items        TEXT NOT NULL,                -- JSON：[{qid, value}]（value 为字符串或字符串数组）
    submitted_at TEXT DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS dev_card (        -- 开发者名片（单行：双击页脚署名查看，凭密码 Developer 修改）
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    intro TEXT NOT NULL DEFAULT '',            -- 个人介绍
    info  TEXT NOT NULL DEFAULT '',            -- 个人信息
    site  TEXT NOT NULL DEFAULT ''             -- 个人网站
  );
  INSERT OR IGNORE INTO announcement (id) VALUES (1);
  INSERT OR IGNORE INTO dev_card (id, intro, info, site) VALUES (1, '「芋圆・让共育更亲近、更清晰、更安心」的开发者。致力于用 AI 与数据，让每个孩子的成长都被温柔看见。', '专注学前教育 · 感统训练数字化 · 家园共育', 'https://izet.top');
`);
try { db.exec("ALTER TABLE mails ADD COLUMN read_at TEXT"); } catch { /* 旧库已存在则忽略 */ }
// 兼容旧库结构：补 children 列（新库建表已带，此语句失败可忽略）
try { db.exec("ALTER TABLE users ADD COLUMN children TEXT NOT NULL DEFAULT '[]'"); } catch { /* 已存在则忽略 */ }
// 兼容旧库结构：补 surveys.ai_note 列（老师对 AI 的附加要求）
try { db.exec("ALTER TABLE surveys ADD COLUMN ai_note TEXT NOT NULL DEFAULT ''"); } catch { /* 已存在则忽略 */ }
// 兼容旧库结构：补 students.code 列（学籍编号：8 位大写字母+数字，防重名、便于教师分辨）
try { db.exec("ALTER TABLE students ADD COLUMN code TEXT"); } catch { /* 已存在则忽略 */ }
// 兼容旧库结构：补 users.contacts 列（联系方式：JSON 对象，键为联系方式类型）
try { db.exec("ALTER TABLE users ADD COLUMN contacts TEXT NOT NULL DEFAULT '{}'"); } catch { /* 已存在则忽略 */ }

/* ========== 3. 通用工具 ========== */
const ok = (res, data) => res.json(Object.assign({ ok: true }, data));
const fail = (res, code, msg) => res.status(code).json({ ok: false, msg });

/** 解析家长姓名绑定的孩子姓名列表 */
const parseChildren = (u) => {
  try {
    const arr = JSON.parse((u && u.children) || '[]');
    return Array.isArray(arr) ? arr.map(String).filter(Boolean) : [];
  } catch { return []; }
};

/** 解析用户联系方式（JSON 对象：{ phone, wechat, ... }，坏数据返回空对象） */
const CONTACT_KEYS = ['phone', 'wechat', 'dingtalk', 'whatsapp', 'line', 'telegram'];
const parseContacts = (u) => {
  try {
    const obj = JSON.parse((u && u.contacts) || '{}');
    const out = {};
    for (const k of CONTACT_KEYS) if (obj[k]) out[k] = String(obj[k]);
    return out;
  } catch { return {}; }
};

const pubUser = (u) => ({ id: u.id, username: u.username, role: u.role, children: parseChildren(u), contacts: parseContacts(u) });

/** 级联清理：删除涉及这些孩子姓名的观察记录，并从所有账号的绑定孩子中移除这些姓名 */
function cascadeRemoveChildren(names) {
  const set = new Set(names.filter(Boolean));
  if (!set.size) return;
  // 删除涉及这些孩子的观察记录
  for (const r of db.prepare('SELECT id, children FROM records').all()) {
    let arr = [];
    try { arr = JSON.parse(r.children || '[]'); } catch { /* 忽略坏数据 */ }
    if (Array.isArray(arr) && arr.some((n) => set.has(n))) {
      db.prepare('DELETE FROM records WHERE id = ?').run(r.id);
    }
  }
  // 从各账号（家长）绑定的孩子姓名中移除
  for (const u of db.prepare('SELECT id, children FROM users').all()) {
    let arr = [];
    try { arr = JSON.parse(u.children || '[]'); } catch { /* 忽略坏数据 */ }
    if (!Array.isArray(arr)) continue;
    const kept = arr.filter((n) => !set.has(n));
    if (kept.length !== arr.length) {
      db.prepare('UPDATE users SET children = ? WHERE id = ?').run(JSON.stringify(kept), u.id);
    }
  }
  // 删除这些孩子相关的问卷及其全部作答
  for (const s of db.prepare('SELECT id, child FROM surveys').all()) {
    if (set.has(s.child)) {
      db.prepare('DELETE FROM survey_answers WHERE survey_id = ?').run(s.id);
      db.prepare('DELETE FROM surveys WHERE id = ?').run(s.id);
    }
  }
}

function shapeRecord(r) {
  return {
    id: r.id,
    teacherName: r.teacher_name,
    children: JSON.parse(r.children),
    activity: r.activity,
    content: r.content,
    advice: JSON.parse(r.advice),
    createdAt: r.created_at
  };
}

function signToken(user) {
  return jwt.sign(pubUser(user), JWT_SECRET, { expiresIn: '7d' });
}

/** 登录鉴权中间件：解析 Bearer JWT，并回库核对账号仍存在（已删账号的旧 token 立即失效） */
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return fail(res, 401, '请先登录');
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return fail(res, 401, '登录已过期，请重新登录');
  }
  // 漏洞修复：token 有效期 7 天，不能只信签名；账号被删除后旧 token 必须作废
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.id);
  if (!user) return fail(res, 401, '登录已失效，请重新登录');
  req.user = pubUser(user); // 以数据库为准，避免旧 token 里过期的角色/孩子名单
  next();
}

/** 角色守卫：needRole('teacher') */
const needRole = (role) => (req, res, next) =>
  req.user.role === role ? next() : fail(res, 403, '没有权限执行该操作');

/* ========== 4. AI 教育建议（DeepSeek deepseek-flash /chat/completions） ========== */
// 未配置 API Key 或调用失败时的兜底建议，保证系统可离线演示
const FALLBACK_ADVICE = [
  '在活动中多给予孩子语言回应与鼓励，帮助其建立表达自信。',
  '提供与本次表现相关的延伸材料或小游戏，巩固孩子获得的新经验。',
  '关注孩子的情绪与专注时长，适时调整任务难度，保持积极体验。'
];

async function generateAdvice(activity, content, children) {
  if (!DEEPSEEK_API_KEY) return FALLBACK_ADVICE.slice();
  const userPrompt = `活动类型：${activity}\n参与孩子：${children.join('、')}\n观察记录：${content}`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const res = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        temperature: 0.7,
        messages: [
          {
            role: 'system',
            content: '你是资深幼儿教育专家。请根据教师的观察记录给出 3 条具体、可操作的中文教育建议，每条 25-60 字。只输出一个 JSON 数组（恰好 3 个字符串元素），不要任何解释文字或代码块标记。'
          },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const data = await res.json();
    if (!res.ok) throw new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);

    const text = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    // 模型输出可能夹杂说明文字，兜底提取 JSON 数组
    const cleaned = text.replace(/```json|```/g, '').trim();
    const jsonText = /\[[\s\S]*\]/.test(cleaned) ? cleaned.match(/\[[\s\S]*\]/)[0] : cleaned;
    const arr = JSON.parse(jsonText);
    const list = (Array.isArray(arr) ? arr : [])
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 3);
    if (list.length < 3) throw new Error('AI 返回建议不足 3 条');
    return list;
  } catch (err) {
    console.warn('[DeepSeek] 生成建议失败，已使用默认建议：', err.message);
    return FALLBACK_ADVICE.slice();
  }
}

/* ========== 5. 登录注册接口 ========== */
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.redirect('/login.html'));

/** 注册：{ password, role, regCode, username, children? }（regCode 须等于对应身份的注册口令）
 *  教师：username = 教师姓名
 *  家长：username = 家长姓名（主号）；children = 孩子姓名列表（1-6 个，登录时主号或任一孩子姓名均可进入） */
app.post('/api/register', (req, res) => {
  const { username, password, role, regCode, children } = req.body || {};
  const pwd = String(password || '');

  if (role !== 'teacher' && role !== 'parent') return fail(res, 400, '请选择身份');
  // 教师与家长使用各自独立的注册口令
  const expectCode = role === 'teacher' ? TEACHER_REGISTER_CODE : PARENT_REGISTER_CODE;
  if (String(regCode || '').trim() !== expectCode) return fail(res, 403, '注册口令错误');
  if (pwd.length < 6) return fail(res, 400, '密码至少 6 位');

  let name = String(username || '').trim();
  let kids = [];
  // 主号姓名：教师=教师姓名；家长=家长姓名
  const nameLabel = role === 'teacher' ? '教师姓名' : '家长姓名';
  if (name.length < 2 || name.length > 20) return fail(res, 400, `${nameLabel}需为 2-20 个字符`);
  if (!/^[一-龥0-9]+$/.test(name)) return fail(res, 400, `${nameLabel}只能输入汉字和数字`);

  if (role === 'parent') {
    // 家长：绑定 1-6 个孩子姓名，以家长姓名为主号
    kids = (Array.isArray(children) ? children : String(children || '').split(/[、，,;；\s]+/))
      .map((s) => String(s).trim()).filter(Boolean);
    if (!kids.length) return fail(res, 400, '请填写孩子姓名');
    if (kids.length > 6) return fail(res, 400, '最多绑定 6 个孩子');
    if (new Set(kids).size !== kids.length) return fail(res, 400, '孩子姓名有重复');
    for (const k of kids) {
      if (k.length < 2 || k.length > 20) return fail(res, 400, `孩子姓名「${k}」需为 2-20 个字符`);
      if (!/^[一-龥0-9]+$/.test(k)) return fail(res, 400, `孩子姓名「${k}」只能输入汉字和数字`);
    }
    if (kids.includes(name)) return fail(res, 400, '孩子姓名不能与家长姓名相同');
    // 班级花名册校验：孩子姓名必须已由教师加入某班级，才能以此注册家长账号
    const listed = roster();
    const notIn = kids.find((k) => !listed.has(k));
    if (notIn) return fail(res, 403, `孩子「${notIn}」不在班级花名册中，请先联系教师添加`);
  }

  if (db.prepare('SELECT id FROM users WHERE username = ?').get(name)) return fail(res, 409, '该姓名已被注册');

  // 孩子姓名全局唯一，保证"任填一个孩子姓名"能唯一匹配到登录姓名
  if (role === 'parent') {
    const used = new Set();
    for (const u of db.prepare('SELECT username, children FROM users').all()) {
      used.add(u.username);
      parseChildren(u).forEach((n) => used.add(n));
    }
    const dup = kids.find((k) => used.has(k));
    if (dup) return fail(res, 409, `孩子姓名「${dup}」已被使用`);
  }

  const hash = bcrypt.hashSync(pwd, 10);
  const info = db
    .prepare('INSERT INTO users (username, password, role, children) VALUES (?,?,?,?)')
    .run(name, hash, role, JSON.stringify(kids));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  ok(res, { token: signToken(user), user: pubUser(user) });
});

/** 登录：{ username, password }（家长可用主号或任一绑定的孩子姓名） */
app.post('/api/login', (req, res) => {
  const name = String((req.body || {}).username || '').trim();
  let user = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  if (!user) {
    // 未匹配到同名时，按"绑定的孩子姓名"匹配家长姓名
    for (const u of db.prepare("SELECT * FROM users WHERE role = 'parent'").all()) {
      if (parseChildren(u).includes(name)) { user = u; break; }
    }
  }
  if (!user || !bcrypt.compareSync(String((req.body || {}).password || ''), user.password)) {
    return fail(res, 401, '姓名或密码错误');
  }
  ok(res, { token: signToken(user), user: pubUser(user) });
});

/** 当前登录用户 */
app.get('/api/me', auth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return fail(res, 401, '姓名不存在');
  ok(res, { user: pubUser(user) });
});

/** 家长绑定的孩子及其班级归属（成长档案头部标签用）：children = [{ name, className }] */
app.get('/api/my-children', auth, needRole('parent'), (req, res) => {
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const kids = me ? parseChildren(me) : [];
  const classes = db.prepare('SELECT id, name FROM classes').all();
  const children = kids.map((name) => {
    const stu = db.prepare('SELECT class_id FROM students WHERE name = ?').get(name);
    const cls = stu ? classes.find((c) => c.id === stu.class_id) : null;
    return { name, className: cls ? cls.name : '' };
  });
  ok(res, { children });
});

/** 修改自己的信息：{ username?, oldPassword?, newPassword? }（改密码必须先验证旧密码） */
app.put('/api/me', auth, (req, res) => {
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!me) return fail(res, 401, '姓名不存在');
  const body = req.body || {};

  // 姓名：与注册同规则，且不得与任何其他账号的用户名/孩子名、自己的孩子名重复
  let name = me.username;
  if (body.username !== undefined && String(body.username || '').trim() !== me.username) {
    name = String(body.username || '').trim();
    if (name.length < 2 || name.length > 20) return fail(res, 400, '姓名需为 2-20 个字符');
    if (!/^[一-龥0-9]+$/.test(name)) return fail(res, 400, '姓名只能输入汉字和数字');
    const used = new Set();
    for (const u of db.prepare('SELECT id, username, children FROM users').all()) {
      if (u.id !== me.id) used.add(u.username);
      parseChildren(u).forEach((n) => used.add(n));
    }
    if (used.has(name)) return fail(res, 409, `姓名「${name}」已被使用`);
  }

  // 密码：填写新密码时必须验证旧密码
  let hash = me.password;
  if (body.newPassword) {
    if (!bcrypt.compareSync(String(body.oldPassword || ''), me.password)) return fail(res, 400, '旧密码不正确');
    const newPwd = String(body.newPassword);
    if (newPwd.length < 6) return fail(res, 400, '新密码至少 6 位');
    hash = bcrypt.hashSync(newPwd, 10);
  }

  // 联系方式：仅接受六种合法类型，值为字符串（空值视为删除该项）
  let contacts = parseContacts(me);
  if (body.contacts !== undefined) {
    if (typeof body.contacts !== 'object' || body.contacts === null || Array.isArray(body.contacts)) {
      return fail(res, 400, '联系方式格式不正确');
    }
    const next = {};
    for (const k of CONTACT_KEYS) {
      const v = String(body.contacts[k] || '').trim();
      if (v) next[k] = v.slice(0, 100);
    }
    contacts = next;
  }

  db.prepare('UPDATE users SET username = ?, password = ?, contacts = ? WHERE id = ?').run(name, hash, JSON.stringify(contacts), me.id);
  ok(res, { user: pubUser(db.prepare('SELECT * FROM users WHERE id = ?').get(me.id)) });
});

/* ========== 6. 班级管理接口（教师自定义班级与学生花名册） ========== */
/** 花名册：全部学生姓名集合，家长注册与教师评价都以它为准 */
function roster() {
  const set = new Set();
  for (const r of db.prepare('SELECT name FROM students').all()) set.add(r.name);
  return set;
}

/** 班级列表（含各班学生），班级管理卡片与评价筛选共用 */
app.get('/api/classes', auth, needRole('teacher'), (req, res) => {
  const list = db.prepare('SELECT * FROM classes ORDER BY id').all()
    .map((c) => ({
      id: c.id,
      name: c.name,
      students: db.prepare('SELECT id, name FROM students WHERE class_id = ? ORDER BY id').all(c.id)
    }));
  ok(res, { classes: list });
});

/** 新建班级：{ name } */
app.post('/api/classes', auth, needRole('teacher'), (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  if (!name) return fail(res, 400, '请输入班级名称');
  if (name.length > 20) return fail(res, 400, '班级名称不能超过 20 个字');
  try {
    const info = db.prepare('INSERT INTO classes (name) VALUES (?)').run(name);
    return ok(res, { id: info.lastInsertRowid });
  } catch {
    return fail(res, 409, '班级名称已存在');
  }
});

/** 重命名班级：{ name } */
app.put('/api/classes/:id', auth, needRole('teacher'), (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) return fail(res, 404, '班级不存在');
  const name = String((req.body || {}).name || '').trim();
  if (!name) return fail(res, 400, '请输入班级名称');
  if (name.length > 20) return fail(res, 400, '班级名称不能超过 20 个字');
  try {
    db.prepare('UPDATE classes SET name = ? WHERE id = ?').run(name, cls.id);
    return ok(res, {});
  } catch {
    return fail(res, 409, '班级名称已存在');
  }
});

/** 删除班级：连同班内学生名单一起移除，并级联删除相关观察记录、清理家长账号绑定 */
app.delete('/api/classes/:id', auth, needRole('teacher'), (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) return fail(res, 404, '班级不存在');
  const names = db.prepare('SELECT name FROM students WHERE class_id = ?').all(cls.id).map((s) => s.name);
  cascadeRemoveChildren(names);
  db.prepare('DELETE FROM students WHERE class_id = ?').run(cls.id);
  db.prepare('DELETE FROM classes WHERE id = ?').run(cls.id);
  ok(res, {});
});

/** 添加学生：{ name }（仅汉字和数字，全园不重名） */
app.post('/api/classes/:id/students', auth, needRole('teacher'), (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) return fail(res, 404, '班级不存在');
  const name = String((req.body || {}).name || '').trim();
  if (name.length < 2 || name.length > 20) return fail(res, 400, '学生姓名需为 2-20 个字符');
  if (!/^[一-龥0-9]+$/.test(name)) return fail(res, 400, '学生姓名只能输入汉字和数字');
  try {
    db.prepare('INSERT INTO students (class_id, name) VALUES (?,?)').run(cls.id, name);
    return ok(res, {});
  } catch {
    return fail(res, 409, `学生「${name}」已在花名册中`);
  }
});

/** 移除学生：同时删除其相关观察记录，并从家长账号绑定孩子中移除该姓名 */
app.delete('/api/students/:id', auth, needRole('teacher'), (req, res) => {
  const stu = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
  if (!stu) return fail(res, 404, '学生不存在');
  cascadeRemoveChildren([stu.name]);
  db.prepare('DELETE FROM students WHERE id = ?').run(stu.id);
  ok(res, {});
});

/* ========== 6.4.5 学籍编号（8 位大写字母+数字，防重名、便于教师分辨） ========== */
const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
/** 随机生成 8 位学籍编号（大写字母与阿拉伯数字混合），并保证全园不重复 */
function genCode() {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 8; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  } while (db.prepare('SELECT 1 FROM students WHERE code = ?').get(code));
  return code;
}

/** 取学生学籍编号；首次查询时自动随机生成并入库（懒生成） */
function ensureStudentCode(name) {
  const stu = db.prepare('SELECT id, code FROM students WHERE name = ?').get(name);
  if (!stu) return null;
  if (stu.code) return stu.code;
  const code = genCode();
  db.prepare('UPDATE students SET code = ? WHERE id = ?').run(code, stu.id);
  return code;
}

/** 查单个学生的学籍编号（点击任意处的学生姓名时前端调用来弹 Toast） */
app.get('/api/students/code/:name', auth, (req, res) => {
  const name = String(req.params.name || '').trim();
  const code = ensureStudentCode(name);
  if (!code) return fail(res, 404, '学生不存在');
  // 绑定该学生的家长用户名（无绑定家长时前端显示「未绑定」）
  const parents = db.prepare("SELECT username, children FROM users WHERE role = 'parent'").all()
    .filter((u) => parseChildren(u).includes(name))
    .map((u) => u.username);
  ok(res, { code, parents });
});

/** 教师批量取全部学生的学籍编号映射（账号管理家长卡片展示用，顺带完成首次生成） */
app.get('/api/student-codes', auth, needRole('teacher'), (req, res) => {
  const codes = {};
  for (const s of db.prepare('SELECT name FROM students ORDER BY id').all()) {
    codes[s.name] = ensureStudentCode(s.name);
  }
  ok(res, { codes });
});

/** 教师修改学籍编号：{ name, code }（须为 8 位大写字母和阿拉伯数字，且全园不重复） */
app.put('/api/students/code', auth, needRole('teacher'), (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const code = String(body.code || '').trim();
  const stu = db.prepare('SELECT id FROM students WHERE name = ?').get(name);
  if (!stu) return fail(res, 404, '学生不存在');
  if (!/^[A-Z0-9]{8}$/.test(code)) return fail(res, 400, '学籍编号必须为 8 位大写字母和阿拉伯数字');
  const taken = db.prepare('SELECT name FROM students WHERE code = ? AND id != ?').get(code, stu.id);
  if (taken) return fail(res, 409, `学籍编号已被「${taken.name}」占用`);
  db.prepare('UPDATE students SET code = ? WHERE id = ?').run(code, stu.id);
  ok(res, { code });
});

/* ========== 6.5 家长账号管理（教师端） ========== */
/** 全园已占用姓名集合：所有账号的用户名 + 绑定孩子（排除 excludeId 自身，供改名/改绑定比对） */
function usedNames(excludeId) {
  const used = new Set();
  for (const u of db.prepare('SELECT id, username, children FROM users').all()) {
    if (u.id === excludeId) continue;
    used.add(u.username);
    parseChildren(u).forEach((n) => used.add(n));
  }
  return used;
}

/** 教师账号列表（家长「联系教师」用：仅姓名与联系方式） */
app.get('/api/teachers', auth, (req, res) => {
  const teachers = db.prepare("SELECT id, username, contacts FROM users WHERE role = 'teacher' ORDER BY id").all()
    .map((u) => ({ id: u.id, username: u.username, contacts: parseContacts(u) }));
  ok(res, { teachers });
});

/** 家长账号列表 */
app.get('/api/parents', auth, needRole('teacher'), (req, res) => {
  const parents = db.prepare("SELECT id, username, children, contacts FROM users WHERE role = 'parent' ORDER BY id").all()
    .map((u) => ({ id: u.id, username: u.username, children: parseChildren(u), contacts: parseContacts(u) }));
  ok(res, { parents });
});

/** 修改家长账号：{ username?, children?, password? }（字段可选，传了才修改） */
app.put('/api/parents/:id', auth, needRole('teacher'), (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'parent'").get(Number(req.params.id));
  if (!user) return fail(res, 404, '家长账号不存在');
  const body = req.body || {};

  // 主号姓名（家长姓名）
  let name = user.username;
  if (body.username !== undefined) {
    name = String(body.username || '').trim();
    if (name.length < 2 || name.length > 20) return fail(res, 400, '家长姓名需为 2-20 个字符');
    if (!/^[一-龥0-9]+$/.test(name)) return fail(res, 400, '家长姓名只能输入汉字和数字');
  }

  // 绑定孩子
  let kids = parseChildren(user);
  if (body.children !== undefined) {
    kids = (Array.isArray(body.children) ? body.children : String(body.children || '').split(/[、，,;；\s]+/))
      .map((s) => String(s).trim()).filter(Boolean);
    if (!kids.length) return fail(res, 400, '请至少绑定一个孩子');
    if (kids.length > 6) return fail(res, 400, '最多绑定 6 个孩子');
    if (new Set(kids).size !== kids.length) return fail(res, 400, '孩子姓名有重复');
    for (const k of kids) {
      if (k.length < 2 || k.length > 20) return fail(res, 400, `孩子姓名「${k}」需为 2-20 个字符`);
      if (!/^[一-龥0-9]+$/.test(k)) return fail(res, 400, `孩子姓名「${k}」只能输入汉字和数字`);
    }
    if (kids.includes(name)) return fail(res, 400, '孩子姓名不能与家长姓名相同');
    // 与班级花名册保持一致：绑定的孩子必须已在册
    const listed = roster();
    const notIn = kids.find((k) => !listed.has(k));
    if (notIn) return fail(res, 403, `孩子「${notIn}」不在班级花名册中，请先在班级管理里添加`);
  }

  // 新密码（留空或未传则不修改）
  let hash = user.password;
  if (body.password) {
    const pwd = String(body.password);
    if (pwd.length < 6) return fail(res, 400, '密码至少 6 位');
    hash = bcrypt.hashSync(pwd, 10);
  }

  // 联系方式：仅接受六种合法类型，值为字符串（空值视为删除该项）
  let contacts = parseContacts(user);
  if (body.contacts !== undefined) {
    if (typeof body.contacts !== 'object' || body.contacts === null || Array.isArray(body.contacts)) {
      return fail(res, 400, '联系方式格式不正确');
    }
    const next = {};
    for (const k of CONTACT_KEYS) {
      const v = String(body.contacts[k] || '').trim();
      if (v) next[k] = v.slice(0, 100);
    }
    contacts = next;
  }

  // 姓名全局唯一：主号与孩子姓名都不能与其他账号（用户名或孩子名）重复
  const used = usedNames(user.id);
  const clash = [name, ...kids].find((n) => used.has(n));
  if (clash) return fail(res, 409, `姓名「${clash}」已被其他账号使用`);

  db.prepare('UPDATE users SET username = ?, password = ?, children = ?, contacts = ? WHERE id = ?')
    .run(name, hash, JSON.stringify(kids), JSON.stringify(contacts), user.id);
  ok(res, {});
});

/** 删除家长账号：同时删除其收发的全部站内邮件、其绑定孩子相关的观察记录，并清理绑定 */
app.delete('/api/parents/:id', auth, needRole('teacher'), (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'parent'").get(Number(req.params.id));
  if (!user) return fail(res, 404, '家长账号不存在');
  // 删除该账号收发的全部邮件与问卷作答
  db.prepare('DELETE FROM mails WHERE sender_id = ? OR receiver_id = ?').run(user.id, user.id);
  db.prepare('DELETE FROM survey_answers WHERE parent_id = ?').run(user.id);
  // 删除其绑定孩子相关的观察记录，并从其他账号绑定中清理这些姓名
  cascadeRemoveChildren(parseChildren(user));
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  ok(res, {});
});

/* ========== 6.8 系统公告与站内邮件 ========== */
/** 公告内容：所有登录用户可读 */
app.get('/api/announcement', auth, (req, res) => {
  const a = db.prepare('SELECT title, content, updated_at, updated_by FROM announcement WHERE id = 1').get();
  ok(res, { announcement: a });
});

/** 修改公告：{ title, content }（仅教师） */
app.put('/api/announcement', auth, needRole('teacher'), (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim();
  const content = String(body.content || '').trim();
  if (!title) return fail(res, 400, '请输入公告标题');
  if (!content) return fail(res, 400, '请输入公告内容');
  db.prepare("UPDATE announcement SET title = ?, content = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = 1")
    .run(title.slice(0, 60), content.slice(0, 2000), req.user.username);
  ok(res, { announcement: db.prepare('SELECT title, content, updated_at, updated_by FROM announcement WHERE id = 1').get() });
});

/** 我的邮件：收到的（发件人身份）与已发送的（收件人 + 对方已读状态） */
app.get('/api/mails', auth, (req, res) => {
  const received = db.prepare(`
    SELECT m.id, m.content, m.created_at, m.read_at, u.username AS sender_name, u.role AS sender_role
    FROM mails m JOIN users u ON u.id = m.sender_id
    WHERE m.receiver_id = ? ORDER BY m.id DESC LIMIT 100
  `).all(req.user.id);
  const sent = db.prepare(`
    SELECT m.id, m.content, m.created_at, m.read_at, u.username AS receiver_name, u.role AS receiver_role
    FROM mails m JOIN users u ON u.id = m.receiver_id
    WHERE m.sender_id = ? ORDER BY m.id DESC LIMIT 100
  `).all(req.user.id);
  ok(res, { received, sent });
});

/** 标记邮件已读：仅收件人本人可操作 */
app.put('/api/mails/:id/read', auth, (req, res) => {
  const m = db.prepare('SELECT id, receiver_id, read_at FROM mails WHERE id = ?').get(Number(req.params.id));
  if (!m || m.receiver_id !== req.user.id) return fail(res, 404, '邮件不存在');
  if (!m.read_at) {
    db.prepare("UPDATE mails SET read_at = datetime('now','localtime') WHERE id = ?").run(m.id);
  }
  ok(res, { read_at: db.prepare('SELECT read_at FROM mails WHERE id = ?').get(m.id).read_at });
});

/** 删除邮件：仅发件人可删，双方均不可见（物理删除） */
app.delete('/api/mails/:id', auth, (req, res) => {
  const m = db.prepare('SELECT id, sender_id FROM mails WHERE id = ?').get(Number(req.params.id));
  if (!m || m.sender_id !== req.user.id) return fail(res, 404, '邮件不存在或无权删除');
  db.prepare('DELETE FROM mails WHERE id = ?').run(m.id);
  ok(res, {});
});

/** 可选收件人：教师 → 家长列表；家长 → 教师列表 */
app.get('/api/mail-contacts', auth, (req, res) => {
  const role = req.user.role === 'teacher' ? 'parent' : 'teacher';
  const contacts = db.prepare('SELECT id, username FROM users WHERE role = ? ORDER BY id').all(role);
  ok(res, { contacts });
});

/** 发送邮件：{ toId, content }（仅教师 ↔ 家长互发） */
app.post('/api/mails', auth, (req, res) => {
  const body = req.body || {};
  const toId = Number(body.toId);
  const content = String(body.content || '').trim();
  if (!toId) return fail(res, 400, '请选择收件人');
  if (!content) return fail(res, 400, '请输入邮件内容');
  if (content.length > 1000) return fail(res, 400, '邮件内容不能超过 1000 字');
  const to = db.prepare('SELECT * FROM users WHERE id = ?').get(toId);
  if (!to) return fail(res, 404, '收件人不存在');
  if (to.role === req.user.role) return fail(res, 403, '只能发送给另一身份的账号');
  db.prepare('INSERT INTO mails (sender_id, receiver_id, content) VALUES (?,?,?)').run(req.user.id, to.id, content);
  ok(res, {});
});

/* ========== 6.9 问卷调查（教师制作 → 家长填写 → 确认 → AI 建议 → 复核 → 定稿） ========== */
const safeParse = (text, dft) => {
  try { const v = JSON.parse(text); return v === null || v === undefined ? dft : v; } catch { return dft; }
};

const parseQuestions = (text) => {
  const arr = safeParse(text, []);
  return Array.isArray(arr) ? arr : [];
};

/** 校验并规整问卷题目：[{stem, type, options?}] → 带 id 的数组；不合法返回 null */
function normSurveyQuestions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 20) return null;
  const out = [];
  for (const q of input) {
    const stem = String((q && q.stem) || '').trim();
    const type = String((q && q.type) || '');
    if (!stem || stem.length > 200) return null;
    let options = [];
    if (type === 'single' || type === 'multi') {
      options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o).trim()).filter(Boolean).slice(0, 8);
      if (options.length < 2 || options.some((o) => o.length > 50)) return null;
    } else if (type === 'boolean') {
      options = ['是', '否']; // 是否题：题干自定义，选项固定
    } else if (type !== 'text') {
      return null;
    }
    out.push({ id: out.length + 1, stem, type, options });
  }
  return out;
}

function shapeSurvey(s, extras) {
  return Object.assign({
    id: s.id,
    teacherName: s.teacher_name,
    title: s.title,
    child: s.child,
    questions: parseQuestions(s.questions),
    aiNote: s.ai_note || '',
    status: s.status,
    aiResult: s.ai_result ? safeParse(s.ai_result, null) : null,
    createdAt: s.created_at,
    updatedAt: s.updated_at
  }, extras || {});
}

/** AI 问卷分析：现状分析 + 1-6 条初步训练活动建议（未配置 Key 或失败时兜底） */
const FALLBACK_SURVEY = {
  analysis: '根据家长填写的问卷内容，孩子当前整体状态平稳，日常生活与游戏参与情况良好；个别环节的反应与坚持性仍需家园共同持续观察与引导。',
  suggestions: FALLBACK_ADVICE.slice()
};

async function generateSurveyAnalysis(survey, answers) {
  if (!DEEPSEEK_API_KEY) return { analysis: FALLBACK_SURVEY.analysis, suggestions: FALLBACK_SURVEY.suggestions.slice() };
  const qLines = survey.questions.map((q, i) => {
    const lines = answers
      .map((a) => {
        const item = (a.items || []).find((it) => it.qid === q.id);
        let v = item ? item.value : '';
        if (Array.isArray(v)) v = v.join('、');
        return v ? `  - 家长（${a.parentName || '匿名'}）：${v}` : '';
      })
      .filter(Boolean);
    return [`${i + 1}. ${q.stem}${q.type === 'text' ? '（简答）' : ''}`, ...lines].join('\n');
  }).join('\n');
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    const res = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        temperature: 0.7,
        messages: [
          {
            role: 'system',
            content: '你是资深幼儿感统教育专家。请根据问卷标题、题目与家长作答，先给出孩子目前情况的分析（100-200 字），再给出具体、可操作的初步训练活动建议，条数由你根据作答情况自行决定（至少 1 条，最多 6 条，每条 25-60 字，不必凑满 6 条）。只输出一个 JSON 对象 {"analysis":"…","suggestions":["…"]}，不要任何解释文字或代码块标记。'
          },
          { role: 'user', content: `问卷标题：${survey.title}\n针对孩子：${survey.child}\n\n题目与作答：\n${qLines}\n\n老师对 AI 的附加要求（请遵循）：${survey.aiNote || '无'}` }
        ]
      }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    const data = await res.json();
    if (!res.ok) throw new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);
    const text = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    const cleaned = text.replace(/```json|```/g, '').trim();
    const jsonText = /\{[\s\S]*\}/.test(cleaned) ? cleaned.match(/\{[\s\S]*\}/)[0] : cleaned;
    const obj = JSON.parse(jsonText);
    const analysis = String(obj.analysis || '').trim();
    const suggestions = (Array.isArray(obj.suggestions) ? obj.suggestions : [])
      .map((s) => String(s).trim()).filter(Boolean).slice(0, 6);
    if (!analysis || suggestions.length < 1) throw new Error('AI 返回内容不完整');
    return { analysis, suggestions };
  } catch (err) {
    console.warn('[DeepSeek] 问卷分析失败，已使用默认内容：', err.message);
    return { analysis: FALLBACK_SURVEY.analysis, suggestions: FALLBACK_SURVEY.suggestions.slice() };
  }
}

/** 问卷列表：教师全员互通（所有教师可见全部问卷，含作答）；家长看绑定孩子的（含自己的作答状态） */
app.get('/api/surveys', auth, (req, res) => {
  if (req.user.role === 'teacher') {
    const surveys = db.prepare('SELECT * FROM surveys ORDER BY id DESC').all()
      .map((s) => {
        const answers = db.prepare('SELECT id, parent_name, items, submitted_at FROM survey_answers WHERE survey_id = ? ORDER BY id').all(s.id)
          .map((a) => ({ id: a.id, parentName: a.parent_name, items: safeParse(a.items, []), submittedAt: a.submitted_at }));
        return shapeSurvey(s, { answers });
      });
    return ok(res, { surveys });
  }
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const kids = me ? parseChildren(me) : [];
  const surveys = db.prepare('SELECT * FROM surveys ORDER BY id DESC').all()
    .filter((s) => kids.includes(s.child))
    .map((s) => {
      const mine = db.prepare('SELECT id, items, submitted_at FROM survey_answers WHERE survey_id = ? AND parent_id = ?').get(s.id, req.user.id);
      // 复核通过前（待复核及更早状态），家长端不可见 AI 分析与建议
      const aiVisible = s.status === 'reviewed' || s.status === 'finalized';
      return shapeSurvey(s, {
        answered: !!mine,
        myItems: mine ? safeParse(mine.items, []) : null,
        submittedAt: mine ? mine.submitted_at : null,
        aiResult: aiVisible && s.ai_result ? safeParse(s.ai_result, null) : null
      });
    });
  ok(res, { surveys });
});

/** 新建问卷：{ title, questions:[{stem,type,options?}], aiNote? }（仅教师；不选孩子，保存为草稿，发布时再选） */
app.post('/api/surveys', auth, needRole('teacher'), (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim();
  if (!title || title.length > 50) return fail(res, 400, '请输入问卷标题（50 字以内）');
  const questions = normSurveyQuestions(body.questions);
  if (!questions) return fail(res, 400, '问卷题目不完整：每题需题干，选择题需 2-8 个选项');
  const aiNote = String(body.aiNote || '').trim().slice(0, 500);
  // child 用空串占位（列 NOT NULL）：草稿不针对任何孩子，家长端按孩子名过滤天然不可见
  const info = db.prepare("INSERT INTO surveys (teacher_id, teacher_name, title, child, questions, ai_note, status) VALUES (?,?,?,'',?,?,'draft')")
    .run(req.user.id, req.user.username, title, JSON.stringify(questions), aiNote);
  ok(res, { survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(info.lastInsertRowid)) });
});

/** 编辑问卷：{ title?, questions?, aiNote? }（仅教师，全员互通；草稿或收集中可编辑，孩子名单在发布时确定，此处不变更） */
app.put('/api/surveys/:id', auth, needRole('teacher'), (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  if (s.status !== 'draft' && s.status !== 'collecting') return fail(res, 403, '问卷已开始收集或进入后续流程，不能编辑');
  const body = req.body || {};
  const title = body.title !== undefined ? String(body.title || '').trim() : s.title;
  if (!title || title.length > 50) return fail(res, 400, '请输入问卷标题（50 字以内）');
  const questions = body.questions !== undefined ? normSurveyQuestions(body.questions) : parseQuestions(s.questions);
  if (!questions) return fail(res, 400, '问卷题目不完整：每题需题干，选择题需 2-8 个选项');
  const aiNote = body.aiNote !== undefined ? String(body.aiNote || '').trim().slice(0, 500) : s.ai_note;
  db.prepare("UPDATE surveys SET title = ?, questions = ?, ai_note = ?, updated_at = datetime('now','localtime') WHERE id = ?")
    .run(title, JSON.stringify(questions), aiNote, s.id);
  ok(res, { survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(s.id)) });
});

/** 发布问卷：{ children:[名字...] }（仅教师，全员互通；草稿转正式，已发布问卷可重复发布——每位选中孩子各建一份新问卷） */
app.post('/api/surveys/:id/publish', auth, needRole('teacher'), (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  const children = [...new Set((Array.isArray(req.body && req.body.children) ? req.body.children : [])
    .map((n) => String(n || '').trim()).filter(Boolean))];
  if (!children.length) return fail(res, 400, '请至少选择一个孩子');
  const rosterMap = roster();
  if (!children.every((n) => rosterMap.has(n))) return fail(res, 403, '请选择花名册中的孩子');
  const ins = db.prepare("INSERT INTO surveys (teacher_id, teacher_name, title, child, questions, ai_note, status) VALUES (?,?,?,?,?,?,'collecting')");
  if (s.status === 'draft') {
    // 草稿：转为第一位孩子的收集中问卷，其余孩子各建一份
    db.prepare("UPDATE surveys SET child = ?, status = 'collecting', updated_at = datetime('now','localtime') WHERE id = ?")
      .run(children[0], s.id);
    for (const child of children.slice(1)) ins.run(s.teacher_id, s.teacher_name, s.title, child, s.questions, s.ai_note);
  } else {
    // 重复发布：原问卷不动，每位选中孩子各生成一份新问卷（同一孩子可再次发布形成新一轮调查）
    for (const child of children) ins.run(s.teacher_id, s.teacher_name, s.title, child, s.questions, s.ai_note);
  }
  ok(res, { created: children.length, survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(s.id)) });
});

/** 删除问卷：连同全部作答一起删除（仅教师，全员互通，任意状态） */
app.delete('/api/surveys/:id', auth, needRole('teacher'), (req, res) => {
  const s = db.prepare('SELECT id FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  db.prepare('DELETE FROM survey_answers WHERE survey_id = ?').run(s.id);
  db.prepare('DELETE FROM surveys WHERE id = ?').run(s.id);
  ok(res, {});
});

/** 校验家长作答：items 必须覆盖全部题目且取值合法 */
function validateSurveyItems(survey, items) {
  const qs = parseQuestions(survey.questions);
  if (!Array.isArray(items) || items.length !== qs.length) return null;
  const byId = new Map(items.map((it) => [Number(it && it.qid), it]));
  const norm = [];
  for (const q of qs) {
    const it = byId.get(q.id);
    if (!it) return null;
    if (q.type === 'text') {
      const v = String(it.value || '').trim();
      if (!v || v.length > 1000) return null;
      norm.push({ qid: q.id, value: v });
    } else if (q.type === 'single' || q.type === 'boolean') {
      const v = String(it.value || '');
      if (!q.options.includes(v)) return null;
      norm.push({ qid: q.id, value: v });
    } else {
      const v = Array.isArray(it.value) ? it.value.map(String) : [];
      if (!v.length || v.some((x) => !q.options.includes(x)) || new Set(v).size !== v.length) return null;
      norm.push({ qid: q.id, value: v });
    }
  }
  return norm;
}

/** 家长提交作答：{ items:[{qid,value}] } */
app.post('/api/surveys/:id/submit', auth, needRole('parent'), (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  if (s.status !== 'collecting' && s.status !== 'submitted') return fail(res, 403, '该问卷已停止收集作答');
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!me || !parseChildren(me).includes(s.child)) return fail(res, 403, '该问卷不属于您绑定的孩子');
  if (db.prepare('SELECT id FROM survey_answers WHERE survey_id = ? AND parent_id = ?').get(s.id, req.user.id)) {
    return fail(res, 409, '您已提交过该问卷');
  }
  const items = validateSurveyItems(s, (req.body || {}).items);
  if (!items) return fail(res, 400, '请完整填写全部题目后提交');
  db.prepare('INSERT INTO survey_answers (survey_id, parent_id, parent_name, items) VALUES (?,?,?,?)')
    .run(s.id, req.user.id, req.user.username, JSON.stringify(items));
  db.prepare("UPDATE surveys SET status = 'submitted', updated_at = datetime('now','localtime') WHERE id = ?").run(s.id);
  ok(res, {});
});

/** 教师确认：生成 AI 情况分析与初步训练活动建议 → 待复核（全员互通） */
app.post('/api/surveys/:id/confirm', auth, needRole('teacher'), async (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  if (s.status !== 'submitted') return fail(res, 403, '问卷尚未收到作答，无法确认');
  const answers = db.prepare('SELECT parent_name, items FROM survey_answers WHERE survey_id = ? ORDER BY id').all(s.id)
    .map((a) => ({ parentName: a.parent_name, items: safeParse(a.items, []) }));
  const aiResult = await generateSurveyAnalysis({ title: s.title, child: s.child, questions: parseQuestions(s.questions), aiNote: s.ai_note }, answers);
  db.prepare("UPDATE surveys SET status = 'reviewing', ai_result = ?, updated_at = datetime('now','localtime') WHERE id = ?")
    .run(JSON.stringify(aiResult), s.id);
  ok(res, { survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(s.id)) });
});

/** 复核通过：待复核 → 已复核（全员互通） */
app.post('/api/surveys/:id/review', auth, needRole('teacher'), (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  if (s.status !== 'reviewing') return fail(res, 403, '当前状态不可复核');
  db.prepare("UPDATE surveys SET status = 'reviewed', updated_at = datetime('now','localtime') WHERE id = ?").run(s.id);
  ok(res, { survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(s.id)) });
});

/** 定稿：已复核 → 已定稿（家长端可见 AI 分析与建议；全员互通） */
app.post('/api/surveys/:id/finalize', auth, needRole('teacher'), (req, res) => {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ?').get(Number(req.params.id));
  if (!s) return fail(res, 404, '问卷不存在');
  if (s.status !== 'reviewed') return fail(res, 403, '请先复核通过再定稿');
  db.prepare("UPDATE surveys SET status = 'finalized', updated_at = datetime('now','localtime') WHERE id = ?").run(s.id);
  ok(res, { survey: shapeSurvey(db.prepare('SELECT * FROM surveys WHERE id = ?').get(s.id)) });
});

/* ========== 6.10 儿童档案（问卷/测评/训练/打卡/沟通记录统一汇总） ========== */
/** 档案列表：教师看花名册全部孩子；家长只看自己绑定的孩子 */
app.get('/api/profiles', auth, (req, res) => {
  if (req.user.role === 'teacher') {
    const children = db.prepare(
      'SELECT s.id, s.name, c.name AS className FROM students s JOIN classes c ON c.id = s.class_id ORDER BY c.id, s.id'
    ).all();
    return ok(res, { children });
  }
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const kids = me ? parseChildren(me) : [];
  const children = kids.map((n) => {
    const st = db.prepare(
      'SELECT s.id, s.name, c.name AS className FROM students s JOIN classes c ON c.id = s.class_id WHERE s.name = ? ORDER BY s.id LIMIT 1'
    ).get(n);
    return st || { id: null, name: n, className: null };
  });
  ok(res, { children });
});

/** 档案详情：某孩子的问卷、观察记录（训练建议）、沟通记录、测评/打卡占位 */
app.get('/api/profiles/:name', auth, (req, res) => {
  const child = String(req.params.name || '').trim();
  if (!child) return fail(res, 400, '请指定孩子');
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (req.user.role === 'teacher') {
    if (!roster().has(child)) return fail(res, 404, '孩子不存在');
  } else if (!me || !parseChildren(me).includes(child)) {
    return fail(res, 403, '只能查看自己孩子的档案');
  }

  const student = db.prepare(
    'SELECT s.id, s.name, c.name AS className FROM students s JOIN classes c ON c.id = s.class_id WHERE s.name = ? ORDER BY s.id LIMIT 1'
  ).get(child);
  const parentRows = db.prepare("SELECT id, username, children FROM users WHERE role = 'parent'").all()
    .filter((u) => parseChildren(u).includes(child));
  const parents = parentRows.map((u) => u.username);

  // 问卷：教师全员互通（该孩子名下的全部问卷，含作答）；家长看该孩子的（复核前不见 AI 结果）
  let surveys;
  if (req.user.role === 'teacher') {
    surveys = db.prepare('SELECT * FROM surveys WHERE child = ? ORDER BY id DESC').all(child)
      .map((s) => shapeSurvey(s, {
        answers: db.prepare('SELECT id, parent_name, items, submitted_at FROM survey_answers WHERE survey_id = ? ORDER BY id').all(s.id)
          .map((a) => ({ id: a.id, parentName: a.parent_name, items: safeParse(a.items, []), submittedAt: a.submitted_at }))
      }));
  } else {
    surveys = db.prepare('SELECT * FROM surveys WHERE child = ? ORDER BY id DESC').all(child).map((s) => {
      const mine = db.prepare('SELECT id, items, submitted_at FROM survey_answers WHERE survey_id = ? AND parent_id = ?').get(s.id, req.user.id);
      const aiVisible = s.status === 'reviewed' || s.status === 'finalized';
      return shapeSurvey(s, {
        answered: !!mine,
        myItems: mine ? safeParse(mine.items, []) : null,
        submittedAt: mine ? mine.submitted_at : null,
        aiResult: aiVisible && s.ai_result ? safeParse(s.ai_result, null) : null
      });
    });
  }

  // 训练：观察记录与 AI 教育建议（教师全员互通，与记录页口径一致）
  let records = db.prepare('SELECT * FROM records ORDER BY id DESC').all().map(shapeRecord)
    .filter((r) => r.children.includes(child));

  ok(res, { profile: {
    child,
    className: student ? student.className : null,
    parents,
    surveys,
    records
  } });
});

/** 顶栏提醒：邮件未读 / 问卷待处理 */
app.get('/api/badges', auth, (req, res) => {
  // 邮件：存在本人尚未点「收到」标记已读的邮件视为未读（全部已读后提醒熄灭）
  const hasUnread = !!db.prepare(
    'SELECT 1 FROM mails WHERE receiver_id = ? AND read_at IS NULL LIMIT 1'
  ).get(req.user.id);

  // 问卷：教师有待确认（submitted）的问卷（全员互通口径）；家长有绑定孩子名下未填写的收集中的问卷
  let surveys = false;
  if (req.user.role === 'teacher') {
    surveys = !!db.prepare("SELECT 1 FROM surveys WHERE status = 'submitted' LIMIT 1").get();
  } else {
    const me = db.prepare('SELECT children FROM users WHERE id = ?').get(req.user.id);
    const kids = me ? parseChildren(me) : [];
    if (kids.length) {
      const open = db.prepare(
        `SELECT id FROM surveys WHERE status = 'collecting' AND child IN (${kids.map(() => '?').join(',')})`
      ).all(...kids);
      const answered = new Set(db.prepare('SELECT survey_id FROM survey_answers WHERE parent_id = ?').all(req.user.id).map((r) => r.survey_id));
      surveys = open.some((r) => !answered.has(r.id));
    }
  }
  ok(res, { mails: hasUnread, surveys });
});

/* ========== 7. 观察记录接口 ========== */

/** 教师提交观察记录：{ children:[], activity, content } → 自动生成 3 条 AI 建议入库 */
app.post('/api/records', auth, needRole('teacher'), async (req, res) => {
  const { children, activity, content } = req.body || {};
  const kids = (Array.isArray(children) ? children : []).map((s) => String(s).trim()).filter(Boolean);
  const act = String(activity || '').trim();
  const text = String(content || '').trim();

  if (!kids.length) return fail(res, 400, '请至少选择一个孩子');
  if (!act) return fail(res, 400, '请选择活动类型');
  if (text.length < 5) return fail(res, 400, '观察记录至少写 5 个字');

  // 花名册校验：只能评价班级管理中已添加的学生，名单外的姓名一律拒绝
  const listed = roster();
  const unknown = kids.find((k) => !listed.has(k));
  if (unknown) return fail(res, 403, `学生「${unknown}」不在花名册中，请先在班级管理里添加`);

  const advice = await generateAdvice(act, text, kids);
  const info = db
    .prepare('INSERT INTO records (teacher_id, teacher_name, children, activity, content, advice) VALUES (?,?,?,?,?,?)')
    .run(req.user.id, req.user.username, JSON.stringify(kids), act, text, JSON.stringify(advice));
  const row = db.prepare('SELECT * FROM records WHERE id = ?').get(info.lastInsertRowid);
  ok(res, { record: shapeRecord(row) });
});

/** 删除观察记录（含其 AI 教育建议）：教师可删除任意记录 */
app.delete('/api/records/:id', auth, needRole('teacher'), (req, res) => {
  const rec = db.prepare('SELECT id FROM records WHERE id = ?').get(Number(req.params.id));
  if (!rec) return fail(res, 404, '记录不存在');
  db.prepare('DELETE FROM records WHERE id = ?').run(rec.id);
  ok(res, {});
});

/** 记录列表：教师全员互通（所有教师可见全部记录）；家长看自己孩子的（只读） */
app.get('/api/records', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM records ORDER BY id DESC').all();
  let records = rows.map(shapeRecord);
  if (req.user.role !== 'teacher') {
    // 家长：命中任一绑定的孩子即可见（以数据库为准，避免旧 token 缺字段）
    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const kids = me ? parseChildren(me) : (req.user.children || []);
    records = records.filter((r) => r.children.some((n) => kids.includes(n)));
  }
  ok(res, { records });
});

/* ========== 6.11 开发者名片（公开读；凭固定密码 Developer 修改，署名不在库中、前端固定展示） ========== */
app.get('/api/dev-card', (req, res) => {
  const row = db.prepare('SELECT intro, info, site FROM dev_card WHERE id = 1').get();
  ok(res, row || { intro: '', info: '', site: '' });
});

app.put('/api/dev-card', (req, res) => {
  const body = req.body || {};
  if (String(body.password || '') !== 'Developer') return fail(res, 403, '密码错误');
  const intro = String(body.intro || '').trim().slice(0, 500);
  const info = String(body.info || '').trim().slice(0, 100);
  const site = String(body.site || '').trim().slice(0, 200);
  db.prepare('UPDATE dev_card SET intro = ?, info = ?, site = ? WHERE id = 1').run(intro, info, site);
  ok(res, { intro, info, site });
});

/* ========== 8. 启动 ========== */
app.listen(PORT, () => {
  console.log(`幼儿园 AI 观察记录系统已启动：http://localhost:${PORT}`);
  console.log(`DeepSeek 模型：${DEEPSEEK_MODEL} | API Key：${DEEPSEEK_API_KEY ? '已配置' : '未配置（使用默认建议）'}`);
});
