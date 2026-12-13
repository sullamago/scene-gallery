// 用 Edge/Chrome 的 DevTools 协议截图：可控延时 + 能拿到控制台错误
// 用法: node tools/shot.mjs <url> <outfile> [waitMs]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const URL_ = process.argv[2];
const OUT = process.argv[3];
const WAIT = Number(process.argv[4] || 18000);
const PORT = 9333 + Math.floor(Math.random() * 200);
const PROFILE = `C:/Users/su204/AppData/Local/Temp/edge_p_${PORT}`;

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const proc = spawn(EDGE, [
  '--headless=new',
  '--disable-gpu',
  '--enable-unsafe-swiftshader',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--hide-scrollbars',
  `--window-size=${process.env.SHOT_WINDOW || '1440,810'}`,
  `--user-data-dir=${PROFILE}`,
  `--remote-debugging-port=${PORT}`,
  URL_
], { stdio: 'ignore' });

function kill() {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

const hardStop = setTimeout(() => {
  console.error('超时，强制结束');
  kill();
  process.exit(2);
}, WAIT + 60000);

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  throw new Error('连不上调试端口');
}

const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error('websocket 连接失败'));
});

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    console.log('[console]', msg.params.type, args);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    console.log('[exception]', d.text, d.exception?.description || '');
  }
  if (msg.method === 'Log.entryAdded') {
    console.log('[log]', msg.params.entry.level, msg.params.entry.text);
  }
};

function send(method, params = {}) {
  const mid = ++id;
  return new Promise((res) => {
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

// 等页面把模型加载、动画跑起来
await sleep(WAIT);

// 可选：先求值一段 JS，用于诊断
const expr = process.argv[5];
if (expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  console.log('[eval]', JSON.stringify(r.result?.result?.value ?? r.result, null, 1).slice(0, 900));
}

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
if (!shot.result?.data) {
  console.error('截图失败', JSON.stringify(shot).slice(0, 300));
  kill();
  process.exit(3);
}
writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
console.log('saved', OUT);

clearTimeout(hardStop);
kill();
process.exit(0);
