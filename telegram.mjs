#!/usr/bin/env node
// Publica as ofertas no canal do Telegram. Roda no GitHub logo depois do atualizar.mjs.
// Precisa do segredo TELEGRAM_TOKEN no GitHub e do "telegram" no config.json (ex.: "@nomedocanal").
// Três posts por dia (horário de Brasília): de manhã (6h) a oferta em destaque + 3 promoções;
// à tarde (13h) outras 4 promoções; à noite (19h) o Achadinho do Leão, um produto diferente da loja. Uma rodada manual (Run workflow) publica o turno da hora.
// Também publica os posts agendados em agenda.json (foto da pasta agenda/ ou do produto na loja + texto), na hora marcada (Brasília).
import { readFileSync, writeFileSync } from 'node:fs';

const ler = (f, padrao) => { try { return JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')); } catch { return padrao; } };
const config = ler('./config.json', {});
const D = ler('./data.json', null);
const token = process.env.TELEGRAM_TOKEN;
const canal = (config.telegram || '').trim();
const forcar = process.env.FORCAR === '1';

if (!token || !canal) { console.log('Telegram não configurado (falta o token ou o "telegram" no config.json). Nada enviado.'); process.exit(0); }
if (!D || !D.produtos) { console.log('Sem data.json. Nada enviado.'); process.exit(0); }

const agora = new Date();
const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(agora)) % 24;
const antes = ler('./telegram.json', {});
const estado = antes.dia === hoje ? antes : { dia: hoje };
estado.agenda = Array.isArray(antes.agenda) ? antes.agenda : [];
estado.achados = Array.isArray(antes.achados) ? antes.achados : [];
const salvar = () => writeFileSync(new URL('./telegram.json', import.meta.url), JSON.stringify(estado, null, 2) + '\n');

// Turnos do dia (Brasília): manhã 6h–11h, tarde 13h–19h, noite (Achadinho do Leão) 19h–23h.
// Rodada que chega depois da janela não posta aquele turno, para não amontoar posts.
const TURNOS = [['manha', 6, 11], ['tarde', 13, 19], ['noite', 19, 23]];
const janela = TURNOS.find(([, a, b]) => hora >= a && hora < b);
let turno = janela ? janela[0] : null;
if (!turno) console.log('Fora das janelas de post (' + hora + 'h): sem post de turno.');
else if (!forcar && estado[turno]) { console.log('Turno da ' + turno + ' já publicado hoje.'); turno = null; }

const R = (v) => 'R$ ' + v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const link = (p) => p.link || D.loja + '/products/' + p.h + (D.afiliado || '');
const foto = (p) => p.img + (p.img.includes('?') ? '&' : '?') + 'width=900';
const porH = Object.fromEntries(D.produtos.map((p) => [p.h, p]));
const of = porH[D.oferta] || D.produtos[0];
const noPix = D.pix ? ' no Pix' : '';
const dataTxt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long' }).format(agora);
const promos = D.produtos.filter((p) => p.off && p.h !== of.h).sort((a, b) => b.off - a.off);
const item = (p) => '• <a href="' + esc(link(p)) + '">' + esc(p.nome) + '</a>\n   ' + R(p.preco) + noPix + (p.de && p.off ? '  <s>' + R(p.de) + '</s>  −' + p.off + '%' : '');
const cupomLinha = D.cupom ? 'Use o cupom <code>' + esc(D.cupom) + '</code>' + (D.cupomDesconto ? ' e ganhe ' + D.cupomDesconto + '% de desconto' : '') + '. Toque no cupom para copiar.\n' : '';
// sem promoção na loja, mostra os mais vendidos (a ordem da vitrine já é a de mais vendidos)
const semPromo = !promos.length;
const lista0 = semPromo ? D.produtos.filter((p) => p.h !== of.h) : promos;
const SITE = 'https://nutrileao.pages.dev/';
const rodape = '\nTodas as ofertas: nutrileao.pages.dev\n<i>Links de afiliado do Nutri Leão. Suplemento não é remédio.</i>';

async function tgForm(metodo, campos, arquivo) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  if (arquivo) fd.append('photo', new Blob([readFileSync(new URL('./' + arquivo, import.meta.url))]), arquivo.split('/').pop());
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + metodo, { method: 'POST', body: fd });
  const j = await r.json();
  if (!j.ok) throw new Error(metodo + ': ' + j.description);
  return j;
}

const album = (lista, legenda) => tg('sendMediaGroup', { chat_id: canal, media: lista.map((p, i) => Object.assign({ type: 'photo', media: foto(p) }, i === 0 ? { caption: legenda, parse_mode: 'HTML' } : {})) });

