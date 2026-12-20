/**
 * 화면 일치·권한·휴대폰 넘침 검사 (UI 검토 2026-12)
 *
 *   npx tsx tests/e2e/verify-consistency.ts            # 개발 서버 (기본 https://localhost:5174)
 *   E2E_BASE_URL=https://... npx tsx tests/e2e/verify-consistency.ts
 *
 * 1) 같은 구역·장치가 대시보드 구역 현황 / 상황판 / 구역 관리에서 같은 상태로 보이는가
 *    + 환경 경보 켜짐 여부가 서버 값과 같은가 + "확인할 것" 띠의 연결 끊긴 장치 수가 서버와 같은가
 * 2) 농장 관리자·농장 사용자의 사이드바·휴대폰 메뉴 링크를 모두 눌러 권한 오류·튕김이 없는가
 * 3) 메뉴의 모든 화면을 넓은 화면(1440)·휴대폰(375) × 글자 보통·아주 크게로 열어 화면·카드 밖으로 글자가 나가지 않는가
 *
 * 로그인은 3번(농장 관리자 넓은 화면·휴대폰, 농장 사용자) — /auth/login 은 60초에 10번 제한이라 반복하지 않는다.
 * FAIL 이 하나라도 있으면 종료 코드 1.
 */
import { chromium, Browser, Page } from 'playwright';
import { record, results, saveReport } from './helpers';

const BASE = process.env.E2E_BASE_URL || 'https://localhost:5174';
const ACCOUNTS = {
  farmAdmin: { user: process.env.E2E_FARM_ADMIN || 'mtest', pw: process.env.E2E_FARM_ADMIN_PW || 'admin123' },
  farmUser: { user: process.env.E2E_FARM_USER || 'user1', pw: process.env.E2E_FARM_USER_PW || 'admin123' },
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function newPage(browser: Browser, mobile: boolean): Promise<Page> {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile,
  });
  return ctx.newPage();
}

/** 화면으로 로그인하고, 같은 응답에서 API 토큰을 얻는다 (로그인 1회) */
async function login(page: Page, user: string, pw: string): Promise<string> {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="username"], input[type="text"]', user);
  await page.fill('input[name="password"], input[type="password"]', pw);
  const resP = page.waitForResponse((r) => r.url().includes('/auth/login') && r.request().method() === 'POST');
  await page.click('button[type="submit"]');
  const res = await resP;
  const json: any = await res.json().catch(() => ({}));
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(() => localStorage.setItem('sf-font-size', 'md'));
  if (!json.accessToken) throw new Error(`${user} 로그인 실패 (HTTP ${res.status()})`);
  return json.accessToken;
}

