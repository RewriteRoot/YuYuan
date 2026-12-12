# 芋圆 · 幼儿园 AI 观察记录系统

教师与家长分角色登录的全栈小系统：教师提交幼儿在园观察记录，系统自动调用 DeepSeek（OpenAI 兼容接口）生成 3 条教育建议；家长查看自己孩子的记录与建议。

**示例网站**：[yj.izet.top](https://yj.izet.top)

## 为什么叫「芋圆」

「芋圆」谐音「**育园**」——本项目由更早的「育园」项目代码演化而来，故取其谐音作为新名字。「育」即家园共育，「园」即幼儿园，一块甜甜的芋圆，寓意让每个孩子的成长都被温柔看见。

## 界面预览

| 登录 | 注册 |
| --- | --- |
| ![登录页](screenshots/1.PNG) | ![注册页](screenshots/2.PNG) |

教师端：观察记录与 AI 教育建议

![教师端](screenshots/3.PNG)

## 技术栈

- 后端：Node.js（>= 22.5，内置 `node:sqlite`）+ Express + JWT（jsonwebtoken）+ bcrypt（bcryptjs 实现）
- 前端：纯 HTML / CSS / JS，无框架，三个页面（登录页 / 教师端 / 家长端）
- AI：DeepSeek `/chat/completions`（`https://api.deepseek.com`），OpenAI 兼容接口——换用其他兼容服务（如智谱 GLM）只需修改 `.env` 中的 `DEEPSEEK_BASE_URL` 与 `DEEPSEEK_MODEL`，模型与 Key 均通过 `.env` 配置
- 数据库：SQLite（`data/data.db`，首次运行自动建表，无需手动执行 SQL）

## 项目结构

```
幼儿园AI观察记录系统-网站/
├── server.js           # 服务端：建表、账号、记录、AI 建议接口
├── package.json        # 依赖与启动脚本
├── .env.example        # 环境变量模板（复制为 .env）
├── Dockerfile          # Docker 镜像（1Panel 部署用）
├── docker-compose.yml  # Docker 编排（1Panel 部署用）
└── public/             # 前端静态资源
    ├── app.css         # 共享样式（蓝色主题组件库样式）
    ├── app.js          # 共享脚本（登录态、请求、下拉、提示、渲染）
    ├── login.html      # 登录 / 注册
    ├── teacher.html    # 教师端：提交记录 + 查看记录与 AI 建议
    └── parent.html     # 家长端：查看孩子成长档案（只读）
```

## 数据库表（自动创建）

| 表 | 字段 | 说明 |
| --- | --- | --- |
| users | id, username(唯一), password(bcrypt 哈希), role(teacher/parent), child_name, created_at | 家长账号绑定一个孩子姓名 |
| records | id, teacher_id, teacher_name, children(JSON 数组), activity, content, advice(JSON 数组 3 条), created_at | 观察记录与 AI 建议一起入库 |

## 接口一览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | /api/register | 公开 | 注册：`{ username, password, role, childName? }`（家长必须填 childName） |
| POST | /api/login | 公开 | 登录，返回 `{ token, user }` |
| GET | /api/me | 登录 | 当前用户信息 |
| GET | /api/children | 教师 | 可选孩子列表（多选标签） |
| POST | /api/records | 教师 | 提交记录 `{ children:[], activity, content }`，自动生成 3 条 AI 建议入库 |
| GET | /api/records | 登录 | 教师：自己提交的记录；家长：自己孩子的记录（只读） |

## 一、本地启动步骤

1. 安装 Node.js **22.5 或更高**（`node:sqlite` 是内置模块，无需安装 sqlite3）
2. 进入项目目录并安装依赖：

   ```bash
   cd 幼儿园AI观察记录系统-网站
   npm install
   ```

3. 复制环境变量模板并填写 DeepSeek API Key：

   ```bash
   copy .env.example .env     # Windows；Linux/Mac 用 cp .env.example .env
   ```

   `.env` 关键项：

   ```env
   PORT=3000
   JWT_SECRET=改成一段随机长字符串
   DEEPSEEK_API_KEY=xxxx       # DeepSeek 开放平台 Key（platform.deepseek.com），不填也能跑，AI 建议降级为内置默认建议
   DEEPSEEK_BASE_URL=https://api.deepseek.com
   DEEPSEEK_MODEL=deepseek-flash
   TEACHER_REGISTER_CODE=默认                 # 教师注册口令：教师注册时必填（部署时改成你自己的口令）
   PARENT_REGISTER_CODE=默认                 # 家长注册口令：家长注册时必填（部署时改成你自己的口令）
   ```

4. 启动：

   ```bash
   npm start
   ```

5. 浏览器打开 `http://localhost:3000`，自动进入登录页。

**演示流程建议**：先注册 1 个教师账号 → 注册 1 个家长账号（孩子姓名填"小雨"）→ 用教师账号提交观察记录（孩子选"小雨"）→ 退出登录，用家长账号查看"小雨"的成长档案与 AI 建议。

## 二、使用 1Panel 部署

前提：一台有公网 IP 的服务器（阿里云 / 腾讯云等），已安装 1Panel（官方一键脚本装好后记住面板地址与账号）。以下两种方式任选其一，**推荐方式 A**。

### 方式 A：Docker 编排部署（推荐，最简单、最干净）

1. **上传项目**：1Panel 左侧「文件」→ 进入 `/opt`（或任意目录）→ 新建文件夹 `yuyuan` → 上传项目全部文件（或用「终端」`git clone`）。
2. **配置环境变量**：在该文件夹里把 `.env.example` 复制为 `.env`（可通过 1Panel 文件管理器在线编辑），填入 `DEEPSEEK_API_KEY`、`JWT_SECRET`。
3. **创建编排**：1Panel 左侧「容器」→「编排」→「创建编排」，名称填 `yuyuan`，把项目里的 `docker-compose.yml` 内容粘贴进去（compose 已把 `./data` 目录挂载为数据库持久化卷）；或在「终端」进入项目目录执行 `docker compose up -d`。
4. **验证运行**：「容器」→「容器」里能看到 `yuyuan` 且状态为运行中；服务器放行 3000 端口后，浏览器访问 `http://服务器IP:3000` 能打开登录页即成功。
5. **绑定域名 + HTTPS（推荐）**：
   - 域名解析 A 记录指向服务器 IP（如 `kai.example.com`）。
   - 1Panel 左侧「网站」→「创建网站」→ 类型选「反向代理」，域名填 `kai.example.com`，代理地址填 `http://127.0.0.1:3000`。
   - 网站列表 → 该网站「HTTPS」→ 申请 Let's Encrypt 证书并开启强制 HTTPS。
6. **放行端口**：1Panel「防火墙」放行 80 / 443（用 IP 直连测试时临时放行 3000）；云服务商安全组同步放行。
7. **备份**：数据库在项目下 `data/data.db`，在「文件」里下载备份或用「计划任务」定期打包备份。

### 方式 B：Node 运行环境部署（不用 Docker）

1. 「文件」上传项目到 `/opt/yuyuan`，配置好 `.env`。
2. 「网站」→「运行环境」→ 创建 Node 项目：目录选 `yuyuan`，启动命令 `node server.js`，端口 `3000`，Node 版本选 **22 或更高**，开机自启打开。
3. 先在「终端」执行一次 `npm install --omit=dev` 安装依赖。
4. 之后同方式 A 第 5-7 步：创建反向代理网站 + HTTPS + 放行端口。

### 更新发版

- 改完代码重新上传覆盖 → 方式 A 在「编排」里点「更新/重建」；方式 B 在「运行环境」里重启该项目。
- 只改 `.env` 后重启即可生效（注意 `.env` 含密钥，不要提交到公开仓库）。

### 常见问题

| 问题 | 处理 |
| --- | --- |
| `node:sqlite` 报错找不到模块 | Node 版本低于 22.5，升级 Node 或使用 `node:22-alpine` 镜像 |
| 打不开页面 | 检查容器/进程是否运行、3000 端口是否放行、反向代理地址是否为 `127.0.0.1:3000` |
| AI 建议都是默认文案 | `.env` 未配置 `DEEPSEEK_API_KEY`，或 Key/网络异常（服务端日志会打印降级原因） |
| 容器重启后数据丢失 | 确认 `docker-compose.yml` 中 `./data:/app/data` 卷已生效，不要删除宿主机 `data` 目录 |
| 注册家长账号报"需填写孩子姓名" | 家长账号必须绑定一个孩子姓名，用于过滤只属于自己孩子的记录 |

## 数据与隐私声明

本系统面向幼儿园场景，会存储幼儿姓名、观察记录等涉及未成年人的个人信息。本仓库仅包含源代码，**不包含任何真实幼儿数据**（`data/`、`*.db`、`.env` 均已在 `.gitignore` 中排除）。任何部署者需自行遵守所在地区关于未成年人个人信息保护的法律法规（如中国《个人信息保护法》），妥善保护所收集的数据。

## 开源协议

本项目基于 [GPL-3.0](LICENSE) 协议开源。任何人可以自由使用、修改和分发本项目；基于本项目的衍生作品须以相同协议（GPL-3.0）开源并保留版权声明。
