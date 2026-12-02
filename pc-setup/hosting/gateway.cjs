// The only thing the public link can reach. Serves the built app and forwards a short list of AI
// requests to this PC. Listens on 127.0.0.1 only; cloudflared connects to it from this PC.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(process.env.GATEWAY_ROOT || path.join(__dirname, '../fitcheck-local/dist-web'));
const ACCESS = path.join(__dirname, 'access.json');
const PORT = Number(process.env.GATEWAY_PORT) || 8095;
const MB = 1024 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
// Anything not listed here is refused (deleting photos, dataset tools, ...).
// Image links: the recognition server only downloads public addresses (checked again on every redirect).
const ROUTES = [
  { port: 5050, method: 'POST', path: /^\/photos$/, limit: [40, 600], max: 4 * MB, total: 1500 },
  { port: 5070, method: 'POST', path: /^\/cutout$/, limit: [40, 600], max: 4 * MB },
  { port: 5050, method: 'POST', path: /^\/tag$/, limit: [40, 600], max: 4 * MB },
  { port: 5050, method: 'POST', path: /^\/photos\/import$/, limit: [15, 600], max: 4096, total: 500 },
  { port: 5050, method: 'GET', path: /^\/photos\/[0-9a-f]{32}\.(jpg|jpeg|png|gif|webp)$/, limit: [600, 600] },
  { port: 8001, method: 'POST', path: /^\/tryon$/, limit: [8, 600], queue: true },
  { port: 8001, method: 'GET', path: /^\/tryon\/[0-9a-f]{32}$/, limit: [600, 600], poll: true },
  { port: 8787, method: 'POST', path: /^\/api\/bias\/analyze$/, limit: [15, 600], max: 8 * MB, ownAddress: true },
  // Uses the owner's Groq key: short questions plus a list of closet names (no photos), with a limit for everyone together.
  { port: 5001, method: 'POST', path: /^\/api\/search-ai$/, limit: [10, 600], max: 40 * 1024, total: 500, hideErrors: true },
  // Uses the owner's SerpApi searches. The shopping server also stops at 30 new searches an hour.
  { port: 8789, method: 'GET', path: /^\/shopping$/, limit: [20, 600], query: true },
  // Sally's privacy backend. Each request carries the visitor's own Supabase sign-in, which it checks.
  { port: 8000, method: ['GET', 'POST', 'PATCH', 'DELETE'], path: /^\/(rest\/v1\/privacy_settings|security\/activity|privacy\/(photos(\/[\w-]{1,64}(\/preview)?)?|categories\/[A-Za-z]{1,20}|data|export))$/, limit: [150, 600], max: 9 * MB, query: true,
    pass: ['authorization', 'prefer', 'accept', 'range', 'range-unit'], expose: ['content-range', 'preference-applied', 'content-disposition'] },
  // Each account's own closet, quiz answers and saved photo of you, on the same backend (it checks the sign-in).
  { port: 8000, method: ['GET', 'POST'], path: /^\/account\/data$/, limit: [240, 600], max: 25 * MB, pass: ['authorization'] },
  { port: 8000, method: ['GET', 'POST', 'DELETE'], path: /^\/account\/photo$/, limit: [60, 600], max: 9 * MB, pass: ['authorization'] },
];
const OPEN = new Set(['/apple-touch-icon.png', '/logo192.png', '/logo512.png', '/favicon.ico']);

