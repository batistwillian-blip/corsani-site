'use strict';
// Integração com o ERP CH (módulo Integrador BI): contas a pagar.
// Dois modos:
//  - ponte (recomendado): um script no servidor da loja lê o CH na rede interna e ENVIA os títulos
//    para POST /api/ch/push, autenticado pela chave CH_PUSH_KEY. Nenhuma porta da loja fica aberta.
//  - busca direta: o painel chama o CH em CH_URL (exige o CH exposto na internet). Token em CH_TOKEN.
const crypto = require('crypto');

const CFG = {
  url: String(process.env.CH_URL || '').trim().replace(/\/+$/, ''),   // ex.: http://IP-OU-DOMINIO:8080
  token: String(process.env.CH_TOKEN || '').trim(),
  cnpj: String(process.env.CH_CNPJ || '').replace(/\D/g, ''),         // CNPJ da estrutura principal, só números
  empresa: String(process.env.CH_EMPRESA || '1').trim(),              // chave da empresa no CH
  everyMin: Math.max(5, Number(process.env.CH_SYNC_MIN || 15)),
  // horários de atualização (Brasília). Vazio = a cada CH_SYNC_MIN minutos.
  horarios: parseHorarios(process.env.CH_HORARIOS ?? '08:30,12:00,15:00,18:00'),
  backDays: 180,   // títulos com vencimento até 180 dias atrás (para pegar os pagos e os vencidos)
  aheadDays: 365,  // e até 1 ano à frente
};
function parseHorarios(txt) {
  const out = new Set();
  for (const x of String(txt).split(/[\s,;|]+/)) {
    const m = /^(\d{1,2})(?:[:h](\d{2}))?h?$/i.exec(x.trim());
    if (m && +m[1] < 24 && +(m[2] || 0) < 60) out.add(+m[1] * 60 + +(m[2] || 0));
  }
  return [...out].sort((a, b) => a - b);
}
const hhmm = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
// Brasília é UTC-3 o ano todo (sem horário de verão desde 2019)
const BR = -3 * 3600e3;
function dayStartBR(now) { const d = new Date(now + BR); d.setUTCHours(0, 0, 0, 0); return d.getTime() - BR; }
function nextRun(now = Date.now()) {
  const d0 = dayStartBR(now);
  for (const t of CFG.horarios) if (d0 + t * 60e3 > now) return d0 + t * 60e3;
  return d0 + 86400e3 + CFG.horarios[0] * 60e3;
}
function prevRun(now = Date.now()) {
  const d0 = dayStartBR(now);
  for (let i = CFG.horarios.length - 1; i >= 0; i--) if (d0 + CFG.horarios[i] * 60e3 <= now) return d0 + CFG.horarios[i] * 60e3;
  return d0 - 86400e3 + CFG.horarios[CFG.horarios.length - 1] * 60e3;
}

