'use strict';
/*
 * toca. — servidor standalone, zero dependências.
 * Rode com: node server.js
 * Variáveis de ambiente: PORT, APP_PASSWORD (obrigatória), GROQ_API_KEY (opcional),
 * PLUGGY_CLIENT_ID/PLUGGY_CLIENT_SECRET/PLUGGY_ITEM_IDS (opcionais, Meu Pluggy),
 * DATA_DIR (opcional, padrão ./data), SESSION_SECRET (opcional).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(DATA_DIR, 'dados.json');
const SESSION_SECRET = process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update('pf-session:' + APP_PASSWORD).digest('hex');
const COOKIE_NAME = 'pf_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
const CATEGORIES = ['Alimentação', 'Transporte', 'Moradia', 'Contas e serviços', 'Lazer',
  'Estudos', 'Saúde', 'Compras', 'Assinaturas', 'Renda', 'Outros'];

/* ---------------- persistência (JSON com escrita atômica) ---------------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
let db = { accounts: [], transactions: [], chat: [], goals: [], limits: [], commitments: [], nicoMemory: null, notifSettings: null, agents: null };
try {
  if (fs.existsSync(DATA_FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
} catch (e) { console.error('Não consegui ler', DATA_FILE, e.message); }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DATA_FILE); // troca atômica: nunca deixa arquivo pela metade
  }, 50);
}
const uid = () => crypto.randomUUID();

/* ---------------- utilidades ---------------- */
const cents = (v) => Math.round(Number(v || 0) * 100) / 100;
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 8 * 1024 * 1024) { reject(new Error('corpo muito grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('JSON inválido')); } });
    req.on('error', reject);
  });
}
const fingerprint = (t) => [t.accountId, t.date, t.amount.toFixed(2), (t.description || '').toLowerCase().trim()].join('|');

/* ---------------- autenticação ---------------- */
function signSession() {
  const exp = String(Date.now() + SESSION_MS);
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(exp).digest('hex');
  return exp + '.' + sig;
}
function isAuthed(req) {
  if (!APP_PASSWORD) return false;
  const cookie = (req.headers.cookie || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(COOKIE_NAME + '='));
  if (!cookie) return false;
  const [exp, sig] = decodeURIComponent(cookie.slice(COOKIE_NAME.length + 1)).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(exp).digest('hex');
  return sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
function passwordOk(given) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(APP_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------------- cálculos (servidor é a fonte da verdade) ---------------- */
function accountBalance(acc) {
  let bal = Number(acc.initialBalance || 0);
  for (const t of db.transactions) {
    if (t.type === 'entrada' && t.accountId === acc.id) bal += t.amount;
    else if (t.type === 'gasto' && t.accountId === acc.id) bal -= t.amount;
    else if (t.type === 'transferencia') {
      if (t.accountId === acc.id) bal -= t.amount;
      if (t.toAccountId === acc.id) bal += t.amount;
    }
  }
  return cents(bal);
}
function monthSummary(month) { // 'AAAA-MM' — transferências fora dos totais
  let entradas = 0, gastos = 0; const porCategoria = {};
  for (const t of db.transactions) {
    if (!t.date.startsWith(month) || t.type === 'transferencia') continue;
    if (t.type === 'entrada') entradas += t.amount;
    else { gastos += t.amount; porCategoria[t.category] = cents((porCategoria[t.category] || 0) + t.amount); }
  }
  return { month, entradas: cents(entradas), gastos: cents(gastos), sobra: cents(entradas - gastos), porCategoria };
}
function financialSummary(month) {
  const contas = db.accounts.filter(a => !a.archived)
    .map(a => ({ nome: a.name, saldo: accountBalance(a) }));
  const atual = monthSummary(month);
  const [y, m] = month.split('-').map(Number);
  const anterior = monthSummary(new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7));
  const hoje = new Date(); const diasNoMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const diasRestantes = Math.max(1, diasNoMes - hoje.getUTCDate() + 1);
  const saldoTotal = cents(contas.reduce((s, c) => s + c.saldo, 0));
  return {
    contas, saldoTotal, mesAtual: atual, mesAnterior: anterior,
    diasRestantesNoMes: diasRestantes,
    tetoDiarioSugerido: cents(Math.max(0, saldoTotal) / diasRestantes),
    projecaoSobraMes: atual.entradas ? cents(atual.sobra) : null,
  };
}

/* ---------------- Groq ---------------- */
const rateBuckets = new Map();
function rateLimited(ip) { // máx. 15 mensagens/min por IP no chat
  const now = Date.now();
  const list = (rateBuckets.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now); rateBuckets.set(ip, list);
  return list.length > 15;
}
async function groqChat(model, messages, maxTokens = 700, temperature = 0.4) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + GROQ_API_KEY },
    body: JSON.stringify({ model, messages, temperature, max_completion_tokens: maxTokens }),
  });
  if (!res.ok) { const e = new Error('Groq respondeu ' + res.status); e.status = res.status; throw e; }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}
