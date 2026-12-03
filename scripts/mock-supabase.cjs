/* global __dirname */
// A stand-in for FitCheck's Supabase project, for testing accounts on this PC without touching the real one.
// It answers the calls the app and services/privacy make, in Supabase's own formats:
//   /auth/v1/settings, /auth/v1/signup, /auth/v1/token (password and refresh_token), /auth/v1/user, /auth/v1/logout
//   /rest/v1/privacy_settings (select, upsert, update, delete), with "only your own row" rules like the real table.
// MOCK_CONFIRM_EMAIL=on behaves like the dashboard's "Confirm email" switch turned on (sign-up gives no session).
// POST /__confirm-email/on or /off flips that switch while running, like saving it in the dashboard.
// Optional: MOCK_SEED_FILE=<json with username and password> creates that account first.
//           MOCK_APP_ROOT=<exported web build> and MOCK_APP_PORT serve the app too.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.MOCK_PORT || 54321);
let CONFIRM = process.env.MOCK_CONFIRM_EMAIL === 'on';
const DOMAIN = 'users.tryfitcheck.pages.dev';
const users = new Map();      // email -> { user, password }
const sessions = new Map();   // refresh token -> user id
const rows = new Map();       // user id -> privacy_settings row
const log = (...parts) => process.env.MOCK_QUIET ? null : console.log(new Date().toISOString().slice(11, 19), ...parts);

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function accessToken(user, seconds = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: 'authenticated', exp: now + seconds, iat: now, iss: `http://127.0.0.1:${PORT}/auth/v1`, sub: user.id, email: user.email,
    role: 'authenticated', aal: 'aal1', session_id: crypto.randomUUID(), is_anonymous: Boolean(user.is_anonymous), user_metadata: user.user_metadata, app_metadata: user.app_metadata };
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.${crypto.randomBytes(32).toString('base64url')}`;
}
function claimsOf(header) {
  const token = /^Bearer (.+)$/.exec(header || '')?.[1];
  if (!token) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return claims.exp > Date.now() / 1000 && [...users.values()].some((entry) => entry.user.id === claims.sub) ? claims : null;
  } catch { return null; }
}
function session(user) {
  const refresh = crypto.randomBytes(12).toString('hex');
  sessions.set(refresh, user.id);
  user.last_sign_in_at = new Date().toISOString();
  return { access_token: accessToken(user), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: refresh, user };
}
function makeUser(email, password, data = {}, anonymous = false) {
  const id = crypto.randomUUID(), now = new Date().toISOString();
  const confirmed = anonymous || !CONFIRM ? now : null;
  const user = { id, aud: 'authenticated', role: 'authenticated', email: anonymous ? '' : email, email_confirmed_at: confirmed, phone: '', confirmed_at: confirmed,
    confirmation_sent_at: confirmed ? undefined : now, last_sign_in_at: null,
    app_metadata: anonymous ? {} : { provider: 'email', providers: ['email'] },
    user_metadata: anonymous ? {} : { ...data, email, email_verified: !CONFIRM, phone_verified: false, sub: id },
    identities: anonymous ? [] : [{ identity_id: crypto.randomUUID(), id, user_id: id, identity_data: { email, email_verified: false, phone_verified: false, sub: id }, provider: 'email', last_sign_in_at: now, created_at: now, updated_at: now, email }],
    created_at: now, updated_at: now, is_anonymous: anonymous };
  users.set(anonymous ? `anon-${id}` : email, { user, password });
  return user;
}

// Supabase Auth's error format: { code, error_code, msg }.
const authError = (res, status, code, msg) => json(res, status, { code: status, error_code: code, msg });
function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function auth(req, res, url, body) {
  const route = url.pathname.slice('/auth/v1'.length);
  if (route === '/settings' && req.method === 'GET') {
    return json(res, 200, { external: { email: true, anonymous_users: true, phone: false }, disable_signup: false, mailer_autoconfirm: !CONFIRM, phone_autoconfirm: false, sms_provider: '', saml_enabled: false });
  }
  if (route === '/signup' && req.method === 'POST') {
    if (!body.email) { const user = makeUser('', '', {}, true); return json(res, 200, session(user)); }
    const email = String(body.email).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return authError(res, 400, 'email_address_invalid', `Email address "${email}" is invalid`);
    if (String(body.password || '').length < 6) return authError(res, 422, 'weak_password', 'Password should be at least 6 characters.');
    const existing = users.get(email);
    if (existing) {
      // With Confirm email on, Supabase hides who signed up: a user with no identities and no session.
      if (CONFIRM) return json(res, 200, { ...existing.user, id: crypto.randomUUID(), identities: [] });
      return authError(res, 422, 'user_already_exists', 'User already registered');
    }
    const user = makeUser(email, String(body.password), body.data || {});
    log('signup', email.replace(`@${DOMAIN}`, ''), CONFIRM ? '(waiting for email confirmation)' : '');
    return json(res, 200, CONFIRM ? user : session(user));
  }
  if (route === '/token' && req.method === 'POST') {
    const grant = url.searchParams.get('grant_type');
    if (grant === 'password') {
      const entry = users.get(String(body.email || '').trim().toLowerCase());
      if (!entry || entry.password !== body.password) return authError(res, 400, 'invalid_credentials', 'Invalid login credentials');
      if (!entry.user.email_confirmed_at) return authError(res, 400, 'email_not_confirmed', 'Email not confirmed');
      log('log in', entry.user.email.replace(`@${DOMAIN}`, ''));
      return json(res, 200, session(entry.user));
    }
    if (grant === 'refresh_token') {
      const id = sessions.get(body.refresh_token);
      const entry = [...users.values()].find((item) => item.user.id === id);
      if (!entry) return authError(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      sessions.delete(body.refresh_token);
      return json(res, 200, session(entry.user));
    }
    return authError(res, 400, 'validation_failed', 'Unsupported grant type');
  }
  if (route === '/user' && req.method === 'GET') {
    if (!req.headers.apikey) return json(res, 401, { message: 'No API key found in request' });
    const claims = claimsOf(req.headers.authorization);
    if (!claims) return authError(res, 403, 'bad_jwt', 'invalid JWT: unable to parse or verify signature');
    return json(res, 200, [...users.values()].find((entry) => entry.user.id === claims.sub).user);
  }
  if (route === '/logout' && req.method === 'POST') { res.writeHead(204); return res.end(); }
  return authError(res, 404, 'not_found', 'Not found');
}

// A small PostgREST for one table. Rows are only visible to and changeable by their owner.
const DEFAULTS = { closet_visibility: 'Private', ai_training_consent: false, ai_training_consent_updated_at: null, photo_retention: null, saved_memory: null };
function rest(req, res, url, body) {
  if (url.pathname !== '/rest/v1/privacy_settings') return json(res, 404, { code: 'PGRST205', message: 'Could not find the table' });
  if (!req.headers.apikey) return json(res, 401, { message: 'No API key found in request' });
  const claims = claimsOf(req.headers.authorization);
  const filters = [...url.searchParams].filter(([key]) => !['select', 'on_conflict', 'limit', 'order', 'columns'].includes(key));
  const matches = (row) => filters.every(([key, value]) => value.startsWith('eq.') && String(row[key]) === value.slice(3));
  const mine = () => [...rows.values()].filter((row) => claims && row.user_id === claims.sub && matches(row));
  const prefer = String(req.headers.prefer || '');
  const select = url.searchParams.get('select');
  const shape = (list) => list.map((row) => !select || select === '*' ? row : Object.fromEntries(select.split(',').map((key) => [key.trim(), row[key.trim()]])));
  const answer = (status, list) => {
    if (String(req.headers.accept || '').includes('vnd.pgrst.object')) {
      if (list.length !== 1) return json(res, 406, { code: 'PGRST116', details: `The result contains ${list.length} rows`, hint: null, message: 'JSON object requested, multiple (or no) rows returned' });
      return json(res, status, shape(list)[0]);
    }
    return json(res, status, shape(list), { 'Content-Range': `0-${Math.max(0, list.length - 1)}/*` });
  };
  const returning = req.method === 'GET' || prefer.includes('return=representation');
  if (req.method === 'GET') return answer(200, mine());
  if (req.method === 'POST') {
    const created = [];
    for (const item of [].concat(body)) {
      if (!claims || item.user_id !== claims.sub) return json(res, 403, { code: '42501', details: null, hint: null, message: 'new row violates row-level security policy for table "privacy_settings"' });
      if (rows.has(item.user_id)) {
        if (prefer.includes('resolution=ignore-duplicates')) continue;
        if (prefer.includes('resolution=merge-duplicates')) { Object.assign(rows.get(item.user_id), item); created.push(rows.get(item.user_id)); continue; }
        return json(res, 409, { code: '23505', message: 'duplicate key value violates unique constraint "privacy_settings_pkey"' });
      }
      const row = { ...DEFAULTS, ...item, created_at: new Date().toISOString() };
      rows.set(item.user_id, row); created.push(row);
    }
    if (!returning) { res.writeHead(201); return res.end(); }
    return answer(201, created);
  }
  if (req.method === 'PATCH') {
    const changed = mine();
    for (const row of changed) Object.assign(row, body, { user_id: row.user_id });
    if (!returning) { res.writeHead(204); return res.end(); }
    return answer(200, changed);
  }
  if (req.method === 'DELETE') {
    const removed = mine();
    for (const row of removed) rows.delete(row.user_id);
    if (!returning) { res.writeHead(204); return res.end(); }
    return answer(200, removed);
  }
  return json(res, 405, { message: 'Method not allowed' });
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'apikey,authorization,content-type,prefer,accept,range,range-unit,x-client-info,x-supabase-api-version,accept-profile,content-profile',
  'Access-Control-Expose-Headers': 'content-range,content-profile,preference-applied' };
http.createServer((req, res) => {
  for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  let text = '';
  req.on('data', (chunk) => { text += chunk; if (text.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { json(res, 400, { message: 'Invalid JSON' }); return; }
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    try {
      const flip = /^\/__confirm-email\/(on|off)$/.exec(url.pathname);
      if (flip && req.method === 'POST') { CONFIRM = flip[1] === 'on'; log('Confirm email is now', flip[1]); return void json(res, 200, { confirm_email: CONFIRM }); }
      if (url.pathname.startsWith('/auth/v1/')) return void auth(req, res, url, body);
      if (url.pathname.startsWith('/rest/v1/')) return void rest(req, res, url, body);
      json(res, 404, { message: 'Not found' });
    } catch (error) { json(res, 500, { message: error.message }); }
  });
}).listen(PORT, '127.0.0.1', () => {
  if (process.env.MOCK_SEED_FILE) {
    const { username, password } = JSON.parse(fs.readFileSync(process.env.MOCK_SEED_FILE, 'utf8'));
    const user = makeUser(`${username}@${DOMAIN}`, password, { username });
    if (CONFIRM) { user.email_confirmed_at = user.confirmed_at = new Date().toISOString(); }
  }
  console.log(`Stand-in Supabase on http://127.0.0.1:${PORT} (Confirm email ${CONFIRM ? 'on' : 'off'})`);
});

// Optionally serve an exported web build, with the same "every path is the app" rule as the real host.
if (process.env.MOCK_APP_ROOT) {
  const root = path.resolve(process.env.MOCK_APP_ROOT);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  http.createServer((req, res) => {
    let file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  }).listen(Number(process.env.MOCK_APP_PORT || 8099), '127.0.0.1', () => console.log(`App on http://localhost:${process.env.MOCK_APP_PORT || 8099}`));
}
