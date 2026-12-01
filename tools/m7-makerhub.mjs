// M7: use MapSmith through the MakerHub agent window like a person would, and record it.
//   node tools/m7-makerhub.mjs [--engine cursor|claude] [--hub http://127.0.0.1:8770]
// Needs MakerHub running (npm start in the MakerHub folder) with the MapSmith plugin attached.
// Types each request into the agent window, waits for the reply, and answers approval cards:
//   free MapSmith tool -> "이 대화에서 계속 허락"; file change -> 거절 (not asked for); paid or other plugin -> stop.
// Output: media/m7/makerhub.webm (whole session), media/m7/log.json (messages, approvals, timings, final replies), shots.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const HUB = opt('--hub', 'http://127.0.0.1:8770');
const ENGINE = opt('--engine', 'cursor');
const OUT = 'media/m7';
fs.mkdirSync(OUT, { recursive: true });
const W = 1600, H = 900;

const STEPS = [
  { cap: '1/4 지금 맵 보기', text: 'Bonkfire 칼데라 맵을 MapSmith로 다듬으려고 해. MapSmith 플러그인으로 scenes/caldera.scene.json을 hero 각도로 그려서 보여 주고, 맵 모양 검사 결과도 알려 줘.' },
  { cap: '2/4 다리 폭 줄이기', text: '다리를 더 아슬아슬하게 폭 2.4 m로 줄여 보고, play 각도 그림과 검사 결과를 같이 보여 줘.' },
  { cap: '3/4 검사 실패 고치기 + 나무 늘리기', text: '검사에서 실패한 게 있으면 통과하는 가장 좁은 폭으로 다시 맞추고, 바깥 탄 나무를 60그루로 늘려 줘. 바뀐 장면을 hero 각도로 보여 주고 검사해 줘.' },
  { cap: '4/4 게임에 넣을 묶음으로 굽기', text: '좋아, 이 장면을 게임에 넣을 묶음으로 구워 줘. 그리기 호출, 삼각형, 콜리전 판정 숫자를 알려 줘.' },
];

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
const page = await ctx.newPage();
// recorder: screenshots -> the ffmpeg that Playwright downloaded (VP9 webm), real time
const ff = [process.env.MAPSMITH_FFMPEG, ...['1013', '1011', '1010'].map((v) => `D:/C_Drive_Junctions/ms_playwright/ffmpeg-${v}/ffmpeg-win64.exe`)].find((p) => p && fs.existsSync(p));
if (!ff) throw new Error('ffmpeg를 찾지 못했습니다. MAPSMITH_FFMPEG에 경로를 주세요.');
const FPS = 8;
const enc = spawn(ff, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-b:v', '2M', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', path.join(OUT, 'makerhub.webm')], { stdio: ['pipe', 'inherit', 'inherit'] });
let rec = true, frames = 0, lastFrame = null;
const t0v = Date.now();
const grab = (async () => {
  let last = null;
  while (rec) {
    const s = await page.screenshot({ type: 'jpeg', quality: 80, timeout: 8000 }).catch(() => last);
    if (s) lastFrame = s;
    const due = Math.floor(((Date.now() - t0v) / 1000) * FPS);
    while (frames < due) { if (last || s) enc.stdin.write(last || s); frames++; }
    last = s;
  }
})();
const t0 = Date.now();
const log = { hub: HUB, engine: ENGINE, started: new Date().toISOString(), steps: [], approvals: [], stopped: null };
const sec = () => +((Date.now() - t0) / 1000).toFixed(1);
const say = (m) => console.log(`[${sec()}s] ${m}`);