async function handleChat(req, res, body) {
  if (!GROQ_API_KEY) return sendJson(res, 503, { error: 'O Nico ainda não tem chave de IA no servidor (falta GROQ_API_KEY). Os comandos locais dele seguem funcionando — inclusive compromissos futuros e plano de divisão.' });
  if (rateLimited(req.socket.remoteAddress || '?')) return sendJson(res, 429, { error: 'Calma aí 😅 muitas mensagens seguidas. Espera um minutinho e tenta de novo.' });
  const message = String(body.message || '').slice(0, 1000).trim();
  if (!message) return sendJson(res, 400, { error: 'Escreve uma mensagem primeiro.' });
  const month = /^\d{4}-\d{2}$/.test(body.month || '') ? body.month : new Date().toISOString().slice(0, 7);
  const resumo = richSummaryForAI(month);
  const history = db.chat.slice(-10).map(m => ({ role: m.role,
    content: maskForAI(String(m.content || '')).slice(0, 600) }));
  let raw;
  try {
    raw = await groqChat('openai/gpt-oss-120b',
      [{ role: 'system', content: nicoSystemPrompt(resumo) }, ...history,
       { role: 'user', content: message }], 1400, 0.6);
  } catch (e) {
    if (e.status === 429) return sendJson(res, 429, { error: 'A IA gratuita atingiu o limite por agora. Tenta de novo mais tarde — o resto da plataforma segue funcionando.' });
    if (e.status === 401 || e.status === 403) return sendJson(res, 502, { error: 'A chave do Groq do servidor foi recusada. Confere a GROQ_API_KEY.' });
    return sendJson(res, 502, { error: 'Não consegui falar com a IA agora. Tenta de novo em instantes.' });
  }
  sendJson(res, 200, parseNicoReply(raw));
}
function maskForAI(desc) {
  return String(desc || '')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[documento]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[documento]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[- ]?\d{4}\b/g, '[telefone]')
    .replace(/\b\d{7,}\b/g, '[numero]')
    .slice(0, 90);
}
/* Ditado por voz: recebe o áudio cru (até 10 MB), transcreve no Groq
   Whisper com a chave do servidor e devolve só o texto. O áudio não é
   gravado em disco nem entra no banco. */
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        if (!over) { over = true; reject(new Error('audio-grande')); }
        /* descarta o resto sem guardar; quem responde é o handler */
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function handleTranscribe(req, res) {
  if (!GROQ_API_KEY) return sendJson(res, 503, { error: 'Para transcrever com o Groq, o servidor precisa da GROQ_API_KEY configurada.' });
  if (rateLimited(req.socket.remoteAddress || '?')) return sendJson(res, 429, { error: 'Calma aí, muitas transcrições seguidas. Espera um minutinho e tenta de novo.' });
  let audio;
  try { audio = await readRawBody(req, 10 * 1024 * 1024); }
  catch {
    sendJson(res, 413, { error: 'Áudio grande demais para transcrever (limite de 2 minutos de ditado).' });
    res.on('finish', () => req.destroy());
    return;
  }
  if (!audio.length) return sendJson(res, 400, { error: 'Não recebi áudio nenhum. Tenta ditar de novo.' });
  const type = String(req.headers['content-type'] || 'audio/webm').split(';')[0].trim();
  const ext = type.includes('mp4') || type.includes('m4a') ? 'm4a'
    : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav'
    : type.includes('mpeg') ? 'mp3' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), 'ditado.' + ext);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'pt');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  let groqRes;
  try {
    groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + GROQ_API_KEY }, body: form,
    });
  } catch {
    return sendJson(res, 502, { error: 'Sem conexão com o Groq para transcrever. Tenta de novo em instantes.' });
  }
  if (!groqRes.ok) {
    if (groqRes.status === 429) return sendJson(res, 429, { error: 'A IA gratuita atingiu o limite por agora. Espera um pouco e tenta de novo.' });
    if (groqRes.status === 401 || groqRes.status === 403) return sendJson(res, 502, { error: 'A chave do Groq do servidor foi recusada na transcrição. Confere a GROQ_API_KEY.' });
    return sendJson(res, 502, { error: 'O Groq não conseguiu transcrever esse áudio. Tenta de novo.' });
  }
  const data = await groqRes.json().catch(() => ({}));
  return sendJson(res, 200, { text: String(data.text || '').trim() });
}
async function handleCategorize(res, body) {
  const items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
  if (!GROQ_API_KEY) return sendJson(res, 503, { error: 'O Nico ainda não tem chave de IA no servidor (falta GROQ_API_KEY). A categorização local já fez a parte dela — revise os Outros na prévia.' });
  if (!items.length) return sendJson(res, 200, { suggestions: {} });
  const lines = items.map((it, i) => {
    const desc = typeof it === 'string' ? it : (it && it.description) || '';
    const type = typeof it === 'object' && it && it.type === 'entrada' ? 'entrada' : 'gasto';
    return i + ' [' + type + ']: ' + maskForAI(desc);
  });
  const prompt = 'Você é o Nico categorizando descrições de extrato brasileiro. Categorias válidas: ' +
    CATEGORIES.join(', ') + '. Regras: estabelecimento conhecido manda; Pix/transferência para pessoa sem contexto = Outros; ' +
    'boleto/recarga/tarifa = Contas e serviços; rendimento/cashback/reembolso/salário = Renda; ' +
    'se não tiver confiança, responda Outros em vez de chutar. ' +
    'Responda APENAS JSON {"0":"Categoria","1":"Categoria"} usando o índice, sem texto fora do JSON. Descrições:\n' +
    lines.join('\n');
  let raw;
  try {
    raw = await groqChat('openai/gpt-oss-20b', [{ role: 'user', content: prompt }], 700);
  } catch (e) {
    return sendJson(res, e.status === 429 ? 429 : (e.status === 401 || e.status === 403 ? 502 : 502),
      { error: e.status === 429
        ? 'A IA gratuita atingiu o limite por agora. Espera um pouco e tenta de novo — os itens seguem na prévia.'
        : 'Não consegui falar com a IA agora. Confere a conexão/chave e tenta de novo — os itens seguem na prévia.' });
  }
  let j;
  try { j = JSON.parse(String(raw).replace(/^```json?|```$/g, '').trim()); }
  catch {
    return sendJson(res, 502, { error: 'A IA respondeu num formato que não consegui ler. Tenta de novo — os itens seguem como estão na prévia.' });
  }
  const suggestions = {};
  for (const [k, v] of Object.entries(j || {}))
    if (CATEGORIES.includes(v) && Number(k) >= 0 && Number(k) < items.length) suggestions[k] = v;
  sendJson(res, 200, { suggestions });
}
/* ---------------- validação ---------------- */
function validTransaction(t) {
  return t && ['entrada', 'gasto', 'transferencia'].includes(t.type) &&
    Number(t.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') &&
    db.accounts.some(a => a.id === t.accountId) &&
    (t.type !== 'transferencia' || (t.toAccountId && t.toAccountId !== t.accountId &&
      db.accounts.some(a => a.id === t.toAccountId)));
}
function normalizeTransaction(t) {
  const out = {
    id: t.id || uid(), type: t.type, amount: cents(t.amount), date: t.date,
    description: String(t.description || '').slice(0, 120),
    category: CATEGORIES.includes(t.category) ? t.category : 'Outros',
    accountId: t.accountId, toAccountId: t.type === 'transferencia' ? t.toAccountId : null,
    source: t.source || 'manual',
  };
  if (t.externalId) out.externalId = String(t.externalId);
  if (Array.isArray(t.externalIds) && t.externalIds.length)
    out.externalIds = [...new Set(t.externalIds.map(String))];
  if (t.providerId) out.providerId = String(t.providerId);
  return out;
}

/* metas, limites, organização e configurações (1.2.0) */
const NOTIF_DEFAULTS_DB = { weekly: true, daily: false, dailyTime: '20:00', goals: true, limits: true, commitments: true };
function ensureDbShape() {
  if (!Array.isArray(db.accounts)) db.accounts = [];
  if (!Array.isArray(db.transactions)) db.transactions = [];
  if (!Array.isArray(db.chat)) db.chat = [];
  if (!Array.isArray(db.goals)) db.goals = [];
  if (!Array.isArray(db.limits)) db.limits = [];
  if (!Array.isArray(db.commitments)) db.commitments = [];
  db.commitments = db.commitments.map(normalizeCommitment).filter(Boolean);
  db.nicoMemory = normalizeNicoMemory(db.nicoMemory);
  db.notifSettings = { ...NOTIF_DEFAULTS_DB, ...(db.notifSettings || {}) };
  db.agents = sanitizeAgentsData(db.agents);
  db.goals = db.goals.filter(g => g && g.name && Number(g.target) > 0).map(normalizeGoal);
  db.limits = db.limits.filter(l => l && CATEGORIES.includes(l.category) && Number(l.amount) > 0)
    .map(l => ({ id: l.id || uid(), category: l.category, amount: cents(l.amount) }));
}
function normalizeGoal(g) {
  return { id: g.id || uid(), name: String(g.name || 'Meta').slice(0, 50),
    target: cents(g.target), saved: Math.max(0, cents(g.saved)),
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(g.deadline || '') ? g.deadline : null,
    icon: String(g.icon || '🎯').slice(0, 4),
    color: /^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color : '#2fbf71',
    createdAt: Number(g.createdAt) || Date.now(),
    contributions: Array.isArray(g.contributions) ? g.contributions.slice(-500) : [] };
}

/* agentes do Nico (1.4.6): configuração, achados, missão e teto de
   notificações. Entra no backup v4; credenciais/PIN continuam fora. */
const AGENT_IDS_DB = ['vigia', 'arrumador', 'sentinela', 'missao', 'reclamao', 'personalizado'];
function sanitizeAgentsData(v) {
  const settings = { vigia: true, arrumador: true, sentinela: true, missao: true,
    reclamao: true, notifications: true, reclamaoNotifications: false, briefing: true };
  const src = (v && typeof v === 'object') ? v : {};
  if (src.settings && typeof src.settings === 'object')
    for (const k of Object.keys(settings))
      if (src.settings[k] !== undefined) settings[k] = Boolean(src.settings[k]);
  const findings = (Array.isArray(src.findings) ? src.findings : [])
    .filter(f => f && typeof f.key === 'string' && AGENT_IDS_DB.includes(f.agent))
    .slice(-200)
    .map(f => ({ key: String(f.key).slice(0, 160), agent: f.agent,
      kind: String(f.kind || '').slice(0, 40),
      title: String(f.title || '').slice(0, 120), text: String(f.text || '').slice(0, 600),
      txId: f.txId ? String(f.txId).slice(0, 80) : null,
      category: f.category ? String(f.category).slice(0, 40) : null,
      suggestedCategory: f.suggestedCategory ? String(f.suggestedCategory).slice(0, 40) : null,
      fromCategory: f.fromCategory ? String(f.fromCategory).slice(0, 40) : null,
      status: ['novo', 'visto', 'dispensado', 'aplicado', 'ignorado', 'resolvido'].includes(f.status) ? f.status : 'novo',
      createdAt: Number(f.createdAt) || Date.now(),
      notifiedAt: Number(f.notifiedAt) || null }));
  // 1.4.9: mesma chave nunca duplica; se duplicar (backup/estado antigo),
  // o estado tratado vence o "novo" pra achado resolvido não ressuscitar
  const deduped = [];
  for (const f of findings) {
    const i = deduped.findIndex(x => x.key === f.key);
    if (i < 0) deduped.push(f);
    else if (deduped[i].status === 'novo' && f.status !== 'novo') deduped[i] = f;
  }
  findings.length = 0; findings.push(...deduped);
  let mission = null;
  if (src.mission && typeof src.mission === 'object' && /^\d{4}-W\d{2}$/.test(src.mission.week || '')) {
    const m = src.mission;
    mission = { week: m.week,
      status: ['proposta', 'aceita', 'concluida', 'dispensada'].includes(m.status) ? m.status : 'proposta',
      kind: ['categoria', 'meta', 'generica'].includes(m.kind) ? m.kind : 'generica',
      category: m.category ? String(m.category).slice(0, 40) : null,
      goalId: m.goalId ? String(m.goalId).slice(0, 80) : null,
      goalName: m.goalName ? String(m.goalName).slice(0, 50) : null,
      title: String(m.title || '').slice(0, 120), text: String(m.text || '').slice(0, 600),
      baseline: Number(m.baseline) > 0 ? cents(m.baseline) : null,
      target: Number(m.target) > 0 ? cents(m.target) : null,
      weekStart: /^\d{4}-\d{2}-\d{2}$/.test(m.weekStart || '') ? m.weekStart : null,
      weekEnd: /^\d{4}-\d{2}-\d{2}$/.test(m.weekEnd || '') ? m.weekEnd : null,
      createdAt: Number(m.createdAt) || Date.now(), updatedAt: Number(m.updatedAt) || Date.now() };
  }
  const notifSrc = (src.notif && typeof src.notif === 'object') ? src.notif : {};
  const notif = { date: /^\d{4}-\d{2}-\d{2}$/.test(notifSrc.date || '') ? notifSrc.date : '',
    count: Math.max(0, Math.min(3, Number(notifSrc.count) || 0)),
    keys: (Array.isArray(notifSrc.keys) ? notifSrc.keys : []).map(k => String(k).slice(0, 160)).slice(-60) };
  const chatPresented = (Array.isArray(src.chatPresented) ? src.chatPresented : [])
    .map(k => String(k).slice(0, 160)).slice(-200);
  // agentes personalizados (1.4.8, estilo Pierre): regra categoria/palavra + teto mensal
  const customRules = (Array.isArray(src.customRules) ? src.customRules : [])
    .filter(r => r && Number(r.cap) > 0 && (r.keyword || CATEGORIES.includes(r.category)))
    .slice(0, 10)
    .map(r => ({ id: String(r.id || uid()).slice(0, 80),
      label: String(r.label || 'Agente personalizado').slice(0, 60),
      keyword: r.keyword ? String(r.keyword).toLowerCase().slice(0, 40) : null,
      category: CATEGORIES.includes(r.category) ? r.category : null,
      cap: cents(r.cap), enabled: r.enabled !== false,
      createdAt: Number(r.createdAt) || Date.now() }));
  return { settings, findings, mission, notif, chatPresented, customRules };
}

function sanitizeNotifSettings(v) {
  const out = { ...NOTIF_DEFAULTS_DB };
  if (v && typeof v === 'object') {
    for (const k of ['weekly', 'daily', 'goals', 'limits', 'commitments']) out[k] = v[k] === undefined ? out[k] : Boolean(v[k]);
    if (/^\d{2}:\d{2}$/.test(v.dailyTime || '')) out.dailyTime = v.dailyTime;
  }
  return out;
}
function contributeGoal(goal, body) {
  const amount = cents(body.amount);
  const kind = body.kind === 'retirada' ? 'retirada' : 'aporte';
  if (!(amount > 0)) throw new Error('Informe um valor maior que zero.');
  if (kind === 'retirada' && amount > goal.saved)
    throw new Error('A retirada é maior que o valor guardado na meta.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : new Date().toISOString().slice(0, 10);
  let txId = null;
  if (body.accountId) {
    const acc = db.accounts.find(a => a.id === body.accountId && !a.archived);
    if (!acc) throw new Error('Conta não encontrada.');
    const t = normalizeTransaction({ type: kind === 'aporte' ? 'gasto' : 'entrada', amount, date,
      description: (kind === 'aporte' ? 'Aporte meta ' : 'Retirada da meta ') + goal.name,
      category: 'Outros', accountId: acc.id, source: 'meta' });
    db.transactions.push(t); txId = t.id;
  }
  goal.saved = cents(goal.saved + (kind === 'aporte' ? amount : -amount));
  goal.contributions = goal.contributions || [];
  goal.contributions.push({ id: uid(), amount: kind === 'aporte' ? amount : -amount,
    date, accountId: body.accountId || null, txId });
  return goal;
}
function applyOrganize(body) {
  let recategorized = 0, limits = 0;
  for (const group of (Array.isArray(body.recategorize) ? body.recategorize.slice(0, 30) : [])) {
    if (!CATEGORIES.includes(group.category) || !Array.isArray(group.ids)) continue;
    const ids = new Set(group.ids.slice(0, 2000));
    for (const t of db.transactions)
      if (ids.has(t.id) && t.type !== 'transferencia' && t.category !== group.category) {
        t.category = group.category; recategorized++;
      }
  }
  for (const l of (Array.isArray(body.limits) ? body.limits.slice(0, 30) : [])) {
    if (!CATEGORIES.includes(l.category) || !(Number(l.amount) > 0)) continue;
    const existing = db.limits.find(x => x.category === l.category);
    if (existing) existing.amount = cents(l.amount);
    else db.limits.push({ id: uid(), category: l.category, amount: cents(l.amount) });
    limits++;
  }
  return { recategorized, limits };
}
/* ---------- compromissos (dinheiro futuro) e plano de alocação (1.4.0) ---------- */
const COMMITMENT_KINDS = ['receber', 'pagar'];
const PLAN_ITEM_KINDS = ['meta', 'conta', 'reserva', 'livre', 'categoria', 'compromisso'];
function normalizePlanItem(it) {
  if (!it || typeof it !== 'object') return null;
  const amount = cents(it.amount);
  if (!(amount > 0)) return null;
  return { id: it.id || uid(),
    kind: PLAN_ITEM_KINDS.includes(it.kind) ? it.kind : 'livre',
    label: String(it.label || 'Parte do plano').slice(0, 60), amount,
    percent: Number(it.percent) > 0 ? Math.round(Number(it.percent) * 10) / 10 : null,
    goalId: it.goalId || null, goalName: it.goalName ? String(it.goalName).slice(0, 50) : null,
    accountId: it.accountId || null, accountName: it.accountName ? String(it.accountName).slice(0, 40) : null,
    category: CATEGORIES.includes(it.category) ? it.category : null };
}
function normalizePlan(plan) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.items)) return null;
  const items = plan.items.map(normalizePlanItem).filter(Boolean).slice(0, 12);
  if (!items.length) return null;
  return { items,
    status: ['rascunho', 'confirmado', 'executado'].includes(plan.status) ? plan.status : 'confirmado',
    note: plan.note ? String(plan.note).slice(0, 200) : null,
    createdAt: Number(plan.createdAt) || Date.now(),
    executedAt: Number(plan.executedAt) || null };
}
function normalizeCommitment(c) {
  if (!c || typeof c !== 'object') return null;
  const kind = COMMITMENT_KINDS.includes(c.kind) ? c.kind : 'receber';
  return { id: c.id || uid(), kind,
    description: String(c.description || (kind === 'receber' ? 'A receber' : 'A pagar')).slice(0, 80),
    amount: Math.max(0, cents(c.amount)),
    date: /^\d{4}-\d{2}-\d{2}$/.test(c.date || '') ? c.date : new Date().toISOString().slice(0, 10),
    accountId: c.accountId || null,
    category: CATEGORIES.includes(c.category) ? c.category : (kind === 'receber' ? 'Renda' : 'Outros'),
    recurrence: c.recurrence === 'mensal' ? 'mensal' : null,
    status: ['pendente', 'recebido', 'pago', 'cancelado'].includes(c.status) ? c.status : 'pendente',
    remind: c.remind !== false,
    plan: normalizePlan(c.plan),
    txId: c.txId || null, settledAt: Number(c.settledAt) || null,
    createdAt: Number(c.createdAt) || Date.now() };
}
function normalizeNicoMemory(m) {
  // memória do Nico (1.4.8, estilo Tony): apelido + fatos. Fora do backup
  // por padrão (memoryInBackup=false); nunca guarda senha/chave/dado bancário.
  const out = { notes: [], planDraft: null, updatedAt: null, nickname: null, facts: [],
    briefingLastDate: '', memoryInBackup: false, lastTxId: null };
  if (!m || typeof m !== 'object') return out;
  if (Array.isArray(m.notes))
    out.notes = m.notes.filter(n => typeof n === 'string').map(n => n.slice(0, 200)).slice(-12);
  if (m.planDraft && typeof m.planDraft === 'object' && Array.isArray(m.planDraft.items)) {
    const items = m.planDraft.items.map(normalizePlanItem).filter(Boolean).slice(0, 12);
    if (items.length) out.planDraft = {
      commitmentId: m.planDraft.commitmentId || null,
      description: String(m.planDraft.description || 'Dinheiro a organizar').slice(0, 80),
      total: cents(m.planDraft.total), items, updatedAt: Number(m.planDraft.updatedAt) || Date.now() };
  }
  if (typeof m.nickname === 'string' && m.nickname.trim())
    out.nickname = m.nickname.trim().slice(0, 30);
  if (Array.isArray(m.facts))
    out.facts = m.facts.filter(f => f && typeof f.text === 'string' && f.text.trim())
      .slice(-30).map(f => ({ id: String(f.id || uid()).slice(0, 80),
        text: String(f.text).slice(0, 200), createdAt: Number(f.createdAt) || Date.now() }));
  if (/^\d{4}-\d{2}-\d{2}$/.test(m.briefingLastDate || '')) out.briefingLastDate = m.briefingLastDate;
  out.memoryInBackup = m.memoryInBackup === true;
  if (m.lastTxId) out.lastTxId = String(m.lastTxId).slice(0, 80);
  out.updatedAt = Number(m.updatedAt) || null;
  return out;
}
/* backup: memória (apelido/fatos) só entra se Pedro ligar a opção em
   Ajustes; briefing/último lançamento nunca vão. */