const PUSH_KEY = String(process.env.CH_PUSH_KEY || '').trim();
const pullOn = () => !!(CFG.url && CFG.token && CFG.cnpj);
const pushOn = () => PUSH_KEY.length >= 32;
const configured = () => pullOn() || pushOn();
const mode = () => (pushOn() ? 'ponte' : pullOn() ? 'direto' : null);

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS payables (
      chave INTEGER PRIMARY KEY,
      empresa INTEGER,
      documento TEXT NOT NULL DEFAULT '',
      status INTEGER,
      tipo INTEGER,
      parcela INTEGER,
      totparc INTEGER,
      data_conta TEXT,
      vencimento TEXT NOT NULL,
      valor_cents INTEGER NOT NULL,
      chave_clifor INTEGER,
      descricao TEXT NOT NULL DEFAULT '',
      data_pagamento TEXT,
      plano_cod TEXT NOT NULL DEFAULT '',
      plano_desc TEXT NOT NULL DEFAULT '',
      ativo INTEGER NOT NULL DEFAULT 1,
      alterado_em TEXT,
      synced_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payables_venc ON payables(vencimento);
  `);
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const chDate = (s) => s.split('-').reverse().join('.'); // 2026-12-01 -> 01.12.2026
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dateOnly = (v) => (v ? String(v).slice(0, 10) : null);

function privateHost() {
  try { const h = new URL(CFG.url).hostname; return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h); } catch { return false; }
}
async function fetchPagar(from, to) {
  if (privateHost()) throw new Error('O CH_URL usa um endereço interno da loja (localhost, 192.168…, 10.…). O servidor do painel fica fora da loja e precisa do IP externo ou de um domínio.');
  const url = `${CFG.url}/datasnap/rest/TCHAPI/Pagar/${CFG.cnpj}/${encodeURIComponent(CFG.empresa)}/${chDate(from)}/${chDate(to)}`;
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 30000);
  let res;
  try {
    res = await fetch(url, { headers: { 'X-Token': CFG.token, 'X-ChaveEmpresa': CFG.empresa, Accept: 'application/json' }, signal: ctrl.signal });
  } catch (e) {
    const code = e.cause?.code || '';
    const host = (() => { try { return new URL(CFG.url).host; } catch { return CFG.url; } })();
    const why = {
      UND_ERR_CONNECT_TIMEOUT: `ninguém respondeu em ${host}. A porta não está aberta para a internet (roteador ou firewall da loja), o endereço está errado ou o CHServerWeb está desligado`,
      ECONNREFUSED: `o endereço ${host} existe, mas recusou a conexão. O CHServerWeb não está rodando nessa porta ou o firewall do servidor está bloqueando`,
      ENOTFOUND: `o endereço ${host} não existe. Confira o CH_URL`,
      EHOSTUNREACH: `não há caminho até ${host}. Confira se o endereço é o IP externo, e não um IP interno da loja (192.168…)`,
      ECONNRESET: `a conexão com ${host} caiu no meio. Se o CH usa HTTPS, confira se o CH_URL começa com https://`,
    }[code];
    throw new Error(e.name === 'AbortError' ? 'O servidor do CH não respondeu em 30 segundos.' : `Não foi possível conectar ao CH: ${why || (code || e.message)}.`);
  } finally { clearTimeout(timer); }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('O CH recusou o token (X-Token). Confira o token gerado em CHServer > Configurações > Integrador BI.');
  if (!res.ok) throw new Error(`O CH respondeu com erro ${res.status}.`);
  let data; try { data = JSON.parse(text); } catch { throw new Error('O CH devolveu uma resposta que não é JSON.'); }
  const rows = Array.isArray(data?.result) ? data.result.flat(2).filter((r) => r && typeof r === 'object') : null;
  if (!rows) throw new Error('Formato de resposta do CH inesperado.');
  return rows;
}

// grava os títulos recebidos (da busca direta ou da ponte); remove os que sumiram da janela
function ingest(db, all, from, to) {
  const now = Date.now();
  const up = db.prepare(`INSERT INTO payables (chave, empresa, documento, status, tipo, parcela, totparc, data_conta, vencimento, valor_cents,
      chave_clifor, descricao, data_pagamento, plano_cod, plano_desc, ativo, alterado_em, synced_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(chave) DO UPDATE SET empresa=excluded.empresa, documento=excluded.documento, status=excluded.status, tipo=excluded.tipo,
      parcela=excluded.parcela, totparc=excluded.totparc, data_conta=excluded.data_conta, vencimento=excluded.vencimento,
      valor_cents=excluded.valor_cents, chave_clifor=excluded.chave_clifor, descricao=excluded.descricao, data_pagamento=excluded.data_pagamento,
      plano_cod=excluded.plano_cod, plano_desc=excluded.plano_desc, ativo=excluded.ativo, alterado_em=excluded.alterado_em, synced_at=excluded.synced_at`);
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const r of all) {
      const venc = dateOnly(r.VENCIMENTO); const chave = Number(r.CHAVE);
      if (!venc || !Number.isFinite(chave)) continue;
      up.run(chave, r.CHAVEEMPRESA ?? null, String(r.DOCUMENTO ?? ''), r.STATUS ?? null, r.TIPO ?? null, r.PARCELA ?? null, r.TOTPARC ?? null,
        dateOnly(r.DATACONTA), venc, Math.round(Number(r.VALOR || 0) * 100), r.CHAVECLIFOR ?? null, String(r.DESCRICAO ?? '').slice(0, 300),
        dateOnly(r.DATAPAGAMENTO), String(r.CODPLANOCTA ?? ''), String(r.DESCRPLANOCTA ?? ''), r.ATIVO === 0 ? 0 : 1, r.DATAHORAALT ? String(r.DATAHORAALT) : null, now);
      n++;
    }
    // títulos da janela que sumiram do CH (excluídos lá) saem daqui também
    db.prepare('DELETE FROM payables WHERE vencimento BETWEEN ? AND ? AND synced_at < ?').run(from, to, now);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}