async function tg(metodo, corpo) {
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + metodo, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json();
  if (!j.ok) throw new Error(metodo + ': ' + j.description);
  return j;
}

async function manha() {
  const desc = ((config.descricoes || {})[of.h] || '').trim();
  let cap = (D.selo && of.off ? '<b>' + esc(D.selo.toUpperCase()) + '</b>\n\n' : '<b>OFERTA DO DIA</b>\n\n') +
    '<b>' + esc(of.nome) + '</b>' + (of.qtd ? ' · ' + esc(of.qtd) : '') + '\n' +
    (desc ? '<i>' + esc(desc) + '</i>\n\n' : '') +
    '<b>' + R(of.preco) + '</b>' + noPix + (of.de ? '  <s>' + R(of.de) + '</s>  −' + of.off + '%' : '') + '\n' +
    (of.cartao ? 'No cartão: ' + R(of.cartao) + '\n' : '');
  if (D.cupom && D.cupomDesconto) {
    const comCupom = Math.round((of.cartao || of.preco) * (100 - D.cupomDesconto)) / 100;
    cap += '\nCom o cupom <code>' + esc(D.cupom) + '</code>: <b>' + R(comCupom) + '</b>' + (of.cartao ? ' no cartão' : '') + '\n<i>Toque no cupom para copiar e cole no campo de cupom da loja.</i>\n';
  }
  cap += '\nPreços de hoje, ' + dataTxt + '. Podem mudar durante o dia.';
  await tg('sendPhoto', { chat_id: canal, photo: foto(of), caption: cap, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Comprar na loja', url: link(of) }]] } });
  const tres = lista0.slice(0, 3);
  const legenda = '<b>' + (semPromo ? 'Mais vendidos da loja' : 'Mais promoções de hoje') + '</b>\n\n' + tres.map(item).join('\n\n') + '\n\n' + cupomLinha + rodape;
  if (tres.length > 1) await album(tres, legenda);
  else if (tres.length) await tg('sendPhoto', { chat_id: canal, photo: foto(tres[0]), caption: legenda, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Comprar na loja', url: link(tres[0]) }]] } });
  return of.nome + ' + ' + tres.length + ' promoções';
}

async function tarde() {
  let lista = lista0.slice(3, 7);
  if (!lista.length) lista = lista0.slice(0, 4);
  if (!lista.length) return 'nenhum produto hoje';
  const cap = '<b>' + (semPromo ? 'DESTAQUES DA TARDE' : 'PROMOÇÕES DA TARDE') + '</b>\n\n' + lista.map(item).join('\n\n') + '\n\n' + cupomLinha +
    'Preços de hoje, ' + dataTxt + '. Podem mudar.\n' + rodape;
  if (lista.length > 1) await album(lista, cap);
  else await tg('sendPhoto', { chat_id: canal, photo: foto(lista[0]), caption: cap, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Comprar ' + lista[0].nome.slice(0, 40), url: link(lista[0]) }], [{ text: 'Ver todas as ofertas', url: SITE }]] } });
  return lista.length + ' promoções';
}

async function fotoProduto(campos, p) {
  try { await tg('sendPhoto', Object.assign({}, campos, { photo: foto(p) })); }
  catch (e1) {
    // o Telegram não conseguiu baixar a foto: baixa aqui e envia o arquivo; sem foto, manda só o texto
    console.log('Foto por link falhou (' + e1.message + '). Tentando enviar o arquivo.');
    try {
      const r = await fetch(p.img);
      if (!r.ok) throw new Error('loja respondeu ' + r.status);
      const fd = new FormData();
      for (const [k, v] of Object.entries(campos)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
      fd.append('photo', new Blob([await r.arrayBuffer()]), 'produto.jpg');
      const j = await (await fetch('https://api.telegram.org/bot' + token + '/sendPhoto', { method: 'POST', body: fd })).json();
      if (!j.ok) throw new Error(j.description);
    } catch (e2) {
      console.log('Arquivo também falhou (' + e2.message + '). Enviando só o texto.');
      const m = { chat_id: canal, text: campos.caption, parse_mode: 'HTML' };
      if (campos.reply_markup) m.reply_markup = campos.reply_markup;
      await tg('sendMessage', m);
    }
  }
}

// ───── Achadinho do Leão (noite) ─────
async function noite() {
  // um produto diferente da loja por noite, sem repetir os últimos 60
  const fora = /mentoria|e-?book|emagrec|anti-?inflam|rem[eé]dio|cura|desparasit|verm[ií]fug|detox|diabet|press[aã]o|ansiedade|ins[oô]nia|gripe/i;
  const base = (D.outros || []).length ? D.outros : D.produtos; // os produtos da loja que não estão nas prateleiras do site
  const pool = base.filter((p) => p.img && p.preco >= 20 && p.preco <= 400 && !fora.test(p.nome) && p.h !== of.h);
  let livres = pool.filter((p) => !estado.achados.includes(p.h));
  if (!livres.length) { estado.achados = []; livres = pool; }
  if (!livres.length) return 'nenhum achadinho';
  const p = livres[Math.floor(Math.random() * livres.length)];
  let cap = '<b>🔎 ACHADINHO DO LEÃO</b>\n\nCoisa boa da Nação Verde que pouca gente conhece:\n\n<b>' + esc(p.nome) + '</b>\n' +
    (p.apartir ? 'a partir de ' : '') + R(p.preco) + noPix + (p.de && p.off ? '  <s>' + R(p.de) + '</s>  −' + p.off + '%' : '') + (p.cartao ? ' · ' + R(p.cartao) + ' no cartão' : '') + '\n';
  if (D.cupom && D.cupomDesconto) cap += '\nCom o cupom <code>' + esc(D.cupom) + '</code>: <b>' + R(comCupomDe(p)) + '</b>' + (p.cartao ? ' no cartão' : '') + '. Toque no cupom para copiar.\n';
  cap += '\nVolta amanhã que tem outro achadinho. 🦁' + rodape;
  await fotoProduto({ chat_id: canal, caption: cap, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Ver o achadinho na loja', url: link(p) }], [{ text: 'Ver todas as ofertas', url: SITE }]] } }, p);
  estado.achados = estado.achados.concat(p.h).slice(-60);
  return p.nome;
}

// ───── posts agendados ─────
const todos = Object.fromEntries(D.produtos.concat(D.outros || []).map((p) => [p.h, p]));
const comCupomDe = (p) => Math.round((p.cartao || p.preco) * (100 - (D.cupomDesconto || 0))) / 100;
function preencher(txt, html) {
  return String(txt).replace(/\{(\w+)(?::([^}]+))?\}/g, (m, tipo, h) => {
    if (tipo === 'site') return SITE;
    if (tipo === 'top3') return promos.slice(0, 3).map(item).join('\n\n');
    const p = todos[h];
    if (!p) throw new Error('produto não encontrado: ' + h);
    const v = { pix: R(p.preco), cartao: R(p.cartao || p.preco), de: p.de ? R(p.de) : '', off: p.off ? p.off + '%' : '', cupom: R(comCupomDe(p)), link: link(p), nome: p.nome }[tipo];
    if (v === undefined) throw new Error('marcador desconhecido: ' + m);
    return html ? esc(v) : v;
  });
}
const agoraTxt = hoje + 'T' + new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(agora);
async function agendados() {
  const lista = ler('./agenda.json', []);
  for (const a of lista) {
    if (estado.agenda.includes(a.id) || a.quando > agoraTxt) continue;
    const atraso = (agora - new Date(a.quando + ':00-03:00')) / 60000;
    if (atraso > 180) { estado.agenda.push(a.id); console.log('Agendado ' + a.id + ' passou do horário há mais de 3 h. Pulado.'); continue; }
    try {
      const botoes = (a.botoes || []).map(([t, u]) => [{ text: preencher(t, false), url: preencher(u, false) }]);
      const campos = Object.assign({ chat_id: canal, caption: preencher(a.texto, true), parse_mode: 'HTML' }, botoes.length ? { reply_markup: { inline_keyboard: botoes } } : {});
      if (a.foto) await tgForm('sendPhoto', campos, a.foto);
      else {
        // sem arte própria: usa a foto do produto na loja
        const p = todos[a.produto];
        if (!p) throw new Error('produto não encontrado: ' + a.produto);
        await fotoProduto(campos, p);
      }
      estado.agenda.push(a.id); console.log('Publicado o agendado ' + a.id + '.');
    } catch (e) {
      console.log('Falha no agendado ' + a.id + ': ' + e.message.replace(token, '***')); process.exitCode = 1;
    }
  }
}

try { await agendados(); } catch (e) { console.log('Falha na agenda: ' + e.message.replace(token, '***')); process.exitCode = 1; }
if (turno) {
  try {
    const feito = await { manha, tarde, noite }[turno]();
    estado[turno] = true;
    console.log('Publicado no Telegram (' + turno + '): ' + feito + '.');
  } catch (e) {
    console.log('Falha ao publicar no Telegram (' + turno + '): ' + e.message.replace(token, '***'));
    process.exitCode = 1;
  }
}
salvar();
