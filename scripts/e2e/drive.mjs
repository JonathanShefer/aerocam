// Usage: python3 scripts/e2e/make_video.py (in an output dir) then
// node --experimental-websocket scripts/e2e/drive.mjs <that dir>. Needs `npm run dev` on :5173.
// Drives a headless Chrome (isolated profile, fake camera from rider.y4m) through Phase 4 via CDP.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const dir = process.argv[2];
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--user-data-dir=${dir}/profile`, '--remote-debugging-port=9333', '--no-first-run',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-video-capture=${dir}/rider.y4m`, '--window-size=1500,950', '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); if (targets.some((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const logs = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.consoleAPICalled') logs.push(`[${msg.params.type}] ` + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  if (msg.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + JSON.stringify(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const key = (k) => evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {key: '${k}'})), true`);
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${dir}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const state = (label) => evaluate(`(() => {
  const q = (s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\\s+/g, ' ').trim());
  return { label: ${JSON.stringify(label)}, t: Math.round((performance.now() - (window.__t0 ?? 0)) / 100) / 10,
    hud: q('.hud-stat'), paused: q('.hud-paused'), note: q('.hud-note'), area: q('.mp-section')[0], target: q('.mp-section')[1], steps: q('.step'), countdown: q('.countdown') };
})()`);

await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: 'http://localhost:5173/' });
const t0 = Date.now();
const at = async (s) => { const wait = t0 + s * 1000 - Date.now(); if (wait > 0) await sleep(wait); };
const report = [];
await at(3); await evaluate('window.__t0 = performance.now() - 3000'); report.push(await state('loaded')); await key('b');
await at(17); report.push(await state('after background'));
await at(21); report.push(await state('rider on')); await key('t');
await at(33); report.push(await state('recording')); await shot('recording');
await at(42.5); report.push(await state('pending save'));
await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Save')?.click(), true`);
await at(44.5); report.push(await state('green')); await shot('green');
await at(50.5); report.push(await state('yellow')); await shot('yellow');
await at(58.5); report.push(await state('red')); await shot('red');
await at(64); report.push(await state('empty → paused')); await shot('paused');
// Compare needs two positions: record another in the next loop is too long; open settings drawer instead.
await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Settings'))?.click(), true`);
await sleep(500); await shot('settings');
const dbCount = await evaluate(`new Promise((res) => { const r = indexedDB.open('aerocam'); r.onsuccess = () => { const tx = r.result.transaction('positions'); const g = tx.objectStore('positions').getAll(); g.onsuccess = () => res(g.result.map((p) => ({ name: p.name, areaPx: p.areaPx, areaM2: p.areaM2, mpp: p.metersPerPixel, frames: p.mask.length, snapshot: p.snapshot?.size ?? null, center: p.markerCenter }))); }; })`);
writeFileSync(`${dir}/report.json`, JSON.stringify({ report, dbCount, logs }, null, 1));
ws.close(); chrome.kill();
console.log('done');
