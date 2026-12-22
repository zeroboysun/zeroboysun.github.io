# 追剧日历 · 邮箱自动推送 配置说明（v44）

访客在「我的追剧」页只需填邮箱即可订阅。网站是纯静态 GitHub Pages，本身不能定时发信，
因此自动推送由 **GitHub Actions（定时）+ Supabase（订阅库）+ 邮件服务（Resend 或 QQ/163 SMTP）** 组成。
代码已随 v44 上线，下面 4 步配置完即自动运行。

---

## 一、订阅数据存哪里：Supabase（免费，推荐）

1. 打开 https://supabase.com 用 GitHub 登录，**New project**，区域选 `Northeast Asia (Tokyo)` 或 `Southeast Asia (Singapore)`，设数据库密码并保存。
2. 左侧 **SQL Editor** → New query，把仓库里的 `supabase-schema.sql` 整段粘贴执行（建 `email_subscribers` 表 + 访客仅可插入的 RLS 策略）。
3. 左侧 **Project Settings → API**，记下两个值：
   - `Project URL`（形如 `https://xxxx.supabase.co`）
   - `anon public` key（前端用，公开安全）
   - `service_role` key（后端 Actions 用，**保密，只放 GitHub Secrets**）

> 前端要启用云端直写：把 `index.html` 里 `EMAIL_SUB_CONFIG` 的 `supabaseUrl`、`supabaseAnonKey` 填上再提交。
> 不填也能用：订阅只存访客自己浏览器（localStorage），但 Actions 读不到，无法群发。

## 二、邮件发送通道（二选一）

### 方案 A：Resend（推荐，免费额度 3000 封/月，送达率好）
1. 注册 https://resend.com ，**API Keys → Create API Key**，复制 `re_xxx`。
2. 未验证域名时只能发给 Resend 账号本人邮箱测试；正式群发需在 **Domains** 添加自己的域名并按提示配 DNS（零成本可用 `zero008.loc.cc` 的子域或免费域名）。
3. 发件人 `MAIL_FROM` 形如 `追剧日历 <onboarding@resend.dev>`（测试）或 `追剧日历 <noreply@你的域名>`（验证后）。

### 方案 B：QQ / 163 邮箱 SMTP（适合少量自己人，不适合大规模群发）
- QQ 邮箱：设置 → 账号 → 开启 **SMTP/IMAP**，生成**授权码**（不是登录密码）。
- 163 邮箱：设置 → POP3/SMTP/IMAP → 开启 SMTP，生成授权码。
- 填 `SMTP_HOST`（QQ=`smtp.qq.com`，163=`smtp.163.com`）、`SMTP_PORT=465`、`SMTP_USER=邮箱地址`、`SMTP_PASS=授权码`。
- 个人邮箱有每日发信限额且易进垃圾箱，访客量大时请用方案 A。

## 三、GitHub Secrets（仓库 Settings → Secrets and variables → Actions → New repository secret）

| Secret 名 | 填什么 | 必填 |
|---|---|---|
| `SUPABASE_URL` | Supabase Project URL | 用云端订阅时必填 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key | 用云端订阅时必填 |
| `RESEND_API_KEY` | Resend `re_xxx` | 方案 A 必填 |
| `MAIL_FROM` | 发件人，如 `追剧日历 <noreply@zero008.loc.cc>` | 建议填 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | QQ/163 SMTP 四项 | 方案 B 必填 |
| `MAIL_TO` | 仅测试用：强制把邮件发到该邮箱（可选） | 可选 |
| `TMDB_API_KEY` | 自定义 TMDB Key（不填用内置公开 Key） | 可选 |
| `DRY_RUN` | 设为 `1` 时只打印不发信，用于调试 | 可选 |

> 至少配置「订阅库」和「一个发信通道」，Actions 才会真正发信；都没配时工作流会安全跳过、不报错。

## 四、启用并测试

1. 仓库 **Actions** 页 → 若提示启用 Workflows，点 **I understand, enable workflows**。
2. 打开 **anime-update-mail** → 右侧 **Run workflow** → 手动跑一次。
3. 首次可先设 `DRY_RUN=1` 跑一遍看日志里的候选更新与收件人；确认后删掉该 Secret 正式发送。
4. 定时：默认每天北京时间 09:00（UTC 01:00）。改时间编辑 `.github/workflows/anime-update-mail.yml` 的 `cron`。
5. 防重：已发过的更新指纹记录在 `state/notify-state.json`（Actions 自动提交回仓库），不会重复推送；无新更新时不发信。

## 五、订阅内容与退订

- 访客只填邮箱，默认收到**每日近期更新汇总**（TMDB 近 3 天首播 + Bangumi 当日更新，最多 20 条）。
- 退订：在 Supabase 表把对应邮箱 `enabled` 改为 `false`，脚本即跳过；邮件底部也有退订说明。
- 合规：邮件仅含公开来源数据与站点链接，底部注明学习交流用途；请确保订阅者为主动填写，勿购买/导入陌生邮箱列表。

## 六、文件清单

- `.github/workflows/anime-update-mail.yml`：定时与手动触发、提交防重状态。
- `scripts/check-updates.mjs`：采集、读订阅、防重、Resend/SMTP 发送。
- `scripts/package.json`：nodemailer 依赖。
- `supabase-schema.sql`：订阅表与访客只写策略。
- `watchlist.json`：无 Supabase 时的站长兜底名单。