if (!fs.existsSync(ACCESS)) {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const code = Array.from({ length: 10 }, () => letters[crypto.randomInt(letters.length)]).join('');
  fs.writeFileSync(ACCESS, JSON.stringify({ code, secret: crypto.randomBytes(32).toString('hex') }, null, 2));
}
const { code: CODE, secret: SECRET, hostKey: HOST_KEY, apiKey: API_KEY = '', open: NO_CODE = false } = JSON.parse(fs.readFileSync(ACCESS, 'utf8'));
const SESSION = crypto.createHmac('sha256', SECRET).update(CODE).digest('hex');
const same = (a, b) => { const h = (v) => crypto.createHash('sha256').update(String(v)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

const windows = new Map();
function allowed(key, max, seconds) {
  const now = Date.now();
  const recent = (windows.get(key) || []).filter((time) => now - time < seconds * 1000);
  if (recent.length >= max) { windows.set(key, recent); return false; }
  recent.push(now); windows.set(key, recent); return true;
}
setInterval(() => { const now = Date.now(); for (const [key, times] of windows) if (now - times[times.length - 1] > 600000) windows.delete(key); }, 60000).unref();

// The permanent address is a Cloudflare Worker that signs each visit, so its host and visitor can be trusted.
function viaWorker(req) {
  if (req.fitcheckVisit !== undefined) return req.fitcheckVisit;
  const { 'x-fitcheck-host': host, 'x-fitcheck-ip': ip, 'x-fitcheck-time': time, 'x-fitcheck-signature': signature } = req.headers;
  const valid = HOST_KEY && host && signature && Math.abs(Date.now() - Number(time)) < 120000
    && same(signature, crypto.createHmac('sha256', HOST_KEY).update(`visit\n${host}\n${ip || ''}\n${time}`).digest('hex'));
  req.fitcheckVisit = valid ? { host, ip } : null;
  return req.fitcheckVisit;
}
const who = (req) => viaWorker(req)?.ip || req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
const hostOf = (req) => viaWorker(req)?.host || req.headers.host;
// Each browser gets its own signed visitor number, because a whole room can share one Wi-Fi address.
const mark = (id) => crypto.createHmac('sha256', SECRET).update(`visitor ${id}`).digest('hex').slice(0, 32);
function visitor(req) {
  const found = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('fitcheck_v='));
  const [id, signature] = (found ? found.slice(11) : '').split('.');
  return id && signature && same(signature, mark(id)) ? id : null;
}
function visitorCookie(req) {
  const id = crypto.randomBytes(12).toString('hex');
  return `fitcheck_v=${id}.${mark(id)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
}
const signedIn = (req) => NO_CODE || (req.headers.cookie || '').split(';').some((part) => { const [name, value] = part.trim().split('='); return name === 'fitcheck' && same(value, SESSION); });
const cookie = (req) => `fitcheck=${SESSION}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
function send(res, status, body, type = 'application/json', extra = {}) { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'private, no-store', ...extra }); res.end(body); }
const fail = (res, status, message) => send(res, status, JSON.stringify({ error: message, detail: message }));

