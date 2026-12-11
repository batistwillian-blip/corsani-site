'use strict';
(() => {
  // ---------- utilidades ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const NUM = new Intl.NumberFormat('pt-BR');
  const brl = (c) => BRL.format(c / 100);
  const brl0 = (c) => BRL0.format(Math.round(c / 100));
  function compact(c) {
    const v = c / 100;
    if (v >= 1e6) return (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
    if (v >= 1e3) return (v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: v >= 1e4 ? 0 : 1 }) + ' mil';
    return NUM.format(Math.round(v));
  }
  const pct = (x) => (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';

  // datas como texto AAAA-MM-DD, sempre em UTC para não escorregar de dia
  const s2d = (s) => new Date(s + 'T00:00:00Z');
  const d2s = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = s2d(s); d.setUTCDate(d.getUTCDate() + n); return d2s(d); };
  function addMonths(s, n) {
    const [y, m, d] = s.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last)); return d2s(t);
  }
  const monthStart = (s) => s.slice(0, 8) + '01';
  const monthEnd = (s) => d2s(new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0)));
  const daysBetween = (a, b) => Math.round((s2d(b) - s2d(a)) / 864e5);
  const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const fmtDate = (s) => s.split('-').reverse().join('/');
  const fmtShort = (s) => s.slice(8, 10) + '/' + s.slice(5, 7);
  const F_LONG = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const F_MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const F_MON = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' });
  const F_WD = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const monthName = (s) => cap(F_MONTH.format(s2d(s)));
  const monShort = (s) => F_MON.format(s2d(s)).replace('.', '');
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  // "1.234,56" | "1234,5" | "1234.56" | "1.234" -> centavos
  function parseMoney(str) {
    let s = String(str || '').trim().replace(/[R$\s]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
    return Math.round(parseFloat(s) * 100);
  }
  const store = {
    get(k) { try { return localStorage.getItem('corsani.' + k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem('corsani.' + k, v); } catch { /* sem armazenamento */ } },
  };

  // ---------- API ----------
  async function api(method, url, body) {
    const opt = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(url, opt); } catch { throw new Error('Sem conexão com o servidor. Verifique a internet.'); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error(data.error || 'Sessão expirada.'); }
    if (!res.ok) throw new Error(data.error || 'Erro ' + res.status);
    return data;
  }

  // ---------- estado ----------
  const S = { user: null, methods: [], all: null, view: null, listMonth: null, editing: null };
  async function loadAll(force) {
    if (!S.all || force) S.all = (await api('GET', '/api/entries')).entries;
    return S.all;
  }
  const invalidate = () => { S.all = null; };

  // ---------- feedback ----------
  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function showErr(el, msg) { el.textContent = msg; el.hidden = !msg; }

  const tip = $('#tip');
  function showTip(html, ev) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let x = ev.clientX + 14, y = ev.clientY - r.height - 12;
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
    if (x < 8) x = 8;
    if (y < 8) y = ev.clientY + 18;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  addEventListener('scroll', hideTip, { passive: true });

  // ---------- login / sessão ----------
  function showLogin() {
    S.user = null; S.all = null;
    $('#app').hidden = true; $('#login').hidden = false;
    setTimeout(() => $('#l-user').focus(), 30);
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('#login-form .btn'); btn.disabled = true; showErr($('#l-err'), '');
    try {
      await api('POST', '/api/login', { username: $('#l-user').value, password: $('#l-pass').value, remember: $('#l-remember').checked });
      store.set('remember', $('#l-remember').checked ? '1' : '0');
      $('#l-pass').value = '';
      await boot();
    } catch (err) { showErr($('#l-err'), err.message); } finally { btn.disabled = false; }
  });
  $('#l-remember').checked = store.get('remember') === '1';
  $('#l-show').addEventListener('click', (e) => {
    const i = $('#l-pass'), show = i.type === 'password';
    i.type = show ? 'text' : 'password'; e.target.textContent = show ? 'Ocultar' : 'Mostrar'; e.target.setAttribute('aria-pressed', String(show)); i.focus();
  });
  $('#btn-logout').addEventListener('click', async () => { await api('POST', '/api/logout').catch(() => {}); showLogin(); });

  async function boot() {
    try {
      const me = await api('GET', '/api/me');
      S.user = me.user; S.methods = me.methods;
    } catch { showLogin(); return; }
    document.body.classList.toggle('is-admin', S.user.role === 'admin');
    $('#me-name').textContent = S.user.name;
    $('#me-role').textContent = S.user.role === 'admin' ? 'Administrador' : 'Operador';
    $('#login').hidden = true; $('#app').hidden = false;
    buildChips($('#e-methods'), store.get('lastMethod'));
    buildChips($('#x-methods'));
    $('#imp-methods').textContent = S.methods.join(', ');
    route();
  }

  // ---------- navegação ----------
  const VIEWS = ['painel', 'lancamentos', 'importar', 'usuarios'];
  function route() {
    if (!S.user) return;
    let v = location.hash.slice(1);
    if (!VIEWS.includes(v) || ((v === 'importar' || v === 'usuarios') && S.user.role !== 'admin')) v = 'painel';
    S.view = v;
    for (const n of VIEWS) $('#v-' + n).hidden = n !== v;
    for (const a of $$('.nav a')) { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    hideTip();
    ({ painel: renderPainel, lancamentos: renderLanc, importar: async () => {}, usuarios: renderUsers })[v]().catch((err) => toast(err.message));
    window.scrollTo(0, 0);
  }
  addEventListener('hashchange', route);

  // ---------- chips de forma de pagamento ----------
  function buildChips(box, selected) {
    box.innerHTML = S.methods.map((m) => `<button type="button" class="chip" aria-pressed="${m === selected}" data-m="${esc(m)}">${esc(m)}</button>`).join('');
    box.onclick = (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      for (const c of $$('.chip', box)) c.setAttribute('aria-pressed', String(c === b));
    };
  }
  const chipValue = (box) => $('.chip[aria-pressed=true]', box)?.dataset.m || '';
  const setChip = (box, m) => { for (const c of $$('.chip', box)) c.setAttribute('aria-pressed', String(c.dataset.m === m)); };

  // =====================================================================
  // PAINEL
  // =====================================================================
  const P = { from: null, to: null, preset: store.get('preset') || 'mes' };
  function presetRange(p) {
    const t = todaySP();
    switch (p) {
      case 'mes-1': { const s = addMonths(monthStart(t), -1); return [s, monthEnd(s)]; }
      case '3m': return [addMonths(monthStart(t), -2), t];
      case '12m': return [addMonths(monthStart(t), -11), t];
      case 'ano': return [t.slice(0, 4) + '-01-01', t];
      default: return [monthStart(t), t];
    }
  }
  function setPreset(p) {
    P.preset = p; store.set('preset', p);
    [P.from, P.to] = presetRange(p);
    $('#f-from').value = P.from; $('#f-to').value = P.to;
    for (const b of $$('#presets button')) b.setAttribute('aria-pressed', String(b.dataset.p === p));
  }
  $('#presets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { setPreset(b.dataset.p); renderPainel(); } });
  for (const id of ['#f-from', '#f-to']) $(id).addEventListener('change', () => {
    let a = $('#f-from').value, b = $('#f-to').value; if (!a || !b) return;
    if (a > b) [a, b] = [b, a];
    P.from = a; P.to = b; P.preset = null;
    for (const x of $$('#presets button')) x.setAttribute('aria-pressed', 'false');
    renderPainel();
  });

  // período anterior para comparar: se começa no dia 1, o mesmo trecho dos meses anteriores; senão, a mesma quantidade de dias antes
  function prevRange(from, to) {
    if (from.endsWith('-01')) {
      const months = (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7)) + 1;
      return [addMonths(from, -months), to === monthEnd(to) ? monthEnd(addMonths(to, -months)) : addMonths(to, -months)];
    }
    const n = daysBetween(from, to) + 1;
    return [addDays(from, -n), addDays(from, -1)];
  }

  function byDay(rows) {
    const m = new Map();
    for (const r of rows) m.set(r.date, (m.get(r.date) || 0) + r.amount_cents);
    return m;
  }
  const inRange = (rows, a, b) => rows.filter((r) => r.date >= a && r.date <= b);
  const sum = (rows) => rows.reduce((t, r) => t + r.amount_cents, 0);

  async function renderPainel() {
    if (!P.from) setPreset(P.preset || 'mes');
    else for (const b of $$('#presets button')) b.setAttribute('aria-pressed', String(b.dataset.p === P.preset));
    const all = await loadAll();
    const rows = inRange(all, P.from, P.to);
    const [pf, pt] = prevRange(P.from, P.to);
    const prev = inRange(all, pf, pt);
    const days = byDay(rows);
    const total = sum(rows), prevTotal = sum(prev);
    const nDays = days.size, avg = nDays ? total / nDays : 0;
    let best = null; for (const [d, v] of days) if (!best || v > best[1]) best = [d, v];
    const prevDays = byDay(prev).size, prevAvg = prevDays ? prevTotal / prevDays : 0;

    const delta = (cur, old) => {
      if (!old) return '<span class="muted">sem dados do período anterior</span>';
      const x = (cur - old) / old, up = x >= 0;
      return `<span class="delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${pct(Math.abs(x))}</span> vs. ${fmtShort(pf)} a ${fmtShort(pt)}`;
    };
    $('#kpis').innerHTML = `
      <div class="kpi hero"><div class="lbl">Total de entradas</div><div class="val" title="${brl(total)}">${brl(total)}</div><div class="sub">${delta(total, prevTotal)}</div></div>
      <div class="kpi"><div class="lbl">Média por dia</div><div class="val">${brl0(avg)}</div><div class="sub">${nDays ? delta(avg, prevAvg).replace(/ vs\..*$/, ' vs. anterior') : 'dias com movimento'}</div></div>
      <div class="kpi"><div class="lbl">Melhor dia</div><div class="val">${best ? brl0(best[1]) : '—'}</div><div class="sub">${best ? cap(F_LONG.format(s2d(best[0]))) : 'sem lançamentos'}</div></div>
      <div class="kpi"><div class="lbl">Dias com movimento</div><div class="val">${nDays}</div><div class="sub">${NUM.format(rows.length)} lançamento${rows.length === 1 ? '' : 's'} no período</div></div>`;

    drawDaily(rows);
    drawMonthly(all);
    drawWeekday(days);
    drawMethods(rows);
  }

  // caminho de barra com o topo arredondado (4px) e a base reta no eixo
  function barPath(x, y, w, h) {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  // passo "redondo" do eixo (1, 2, 2,5 ou 5 × 10^n) e no máximo 5 linhas
  function niceScale(v) {
    if (v <= 0) return { max: 100, step: 25 };
    const raw = v / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
    const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
    return { max: step * Math.ceil(v / step), step };
  }
  // gráfico de barras genérico: items [{key,label,value,cls,tip}]
  function barChart(box, items, opt = {}) {
    const W = Math.max(280, box.clientWidth || 600), H = opt.height || 260;
    const m = { t: 22, r: 8, b: 26, l: 58 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    if (!items.length || !items.some((i) => i.value > 0)) { box.innerHTML = '<div class="empty">Nenhuma entrada neste período.</div>'; return; }
    const { max, step: tick } = niceScale(Math.max(...items.map((i) => i.value), opt.avg || 0));
    const y = (v) => m.t + ih - (v / max) * ih;
    const step = iw / items.length, gap = Math.max(2, Math.min(step * 0.28, 14)), bw = Math.max(1, step - gap);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opt.label || '')}">`;
    for (let k = 0; k * tick <= max + 1e-9; k++) {
      const v = tick * k, yy = y(v);
      s += `<line class="${k ? 'gl' : 'base'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`;
      s += `<text class="ax" x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${k ? 'R$ ' + compact(v) : '0'}</text>`;
    }
    const every = Math.max(1, Math.ceil(36 / step));
    items.forEach((it, i) => {
      const x = m.l + i * step + gap / 2;
      s += `<path class="b ${it.cls || ''}" data-i="${i}" d="${barPath(x, y(it.value), bw, m.t + ih - y(it.value))}"/>`;
      if (it.label && (i % every === 0 || it.forceLabel)) s += `<text class="ax" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
      if (it.valueLabel) s += `<text class="lbl-v" x="${x + bw / 2}" y="${y(it.value) - 6}" text-anchor="middle">${esc(it.valueLabel)}</text>`;
    });
    if (opt.avg) {
      const ya = y(opt.avg);
      s += `<line class="avg" x1="${m.l}" x2="${W - m.r}" y1="${ya}" y2="${ya}"/>`;
      s += `<text class="avg-l" x="${W - m.r}" y="${ya - 6}" text-anchor="end">${esc(opt.avgLabel)}</text>`;
    }
    // áreas de toque maiores que a barra
    items.forEach((it, i) => { s += `<rect class="hit" data-i="${i}" x="${m.l + i * step}" y="${m.t}" width="${step}" height="${ih}"/>`; });
    s += '</svg>';
    box.innerHTML = s;
    const svg = box.firstChild;
    let last = null;
    const over = (ev) => {
      const h = ev.target.closest('.hit'); if (!h) return;
      const i = +h.dataset.i;
      if (last !== i) { $$('.b.hov', svg).forEach((b) => b.classList.remove('hov')); $(`.b[data-i="${i}"]`, svg)?.classList.add('hov'); last = i; }
      showTip(items[i].tip, ev);
    };
    svg.addEventListener('pointermove', over);
    svg.addEventListener('pointerdown', over);
    svg.addEventListener('pointerleave', () => { hideTip(); $$('.b.hov', svg).forEach((b) => b.classList.remove('hov')); last = null; });
  }

  function drawDaily(rows) {
    const box = $('#c-daily');
    const span = daysBetween(P.from, P.to) + 1;
    const days = byDay(rows);
    let items = [], avg = 0, title;
    if (span <= 93) {
      title = 'Entradas por dia';
      let best = 0; for (const v of days.values()) best = Math.max(best, v);
      for (let d = P.from; d <= P.to; d = addDays(d, 1)) {
        const v = days.get(d) || 0, wd = s2d(d).getUTCDay();
        items.push({
          key: d, value: v, label: span <= 40 ? String(+d.slice(8)) : fmtShort(d), cls: v && v === best ? 'hi' : '',
          tip: `<small>${esc(cap(F_LONG.format(s2d(d))))}</small><b>${v ? brl(v) : 'Sem entradas'}</b>${v ? `<small>${rows.filter((r) => r.date === d).length} lançamento(s)</small>` : (wd === 0 ? '<small>Domingo · loja fechada</small>' : '')}`,
        });
      }
      avg = days.size ? sum(rows) / days.size : 0;
    } else {
      title = 'Entradas por semana';
      const wk = new Map();
      const monday = (d) => addDays(d, -((s2d(d).getUTCDay() + 6) % 7));
      for (const [d, v] of days) { const k = monday(d); wk.set(k, (wk.get(k) || 0) + v); }
      let best = 0; for (const v of wk.values()) best = Math.max(best, v);
      for (let k = monday(P.from); k <= P.to; k = addDays(k, 7)) {
        const v = wk.get(k) || 0, end = addDays(k, 5);
        items.push({ key: k, value: v, label: fmtShort(k), cls: v && v === best ? 'hi' : '', tip: `<small>Semana de ${fmtShort(k)} a ${fmtShort(end)}</small><b>${brl(v)}</b>` });
      }
      const nz = items.filter((i) => i.value);
      avg = nz.length ? nz.reduce((t, i) => t + i.value, 0) / nz.length : 0;
    }
    $('#c-daily-t').textContent = title;
    barChart(box, items, { avg, avgLabel: 'Média ' + brl0(avg), label: title, height: 280 });

    // tabela equivalente
    const tb = $('#t-daily');
    const withData = items.filter((i) => i.value).reverse();
    tb.innerHTML = withData.length ? `<table><thead><tr><th>${span <= 93 ? 'Dia' : 'Semana de'}</th><th class="num">Total</th><th class="num">vs. média</th></tr></thead><tbody>${
      withData.map((i) => `<tr><td>${span <= 93 ? esc(cap(F_LONG.format(s2d(i.key)))) : fmtDate(i.key)}</td><td class="num">${brl(i.value)}</td><td class="num">${avg ? (i.value >= avg ? '+' : '−') + pct(Math.abs(i.value - avg) / avg) : ''}</td></tr>`).join('')
    }</tbody></table>` : '<div class="empty">Nenhuma entrada neste período.</div>';
  }
  $('#toggle-table').addEventListener('click', (e) => {
    const t = $('#t-daily'), c = $('#c-daily'); const show = t.hidden;
    t.hidden = !show; c.hidden = show; e.target.textContent = show ? 'Ver gráfico' : 'Ver tabela';
  });

  function drawMonthly(all) {
    const end = monthStart(P.to), start = addMonths(end, -11);
    const mt = new Map(); for (const r of all) { const k = monthStart(r.date); mt.set(k, (mt.get(k) || 0) + r.amount_cents); }
    const items = [];
    const selFrom = monthStart(P.from);
    let max = 0;
    for (let k = start; k <= end; k = addMonths(k, 1)) max = Math.max(max, mt.get(k) || 0);
    for (let k = start; k <= end; k = addMonths(k, 1)) {
      const v = mt.get(k) || 0, sel = k >= selFrom && k <= end;
      const dc = byDay(all.filter((r) => r.date.startsWith(k.slice(0, 7)))).size;
      const lbl = monShort(k) + (k.slice(5, 7) === '01' || k === start ? ' ' + k.slice(2, 4) : '');
      items.push({
        key: k, value: v, label: lbl, forceLabel: true, cls: sel ? '' : 'dim',
        valueLabel: v && (sel || v === max) ? compact(v) : '',
        tip: `<small>${esc(monthName(k))}</small><b>${brl(v)}</b>${dc ? `<small>${dc} dias com movimento · média ${brl0(v / dc)}</small>` : ''}`,
      });
    }
    barChart($('#c-month'), items, { label: 'Total por mês', height: 240 });
  }

  function hbars(box, list, fmtV) {
    if (!list.length) { box.innerHTML = '<div class="empty">Nenhuma entrada neste período.</div>'; return; }
    const max = Math.max(...list.map((x) => x.v));
    box.innerHTML = list.map((x, i) => `<div class="hb${x.top ? ' top' : ''}" data-i="${i}"><span class="n">${esc(x.n)}</span><span class="t"><span class="f"></span></span><span class="v">${fmtV(x)}</span></div>`).join('');
    $$('.hb', box).forEach((el, i) => { $('.f', el).style.width = (max ? (list[i].v / max) * 100 : 0) + '%'; });
    box.onpointermove = (ev) => { const el = ev.target.closest('.hb'); if (el) showTip(list[+el.dataset.i].tip, ev); };
    box.onpointerleave = hideTip;
  }

  function drawWeekday(days) {
    const acc = Array.from({ length: 7 }, () => ({ t: 0, n: 0 }));
    for (const [d, v] of days) { const w = s2d(d).getUTCDay(); acc[w].t += v; acc[w].n++; }
    const order = [1, 2, 3, 4, 5, 6, 0].filter((w) => acc[w].n);
    const list = order.map((w) => ({ n: WD[w], v: acc[w].t / acc[w].n, cnt: acc[w].n }));
    const top = Math.max(0, ...list.map((x) => x.v));
    list.forEach((x) => { x.top = x.v === top; x.tip = `<small>${x.n}</small><b>${brl(x.v)}</b><small>média de ${x.cnt} dia(s)</small>`; });
    hbars($('#c-week'), list, (x) => brl0(x.v));
  }

  function drawMethods(rows) {
    const m = new Map(); for (const r of rows) m.set(r.method, (m.get(r.method) || 0) + r.amount_cents);
    const total = sum(rows);
    const list = [...m].map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v);
    list.forEach((x, i) => { x.top = i === 0 && list.length > 1; x.tip = `<small>${esc(x.n)}</small><b>${brl(x.v)}</b><small>${pct(x.v / total)} do total</small>`; });
    const box = $('#c-method');
    hbars(box, list, (x) => `${brl0(x.v)}<small>${pct(x.v / total)}</small>`);
    const unknown = m.get('Não informado') || 0;
    if (total && unknown / total > 0.5) box.insertAdjacentHTML('beforeend', '<p class="note-box">Os dias importados da planilha não têm a forma de pagamento. A partir dos novos lançamentos, a divisão entre dinheiro, Pix e cartão aparece aqui.</p>');
  }

  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (S.view === 'painel' && S.all) renderPainel(); }, 150); });

  // =====================================================================
  // LANÇAMENTOS
  // =====================================================================
  async function renderLanc() {
    if (!$('#e-date').value) $('#e-date').value = todaySP();
    if (!S.listMonth) S.listMonth = monthStart(todaySP());
    await loadAll();
    renderToday(); renderList();
    if (matchMedia('(min-width: 861px)').matches) $('#e-amount').focus();
  }

  function renderToday() {
    const d = $('#e-date').value || todaySP();
    const rows = S.all.filter((r) => r.date === d);
    const t = sum(rows);
    const by = new Map(); for (const r of rows) by.set(r.method, (by.get(r.method) || 0) + r.amount_cents);
    const isToday = d === todaySP();
    const mrows = S.all.filter((r) => r.date.startsWith(d.slice(0, 7)) && r.date !== d);
    const mdays = byDay(mrows).size;
    const mavg = mdays ? sum(mrows) / mdays : 0;
    $('#today-box').innerHTML = `
      <span class="lbl">${isToday ? 'Entradas de hoje' : 'Entradas de ' + esc(F_LONG.format(s2d(d)))}</span>
      <span class="big">${brl(t)}</span>
      <span class="cnt">${rows.length ? rows.length + ' lançamento' + (rows.length > 1 ? 's' : '') : 'Nenhum lançamento ainda'}</span>
      ${by.size ? `<ul>${[...by].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<li><span>${esc(k)}</span><span>${brl(v)}</span></li>`).join('')}</ul>` : ''}
      ${mavg ? `<span class="cmp">Média dos outros dias do mês: <b>${brl0(mavg)}</b></span>` : ''}`;
  }
  $('#e-date').addEventListener('change', () => S.all && renderToday());

  function renderList() {
    const k = S.listMonth, end = monthEnd(k);
    $('#m-label').textContent = monthName(k);
    $('#m-next').disabled = k >= monthStart(todaySP());
    const rows = inRange(S.all, k, end);
    const days = byDay(rows);
    $('#m-total').innerHTML = rows.length ? `Total do mês: <b>${brl(sum(rows))}</b> · ${days.size} dia${days.size > 1 ? 's' : ''}` : '';
    $('#m-export').href = `/api/export.csv?from=${k}&to=${end}`;
    if (!rows.length) { $('#m-list').innerHTML = '<div class="empty">Nenhum lançamento neste mês.</div>'; return; }
    const groups = new Map(); for (const r of rows) { if (!groups.has(r.date)) groups.set(r.date, []); groups.get(r.date).push(r); }
    $('#m-list').innerHTML = [...groups].map(([d, list]) => `
      <div class="day"><div class="day-h"><span class="d">${esc(cap(F_LONG.format(s2d(d))))}</span><span class="s">${brl(sum(list))}</span></div>
      ${list.map((r) => `<div class="it" role="button" tabindex="0" data-id="${r.id}">
        <span><span class="m">${esc(r.method)}</span>${r.source === 'import' ? '<span class="tag">planilha</span>' : ''}<span class="o">${esc(r.note || (r.created_by_name ? 'por ' + r.created_by_name : ''))}</span></span>
        <span class="a">${brl(r.amount_cents)}</span><span class="e">Editar</span></div>`).join('')}</div>`).join('');
  }
  $('#m-prev').addEventListener('click', () => { S.listMonth = addMonths(S.listMonth, -1); renderList(); });
  $('#m-next').addEventListener('click', () => { S.listMonth = addMonths(S.listMonth, 1); renderList(); });
  $('#m-list').addEventListener('click', (e) => { const it = e.target.closest('.it'); if (it) openEdit(+it.dataset.id); });
  $('#m-list').addEventListener('keydown', (e) => { const it = e.target.closest('.it'); if (it && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEdit(+it.dataset.id); } });

  // formata o valor ao sair do campo
  for (const id of ['#e-amount', '#x-amount']) $(id).addEventListener('blur', (e) => {
    const c = parseMoney(e.target.value); if (Number.isFinite(c) && c > 0) e.target.value = (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  });

  $('#entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#e-err'); showErr(err, '');
    const date = $('#e-date').value, cents = parseMoney($('#e-amount').value), method = chipValue($('#e-methods'));
    if (!date) return showErr(err, 'Escolha a data.');
    if (!Number.isFinite(cents) || cents <= 0) { $('#e-amount').focus(); return showErr(err, 'Digite o valor. Exemplo: 1.250,00'); }
    if (!method) return showErr(err, 'Escolha a forma de pagamento.');
    if (date > todaySP()) return showErr(err, 'A data não pode ser no futuro.');
    const btn = $('#entry-form .btn'); btn.disabled = true;
    try {
      await api('POST', '/api/entries', { date, amount_cents: cents, method, note: $('#e-note').value.trim() });
      store.set('lastMethod', method);
      toast(`Entrada de ${brl(cents)} lançada (${method}).`);
      $('#e-amount').value = ''; $('#e-note').value = '';
      await loadAll(true);
      S.listMonth = monthStart(date);
      renderToday(); renderList();
      $('#e-amount').focus();
    } catch (x) { showErr(err, x.message); } finally { btn.disabled = false; }
  });

  // ---------- editar ----------
  const dlgEdit = $('#dlg-edit');
  function openEdit(id) {
    const r = S.all.find((x) => x.id === id); if (!r) return;
    S.editing = r;
    $('#x-date').value = r.date;
    $('#x-amount').value = (r.amount_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    setChip($('#x-methods'), r.method);
    $('#x-note').value = r.note || '';
    const when = (s) => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '';
    $('#x-meta').textContent = (r.source === 'import' ? 'Importado da planilha' : 'Lançado por ' + (r.created_by_name || '—')) + ' em ' + when(r.created_at)
      + (r.updated_at && r.updated_at !== r.created_at ? ` · alterado por ${r.updated_by_name || '—'} em ${when(r.updated_at)}` : '');
    showErr($('#x-err'), ''); $('#x-confirm').hidden = true;
    dlgEdit.showModal();
  }
  $('#x-cancel').addEventListener('click', () => dlgEdit.close());
  $('#edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#x-err'); showErr(err, '');
    const cents = parseMoney($('#x-amount').value), method = chipValue($('#x-methods')), date = $('#x-date').value;
    if (!date) return showErr(err, 'Escolha a data.');
    if (!Number.isFinite(cents) || cents <= 0) return showErr(err, 'Valor inválido.');
    if (!method) return showErr(err, 'Escolha a forma de pagamento.');
    try {
      await api('PUT', '/api/entries/' + S.editing.id, { date, amount_cents: cents, method, note: $('#x-note').value.trim() });
      dlgEdit.close(); toast('Lançamento atualizado.');
      await loadAll(true); renderToday(); renderList();
    } catch (x) { showErr(err, x.message); }
  });
  $('#x-del').addEventListener('click', () => { $('#x-confirm').hidden = false; $('#x-del-yes').focus(); });
  $('#x-del-no').addEventListener('click', () => { $('#x-confirm').hidden = true; });
  $('#x-del-yes').addEventListener('click', async () => {
    try {
      await api('DELETE', '/api/entries/' + S.editing.id);
      dlgEdit.close(); toast('Lançamento excluído.');
      await loadAll(true); renderToday(); renderList();
    } catch (x) { showErr($('#x-err'), x.message); }
  });

  // =====================================================================
  // IMPORTAR
  // =====================================================================
  let impRows = [];
  function splitCsvLine(line, sep) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur); return out.map((s) => s.trim());
  }
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  function matchMethod(s) {
    const n = norm(s || '');
    if (!n) return 'Não informado';
    const exact = S.methods.find((m) => norm(m) === n); if (exact) return exact;
    if (n.includes('pix')) return 'Pix';
    if (n.includes('dinheiro') || n.includes('especie')) return 'Dinheiro';
    if (n.includes('debito')) return 'Cartão de débito';
    if (n.includes('credito') || n.includes('cartao')) return 'Cartão de crédito';
    if (n.includes('boleto') || n.includes('prazo') || n.includes('crediario')) return 'Boleto / a prazo';
    if (n.includes('permuta') || n.includes('troca')) return 'Permuta';
    return null;
  }
  function parseCsv(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return { rows: [], errors: ['Arquivo vazio.'] };
    const sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
    const rows = [], errors = [];
    lines.forEach((line, i) => {
      const c = splitCsvLine(line, sep);
      if (i === 0 && /data/i.test(c[0] || '')) return;
      let d = c[0] || '', m;
      if ((m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) d = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(s2d(d)) || d2s(s2d(d)) !== d) { errors.push(`Linha ${i + 1}: data "${c[0]}" inválida`); return; }
      const cents = parseMoney(c[1]);
      if (!Number.isFinite(cents) || cents <= 0) { errors.push(`Linha ${i + 1}: valor "${c[1] || ''}" inválido`); return; }
      const method = matchMethod(c[2]);
      if (!method) { errors.push(`Linha ${i + 1}: forma "${c[2]}" não reconhecida`); return; }
      rows.push({ date: d, amount_cents: cents, method, note: (c[3] || '').slice(0, 300) });
    });
    return { rows, errors };
  }
  async function readText(file) {
    const buf = await file.arrayBuffer();
    let t = new TextDecoder('utf-8').decode(buf);
    if (t.includes('�')) t = new TextDecoder('windows-1252').decode(buf);
    return t;
  }

  // ---------- leitura de planilha .xlsx (tudo no navegador; o arquivo não sai do computador) ----------
  async function unzip(buf, wanted) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Arquivo do Excel inválido ou corrompido.');
    let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true); const out = {};
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + xl + cl;
      if (!wanted(name)) continue;
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const data = u8.slice(start, start + csize);
      if (method === 0) out[name] = dec.decode(data);
      else if (method === 8) out[name] = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    return out;
  }
  const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  function cellNum(v) {
    if (typeof v === 'number') return v;
    const s = String(v ?? '').trim().replace(/[R$\s]/g, '');
    if (!s) return NaN;
    if (/^\d{1,3}(,\d{3})+,\d{1,2}$/.test(s)) { const i = s.lastIndexOf(','); return parseFloat(s.slice(0, i).replace(/,/g, '') + '.' + s.slice(i + 1)); }
    const c = parseMoney(s); return Number.isFinite(c) ? c / 100 : NaN;
  }
  async function parseXlsx(buf) {
    const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
    const xml = (t) => new DOMParser().parseFromString(t || '<x/>', 'application/xml');
    const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
    const shared = tags(xml(files['xl/sharedStrings.xml']), 'si').map((si) => tags(si, 't').map((t) => t.textContent).join(''));
    const rels = {}; for (const r of tags(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship')) rels[r.getAttribute('Id')] = r.getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/');
    const sheets = tags(xml(files['xl/workbook.xml']), 'sheet').map((s) => ({ name: s.getAttribute('name'), path: rels[s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id')] }));
    if (!sheets.length) throw new Error('Não encontrei abas na planilha.');
    const rows = [], errors = [], fixes = [];
    for (const sh of sheets) {
      const doc = xml(files[sh.path]);
      const grid = []; // linhas: {A,B,C}
      for (const r of tags(doc, 'row')) {
        const line = {};
        for (const c of tags(r, 'c')) {
          const col = (c.getAttribute('r') || '').replace(/\d+/g, ''); if (!['A', 'B', 'C'].includes(col)) continue;
          const t = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent;
          line[col] = t === 's' ? shared[+v] : t === 'inlineStr' ? tags(c, 't').map((x) => x.textContent).join('') : t === 'str' ? v : (v != null ? Number(v) : undefined);
        }
        line.row = +r.getAttribute('r'); grid.push(line);
      }
      // linhas de dia: coluna A é data do Excel (número de série)
      const days = grid.filter((l) => typeof l.A === 'number' && l.A > 40000 && l.A < 60000);
      if (!days.length) continue;
      const valCol = ['C', 'B'].map((k) => [k, days.filter((l) => Number.isFinite(cellNum(l[k])) && cellNum(l[k]) > 0).length]).sort((a, b) => b[1] - a[1])[0][0];
      const toIso = (serial) => d2s(new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 864e5));
      // mês e ano da aba: pelo nome (ex.: "julho") ou pelo mês mais comum
      const count = new Map(); for (const l of days) { const k = toIso(l.A).slice(0, 7); count.set(k, (count.get(k) || 0) + 1); }
      const common = [...count].sort((a, b) => b[1] - a[1])[0][0];
      const mi = MESES.indexOf(norm(sh.name));
      const ym = mi >= 0 ? common.slice(0, 4) + '-' + String(mi + 1).padStart(2, '0') : common;
      for (const l of days) {
        let d = toIso(l.A);
        if (d.slice(0, 7) !== ym) {
          const fixed = ym + d.slice(7);
          if (d2s(s2d(fixed)) === fixed) { fixes.push(`Aba ${sh.name}: ${fmtDate(d)} → ${fmtDate(fixed)}`); d = fixed; }
        }
        const v = cellNum(l[valCol]);
        if (!Number.isFinite(v) || v <= 0) { if (String(l[valCol] ?? '').trim()) errors.push(`Aba ${sh.name}, linha ${l.row}: valor "${l[valCol]}" não entendido`); continue; }
        rows.push({ date: d, amount_cents: Math.round(v * 100), method: 'Não informado', note: 'Total do dia (planilha)' });
      }
    }
    if (!rows.length) throw new Error('Não encontrei dias com valores na planilha. A data deve estar na coluna A e o valor na coluna B ou C.');
    rows.sort((a, b) => (a.date < b.date ? -1 : 1));
    return { rows, errors, fixes };
  }
  $('#imp-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; impRows = []; $('#imp-go').disabled = true; showErr($('#imp-err'), '');
    if (!f) { $('#imp-preview').innerHTML = ''; return; }
    const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    let rows, errors, fixes = [];
    try {
      if (head[0] === 0x50 && head[1] === 0x4b) ({ rows, errors, fixes } = await parseXlsx(await f.arrayBuffer()));
      else if (/\.xls$/i.test(f.name)) throw new Error('Formato .xls antigo. No Excel, salve como .xlsx (Pasta de Trabalho do Excel) e tente de novo.');
      else ({ rows, errors } = parseCsv(await readText(f)));
    } catch (x) { $('#imp-preview').innerHTML = `<p class="err">${esc(x.message)}</p>`; return; }
    impRows = rows;
    const months = new Map(); for (const r of rows) { const k = monthStart(r.date); const a = months.get(k) || { t: 0, n: 0 }; a.t += r.amount_cents; a.n++; months.set(k, a); }
    const sorted = rows.map((r) => r.date).sort();
    $('#imp-preview').innerHTML = rows.length ? `
      <div class="note-box"><b>${NUM.format(rows.length)} linhas prontas</b> · ${fmtDate(sorted[0])} a ${fmtDate(sorted.at(-1))} · total <b>${brl(sum(rows))}</b></div>
      <div class="tablewrap"><table><thead><tr><th>Mês</th><th class="num">Linhas</th><th class="num">Total</th></tr></thead><tbody>
      ${[...months].sort().map(([k, a]) => `<tr><td>${esc(monthName(k))}</td><td class="num">${a.n}</td><td class="num">${brl(a.t)}</td></tr>`).join('')}
      </tbody></table></div>${fixes.length ? `<p class="note-box"><b>Datas corrigidas</b> (estavam com o mês errado na aba):<br>${fixes.map(esc).join('<br>')}</p>` : ''}${errors.length ? `<p class="err">${errors.length} linha(s) com problema serão ignoradas:<br>${errors.slice(0, 8).map(esc).join('<br>')}${errors.length > 8 ? '<br>…' : ''}</p>` : ''}`
      : `<p class="err">Nenhuma linha válida. ${errors.slice(0, 5).map(esc).join('<br>')}</p>`;
    $('#imp-go').disabled = !rows.length;
  });
  $('#imp-go').addEventListener('click', async () => {
    const btn = $('#imp-go'); btn.disabled = true; showErr($('#imp-err'), '');
    try {
      const r = await api('POST', '/api/import', { rows: impRows, replace_imported: $('#imp-replace').checked });
      toast(`${NUM.format(r.imported)} lançamentos importados${r.removed ? ` (${NUM.format(r.removed)} antigos substituídos)` : ''}.`);
      invalidate(); impRows = []; $('#imp-file').value = ''; $('#imp-preview').innerHTML = ''; $('#imp-replace').checked = true;
      location.hash = '#painel';
    } catch (x) { showErr($('#imp-err'), x.message); btn.disabled = false; }
  });

  // =====================================================================
  // USUÁRIOS
  // =====================================================================
  let users = [];
  async function renderUsers() {
    users = (await api('GET', '/api/users')).users;
    $('#u-list').innerHTML = `<div class="ul">${users.map((u) => `
      <div class="u${u.active ? '' : ' off'}" data-id="${u.id}">
        <div class="nm">${esc(u.name)}<span class="pill${u.role === 'admin' ? ' adm' : ''}">${u.role === 'admin' ? 'Admin' : 'Operador'}</span>${u.active ? '' : '<span class="pill">Desativado</span>'}${u.locked_until ? `<span class="pill lock">Bloqueado até ${new Date(u.locked_until).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}</span>` : ''}<small>${esc(u.username)}</small></div>
        <div class="acts">${u.locked_until ? '<button type="button" class="linkbtn" data-a="unlock">Desbloquear</button>' : ''}${u.id === S.user.id ? '<span class="muted">você</span>' : `
          <button type="button" class="linkbtn" data-a="role">${u.role === 'admin' ? 'Tornar operador' : 'Tornar admin'}</button>
          <button type="button" class="linkbtn" data-a="pass">Nova senha</button>
          <button type="button" class="linkbtn" data-a="active">${u.active ? 'Desativar' : 'Reativar'}</button>`}</div>
      </div>`).join('')}</div>`;
    const log = (await api('GET', '/api/login-log')).log;
    const when = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    $('#log-list').innerHTML = log.length ? `<table><thead><tr><th>Quando</th><th>Usuário</th><th>Resultado</th><th>Endereço (IP)</th></tr></thead><tbody>${
      log.map((l) => `<tr><td>${when(l.at)}</td><td>${esc(l.username)}</td><td>${l.ok ? '<span class="ok">✓ Entrou</span>' : `<span class="no">✕ Recusado</span> <span class="muted">${esc(l.reason)}</span>`}</td><td class="muted">${esc(l.ip)}</td></tr>`).join('')
    }</tbody></table>` : '<div class="empty">Nenhuma tentativa registrada.</div>';
  }
  $('#u-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const u = users.find((x) => x.id === +b.closest('.u').dataset.id);
    const body = { name: u.name };
    if (b.dataset.a === 'role') body.role = u.role === 'admin' ? 'operador' : 'admin';
    if (b.dataset.a === 'active') body.active = !u.active;
    if (b.dataset.a === 'unlock') body.unlock = true;
    if (b.dataset.a === 'pass') {
      const p = prompt(`Nova senha para ${u.name} (mínimo 8 caracteres):`); if (!p) return;
      body.password = p;
    }
    try { await api('PUT', '/api/users/' + u.id, body); toast('Usuário atualizado.'); renderUsers(); } catch (x) { toast(x.message); }
  });
  $('#u-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const err = $('#u-err'); showErr(err, '');
    try {
      await api('POST', '/api/users', { name: $('#u-name').value, username: $('#u-user').value, password: $('#u-pass').value, role: $('#u-role').value });
      toast('Usuário criado.'); e.target.reset(); renderUsers();
    } catch (x) { showErr(err, x.message); }
  });

  // ---------- trocar senha ----------
  const dlgPass = $('#dlg-pass');
  $('#btn-pass').addEventListener('click', () => { $('#pass-form').reset(); showErr($('#p-err'), ''); dlgPass.showModal(); });
  $('#p-cancel').addEventListener('click', () => dlgPass.close());
  $('#pass-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/password', { current: $('#p-cur').value, next: $('#p-new').value }); dlgPass.close(); toast('Senha alterada.'); }
    catch (x) { showErr($('#p-err'), x.message); }
  });

  boot();
})();
