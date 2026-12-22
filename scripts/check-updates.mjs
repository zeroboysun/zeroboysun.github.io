// 追剧日历 · 自动更新邮件推送（GitHub Actions 定时运行）
// 数据源：TMDB（近期首播/热门剧）+ Bangumi（今日更新）
// 订阅者：Supabase email_subscribers 表优先；否则读仓库 watchlist.json
// 发信：Resend API 优先；未配置则回退 SMTP（nodemailer，QQ/163 授权码）
// 防重：state/notify-state.json 记录已发指纹，避免重复推送
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

const ROOT = process.cwd();
const STATE_DIR = path.join(ROOT, 'state');
const STATE_FILE = path.join(STATE_DIR, 'notify-state.json');
const WATCH_FILE = path.join(ROOT, 'watchlist.json');
const SITE = 'https://zero008.loc.cc/';
const TMDB_KEY = process.env.TMDB_API_KEY || 'b8f01d513e6ec4aadd2b2f4b6e6a0fcb';
const DRY_RUN = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const MAX_ITEMS = 20;

const log = (...a) => console.log('[mail]', ...a);
const daysAgo = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const todayCN = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

async function fetchJSON(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

/* ---------- 订阅者 ---------- */
async function loadSubscribers() {
  const emails = new Set();
  const suUrl = process.env.SUPABASE_URL;
  const suKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (suUrl && suKey) {
    try {
      const u = suUrl.replace(/\/$/, '') + '/rest/v1/email_subscribers?select=email,enabled&enabled=eq.true';
      const rows = await fetchJSON(u, { headers: { apikey: suKey, Authorization: 'Bearer ' + suKey } });
      (Array.isArray(rows) ? rows : []).forEach(r => { if (r && r.email) emails.add(String(r.email).trim().toLowerCase()); });
      log('Supabase 订阅者:', emails.size);
    } catch (e) { log('读取 Supabase 失败，回退 watchlist:', e.message); }
  }
  if (emails.size === 0 && fs.existsSync(WATCH_FILE)) {
    try {
      const w = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8'));
      (w.subscriptions || []).forEach(s => { if (s && s.enabled !== false && s.email) emails.add(String(s.email).trim().toLowerCase()); });
      if (w.ownerEmail) emails.add(String(w.ownerEmail).trim().toLowerCase());
      log('watchlist 兜底订阅者:', emails.size);
    } catch (e) { log('watchlist 解析失败:', e.message); }
  }
  return [...emails];
}

/* ---------- 数据源 ---------- */
async function fetchTmdbUpdates() {
  const out = [];
  try {
    const url = `https://api.tmdb.org/3/discover/tv?api_key=${TMDB_KEY}&language=zh-CN&sort_by=first_air_date.desc&air_date.gte=${daysAgo(3)}&air_date.lte=${todayCN()}&page=1`;
    const j = await fetchJSON(url);
    (j.results || []).slice(0, 12).forEach(r => {
      if (!r.name) return;
      out.push({
        fp: 'tmdb-' + r.id + '-' + (r.first_air_date || ''),
        title: r.name,
        date: r.first_air_date || '',
        desc: (r.overview || '').slice(0, 120),
        poster: r.poster_path ? 'https://images.tmdb.org/t/p/w342' + r.poster_path : '',
        source: 'TMDB',
        link: SITE
      });
    });
  } catch (e) { log('TMDB 采集失败:', e.message); }
  return out;
}

async function fetchBangumiUpdates() {
  const out = [];
  try {
    const j = await fetchJSON('https://api.bgm.tv/calendar', { headers: { 'User-Agent': 'zc-calendar-mail/1.0' } });
    const wd = (new Date(Date.now() + 8 * 3600 * 1000).getUTCDay() + 6) % 7; // 周一=0
    const day = (Array.isArray(j) ? j : []).find(d => d && d.weekday && Number(d.weekday.id) === wd + 1);
    (day && day.items || []).slice(0, 10).forEach(it => {
      if (!it.name_cn && !it.name) return;
      out.push({
        fp: 'bgm-' + it.id + '-' + (it.eps || 0),
        title: it.name_cn || it.name,
        date: todayCN(),
        desc: (it.name || '') + (it.eps ? ` · 第${it.eps}话` : ''),
        poster: it.images && (it.images.common || it.images.medium || it.images.large) || '',
        source: 'Bangumi',
        link: SITE
      });
    });
  } catch (e) { log('Bangumi 采集失败（可忽略，海外机房可能被限流）:', e.message); }
  return out;
}

/* ---------- 防重状态 ---------- */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { fingerprints: [] }; }
}
function saveState(s) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

