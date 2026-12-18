# 点我! - 轻飘飘的在线记事本

一个基于 Cloudflare Workers + D1 构建的轻量级在线记事本应用，支持用户注册/登录、笔记管理、分享功能，以及管理员后台。

## 功能特性

### 核心功能

- **笔记管理**：创建、编辑、归档、回收站、标签、星标、置顶，列表支持紧凑 / 宽松密度切换，可将当前笔记导出为 Markdown 或纯文本文件；默认纯文字编辑器，可切换 Markdown（单栏源码编辑，可全宽预览渲染结果，预览中的待办清单可直接勾选同步源码）。
- **笔记分享**：生成公开分享链接，支持**纯文字 / Markdown** 两种格式，可设定有效期、可选访问密码。
- **用户系统**：注册 / 登录 / 登出、修改密码，登录状态保持。
- **角色权限**：区分站长（owner）、管理员（admin）、高级账号（premium）、普通账号（user）。
- **站点管理**：站长可管理账号与角色、为其他账号设置新密码、发布 / 关闭公告、关闭注册、关闭服务、重置站点、删除账号与数据。
- **管理员管理开关**：默认关闭；开启后管理员可为普通 / 高级账号设置新密码、清空数据和删除账号（不能操作站长、其他管理员或自己）。
- **本地模式**：不登录即可使用，数据仅存本机浏览器 localStorage，跨设备不同步。
- **数据安全**：密码 PBKDF2 哈希存储、会话 HMAC 签名 token、所有管理接口后端二次鉴权。

### 角色权限说明

| 角色 | 核心权限 | 限制 |
| --- | --- | --- |
| 站长 owner | 所有功能 + 站点管理 | 永久有效，笔记不限量，不可自助删除账号 |
| 管理员 admin | 全部笔记功能，可授予 / 撤销高级账号 | 不能操作站长、其他管理员或自己 |
| 高级账号 premium | 全部笔记功能 | 笔记不限量 |
| 普通账号 user | 基础笔记功能 | 最多 8 篇未删除笔记 |
| 本地账号 local | 全部笔记功能 | 仅存于本机浏览器 |

## 部署步骤

1. **创建 D1 数据库**：控制台 → 存储和数据库 → D1 → 创建，名称 `dianwo-db`。
2. **创建 Worker**：Workers 和 Pages → 创建 → Worker，名称如 `dianwo-api`，用默认模板部署一次。
3. **粘贴后端代码**：编辑代码 → 全选删除默认代码 → 粘贴 `worker/workers.js` 全部内容 → 部署。
4. **绑定与变量**：Worker → 设置：
   - 绑定 → D1 数据库：变量名 `DB`，选择 `dianwo-db`；
   - 变量和机密 → 加密：`TOKEN_SECRET`，填一段 64 位随机字符串；
   - 变量和机密 → 文本：`CORS_ORIGIN`、`SITE_ORIGIN`，填你的 Pages 域名；
   - 改完**重新部署**一次。
5. **指向后端**：把 Worker 的 `*.workers.dev` 域名填入前端 4 个页面的 `<meta name="dianwo-api" content="...">`。
6. **部署前端**：Workers 和 Pages → 创建 → Pages → 直接上传，项目名 `dianwo`，拖入 `frontend/` 文件夹。
7. **注册站长**：部署完立刻自己注册第一个账号成为站长，再到「设置 → 管理」按需关闭注册。

## 命令行部署

```bash
cd worker
wrangler d1 create dianwo-db        # 把返回的 database_id 填入 wrangler.toml
wrangler secret put TOKEN_SECRET    # 设置会话签名密钥
wrangler deploy                     # 部署后端
wrangler pages deploy frontend --project-name dianwo   # 部署前端
```

## 本地开发后端

修改 `worker/src/` 源码后，重新打包成单文件：

```bash
npx esbuild worker/src/index.js --bundle --format=esm --platform=neutral \
  --outfile=worker/workers.js
```

## 配置说明

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DB` | 是 | D1 数据库绑定，变量名必须是 `DB` |
| `TOKEN_SECRET` | 是 | 会话 token 签名密钥，必须 ≥16 字符，务必设为强随机值 |
| `CORS_ORIGIN` | 否 | 允许的前端来源；留空返回 `*` 通配符（任意来源、不带 credentials），填具体域名则仅放行该域名并允许 credentials |
| `SITE_ORIGIN` | 分离部署必填 | 分享页 `share.html` 所在的前端（Pages）域名；留空仅适用于前后端同源部署 |

## 技术栈

- **运行环境**：Cloudflare Workers
- **数据库**：Cloudflare D1
- **鉴权**：PBKDF2 密码哈希 + HMAC 签名 token
- **前端**：原生 HTML / CSS / JS

## 许可证

MIT License - 可自由修改和使用