# 1Panel + Docker 部署全流程（幼儿园 AI 观察记录系统）

从一台全新的云服务器开始，到网站可用、HTTPS 配好、数据可备份的完整步骤。
全程只需要 3 个东西：一台服务器、一个域名（可选）、本项目的代码包。

> 重要说明：1Panel「编排」运行 `docker compose` 的工作目录是它自己的目录
> （`/opt/1panel/docker/compose/项目名/`），不在你的项目目录里。
> 因此 **docker-compose.yml 里不要用 `env_file: .env` 或 `build: .` 等相对路径**，
> 本项目的编排文件已改为：直接 `image: node:22-alpine` + 挂载代码绝对路径 +
> 配置写在 `environment` 里，粘贴即用，不会出现 `.env not found` 报错。

---

## 阶段 0：准备工作

| 项目 | 说明 |
| --- | --- |
| 云服务器 | 阿里云 / 腾讯云 / 华为云等，建议 2 核 2G 起，系统选 Ubuntu 22.04 / Debian 12 / CentOS 7+ |
| SSH 工具 | Windows 可用 PowerShell 自带 ssh，或 XShell / FinalShell |
| 域名 | 可选。没有域名可用 `http://服务器IP:3000` 直接访问；要 HTTPS 则需一个域名并解析到服务器 |
| 项目代码 | 即 `yuyuan` 目录（含 docker-compose.yml） |

---

## 阶段 1：安装 1Panel

1. 用 SSH 登录服务器：

   ```bash
   ssh root@你的服务器IP
   ```

