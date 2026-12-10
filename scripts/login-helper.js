/**
 * 本地登录助手 v7：打开真实浏览器窗口完成登录
 * - 自动勾选登录表单里的「1天内免登录」（延长会话寿命 3 小时 → 1 天）
 * - 每 15 秒无条件保存 cookies+localStorage 快照到 session-state.json
 * - 探测到接口正常（会话绑定成功）后自动保存并关窗
 * 用法：node scripts/login-helper.js
 */
const fs = require('fs');
const { chromium } = require('playwright');

const LOGIN_URL = 'https://xyq.cbg.163.com/cgi-bin/show_login.py?act=show_login';
const PROBE_URL = 'https://xyq-web.cbg.163.com/cgi-bin/recommend.py?callback=cb&act=recommd_by_role&search_type=overall_search_role&page=1&count=1&client_type=web&nweb=1&exter=direct&page_session_id=-';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

async function probe(ctx) {
  try {
    const r = await ctx.request.get(PROBE_URL + '&_=' + Date.now(), { timeout: 20000, headers: { 'User-Agent': UA, 'Referer': 'https://xyq-web.cbg.163.com/' } });
    const t = await r.text();
    const m = t.match(/^\w+\(([\s\S]*)\)\s*$/);
    return m ? JSON.parse(m[1]) : { status: -1 };
  } catch (e) { return { status: -1, msg: e.message }; }
}

(async () => {
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded' });
  console.log('已打开登录窗口。脚本会自动勾选「1天内免登录」，你只需：切到密码登录 → 输入账号密码 → 拖滑块。窗口不会自动刷新。');

  browser.on('disconnected', () => {
    console.log('浏览器窗口已被关闭。已保存最近一次快照。');
    process.exit(1);
  });

  const deadline = Date.now() + 60 * 60 * 1000;
  let lastSig = '';
  let checkedRemember = false;
  let lastSnapshotAt = 0;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    try {
      // 自动勾选「1天内免登录」
      if (!checkedRemember) {
        for (const f of page.frames()) {
          const done = await f.evaluate(() => {
            const cb = document.querySelector('input[name="un-login"]');
            if (!cb) return false;
            if (!cb.checked) { cb.click(); }
            return cb.checked;
          }).catch(() => false);
          if (done) {
            checkedRemember = true;
            console.log('✅ 已自动勾选「1天内免登录」（会话寿命延长到 1 天）');
            break;
          }
        }
      }

      const p = await probe(ctx);
      const sig = `${p.status}|${p.status_code || ''}`;
      if (sig !== lastSig) {
        lastSig = sig;
        console.log(`[${new Date().toLocaleTimeString()}] 探测 status=${p.status} ${p.status_code || ''} ${p.msg || ''}`);
      }

      // 每 15 秒无条件快照（登录过程中也留底）
      if (Date.now() - lastSnapshotAt > 15000) {
        lastSnapshotAt = Date.now();
        const state = await ctx.storageState();
        fs.writeFileSync('session-state.json', JSON.stringify(state));
      }

      if (p.status === 0 || p.status === 1 || p.status_code === 'OK') {
        const state = await ctx.storageState();
        fs.writeFileSync('session-state.json', JSON.stringify(state));
        console.log('✅ 会话有效（探测 status=' + p.status + '），凭证已保存，若勾选了免登录则有效约 1 天');
        console.log('LOGIN_OK');
        await browser.close();
        process.exit(0);
      }
    } catch (e) {
      console.log('轮询异常:', e.message.slice(0, 100));
    }
  }
  console.error('超时退出');
  await browser.close();
  process.exit(1);
})();
