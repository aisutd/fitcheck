const DEMO_ORIGIN = 'https://tryfitcheck.pages.dev';

export function serviceUrl(configured, port) {
  if (configured) return configured.replace(/\/$/, '');
  if (globalThis.location?.origin === DEMO_ORIGIN) return `${DEMO_ORIGIN}/svc/${port}`;
  return '';
}
