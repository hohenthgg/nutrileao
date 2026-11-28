#!/usr/bin/env node
// Publica a oferta do dia no canal do Telegram. Roda no GitHub logo depois do atualizar.mjs.
// Precisa do segredo TELEGRAM_TOKEN no GitHub e do "telegram" no config.json (ex.: "@nomedocanal").
// Publica uma vez por dia; uma rodada manual (Run workflow) publica de novo, para teste.
import { readFileSync, writeFileSync } from 'node:fs';

const ler = (f, padrao) => { try { return JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')); } catch { return padrao; } };
const config = ler('./config.json', {});
const D = ler('./data.json', null);
const token = process.env.TELEGRAM_TOKEN;
const canal = (config.telegram || '').trim();
const forcar = process.env.FORCAR === '1';

if (!token || !canal) { console.log('Telegram não configurado (falta o token ou o "telegram" no config.json). Nada enviado.'); process.exit(0); }
if (!D || !D.produtos) { console.log('Sem data.json. Nada enviado.'); process.exit(0); }

const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const estado = ler('./telegram.json', {});
if (estado.ultimoEnvio === hoje && !forcar) { console.log('Já publicado hoje (' + hoje + ').'); process.exit(0); }

const R = (v) => 'R$ ' + v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const link = (p) => p.link || D.loja + '/products/' + p.h + (D.afiliado || '');
const foto = (p) => p.img + (p.img.includes('?') ? '&' : '?') + 'width=900';
const porH = Object.fromEntries(D.produtos.map((p) => [p.h, p]));
const of = porH[D.oferta] || D.produtos[0];
const noPix = D.pix ? ' no Pix' : '';
const dataTxt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long' }).format(new Date());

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

const promos = D.produtos.filter((p) => p.off && p.h !== of.h).sort((a, b) => b.off - a.off).slice(0, 3);
let lista = '<b>Mais promoções de hoje</b>\n\n' + promos.map((p) =>
  '• <a href="' + esc(link(p)) + '">' + esc(p.nome) + '</a>\n   ' + R(p.preco) + noPix + '  <s>' + R(p.de) + '</s>  −' + p.off + '%').join('\n\n') +
  '\n\nTodas as ofertas: nutrileao.pages.dev\n<i>Links de afiliado do Nutri Leão. Suplemento não é remédio.</i>';

async function tg(metodo, corpo) {
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + metodo, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json();
  if (!j.ok) throw new Error(metodo + ': ' + j.description);
  return j;
}

try {
  await tg('sendPhoto', { chat_id: canal, photo: foto(of), caption: cap, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Comprar na loja', url: link(of) }]] } });
  if (promos.length) await tg('sendMessage', { chat_id: canal, text: lista, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  writeFileSync(new URL('./telegram.json', import.meta.url), JSON.stringify({ ultimoEnvio: hoje }, null, 2) + '\n');
  console.log('Publicado no Telegram: ' + of.nome + ' + ' + promos.length + ' promoções.');
} catch (e) {
  console.log('Falha ao publicar no Telegram: ' + e.message.replace(token, '***'));
  process.exitCode = 1;
}