/* ---------- 邮件 ---------- */
function esc(s) { return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function buildHtml(items) {
  const rows = items.map(it => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #232a3a;width:74px;">
        ${it.poster ? `<img src="${esc(it.poster)}" referrerpolicy="no-referrer" style="width:64px;height:90px;object-fit:cover;border-radius:8px;display:block;">` : ''}
      </td>
      <td style="padding:10px 0 10px 14px;border-bottom:1px solid #232a3a;vertical-align:top;">
        <div style="font-size:16px;font-weight:700;color:#e8edf6;">${esc(it.title)}
          <span style="font-size:11px;color:#ff9a3c;border:1px solid #ff9a3c55;border-radius:6px;padding:1px 6px;margin-left:6px;">${esc(it.source)}</span>
        </div>
        <div style="font-size:12px;color:#9aa7bd;margin:4px 0;">${esc(it.date)}${it.desc ? ' · ' + esc(it.desc) : ''}</div>
      </td>
    </tr>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#0d1017;font-family:-apple-system,'Microsoft YaHei',sans-serif;">
  <div style="max-width:640px;margin:0 auto;padding:24px 18px;color:#e8edf6;">
    <h2 style="font-size:20px;margin:0 0 6px;">📺 追剧日历 · 更新汇总</h2>
    <p style="color:#9aa7bd;font-size:13px;margin:0 0 16px;">${todayCN()} 共 ${items.length} 条近期更新，点击查看完整周历与海报。</p>
    <table style="width:100%;border-collapse:collapse;">${rows}</table>
    <p style="margin:20px 0;"><a href="${SITE}" style="display:inline-block;background:linear-gradient(135deg,#ff5e7e,#ff9a3c);color:#fff;text-decoration:none;padding:11px 22px;border-radius:10px;font-weight:700;">打开追剧日历</a></p>
    <p style="color:#6b7891;font-size:12px;line-height:1.7;border-top:1px solid #232a3a;padding-top:14px;">
      本邮件由你在追剧日历（${SITE}）订阅后自动发送，数据来自 TMDB/Bangumi 公开来源，仅供学习交流。<br>
      如不想再收到，可回复本邮件说明退订，或在网站「我的追剧」中清除订阅（需站长在订阅库将 enabled 置为 false）。
    </p>
  </div></body></html>`;
}

async function sendResend(to, subject, html) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const from = process.env.MAIL_FROM || '追剧日历 <onboarding@resend.dev>';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html })
  });
  if (!res.ok) throw new Error('Resend HTTP ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 200));
  log('Resend 发送成功:', to.length, '人');
  return true;
}

async function sendSmtp(to, subject, html) {
  const host = process.env.SMTP_HOST, user = process.env.SMTP_USER, pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return false;
  const port = Number(process.env.SMTP_PORT || 465);
  const transporter = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
  const from = process.env.MAIL_FROM || user;
  await transporter.sendMail({ from, to, subject, html });
  log('SMTP 发送成功:', to.length, '人');
  return true;
}

/* ---------- 主流程 ---------- */
async function main() {
  const subscribers = await loadSubscribers();
  if (subscribers.length === 0) { log('暂无订阅者，跳过发送（配置 Supabase 或 watchlist.json 后生效）。'); return; }

  const [tmdb, bgm] = await Promise.all([fetchTmdbUpdates(), fetchBangumiUpdates()]);
  const candidates = [...tmdb, ...bgm].slice(0, MAX_ITEMS);
  const state = loadState();
  const sent = new Set(state.fingerprints || []);
  const fresh = candidates.filter(it => !sent.has(it.fp));
  log('候选', candidates.length, '条，未发过', fresh.length, '条');

  if (fresh.length === 0) { log('没有新更新，本次不发信。'); state.lastRunAt = new Date().toISOString(); saveState(state); return; }

  const subject = `追剧日历 · ${todayCN()} 更新汇总（${fresh.length} 条）`;
  const html = buildHtml(fresh);

  if (DRY_RUN) { log('DRY_RUN=1，仅打印不发送。收件人:', subscribers); console.log(html.slice(0, 600)); return; }

  let ok = false;
  try { ok = await sendResend(subscribers, subject, html); }
  catch (e) { log('Resend 失败，尝试 SMTP:', e.message); }
  if (!ok) { try { ok = await sendSmtp(subscribers, subject, html); } catch (e) { log('SMTP 也失败:', e.message); } }
  if (!ok) { log('未配置任何发信通道（RESEND_API_KEY 或 SMTP_*），本次不发送。'); return; }

  fresh.forEach(it => sent.add(it.fp));
  state.fingerprints = [...sent].slice(-500);
  state.lastRunAt = new Date().toISOString();
  state.lastSentAt = state.lastRunAt;
  state.lastCount = fresh.length;
  saveState(state);
  log('完成，已更新防重状态。');
}

main().catch(e => { console.error('[mail] fatal:', e); process.exit(1); });