function memoryForBackup(mem) {
  const m = normalizeNicoMemory(mem);
  if (!m.memoryInBackup) { m.nickname = null; m.facts = []; }
  m.briefingLastDate = ''; m.lastTxId = null;
  return m;
}
function pendingCommitments() {
  return (db.commitments || []).filter(c => c.status === 'pendente')
    .sort((a, b) => a.date.localeCompare(b.date));
}
function commitmentProjection() {
  const today = new Date().toISOString().slice(0, 10);
  const monthEnd = today.slice(0, 8) + String(new Date(Date.UTC(
    Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0');
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const sum = (kind, until) => cents(pendingCommitments()
    .filter(c => c.kind === kind && c.date <= until).reduce((s, c) => s + c.amount, 0));
  const saldoTotal = cents(db.accounts.filter(a => !a.archived)
    .reduce((s, a) => s + accountBalance(a), 0));
  const recMes = sum('receber', monthEnd), pagMes = sum('pagar', monthEnd);
  const rec30 = sum('receber', in30), pag30 = sum('pagar', in30);
  return { saldoTotal, hoje: today, fimDoMes: monthEnd,
    aReceberAteFimDoMes: recMes, aPagarAteFimDoMes: pagMes,
    projecaoFimDoMes: cents(saldoTotal + recMes - pagMes),
    aReceber30Dias: rec30, aPagar30Dias: pag30,
    projecao30Dias: cents(saldoTotal + rec30 - pag30) };
}
function resolveAccountRef(ref) {
  if (!ref) return null;
  const byId = db.accounts.find(a => a.id === ref && !a.archived);
  if (byId) return byId;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const t = norm(ref);
  return db.accounts.find(a => !a.archived && norm(a.name) === t) ||
    db.accounts.find(a => !a.archived && t.length >= 3 && norm(a.name).includes(t)) || null;
}
function resolveGoalRef(ref) {
  if (!ref) return null;
  const byId = db.goals.find(g => g.id === ref);
  if (byId) return byId;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const t = norm(ref);
  return db.goals.find(g => norm(g.name) === t) ||
    db.goals.find(g => t.length >= 3 && (norm(g.name).includes(t) || t.includes(norm(g.name)))) || null;
}
function nextMonthlyDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return ny + '-' + String(nm).padStart(2, '0') + '-' + String(Math.min(d, last)).padStart(2, '0');
}
/* valida os itens do plano ANTES de mexer em qualquer saldo */
function validatePlanExecution(commitment, items, fromAccount) {
  const list = (Array.isArray(items) ? items : []).map(normalizePlanItem).filter(Boolean);
  const total = cents(list.reduce((s, i) => s + i.amount, 0));
  if (total > commitment.amount + 0.01)
    throw new Error('O plano soma ' + total.toFixed(2) + ', mais que o valor do compromisso (' +
      commitment.amount.toFixed(2) + '). Ajusta as partes antes de executar.');
  for (const item of list) {
    if (item.kind === 'meta' && !resolveGoalRef(item.goalId || item.goalName))
      throw new Error('Não achei a meta “' + (item.goalName || item.label) + '” do plano.');
    if ((item.kind === 'conta' || item.kind === 'reserva') && (item.accountId || item.accountName) &&
        !resolveAccountRef(item.accountId || item.accountName))
      throw new Error('Não achei a conta “' + (item.accountName || item.label) + '” do plano.');
    if (item.kind === 'meta' && !fromAccount)
      throw new Error('Para aportar na meta pelo plano, escolhe a conta onde o dinheiro caiu.');
  }
  return list;
}
function settleCommitment(commitment, body) {
  if (commitment.status !== 'pendente')
    throw new Error('Esse compromisso já foi baixado — não vou lançar de novo pra não duplicar.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date
    : new Date().toISOString().slice(0, 10);
  const account = body.accountId ? resolveAccountRef(body.accountId)
    : (commitment.accountId ? resolveAccountRef(commitment.accountId) : null);
  if (commitment.amount > 0 && !account)
    throw new Error('Escolhe a conta ' + (commitment.kind === 'receber' ? 'onde o dinheiro caiu.' : 'de onde saiu o pagamento.'));
  const executePlan = Boolean(body.executePlan && commitment.plan && commitment.plan.items.length);
  const planItems = executePlan
    ? validatePlanExecution(commitment, body.planItems || commitment.plan.items, account) : [];
  let tx = null;
  if (commitment.amount > 0) {
    tx = normalizeTransaction({ type: commitment.kind === 'receber' ? 'entrada' : 'gasto',
      amount: commitment.amount, date, description: commitment.description,
      category: commitment.category, accountId: account.id, source: 'compromisso' });
    db.transactions.push(tx);
  }
  commitment.status = commitment.kind === 'receber' ? 'recebido' : 'pago';
  commitment.settledAt = Date.now();
  commitment.txId = tx ? tx.id : null;
  if (account) commitment.accountId = account.id;
  const executed = [];
  if (executePlan) {
    for (const item of planItems) {
      if (item.kind === 'meta') {
        const goal = resolveGoalRef(item.goalId || item.goalName);
        contributeGoal(goal, { amount: item.amount, kind: 'aporte', accountId: account.id, date });
        executed.push('Aporte de ' + item.amount.toFixed(2) + ' na meta ' + goal.name);
      } else if (item.kind === 'conta' || (item.kind === 'reserva' && (item.accountId || item.accountName))) {
        const dest = resolveAccountRef(item.accountId || item.accountName);
        if (dest && account && dest.id !== account.id) {
          db.transactions.push(normalizeTransaction({ type: 'transferencia', amount: item.amount,
            date, description: 'Plano: ' + item.label, category: 'Outros',
            accountId: account.id, toAccountId: dest.id, source: 'plano' }));
          executed.push('Transferência de ' + item.amount.toFixed(2) + ' para ' + dest.name);
        } else executed.push(item.label + ': ' + item.amount.toFixed(2) + ' fica na conta');
      } else {
        executed.push(item.label + ': ' + item.amount.toFixed(2) + ' separado (fica na conta)');
      }
    }
    commitment.plan = { ...commitment.plan, items: planItems, status: 'executado', executedAt: Date.now() };
    if (db.nicoMemory && db.nicoMemory.planDraft &&
        db.nicoMemory.planDraft.commitmentId === commitment.id) db.nicoMemory.planDraft = null;
  }
  let next = null;
  if (commitment.recurrence === 'mensal') {
    next = normalizeCommitment({ ...commitment, id: uid(), date: nextMonthlyDate(commitment.date),
      status: 'pendente', txId: null, settledAt: null, createdAt: Date.now(),
      plan: commitment.plan ? { ...commitment.plan, status: 'confirmado', executedAt: null } : null });
    db.commitments.push(next);
  }
  return { commitment, transaction: tx, next, executed };
}
/* ações estruturadas da conversa: valida tudo antes, aplica tudo de uma vez */
function applyActions(actions) {
  const list = (Array.isArray(actions) ? actions : []).slice(0, 12);
  if (!list.length) throw new Error('Nenhuma ação para aplicar.');
  const today = new Date().toISOString().slice(0, 10);
  const dateOf = (a) => /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : today;
  // pré-validação (meta criada no mesmo lote pode receber aporte pelo nome)
  const newGoalNames = list.filter(a => a.type === 'meta' && a.name)
    .map(a => String(a.name).toLowerCase());
  for (const a of list) {
    if (!a || typeof a !== 'object') throw new Error('Ação inválida na proposta.');
    if (a.type === 'compromisso' || a.type === 'lembrete') {
      if (!(Number(a.amount) >= 0)) throw new Error('Compromisso sem valor válido.');
    } else if (a.type === 'plano') {
      const plan = normalizePlan({ items: a.items });
      if (!plan) throw new Error('Plano sem partes válidas.');
      const total = plan.items.reduce((s, i) => s + i.amount, 0);
      const base = Number(a.amount) > 0 ? Number(a.amount) : total;
      if (total > base + 0.01) throw new Error('As partes do plano somam mais que o valor a organizar.');
    } else if (a.type === 'meta') {
      if (!String(a.name || '').trim() || !(Number(a.target) > 0))
        throw new Error('Meta sem nome ou valor alvo.');
    } else if (a.type === 'limite') {
      if (!CATEGORIES.includes(a.category) || !(Number(a.amount) > 0))
        throw new Error('Limite sem categoria ou teto válido.');
    } else if (a.type === 'aporte') {
      if (!(Number(a.amount) > 0)) throw new Error('Aporte sem valor válido.');
      if (!resolveGoalRef(a.goalId || a.goalName) &&
          !newGoalNames.includes(String(a.goalName || '').toLowerCase()))
        throw new Error('Não achei a meta “' + (a.goalName || '') + '”.');
    } else if (a.type === 'recategorizar') {
      if (!CATEGORIES.includes(a.category)) throw new Error('Categoria inválida para recategorizar.');
    } else if (['gasto', 'entrada', 'transferencia'].includes(a.type)) {
      if (!(Number(a.amount) > 0)) throw new Error('Lançamento sem valor válido.');
      if (!resolveAccountRef(a.accountId || a.accountName) &&
          db.accounts.filter(x => !x.archived).length !== 1)
        throw new Error('Não identifiquei a conta do lançamento “' + (a.description || '') + '”.');
      if (a.type === 'transferencia' && !resolveAccountRef(a.toAccountId || a.toAccountName))
        throw new Error('Não identifiquei a conta de destino da transferência.');
    } else throw new Error('Tipo de ação não suportado: ' + a.type);
  }
  const singleAccount = () => {
    const act = db.accounts.filter(x => !x.archived);
    return act.length === 1 ? act[0] : null;
  };
  const applied = [];
  for (const a of list) {
    if (a.type === 'compromisso' || a.type === 'lembrete') {
      const acc = resolveAccountRef(a.accountId || a.accountName);
      const c = normalizeCommitment({ kind: a.kind === 'pagar' ? 'pagar' : 'receber',
        description: a.description, amount: a.amount, date: dateOf(a),
        accountId: acc ? acc.id : null, category: a.category,
        recurrence: a.recurrence, plan: a.plan });
      db.commitments.push(c);
      applied.push({ type: a.type, id: c.id,
        label: (c.kind === 'receber' ? 'A receber: ' : 'A pagar: ') + c.description });
    } else if (a.type === 'plano') {
      const plan = normalizePlan({ items: a.items, status: 'confirmado', note: a.note });
      let c = a.commitmentId ? db.commitments.find(x => x.id === a.commitmentId) : null;
      if (!c) {
        const acc = resolveAccountRef(a.accountId || a.accountName);
        c = normalizeCommitment({ kind: a.kind === 'pagar' ? 'pagar' : 'receber',
          description: a.description || 'Dinheiro a organizar',
          amount: Number(a.amount) > 0 ? a.amount : plan.items.reduce((s, i) => s + i.amount, 0),
          date: dateOf(a), accountId: acc ? acc.id : null, category: a.category,
          recurrence: a.recurrence });
        db.commitments.push(c);
      }
      c.plan = plan;
      if (db.nicoMemory) db.nicoMemory.planDraft = null;
      applied.push({ type: 'plano', id: c.id, label: 'Plano salvo para ' + c.description });
    } else if (a.type === 'meta') {
      const g = normalizeGoal({ name: a.name, target: a.target, saved: a.saved || 0,
        deadline: a.deadline || null, icon: a.icon || '🎯', color: a.color || '#2fbf71' });
      db.goals.push(g);
      applied.push({ type: 'meta', id: g.id, label: 'Meta ' + g.name });
    } else if (a.type === 'limite') {
      const existing = db.limits.find(l => l.category === a.category);
      if (existing) existing.amount = cents(a.amount);
      else db.limits.push({ id: uid(), category: a.category, amount: cents(a.amount) });
      applied.push({ type: 'limite', label: 'Limite de ' + a.category });
    } else if (a.type === 'aporte') {
      const goal = resolveGoalRef(a.goalId || a.goalName);
      const acc = resolveAccountRef(a.accountId || a.accountName);
      contributeGoal(goal, { amount: a.amount, kind: 'aporte',
        accountId: acc ? acc.id : null, date: dateOf(a) });
      applied.push({ type: 'aporte', id: goal.id, label: 'Aporte na meta ' + goal.name });
    } else if (a.type === 'recategorizar') {
      let ids = Array.isArray(a.ids) ? a.ids : [];
      if (!ids.length && a.descriptionContains) {
        const norm = (s) => String(s || '').toLowerCase().normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        const needle = norm(a.descriptionContains);
        ids = db.transactions.filter(t => t.type !== 'transferencia' &&
          norm(t.description).includes(needle)).map(t => t.id);
      }
      const r = applyOrganize({ recategorize: [{ ids, category: a.category }], limits: [] });
      applied.push({ type: 'recategorizar',
        label: r.recategorized + ' item(ns) para ' + a.category });
    } else { // gasto | entrada | transferencia
      const acc = resolveAccountRef(a.accountId || a.accountName) || singleAccount();
      const dest = a.type === 'transferencia'
        ? resolveAccountRef(a.toAccountId || a.toAccountName) : null;
      const t = normalizeTransaction({ type: a.type, amount: a.amount, date: dateOf(a),
        description: a.description || a.type, category: a.category,
        accountId: acc.id, toAccountId: dest ? dest.id : null, source: 'nico' });
      if (!validTransaction(t)) throw new Error('Lançamento inválido: ' + (a.description || a.type));
      db.transactions.push(t);
      applied.push({ type: a.type, id: t.id, label: t.description });
    }
  }
  return applied;
}

function richSummaryForAI(month) {
  const base = financialSummary(month);
  const [y, m] = month.split('-').map(Number);
  const prevMonths = [1, 2, 3].map(i =>
    monthSummary(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7)));
  const medias = {};
  for (const s of prevMonths)
    for (const [cat, val] of Object.entries(s.porCategoria))
      medias[cat] = Math.round(((medias[cat] || 0) + val / 3) * 100) / 100;
  const proj = commitmentProjection();
  return { ...base,
    mediasPorCategoria3Meses: medias,
    metas: db.goals.map(g => ({ nome: g.name, alvo: g.target, guardado: g.saved,
      falta: Math.max(0, Math.round((g.target - g.saved) * 100) / 100), prazo: g.deadline })),
    limites: db.limits.map(l => ({ categoria: l.category, teto: l.amount,
      usadoNoMes: base.mesAtual.porCategoria[l.category] || 0 })),
    compromissosPendentes: pendingCommitments().slice(0, 20).map(c => ({
      tipo: c.kind === 'receber' ? 'a receber' : 'a pagar', descricao: c.description,
      valor: c.amount, data: c.date, recorrente: c.recurrence === 'mensal',
      conta: (db.accounts.find(a => a.id === c.accountId) || {}).name || null,
      temPlano: Boolean(c.plan) })),
    projecao: proj,
    planoEmAndamento: db.nicoMemory && db.nicoMemory.planDraft ? {
      descricao: db.nicoMemory.planDraft.description, total: db.nicoMemory.planDraft.total,
      partes: db.nicoMemory.planDraft.items.map(i => ({ rotulo: i.label, valor: i.amount, tipo: i.kind })) } : null,
    combinados: db.nicoMemory ? db.nicoMemory.notes : [],
    apelido: db.nicoMemory ? db.nicoMemory.nickname : null,
    memoriaDoNico: db.nicoMemory ? db.nicoMemory.facts.map(f => maskForAI(f.text)) : [],
    agentesDoNico: agentsSummaryForAI(db.agents) };
}

function agentsSummaryForAI(agents) {
  const a = sanitizeAgentsData(agents);
  const nomes = { vigia: 'Nico Vigia', arrumador: 'Nico Arrumador', sentinela: 'Nico Sentinela',
    missao: 'Nico Missão', reclamao: 'Nico Reclamão' };
  const base = Object.keys(nomes).map(id => {
    const achados = a.findings.filter(f => f.agent === id && f.status === 'novo');
    const missao = id === 'missao' && a.mission && a.mission.status !== 'dispensada'
      ? [{ titulo: a.mission.title, status: a.mission.status }] : [];
    return { agente: nomes[id], ligado: a.settings[id],
      achadosPendentes: [...achados.map(f => ({ titulo: f.title, tipo: f.kind })), ...missao] };
  });
  for (const r of a.customRules || []) {
    const achados = a.findings.filter(f => f.agent === 'personalizado' &&
      f.key.startsWith('custom:' + r.id + ':') && f.status === 'novo');
    base.push({ agente: 'Agente personalizado: ' + r.label, ligado: r.enabled !== false,
      tetoMensal: r.cap, categoria: r.category, palavraChave: r.keyword,
      achadosPendentes: achados.map(f => ({ titulo: f.title, tipo: f.kind })) });
  }
  return base;
}
function nicoSystemPrompt(resumo) {
  return [
    'Você é o Nico, o gato da toca. e parceiro financeiro do Pedro. Converse como gente: português brasileiro informal e direto, entende gíria, frase incompleta e o jeito dele de falar ("esse dinheiro eu vou receber tal dia, aí eu vou organizar..."). Nada de robô de formulário: se ele só quer conversar, opinar ou simular, converse — não force lançamento.',
    'Você pode: responder perguntas abertas sobre as finanças dele, opinar sobre organização, simular cenários ("se eu guardar 50 por semana..."), montar planos de divisão do dinheiro que vai entrar, e propor ações para ele confirmar na tela.',
    'NÚMEROS: use somente os valores do resumo calculado pelo app abaixo e valores que o próprio Pedro disser na conversa. Nunca invente saldo, gasto, média ou data. Em simulação, mostre a conta com os números dados e deixe claro que é hipótese. Se faltar um dado importante (valor, dia, conta), pergunte UMA coisa por vez, de forma natural.',
    'DINHEIRO FUTURO: "vou receber", "vai cair", "tenho que pagar", "vence dia X" é compromisso futuro, NÃO lançamento de hoje. Proponha ação "compromisso". Só é gasto/entrada de hoje se ele falar no passado ("gastei", "recebi", "entrou").',
    'PLANO: se ele quer organizar/separar/dividir um dinheiro que vai entrar, proponha ação "plano" com as partes somando o total (meta, conta, reserva, livre, categoria), usando o histórico dele (médias, metas, contas a pagar próximas) como base e explicando o porquê em 1-2 frases. Se ele pedir ajuste ("guarda mais pra meta", "deixa 50 pra lanche"), devolva o plano inteiro ajustado, somando o mesmo total. A ação plano já cria o compromisso do dinheiro — não proponha compromisso separado para o mesmo valor.',
    'AÇÕES: você pode propor VÁRIAS ações de uma vez. Nada é gravado sem ele confirmar nos cartões da tela — nunca diga que já gravou, lançou ou criou. Nunca invente conta, meta ou valor: use os nomes exatos do resumo ou null.',
    'AGENTES: você tem cinco modos vigiando as contas dele — Nico Vigia (cobrança duplicada, assinatura que subiu, categoria fora do padrão), Nico Arrumador (lançamento em Outros/categoria errada), Nico Sentinela (limite e sobra do mês), Nico Missão (missão leve semanal) e Nico Reclamão (gasto muito fora do padrão). O estado real deles está em agentesDoNico no resumo: cite só achados que estiverem lá, nunca invente achado nem diga que um agente está ligado se estiver desligado. Quando a situação combinar com um agente, sugira esse agente pelo nome (ex.: cobrança estranha → Vigia; medo de estourar o mês → Sentinela) e ofereça mostrar o que ele achou — o app resolve o resto com botões na tela.',
    'MEMÓRIA: apelido e fatos que ele pediu pra guardar estão em apelido/memoriaDoNico — use o apelido naturalmente e respeite os fatos, sem inventar memória nova. Guardar/esquecer fato, corrigir lançamento, criar agente personalizado e perguntas de número exato o app resolve localmente; se ele pedir isso, diga que pode falar direto (ex.: "lembra que...", "esquece isso", "corrige: foi 45") que você cuida aqui no chat.',
    'Não recomende investimentos nem produtos financeiros. Transferência entre contas próprias não é gasto nem entrada. Respostas curtas a médias, sem melosidade, pode usar no máximo um emoji.',
    'Categorias válidas: ' + CATEGORIES.join(', ') + '.',
    'Responda APENAS com JSON válido: {"reply":"texto da conversa","actions":[],"chips":["resposta curta opcional"]}',
    'Tipos de ação: {"type":"compromisso","kind":"receber|pagar","amount":200,"description":"Pé de meia","date":"AAAA-MM-DD","accountName":"nome exato ou null","category":"Renda","recurrence":"mensal ou null"} · {"type":"plano","amount":200,"description":"Pé de meia","date":"AAAA-MM-DD","accountName":null,"items":[{"kind":"meta|conta|reserva|livre|categoria","label":"Meta notebook","amount":80,"goalName":"notebook ou null","accountName":null,"category":null}]} · {"type":"gasto|entrada","amount":18,"description":"Lanche","category":"Alimentação","accountName":null,"date":"AAAA-MM-DD"} · {"type":"transferencia","amount":50,"accountName":"origem","toAccountName":"destino","date":"AAAA-MM-DD"} · {"type":"meta","name":"notebook","target":500,"saved":0,"deadline":"AAAA-MM-DD ou null"} · {"type":"limite","category":"Alimentação","amount":300} · {"type":"aporte","goalName":"notebook","amount":50,"accountName":null} · {"type":"recategorizar","category":"Alimentação","descriptionContains":"ifood"} · {"type":"lembrete","kind":"pagar","description":"pagar o curso","amount":80,"date":"AAAA-MM-DD"}',
    'Hoje é ' + new Date().toISOString().slice(0, 10) + '. Resumo calculado pelo app (R$): ' + JSON.stringify(resumo),
  ].join('\n');
}
function parseNicoReply(raw) {
  let parsed = { reply: String(raw || '').trim(), actions: [], chips: [] };
  try {
    const cleaned = String(raw || '').replace(/^```json?|```$/g, '').trim();
    const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
    const j = JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned);
    if (j && typeof j.reply === 'string') parsed = {
      reply: j.reply,
      actions: Array.isArray(j.actions) ? j.actions.slice(0, 12) : [],
      chips: Array.isArray(j.chips) ? j.chips.filter(c => typeof c === 'string').slice(0, 4) : [] };
    // compatibilidade com o formato antigo de proposta única
    if (!parsed.actions.length && j && j.proposal && Number(j.proposal.amount) > 0)
      parsed.actions = [{ ...j.proposal, type: j.proposal.type || 'gasto' }];
  } catch (e) { /* texto puro vira conversa */ }
  if (!parsed.reply) parsed.reply = 'Tô aqui. Me conta melhor o que você quer fazer com esse dinheiro?';
  parsed.reply = parsed.reply.slice(0, 2500);
  return parsed;
}

ensureDbShape();


/* ---------------- Meu Pluggy / Open Finance pessoal (1.4.5) ----------------
   Opcional por conta. Credenciais: variáveis de ambiente OU arquivo
   pluggy.json no DATA_DIR (0600), gravado só pela rota autenticada de
   Ajustes. Nunca voltam ao frontend, nunca entram no backup/ZIP. */
const PLUGGY_FILE = path.join(DATA_DIR, 'pluggy.json');
let pluggyCfg = {};
try {
  if (fs.existsSync(PLUGGY_FILE)) pluggyCfg = JSON.parse(fs.readFileSync(PLUGGY_FILE, 'utf8')) || {};
} catch (e) { console.error('Não consegui ler a configuração do Meu Pluggy.'); pluggyCfg = {}; }
function pluggyEnvCfg() {
  const itemIds = String(process.env.PLUGGY_ITEM_IDS || '').split(/[\s,;]+/).filter(Boolean);
  if (process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET)
    return { clientId: process.env.PLUGGY_CLIENT_ID,
      clientSecret: process.env.PLUGGY_CLIENT_SECRET, itemIds, fromEnv: true };
  return null;
}
function pluggyEffectiveCfg(override) {
  if (override && override.clientId)
    return { clientId: String(override.clientId),
      clientSecret: String(override.clientSecret || pluggyCfg.clientSecret || ''),
      itemIds: Array.isArray(override.itemIds) ? override.itemIds : [] };
  const env = pluggyEnvCfg();
  if (env) return { ...env, itemIds: env.itemIds.length ? env.itemIds : (pluggyCfg.itemIds || []) };
  return pluggyCfg;
}
function pluggyPublicMeta() {
  const cfg = pluggyEffectiveCfg();
  return { configured: Boolean(cfg.clientId && cfg.clientSecret && (cfg.itemIds || []).length),
    itemIds: Array.isArray(cfg.itemIds) ? cfg.itemIds : [],
    lastSyncAt: pluggyCfg.lastSyncAt || null,
    lastAutoSyncDate: pluggyCfg.lastAutoSyncDate || null,
    firstSyncDone: Boolean(pluggyCfg.firstSyncDone),
    itemStatus: pluggyCfg.itemStatus || {} };
}
function savePluggyCfg() {
  const tmp = PLUGGY_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(pluggyCfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, PLUGGY_FILE);
  try { fs.chmodSync(PLUGGY_FILE, 0o600); } catch (e) { /* sistema sem chmod */ }
}
let pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };
async function pluggyProxy(pathname, override) {
  const allowed = /^\/(items\/[0-9a-fA-F-]{36}|accounts\?itemId=[0-9a-fA-F-]{36}|v2\/transactions\?[A-Za-z0-9\-._~!$&'()*+,;=:@\/?%]+)$/;
  if (!allowed.test(pathname || '')) {
    const e = new Error('Consulta Pluggy não permitida.'); e.status = 400; throw e;
  }
  const cfg = pluggyEffectiveCfg(override);
  if (!cfg.clientId || !cfg.clientSecret) {
    const e = new Error('Faltam as credenciais do Meu Pluggy em Ajustes → Bancos conectados.');
    e.status = 400; throw e;
  }
  let apiKey = pluggyApiKeyCache.key;
  if (!apiKey || pluggyApiKeyCache.clientId !== cfg.clientId || Date.now() >= pluggyApiKeyCache.expiresAt) {
    let authRes;
    try {
      authRes = await fetch('https://api.pluggy.ai/auth', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: cfg.clientId, clientSecret: cfg.clientSecret }) });
    } catch {
      const e = new Error('Sem conexão do servidor com a Pluggy. Tenta de novo em instantes — o app segue manual.');
      e.status = 502; throw e;
    }
    const authData = await authRes.json().catch(() => ({}));
    if (!authRes.ok || !authData.apiKey) {
      const e = new Error('Pluggy recusou a autenticação.');
      e.status = authRes.status; e.pluggy = authData; throw e;
    }
    apiKey = authData.apiKey;
    pluggyApiKeyCache = { key: apiKey, clientId: cfg.clientId, expiresAt: Date.now() + 100 * 60 * 1000 };
  }
  let res;
  try {
    res = await fetch('https://api.pluggy.ai' + pathname, { headers: { 'X-API-KEY': apiKey } });
  } catch {
    const e = new Error('Sem conexão do servidor com a Pluggy. Tenta de novo em instantes — o app segue manual.');
    e.status = 502; throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };
    const e = new Error('Pluggy respondeu erro.');
    e.status = res.status; e.pluggy = data; throw e;
  }
  return data;
}
function pluggySanitizeBackup(data) {
  const clean = JSON.parse(JSON.stringify(data));
  clean.accounts = (clean.accounts || []).map(a => {
    const { pluggyAccountId, pluggyItemId, pluggySyncEnabled, ...rest } = a; return rest;
  });
  clean.transactions = (clean.transactions || []).map(t => {
    const { externalId, externalIds, providerId, ...rest } = t; return rest;
  });
  delete clean.pluggy;
  return clean;
}

