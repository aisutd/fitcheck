// Starts whatever isn't running yet (recognition, background removal, try-on, fairness, and AI search and shopping if they have keys), the gateway, and, with --public,
// a Cloudflare quick tunnel. The current link is written to public-link.txt.
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const BASE = path.resolve(__dirname, '..');
const LINK = path.join(__dirname, 'public-link.txt');
const CLOUDFLARED = 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe';
const PERMANENT = path.join(__dirname, 'permanent-link.txt');
const children = [];
let stopping = false;
// These two start only when their private key file is filled in.
const KEYS = { search: ['fitcheck-local/services/search/.env.local', /^GROQ_API_KEY=[ \t]*\S+/m], shopping: ['fitcheck-local/server/.env.local', /^SERPAPI_KEY=[ \t]*\S+/m],
  privacy: ['fitcheck-local/services/privacy/.env.local', /^EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=[ \t]*\S+/m] };
const hasKey = (name) => { try { return KEYS[name][1].test(fs.readFileSync(path.join(BASE, KEYS[name][0]), 'utf8')); } catch { return false; } };

const listening = (port) => new Promise((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port });
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  try { fs.unlinkSync(LINK); } catch { /* nothing to remove */ }
  process.exit();
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);

// Tells the permanent address where this PC is now. Retries until Cloudflare confirms it.
let current = 0;
async function report(key, origin) {
  if (!key || !fs.existsSync(PERMANENT)) return;
  const turn = ++current;
  const permanent = new URL(fs.readFileSync(PERMANENT, 'utf8').trim()).origin;
  while (turn === current && !stopping) {
    const body = JSON.stringify({ origin, time: Date.now() });
    const signature = crypto.createHmac('sha256', key).update(`tunnel\n${body}`).digest('hex');
    try {
      const reply = await fetch(`${permanent}/__tunnel`, { method: 'POST', body, headers: { 'x-fitcheck-signature': signature }, signal: AbortSignal.timeout(15000) });
      if (reply.ok) { console.log(`Permanent address ready: ${permanent}`); return; }
      console.log(`Permanent address refused the update (${reply.status}); trying again.`);
    } catch (error) { console.log(`Permanent address not reachable (${error.message}); trying again.`); }
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
}

function tunnel(code, key) {
  // Plain quick tunnel: no account, no login, nothing changed at Cloudflare.
  const child = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${Number(process.env.GATEWAY_PORT) || 8095}`], { windowsHide: true });
  children.push(child);
  let shown = false, text = '';
  const read = (data) => {
    const part = data.toString();
    for (const line of part.split('\n')) if (/ERR|Registered tunnel/.test(line)) console.log(line.trim().slice(0, 200));
    if (shown) return;
    text = (text + part).slice(-8000);
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (!match || match[0].includes('//api.')) return;
    shown = true;
    fs.writeFileSync(LINK, code ? `${match[0]}/?k=${code}\n` : `${match[0]}/\n`);
    void report(key, match[0]);
    console.log(`Public site: ${match[0]}  (saved in hosting/public-link.txt)`);
  };
  child.stdout.on('data', read); child.stderr.on('data', read);
  child.on('exit', (exit) => {
    if (stopping) return;
    try { fs.unlinkSync(LINK); } catch { /* nothing to remove */ }
    console.log(`Tunnel stopped (${exit}). Opening a new one in 10 seconds; the link will change.`);
    setTimeout(() => tunnel(code, key), 10000);
  });
}

(async () => {
  const { configurations } = JSON.parse(fs.readFileSync(path.join(BASE, '.claude/launch.json'), 'utf8'));
  const PORT = Number(process.env.GATEWAY_PORT) || 8095;
  if (await listening(PORT)) { console.log('FitCheck hosting is already running.'); process.exit(1); }
  const started = new Map();
  async function check(first) {
    for (const name of ['recognition', 'cutout', 'tryon', 'fairness', ...Object.keys(KEYS).filter(hasKey)]) {
      const item = configurations.find((entry) => entry.name === name);
      if (await listening(item.port)) { if (first) console.log(`${name}: already running`); continue; }
      const last = started.get(name);
      // Give a new server three minutes to load, and don't start a second copy beside it.
      if (last && (last.child.exitCode === null || Date.now() - last.time < 30000) && Date.now() - last.time < 180000) continue;
      if (last && last.child.exitCode === null) spawnSync('taskkill', ['/PID', String(last.child.pid), '/T', '/F']);
      const command = item.runtimeExecutable.includes('/') || item.runtimeExecutable.includes('\\') ? path.resolve(BASE, item.runtimeExecutable) : item.runtimeExecutable;
      const child = spawn(command, item.runtimeArgs, { cwd: BASE, windowsHide: true, stdio: 'ignore' });
      child.on('error', (error) => console.log(`${name}: ${error.message}`));
      children.push(child); started.set(name, { child, time: Date.now() });
      console.log(`${name}: starting (models can take a minute)`);
    }
  }
  await check(true);
  (async function watch() { for (;;) { await new Promise((resolve) => setTimeout(resolve, 15000)); if (!stopping) await check(false); } })();
  const { CODE, HOST_KEY, NO_CODE } = require('./gateway.cjs');
  if (process.argv.includes('--public')) tunnel(NO_CODE ? '' : CODE, HOST_KEY);
})();
