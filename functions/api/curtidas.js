// Curtidas dos produtos (♥) para a lista "Mais curtidos da semana".
// Guarda no Cloudflare KV (ligação CURTIDAS): uma chave por dia com a contagem de cada produto,
// e uma marca por pessoa (IP embaralhado) para a mesma pessoa não curtir o mesmo produto duas vezes na semana.
// GET  /api/curtidas         -> { ok, dias, curtidas: { handle: total dos últimos 7 dias } }
// POST /api/curtidas {h, v}  -> v = 1 curte, v = -1 descurte

const DIAS = 7;
const diaBR = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const json = (o, s = 200, extra = {}) => new Response(JSON.stringify(o), { status: s, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, extra) });

let validos = null, validosEm = 0;
async function handlesValidos(env, url) {
  if (validos && Date.now() - validosEm < 3600e3) return validos;
  const r = await env.ASSETS.fetch(new URL('/data.json', url));
  const D = await r.json();
  validos = new Set((D.produtos || []).concat(D.outros || []).map((p) => p.h));
  validosEm = Date.now();
  return validos;
}

async function somar(env) {
  const hoje = Date.now();
  const dias = Array.from({ length: DIAS }, (_, i) => diaBR(new Date(hoje - i * 864e5)));
  const partes = await Promise.all(dias.map((d) => env.CURTIDAS.get('d:' + d, 'json')));
  const total = {};
  partes.forEach((p) => { for (const [h, n] of Object.entries(p || {})) total[h] = (total[h] || 0) + n; });
  for (const h of Object.keys(total)) if (total[h] <= 0) delete total[h];
  return total;
}

export async function onRequestGet({ env, request }) {
  if (!env.CURTIDAS) return json({ ok: false, curtidas: {} });
  const cache = caches.default;
  const chave = new Request(new URL('/api/curtidas?c=1', request.url));
  const guardado = await cache.match(chave);
  if (guardado) return guardado;
  const resp = json({ ok: true, dias: DIAS, curtidas: await somar(env) }, 200, { 'cache-control': 'public, max-age=60' });
  await cache.put(chave, resp.clone());
  return resp;
}

export async function onRequestPost({ env, request }) {
  if (!env.CURTIDAS) return json({ ok: false }, 503);
  let corpo;
  try { corpo = await request.json(); } catch { return json({ ok: false }, 400); }
  const h = String(corpo.h || '');
  const v = corpo.v === -1 ? -1 : 1;
  if (!/^[a-z0-9-]{1,160}$/.test(h)) return json({ ok: false }, 400);
  if (!(await handlesValidos(env, request.url)).has(h)) return json({ ok: false }, 404);

  // marca da pessoa: IP embaralhado (não guardamos o IP)
  const ip = request.headers.get('cf-connecting-ip') || '';
  const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nutrileao:' + ip));
  const quem = [...new Uint8Array(dig).slice(0, 10)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const marca = 'u:' + h + ':' + quem;
  const ja = await env.CURTIDAS.get(marca);
  if (v === 1 && ja) return json({ ok: true, repetido: true });
  if (v === -1 && !ja) return json({ ok: true, repetido: true });

  // desfazer conta no mesmo dia da curtida, para a semana bater
  const dia = v === 1 ? diaBR(new Date()) : ja;
  const k = 'd:' + dia;
  const atual = (await env.CURTIDAS.get(k, 'json')) || {};
  atual[h] = Math.max(0, (atual[h] || 0) + v);
  if (!atual[h]) delete atual[h];
  await env.CURTIDAS.put(k, JSON.stringify(atual), { expirationTtl: (DIAS + 2) * 86400 });
  if (v === 1) await env.CURTIDAS.put(marca, dia, { expirationTtl: DIAS * 86400 });
  else await env.CURTIDAS.delete(marca);
  return json({ ok: true });
}
