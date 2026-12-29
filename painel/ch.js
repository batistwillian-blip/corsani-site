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
  // situação calculada na chegada: aberto | pago | baixado (quitado no CH sem data de pagamento)
  const cols = db.prepare('PRAGMA table_info(payables)').all().map((c) => c.name);
  if (!cols.includes('situacao')) db.exec("ALTER TABLE payables ADD COLUMN situacao TEXT");
  try { reclassificar(db); } catch (e) { console.warn('[ch] reclassificação:', e.message); }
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
// diagnóstico: guarda os campos que o CH manda e exemplos crus, para conferir como ele marca um título pago
function saveDiag(db, all) {
  const t = today(), keys = new Map(), dist = {};
  const bump = (f, v) => { const k = String(v ?? '∅'); dist[f] ??= {}; dist[f][k] = (dist[f][k] || 0) + 1; };
  const sem = all.filter((r) => !dateOnly(r.DATAPAGAMENTO) && dateOnly(r.VENCIMENTO) && dateOnly(r.VENCIMENTO) < t);
  for (const r of all) for (const [k, v] of Object.entries(r)) { const o = keys.get(k) || { n: 0, filled: 0, ex: null }; o.n++; if (v !== null && v !== '' && v !== 0) { o.filled++; o.ex ??= v; } keys.set(k, o); }
  // valores de campos curtos (status, tipo, situação…) entre os títulos "vencidos" sem data de pagamento e no total
  for (const [k] of keys) {
    const vals = new Set(all.slice(0, 5000).map((r) => r[k]));
    if (vals.size > 12) continue;
    for (const r of all) bump('todos.' + k, r[k]);
    for (const r of sem) bump('vencidos_sem_pagto.' + k, r[k]);
  }
  const pick = (list, n) => list.slice(0, n).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 120) : v])));
  const diag = { at: Date.now(), total: all.length, vencidos_sem_pagto: sem.length,
    campos: [...keys].map(([k, o]) => ({ campo: k, preenchido: o.filled, exemplo: typeof o.ex === 'string' ? o.ex.slice(0, 60) : o.ex })),
    valores: dist, exemplos_vencidos: pick(sem.sort((a, b) => String(b.VENCIMENTO).localeCompare(String(a.VENCIMENTO))), 6),
    exemplos_pagos: pick(all.filter((r) => dateOnly(r.DATAPAGAMENTO)), 3) };
  db.prepare("INSERT INTO settings (key, value) VALUES ('ch_diag', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(diag));
}
// sem envio novo ainda: monta o diagnóstico com o que já está gravado no banco
function dbDiag(db) {
  const t = today();
  const all = db.prepare('SELECT chave, documento, status, tipo, parcela, totparc, data_conta, vencimento, valor_cents, descricao, data_pagamento, plano_cod, plano_desc, ativo, alterado_em FROM payables').all();
  if (!all.length) return null;
  const aberto = (r) => !r.data_pagamento && r.ativo;
  const sem = all.filter((r) => aberto(r) && r.vencimento < t);
  const pagos = all.filter((r) => r.data_pagamento);
  const dist = {}, bump = (f, v) => { const k = String(v ?? '∅'); dist[f] ??= {}; dist[f][k] = (dist[f][k] || 0) + 1; };
  for (const f of ['status', 'tipo', 'ativo']) {
    for (const r of all) bump('todos.' + f.toUpperCase(), r[f]);
    for (const r of sem) bump('vencidos_sem_pagto.' + f.toUpperCase(), r[f]);
    for (const r of pagos) bump('pagos.' + f.toUpperCase(), r[f]);
  }
  const ex = (r) => ({ ...r, valor: (r.valor_cents / 100).toFixed(2) });
  return { fonte: 'banco', at: Math.max(...all.map((r) => r.synced_at || 0)) || Date.now(), total: all.length, vencidos_sem_pagto: sem.length,
    campos: [], valores: dist,
    exemplos_vencidos: sem.sort((a, b) => b.vencimento.localeCompare(a.vencimento)).slice(0, 6).map(ex),
    exemplos_pagos: pagos.slice(0, 3).map(ex),
    hoje: all.filter((r) => aberto(r) && r.vencimento === t).map(ex) };
}
function readDiag(db) {
  try { const r = db.prepare("SELECT value FROM settings WHERE key = 'ch_diag'").get(); if (r) return JSON.parse(r.value); } catch {}
  try { return dbDiag(db); } catch { return null; }
}