/* ---------- Pluggy: aplicar vínculos/sincronização no banco local ---------- */
function pluggyApplyMappings(body) {
  const mappings = Array.isArray(body.mappings) ? body.mappings.slice(0, 30) : [];
  const targets = mappings.map(m => m.target).filter(t => t && t !== 'create' && t !== 'ignore');
  if (new Set(targets).size !== targets.length)
    throw new Error('Duas contas do banco não podem vincular à mesma conta da toca.');
  const colors = { inter: '#e07856', 'mercado pago': '#6f8fa3', nubank: '#8a7ca8' };
  let linked = 0, created = 0, manual = 0;
  for (const m of mappings) {
    if (!m.pluggyAccountId) continue;
    const previous = db.accounts.find(a => a.pluggyAccountId === m.pluggyAccountId);
    if (m.target === 'ignore') {
      if (previous) { delete previous.pluggyAccountId; delete previous.pluggyItemId;
        delete previous.pluggySyncEnabled; }
      manual++; continue;
    }
    let acc = m.target === 'create' ? previous
      : db.accounts.find(a => a.id === m.target && !a.archived);
    if (m.target !== 'create' && !acc) throw new Error('Conta da toca. não encontrada para vincular.');
    if (!acc) {
      const bank = String(m.bank || 'Banco').slice(0, 40);
      const isCard = m.type === 'CREDIT' || m.subtype === 'CREDIT_CARD';
      acc = { id: uid(),
        name: (isCard ? 'Cartão ' : '') + bank,
        institution: bank,
        type: isCard ? 'Cartão de crédito' : (m.subtype === 'SAVINGS_ACCOUNT' ? 'Poupança' : 'Conta corrente'),
        color: colors[String(bank).toLowerCase()] || '#2fbf71',
        initialBalance: 0, archived: false };
      db.accounts.push(acc); created++;
    } else linked++;
    if (previous && previous.id !== acc.id) {
      delete previous.pluggyAccountId; delete previous.pluggyItemId; delete previous.pluggySyncEnabled;
    }
    acc.pluggyAccountId = String(m.pluggyAccountId);
    acc.pluggyItemId = String(m.itemId || '');
    if (acc.pluggySyncEnabled === undefined) acc.pluggySyncEnabled = true;
    if (!acc.institution && m.bank) acc.institution = String(m.bank).slice(0, 40);
    if ((m.type === 'CREDIT' || m.subtype === 'CREDIT_CARD') && !/cart/i.test(acc.type || ''))
      acc.type = 'Cartão de crédito';
  }
  return { linked, created, manual };
}
function pluggySetAccountMode(body) {
  const acc = db.accounts.find(a => a.id === body.accountId);
  if (!acc) throw new Error('Conta não encontrada.');
  if (body.mode === 'manual') {
    delete acc.pluggyAccountId; delete acc.pluggyItemId; delete acc.pluggySyncEnabled;
  } else if (body.mode === 'pausada') {
    if (!acc.pluggyAccountId) throw new Error('Essa conta já é manual.');
    acc.pluggySyncEnabled = false;
  } else if (body.mode === 'conectada') {
    if (!acc.pluggyAccountId) throw new Error('Essa conta não tem vínculo Open Finance — vincula em Ajustes.');
    acc.pluggySyncEnabled = true;
  } else throw new Error('Modo inválido.');
  return { ok: true, accountId: acc.id, mode: body.mode };
}
function pluggyApplySync(body) {
  const items = Array.isArray(body.transactions) ? body.transactions.slice(0, 10000) : [];
  const links = Array.isArray(body.links) ? body.links.slice(0, 10000) : [];
  const balances = Array.isArray(body.balances) ? body.balances.slice(0, 30) : [];
  const externalOf = (t) => [t.externalId, ...(t.externalIds || [])].filter(Boolean).map(String);
  const knownExternal = new Set(db.transactions.flatMap(externalOf));
  let inserted = 0, duplicates = 0, invalid = 0, linked = 0;
  for (const link of links) {
    const t = db.transactions.find(x => x.id === link.txId);
    if (!t || !link.externalId || knownExternal.has(String(link.externalId))) continue;
    t.externalId = String(link.externalId);
    t.externalIds = [...new Set([...(t.externalIds || []), String(link.externalId)])];
    knownExternal.add(String(link.externalId));
    linked++;
  }
  for (const item of items) {
    const ext = externalOf(item);
    if (ext.some(id => knownExternal.has(id))) { duplicates++; continue; }
    const t = normalizeTransaction({ ...item, source: 'pluggy' });
    if (!validTransaction(t)) { invalid++; continue; }
    db.transactions.push(t);
    ext.forEach(id => knownExternal.add(id));
    inserted++;
  }
  for (const b of balances) {
    const acc = db.accounts.find(a => a.id === b.accountId && a.pluggyAccountId);
    if (!acc || !Number.isFinite(Number(b.targetBalance))) continue;
    const diff = Math.round((Number(b.targetBalance) - accountBalance(acc)) * 100) / 100;
    acc.initialBalance = Math.round((Number(acc.initialBalance || 0) + diff) * 100) / 100;
  }
  return { inserted, duplicates, invalid, linked };
}
function pluggyDisconnectLocal() {
  for (const acc of db.accounts) {
    delete acc.pluggyAccountId; delete acc.pluggyItemId; delete acc.pluggySyncEnabled;
  }
  for (const t of db.transactions) {
    delete t.externalId; delete t.externalIds; delete t.providerId;
  }
  return { ok: true };
}

