'use strict';
// Painel de caixa da Corsani: servidor HTTP sem dependências externas.
// Node >= 22.13 (node:sqlite), banco em DATA_DIR/painel.db.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const ch = require('./ch');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'painel.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','operador')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    method TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS entries_date ON entries(date);
  -- tentativas de login: chave 'u:<usuário>' ou 'ip:<endereço>'
  CREATE TABLE IF NOT EXISTS login_guard (
    key TEXT PRIMARY KEY,
    fails INTEGER NOT NULL DEFAULT 0,
    first_at INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0,
    locks INTEGER NOT NULL DEFAULT 0,
    last_lock_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_log (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    username TEXT NOT NULL,
    ip TEXT NOT NULL,
    ok INTEGER NOT NULL,
    reason TEXT NOT NULL DEFAULT ''
  );
`);
if (!db.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'remember')) {
  db.exec('ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 1');
}

ch.start(db);

const METHODS = ['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Boleto / a prazo', 'Permuta', 'Não informado'];

// ---------- senhas ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [alg, saltHex, keyHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(keyHex, 'hex');
  return ref.length === key.length && crypto.timingSafeEqual(ref, key);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex')); // mesmo tempo de resposta para usuário inexistente

// ---------- primeiro administrador ----------
(function bootstrap() {
  const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (n > 0) return;
  const u = (process.env.ADMIN_USER || '').trim();
  const p = process.env.ADMIN_PASSWORD || '';
  if (!u || p.length < 8) {
    console.warn('[painel] Nenhum usuário. Defina ADMIN_USER e ADMIN_PASSWORD (mín. 8 caracteres) e reinicie.');
    return;
  }
  db.prepare('INSERT INTO users (username, name, pass_hash, role) VALUES (?,?,?,?)')
    .run(u, process.env.ADMIN_NAME || 'Administrador', hashPassword(p), 'admin');
  console.log(`[painel] Administrador "${u}" criado.`);
})();

// ---------- utilidades HTTP ----------
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': isBuf || typeof body === 'string' ? headers['Content-Type'] || 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    ...headers,
  });
  res.end(data);
}
const fail = (res, status, msg) => send(res, status, { error: msg });

function readJson(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Arquivo grande demais'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')) : {}); } catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const isHttps = (req) => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
function sessionCookie(req, token, maxAge) {
  return `sid=${token}; Path=/; HttpOnly; SameSite=Strict${maxAge == null ? '' : `; Max-Age=${maxAge}`}${isHttps(req) ? '; Secure' : ''}`;
}
function currentUser(req) {
  const sid = cookies(req).sid; if (!sid) return null;
  const row = db.prepare(`SELECT u.id, u.username, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha(sid), Date.now());
  return row || null;
}
function sameOrigin(req) {
  const origin = req.headers.origin; if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ---------- proteção do login ----------
// Usuário: 5 erros seguidos bloqueiam por 15 min; cada novo bloqueio em 24 h dobra o tempo (até 24 h).
// IP: 20 erros em 15 min bloqueiam o endereço por 30 min.
const GUARD = {
  u: { max: 5, window: 15 * 60e3, lock: 15 * 60e3 },
  ip: { max: 20, window: 15 * 60e3, lock: 30 * 60e3 },
};
const getGuard = (key) => db.prepare('SELECT * FROM login_guard WHERE key = ?').get(key) || { key, fails: 0, first_at: 0, locked_until: 0, locks: 0, last_lock_at: 0 };
const saveGuard = (g) => db.prepare(`INSERT INTO login_guard (key, fails, first_at, locked_until, locks, last_lock_at) VALUES (?,?,?,?,?,?)
  ON CONFLICT(key) DO UPDATE SET fails=excluded.fails, first_at=excluded.first_at, locked_until=excluded.locked_until, locks=excluded.locks, last_lock_at=excluded.last_lock_at`)
  .run(g.key, g.fails, g.first_at, g.locked_until, g.locks, g.last_lock_at);
function registerFail(key, rule) {
  const now = Date.now(); const g = getGuard(key);
  if (now - g.first_at > rule.window) { g.fails = 0; g.first_at = now; }
  g.fails++;
  if (g.fails >= rule.max) {
    g.locks = now - g.last_lock_at < 864e5 ? g.locks + 1 : 1;
    g.locked_until = now + Math.min(rule.lock * 2 ** (g.locks - 1), 864e5);
    g.last_lock_at = now; g.fails = 0; g.first_at = now;
  }
  saveGuard(g); return g;
}
const lockedFor = (key) => Math.max(0, getGuard(key).locked_until - Date.now());
const clearGuard = (key) => db.prepare('DELETE FROM login_guard WHERE key = ?').run(key);
const mins = (ms) => { const m = Math.ceil(ms / 60e3); return m >= 60 ? `${Math.ceil(m / 60)} hora(s)` : `${m} minuto(s)`; };
function logLogin(username, ip, ok, reason) {
  db.prepare('INSERT INTO login_log (at, username, ip, ok, reason) VALUES (?,?,?,?,?)').run(Date.now(), username.slice(0, 60), ip, ok ? 1 : 0, reason);
  db.prepare('DELETE FROM login_log WHERE at < ?').run(Date.now() - 90 * 864e5); // guarda 90 dias
}
// O proxy (Traefik) acrescenta o IP real no FIM do X-Forwarded-For; o começo pode ser falsificado pelo cliente.
const clientIp = (req) => {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return (xff.at(-1) || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
};

function readSettings() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'metas'").get();
  let metas = {}; try { metas = row ? JSON.parse(row.value) : {}; } catch { metas = {}; }
  return { metas };
}

const AP_DEFAULT = { markup: 80, mercadoria: null, extras_cents: 0, vencidas: true, imposto_pct: 0, cartao_pct: 0, impostos: null };
function readApConfig() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ap_config'").get();
  try { return { ...AP_DEFAULT, ...(row ? JSON.parse(row.value) : {}) }; } catch { return { ...AP_DEFAULT }; }
}