// o CH pode quitar um título sem preencher DATAPAGAMENTO (baixa por agrupamento, renegociação, acerto…).
// Procura outros sinais de baixa no próprio registro e, se não houver, usa o STATUS:
// um título vencido sem pagamento cujo STATUS só aparece em títulos pagos (e nunca nos que ainda vão vencer) está baixado.
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(',', '.')));
// no CH, ATIVO 1 = ativo e 2 = inativo/cancelado
const ativoCH = (r) => (r.ATIVO === null || r.ATIVO === undefined || r.ATIVO === '' || Number(r.ATIVO) === 1 ? 1 : 0);
// STATUS do CH: 1 = em aberto; 0 = quitado; 2 = baixado sem pagamento (agrupado/renegociado). Só o 1 fica em aberto.
const STATUS_ABERTO = '1';
function pagtoAlt(r) {
  for (const [k, v] of Object.entries(r)) {
    if (k === 'DATAPAGAMENTO' || !v) continue;
    if (/^(DATA|DT).*(BAIXA|QUIT|LIQUID|PAGTO|PGTO)/i.test(k)) { const d = dateOnly(v); if (d && d > '1900-01-01') return d; }
  }
  return null;
}
function quitadoPorValor(r) {
  const valor = num(r.VALOR);
  for (const [k, v] of Object.entries(r)) {
    if (/^SALDO/i.test(k) && num(v) !== null && Math.abs(num(v)) < 0.005 && valor > 0) return true;
    if (/^(VALORPAGO|VLRPAGO|VLPAGO|VALOR_PAGO|VLRPGTO|VALORPGTO|TOTALPAGO|RECEBPARCIAL)$/i.test(k) && valor > 0 && num(v) >= valor - 0.005) return true;
  }
  return false;
}
function classificar(all, t) {
  const key = (r) => String(r.STATUS ?? '∅');
  const pg = (r) => { const d = dateOnly(r.DATAPAGAMENTO); return (d && d > '1900-01-01' ? d : null) || pagtoAlt(r); };
  const futuros = new Set(), pagos = new Set();
  for (const r of all) { const v = dateOnly(r.VENCIMENTO); if (!ativoCH(r) || !v) continue; if (pg(r)) pagos.add(key(r)); else if (v >= t) futuros.add(key(r)); }
  const baixaStatus = new Set([...pagos].filter((s) => !futuros.has(s)));
  const fn = (r) => {
    const d = pg(r);
    if (d) return { sit: 'pago', data: d };
    if (quitadoPorValor(r)) return { sit: 'baixado', data: null };
    if (r.STATUS !== null && r.STATUS !== undefined && r.STATUS !== '' && String(r.STATUS) !== STATUS_ABERTO) return { sit: 'baixado', data: null };
    const v = dateOnly(r.VENCIMENTO);
    if (v && v < t && futuros.size && baixaStatus.has(key(r))) return { sit: 'baixado', data: null };
    return { sit: 'aberto', data: null };
  };
  fn.statusBaixa = [...baixaStatus];
  return fn;
}