async function api(page: Page, token: string, path: string): Promise<any> {
  const r = await page.request.get(`${BASE}/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return r.ok() ? r.json() : null;
}

type TileMap = Record<string, Record<string, string>>; // 구역 → 장치 이름 → 상태 글자

// ───────────────────────── 1. 화면 사이 일치 ─────────────────────────
async function checkConsistency(page: Page, token: string) {
  const C = 'consistency';
  const groups: any[] = (await api(page, token, '/groups')) ?? [];
  const devices: any[] = (await api(page, token, '/devices')) ?? [];
  const idByName = new Map(groups.map((g) => [g.name, g.id]));

  // 대시보드: "확인할 것" 띠
  await page.goto(`${BASE}/dashboard`);
  await sleep(2500);
  const expectedOffline = devices.filter((d) => d.deviceType === 'actuator' && d.enabled !== false && !d.online).length;
  const offlineChip = page.locator('.att-item', { hasText: '연결 끊긴 장치' });
  const shown = (await offlineChip.count()) ? Number((await offlineChip.locator('.att-count').innerText()).trim()) : 0;
  record({
    category: C, name: '확인할 것 — 연결 끊긴 장치 수 = 서버',
    status: shown === expectedOffline ? 'PASS' : 'FAIL', message: `화면 ${shown} / 서버 ${expectedOffline}`,
  });

  // 대시보드 구역 현황 (넓은 화면)
  const dash: TileMap = {};
  const dashAlert: Record<string, string> = {};
  const zoneButtons = page.locator('.zo-item');
  const zoneCount = await zoneButtons.count();
  if (zoneCount === 0) record({ category: C, name: '대시보드 구역 현황', status: 'SKIP', message: '넓은 화면 구역 목록 없음' });
  for (let i = 0; i < zoneCount; i++) {
    const name = (await zoneButtons.nth(i).innerText()).trim();
    await zoneButtons.nth(i).click();
    await sleep(900);
    dash[name] = {};
    const tiles = page.locator('.zo-tile.clickable');
    for (let j = 0; j < (await tiles.count()); j++) {
      dash[name][(await tiles.nth(j).locator('.zo-cap').innerText()).trim()] = (await tiles.nth(j).locator('b').innerText()).trim();
    }
    dashAlert[name] = (await page.locator('.zo-box', { hasText: '환경 경보' }).innerText()).trim();
  }

  // 상황판
  await page.goto(`${BASE}/board`);
  await sleep(2500);
  const board: TileMap = {};
  const boardAlert: Record<string, string> = {};
  const tabs = page.locator('.board-tab');
  for (let i = 1; i < (await tabs.count()); i++) { // 0 = 전체
    const name = (await tabs.nth(i).innerText()).trim();
    await tabs.nth(i).click();
    await sleep(900);
    board[name] = {};
    const tiles = page.locator('.tile');
    for (let j = 0; j < (await tiles.count()); j++) {
      board[name][(await tiles.nth(j).locator('.tile-name').innerText()).trim()] = (await tiles.nth(j).locator('.tile-state').innerText()).trim();
    }
    boardAlert[name] = (await page.locator('.env-alert-line').innerText().catch(() => '')).trim();
  }

  // 구역 관리: 장치 카드의 "연결 끊김" 표시
  await page.goto(`${BASE}/groups`);
  await sleep(3000);
  const groupsOffline: Record<string, Record<string, boolean>> = {};
  const cards = page.locator('.group-card');
  for (let i = 0; i < (await cards.count()); i++) {
    const zname = (await cards.nth(i).locator('.group-title h3').innerText().catch(() => '')).trim();
    if (!zname) continue;
    groupsOffline[zname] = {};
    const subs = cards.nth(i).locator('.sub-card.actuator');
    for (let j = 0; j < (await subs.count()); j++) {
      const n = (await subs.nth(j).locator('.sub-card-name').first().innerText().catch(() => '')).trim();
      if (n) groupsOffline[zname][n] = (await subs.nth(j).locator('.offline-tag').count()) > 0;
    }
  }

  for (const zone of Object.keys(board)) {
    // 대시보드 ↔ 상황판: 장치 목록과 상태가 같아야 한다
    if (dash[zone]) {
      const diffs: string[] = [];
      const names = new Set([...Object.keys(dash[zone]), ...Object.keys(board[zone])]);
      for (const n of names) if (dash[zone][n] !== board[zone][n]) diffs.push(`${n}: 대시보드 "${dash[zone][n] ?? '없음'}" / 상황판 "${board[zone][n] ?? '없음'}"`);
      record({ category: C, name: `${zone} — 대시보드·상황판 장치 상태 일치`, status: diffs.length ? 'FAIL' : 'PASS', message: diffs.join('; ') || `${names.size}개` });
    }
    // 구역 관리 ↔ 상황판: 연결 끊김 여부
    if (groupsOffline[zone]) {
      const diffs: string[] = [];
      for (const [n, off] of Object.entries(groupsOffline[zone])) {
        if (!(n in board[zone])) continue;
        const boardOff = board[zone][n] === '연결 끊김';
        if (boardOff !== off) diffs.push(`${n}: 구역 관리 ${off ? '끊김' : '연결'} / 상황판 "${board[zone][n]}"`);
      }
      record({ category: C, name: `${zone} — 구역 관리·상황판 연결 끊김 일치`, status: diffs.length ? 'FAIL' : 'PASS', message: diffs.join('; ') || undefined });
    }
    // 환경 경보: 서버 저장 여부 ↔ 대시보드·상황판 문구
    const id = idByName.get(zone);
    if (id) {
      const a = await api(page, token, `/env-alerts/groups/${id}`);
      if (a) {
        const off = !a.saved;
        const dashOk = dashAlert[zone] == null || dashAlert[zone].includes('꺼져 있음') === off;
        const boardOk = boardAlert[zone].includes('꺼져 있음') === off;
        record({
          category: C, name: `${zone} — 환경 경보 표시 = 서버(${off ? '꺼짐' : '켜짐'})`,
          status: dashOk && boardOk ? 'PASS' : 'FAIL',
          message: dashOk && boardOk ? undefined : `대시보드 "${dashAlert[zone] ?? '-'}" / 상황판 "${boardAlert[zone]}"`,
        });
      }
    }
  }
}

// ───────────────────────── 2. 메뉴 권한 ─────────────────────────
async function navLinks(page: Page, selector: string): Promise<string[]> {
  const hrefs = await page.$$eval(selector, (els) => els.map((e) => e.getAttribute('href') || '').filter(Boolean));
  return [...new Set(hrefs)].filter((h) => h.startsWith('/'));
}

async function checkMenus(page: Page, role: string, selector: string, where: string) {
  const C = `permission:${role}`;
  await page.goto(`${BASE}/dashboard`);
  await sleep(2000);
  if (where === '휴대폰 메뉴') { await page.click('.hamburger').catch(() => undefined); await sleep(500); }
  const links = await navLinks(page, selector);
  if (links.length === 0) { record({ category: C, name: `${where} 링크`, status: 'WARN', message: '링크를 찾지 못함' }); return []; }
  for (const href of links) {
    const denied: string[] = [];
    const onResp = (r: any) => { if (r.url().includes('/api/') && r.status() === 403) denied.push(r.url().replace(/^.*\/api/, '')); };
    page.on('response', onResp);
    await page.goto(`${BASE}${href}`);
    await sleep(2200);
    page.off('response', onResp);
    const path = new URL(page.url()).pathname;
    const toast = (await page.locator('.toast').allInnerTexts()).join(' ');
    const bounced = !path.startsWith(href.split('?')[0]);
    const problem = bounced ? `다른 화면으로 이동됨(${path})` : /권한/.test(toast) ? `권한 오류: ${toast.slice(0, 60)}` : denied.length ? `403: ${denied.slice(0, 3).join(', ')}` : '';
    record({ category: C, name: `${where} ${href}`, status: problem ? 'FAIL' : 'PASS', message: problem || undefined });
  }
  return links;
}

// ───────────────────────── 3. 휴대폰 넘침 ─────────────────────────
async function checkOverflow(page: Page, paths: string[], label: string, scale: 'md' | 'xl') {
  const C = `overflow:${label}`;
  await page.evaluate((v) => localStorage.setItem('sf-font-size', v), scale);
  for (const p of paths) {
    await page.goto(`${BASE}${p}`);
    await sleep(2200);
    const r = await page.evaluate(() => {
      const vw = window.innerWidth;
      const over: string[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden' || el.children.length) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width || rect.right <= vw + 1) continue;
        let a = el.parentElement, inScroll = false;
        while (a) { const c = getComputedStyle(a); if (c.position === 'fixed' || (/(auto|scroll)/.test(c.overflowX) && a.scrollWidth > a.clientWidth)) { inScroll = true; break; } a = a.parentElement; }
        if (!inScroll) over.push(`${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 20)}"`);
      }
      // 카드·칸 밖으로 글자가 나가는지 (화면 안이어도 카드 경계를 넘으면 잘못)
      const CARD = '.all-card, .tile, .env-big, .info-box, .sub-card, .zo-tile, .zo-box, .summary-card, .card, .sensor-card, .log-entry';
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        if (el.children.length || !(el.textContent || '').trim()) continue;
        const card = el.parentElement?.closest(CARD);
        if (!card) continue;
        const r1 = el.getBoundingClientRect(), r2 = card.getBoundingClientRect();
        if (!r1.width) continue;
        let a = el.parentElement, clipped = false;
        while (a && a !== card) { const c = getComputedStyle(a); if (/(auto|scroll|hidden|clip)/.test(c.overflowX)) { clipped = true; break; } a = a.parentElement; }
        if (!clipped && (r1.right > r2.right + 1 || r1.left < r2.left - 1)) over.push(`카드 밖 "${(el.textContent || '').trim().slice(0, 20)}"`);
      }
      return { docW: document.documentElement.scrollWidth, vw, over: [...new Set(over)].slice(0, 5) };
    });
    const bad = r.docW > r.vw + 1 || r.over.length > 0;
    record({ category: C, name: `${p} 글자 ${scale === 'md' ? '보통' : '아주 크게'}`, status: bad ? 'FAIL' : 'PASS', message: bad ? `폭 ${r.docW}/${r.vw} · ${r.over.join(', ')}` : undefined });
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'chrome' });
  try {
    // 농장 관리자 — 넓은 화면
    let page = await newPage(browser, false);
    const adminToken = await login(page, ACCOUNTS.farmAdmin.user, ACCOUNTS.farmAdmin.pw);
    await checkConsistency(page, adminToken);
    const side = await checkMenus(page, '농장 관리자', 'aside.sidebar a.sidebar-link', '사이드바');
    for (const sc of ['md', 'xl'] as const) await checkOverflow(page, side, '넓은 화면', sc);
    await page.context().close();
    await sleep(3000);

    // 농장 관리자 — 휴대폰
    page = await newPage(browser, true);
    await login(page, ACCOUNTS.farmAdmin.user, ACCOUNTS.farmAdmin.pw);
    const drawer = await checkMenus(page, '농장 관리자', '.drawer a.sidebar-link', '휴대폰 메뉴');
    for (const sc of ['md', 'xl'] as const) await checkOverflow(page, drawer, '휴대폰', sc);
    await page.context().close();
    await sleep(3000);

    // 농장 사용자
    page = await newPage(browser, false);
    await login(page, ACCOUNTS.farmUser.user, ACCOUNTS.farmUser.pw);
    await checkMenus(page, '농장 사용자', 'aside.sidebar a.sidebar-link', '사이드바');
    await page.context().close();
  } catch (e: any) {
    record({ category: 'run', name: '실행', status: 'FAIL', message: e.message });
  } finally {
    await browser.close();
    saveReport();
    process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0);
  }
})();
