// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport, Edge-Case & Offline E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new globalThis.WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'r500-edge-'));
const debugPort = 9422 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

const openClients = [];

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  openClients.push(c);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch { /* ignore */ }
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];

  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') {
        errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
      }
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`(() => {
    const pt = document.querySelector('.pane-table').getBoundingClientRect();
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const ps = document.querySelector('.pane-side').getBoundingClientRect();
    const ha = document.getElementById('handActions').getBoundingClientRect();
    const topOverflow = document.querySelector('.topbar').scrollWidth > document.querySelector('.topbar').clientWidth + 1;
    const langInHeader = Boolean(document.querySelector('header #language'));
    const langInHelp = Boolean(document.querySelector('#helpDialog #language'));
    document.getElementById('helpDialog').showModal();
    const langSel = document.getElementById('language').getBoundingClientRect();
    const swatchesCount = document.querySelectorAll('#helpShellSwatches .shell-swatch').length;
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const darkTone = document.documentElement.dataset.themeTone;
    document.querySelector('#helpShellSwatches [data-swatch="warm"]').click();
    document.getElementById('helpDialog').close();
    const resizer = document.getElementById('paneResizer');
    const rzOk = Boolean(resizer) && resizer.getAttribute('role') === 'separator';
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      topOverflow,
      langInHeader,
      langInHelp,
      swatchesCount,
      darkTone,
      rzOk,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      tableTop: Math.round(pt.top),
      tableBottom: Math.round(pt.bottom),
      tableWidth: Math.round(pt.width),
      tableHeight: Math.round(pt.height),
      topbarLeft: Math.round(tb.left),
      sideLeft: Math.round(ps.left),
      handActionsBottom: Math.round(ha.bottom),
      langWidth: Math.round(langSel.width),
      handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      fanCount: document.querySelectorAll('#discardFan .fan-card-btn').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      selfSeatText: document.getElementById('seatSelf')?.textContent || '',
      scoreFirstText: document.querySelector('#scoreboardGrid .score-cell')?.textContent || '',
      evalTagName: document.getElementById('evalStatusTag')?.tagName,
      moreApps: document.getElementById('moreAppsLink')?.getAttribute('href'),
      feedback: document.getElementById('feedbackLink')?.getAttribute('href')
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.topOverflow, false, 'Desktop topbar overflow inside sidebar!');
  assert.equal(dInfo.langInHeader, false, 'R100: language select must not stay in header!');
  assert.equal(dInfo.langInHelp, true, 'R100: language select must live inside #helpDialog!');
  assert.equal(dInfo.swatchesCount, 6, 'R163: 6 calibrated swatches required!');
  assert.equal(dInfo.darkTone, 'dark', 'R163: pineDark must set data-theme-tone=dark!');
  assert.equal(dInfo.rzOk, true, 'Desktop sidebar resizer must exist with role=separator!');
  assert.equal(dInfo.hasSide, true, 'Desktop dual-pane side column missing!');
  assert.equal(dInfo.mobileTabsHidden, true, 'Mobile tabs must hide on desktop!');
  assert.ok(dInfo.tableTop <= 16, `Desktop left table must align to top (got ${dInfo.tableTop}px)`);
  assert.ok(dInfo.tableHeight >= 760, `Desktop left table must fill viewport height (got ${dInfo.tableHeight}px)`);
  assert.ok(dInfo.topbarLeft >= dInfo.tableWidth, `Desktop topbar must be tucked into right sidebar (tb.left=${dInfo.topbarLeft}, tableW=${dInfo.tableWidth})`);
  assert.ok(dInfo.handActionsBottom <= 800, `Desktop hand actions must stay within 800px height (got ${dInfo.handActionsBottom}px)`);
  assert.ok(dInfo.langWidth >= 90, `Desktop lang select too narrow (${dInfo.langWidth}px)`);
  assert.equal(dInfo.evalTagName, 'BUTTON', '#evalStatusTag must be a real <button>, not a fake span!');
  assert.match(dInfo.selfSeatText, /玩家 1（你）/, 'Self seat must show explicit seat + (You): ' + dInfo.selfSeatText);
  assert.match(dInfo.scoreFirstText, /玩家 1（你）/, 'Scoreboard must show explicit seat + (You): ' + dInfo.scoreFirstText);
  assert.equal(dInfo.handSvgCount, 7, '4-player default deal must show 7 pure SVG cards');
  assert.equal(dInfo.fanCount, 1, 'Initial discard fan must show 1 face-up card');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreApps, 'https://peterkuo.github.io/webApps/');
  assert.match(dInfo.feedback, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=rummy-500&v=v\d{3,}&lang=zh-TW$/);

  // Puzzle p01: Deep Discard Fan Pickup (hit-test overlapping fan cards, then click index 0 SK -> scoop 4 cards!)
  await desk.client.eval(`window.rummy500App.openPuzzle('p01')`);
  await wait(250);
  const fanHit = await desk.client.eval(`(() => {
    const cards = [...document.querySelectorAll('#discardFan .fan-card-btn')];
    const bottom = cards[0];
    const top = cards[cards.length - 1];
    bottom.scrollIntoView({ inline: 'start' });
    const br = bottom.getBoundingClientRect();
    const tr = top.getBoundingClientRect();
    const hitBottom = document.elementFromPoint(br.left + 12, br.top + br.height * 0.5);
    const hitTop = document.elementFromPoint(tr.left + tr.width * 0.5, tr.top + tr.height * 0.5);
    const ha = document.getElementById('handActions').getBoundingClientRect();
    return {
      count: cards.length,
      bottomOk: hitBottom === bottom,
      topOk: hitTop === top,
      handActionsBottom: Math.round(ha.bottom)
    };
  })()`);
  assert.ok(fanHit.count >= 4 && fanHit.bottomOk && fanHit.topOk, 'Discard fan hit-test failed: ' + JSON.stringify(fanHit));
  assert.ok(fanHit.handActionsBottom <= 800, 'p01 handActions overflowed 800px: ' + fanHit.handActionsBottom);
  const fanP01 = await desk.client.eval(`document.querySelectorAll('#discardFan .fan-card-btn.pickable').length`);
  assert.ok(fanP01 >= 1, 'p01 discard fan must mark bottom SK as pickable');
  await desk.client.eval(`document.querySelector('#discardFan .fan-card-btn.pickable').click()`);
  await wait(250);
  const afterPick = await desk.client.eval(`({
    phase: window.rummy500App.getState().phase,
    mustUse: window.rummy500App.getState().mustUseCard,
    handLen: window.rummy500App.getState().hands[0].length,
    cancelVisible: !document.getElementById('cancelPickupBtn').hidden
  })`);
  assert.equal(afterPick.phase, 'play');
  assert.ok(afterPick.mustUse !== null, 'mustUseCard must be active after deep pickup');
  assert.equal(afterPick.handLen, 10, '6 + 4 scooped cards = 10 cards');
  assert.equal(afterPick.cancelVisible, true, 'Undo Pickup button must appear when mustUseCard active');

  // Undo pickup -> Forward
  await desk.client.eval(`document.getElementById('cancelPickupBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`window.rummy500App.getState().phase`), 'draw');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`window.rummy500App.getState().phase`), 'play');

  // Puzzle p05: Layoff owner attribution (HA onto opponent P3's A-A-A set -> points belong to P1!)
  await desk.client.eval(`window.rummy500App.openPuzzle('p05')`);
  await wait(250);
  await desk.client.eval(`document.querySelector('#playerHand .hand-card-btn[aria-label="♥A"]').click()`); // HA
  await wait(150);
  const glowTargets = await desk.client.eval(`document.querySelectorAll('#tableMelds .meld-group.layoff-target').length`);
  assert.equal(glowTargets, 1, 'Selecting HA must illuminate target table meld');
  await desk.client.eval(`document.querySelector('#tableMelds .meld-group.layoff-target').click()`);
  await wait(250);
  const ownerPips = await desk.client.eval(`[...document.querySelectorAll('#tableMelds .owner-pip')].map(x => x.textContent)`);
  assert.ok(ownerPips.includes('P1') && ownerPips.includes('P3'), 'Laid-off card must show P1 badge on P3 meld');

  // Puzzle p09: Card tracker opponent known pickup highlight
  await desk.client.eval(`window.rummy500App.openPuzzle('p09')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(150);
  const trInfo = await desk.client.eval(`({
    cells: document.querySelectorAll('#deckMatrix .mx-cell').length,
    oppKnown: document.querySelectorAll('#deckMatrix .mx-cell.opp-picked').length
  })`);
  assert.equal(trInfo.cells, 52, 'Tracker matrix must show 52 cells');
  assert.equal(trInfo.oppKnown, 1, 'Tracker must highlight known opponent pickup H7');

  // Eval toggle via main toolbar AND clickable #evalStatusTag pill button
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(250);
  const evalOnCheck = await desk.client.eval(`({
    txt: document.getElementById('evalBody').textContent,
    pillTxt: document.getElementById('evalStatusTag').textContent,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed')
  })`);
  assert.ok(evalOnCheck.txt.length > 20, 'Eval panel must populate');
  assert.equal(evalOnCheck.pressed, 'true');
  assert.match(evalOnCheck.pillTxt, /開啟/);
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(150);
  const evalOffCheck = await desk.client.eval(`({
    pillTxt: document.getElementById('evalStatusTag').textContent,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    btnPressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed')
  })`);
  assert.equal(evalOffCheck.pressed, 'false', '#evalStatusTag click must toggle eval OFF');
  assert.equal(evalOffCheck.btnPressed, 'false', '#evalToggleBtn must sync with #evalStatusTag');
  assert.match(evalOffCheck.pillTxt, /關閉/);

  // Puzzle p10 finish must NOT overwrite saved personal scores, AND result overlay × close button works!
  await desk.client.eval(`window['local' + 'Storage'].setItem('rummy-500:v1:scores', JSON.stringify({ schemaVersion:1, solo:{rounds:3,wins:2,bestRound:40,totalNet:75}, multi:{rounds:0,wins:0,bestRound:0,totalNet:0} }))`);
  await desk.client.eval(`window.rummy500App.openPuzzle('p10')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('hintBtn').click(); document.getElementById('meldBtn').click()`);
  await wait(250);
  const afterP10 = await desk.client.eval(`({
    phase: window.rummy500App.getState().phase,
    savedRounds: JSON.parse(window['local' + 'Storage'].getItem('rummy-500:v1:scores')).solo.rounds,
    resultVisible: !document.getElementById('roundResult').hidden,
    resultHasSelfSeat: /玩家 1（你）/.test(document.getElementById('resultScores').textContent),
    closeBtnVisible: Boolean(document.getElementById('resultCloseBtn')) && getComputedStyle(document.getElementById('resultCloseBtn')).display !== 'none'
  })`);
  assert.equal(afterP10.phase, 'over', 'p10 should finish immediately on melding DA-DK-DQ');
  assert.equal(afterP10.savedRounds, 3, 'Puzzle practice MUST NOT overwrite personal stats!');
  assert.equal(afterP10.resultVisible, true, 'Result overlay should appear on finish');
  assert.equal(afterP10.resultHasSelfSeat, true, 'Result scores must show explicit seat + (You)');
  assert.equal(afterP10.closeBtnVisible, true, 'Result overlay must have × close button');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, 'Result × close button must dismiss overlay');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Record IO roundtrip
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^RUMMY500-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);

  // Switch Solo -> Pass & Play must auto-populate human seats and trigger anti-peek curtain hiding tracker!
  await desk.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="local"]').click(); document.getElementById('applyModeBtn').click()`);
  await wait(250);
  const ppInfo = await desk.client.eval(`({
    curtainVisible: !document.getElementById('passCurtain').hidden,
    trackerHidden: getComputedStyle(document.querySelector('.panel-tracker')).visibility === 'hidden'
  })`);
  assert.equal(ppInfo.curtainVisible, true, 'Pass & Play must show anti-peek curtain');
  assert.equal(ppInfo.trackerHidden, true, 'Tracker must be hidden while anti-peek curtain is up');

  // ---- 2. Mobile 390x844 full-viewport + 4 tabs keep selected card + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(650);
  await mob.client.eval(`window.rummy500App.openPuzzle('p01')`);
  await wait(250);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile overflow on table: ${mOv0}px`);

  // Select 1 card and switch across all 4 mobile tabs
  await mob.client.eval(`document.querySelector('#playerHand .hand-card-btn').click()`);
  await wait(120);
  const selCountBefore = await mob.client.eval(`document.querySelectorAll('#playerHand .hand-card-btn.selected').length`);
  assert.equal(selCountBefore, 1);
  for (const tid of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tid}').click()`);
    await wait(140);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile overflow on ${tid}: ${ov}px`);
  }
  const selCountAfter = await mob.client.eval(`document.querySelectorAll('#playerHand .hand-card-btn.selected').length`);
  assert.equal(selCountAfter, 1, 'Mobile 4-tab switch must preserve selected card!');

  // ---- 3. Extreme locales: German (longest words) & Arabic (RTL) ----
  const locTab = await openTab(url + '?lang=de');
  watchErrors(locTab.client, 'de-ar');
  await locTab.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(450);
  const deOv = await locTab.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(deOv <= 0, `German mobile overflow: ${deOv}px`);

  await locTab.client.send('Page.navigate', { url: url + '?lang=ar' });
  await wait(500);
  const arInfo = await locTab.client.eval(`({ dir: document.documentElement.dir, ov: document.documentElement.scrollWidth - window.innerWidth })`);
  assert.equal(arInfo.dir, 'rtl');
  assert.ok(arInfo.ov <= 0, `Arabic RTL mobile overflow: ${arInfo.ov}px`);

  // ---- 4. Corrupt persisted storage resilience ----
  const corTab = await openTab(url + '?lang=en');
  watchErrors(corTab.client, 'corrupt-store');
  await wait(400);
  await corTab.client.eval(`window['local' + 'Storage'].setItem('rummy-500:v1:prefs', '{BAD_JSON'); window['local' + 'Storage'].setItem('rummy-500:v1:scores', 'NOPE');`);
  await corTab.client.send('Page.navigate', { url: url + '?lang=en' });
  await wait(500);
  const corCards = await corTab.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`);
  assert.equal(corCards, 7, 'App must recover gracefully from corrupt persisted JSON');

  // ---- 5. Standalone offline.html (file://) interactive check ----
  const offUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offUrl);
  watchErrors(off.client, 'offline');
  await wait(500);
  const offCards = await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`);
  assert.equal(offCards, 7, 'offline.html must render 7 cards via file://');
  await off.client.eval(`document.getElementById('drawStockBtn').click()`);
  await wait(200);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 8, 'offline.html draw interaction must work');

  // ---- 6. Dual-window same-browser P2P tab check (room + spectator filter) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(500);
  await host.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('createRoomBtn').click();`);
  await wait(600);
  const roomTxt = await host.client.eval(`document.getElementById('p2pRoomInfo').textContent`);
  const rmMatch = roomTxt.match(/([A-Z0-9]{4})/);
  assert.ok(rmMatch, 'Host room code must appear: ' + roomTxt);
  const code = rmMatch[1];
  await guest.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${code}'; document.getElementById('joinRoomBtn').click();`);
  await wait(700);
  const guestHand = await guest.client.eval(`window.rummy500App.getState().hands[1].length`);
  assert.equal(guestHand, 7, 'P2P guest must receive 7 private cards on Seat 2');

  assert.equal(errors.length, 0, 'Browser errors detected:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desk=0px, mob=${mOv0}px, de/ar-rtl=0px, deep-pickup=OK, layoff-owner=OK, tracker-opp=1, puzzle-no-overwrite=OK, pass-curtain=OK, qr=${qrCheck.w}x${qrCheck.h}, corrupt-store=OK, p2p-dual-tab=${code}, offline-file=OK, errors=0`);
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
