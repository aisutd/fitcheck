// FitCheck accounts use a username. Supabase sign-in needs an email address, so each username
// maps to an address on FitCheck's own site name that is never emailed.
const DOMAIN = 'users.tryfitcheck.pages.dev';

function usernameProblem(value) {
  const name = String(value || '').trim();
  if (!name) return 'Enter your username.';
  if (name.length < 3 || name.length > 24) return 'Usernames are 3 to 24 characters.';
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return 'Use only letters, numbers, dots, dashes and underscores.';
  return '';
}

function emailFor(username) {
  return `${String(username).trim().toLowerCase()}@${DOMAIN}`;
}

function usernameFrom(email) {
  return String(email || '').endsWith(`@${DOMAIN}`) ? email.slice(0, -DOMAIN.length - 1) : String(email || '').split('@')[0];
}

function accountError(error) {
  const code = error?.code || '';
  const message = String(error?.message || '');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) return 'That username and password don’t match.';
  if (code === 'user_already_exists' || /already registered/i.test(message)) return 'That username is taken. Pick another one.';
  if (code === 'weak_password' || /password/i.test(message) && /least|weak|short/i.test(message)) return 'Pick a longer password (at least 8 characters).';
  if (code === 'email_not_confirmed') return 'This account can’t be used until email confirmation is turned off in FitCheck’s account settings.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || error?.status === 429) return 'Too many tries. Wait a minute and try again.';
  if (code === 'signup_disabled') return 'New accounts are turned off right now.';
  if (/fetch|network|abort/i.test(message)) return 'Couldn’t reach FitCheck. Check your connection and try again.';
  return 'That didn’t work. Try again.';
}

module.exports = { usernameProblem, emailFor, usernameFrom, accountError, DOMAIN };