/* ---------------- API ---------------- */
async function handleApi(req, res, url) {
  const route = url.pathname;
  if (route === '/api/login' && req.method === 'POST') {
    if (!APP_PASSWORD) return sendJson(res, 503, { error: 'Servidor sem APP_PASSWORD configurada. Defina a variável de ambiente APP_PASSWORD e reinicie — por segurança, o acesso fica bloqueado até lá.' });
    const body = await readBody(req);
    if (!passwordOk(body.password)) return sendJson(res, 401, { error: 'Senha incorreta.' });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(signSession())}; HttpOnly; Path=/; Max-Age=${SESSION_MS / 1000}; SameSite=Lax` +
        (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''),
    });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (!isAuthed(req)) return sendJson(res, 401, { error: 'Não autenticado.', needsLogin: true, configured: Boolean(APP_PASSWORD) });

  if (route === '/api/logout' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax` });
    return res.end('{"ok":true}');
  }
  if (route === '/api/state' && req.method === 'GET') {
    return sendJson(res, 200, {
      accounts: db.accounts.map(a => ({ ...a, balance: accountBalance(a) })),
      transactions: db.transactions, chat: db.chat, goals: db.goals, limits: db.limits,
      commitments: db.commitments, nicoMemory: db.nicoMemory,
      notifSettings: db.notifSettings, agents: db.agents, categories: CATEGORIES,
      aiConfigured: Boolean(GROQ_API_KEY), pluggy: pluggyPublicMeta(),
    });
  }
  if (route === '/api/accounts' && req.method === 'POST') {
    const b = await readBody(req);
    if (!String(b.name || '').trim()) return sendJson(res, 400, { error: 'Dá um nome pra conta.' });
    const acc = { id: uid(), name: String(b.name).trim().slice(0, 40), institution: String(b.institution || '').slice(0, 40),
      type: String(b.type || 'Conta').slice(0, 30), color: /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#2fbf71',
      initialBalance: cents(b.initialBalance), archived: false };
    db.accounts.push(acc); save();
    return sendJson(res, 201, { ...acc, balance: accountBalance(acc) });
  }
  const accMatch = route.match(/^\/api\/accounts\/([\w-]+)$/);
  if (accMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const acc = db.accounts.find(a => a.id === accMatch[1]);
    if (!acc) return sendJson(res, 404, { error: 'Conta não encontrada.' });
    if (req.method === 'DELETE') {
      if (db.transactions.some(t => t.accountId === acc.id || t.toAccountId === acc.id))
        return sendJson(res, 409, { error: 'Conta com lançamentos não pode ser excluída — arquive ela.' });
      db.accounts = db.accounts.filter(a => a.id !== acc.id); save();
      return sendJson(res, 200, { ok: true });
    }
    const b = await readBody(req);
    Object.assign(acc, { name: String(b.name ?? acc.name).slice(0, 40), institution: String(b.institution ?? acc.institution).slice(0, 40),
      type: String(b.type ?? acc.type).slice(0, 30), initialBalance: cents(b.initialBalance ?? acc.initialBalance),
      archived: Boolean(b.archived ?? acc.archived) });
    if (/^#[0-9a-f]{6}$/i.test(b.color || '')) acc.color = b.color;
    save(); return sendJson(res, 200, { ...acc, balance: accountBalance(acc) });
  }
  if (route === '/api/transactions' && req.method === 'POST') {
    const b = await readBody(req);
    if (!validTransaction(b)) return sendJson(res, 400, { error: 'Lançamento inválido: confere valor, data e conta.' });
    const t = normalizeTransaction(b); db.transactions.push(t); save();
    return sendJson(res, 201, t);
  }
  const txMatch = route.match(/^\/api\/transactions\/([\w-]+)$/);
  if (txMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const idx = db.transactions.findIndex(t => t.id === txMatch[1]);
    if (idx < 0) return sendJson(res, 404, { error: 'Lançamento não encontrado.' });
    if (req.method === 'DELETE') { db.transactions.splice(idx, 1); save(); return sendJson(res, 200, { ok: true }); }
    const b = await readBody(req);
    const merged = { ...db.transactions[idx], ...b, id: txMatch[1] };
    if (!validTransaction(merged)) return sendJson(res, 400, { error: 'Lançamento inválido.' });
    db.transactions[idx] = normalizeTransaction(merged); save();
    return sendJson(res, 200, db.transactions[idx]);
  }
  if (route === '/api/import' && req.method === 'POST') {
    const b = await readBody(req);
    const items = Array.isArray(b.items) ? b.items.slice(0, 2000) : [];
    // duplicado por contagem: dois lançamentos idênticos legítimos no mesmo
    // extrato entram; reimportar o mesmo arquivo não duplica
    const existing = new Map();
    for (const t of db.transactions) existing.set(fingerprint(t), (existing.get(fingerprint(t)) || 0) + 1);
    const inBatch = new Map();
    let inserted = 0, duplicates = 0, invalid = 0;
    for (const item of items) {
      const t = normalizeTransaction({ ...item, accountId: b.accountId, source: 'importacao' });
      if (!validTransaction(t)) { invalid++; continue; }
      const fp = fingerprint(t);
      const nth = (inBatch.get(fp) || 0) + 1;
      inBatch.set(fp, nth);
      if (nth <= (existing.get(fp) || 0)) { duplicates++; continue; }
      db.transactions.push(t); inserted++;
    }
    save(); return sendJson(res, 200, { inserted, duplicates, invalid });
  }

  if (route === '/api/goals' && req.method === 'POST') {
    const b = await readBody(req);
    if (!String(b.name || '').trim() || !(Number(b.target) > 0))
      return sendJson(res, 400, { error: 'Confere nome e valor alvo da meta.' });
    const goal = normalizeGoal(b); db.goals.push(goal); save();
    return sendJson(res, 201, goal);
  }
  const goalContrib = route.match(/^\/api\/goals\/([\w-]+)\/contribute$/);
  if (goalContrib && req.method === 'POST') {
    const goal = db.goals.find(g => g.id === goalContrib[1]);
    if (!goal) return sendJson(res, 404, { error: 'Meta não encontrada.' });
    try { contributeGoal(goal, await readBody(req)); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    save(); return sendJson(res, 200, goal);
  }
  const goalMatch = route.match(/^\/api\/goals\/([\w-]+)$/);
  if (goalMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const idx = db.goals.findIndex(g => g.id === goalMatch[1]);
    if (idx < 0) return sendJson(res, 404, { error: 'Meta não encontrada.' });
    if (req.method === 'DELETE') { db.goals.splice(idx, 1); save(); return sendJson(res, 200, { ok: true }); }
    const b = await readBody(req);
    db.goals[idx] = normalizeGoal({ ...db.goals[idx], ...b, id: goalMatch[1],
      contributions: db.goals[idx].contributions, createdAt: db.goals[idx].createdAt });
    save(); return sendJson(res, 200, db.goals[idx]);
  }
  if (route === '/api/limits' && req.method === 'POST') {
    const b = await readBody(req);
    if (!CATEGORIES.includes(b.category) || !(Number(b.amount) > 0))
      return sendJson(res, 400, { error: 'Confere categoria e teto do limite.' });
    const existing = db.limits.find(l => l.category === b.category);
    if (existing) existing.amount = cents(b.amount);
    else db.limits.push({ id: uid(), category: b.category, amount: cents(b.amount) });
    save(); return sendJson(res, 200, { ok: true });
  }
  const limitMatch = route.match(/^\/api\/limits\/([\w-]+)$/);
  if (limitMatch && req.method === 'DELETE') {
    db.limits = db.limits.filter(l => l.id !== limitMatch[1]); save();
    return sendJson(res, 200, { ok: true });
  }

  if (route === '/api/commitments' && req.method === 'POST') {
    const c = normalizeCommitment(await readBody(req));
    db.commitments.push(c); save();
    return sendJson(res, 201, c);
  }
  const settleMatch = route.match(/^\/api\/commitments\/([\w-]+)\/settle$/);
  if (settleMatch && req.method === 'POST') {
    const c = db.commitments.find(x => x.id === settleMatch[1]);
    if (!c) return sendJson(res, 404, { error: 'Compromisso não encontrado.' });
    try {
      const r = settleCommitment(c, await readBody(req)); save();
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  const commitMatch = route.match(/^\/api\/commitments\/([\w-]+)$/);
  if (commitMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const idx = db.commitments.findIndex(x => x.id === commitMatch[1]);
    if (idx < 0) return sendJson(res, 404, { error: 'Compromisso não encontrado.' });
    if (req.method === 'DELETE') { db.commitments.splice(idx, 1); save(); return sendJson(res, 200, { ok: true }); }
    const b = await readBody(req);
    db.commitments[idx] = normalizeCommitment({ ...db.commitments[idx], ...b, id: commitMatch[1],
      txId: db.commitments[idx].txId, settledAt: db.commitments[idx].settledAt,
      createdAt: db.commitments[idx].createdAt });
    save(); return sendJson(res, 200, db.commitments[idx]);
  }
  if (route === '/api/actions' && req.method === 'POST') {
    try {
      const applied = applyActions((await readBody(req)).actions); save();
      return sendJson(res, 200, { applied });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (route === '/api/nico-memory' && req.method === 'POST') {
    db.nicoMemory = normalizeNicoMemory({ ...(db.nicoMemory || {}), ...(await readBody(req)),
      updatedAt: Date.now() });
    save(); return sendJson(res, 200, { ok: true, nicoMemory: db.nicoMemory });
  }
  if (route === '/api/organize/apply' && req.method === 'POST') {
    const r = applyOrganize(await readBody(req)); save();
    return sendJson(res, 200, r);
  }
  if (route === '/api/settings' && req.method === 'POST') {
    const b = await readBody(req);
    db.notifSettings = sanitizeNotifSettings(b.notifSettings); save();
    return sendJson(res, 200, { ok: true, notifSettings: db.notifSettings });
  }
  if (route === '/api/agents' && req.method === 'POST') {
    const b = await readBody(req);
    db.agents = sanitizeAgentsData(b.agents); save();
    return sendJson(res, 200, { ok: true, agents: db.agents });
  }
  if (route === '/api/chat-append' && req.method === 'POST') {
    const b = await readBody(req);
    if (b.user) db.chat.push({ role: 'user', content: String(b.user).slice(0, 1000), at: Date.now() });
    if (b.assistant) db.chat.push({ role: 'assistant', content: String(b.assistant).slice(0, 2500), at: Date.now() });
    db.chat = db.chat.slice(-100); save();
    return sendJson(res, 200, { ok: true });
  }
  if (route === '/api/pluggy/config' && req.method === 'POST') {
    const b = await readBody(req);
    if (b.clientId) pluggyCfg.clientId = String(b.clientId).trim().slice(0, 120);
    if (b.clientSecret) pluggyCfg.clientSecret = String(b.clientSecret).trim().slice(0, 300);
    if (Array.isArray(b.itemIds))
      pluggyCfg.itemIds = [...new Set(b.itemIds.map(x => String(x).trim()).filter(Boolean))].slice(0, 10);
    savePluggyCfg();
    return sendJson(res, 200, pluggyPublicMeta());
  }
  if (route === '/api/pluggy/meta' && req.method === 'POST') {
    const b = await readBody(req);
    for (const k of ['lastSyncAt', 'lastAutoSyncDate', 'firstSyncDone', 'itemStatus'])
      if (k in b) pluggyCfg[k] = b[k];
    savePluggyCfg();
    return sendJson(res, 200, pluggyPublicMeta());
  }
  if (route === '/api/pluggy/proxy' && req.method === 'POST') {
    const b = await readBody(req);
    try { return sendJson(res, 200, await pluggyProxy(String(b.path || ''), b.credentials || null)); }
    catch (e) {
      return sendJson(res, e.status || 502,
        { error: e.message, pluggy: e.pluggy || null });
    }
  }
  if (route === '/api/pluggy/mappings' && req.method === 'POST') {
    try { const r = pluggyApplyMappings(await readBody(req)); save(); return sendJson(res, 200, r); }
    catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (route === '/api/pluggy/account-mode' && req.method === 'POST') {
    try { const r = pluggySetAccountMode(await readBody(req)); save(); return sendJson(res, 200, r); }
    catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (route === '/api/pluggy/apply' && req.method === 'POST') {
    const r = pluggyApplySync(await readBody(req)); save(); return sendJson(res, 200, r);
  }
  if (route === '/api/pluggy/disconnect' && req.method === 'POST') {
    pluggyDisconnectLocal(); save();
    pluggyCfg = {};
    try { fs.unlinkSync(PLUGGY_FILE); } catch (e) { /* já não existia */ }
    pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };
    if (pluggyEnvCfg())
      return sendJson(res, 200, { ...pluggyPublicMeta(),
        warning: 'Vínculos apagados, mas ainda há credenciais Pluggy nas variáveis de ambiente do servidor — remove PLUGGY_* para desconectar de vez.' });
    return sendJson(res, 200, pluggyPublicMeta());
  }
  if (route === '/api/chat' && req.method === 'POST') return handleChat(req, res, await readBody(req));
  if (route === '/api/categorize' && req.method === 'POST') return handleCategorize(res, await readBody(req));
  if (route === '/api/transcribe' && req.method === 'POST') return handleTranscribe(req, res);
  if (route === '/api/export' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="backup-toca.json"' });
    return res.end(JSON.stringify(pluggySanitizeBackup({ exportedAt: new Date().toISOString(), version: 5, accounts: db.accounts, transactions: db.transactions, goals: db.goals, limits: db.limits, commitments: db.commitments, nicoMemory: memoryForBackup(db.nicoMemory), notifSettings: db.notifSettings, agents: db.agents }), null, 2));
  }
  if (route === '/api/import-backup' && req.method === 'POST') {
    const b = await readBody(req);
    if (!Array.isArray(b.accounts) || !Array.isArray(b.transactions))
      return sendJson(res, 400, { error: 'Arquivo de backup inválido.' });
    const cleanBackup = pluggySanitizeBackup(b);
    db.accounts = cleanBackup.accounts; db.transactions = cleanBackup.transactions;
    db.goals = Array.isArray(b.goals) ? b.goals : [];
    db.limits = Array.isArray(b.limits) ? b.limits : [];
    db.commitments = Array.isArray(b.commitments) ? b.commitments : [];
    db.nicoMemory = b.nicoMemory || null;
    db.notifSettings = b.notifSettings || null;
    db.agents = b.agents || null; // backup antigo (v1-v3) sem agentes: padrões
    ensureDbShape(); save();
    return sendJson(res, 200, { ok: true, accounts: db.accounts.length, transactions: db.transactions.length });
  }
  const sharedMatch = route.match(/^\/api\/shared\/([a-f0-9]+)$/);
  if (sharedMatch && req.method === 'GET') {
    const item = sharedFiles.get(sharedMatch[1]);
    sharedFiles.delete(sharedMatch[1]);
    if (!item || item.expires < Date.now())
      return sendJson(res, 404, { error: 'Extrato compartilhado expirado.' });
    return sendJson(res, 200, { name: item.name, mime: item.mime,
      multiple: item.multiple, base64: item.base64 });
  }
  sendJson(res, 404, { error: 'Rota não encontrada.' });
}


/* ---------------- extrato compartilhado (Web Share Target, 1.4.3) ----------------
   O arquivo fica só em memória, por poucos minutos, até o frontend buscar
   uma única vez e abrir a prévia de importação. Nada é gravado em disco
   nem importado sem confirmação do usuário. */
const sharedFiles = new Map();
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('grande')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function parseMultipartFile(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType || '');
  if (!match) return null;
  const boundary = Buffer.from('--' + (match[1] || match[2]).trim());
  const files = [];
  let pos = body.indexOf(boundary);
  while (pos >= 0) {
    const headerStart = pos + boundary.length + 2; // pula CRLF
    if (body[headerStart] === 45 && body[headerStart + 1] === 45) break; // -- final
    const headerEnd = body.indexOf('\r\n\r\n', headerStart);
    if (headerEnd < 0) break;
    const headers = body.slice(headerStart, headerEnd).toString('utf8');
    const next = body.indexOf(boundary, headerEnd + 4);
    if (next < 0) break;
    const data = body.slice(headerEnd + 4, next - 2); // tira CRLF antes do boundary
    const nameMatch = /filename="([^"]*)"/.exec(headers);
    const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headers);
    if (nameMatch && nameMatch[1])
      files.push({ name: nameMatch[1].split(/[\\/]/).pop(),
        mime: typeMatch ? typeMatch[1].trim() : 'application/octet-stream', data });
    pos = next;
  }
  return files;
}
async function handleShareTarget(req, res) {
  const redirect = (qs) => { res.writeHead(303, { Location: '/' + qs }); res.end(); };
  if (!isAuthed(req)) return redirect('?share_error=login');
  try {
    const body = await readRawBody(req, 16 * 1024 * 1024);
    const files = parseMultipartFile(body, req.headers['content-type']) || [];
    if (!files.length || !files[0].data.length) return redirect('?share_error=arquivo');
    const token = crypto.randomBytes(18).toString('hex');
    sharedFiles.set(token, {
      name: files[0].name.slice(0, 120), mime: files[0].mime,
      multiple: files.length > 1,
      base64: files[0].data.toString('base64'),
      expires: Date.now() + 10 * 60 * 1000,
    });
    for (const [k, v] of sharedFiles)
      if (v.expires < Date.now()) sharedFiles.delete(k);
    return redirect('?shared=' + token);
  } catch (e) {
    return redirect('?share_error=arquivo');
  }
}

/* ---------------- arquivos estáticos ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA: qualquer rota desconhecida devolve o shell
    const shell = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME['.html'] }); return res.end(fs.readFileSync(shell));
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || rel === '/sw.js' ? 'no-cache' : 'public, max-age=86400',
  });
  res.end(fs.readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/share-target' && req.method === 'POST')
      await handleShareTarget(req, res);
    else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Erro interno do servidor.' });
  }
});
server.listen(PORT, () => {
  console.log(`toca. rodando em http://localhost:${PORT}`);
  if (!APP_PASSWORD) console.warn('⚠️  APP_PASSWORD não definida: acesso bloqueado até configurar (veja o README).');
  if (!GROQ_API_KEY) console.warn('ℹ️  GROQ_API_KEY não definida: chat do assistente desativado, resto funciona.');
});