async function caption(text) {
  await page.evaluate((t) => {
    let el = document.getElementById('m7-cap');
    if (!el) { el = document.createElement('div'); el.id = 'm7-cap'; el.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:99999;background:#000c;color:#ffe9a8;font:600 18px "Malgun Gothic",sans-serif;padding:6px 16px;border-radius:8px;pointer-events:none'; document.body.append(el); }
    el.textContent = t;
  }, text);
}

await page.goto(HUB);
await page.waitForSelector('#ag-input', { timeout: 30000 });
if (await page.locator('#ag-log').isHidden()) await page.keyboard.press('Control+l');
await page.selectOption('#ag-engine', ENGINE);
await page.waitForTimeout(500);
await page.click('#ag-new');
await page.waitForTimeout(1000);
await caption(`MakerHub 에이전트 창 · ${ENGINE === 'cursor' ? 'Cursor Agent' : 'Claude Code'} · MapSmith 플러그인`);
await page.waitForTimeout(2000);

const handled = new Set();
async function answerCards() {
  const cards = page.locator('.ag-approval');
  const n = await cards.count();
  for (let i = 0; i < n; i++) {
    const c = cards.nth(i);
    const status = (await c.locator('.ag-status').textContent().catch(() => '')) || '';
    if (status.trim()) continue;
    const head = (await c.locator('.ag-ap-head').innerText()).replace(/\s+/g, ' ');
    const key = `${i}:${head}`;
    if (handled.has(key)) continue;
    handled.add(key);
    // cards the hub settles by itself (a tool already allowed for this conversation) hide their buttons
    if (!(await c.locator('button').first().isVisible().catch(() => false))) { log.approvals.push({ at: sec(), head, decision: 'auto (no buttons)' }); continue; }
    const paid = await c.evaluate((e) => e.classList.contains('paid'));
    const keep = c.locator('button', { hasText: '이 대화에서 계속 허락' });
    const isPlugin = /실행하려고 합니다/.test(head);
    const body = ((await c.locator('pre').first().innerText().catch(() => '')) || '').slice(0, 600);
    if (isPlugin && /MapSmith/i.test(head) && !paid && (await keep.count())) {
      await caption(`승인 카드: ${head.replace('승인 필요 ', '')} → 무료 MapSmith 도구라 "계속 허락"`);
      await page.waitForTimeout(1500);
      await keep.click({ timeout: 5000 }).catch((e) => say(`누르기 실패: ${e.message.split(String.fromCharCode(10))[0]}`));
      log.approvals.push({ at: sec(), head, decision: 'allow-keep', input: body });
      say(`승인(계속): ${head}`);
    } else if (!isPlugin) {
      await caption(`승인 카드: ${head.replace('승인 필요 ', '')} → 요청하지 않은 파일 변경이라 거절`);
      await page.waitForTimeout(1500);
      await c.locator('button', { hasText: '거절' }).click({ timeout: 5000 }).catch((e) => say(`누르기 실패: ${e.message.split(String.fromCharCode(10))[0]}`));
      log.approvals.push({ at: sec(), head, decision: 'deny-file', input: body });
      say(`거절(파일): ${head}`);
    } else {
      log.approvals.push({ at: sec(), head, decision: 'stopped', paid, input: body });
      log.stopped = `손대지 않은 승인 카드: ${head}`;
      await caption('유료이거나 다른 플러그인 승인 카드라 멈춥니다 (사람이 결정)');
      say(`멈춤: ${head}`);
      return 'stop';
    }
  }
  return 'ok';
}

const running = () => page.evaluate(() => !document.getElementById('ag-busy')?.hidden);
for (const [k, s] of STEPS.entries()) {
  await caption(s.cap);
  const ts = Date.now();
  await page.click('#ag-input');
  await page.keyboard.type(s.text, { delay: 18 });
  await page.waitForTimeout(600);
  await page.click('#ag-send');
  say(`보냄 ${s.cap}`);
  await page.waitForTimeout(3000);
  let stop = false;
  const until = Date.now() + 12 * 60 * 1000;
  while (Date.now() < until) {
    if ((await answerCards()) === 'stop') { stop = true; break; }
    if (!(await running())) { await page.waitForTimeout(1500); if (!(await running()) && (await answerCards()) === 'ok') break; }
    await page.waitForTimeout(1000);
  }
  await page.evaluate(() => { const l = document.getElementById('ag-log'); if (l) l.scrollTop = l.scrollHeight; });
  await page.waitForTimeout(2500);
  if (lastFrame) fs.writeFileSync(path.join(OUT, `step${k + 1}.jpg`), lastFrame); // the recorder's latest frame (a second screenshot call at the same time can hang)
  const logText = await page.locator('#ag-log').innerText();
  log.steps.push({ step: k + 1, cap: s.cap, text: s.text, seconds: +((Date.now() - ts) / 1000).toFixed(1), timedOut: Date.now() >= until, logTail: logText.slice(-2500) });
  say(`끝 ${s.cap} (${log.steps.at(-1).seconds}s)`);
  if (stop) break;
}
await caption(log.stopped ? '멈췄습니다 — 사람이 볼 승인 카드가 남아 있습니다' : '끝 — 대화로 고치고, 검사하고, 구웠습니다');
await page.waitForTimeout(3000);
log.fullLog = await page.locator('#ag-log').innerText();
log.totalSec = sec();
rec = false;
await grab;
enc.stdin.end();
await new Promise((r) => enc.on('close', r));
await ctx.close();
await browser.close();
fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 2));
say(`녹화 ${path.join(OUT, 'makerhub.webm')} · 전체 ${log.totalSec}s`);