// estado guardado no banco para sobreviver a reinícios (a ponte só manda dados nos horários agendados)
let state = { running: false, last_ok: null, last_try: null, last_error: null, count: 0, source: null };
function loadState(db) {
  try { const r = db.prepare("SELECT value FROM settings WHERE key = 'ch_state'").get(); if (r) state = { ...state, ...JSON.parse(r.value), running: false }; } catch { /* sem estado salvo */ }
}
function saveState(db) {
  const { last_ok, last_try, last_error, count, source } = state;
  db.prepare(`INSERT INTO settings (key, value) VALUES ('ch_state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(JSON.stringify({ last_ok, last_try, last_error, count, source }));
}
function ok(db, n, source = 'direto') {
  state = { ...state, last_ok: Date.now(), last_try: Date.now(), last_error: null, count: n, source };
  saveState(db); console.log(`[ch] contas a pagar atualizadas (${source}): ${n} títulos`);
}
function fail(db, msg, source = 'direto') {
  state = { ...state, last_try: Date.now(), last_error: String(msg).slice(0, 500), source };
  saveState(db); console.warn(`[ch] falha (${source}):`, state.last_error);
}

async function sync(db) {
  if (pushOn()) return state; // no modo ponte quem envia é a loja
  if (!pullOn()) { state.last_error = 'Integração não configurada.'; return state; }
  if (state.running) return state;
  state.running = true; state.last_try = Date.now();
  try {
    const t = today(), from = addDays(t, -CFG.backDays), to = addDays(t, CFG.aheadDays);
    // busca em blocos de ~2 meses para não pesar no servidor do CH
    const all = []; let a = from;
    while (a <= to) { const b = [addDays(a, 61), to].sort()[0]; all.push(...await fetchPagar(a, b)); a = addDays(b, 1); }
    const n = ingest(db, all, from, to);
    ok(db, n);
  } catch (e) {
    fail(db, e.message);
  } finally { state.running = false; }
  return state;
}

// ---------- ponte: dados enviados pelo servidor da loja ----------
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
function pushAuthorized(req) {
  if (!pushOn()) return false;
  const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || ''));
  return !!m && crypto.timingSafeEqual(sha(m[1]), sha(PUSH_KEY));
}
const validDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(new Date(s + 'T12:00:00Z')) && new Date(s + 'T12:00:00Z').toISOString().slice(0, 10) === s;

// corpo: { kind: 'pagar', from, to, ch: <resposta do CH, como veio> }  ou  { kind: 'erro', message }
function handlePush(db, b) {
  if (b && b.kind === 'erro') { fail(db, 'Ponte da loja: ' + String(b.message || 'erro sem descrição'), 'ponte'); return { ok: true }; }
  if (!b || b.kind !== 'pagar') return { error: 'Tipo de envio desconhecido.' };
  const { from, to } = b;
  if (!validDay(from) || !validDay(to) || from > to) return { error: 'Período inválido.' };
  if ((new Date(to) - new Date(from)) / 864e5 > 800) return { error: 'Período longo demais.' };
  const parts = Array.isArray(b.ch) ? b.ch : [b.ch];
  const rows = [];
  for (const c of parts) {
    if (!c || !Array.isArray(c.result)) return { error: 'Resposta do CH em formato inesperado.' };
    rows.push(...c.result.flat(2).filter((r) => r && typeof r === 'object'));
  }
  if (rows.length > 200000) return { error: 'Títulos demais em um envio.' };
  const n = ingest(db, rows, from, to);
  ok(db, n, 'ponte');
  return { ok: true, count: n };
}

function start(db) {
  init(db); loadState(db);
  if (pushOn()) { console.log('[ch] modo ponte: aguardando envios do servidor da loja em /api/ch/push.'); return; }
  if (PUSH_KEY) console.warn('[ch] CH_PUSH_KEY curta demais (mínimo 32 caracteres); modo ponte desligado.');
  if (!pullOn()) { console.log('[ch] integração com o CH desligada (defina CH_PUSH_KEY para a ponte).'); return; }
  setTimeout(() => sync(db), 3000);
  if (!CFG.horarios.length) { setInterval(() => sync(db), CFG.everyMin * 60e3).unref(); return; }
  console.log(`[ch] busca direta nos horários ${CFG.horarios.map(hhmm).join(', ')} (Brasília).`);
  const agenda = () => setTimeout(() => { sync(db); agenda(); }, Math.max(1000, nextRun() - Date.now() + 1000)).unref();
  agenda();
}

// atrasado: passou mais de 30 min de um horário agendado e nada chegou desde então
function late() {
  if (!configured() || !state.last_ok) return false;
  if (!CFG.horarios.length) return Date.now() - state.last_ok > Math.max(60, CFG.everyMin * 4) * 60e3;
  const ref = prevRun(Date.now() - 30 * 60e3);
  return state.last_ok < ref - 10 * 60e3;
}

const status = () => ({
  configured: configured(), mode: mode(), every_min: CFG.everyMin,
  horarios: CFG.horarios.map(hhmm), next_run: CFG.horarios.length ? nextRun() : null, late: late(),
  host: mode() === 'direto' ? new URL(CFG.url).host : null, insecure: mode() === 'direto' && CFG.url.startsWith('http://'), ...state,
});

module.exports = { start, sync, status, pushAuthorized, handlePush };
