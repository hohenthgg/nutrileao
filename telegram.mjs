#!/usr/bin/env node
// Publica no canal do Telegram. Roda no GitHub logo depois do atualizar.mjs.
// Precisa do segredo TELEGRAM_TOKEN no GitHub e do "telegram" no config.json (ex.: "@nomedocanal").
//
// UM post por dia, com UM produto, sem repetir em 30 dias.
//   segunda a sexta: o produto do dia (lista "semana" do fila.json)
//   sábado: o Achadinho do Leão, escolhido à mão (lista "sabado")
//   domingo: "Seu pote está acabando?", para quem já usa (lista "domingo")
// O GitHub roda em horas irregulares, então o post sai na primeira rodada depois das 5h (Brasília).
// Se ela cair antes das 7h, o robô espera dar 7h. Depois das 21h o post chega sem som.
// Dia que tem post marcado no agenda.json não ganha o post do robô.
import { readFileSync, writeFileSync } from 'node:fs';

const ler = (f, padrao) => { try { return JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')); } catch { return padrao; } };
const config = ler('./config.json', {});
const fila = ler('./fila.json', null);
const agenda = ler('./agenda.json', []);
const D = ler('./data.json', null);
const token = process.env.TELEGRAM_TOKEN;
const canal = (config.telegram || '').trim();
const forcar = process.env.FORCAR === '1';

if (!token || !canal) { console.log('Telegram não configurado (falta o token ou o "telegram" no config.json). Nada enviado.'); process.exit(0); }
if (!D || !D.produtos) { console.log('Sem data.json. Nada enviado.'); process.exit(0); }

const HORA_INICIO = 5, HORA_POST = 7, HORA_SEM_SOM = 21, HORA_FIM = 23, DIAS_SEM_REPETIR = 30;

const agora = new Date();
const emBrasilia = (opcoes, lingua = 'en-GB') => new Intl.DateTimeFormat(lingua, { timeZone: 'America/Sao_Paulo', ...opcoes }).format(agora);
const hoje = emBrasilia({}, 'en-CA'); // AAAA-MM-DD
const hora = Number(emBrasilia({ hour: '2-digit', hour12: false })) % 24;
const semana = emBrasilia({ weekday: 'short' }, 'en-US'); // Mon, Tue... Sat, Sun
const agoraTxt = hoje + 'T' + emBrasilia({ hour: '2-digit', minute: '2-digit', hour12: false });

/* ───── memória do robô (telegram.json) ───── */
const antes = ler('./telegram.json', {});
const estado = {
  dia: hoje,
  post: antes.dia === hoje ? antes.post || (antes.manha || antes.tarde || antes.noite ? 'formato antigo' : '') : '', // o que já saiu hoje
  vistos: { ...((fila && fila.jaSairam) || {}), ...(antes.vistos || {}) }, // produto -> último dia em que saiu
  precos: antes.precos || {}, // preço de cada produto da fila no último post, para saber quando baixa de verdade
  agenda: Array.isArray(antes.agenda) ? antes.agenda : [],
};
const salvar = () => writeFileSync(new URL('./telegram.json', import.meta.url), JSON.stringify(estado, null, 2) + '\n');

/* ───── textos e preços ───── */
const R = (v) => 'R$ ' + v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const link = (p) => p.link || D.loja + '/products/' + p.h + (D.afiliado || '');
const foto = (p) => p.img + (p.img.includes('?') ? '&' : '?') + 'width=900';
const SITE = 'https://nutrileao.pages.dev/';
const noPix = D.pix ? ' no Pix' : '';
const todos = Object.fromEntries(D.produtos.concat(D.outros || []).map((p) => [p.h, p])); // produto esgotado não vem no data.json
const comCupomDe = (p) => Math.round((p.cartao || p.preco) * (100 - (D.cupomDesconto || 0))) / 100;
const dataCurta = hoje.slice(8) + '/' + hoje.slice(5, 7);

const caiu = (p) => estado.precos[p.h] && p.preco <= estado.precos[p.h] * 0.95;
const saudacao = () => { // data especial, depois dia da semana; {ola} vira bom dia, boa tarde ou boa noite
  const s = fila.saudacoes || {}, ola = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  return (s[hoje.slice(5)] || s[semana] || '{ola}, leõezinhos! 🦁').replace('{ola}', ola);
};
const titulo = (p) => '<b>' + esc(p.nome) + '</b>' + (p.qtd ? ' · ' + esc(p.qtd) : '');

const naBF = (p) => (fila.blackFriday || {})[p.h];
const menorQueBF = (p) => naBF(p) && hoje <= (fila.blackFridayAte || '') && p.preco <= naBF(p) * 0.97;
const selo = (p) => (caiu(p) ? '📉 <b>Baixou de preço</b>\n' : menorQueBF(p) ? '📉 <b>Mais barato que na Black Friday</b>\n' : '');

function preco(p) {
  const valor = (p.apartir ? 'a partir de ' : '') + '<b>' + R(p.preco) + '</b>' + noPix;
  let t = caiu(p) ? 'Antes: ' + R(estado.precos[p.h]) + '\nHoje: ' + valor
    : menorQueBF(p) ? 'Na Black Friday: ' + R(naBF(p)) + '\nHoje: ' + valor
    : 'Hoje: ' + valor + (p.de && p.off ? '  <s>' + R(p.de) + '</s>' : '');
  if (D.cupom && D.cupomDesconto) t += '\nCom o cupom <code>' + esc(D.cupom) + '</code>: <b>' + R(comCupomDe(p)) + '</b>' + (p.cartao ? ' no cartão' : '') + '. Toque no cupom para copiar.';
  return t;
}
// ❤️ e 👍 são as reações do próprio Telegram, então responder é um toque
const enquete = (pergunta, coracao, joinha) => '\n\n' + esc(pergunta) + ' Reage aqui 👇\n❤️ ' + esc(coracao) + '\n👍 ' + esc(joinha);
const rodape = '\n\n<i>Preço de ' + dataCurta + '. Pode mudar.</i>';
const botoes = (p, texto) => ({ inline_keyboard: [[{ text: texto, url: link(p) }], [{ text: 'Ver a página do Leão', url: SITE }]] });

/* ───── envio ───── */
async function tg(metodo, corpo) {
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + metodo, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json();
  if (!j.ok) throw new Error(metodo + ': ' + j.description);
  return j;
}
async function tgForm(metodo, campos, foto) { // foto: { bytes, nome }
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  fd.append('photo', new Blob([foto.bytes]), foto.nome);
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + metodo, { method: 'POST', body: fd });
  const j = await r.json();
  if (!j.ok) throw new Error(metodo + ': ' + j.description);
  return j;
}
async function fotoProduto(campos, p) {
  try { await tg('sendPhoto', { ...campos, photo: foto(p) }); }
  catch (e1) {
    // o Telegram não conseguiu baixar a foto: baixa aqui e envia o arquivo; sem foto, manda só o texto
    console.log('Foto por link falhou (' + e1.message + '). Tentando enviar o arquivo.');
    try {
      const r = await fetch(p.img);
      if (!r.ok) throw new Error('loja respondeu ' + r.status);
      await tgForm('sendPhoto', campos, { bytes: await r.arrayBuffer(), nome: 'produto.jpg' });
    } catch (e2) {
      console.log('Arquivo também falhou (' + e2.message + '). Enviando só o texto.');
      const m = { chat_id: canal, text: campos.caption, parse_mode: 'HTML', disable_notification: !!campos.disable_notification };
      if (campos.reply_markup) m.reply_markup = campos.reply_markup;
      await tg('sendMessage', m);
    }
  }
}

/* ───── o post do dia ───── */
const diasDesde = (d) => Math.round((Date.parse(hoje) - Date.parse(d)) / 864e5);
const descansou = (h) => !estado.vistos[h] || diasDesde(estado.vistos[h]) >= DIAS_SEM_REPETIR;
// perto do piso do frete grátis (R$ 100 e R$ 150), o cupom derruba o frete grátis e a conta fica pior: esse produto espera
const cupomAtrapalha = (p) => [100, 150].some((piso) => (p.cartao || p.preco) >= piso && comCupomDe(p) < piso);
const serve = (c) => todos[c.h] && descansou(c.h) && !cupomAtrapalha(todos[c.h]);
// a vez é de quem nunca saiu (na ordem da lista); depois, de quem saiu há mais tempo
const daVez = (lista) => lista.filter(serve).sort((a, b) => (estado.vistos[a.h] || '').localeCompare(estado.vistos[b.h] || ''))[0];

function escolher() {
  const { semana: dias = [], sabado = [], domingo = [] } = fila;
  if (semana === 'Sat') { const c = sabado.find((x) => todos[x.h] && !estado.vistos[x.h]); if (c) return ['achadinho', c]; console.log('Sem achadinho na fila: vai o produto do dia.'); }
  if (semana === 'Sun') { const c = daVez(domingo); if (c) return ['recompra', c]; }
  const cartoes = dias.concat(domingo.filter((c) => c.oque));
  const baixou = D.produtos.map((p) => cartoes.find((c) => c.h === p.h)).find((c) => c && serve(c) && caiu(todos[c.h])); // na ordem dos mais vendidos
  const c = baixou || daVez(dias);
  return c ? ['produto', c] : null;
}

function texto(tipo, c, p) {
  const pergunta = enquete(c.pergunta, c.coracao, c.joinha);
  if (tipo === 'achadinho') {
    const temOutro = (fila.sabado || []).some((x) => x.h !== c.h && todos[x.h] && !estado.vistos[x.h]);
    if (!temOutro) console.log('ATENÇÃO: este é o último achadinho da fila. Ponha mais produtos no "sabado" do fila.json.');
    return '🔎 <b>ACHADINHO DO LEÃO</b>\n\n' + titulo(p) + '\n' + esc(c.oque) + '\n\n' + preco(p) + pergunta + (temOutro ? '\n\nSábado que vem tem outro.' : '') + rodape;
  }
  if (tipo === 'recompra') return '👀 <b>Seu ' + esc(c.embalagem || 'pote') + ' está acabando?</b>\n\n' + titulo(p) + '\nOlha no rótulo quanto você usa por dia e faz a conta: até quando vai?\n\n' + selo(p) + preco(p) + enquete('Como está o seu?', 'ainda tem bastante', 'está no fim') + rodape;
  return saudacao() + '\n\n' + selo(p) + titulo(p) + '\n' + esc(c.oque) + '\n\n' + preco(p) + pergunta + rodape;
}

async function postDoDia() {
  const escolha = escolher();
  if (!escolha) { console.log('Nenhum produto da fila descansou 30 dias. Sem post hoje.'); return; }
  const [tipo, c] = escolha, p = todos[c.h];
  if (!forcar && hora < HORA_POST) { // cedo demais para o celular tocar
    const minutos = (HORA_POST - hora) * 60 - Number(emBrasilia({ minute: '2-digit' }));
    console.log('Ainda é cedo. Espero ' + minutos + ' min para publicar às ' + HORA_POST + 'h.');
    await new Promise((ok) => setTimeout(ok, minutos * 60000));
  }
  await fotoProduto({ chat_id: canal, caption: texto(tipo, c, p), parse_mode: 'HTML', disable_notification: hora >= HORA_SEM_SOM, reply_markup: botoes(p, tipo === 'achadinho' ? 'Ver o achadinho na loja' : 'Comprar na loja') }, p);
  estado.post = c.h;
  estado.vistos[c.h] = hoje;
  // guarda os preços de hoje para saber quando algum baixa; quem baixou e ainda espera a vez fica com o preço antigo guardado
  for (const x of [...(fila.semana || []), ...(fila.domingo || [])]) {
    const q = todos[x.h];
    if (q && !(caiu(q) && serve(x))) estado.precos[x.h] = q.preco;
  }
  console.log('Publicado no Telegram (' + tipo + '): ' + p.nome + '.');
}

/* ───── posts agendados (agenda.json) ───── */
function preencher(txt, html) {
  return String(txt).replace(/\{(\w+)(?::([^}]+))?\}/g, (m, tipo, h) => {
    if (tipo === 'site') return SITE;
    const p = todos[h];
    if (!p) throw new Error('produto não encontrado: ' + h);
    const v = { pix: R(p.preco), cartao: R(p.cartao || p.preco), de: p.de ? R(p.de) : '', off: p.off ? p.off + '%' : '', cupom: R(comCupomDe(p)), link: link(p), nome: p.nome }[tipo];
    if (v === undefined) throw new Error('marcador desconhecido: ' + m);
    return html ? esc(v) : v;
  });
}
async function agendados() {
  for (const a of agenda) {
    if (estado.agenda.includes(a.id) || a.quando > agoraTxt) continue;
    const atraso = (agora - new Date(a.quando + ':00-03:00')) / 60000;
    if (atraso > 180) { estado.agenda.push(a.id); console.log('Agendado ' + a.id + ' passou do horário há mais de 3 h. Pulado.'); continue; }
    try {
      const teclas = (a.botoes || []).map(([t, u]) => [{ text: preencher(t, false), url: preencher(u, false) }]);
      const campos = { chat_id: canal, caption: preencher(a.texto, true), parse_mode: 'HTML', ...(teclas.length ? { reply_markup: { inline_keyboard: teclas } } : {}) };
      if (a.foto) await tgForm('sendPhoto', campos, { bytes: readFileSync(new URL('./' + a.foto, import.meta.url)), nome: a.foto.split('/').pop() });
      else {
        const p = todos[a.produto]; // sem arte própria: usa a foto do produto na loja
        if (!p) throw new Error('produto não encontrado: ' + a.produto);
        await fotoProduto(campos, p);
      }
      if (a.produto) estado.vistos[a.produto] = hoje;
      estado.agenda.push(a.id); console.log('Publicado o agendado ' + a.id + '.');
    } catch (e) {
      console.log('Falha no agendado ' + a.id + ': ' + e.message.replace(token, '***')); process.exitCode = 1;
    }
  }
}

/* ───── rodada ───── */
try { await agendados(); } catch (e) { console.log('Falha na agenda: ' + e.message.replace(token, '***')); process.exitCode = 1; }
const temAgendado = agenda.some((a) => String(a.quando).slice(0, 10) === hoje);
if (!fila) console.log('Sem fila.json: sem post do dia.');
else if (!forcar && temAgendado) console.log('Hoje tem post agendado: sem post do robô.');
else if (!forcar && estado.post) console.log('O post de hoje já saiu (' + estado.post + ').');
else if (!forcar && (hora < HORA_INICIO || hora >= HORA_FIM)) console.log('Fora do horário (' + hora + 'h): o post do dia sai entre ' + HORA_INICIO + 'h e ' + HORA_FIM + 'h.');
else {
  try { await postDoDia(); }
  catch (e) { console.log('Falha ao publicar no Telegram: ' + e.message.replace(token, '***')); process.exitCode = 1; }
}
salvar();