const loginPage = (wrong) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex"><title>FitCheck</title><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="FitCheck"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF9F6;color:#1F3A2E;font-family:-apple-system,Segoe UI,sans-serif}form{width:min(340px,86vw);display:grid;gap:14px}h1{font:500 42px Georgia,serif;margin:0}p{margin:0;line-height:1.5}input,button{font-size:17px;padding:14px 16px;border-radius:14px;border:1px solid #C9C7BC;box-sizing:border-box;width:100%}button{background:#21402F;color:#fff;border:0;font-weight:700}.e{color:#8A2F22}</style></head><body><form method="post" action="/enter"><h1>fitcheck.</h1><p>Enter the access code to open the app.</p>${wrong ? `<p class="e" role="alert">${wrong}</p>` : ''}<input name="code" aria-label="Access code" autocapitalize="none" autocorrect="off" autocomplete="off" required><button>Open FitCheck</button></form></body></html>`;

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    if (Number(req.headers['content-length']) > max) { reject(new Error('large')); return; }
    req.on('data', (part) => { size += part.length; if (size > max) { reject(new Error('large')); req.destroy(); } else parts.push(part); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

const totals = new Map();

// Try-on waits in line: one picture at a time, and phones check back instead of holding a long connection
// (Cloudflare ends any request that takes more than about 100 seconds).
const jobs = new Map();
const line = [];
let running = null;
function nextJob() {
  if (running) return;
  running = line.shift() || null;
  if (!running) return;
  const job = running;
  job.state = 'running';
  let finished = false;
  const done = (status, type, data) => {
    if (finished) return;
    finished = true;
    Object.assign(job, { state: 'done', status, type, data, body: null, ended: Date.now() });
    running = null;
    nextJob();
  };
  const failed = () => done(502, 'application/json', JSON.stringify({ detail: 'Try-on isn’t available right now. Please try again in a moment.' }));
  const upstream = http.request({ host: '127.0.0.1', port: 8001, method: 'POST', path: '/tryon', timeout: 420000, headers: { 'Content-Length': job.body.length, 'Content-Type': job.contentType } }, (reply) => {
    const parts = [];
    reply.on('data', (part) => parts.push(part));
    reply.on('error', failed);
    reply.on('end', () => done(reply.statusCode, reply.headers['content-type'] || 'application/octet-stream', Buffer.concat(parts)));
  });
  upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
  upstream.on('error', failed);
  upstream.end(job.body);
}
setInterval(() => {
  for (const [id, job] of jobs) {
    // Someone who closed the app loses their place; finished pictures are kept for ten minutes.
    if (job.state === 'waiting' && Date.now() - job.seen > 90000) { line.splice(line.indexOf(job), 1); jobs.delete(id); }
    if (job.state === 'done' && Date.now() - job.ended > 600000) jobs.delete(id);
  }
}, 5000).unref();
function showJob(res, id, owner) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner) { fail(res, 404, 'That try-on expired. Please try again.'); return; }
  job.seen = Date.now();
  if (job.state === 'done') { send(res, job.status, job.data, job.type); return; }
  send(res, 202, JSON.stringify({ job: id, ahead: job.state === 'running' ? 0 : line.indexOf(job) + (running ? 1 : 0) }));
}
async function forward(req, res, pathname, search) {
  const match = pathname.match(/^\/svc\/(\d+)(\/.*)$/);
  const route = match && ROUTES.find((item) => item.port === Number(match[1]) && [].concat(item.method).includes(req.method) && item.path.test(match[2]));
  if (!route) { fail(res, 404, 'Not available.'); return; }
  // Browsers send Origin on uploads; only accept this site's own pages.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    let origin = '';
    try { origin = new URL(req.headers.origin).host; } catch { /* stays empty */ }
    if (origin !== hostOf(req)) { fail(res, 403, 'Not allowed.'); return; }
  }
  const id = visitor(req);
  if (!id) { fail(res, 401, 'Please reload FitCheck and try again.'); return; }
  const [most, seconds] = route.limit, name = `${route.port}${route.path}`;
  if (route.total && (totals.get(name) || 0) >= route.total) { fail(res, 429, 'FitCheck has reached its limit for now.'); return; }
  // One browser, then one shared Wi-Fi address, then everyone together.
  if (!allowed(`v ${id} ${name}`, most, seconds) || !allowed(`a ${who(req)} ${name}`, most * 30, seconds) || !allowed(`all ${name}`, most * 60, seconds)) { fail(res, 429, 'Too many requests. Please wait a few minutes.'); return; }
  if (route.query && search.length > 600) { fail(res, 400, 'That search is too long.'); return; }
  if (route.poll) { showJob(res, match[2].split('/').pop(), id); return; }
  if (route.queue && line.length >= 15) { fail(res, 429, 'The try-on line is full. Please try again in a few minutes.'); return; }
  let body;
  try { body = req.method !== 'GET' && req.method !== 'HEAD' ? await readBody(req, route.max || 12 * MB) : Buffer.alloc(0); }
  catch { if (!res.destroyed) fail(res, 413, 'That is too large.'); return; }
  if (route.queue) {
    const mine = [...jobs.values()].filter((job) => job.owner === id);
    if (mine.some((job) => job.state === 'running')) { fail(res, 429, 'Your last try-on is still being made. Please wait a moment.'); return; }
    if (line.length >= 15) { fail(res, 429, 'The try-on line is full. Please try again in a few minutes.'); return; }
    // A new request replaces this visitor's earlier ones.
    for (const job of mine) { if (job.state === 'waiting') line.splice(line.indexOf(job), 1); jobs.delete(job.id); }
    const job = { id: crypto.randomBytes(16).toString('hex'), owner: id, state: 'waiting', seen: Date.now(), body, contentType: req.headers['content-type'] || 'application/octet-stream' };
    jobs.set(job.id, job); line.push(job); nextJob();
    showJob(res, job.id, id);
    return;
  }
  if (route.total) totals.set(name, (totals.get(name) || 0) + 1);
  const headers = { 'Content-Length': body.length };
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
  for (const name of route.pass || []) if (req.headers[name]) headers[name] = req.headers[name];
  // Ashish's server counts requests per address, so each visitor keeps their own address on this PC.
  const digest = crypto.createHash('sha256').update(id).digest();
  const localAddress = route.ownAddress ? `127.${1 + digest[0] % 250}.${digest[1]}.${1 + digest[2] % 250}` : undefined;
  const upstream = http.request({ host: '127.0.0.1', port: route.port, method: req.method, path: route.query ? match[2] + search : match[2], headers, localAddress, timeout: 180000 }, (reply) => {
    const parts = [];
    reply.on('data', (part) => parts.push(part));
    reply.on('error', () => { if (!res.headersSent) fail(res, 502, 'The AI stopped. Please try again.'); });
    reply.on('end', () => {
      if (route.hideErrors && reply.statusCode >= 400) { fail(res, reply.statusCode, 'AI ideas aren’t available right now.'); return; }
      let data = Buffer.concat(parts);
      const type = reply.headers['content-type'] || 'application/octet-stream';
      if (route.port === 5050 && type.includes('json')) {
        const scheme = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        data = Buffer.from(data.toString('utf8').split('http://127.0.0.1:5050/photos/').join(`${scheme}://${hostOf(req)}/svc/5050/photos/`));
      }
      const extra = Object.fromEntries((route.expose || []).filter((name) => reply.headers[name]).map((name) => [name, reply.headers[name]]));
      if (!res.destroyed) send(res, reply.statusCode, data, type, extra);
    });
  });
  upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
  upstream.on('error', () => { if (!res.headersSent && !res.destroyed) fail(res, 502, 'The AI on this computer isn’t running.'); });
  upstream.end(body);
}