// aplica a mesma regra aos títulos já gravados (sem esperar o próximo envio da ponte)
function reclassificar(db) {
  const t = today(), janela = desde(db); // mesma janela que a ponte lê
  const velhos = db.prepare("DELETE FROM payables WHERE vencimento < ? AND data_pagamento IS NULL").run(janela).changes;
  const rows = db.prepare('SELECT chave, vencimento, status, data_pagamento, ativo FROM payables').all();
  const key = (r) => String(r.status ?? '∅');
  const futuros = new Set(), pagos = new Set();
  for (const r of rows) { if (!r.ativo) continue; if (r.data_pagamento) pagos.add(key(r)); else if (r.vencimento >= t) futuros.add(key(r)); }
  const baixa = new Set([...pagos].filter((s) => !futuros.has(s)));
  const up = db.prepare('UPDATE payables SET situacao = ? WHERE chave = ?');
  const n = { aberto: 0, pago: 0, baixado: 0 };
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const s = r.data_pagamento ? 'pago' : (r.status !== null && String(r.status) !== STATUS_ABERTO) ? 'baixado'
        : (r.vencimento < t && futuros.size && baixa.has(key(r))) ? 'baixado' : 'aberto';
      n[s]++; up.run(s, r.chave);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (rows.length || velhos) console.log(`[ch] títulos gravados: ${velhos} antigos sem pagamento removidos; ${n.aberto} em aberto, ${n.pago} pagos, ${n.baixado} baixados (STATUS ${[...baixa].join(', ') || '—'}).`);
}
const addDaysIso = (d, k) => new Date(new Date(d + 'T12:00:00Z').getTime() + k * 864e5).toISOString().slice(0, 10);