// ---------- validação ----------
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(s + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
function parseEntry(b) {
  const date = String(b.date || '');
  const cents = Math.round(Number(b.amount_cents));
  const method = String(b.method || '');
  const note = String(b.note || '').slice(0, 300);
  if (!validDate(date)) return { error: 'Data inválida.' };
  if (!Number.isFinite(cents) || cents <= 0 || cents > 100000000000) return { error: 'Informe um valor maior que zero.' };
  if (!METHODS.includes(method)) return { error: 'Forma de pagamento inválida.' };
  return { date, cents, method, note };
}

// ---------- rotas da API ----------
async function api(req, res, url) {
  const p = url.pathname; const m = req.method;

  // ponte da loja: o script no servidor da Corsani envia os títulos do CH (autenticado por chave, sem sessão)
  if (p === '/api/ch/push' || p === '/api/ch/pedido') {
    if (m !== (p === '/api/ch/push' ? 'POST' : 'GET')) return fail(res, 405, 'Método não permitido.');
    const ipKey = 'ponte:' + clientIp(req);
    const wait = lockedFor(ipKey);
    if (wait) return fail(res, 429, `Muitas tentativas com chave errada. Tente de novo em ${mins(wait)}.`);
    if (!ch.pushAuthorized(req)) {
      registerFail(ipKey, GUARD.ip);
      return fail(res, 401, 'Chave da ponte inválida ou modo ponte desligado (CH_PUSH_KEY).');
    }
    clearGuard(ipKey);
    if (p === '/api/ch/pedido') return send(res, 200, ch.pedido(db));
    const r = ch.handlePush(db, await readJson(req, 30 * 1024 * 1024));
    return r.error ? fail(res, 400, r.error) : send(res, 200, r);
  }

  if (m !== 'GET' && !sameOrigin(req)) return fail(res, 403, 'Origem não permitida.');

  if (p === '/api/login' && m === 'POST') {
    const ip = clientIp(req);
    const b = await readJson(req, 10000);
    const username = String(b.username || '').trim().toLowerCase();
    const remember = !!b.remember;
    if (!username || !b.password) return fail(res, 400, 'Informe usuário e senha.');
    const ipKey = 'ip:' + ip, uKey = 'u:' + username;
    let wait = lockedFor(ipKey);
    if (wait) { logLogin(username, ip, false, 'ip bloqueado'); return fail(res, 429, `Muitas tentativas deste local. Tente de novo em ${mins(wait)}.`); }
    wait = lockedFor(uKey);
    if (wait) { logLogin(username, ip, false, 'usuário bloqueado'); return fail(res, 429, `Acesso bloqueado por excesso de tentativas. Tente de novo em ${mins(wait)} ou peça a um administrador para desbloquear.`); }
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const ok = checkPassword(String(b.password), u ? u.pass_hash : DUMMY_HASH) && u && u.active;
    if (!ok) {
      registerFail(ipKey, GUARD.ip);
      const g = registerFail(uKey, GUARD.u);
      logLogin(username, ip, false, !u ? 'usuário inexistente' : !u.active ? 'usuário desativado' : 'senha errada');
      if (g.locked_until > Date.now()) return fail(res, 429, `Acesso bloqueado por ${mins(g.locked_until - Date.now())} por excesso de tentativas.`);
      const left = GUARD.u.max - g.fails;
      return fail(res, 401, `Usuário ou senha incorretos.${left <= 3 ? ` Restam ${left} tentativa(s) antes do bloqueio.` : ''}`);
    }
    clearGuard(uKey);
    logLogin(username, ip, true, remember ? 'manter conectado' : '');
    const token = crypto.randomBytes(32).toString('hex');
    const ttl = remember ? SESSION_DAYS * 864e5 : 12 * 3600e3;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, remember) VALUES (?,?,?,?)').run(sha(token), u.id, Date.now() + ttl, remember ? 1 : 0);
    return send(res, 200, { user: { id: u.id, username: u.username, name: u.name, role: u.role } }, { 'Set-Cookie': sessionCookie(req, token, remember ? SESSION_DAYS * 86400 : null) });
  }
  if (p === '/api/logout' && m === 'POST') {
    const sid = cookies(req).sid; if (sid) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(sid));
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Faça login para continuar.');
  const admin = user.role === 'admin';

  if (p === '/api/me' && m === 'GET') return send(res, 200, { user, methods: METHODS, settings: readSettings() });

  // metas: { "2026-12": 30000000, "padrao": 30000000 } em centavos
  if (p === '/api/settings' && m === 'PUT') {
    if (!admin) return fail(res, 403, 'Só administradores podem alterar a meta.');
    const b = await readJson(req, 10000);
    const month = String(b.month || '');
    const cents = Math.round(Number(b.meta_cents));
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(res, 400, 'Mês inválido.');
    if (!Number.isFinite(cents) || cents < 0 || cents > 1e12) return fail(res, 400, 'Meta inválida.');
    const metas = readSettings().metas;
    if (cents) metas[month] = cents; else delete metas[month];
    if (b.default) { if (cents) metas.padrao = cents; else delete metas.padrao; }
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('metas', JSON.stringify(metas));
    return send(res, 200, { settings: readSettings() });
  }

  if (p === '/api/password' && m === 'POST') {
    const b = await readJson(req, 10000);
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id);
    if (!checkPassword(String(b.current || ''), row.pass_hash)) return fail(res, 400, 'Senha atual incorreta.');
    if (String(b.next || '').length < 8) return fail(res, 400, 'A nova senha precisa ter pelo menos 8 caracteres.');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.next)), user.id);
    // desconecta os outros computadores
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha(cookies(req).sid));
    return send(res, 200, { ok: true });
  }

  // lançamentos
  if (p === '/api/entries' && m === 'GET') {
    const from = url.searchParams.get('from') || '0000-01-01';
    const to = url.searchParams.get('to') || '9999-12-31';
    const rows = db.prepare(`SELECT e.id, e.date, e.amount_cents, e.method, e.note, e.source, e.created_at, e.updated_at,
                               cu.name AS created_by_name, uu.name AS updated_by_name
                             FROM entries e LEFT JOIN users cu ON cu.id = e.created_by LEFT JOIN users uu ON uu.id = e.updated_by
                             WHERE e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.id DESC`).all(from, to);
    return send(res, 200, { entries: rows });
  }
  if (p === '/api/entries' && m === 'POST') {
    const e = parseEntry(await readJson(req, 20000)); if (e.error) return fail(res, 400, e.error);
    const r = db.prepare('INSERT INTO entries (date, amount_cents, method, note, created_by, updated_by) VALUES (?,?,?,?,?,?)')
      .run(e.date, e.cents, e.method, e.note, user.id, user.id);
    return send(res, 201, { id: Number(r.lastInsertRowid) });
  }
  let mm = p.match(/^\/api\/entries\/(\d+)$/);
  if (mm && m === 'PUT') {
    const e = parseEntry(await readJson(req, 20000)); if (e.error) return fail(res, 400, e.error);
    const r = db.prepare("UPDATE entries SET date=?, amount_cents=?, method=?, note=?, updated_by=?, updated_at=datetime('now') WHERE id=?")
      .run(e.date, e.cents, e.method, e.note, user.id, Number(mm[1]));
    return r.changes ? send(res, 200, { ok: true }) : fail(res, 404, 'Lançamento não encontrado.');
  }
  if (mm && m === 'DELETE') {
    if (!admin) return fail(res, 403, 'Só administradores podem excluir lançamentos.');
    const r = db.prepare('DELETE FROM entries WHERE id = ?').run(Number(mm[1]));
    return r.changes ? send(res, 200, { ok: true }) : fail(res, 404, 'Lançamento não encontrado.');
  }

  if (p === '/api/export.csv' && m === 'GET') {
    const from = url.searchParams.get('from') || '0000-01-01';
    const to = url.searchParams.get('to') || '9999-12-31';
    const rows = db.prepare('SELECT date, amount_cents, method, note FROM entries WHERE date BETWEEN ? AND ? ORDER BY date, id').all(from, to);
    const esc = (s) => /[;"\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s;
    const lines = ['data;valor;forma;observacao', ...rows.map((r) => [r.date.split('-').reverse().join('/'), (r.amount_cents / 100).toFixed(2).replace('.', ','), esc(r.method), esc(r.note)].join(';'))];
    return send(res, 200, '﻿' + lines.join('\r\n'), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="corsani-caixa-${from}-a-${to}.csv"` });
  }

  if (p === '/api/import' && m === 'POST') {
    if (!admin) return fail(res, 403, 'Só administradores podem importar.');
    const b = await readJson(req);
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) return fail(res, 400, 'Nenhuma linha para importar.');
    const parsed = [];
    for (let i = 0; i < rows.length; i++) {
      const e = parseEntry(rows[i]); if (e.error) return fail(res, 400, `Linha ${i + 1}: ${e.error}`); parsed.push(e);
    }
    const ins = db.prepare("INSERT INTO entries (date, amount_cents, method, note, source, created_by, updated_by) VALUES (?,?,?,?,'import',?,?)");
    db.exec('BEGIN');
    try {
      let removed = 0;
      if (b.replace_imported) removed = Number(db.prepare("DELETE FROM entries WHERE source = 'import'").run().changes);
      for (const e of parsed) ins.run(e.date, e.cents, e.method, e.note, user.id, user.id);
      db.exec('COMMIT');
      return send(res, 200, { imported: parsed.length, removed });
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }

  // contas a pagar (CH) — só administradores
  if (p === '/api/pagar' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const from = url.searchParams.get('from') || '0000-01-01', to = url.searchParams.get('to') || '9999-12-31';
    const rows = db.prepare(`SELECT chave, chave_clifor, documento, status, parcela, totparc, data_conta, vencimento, valor_cents, descricao, data_pagamento,
        plano_cod, plano_desc, ativo, situacao FROM payables WHERE vencimento BETWEEN ? AND ? ORDER BY vencimento, chave`).all(from, to);
    return send(res, 200, { rows, sync: ch.status(), config: readApConfig() });
  }
  // análise de vendas: markup, planos de contas que são mercadoria, despesas fora do CH
  if (p === '/api/pagar/config' && m === 'PUT') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const b = await readJson(req, 100000);
    const markup = Number(b.markup), extras = Math.round(Number(b.extras_cents || 0));
    if (!Number.isFinite(markup) || markup < 0 || markup > 1000) return fail(res, 400, 'Markup inválido.');
    if (!Number.isFinite(extras) || extras < 0 || extras > 1e12) return fail(res, 400, 'Valor de despesas extras inválido.');
    let merc = null;
    if (Array.isArray(b.mercadoria)) merc = b.mercadoria.slice(0, 500).map((x) => String(x).slice(0, 200));
    const imp = Number(b.imposto_pct || 0), card = Number(b.cartao_pct || 0);
    if (!Number.isFinite(imp) || imp < 0 || imp > 50) return fail(res, 400, 'Percentual de imposto inválido (0 a 50).');
    if (!Number.isFinite(card) || card < 0 || card > 20) return fail(res, 400, 'Percentual de taxa de cartão inválido (0 a 20).');
    let impostos = null;
    if (Array.isArray(b.impostos)) impostos = b.impostos.slice(0, 500).map((x) => String(x).slice(0, 200));
    const cfg = { markup, mercadoria: merc, extras_cents: extras, vencidas: b.vencidas !== false, imposto_pct: imp, cartao_pct: card, impostos };
    db.prepare("INSERT INTO settings (key, value) VALUES ('ap_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(cfg));
    return send(res, 200, { config: readApConfig() });
  }
  if (p === '/api/pagar/diag' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    return send(res, 200, { diag: ch.readDiag(db) });
  }
  if (p === '/api/pagar/status' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    return send(res, 200, { sync: ch.status() });
  }
  if (p === '/api/pagar/sync' && m === 'POST') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const st = await ch.sync(db);
    if (ch.status().mode === 'ponte') return send(res, 200, { sync: ch.status() });
    return st.last_error ? fail(res, 502, st.last_error) : send(res, 200, { sync: ch.status() });
  }

  // usuários
  if (p === '/api/users' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const users = db.prepare('SELECT id, username, name, role, active, created_at FROM users ORDER BY name').all()
      .map((u) => ({ ...u, locked_until: getGuard('u:' + u.username.toLowerCase()).locked_until > Date.now() ? getGuard('u:' + u.username.toLowerCase()).locked_until : 0 }));
    return send(res, 200, { users });
  }
  if (p === '/api/login-log' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    return send(res, 200, { log: db.prepare('SELECT at, username, ip, ok, reason FROM login_log ORDER BY id DESC LIMIT 60').all() });
  }
  if (p === '/api/users' && m === 'POST') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const b = await readJson(req, 10000);
    const username = String(b.username || '').trim().toLowerCase(); const name = String(b.name || '').trim();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) return fail(res, 400, 'Usuário: 3 a 40 letras, números, ponto, hífen ou sublinhado.');
    if (!name) return fail(res, 400, 'Informe o nome.');
    if (String(b.password || '').length < 8) return fail(res, 400, 'A senha precisa ter pelo menos 8 caracteres.');
    const role = b.role === 'admin' ? 'admin' : 'operador';
    try {
      db.prepare('INSERT INTO users (username, name, pass_hash, role) VALUES (?,?,?,?)').run(username, name, hashPassword(String(b.password)), role);
    } catch { return fail(res, 400, 'Esse usuário já existe.'); }
    return send(res, 201, { ok: true });
  }
  mm = p.match(/^\/api\/users\/(\d+)$/);
  if (mm && m === 'PUT') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    const id = Number(mm[1]); const b = await readJson(req, 10000);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id); if (!target) return fail(res, 404, 'Usuário não encontrado.');
    const role = b.role === 'admin' ? 'admin' : b.role === 'operador' ? 'operador' : target.role;
    const active = b.active === undefined ? target.active : (b.active ? 1 : 0);
    if (id === user.id && (role !== 'admin' || !active)) return fail(res, 400, 'Você não pode remover o seu próprio acesso de administrador.');
    db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(String(b.name || target.name).trim() || target.name, role, active, id);
    if (b.password) {
      if (String(b.password).length < 8) return fail(res, 400, 'A senha precisa ter pelo menos 8 caracteres.');
      db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.password)), id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    if (b.unlock || b.password) clearGuard('u:' + target.username.toLowerCase());
    return send(res, 200, { ok: true });
  }

  return fail(res, 404, 'Rota não encontrada.');
}

// ---------- arquivos estáticos ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
// index.html aponta para app.js/app.css com ?v=<hash do conteúdo>: toda implantação nova chega na hora, sem cache velho
const ASSET_VER = {};
for (const f of ['app.js', 'app.css']) {
  try { ASSET_VER[f] = sha(fs.readFileSync(path.join(PUBLIC_DIR, f))).slice(0, 10); } catch { ASSET_VER[f] = String(Date.now()); }
}
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, 'Proibido.');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Não encontrado');
    const ext = path.extname(file);
    if (ext === '.html') buf = Buffer.from(buf.toString('utf8').replace(/\/(app\.(?:js|css))"/g, (m, f) => `/${f}?v=${ASSET_VER[f]}"`));
    const versioned = url.searchParams.has('v');
    send(res, 200, buf, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/healthz') return send(res, 200, 'ok\n');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Método não permitido.');
    return serveStatic(req, res, url);
  } catch (err) {
    if (err.status) return fail(res, err.status, err.message);
    console.error(err); return fail(res, 500, 'Erro interno. Tente de novo.');
  }
});
server.listen(PORT, HOST, () => console.log(`[painel] ouvindo em http://${HOST}:${PORT} (dados em ${DATA_DIR})`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
