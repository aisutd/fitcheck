// Makes the one FitCheck test account and saves its sign-in to .fitcheck-private/test-account.json
// (git-ignored). Prints only the username. Run once: node scripts/make-test-account.cjs
// Not a test suite (test-all only runs test-*.cjs).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { emailFor } = require('../src/features/account/accountModel');
const root = path.join(__dirname, '..');
const out = path.join(root, '.fitcheck-private', 'test-account.json');
const env = Object.fromEntries(fs.readFileSync(path.join(root, 'services', 'privacy', '.env.local'), 'utf8').split(/\r?\n/)
  .filter((line) => line.includes('=') && !line.startsWith('#'))
  .map((line) => { const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^"|"$/g, '')]; }));
const url = env.EXPO_PUBLIC_SUPABASE_URL.replace(/\/$/, '');
const key = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
(async () => {
  if (fs.existsSync(out)) { console.log('Test account already saved:', JSON.parse(fs.readFileSync(out, 'utf8')).username); return; }
  const settings = await (await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })).json();
  if (!settings.mailer_autoconfirm) { console.log('Confirm email is still on in Supabase; no account made.'); process.exitCode = 1; return; }
  const username = 'fitcheck-test';
  const password = crypto.randomBytes(18).toString('base64url');
  const response = await fetch(`${url}/auth/v1/signup`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: emailFor(username), password, data: { username } }) });
  const body = await response.json();
  if (!response.ok || !body.access_token) { console.log('Sign-up failed:', response.status, body.error_code || body.msg || ''); process.exitCode = 1; return; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ username, password, id: body.user?.id }, null, 2));
  console.log('Made test account:', username);
})();
