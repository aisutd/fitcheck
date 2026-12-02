// The permanent address. Forwards everything to whichever tunnel link this PC last reported.
// The access code is still checked on the PC, by hosting/gateway.cjs.
const encoder = new TextEncoder();
const LINK = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
let known = { origin: null, until: 0 };

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function same(a, b) {
  const [x, y] = await Promise.all([a, b].map((value) => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  return crypto.subtle.timingSafeEqual(x, y);
}
function offline(request) {
  const message = 'FitCheck is offline right now. Please try again soon.';
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!(request.headers.get('accept') || '').includes('text/html')) return Response.json({ error: message, detail: message }, { status: 503, headers });
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FitCheck</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF9F6;color:#1F3A2E;font-family:-apple-system,sans-serif;text-align:center"><div><h1 style="font:500 42px Georgia,serif">fitcheck.</h1><p>${message}</p></div></body></html>`, { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/__tunnel') {
      // Only this PC can change the link: signed, and valid for two minutes.
      if (request.method !== 'POST') return new Response('Not found', { status: 404 });
      const text = (await request.text()).slice(0, 500);
      const given = request.headers.get('x-fitcheck-signature') || '';
      if (!await same(given, await sign(env.HOST_KEY, `tunnel\n${text}`))) return new Response('Not allowed', { status: 403 });
      const { origin, time } = JSON.parse(text);
      if (Math.abs(Date.now() - time) > 120000 || !(origin === '' || LINK.test(origin))) return new Response('Not allowed', { status: 403 });
      await env.STATE.put('origin', origin);
      known = { origin: null, until: 0 };
      return new Response('Saved');
    }
    if (Date.now() > known.until) known = { origin: await env.STATE.get('origin', { cacheTtl: 30 }), until: Date.now() + 15000 };
    if (!known.origin || !LINK.test(known.origin)) return offline(request);

    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith('x-fitcheck-')) headers.delete(name);
    const ip = request.headers.get('cf-connecting-ip') || '';
    const time = String(Date.now());
    headers.set('x-fitcheck-host', url.host);
    headers.set('x-fitcheck-ip', ip);
    headers.set('x-fitcheck-time', time);
    headers.set('x-fitcheck-signature', await sign(env.HOST_KEY, `visit\n${url.host}\n${ip}\n${time}`));
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    try {
      const reply = await fetch(known.origin + url.pathname + url.search, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' });
      // 530 means the old tunnel is gone; look up the newest link on the next visit.
      if (reply.status === 530) { known.until = 0; return offline(request); }
      return reply;
    } catch {
      known.until = 0;
      return offline(request);
    }
  },
};