function serveApp(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { fail(res, 405, 'Not allowed.'); return; }
  let file = path.resolve(ROOT, '.' + pathname);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { fail(res, 403, 'Not allowed.'); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(pathname)) { fail(res, 404, 'Not found.'); return; }
    file = path.join(ROOT, 'index.html');
  }
  if (path.basename(file) === 'index.html') {
    // The home-screen icon opens with the code, because iPhones keep its sign-in apart from Safari's.
    const page = fs.readFileSync(file, 'utf8');
    send(res, 200, NO_CODE ? page : page.replace('href="/manifest.json"', `href="/manifest.json?k=${CODE}"`), TYPES['.html'], { 'Cache-Control': 'private, no-store', ...(visitor(req) ? {} : { 'Set-Cookie': visitorCookie(req) }) });
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

// Model API for the team, the same /health and /generate that Anna's try-on backend calls, with its own key.
// Jobs share the site's try-on line, so one GPU serves everyone in turn.
const apiJobs = (key) => [...jobs.values()].filter((job) => job.owner === key);
async function modelApi(req, res, pathname) {
  const given = String(req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (!API_KEY || !same(given, API_KEY)) {
    allowed(`apikey ${who(req)}`, 20, 600) ? fail(res, 401, 'Unauthorized') : fail(res, 429, 'Too many tries. Please wait a few minutes.');
    return;
  }
  if (pathname === '/api/health' && req.method === 'GET') {
    const up = await new Promise((resolve) => { const check = http.get({ host: '127.0.0.1', port: 8002, path: '/health', timeout: 5000 }, (reply) => { reply.resume(); resolve(reply.statusCode === 200); }); check.on('error', () => resolve(false)); check.on('timeout', () => { check.destroy(); resolve(false); }); });
    send(res, up ? 200 : 503, JSON.stringify({ status: up ? 'healthy' : 'unavailable', model_loaded: up, waiting: line.length + (running ? 1 : 0) }));
    return;
  }
  const job = pathname.match(/^\/api\/jobs\/([0-9a-f]{32})$/);
  if (job && req.method === 'GET') { showJob(res, job[1], 'api'); return; }
  if (pathname !== '/api/generate' || req.method !== 'POST') { fail(res, 404, 'Not found'); return; }
  if (!allowed('apikey generate', 40, 3600)) { fail(res, 429, 'This key has reached 40 pictures this hour.'); return; }
  if (line.length >= 15) { fail(res, 429, 'The try-on line is full. Please try again in a few minutes.'); return; }
  if (apiJobs('api').filter((item) => item.state !== 'done').length >= 3) { fail(res, 429, 'This key already has 3 pictures in progress.'); return; }
  let body;
  try { body = await readBody(req, 20 * MB); } catch { if (!res.destroyed) fail(res, 413, 'Those photos are too large.'); return; }
  const item = { id: crypto.randomBytes(16).toString('hex'), owner: 'api', state: 'waiting', seen: Date.now(), body, contentType: req.headers['content-type'] || 'application/octet-stream' };
  jobs.set(item.id, item); line.push(item); nextJob();
  // Answer with the picture when it is ready in time; Cloudflare ends requests after about 100 seconds.
  const started = Date.now();
  while (item.state !== 'done' && Date.now() - started < 92000 && !res.destroyed) { item.seen = Date.now(); await new Promise((resolve) => setTimeout(resolve, 1000)); }
  if (res.destroyed) return;
  if (item.state === 'done') { send(res, item.status, item.data, item.type); return; }
  send(res, 202, JSON.stringify({ job: item.id, status_url: `/api/jobs/${item.id}`, ahead: item.state === 'running' ? 0 : line.indexOf(item) + (running ? 1 : 0),
    detail: 'Still in line. GET status_url with the same key at least once a minute until it returns the image.' }));
}

async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let url, pathname;
  try { url = new URL(req.url, 'http://localhost'); pathname = decodeURIComponent(url.pathname); } catch { fail(res, 400, 'Bad request.'); return; }
  if (pathname.includes('\0')) { fail(res, 400, 'Bad request.'); return; }
  if (pathname.startsWith('/api/')) { await modelApi(req, res, pathname); return; }
  if (pathname === '/robots.txt') { send(res, 200, 'User-agent: *\nDisallow: /\n', 'text/plain'); return; }
  if (OPEN.has(pathname)) { serveApp(req, res, pathname); return; }

  const key = url.searchParams.get('k');
  if (NO_CODE && key !== null) { res.writeHead(303, { Location: /^\/[\w-]*$/.test(pathname) ? pathname : '/' }); res.end(); return; }
  if (!NO_CODE && key !== null || (!NO_CODE && pathname === '/enter' && req.method === 'POST')) {
    if (!allowed(`enter ${who(req)}`, 30, 600)) { send(res, 429, loginPage('Too many tries. Please wait a few minutes.'), TYPES['.html']); return; }
    let given = key;
    if (given === null) { try { given = new URLSearchParams((await readBody(req, 2048)).toString()).get('code'); } catch { given = ''; } }
    if (!same(String(given || '').trim().toLowerCase(), CODE)) { send(res, 401, loginPage('That code isn’t right.'), TYPES['.html']); return; }
    if (pathname === '/manifest.json') {
      const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
      send(res, 200, JSON.stringify({ ...manifest, start_url: `/?k=${CODE}` })); return;
    }
    const next = pathname === '/enter' || !/^\/[\w-]*$/.test(pathname) ? '/' : pathname;
    res.writeHead(303, { Location: next, 'Set-Cookie': cookie(req), 'Cache-Control': 'private, no-store' }); res.end(); return;
  }
  if (!signedIn(req)) {
    if (pathname.startsWith('/svc/') || path.extname(pathname)) fail(res, 401, 'Open FitCheck with the access code first.');
    else send(res, 401, loginPage(''), TYPES['.html']);
    return;
  }
  if (pathname.startsWith('/svc/')) await forward(req, res, pathname, url.search);
  else serveApp(req, res, pathname);
}

module.exports = { PORT, CODE, HOST_KEY, NO_CODE };
http.createServer((req, res) => { handle(req, res).catch((error) => { console.error(error.message); if (!res.headersSent) fail(res, 500, 'Something went wrong.'); else res.destroy(); }); })
  .listen(PORT, '127.0.0.1', () => console.log(`Gateway ready on 127.0.0.1:${PORT}`));