2. 执行 1Panel 官方一键安装脚本（以官网 [1panel.cn](https://1panel.cn) 当前脚本为准）：

   ```bash
   curl -sSL https://resource.fit2cloud.com/1panel/package/quick_start.sh -o quick_start.sh && sh quick_start.sh
   ```

3. 安装完成后终端会打印 **面板地址、用户名、密码**，请立即保存：
   `http://服务器IP:安全端口/安全入口`
4. 浏览器打开面板地址登录。建议顺手在「面板设置」里：
   - 修改默认端口与安全入口（防扫描）
   - 绑定 1Panel 账号（便于找回密码）
   - 「面板设置 → 快照」定期备份面板自身配置

---

## 阶段 2：上传项目代码

1. 1Panel 左侧「文件」→ 进入 `/opt` → 「新建目录」→ `yuyuan`。
2. 把本项目全部文件上传进去（拖拽上传即可），最终结构应为：

   ```
   /opt/yuyuan/
   ├── server.js
   ├── package.json
   ├── docker-compose.yml
   └── public/
       ├── app.css
       ├── app.js
       ├── login.html
       ├── teacher.html
       └── parent.html
   ```

   > 不需要创建 `.env` 文件。所有配置（密钥、AI Key）都写在 docker-compose.yml 的
   > `environment` 里，在 1Panel 编排编辑器中直接改，改完重启即生效。

---

## 阶段 3：用 Docker 跑起来

1. 确认容器环境：1Panel 左侧「容器」→ 页面顶部显示 Docker 已运行即可（1Panel 安装时自带；若未装会提示一键安装）。
2. 创建编排：
   - 左侧「容器」→「编排」→「创建编排」；
   - 名称填 `yuyuan`；
   - 编辑内容粘贴下面的 `docker-compose.yml`（与项目里现在的版本一致）：

   ```yaml
   services:
     web:
       image: node:22-alpine
       container_name: yuyuan
       restart: unless-stopped
       working_dir: /app
       command: sh -c "npm install --omit=dev && node server.js"
       ports:
         - "3000:3000"
       environment:
         PORT: "3000"
         JWT_SECRET: "please-change-me-run-openssl-rand-hex-32"
         DEEPSEEK_API_KEY: ""
         DEEPSEEK_BASE_URL: "https://api.deepseek.com"
         DEEPSEEK_MODEL: "deepseek-flash"
         TEACHER_REGISTER_CODE: "默认"              # 注册口令：注册时必填（部署时改成你自己的口令）
         PARENT_REGISTER_CODE: "默认"              # 注册口令：注册时必填（部署时改成你自己的口令）
       volumes:
         - /opt/yuyuan:/app
         - kindergarten-node-modules:/app/node_modules
   volumes:
     kindergarten-node-modules:
   ```

3. **改配置再启动**：
   - `JWT_SECRET` 改成随机字符串（1Panel「终端」执行 `openssl rand -hex 32`，把输出粘贴进去）；
   - `DEEPSEEK_API_KEY` 填你的 DeepSeek 开放平台 API Key（https://platform.deepseek.com 申请；留空也能跑，AI 建议用内置默认文案）。
   - `TEACHER_REGISTER_CODE` / `PARENT_REGISTER_CODE` 是注册口令，注册页面必填，可自行改成别的字符串。
4. 点「确认 / 启动」，1Panel 会自动执行 `docker compose up -d`。
   首次启动要拉取 `node:22-alpine` 镜像并安装依赖，约 1-3 分钟。
   - 如果拉取镜像卡住/失败（国内网络常见），在 1Panel「容器」→「配置」里添加镜像加速器（如 `https://docker.m.daocloud.io`），保存后重启 Docker 再启动编排。
5. 验证：
   - 「容器」→「容器」：`yuyuan` 状态为 **运行中**；
   - 点「日志」，先看到 npm 安装输出，最后出现：`幼儿园 AI 观察记录系统已启动：http://localhost:3000`；
   - 本地浏览器访问 `http://服务器IP:3000`，能看到登录页即成功（打不开就先到「防火墙」放行 3000 端口，云服务商安全组也要放行）。

> 终端命令等价做法（可选）：
> `cd /opt/yuyuan && docker compose up -d`

---

## 阶段 4：绑定域名 + HTTPS（推荐）

1. **域名解析**：到域名服务商后台添加 A 记录，如 `kai.你的域名.com → 服务器IP`。
2. **创建网站**：1Panel 左侧「网站」→「创建网站」→ 类型选 **反向代理**：
   - 域名：`kai.你的域名.com`
   - 代理地址：`http://127.0.0.1:3000`
   - 端口：80（先 HTTP 验证通）
3. 浏览器访问 `http://kai.你的域名.com`，能打开登录页说明反代成功。
4. **申请证书**：网站列表 → 该网站「HTTPS」→「申请证书」（Let's Encrypt 免费证书，勾选自动续签）→ 开启 **强制 HTTPS**。
5. 以后统一用 `https://kai.你的域名.com` 访问。
6. **放行端口**：
   - 1Panel「防火墙」：放行 80、443（配好反代后建议关闭 3000 对外，只留内网）；
   - 云服务商「安全组」：同步放行 80、443。

---

## 阶段 4.5：禁止直接用 IP 访问（可选但推荐）

绑好域名后，如果不希望别人绕过域名、直接用 `http://服务器IP` 打开网站，做两层防护：

### 第一层（根本）：关掉 3000 端口对外

反代配好后，`http://IP:3000` 就不该再对外了：

1. 1Panel「防火墙」：**删除/关闭 3000 端口**的放行规则（只留 80、443）；
2. 云服务商「安全组」：同步**删除 3000 端口**规则（只留 80、443）。

> 这样 `http://IP:3000` 直连后端会被防火墙挡掉，只剩域名（走 80/443）能进来。
> 应用本身仍监听 3000，反代通过 `127.0.0.1:3000` 内网转发，不受影响。

### 第二层：让 `http://IP` 直接返回空白（默认站点）

即使只开 80/443，直接访问 `http://服务器IP` 仍会命中 1Panel 的某个站点。用一个「默认站点」兜底，让所有不带域名的请求被 nginx 直接断开（返回 444）：

1. 1Panel「网站」→「创建网站」→ 类型选 **反向代理**（或静态站点都行）：
   - 域名：随便填一个占位域名，如 `default.你的域名.com`（不影响，只是为了建站）；
   - 代理地址随便填 `http://127.0.0.1:3000`；
   - 端口：80。
2. 在网站列表里，点这个网站右侧的 **「设为默认站点」**（默认站点负责处理所有没匹配到域名的请求）。
3. 点该网站「**配置文件**」，把里面的内容整体替换成下面这段（保存后 1Panel 会自动 reload nginx）：

   ```nginx
   server {
       listen 80 default_server;
       listen [::]:80 default_server;
       server_name _;
       return 444;
   }
   ```

   > `444` 是 nginx 的特殊返回码：直接断开 TCP 连接、不返回任何内容，
   > 浏览器访问 `http://服务器IP` 就是「无法访问/连接被重置」。

4. 如果你已经给正式域名开了 HTTPS（443），再在同一份配置里**追加**一个 443 的兜底块，
   否则 `https://服务器IP` 仍可能被响应（可加可不加，建议加）：

   ```nginx
   server {
       listen 443 ssl default_server;
       listen [::]:443 ssl default_server;
       server_name _;
       ssl_certificate     /opt/1panel/apps/openresty/openresty/conf/default/cert/default.pem;   # 按实际证书路径
       ssl_certificate_key /opt/1panel/apps/openresty/openresty/conf/default/cert/default.key;   # 按实际证书路径
       return 444;
   }
   ```

   > 443 的 `default_server` 需要一张证书才能握手，可用 1Panel 为「默认站点」申请一张
   > Let's Encrypt 证书后，把它的证书路径填到上面两行；若暂时不想配证书，可只做上面的 80 兜底。

### 验证

- 浏览器访问 `http://服务器IP` → 打不开（连接被重置）；
- 浏览器访问 `https://服务器IP` → 打不开（若已加 443 兜底块）；
- 浏览器访问 `https://kai.你的域名.com` → 正常打开登录页。

> 提示：正式域名网站本身要**保持非默认站点**（默认站点是那个 444 兜底站），
> 这样带域名的请求按 `server_name` 正常匹配到你的网站，不带域名的 IP 访问落到 444。

---

## 阶段 5：注册账号验收

1. 打开网站 → 注册 1 个**教师**账号（如 `t_wang`）；
2. 注册 1 个**家长**账号（如 `p_li`，孩子姓名填 `小雨`）；
3. 用教师账号登录 → 左侧选孩子 `小雨` → 选活动类型 → 写观察记录 → 提交；
4. 右侧应出现记录卡片和 **3 条 AI 教育建议**（未配 DEEPSEEK_API_KEY 时是默认建议文案）；
5. 退出，用家长账号登录 → 只能看到"小雨"的记录与建议，且没有提交入口 —— 验收通过。

---

## 阶段 6：备份与更新

**数据在哪**：`/opt/yuyuan/data/data.db`（所有账号、记录、AI 建议都在这一个文件里）。

**备份（推荐自动化）**：
1. 1Panel「计划任务」→「创建计划任务」→ 类型选 **执行脚本**；
2. 示例：每天 3:00 打包数据目录到 `/opt/backup`，保留 30 天：

   ```bash
   mkdir -p /opt/backup
   tar czf /opt/backup/data-$(date +%F).tar.gz /opt/yuyuan/data
   find /opt/backup -name "data-*.tar.gz" -mtime +30 -delete
   ```

3. 重要数据可在「文件」里手动下载 `.tar.gz` 到本地。

**改配置（如换 API Key）**：
「容器」→「编排」→ 编辑 `yuyuan` 的 compose 内容 → 保存 → 「更新 / 重启」。

**更新发版（改代码）**：
1. 用「文件」上传新代码覆盖 `/opt/yuyuan`（`data/` 目录不要动）；
2. 「容器」→「容器」→ `yuyuan` → 「重启」即可（代码是挂载进容器的，不用重建镜像）。

---

## 常见问题速查

| 问题 | 处理 |
| --- | --- |
| `env file .../.env not found` | 用了旧版 compose（含 `env_file: .env`）。换成本文档的新版 compose：不读 .env，配置写在 `environment` 里 |
| 502 / 打不开页面 | 依次检查：容器是否运行中 → 安全组/1Panel 防火墙是否放行端口 → 反代地址是否 `http://127.0.0.1:3000` |
| 镜像拉取失败 / 一直转圈 | 「容器」→「配置」添加镜像加速器（如 `https://docker.m.daocloud.io`），重启 Docker 后重新启动编排 |
| 日志里 npm 安装很慢 | 国内网络正常现象，首次约 1-3 分钟；之后有缓存会快很多 |
| AI 建议都是默认文案 | compose 里 `DEEPSEEK_API_KEY` 未填或无效，看容器日志中的 `[DeepSeek]` 行 |
| 容器重启后数据丢了 | 确认 `volumes` 里有 `/opt/yuyuan:/app` 挂载，且服务器上该目录存在 `data/` 子目录 |
| 修改配置不生效 | 配置在 compose 的 `environment` 里，改完必须「更新 / 重启」容器 |
| 忘记 1Panel 面板密码 | SSH 里执行 `1pctl user-info` 查看/重置 |

---

## 一页速记版

```
装 1Panel → 「文件」上传代码到 /opt/yuyuan
→ 「容器-编排」粘贴新版 docker-compose.yml（无 env_file、无 build，配置在 environment）
→ 改 JWT_SECRET / DEEPSEEK_API_KEY → 启动 → 日志出现"已启动"
→ 网站-创建反向代理(127.0.0.1:3000) → HTTPS 申请证书
→ 防火墙放行 80/443 → 注册教师/家长账号验收
→ 计划任务每天备份 /opt/yuyuan/data
```
