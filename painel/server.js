'use strict';
// Painel de caixa da Corsani: servidor HTTP sem dependências externas.
// Node >= 22.13 (node:sqlite), banco em DATA_DIR/painel.db.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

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
`);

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
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); } });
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
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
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

// tentativas de login por IP
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now(); const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(ip, a); return a.length >= 10;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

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
  if (m !== 'GET' && !sameOrigin(req)) return fail(res, 403, 'Origem não permitida.');

  if (p === '/api/login' && m === 'POST') {
    const ip = clientIp(req);
    if (tooMany(ip)) return fail(res, 429, 'Muitas tentativas. Aguarde 15 minutos.');
    const b = await readJson(req, 10000);
    const u = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(b.username || '').trim());
    if (!u || !checkPassword(String(b.password || ''), u.pass_hash)) {
      attempts.get(ip).push(Date.now());
      return fail(res, 401, 'Usuário ou senha incorretos.');
    }
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha(token), u.id, Date.now() + SESSION_DAYS * 864e5);
    return send(res, 200, { user: { id: u.id, username: u.username, name: u.name, role: u.role } }, { 'Set-Cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
  }
  if (p === '/api/logout' && m === 'POST') {
    const sid = cookies(req).sid; if (sid) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(sid));
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Faça login para continuar.');
  const admin = user.role === 'admin';

  if (p === '/api/me' && m === 'GET') return send(res, 200, { user, methods: METHODS });

  if (p === '/api/password' && m === 'POST') {
    const b = await readJson(req, 10000);
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id);
    if (!checkPassword(String(b.current || ''), row.pass_hash)) return fail(res, 400, 'Senha atual incorreta.');
    if (String(b.next || '').length < 8) return fail(res, 400, 'A nova senha precisa ter pelo menos 8 caracteres.');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.next)), user.id);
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

  // usuários
  if (p === '/api/users' && m === 'GET') {
    if (!admin) return fail(res, 403, 'Acesso restrito.');
    return send(res, 200, { users: db.prepare('SELECT id, username, name, role, active, created_at FROM users ORDER BY name').all() });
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
    return send(res, 200, { ok: true });
  }

  return fail(res, 404, 'Rota não encontrada.');
}

// ---------- arquivos estáticos ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, 'Proibido.');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Não encontrado');
    const ext = path.extname(file);
    send(res, 200, buf, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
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