function ingest(db, all, from, to) {
  try { saveDiag(db, all); } catch (e) { console.warn('[ch] diagnóstico:', e.message); }
  const now = Date.now(), sit = classificar(all, today());
  const up = db.prepare(`INSERT INTO payables (chave, empresa, documento, status, tipo, parcela, totparc, data_conta, vencimento, valor_cents,
      chave_clifor, descricao, data_pagamento, plano_cod, plano_desc, ativo, alterado_em, synced_at, situacao)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(chave) DO UPDATE SET empresa=excluded.empresa, documento=excluded.documento, status=excluded.status, tipo=excluded.tipo,
      parcela=excluded.parcela, totparc=excluded.totparc, data_conta=excluded.data_conta, vencimento=excluded.vencimento,
      valor_cents=excluded.valor_cents, chave_clifor=excluded.chave_clifor, descricao=excluded.descricao, data_pagamento=excluded.data_pagamento,
      plano_cod=excluded.plano_cod, plano_desc=excluded.plano_desc, ativo=excluded.ativo, alterado_em=excluded.alterado_em, synced_at=excluded.synced_at, situacao=excluded.situacao`);
  let n = 0; const resumo = { aberto: 0, pago: 0, baixado: 0, status_baixa: sit.statusBaixa };
  db.exec('BEGIN');
  try {
    for (const r of all) {
      const venc = dateOnly(r.VENCIMENTO); const chave = Number(r.CHAVE);
      if (!venc || !Number.isFinite(chave)) continue;
      const c = sit(r); resumo[c.sit]++;
      up.run(chave, r.CHAVEEMPRESA ?? null, String(r.DOCUMENTO ?? ''), r.STATUS ?? null, r.TIPO ?? null, r.PARCELA ?? null, r.TOTPARC ?? null,
        dateOnly(r.DATACONTA), venc, Math.round(Number(r.VALOR || 0) * 100), r.CHAVECLIFOR ?? null, String(r.DESCRICAO ?? '').slice(0, 300),
        c.data, String(r.CODPLANOCTA ?? ''), String(r.DESCRPLANOCTA ?? ''), ativoCH(r), r.DATAHORAALT ? String(r.DATAHORAALT) : null, now, c.sit);
      n++;
    }
    // títulos da janela que sumiram do CH (excluídos lá) saem daqui também
    db.prepare('DELETE FROM payables WHERE vencimento BETWEEN ? AND ? AND synced_at < ?').run(from, to, now);
    // antes da janela o CH não é mais consultado: título sem pagamento que ficou para trás não pode ser conferido e sai
    db.prepare("DELETE FROM payables WHERE vencimento < ? AND synced_at < ? AND data_pagamento IS NULL").run(from, now);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  try { const d = readDiag(db); if (d && d.fonte !== 'banco') { d.resumo = resumo; db.prepare("UPDATE settings SET value = ? WHERE key = 'ch_diag'").run(JSON.stringify(d)); } } catch {}
  console.log(`[ch] ${n} títulos: ${resumo.aberto} em aberto, ${resumo.pago} pagos, ${resumo.baixado} baixados sem data (STATUS ${resumo.status_baixa.join(', ') || '—'}).`);
  return n;
}

// estado guardado no banco para sobreviver a reinícios (a ponte só manda dados nos horários agendados)
// requested_at: alguém clicou em Atualizar e a ponte ainda não respondeu; last_seen: última vez que a ponte consultou pedidos
let state = { running: false, last_ok: null, last_try: null, last_error: null, count: 0, source: null, requested_at: null, last_seen: null };
function loadState(db) {
  try { const r = db.prepare("SELECT value FROM settings WHERE key = 'ch_state'").get(); if (r) state = { ...state, ...JSON.parse(r.value), running: false }; } catch { /* sem estado salvo */ }
}
function saveState(db) {
  const { last_ok, last_try, last_error, count, source, requested_at, last_seen } = state;
  db.prepare(`INSERT INTO settings (key, value) VALUES ('ch_state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(JSON.stringify({ last_ok, last_try, last_error, count, source, requested_at, last_seen }));
}
function ok(db, n, source = 'direto') {
  state = { ...state, last_ok: Date.now(), last_try: Date.now(), last_error: null, count: n, source, requested_at: source === 'ponte' ? null : state.requested_at };
  saveState(db); console.log(`[ch] contas a pagar atualizadas (${source}): ${n} títulos`);
}
function fail(db, msg, source = 'direto') {
  state = { ...state, last_try: Date.now(), last_error: String(msg).slice(0, 500), source, requested_at: source === 'ponte' ? null : state.requested_at };
  saveState(db); console.warn(`[ch] falha (${source}):`, state.last_error);
}

async function sync(db) {
  if (pushOn()) { // no modo ponte o painel não alcança o CH: deixa um pedido que a ponte da loja busca a cada minuto
    if (!state.requested_at) { state.requested_at = Date.now(); saveState(db); }
    return state;
  }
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

// desde quando a ponte deve ler o CH: da abertura da loja (primeiro lançamento de caixa) ou 180 dias, o que for mais antigo.
// Limite de ~14 meses para trás, para o envio caber no período aceito em /api/ch/push.
function desde(db) {
  const t = today(), min = addDays(t, -430);
  let d = addDays(t, -CFG.backDays);
  try { const r = db.prepare('SELECT MIN(date) AS d FROM entries').get(); if (r && r.d && r.d < d) d = r.d; } catch { /* sem lançamentos */ }
  return d < min ? min : d;
}

// a ponte da loja pergunta a cada minuto se há pedido de atualização (GET /api/ch/pedido)
function pedido(db) {
  const now = Date.now(), first = !state.last_seen || now - state.last_seen > 10 * 60e3;
  state.last_seen = now;
  // pedido esquecido (ponte desligada por horas) não dispara sozinho depois
  if (state.requested_at && now - state.requested_at > 2 * 3600e3) state.requested_at = null;
  if (first || state.requested_at) saveState(db); // grava só quando muda algo relevante, não a cada minuto
  return { pending: !!state.requested_at, requested_at: state.requested_at, desde: desde(db) };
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
  ponte_online: !!state.last_seen && Date.now() - state.last_seen < 3 * 60e3,
  host: mode() === 'direto' ? new URL(CFG.url).host : null, insecure: mode() === 'direto' && CFG.url.startsWith('http://'), ...state,
});

module.exports = { start, sync, status, pushAuthorized, handlePush, pedido, readDiag };
