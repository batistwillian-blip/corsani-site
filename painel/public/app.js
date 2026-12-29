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
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, Math.max(3200, msg.length * 55));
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
      S.user = me.user; S.methods = me.methods; S.settings = me.settings || { metas: {} };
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
  const VIEWS = ['painel', 'lancamentos', 'pagar', 'balanco', 'importar', 'usuarios'];
  function route() {
    if (!S.user) return;
    let v = location.hash.slice(1);
    if (!VIEWS.includes(v) || (['importar', 'usuarios', 'pagar', 'balanco'].includes(v) && S.user.role !== 'admin')) v = 'painel';
    S.view = v;
    for (const n of VIEWS) $('#v-' + n).hidden = n !== v;
    for (const a of $$('.nav a')) { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    hideTip();
    ({ painel: renderPainel, lancamentos: renderLanc, pagar: renderPagar, balanco: renderBalanco, importar: async () => {}, usuarios: renderUsers })[v]().catch((err) => toast(err.message));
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
  const wday = (d) => s2d(d).getUTCDay();
  const isWorkday = (d) => wday(d) !== 0; // a loja abre de segunda a sábado
  const median = (arr) => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y), h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
  const daysIn = (map, a, b) => [...map].filter(([d]) => d >= a && d <= b);
  const sumDays = (list) => list.reduce((t, [, v]) => t + v, 0);
  const signPct = (x) => `${x >= 0 ? '+' : '−'}${pct(Math.abs(x))}`;
  function deltaHtml(cur, old, label) {
    if (!old) return `<span class="muted">${label ? 'sem dados de ' + esc(label) : 'sem comparação'}</span>`;
    const x = (cur - old) / old, up = x >= 0;
    return `<span class="delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${pct(Math.abs(x))}</span>${label ? ' vs. ' + esc(label) : ''}`;
  }
  const metaFor = (month) => { const m = S.settings?.metas || {}; return m[month] ?? m.padrao ?? 0; };

  // quanto se espera num dia: média do mesmo dia da semana nos 90 dias anteriores à data de referência
  function weekdayExpect(map, ref) {
    const from = addDays(ref, -90);
    const acc = Array.from({ length: 7 }, () => ({ t: 0, n: 0 })); let T = 0, N = 0;
    for (const [d, v] of map) if (d >= from && d < ref) { const w = wday(d); acc[w].t += v; acc[w].n++; T += v; N++; }
    const base = N ? T / N : 0;
    return (w) => (acc[w].n >= 3 ? acc[w].t / acc[w].n : base);
  }

  async function renderPainel() {
    if (!P.from) setPreset(P.preset || 'mes');
    else for (const b of $$('#presets button')) b.setAttribute('aria-pressed', String(b.dataset.p === P.preset));
    const all = await loadAll();
    const map = byDay(all);
    const fin = S.user.role === 'admin' ? await loadAp().catch(() => false) : false;
    S.fin = fin;
    renderExec(map, fin); renderHealth(map, fin);
    $('#fin').hidden = !fin; $('#res').hidden = !fin;
    if (fin) { drawFin(map); drawDre(map); }

    const rows = inRange(all, P.from, P.to);
    const days = byDay(rows);
    const [pf, pt] = prevRange(P.from, P.to);
    const prevMap = byDay(inRange(all, pf, pt));
    const vals = [...days.values()];
    const total = sumDays([...days]), prevTotal = sumDays([...prevMap]);
    const n = days.size, avg = n ? total / n : 0, prevAvg = prevMap.size ? prevTotal / prevMap.size : 0;
    let best = null, worst = null;
    for (const [d, v] of days) { if (!best || v > best[1]) best = [d, v]; if (!worst || v < worst[1]) worst = [d, v]; }
    const above = vals.filter((v) => v >= avg).length;
    const prevLbl = `${fmtShort(pf)} a ${fmtShort(pt)}`;
    const yoyTotal = sumDays(daysIn(map, addMonths(P.from, -12), addMonths(P.to, -12)));
    $('#period-sub').textContent = `${fmtDate(P.from)} a ${fmtDate(P.to)} · comparado com ${prevLbl}`;

    $('#kpis').innerHTML = `
      <div class="kpi hero"><div class="lbl">Total de entradas</div><div class="val" title="${brl(total)}">${brl0(total)}</div><div class="sub">${deltaHtml(total, prevTotal, prevLbl)}${yoyTotal ? `<br>${deltaHtml(total, yoyTotal, 'mesmo período do ano passado')}` : ''}</div></div>
      <div class="kpi"><div class="lbl">Média por dia</div><div class="val">${brl0(avg)}</div><div class="sub">${deltaHtml(avg, prevAvg, 'anterior')}</div></div>
      <div class="kpi"><div class="lbl">Dia típico (mediana)</div><div class="val">${brl0(median(vals))}</div><div class="sub">${n ? `${above} de ${n} dias acima da média` : '—'}</div></div>
      <div class="kpi"><div class="lbl">Melhor dia</div><div class="val">${best ? brl0(best[1]) : '—'}</div><div class="sub">${best ? esc(cap(F_LONG.format(s2d(best[0])))) : 'sem lançamentos'}</div></div>
      <div class="kpi"><div class="lbl">Dias com movimento</div><div class="val">${n}</div><div class="sub">${worst ? `menor: ${brl0(worst[1])} em ${fmtShort(worst[0])}` : '—'}</div></div>`;

    drawDaily(rows, days, avg);
    drawPace(map);
    drawMonthly(map);
    drawHeat(map);
    drawWeekday(days);
    drawPhase(days);
    drawTop(days, avg);
    drawInsights(map, days, avg, total, prevTotal);
    drawMethods(rows);
  }

  // ---------- Panorama: placar executivo ----------
  function spark(vals, cls = '') {
    const v = vals.map((x) => (Number.isFinite(x) ? x : 0));
    if (v.length < 2) return '';
    const lo = Math.min(0, ...v), hi = Math.max(...v, 1), W = 120, H = 34;
    const X = (i) => (i / (v.length - 1)) * W, Y = (x) => H - 2 - ((x - lo) / (hi - lo || 1)) * (H - 4);
    const d = v.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join('');
    return `<svg class="spk ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="spk-a" d="${d}L${W},${H}L0,${H}Z"/><path class="spk-l" d="${d}"/><circle class="spk-d" cx="${X(v.length - 1)}" cy="${Y(v.at(-1))}" r="2.6"/></svg>`;
  }
  const dlt = (cur, old, lbl) => (old ? `<span class="dl ${cur >= old ? 'up' : 'down'}">${cur >= old ? '▲' : '▼'} ${pct(Math.abs((cur - old) / old))}</span> <span class="dl-l">${lbl}</span>` : '');
  function monthTotals(map) { const m = new Map(); for (const [d, v] of map) { const k = monthStart(d); m.set(k, (m.get(k) || 0) + v); } return m; }
  function execData(map) {
    const t = todaySP(), ms = monthStart(t), me = monthEnd(t), pms = addMonths(ms, -1);
    const mtd = sumDays(daysIn(map, ms, t)), prevSame = sumDays(daysIn(map, pms, addMonths(t, -1))), prevFull = sumDays(daysIn(map, pms, monthEnd(pms)));
    const yoySame = sumDays(daysIn(map, addMonths(ms, -12), addMonths(t, -12)));
    const exp = weekdayExpect(map, t), todayV = map.get(t) || 0;
    let remaining = 0, remDays = 0, wdTotal = 0, wdDone = 0;
    for (let d = ms; d <= me; d = addDays(d, 1)) if (isWorkday(d)) { wdTotal++; if (d < t || (d === t && todayV)) wdDone++; else { remaining += exp(wday(d)); remDays++; } }
    return { t, ms, me, pms, mtd, prevSame, prevFull, yoySame, exp, todayV, remaining, remDays, wdTotal, wdDone, proj: mtd + remaining };
  }
  function renderExec(map, fin) {
    const x = execData(map), { t, ms, me } = x, isAdmin = S.user.role === 'admin', mName = F_MONTH.format(s2d(ms)).split(' ')[0];
    const when = (ms2) => new Date(ms2).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    let last = null; for (const d of map.keys()) if (d <= t && (!last || d > last)) last = d;
    $('#pano-sub').textContent = `${cap(F_LONG.format(s2d(t)))} · dia útil ${x.wdDone} de ${x.wdTotal}${last ? ` · caixa lançado até ${fmtShort(last)}` : ''}`;
    $('#pano-sync').innerHTML = fin && AP.sync?.last_ok ? `<i class="dot ${AP.sync.late || AP.sync.last_error ? 'bad' : 'ok'}"></i>CH atualizado ${when(AP.sync.last_ok)}` : '';

    // meta: a definida pelo administrador ou, sem ela, o mínimo para pagar as contas que vencem no mês
    let meta = metaFor(t.slice(0, 7)), metaLbl = 'Meta do mês', auto = false;
    if (!meta && fin) {
      const contas = apSum(AP.rows.filter((r) => r.vencimento >= ms && r.vencimento <= me)) + apSum(AP.rows.filter((r) => apOpen(r) && r.vencimento < ms));
      if (contas) { meta = contas; metaLbl = 'Mínimo para pagar as contas do mês'; auto = true; }
    }
    const prog = meta ? x.mtd / meta : 0, ideal = x.wdTotal ? x.wdDone / x.wdTotal : 0, falta = Math.max(0, meta - x.mtd);
    $('#ex-main').innerHTML = `
      <span class="lbl">Faturamento de ${esc(mName)} · até hoje</span>
      <span class="big" title="${brl(x.mtd)}">${brl0(x.mtd)}</span>
      <div class="dls">${dlt(x.mtd, x.prevSame, `vs. mesmo ponto de ${esc(F_MONTH.format(s2d(x.pms)).split(' ')[0])}`)}${x.yoySame ? `<span class="sep"></span>${dlt(x.mtd, x.yoySame, `vs. ${esc(monShort(ms))}/${String(+ms.slice(0, 4) - 1).slice(2)}`)}` : ''}</div>
      ${meta ? `<div class="ex-goal">
        <div class="eg-top"><span>${metaLbl}${auto ? ' <small>(sem meta definida)</small>' : ''}</span><b>${brl0(meta)}</b></div>
        <div class="bar"><span class="bar-f" data-w="${Math.min(prog, 1) * 100}"></span><span class="bar-m" data-l="${ideal * 100}" title="Onde deveria estar hoje"></span></div>
        <div class="eg-foot"><span><b>${pct(Math.min(prog, 9.99))}</b> atingido · esperado hoje ${pct(ideal)}</span><span>${falta ? `Faltam <b>${brl0(falta)}</b>${x.remDays ? ` · <b>${brl0(falta / x.remDays)}</b>/dia` : ''}` : '<b>Meta batida!</b>'}</span></div>
      </div>` : ''}
      ${isAdmin ? `<button type="button" class="linkbtn inv" data-meta>${metaFor(t.slice(0, 7)) ? 'Alterar meta do mês' : 'Definir meta do mês'}</button>` : ''}`;
    applyDims($('#ex-main'));

    // cartões
    const mt = monthTotals(map), months = []; for (let k = addMonths(ms, -11); k <= ms; k = addMonths(k, 1)) months.push(k === ms ? x.proj : mt.get(k) || 0);
    const d30 = [], p30 = []; for (let i = 30; i >= 1; i--) d30.push(map.get(addDays(t, -i)) || 0);
    for (let i = 60; i >= 31; i--) p30.push(map.get(addDays(t, -i)) || 0);
    const avgN = (a) => { const n = a.filter((v) => v > 0); return n.length ? n.reduce((p, c) => p + c, 0) / n.length : 0; };
    const a30 = avgN(d30), a60 = avgN(p30);
    const card = (cls, lbl, val, sub, sp, title = '') => `<article class="ex-c ${cls}"><span class="lbl">${lbl}</span><span class="val"${title ? ` title="${title}"` : ''}>${val}</span><span class="sub">${sub}</span>${sp}</article>`;
    const cards = [
      card('', 'Projeção de fechamento', brl0(x.proj), x.prevFull ? dlt(x.proj, x.prevFull, `vs. ${esc(F_MONTH.format(s2d(x.pms)).split(' ')[0])}`) : `${x.remDays} dias úteis restantes`, spark(months), ''),
      card('', 'Média diária · 30 dias', brl0(a30), a60 ? dlt(a30, a60, '30 dias anteriores') : 'dias com movimento', spark(d30)),
    ];
    if (fin) {
      const open = AP.rows.filter(apOpen), venc = apSum(open.filter((r) => r.vencimento < t)), ate = apSum(open.filter((r) => r.vencimento <= me));
      const wk = []; const mon = addDays(t, -((wday(t) + 6) % 7)); for (let i = 0; i < 8; i++) { const a = addDays(mon, i * 7); wk.push(apSum(open.filter((r) => r.vencimento >= a && r.vencimento <= addDays(a, 6)))); }
      const pagoMes = apSum(AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= ms && r.data_pagamento <= t));
      const saldo = x.proj - pagoMes - ate;
      const sal = []; for (let k = addMonths(ms, -5); k < ms; k = addMonths(k, 1)) { const b = monthEnd(k); sal.push((mt.get(k) || 0) - apSum(AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= k && r.data_pagamento <= b))); } sal.push(saldo);
      cards.push(card(venc ? 'warn' : '', 'A pagar até o fim do mês', brl0(ate), venc ? `<span class="dl down">${brl0(venc)} vencidos</span>` : 'nada vencido', spark(wk, 'red')));
      cards.push(card(saldo < 0 ? 'neg' : 'pos', 'Saldo previsto do mês', `${saldo < 0 ? '−' : '+'} ${brl0(Math.abs(saldo))}`, `entradas ${compact(x.proj)} − saídas ${compact(pagoMes + ate)}`, spark(sal, saldo < 0 ? 'red' : 'green')));
    } else {
      const expT = x.exp(wday(t));
      cards.push(card('', `Hoje · ${esc(F_WD.format(s2d(t)).replace('.', ''))}`, x.todayV ? brl0(x.todayV) : '—', x.todayV ? dlt(x.todayV, expT, 'vs. média do dia') : `esperado ${brl0(expT)}`, ''));
      let best = null; for (const [d, v] of daysIn(map, ms, t)) if (!best || v > best[1]) best = [d, v];
      cards.push(card('', 'Melhor dia do mês', best ? brl0(best[1]) : '—', best ? esc(cap(F_LONG.format(s2d(best[0])))) : 'sem lançamentos', ''));
    }
    $('#ex-cards').innerHTML = cards.join('');
  }

  // ---------- Panorama: indicadores de saúde ----------
  function renderHealth(map, fin) {
    const x = execData(map), t = x.t, tiles = [];
    const tile = (st, lbl, val, txt) => tiles.push(`<article class="hl-t is-${st}"><span class="hl-s" aria-hidden="true"></span><span class="lbl">${lbl}</span><b>${val}</b><p>${txt}</p><span class="sr">Situação: ${st === 'ok' ? 'em ordem' : st === 'warn' ? 'atenção' : 'crítica'}</span></article>`);
    const meta = metaFor(t.slice(0, 7));
    if (meta) { const r = x.proj / meta; tile(r >= 1 ? 'ok' : r >= 0.9 ? 'warn' : 'bad', 'Ritmo da meta', pct(r), `A projeção de ${brl0(x.proj)} ${r >= 1 ? 'bate' : 'fica abaixo d'}a meta de ${brl0(meta)}.`); }
    else if (x.prevFull) { const r = x.proj / x.prevFull; tile(r >= 1 ? 'ok' : r >= 0.92 ? 'warn' : 'bad', 'Ritmo do mês', signPct(r - 1), `Projeção de ${brl0(x.proj)} contra ${brl0(x.prevFull)} no mês passado.`); }
    const sumR = (a, b) => sumDays(daysIn(map, a, b)), cnt = (a, b) => daysIn(map, a, b).length;
    const a90 = cnt(addDays(t, -90), addDays(t, -1)) ? sumR(addDays(t, -90), addDays(t, -1)) / cnt(addDays(t, -90), addDays(t, -1)) : 0;
    const b90 = cnt(addDays(t, -180), addDays(t, -91)) ? sumR(addDays(t, -180), addDays(t, -91)) / cnt(addDays(t, -180), addDays(t, -91)) : 0;
    if (a90 && b90) { const r = a90 / b90 - 1; tile(r >= 0 ? 'ok' : r >= -0.08 ? 'warn' : 'bad', 'Tendência · 90 dias', signPct(r), `Média de ${brl0(a90)} por dia contra ${brl0(b90)} nos 90 dias anteriores.`); }
    const y1 = sumR(addDays(t, -30), addDays(t, -1)), y0 = sumR(addMonths(addDays(t, -30), -12), addMonths(addDays(t, -1), -12));
    if (y0) { const r = y1 / y0 - 1; tile(r >= 0 ? 'ok' : r >= -0.05 ? 'warn' : 'bad', 'Comparação anual', signPct(r), `Últimos 30 dias: ${brl0(y1)}, contra ${brl0(y0)} no mesmo período do ano passado.`); }
    if (fin) {
      const open = AP.rows.filter(apOpen), venc = open.filter((r) => r.vencimento < t), vv = apSum(venc), semana = weeklyCashAvg();
      tile(!vv ? 'ok' : semana && vv < semana * 0.5 ? 'warn' : 'bad', 'Contas em dia', vv ? brl0(vv) : 'Em dia', vv ? `${plural(venc.length, 'título')} vencido${venc.length > 1 ? 's' : ''}, o mais antigo de ${fmtShort(venc[0].vencimento)}.` : 'Nenhum título vencido no CH.');
      let e = 0; for (let i = 0; i <= 30; i++) { const d = addDays(t, i); if (isWorkday(d) && !(i === 0 && x.todayV)) e += x.exp(wday(d)); }
      const o = apSum(open.filter((r) => r.vencimento <= addDays(t, 30))), c = o ? e / o : 9.99;
      tile(c >= 1.1 ? 'ok' : c >= 1 ? 'warn' : 'bad', 'Cobertura · 30 dias', o ? pct(Math.min(c, 9.99)) : '—', o ? `Entradas previstas de ${brl0(e)} para ${brl0(o)} em contas (com vencidos).` : 'Sem contas nos próximos 30 dias.');
      const pg = AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= addDays(t, -90)), vp = apSum(pg), vl = apSum(pg.filter((r) => paidLate(r)));
      if (pg.length) { const r = 1 - vl / vp; tile(r >= 0.9 ? 'ok' : r >= 0.75 ? 'warn' : 'bad', 'Pontualidade', pct(r), `do valor pago nos últimos 90 dias saiu até o vencimento.`); }
      const lm = addMonths(monthStart(t), -1), d = dreMonth(map, lm);
      if (d && d.fat) tile(d.res >= 0 ? (d.res / d.fat >= 0.05 ? 'ok' : 'warn') : 'bad', 'Resultado estimado', pct(d.res / d.fat), `Margem de ${esc(monthName(lm).split(' ')[0].toLowerCase())} depois de mercadoria e despesas (markup ${NUM.format(AP.cfg.markup)}%).`);
    }
    $('#health').innerHTML = tiles.length ? tiles.join('') : '<div class="empty">Lance mais dias de caixa para calcular os indicadores.</div>';
  }

  // ---------- Panorama: DRE gerencial estimado ----------
  function dreMonth(map, k) {
    const t = todaySP(), b = monthEnd(k) < t ? monthEnd(k) : t, mk = AP.cfg.markup / 100;
    const fat = sumDays(daysIn(map, k, b));
    const paid = AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= k && r.data_pagamento <= b);
    const merc = apSum(paid.filter(isMerc)), despTot = apSum(paid.filter((r) => !isMerc(r))), extra = AP.cfg.extras_cents || 0;
    const vc = varCfg(), desp = despTot - (vc.imp ? apSum(paid.filter(isTax)) : 0), imp = fat * vc.imp, card = fat * vc.card;
    const cmv = fat / (1 + mk), lb = fat - cmv, res = lb - imp - card - desp - extra;
    return { k, fat, cmv, lb, imp, card, desp, extra, res, merc, caixa: fat - merc - despTot - extra, parcial: b < monthEnd(k) };
  }
  function drawDre(map) {
    const t = todaySP(), m0 = monthStart(t);
    let firstAp = null; for (const r of AP.rows) if (r.data_pagamento && (!firstAp || r.data_pagamento < firstAp)) firstAp = r.data_pagamento;
    const apM = firstAp ? (firstAp.slice(8) === '01' ? monthStart(firstAp) : addMonths(monthStart(firstAp), 1)) : m0;
    const cols = []; for (let k = [addMonths(m0, -5), apM].sort().at(-1); k <= m0; k = addMonths(k, 1)) cols.push(dreMonth(map, k));
    $('#dre-h').textContent = `Markup ${NUM.format(AP.cfg.markup)}% · margem bruta ${pct(AP.cfg.markup / (100 + AP.cfg.markup))}`;
    $('#res-sub').textContent = 'Estimativa a partir do caixa lançado e dos títulos pagos no CH';
    const tot = cols.filter((c) => !c.parcial).reduce((a, c) => { for (const k of ['fat', 'cmv', 'lb', 'imp', 'card', 'desp', 'extra', 'res', 'merc', 'caixa']) a[k] = (a[k] || 0) + c[k]; return a; }, {});
    const nFull = cols.filter((c) => !c.parcial).length;
    const v = (n, neg) => `${neg && n ? '− ' : ''}${brl0(Math.abs(n))}`;
    const row = (cls, lbl, key, neg, fmt) => `<tr class="${cls}"><th scope="row">${lbl}</th>${cols.map((c) => `<td>${fmt ? fmt(c) : v(c[key], neg)}</td>`).join('')}${nFull ? `<td class="tot">${fmt ? fmt(tot) : v(tot[key], neg)}</td>` : ''}</tr>`;
    const mg = (c) => (c.fat ? `<span class="${c.res < 0 ? 'neg' : 'pos'}">${pct(c.res / c.fat)}</span>` : '—');
    const sal = (c) => `<span class="${c.caixa < 0 ? 'neg' : 'pos'}">${c.caixa < 0 ? '− ' : '+ '}${brl0(Math.abs(c.caixa))}</span>`;
    $('#dre').innerHTML = `<table class="dre"><thead><tr><th></th>${cols.map((c) => `<th scope="col">${esc(cap(monShort(c.k)))}/${c.k.slice(2, 4)}${c.parcial ? '<small>parcial</small>' : ''}</th>`).join('')}${nFull ? `<th class="tot" scope="col">Total<small>${nFull} meses fechados</small></th>` : ''}</tr></thead><tbody>
      ${row('main', 'Faturamento (entradas de caixa)', 'fat')}
      ${row('', '(−) Custo da mercadoria vendida', 'cmv', true)}
      ${row('sub', '= Lucro bruto', 'lb')}
      ${varCfg().imp ? row('', '(−) Impostos sobre a venda', 'imp', true) : ''}
      ${varCfg().card ? row('', '(−) Taxas de cartão', 'card', true) : ''}
      ${row('', varCfg().imp ? '(−) Despesas fixas pagas no CH' : '(−) Despesas pagas no CH', 'desp', true)}
      ${AP.cfg.extras_cents ? row('', '(−) Despesas fora do CH', 'extra', true) : ''}
      ${row('res', '= Resultado estimado', 'res', false, (c) => `<span class="${c.res < 0 ? 'neg' : 'pos'}">${c.res < 0 ? '− ' : ''}${brl0(Math.abs(c.res))}</span>`)}
      ${row('pctr', 'Margem líquida', null, false, mg)}
      <tr class="gap"><td colspan="${cols.length + 2}"></td></tr>
      ${row('memo', 'Compras de mercadoria pagas', 'merc')}
      ${row('memo', 'Saldo de caixa (entradas − pagamentos)', null, false, sal)}
    </tbody></table>
    <p class="muted">Custo da mercadoria estimado pelo markup (faturamento ÷ ${NUM.format(1 + AP.cfg.markup / 100)}). Despesas são os títulos pagos no CH fora dos planos marcados como mercadoria${AP.cfg.extras_cents ? ', mais as despesas fora do CH informadas' : ''}. Ajuste em <a href="#pagar">Contas a pagar → Ajustes da análise</a>.</p>`;
  }

  // ---------- Caixa × contas a pagar (administradores) ----------
  let apLoadedAt = 0;
  async function loadAp(force) {
    if (force || !apLoadedAt || Date.now() - apLoadedAt > 60e3) {
      const t = todaySP(), data = await api('GET', `/api/pagar?from=${addDays(t, -400)}&to=${addDays(t, 400)}`);
      AP.rows = data.rows.filter((r) => r.ativo); AP.sync = data.sync; AP.cfg = data.config; apLoadedAt = Date.now();
    }
    return AP.rows.length > 0;
  }
  // barras agrupadas: groups [{label, vals:[...], cls:[...], tip, foot, footCls}]
  function groupChart(box, groups, opt = {}) {
    const W = Math.max(280, box.clientWidth || 600), H = opt.height || 280, m = { t: 22, r: 10, b: 46, l: 58 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const maxV = Math.max(0, ...groups.flatMap((g) => g.vals));
    if (!maxV) return empty(box);
    const { max, step: tick } = niceScale(maxV), y = (v) => m.t + ih - (v / max) * ih;
    const step = iw / groups.length, n = groups[0].vals.length, pad = Math.max(3, Math.min(step * 0.22, 16)), bw = Math.max(2, (step - pad) / n - 2);
    const s = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opt.label || '')}">`];
    yAxis(s, m, W, y, max, tick);
    const every = Math.max(1, Math.ceil(46 / step));
    groups.forEach((g, i) => {
      const x0 = m.l + i * step + pad / 2;
      g.vals.forEach((v, j) => s.push(`<path class="b ${g.cls[j] || ''}" data-i="${i}" d="${barPath(x0 + j * (bw + 2), y(v), bw, m.t + ih - y(v))}"/>`));
      const cx = m.l + i * step + step / 2;
      if (i % every === 0 || g.force) {
        s.push(`<text class="ax" x="${cx}" y="${H - 28}" text-anchor="middle">${esc(g.label)}</text>`);
        if (g.foot && step >= 44) s.push(`<text class="ax ft ${g.footCls || ''}" x="${cx}" y="${H - 10}" text-anchor="middle">${esc(g.foot)}</text>`);
      }
    });
    groups.forEach((g, i) => s.push(`<rect class="hit" data-i="${i}" x="${m.l + i * step}" y="${m.t}" width="${step}" height="${ih}"/>`));
    s.push('</svg>');
    box.innerHTML = s.join('');
    const svg = box.firstChild; let last = null;
    const over = (ev) => {
      const h = ev.target.closest('.hit'); if (!h) return; const i = +h.dataset.i;
      if (last !== i) { $$('.b.hov', svg).forEach((b) => b.classList.remove('hov')); $$(`.b[data-i="${i}"]`, svg).forEach((b) => b.classList.add('hov')); last = i; }
      showTip(groups[i].tip, ev);
    };
    svg.addEventListener('pointermove', over); svg.addEventListener('pointerdown', over);
    svg.addEventListener('pointerleave', () => { hideTip(); $$('.b.hov', svg).forEach((b) => b.classList.remove('hov')); last = null; });
  }
  function drawFin(map) {
    const t = todaySP(), m0 = monthStart(t), exp = weekdayExpect(map, t), todayV = map.get(t) || 0, groups = [];
    let firstCash = null; for (const d of map.keys()) if (!firstCash || d < firstCash) firstCash = d;
    // o CH só manda ~6 meses para trás: começa no primeiro mês completo coberto pelos títulos
    let firstAp = null; for (const r of AP.rows) if (!firstAp || r.vencimento < firstAp) firstAp = r.vencimento;
    const apM = firstAp ? (firstAp.slice(8) === '01' ? monthStart(firstAp) : addMonths(monthStart(firstAp), 1)) : m0;
    const startM = [addMonths(m0, -10), firstCash ? monthStart(firstCash) : m0, apM].sort().at(-1);
    const paidIn = (a, b) => apSum(AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= a && r.data_pagamento <= b));
    const futEnt = (a, b) => { let v = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkday(d) && (d > t || (d === t && !todayV))) v += exp(wday(d)); return v; };
    const open = AP.rows.filter(apOpen);
    for (let k = startM; k <= addMonths(m0, 1); k = addMonths(k, 1)) {
      const a = k, b = monthEnd(k), cur = k === m0, fut = k > m0;
      const ent = [...map].filter(([d]) => d >= a && d <= b).reduce((x, [, v]) => x + v, 0) + (cur || fut ? futEnt(a, b) : 0);
      let sai = paidIn(a, b);
      if (cur) sai += apSum(open.filter((r) => r.vencimento <= b));
      if (fut) sai = apSum(open.filter((r) => r.vencimento >= a && r.vencimento <= b));
      const sal = ent - sai;
      groups.push({ label: monShort(k) + (k.slice(5, 7) === '01' || k === startM ? ' ' + k.slice(2, 4) : ''), force: true, vals: [ent, sai],
        cls: cur || fut ? ['lt', 'wl'] : ['', 'warn'], foot: (sal >= 0 ? '+' : '−') + compact(Math.abs(sal)), footCls: sal >= 0 ? 'pos' : 'neg',
        tip: `<small>${esc(monthName(k))}${cur ? ' · realizado + previsto' : fut ? ' · previsão' : ''}</small><b>${sal >= 0 ? '+' : '−'} ${brl0(Math.abs(sal))}</b><small>Entradas: ${brl0(ent)}<br>${fut ? 'A pagar' : cur ? 'Pago + a pagar' : 'Pago'}: ${brl0(sai)}</small>` });
    }
    legend($('#l-fin'), [['nv', 'Entradas de caixa'], ['warn', 'Pagamentos (CH)'], ['lt', 'Entradas previstas'], ['wl', 'A pagar']]);
    const narrow = ($('#c-fin').clientWidth || 600) < 560;
    groupChart($('#c-fin'), narrow ? groups.slice(-5) : groups, { label: 'Entradas e pagamentos por mês', height: 300 });
    drawCum(map); drawNext();
  }
  function drawCum(map) {
    const t = todaySP(), exp = weekdayExpect(map, t), todayV = map.get(t) || 0, open = AP.rows.filter(apOpen);
    const pts = []; let e = 0, o = apSum(open.filter((r) => r.vencimento < t)), neg = null;
    for (let i = 0; i <= 30; i++) {
      const d = addDays(t, i);
      if (isWorkday(d) && !(i === 0 && todayV)) e += exp(wday(d));
      if (i === 0 && todayV) e += todayV;
      o += apSum(open.filter((r) => r.vencimento === d));
      pts.push({ d, e, o }); if (neg == null && e < o) neg = i;
    }
    const W = Math.max(280, $('#c-cum').clientWidth || 500), H = 250, m = { t: 18, r: 14, b: 26, l: 58 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const { max, step: tick } = niceScale(Math.max(...pts.map((p) => Math.max(p.e, p.o)), 1));
    const x = (i) => m.l + (i / 30) * iw, y = (v) => m.t + ih - (v / max) * ih;
    const s = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Fluxo acumulado de 30 dias">`];
    yAxis(s, m, W, y, max, tick);
    const path = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
    // área entre as linhas onde falta dinheiro
    pts.forEach((p, i) => { if (i && p.e < p.o) s.push(`<path class="gap" d="M${x(i - 1)},${y(pts[i - 1].e)}L${x(i)},${y(p.e)}L${x(i)},${y(p.o)}L${x(i - 1)},${y(pts[i - 1].o)}Z"/>`); });
    s.push(`<path class="ln ent" d="${path('e')}"/><path class="ln sai" d="${path('o')}"/>`);
    [0, 7, 14, 21, 30].forEach((i) => s.push(`<text class="ax" x="${x(i)}" y="${H - 8}" text-anchor="middle">${i ? fmtShort(pts[i].d) : 'hoje'}</text>`));
    const L = pts[30];
    s.push(`<text class="end-l" x="${x(30) - 4}" y="${y(L.e) + (L.e < L.o ? 18 : -8)}" text-anchor="end">${compact(L.e)}</text>`);
    s.push(`<line class="xh" id="cum-x" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" visibility="hidden"/>`);
    s.push(`<rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}"/></svg>`);
    const box = $('#c-cum'); box.innerHTML = s.join('');
    const svg = box.firstChild, xh = $('#cum-x', svg);
    svg.addEventListener('pointermove', (ev) => {
      const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W, i = Math.max(0, Math.min(30, Math.round(((px - m.l) / iw) * 30))), p = pts[i];
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
      showTip(`<small>Até ${esc(F_LONG.format(s2d(p.d)))}</small><b>${p.e >= p.o ? '+' : '−'} ${brl0(Math.abs(p.e - p.o))}</b><small>Entradas previstas: ${brl0(p.e)}<br>Contas (com vencidos): ${brl0(p.o)}</small>`, ev);
    });
    svg.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); });
    legend($('#l-cum'), [['ent', 'Entradas previstas (acumulado)'], ['sai', 'Contas a pagar (acumulado)'], ...(neg != null ? [['gapw', 'Falta de caixa']] : [])]);
    $('#h-cum').innerHTML = neg == null ? '<span class="ok">Entradas cobrem as contas nos 30 dias</span>' : `<span class="no">Caixa fica curto ${neg ? 'a partir de ' + fmtShort(pts[neg].d) : 'já hoje'}</span>`;
  }
  function drawNext() {
    const t = todaySP(), open = AP.rows.filter(apOpen), venc = open.filter((r) => r.vencimento < t), rows = [];
    if (venc.length) rows.push(`<div class="nx late"><span class="d">Vencidos<small>${plural(venc.length, 'título')} · desde ${fmtShort(venc[0].vencimento)}</small></span><b>${brl0(apSum(venc))}</b></div>`);
    for (let i = 0; i <= 7; i++) {
      const d = addDays(t, i), l = open.filter((r) => r.vencimento === d); if (!l.length) continue;
      const top = [...l].sort((a, b) => b.valor_cents - a.valor_cents)[0];
      rows.push(`<div class="nx${i === 0 ? ' now' : ''}"><span class="d">${i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : esc(cap(F_WD.format(s2d(d)).replace('.', '')))} · ${fmtShort(d)}<small>${plural(l.length, 'título')} · maior: ${esc((top.descricao || 'sem descrição').slice(0, 30))}</small></span><b>${brl0(apSum(l))}</b></div>`);
    }
    const tot = apSum(open.filter((r) => r.vencimento <= addDays(t, 7)));
    $('#c-next').innerHTML = rows.length ? `<div class="nxl">${rows.join('')}</div><div class="nx-tot"><span>Total até ${fmtShort(addDays(t, 7))}</span><b>${brl0(tot)}</b></div><a class="btn btn-ghost btn-sm" href="#pagar">Ver todos os títulos</a>` : '<div class="empty ok-e">Nada vencendo nos próximos 7 dias.</div>';
  }
  function apInsights() {
    const t = todaySP(), open = AP.rows.filter(apOpen), out = [];
    const venc = open.filter((r) => r.vencimento < t);
    if (venc.length) out.push(['down', `<b>${brl0(apSum(venc))}</b> em ${plural(venc.length, 'título')} vencido${venc.length > 1 ? 's' : ''} no CH, o mais antigo de ${fmtShort(venc[0].vencimento)}.`]);
    const monday = (d) => addDays(d, -((wday(d) + 6) % 7)), cash = weeklyCashAvg();
    if (cash) {
      let worst = null;
      for (let i = 0; i < 6; i++) { const a = addDays(monday(t), i * 7), v = apSum(open.filter((r) => r.vencimento >= a && r.vencimento <= addDays(a, 6))); if (v > cash && (!worst || v > worst[1])) worst = [a, v]; }
      if (worst) out.push(['peak', `Semana de <b>${fmtShort(worst[0])}</b> tem ${brl0(worst[1])} a pagar, ${pct(worst[1] / cash - 1)} acima da entrada média de uma semana (${brl0(cash)}). Vale reforçar as vendas antes.`]);
    }
    const n = mvCalc(addMonths(monthStart(t), 1));
    if (n.meta) out.push([n.hasCash && n.proj >= n.meta ? 'up' : 'down', `Para ${esc(monthName(n.a).split(' ')[0].toLowerCase())}, a venda mínima é <b>${brl0(n.meta)}</b> (${brl0(n.dias ? n.meta / n.dias : 0)} por dia útil)${n.hasCash ? `; o ritmo atual aponta ${brl0(n.proj)}` : ''}.`]);
    return out;
  }
  $('#v-painel').addEventListener('click', (e) => { if (e.target.closest('[data-meta]')) openMeta(); });

  // ---------- meta ----------
  const dlgMeta = $('#dlg-meta');
  function openMeta() {
    const mk = todaySP().slice(0, 7), cur = metaFor(mk);
    $('#meta-t').textContent = 'Meta de ' + monthName(mk + '-01');
    $('#meta-v').value = cur ? (cur / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
    showErr($('#meta-err'), ''); dlgMeta.showModal(); $('#meta-v').focus();
  }
  $('#meta-cancel').addEventListener('click', () => dlgMeta.close());
  $('#meta-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = $('#meta-v').value.trim(), cents = raw ? parseMoney(raw) : 0;
    if (!Number.isFinite(cents) || cents < 0) return showErr($('#meta-err'), 'Valor inválido. Exemplo: 350.000,00');
    try {
      const r = await api('PUT', '/api/settings', { month: todaySP().slice(0, 7), meta_cents: cents, default: $('#meta-def').checked });
      S.settings = r.settings; dlgMeta.close(); toast(cents ? 'Meta salva.' : 'Meta removida.'); renderPainel();
    } catch (x) { showErr($('#meta-err'), x.message); }
  });

  // ---------- desenho: utilidades ----------
  function barPath(x, y, w, h) {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  // passo "redondo" do eixo (1, 2, 2,5 ou 5 × 10^n), até 5 linhas
  function niceScale(v) {
    if (v <= 0) return { max: 100, step: 25 };
    const raw = v / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
    const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
    return { max: step * Math.ceil(v / step), step };
  }
  function yAxis(s, m, W, y, max, tick) {
    for (let k = 0; k * tick <= max + 1e-9; k++) {
      const v = tick * k, yy = y(v);
      s.push(`<line class="${k ? 'gl' : 'base'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`);
      s.push(`<text class="ax" x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${k ? 'R$ ' + compact(v) : '0'}</text>`);
    }
  }
  const legend = (box, items) => { box.innerHTML = items.map(([cls, txt]) => `<span class="lg"><i class="sw ${cls}"></i>${esc(txt)}</span>`).join(''); };
  const empty = (box) => { box.innerHTML = '<div class="empty">Nenhuma entrada neste período.</div>'; };

  // barras: items [{key,label,value,cls,tip,valueLabel,forceLabel}] · opt.line: [valor|null] por barra · opt.avg
  function barChart(box, items, opt = {}) {
    const W = Math.max(280, box.clientWidth || 600), H = opt.height || 260;
    const m = { t: 22, r: 10, b: 26, l: 58 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    if (!items.length || !items.some((i) => i.value > 0)) return empty(box);
    const { max, step: tick } = niceScale(Math.max(...items.map((i) => i.value), opt.avg || 0, ...(opt.line || []).filter((v) => v != null)));
    const y = (v) => m.t + ih - (v / max) * ih;
    const step = iw / items.length, gap = Math.max(2, Math.min(step * 0.28, 14)), bw = Math.max(1, step - gap);
    const s = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opt.label || '')}">`];
    yAxis(s, m, W, y, max, tick);
    const every = Math.max(1, Math.ceil(38 / step));
    items.forEach((it, i) => {
      const x = m.l + i * step + gap / 2;
      s.push(`<path class="b ${it.cls || ''}" data-i="${i}" d="${barPath(x, y(it.value), bw, m.t + ih - y(it.value))}"/>`);
      if (it.label && (i % every === 0 || it.forceLabel)) s.push(`<text class="ax" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`);
      if (it.valueLabel) s.push(`<text class="lbl-v" x="${x + bw / 2}" y="${y(it.value) - 6}" text-anchor="middle">${esc(it.valueLabel)}</text>`);
    });
    if (opt.avg) {
      const ya = y(opt.avg);
      s.push(`<line class="avg" x1="${m.l}" x2="${W - m.r}" y1="${ya}" y2="${ya}"/>`);
      s.push(`<text class="avg-l" x="${m.l + 6}" y="${ya - 6}">${esc(opt.avgLabel)}</text>`);
    }
    if (opt.line) {
      let d = '';
      opt.line.forEach((v, i) => { if (v == null) return; const x = m.l + i * step + step / 2; d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y(v).toFixed(1)}`; });
      if (d) s.push(`<path class="ln ma" d="${d}"/>`);
    }
    items.forEach((it, i) => s.push(`<rect class="hit" data-i="${i}" x="${m.l + i * step}" y="${m.t}" width="${step}" height="${ih}"/>`));
    s.push('</svg>');
    box.innerHTML = s.join('');
    hoverBars(box.firstChild, items);
  }
  function hoverBars(svg, items) {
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

  // ---------- Entradas por dia (ou semana) + média móvel ----------
  function drawDaily(rows, days, avgDay) {
    const box = $('#c-daily');
    const span = daysBetween(P.from, P.to) + 1;
    let items = [], avg = 0, title, line = [], maLbl;
    if (span <= 93) {
      title = 'Entradas por dia'; maLbl = 'Média móvel (últimos 7 dias com movimento)';
      let best = 0; for (const v of days.values()) best = Math.max(best, v);
      const hist = []; // valores de dias com movimento, inclusive antes do período, para a média móvel começar certa
      const before = [...byDay(inRange(S.all, addDays(P.from, -20), addDays(P.from, -1)))].sort().map(([, v]) => v);
      hist.push(...before.slice(-6));
      for (let d = P.from; d <= P.to; d = addDays(d, 1)) {
        const v = days.get(d) || 0;
        if (v) hist.push(v);
        line.push(v && hist.length >= 3 ? hist.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, hist.length) : null);
        const diff = avgDay ? (v - avgDay) / avgDay : 0;
        items.push({
          key: d, value: v, label: span <= 40 ? String(+d.slice(8)) : fmtShort(d), cls: v && v === best ? 'hi' : 'lt',
          tip: `<small>${esc(cap(F_LONG.format(s2d(d))))}</small><b>${v ? brl(v) : 'Sem entradas'}</b>${v ? `<small>${signPct(diff)} vs. média do período · ${rows.filter((r) => r.date === d).length} lançamento(s)</small>` : (wday(d) === 0 ? '<small>Domingo · loja fechada</small>' : '')}`,
        });
      }
      avg = avgDay;
    } else {
      title = 'Entradas por semana'; maLbl = 'Média móvel (4 semanas)';
      const wk = new Map();
      const monday = (d) => addDays(d, -((wday(d) + 6) % 7));
      for (const [d, v] of days) { const k = monday(d); wk.set(k, (wk.get(k) || 0) + v); }
      let best = 0; for (const v of wk.values()) best = Math.max(best, v);
      const hist = [];
      for (let k = monday(P.from); k <= P.to; k = addDays(k, 7)) {
        const v = wk.get(k) || 0; if (v) hist.push(v);
        line.push(v && hist.length >= 2 ? hist.slice(-4).reduce((a, b) => a + b, 0) / Math.min(4, hist.length) : null);
        items.push({ key: k, value: v, label: fmtShort(k), cls: v && v === best ? 'hi' : 'lt', tip: `<small>Semana de ${fmtShort(k)} a ${fmtShort(addDays(k, 5))}</small><b>${brl(v)}</b>` });
      }
      const nz = items.filter((i) => i.value);
      avg = nz.length ? nz.reduce((t, i) => t + i.value, 0) / nz.length : 0;
    }
    $('#c-daily-t').textContent = title;
    legend($('#l-daily'), [['lt', span <= 93 ? 'Entrada do dia' : 'Entrada da semana'], ['hi', 'Maior do período'], ['ma', maLbl], ['avg', 'Média do período']]);
    barChart(box, items, { avg, avgLabel: 'Média ' + brl0(avg), label: title, height: 300, line });

    const tb = $('#t-daily');
    const withData = items.filter((i) => i.value).reverse();
    tb.innerHTML = withData.length ? `<table><thead><tr><th>${span <= 93 ? 'Dia' : 'Semana de'}</th><th class="num">Total</th><th class="num">vs. média</th></tr></thead><tbody>${
      withData.map((i) => `<tr><td>${span <= 93 ? esc(cap(F_LONG.format(s2d(i.key)))) : fmtDate(i.key)}</td><td class="num">${brl(i.value)}</td><td class="num">${avg ? signPct((i.value - avg) / avg) : ''}</td></tr>`).join('')
    }</tbody></table>` : '<div class="empty">Nenhuma entrada neste período.</div>';
  }
  $('#toggle-table').addEventListener('click', (e) => {
    const t = $('#t-daily'), c = $('#c-daily'), l = $('#l-daily'); const show = t.hidden;
    t.hidden = !show; c.hidden = show; l.hidden = show; e.target.textContent = show ? 'Ver gráfico' : 'Ver tabela';
  });

  // ---------- Ritmo do mês: acumulado dia a dia ----------
  function drawPace(map) {
    const box = $('#c-pace');
    const ms = monthStart(P.to), pms = addMonths(ms, -1);
    const cutoff = P.to < todaySP() ? P.to : todaySP();
    const cum = (start, endDay) => { const out = []; let acc = 0; const last = +monthEnd(start).slice(8); for (let d = 1; d <= last; d++) { const k = start.slice(0, 8) + String(d).padStart(2, '0'); if (endDay && k > endDay) break; acc += map.get(k) || 0; out.push([d, acc]); } return out; };
    const cur = cum(ms, monthEnd(ms) < cutoff ? null : cutoff);
    const prev = cum(pms);
    // média dos 3 meses anteriores, dia a dia
    const avg3 = []; const bases = [1, 2, 3].map((k) => cum(addMonths(ms, -k))).filter((c) => c.at(-1)?.[1] > 0);
    for (let d = 1; d <= 31; d++) { const vs = bases.map((c) => (c[Math.min(d, c.length) - 1] || [0, 0])[1]); if (bases.length) avg3.push([d, vs.reduce((a, b) => a + b, 0) / bases.length]); }
    const meta = metaFor(ms.slice(0, 7));
    const mName = (s) => F_MONTH.format(s2d(s)).split(' ')[0];
    $('#h-pace').textContent = `Acumulado de ${mName(ms)} dia a dia`;
    const series = [
      { name: cap(mName(ms)), cls: 'cur', pts: cur },
      { name: cap(mName(pms)), cls: 'prev', pts: prev },
      ...(bases.length ? [{ name: `Média de ${bases.length} mes${bases.length > 1 ? 'es' : ''} anteriores`, cls: 'avg3', pts: avg3 }] : []),
    ];
    legend($('#l-pace'), [...series.map((x) => [x.cls, x.name]), ...(meta ? [['meta', 'Meta ' + brl0(meta)]] : [])]);
    if (!cur.at(-1)?.[1] && !prev.at(-1)?.[1]) return empty(box);

    const W = Math.max(280, box.clientWidth || 500), H = 280, m = { t: 18, r: 64, b: 26, l: 58 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const { max, step: tick } = niceScale(Math.max(meta, ...series.map((x) => x.pts.at(-1)?.[1] || 0)));
    const x = (d) => m.l + ((d - 1) / 30) * iw, y = (v) => m.t + ih - (v / max) * ih;
    const s = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Ritmo do mês">`];
    yAxis(s, m, W, y, max, tick);
    for (const d of [1, 5, 10, 15, 20, 25, 31]) s.push(`<text class="ax" x="${x(d)}" y="${H - 8}" text-anchor="middle">${d}</text>`);
    if (meta) { s.push(`<line class="metaln" x1="${m.l}" x2="${W - m.r}" y1="${y(meta)}" y2="${y(meta)}"/>`); s.push(`<text class="avg-l" x="${m.l + 6}" y="${y(meta) - 6}">Meta ${esc(brl0(meta))}</text>`); }
    const ends = [];
    for (const se of [...series].reverse()) {
      if (!se.pts.length) continue;
      s.push(`<path class="ln ${se.cls}" d="${se.pts.map(([d, v], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${y(v).toFixed(1)}`).join('')}"/>`);
      const [ld, lv] = se.pts.at(-1);
      if (se.cls !== 'avg3') { s.push(`<circle class="dot ${se.cls}" cx="${x(ld)}" cy="${y(lv)}" r="4.5"/>`); ends.push({ x: x(ld) + 8, y: y(lv) + 4, t: compact(lv), cls: se.cls }); }
    }
    // afasta rótulos que ficariam um em cima do outro
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (Math.abs(ends[i].x - ends[i - 1].x) < 60 && ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
    for (const e of ends) s.push(`<text class="end-l ${e.cls}" x="${e.x}" y="${e.y}">${esc(e.t)}</text>`);
    s.push(`<line class="xh" id="pace-xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" visibility="hidden"/>`);
    s.push(`<rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}"/>`);
    s.push('</svg>');
    box.innerHTML = s.join('');
    const svg = box.firstChild, xh = $('#pace-xh', svg);
    const move = (ev) => {
      const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * (W / r.width);
      const d = Math.max(1, Math.min(31, Math.round(((px - m.l) / iw) * 30 + 1)));
      xh.setAttribute('x1', x(d)); xh.setAttribute('x2', x(d)); xh.setAttribute('visibility', 'visible');
      const lines = series.map((se) => { const p = se.pts.find(([dd]) => dd === d); return p ? `<span class="tl"><i class="sw ${se.cls}"></i>${esc(se.name)}: <b class="inl">${brl0(p[1])}</b></span>` : ''; }).join('');
      showTip(`<small>Até o dia ${d}</small>${lines}`, ev);
    };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); });
  }

  // ---------- Total por mês ----------
  function drawMonthly(map) {
    const end = monthStart(P.to), start = addMonths(end, -11), selFrom = monthStart(P.from);
    const mt = new Map(), dc = new Map();
    for (const [d, v] of map) { const k = monthStart(d); mt.set(k, (mt.get(k) || 0) + v); dc.set(k, (dc.get(k) || 0) + 1); }
    let first = start; while (first < end && !mt.get(first)) first = addMonths(first, 1); // começa no primeiro mês com dados
    const items = []; let max = 0;
    for (let k = first; k <= end; k = addMonths(k, 1)) max = Math.max(max, mt.get(k) || 0);
    for (let k = first; k <= end; k = addMonths(k, 1)) {
      const v = mt.get(k) || 0, sel = k >= selFrom && k <= end, n = dc.get(k) || 0;
      const prevV = mt.get(addMonths(k, -1)) || 0;
      items.push({
        key: k, value: v, label: monShort(k) + (k.slice(5, 7) === '01' || k === first ? ' ' + k.slice(2, 4) : ''), forceLabel: true, cls: sel ? '' : 'dim',
        valueLabel: v && (sel || v === max) ? compact(v) : '',
        tip: `<small>${esc(monthName(k))}</small><b>${brl(v)}</b>${n ? `<small>${n} dias · média ${brl0(v / n)}/dia${prevV ? ` · ${signPct((v - prevV) / prevV)} vs. mês anterior` : ''}</small>` : ''}`,
      });
    }
    const fullM = items.filter((i) => i.key < monthStart(todaySP()) && i.value);
    const avgM = fullM.length >= 2 ? fullM.reduce((a, i) => a + i.value, 0) / fullM.length : 0;
    barChart($('#c-month'), items, { label: 'Total por mês', height: 280, avg: avgM, avgLabel: 'Média ' + brl0(avgM) });
  }

  // ---------- Calendário (mapa de calor) ----------
  const HEAT = ['h1', 'h2', 'h3', 'h4', 'h5'];
  function drawHeat(map) {
    const box = $('#c-heat');
    const endD = P.to, startM = [monthStart(P.from), addMonths(monthStart(endD), -5)].sort()[0];
    const monday = (d) => addDays(d, -((wday(d) + 6) % 7));
    const start = monday(startM);
    const vals = daysIn(map, startM, endD).map(([, v]) => v).sort((a, b) => a - b);
    $('#h-heat').textContent = `${monthName(startM)} a ${monthName(monthStart(endD))} · cada quadrado é um dia`;
    if (!vals.length) return empty(box);
    const q = [0.2, 0.4, 0.6, 0.8].map((p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))]);
    const lvl = (v) => (v <= q[0] ? 0 : v <= q[1] ? 1 : v <= q[2] ? 2 : v <= q[3] ? 3 : 4);
    const weeks = Math.ceil((daysBetween(start, endD) + 1) / 7);
    const rowsWD = [1, 2, 3, 4, 5, 6]; // seg a sáb
    const W = Math.max(280, box.clientWidth || 800), lw = 34, top = 18;
    const cell = Math.max(10, Math.min(34, Math.floor((W - lw) / weeks) - 4)), g = 4;
    const H = top + rowsWD.length * (cell + g) + 4;
    const s = [`<svg viewBox="0 0 ${Math.min(W, lw + weeks * (cell + g))} ${H}" width="${Math.min(W, lw + weeks * (cell + g))}" height="${H}" role="img" aria-label="Calendário de entradas">`];
    rowsWD.forEach((w, r) => { if (r % 2 === 0 || cell >= 16) s.push(`<text class="ax" x="${lw - 6}" y="${top + r * (cell + g) + cell * 0.72}" text-anchor="end">${WD[w].slice(0, 3)}</text>`); });
    for (let md = startM; md <= endD; md = addMonths(md, 1)) {
      const c = Math.floor(daysBetween(start, monday(md)) / 7) + (wday(md) === 0 ? 1 : 0);
      s.push(`<text class="ax mo" x="${lw + c * (cell + g)}" y="11">${esc(monShort(md))}</text>`);
    }
    const cells = [];
    for (let c = 0; c < weeks; c++) {
      const wk = addDays(start, c * 7);
      for (let r = 0; r < 6; r++) {
        const d = addDays(wk, r);
        if (d > endD) continue;
        if (d < startM) continue;
        const v = map.get(d) || 0, inSel = d >= P.from && d <= P.to;
        const cls = v ? HEAT[lvl(v)] : 'h0';
        cells.push({ d, v });
        s.push(`<rect class="hc ${cls}${inSel ? '' : ' out'}" data-i="${cells.length - 1}" x="${lw + c * (cell + g)}" y="${top + r * (cell + g)}" width="${cell}" height="${cell}" rx="2"/>`);
      }
    }
    s.push('</svg>');
    const rng = [`até ${compact(q[0])}`, `${compact(q[0])}–${compact(q[1])}`, `${compact(q[1])}–${compact(q[2])}`, `${compact(q[2])}–${compact(q[3])}`, `acima de ${compact(q[3])}`];
    box.innerHTML = `<div class="heat-wrap">${s.join('')}</div><div class="heat-leg"><span class="muted">Menos</span>${HEAT.map((h, i) => `<span class="hl" title="R$ ${rng[i]}"><i class="sw ${h}"></i><small>${rng[i]}</small></span>`).join('')}<span class="muted">Mais</span><span class="hl"><i class="sw h0"></i><small>sem movimento</small></span></div>`;
    const svg = $('svg', box);
    svg.addEventListener('pointermove', (ev) => {
      const el = ev.target.closest('.hc'); if (!el) return hideTip();
      const { d, v } = cells[+el.dataset.i];
      showTip(`<small>${esc(cap(F_LONG.format(s2d(d))))}</small><b>${v ? brl(v) : 'Sem entradas'}</b>`, ev);
    });
    svg.addEventListener('pointerleave', hideTip);
  }

  // ---------- barras horizontais ----------
  function hbars(box, list, fmtV) {
    if (!list.length) return empty(box);
    const max = Math.max(...list.map((x) => x.v));
    box.innerHTML = list.map((x, i) => `<div class="hb${x.top ? ' top' : ''}" data-i="${i}"><span class="n">${esc(x.n)}</span><span class="t"><span class="f"></span></span><span class="v">${fmtV(x)}</span></div>`).join('');
    $$('.hb', box).forEach((el, i) => { $('.f', el).style.width = (max ? (list[i].v / max) * 100 : 0) + '%'; });
    box.onpointermove = (ev) => { const el = ev.target.closest('.hb'); if (el) showTip(list[+el.dataset.i].tip, ev); };
    box.onpointerleave = hideTip;
  }
  function drawWeekday(days) {
    const acc = Array.from({ length: 7 }, () => ({ t: 0, n: 0 }));
    for (const [d, v] of days) { const w = wday(d); acc[w].t += v; acc[w].n++; }
    const list = [1, 2, 3, 4, 5, 6, 0].filter((w) => acc[w].n).map((w) => ({ n: WD[w], v: acc[w].t / acc[w].n, cnt: acc[w].n }));
    const top = Math.max(0, ...list.map((x) => x.v)), avg = list.length ? list.reduce((a, x) => a + x.v, 0) / list.length : 0;
    list.forEach((x) => { x.top = x.v === top; x.tip = `<small>${x.n}</small><b>${brl(x.v)}</b><small>média de ${x.cnt} dia(s) · ${signPct((x.v - avg) / avg)} vs. média dos dias</small>`; });
    hbars($('#c-week'), list, (x) => brl0(x.v));
  }
  function drawPhase(days) {
    const ph = [['Início (dias 1 a 10)', 1, 10], ['Meio (dias 11 a 20)', 11, 20], ['Fim (dia 21 em diante)', 21, 31]];
    const list = ph.map(([n, a, b]) => { const v = [...days].filter(([d]) => +d.slice(8) >= a && +d.slice(8) <= b).map(([, x]) => x); return { n, v: v.length ? v.reduce((p, c) => p + c, 0) / v.length : 0, cnt: v.length }; }).filter((x) => x.cnt);
    const top = Math.max(0, ...list.map((x) => x.v));
    list.forEach((x) => { x.top = x.v === top; x.tip = `<small>${x.n}</small><b>${brl(x.v)} por dia</b><small>${x.cnt} dia(s) com movimento</small>`; });
    hbars($('#c-phase'), list, (x) => brl0(x.v));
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

  // ---------- Maiores dias ----------
  function drawTop(days, avg) {
    const list = [...days].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const box = $('#c-top');
    if (!list.length) { box.innerHTML = '<li class="empty">Nenhuma entrada neste período.</li>'; return; }
    const max = list[0][1];
    box.innerHTML = list.map(([d, v], i) => `<li><span class="rk">${i + 1}</span><span class="rd"><b>${fmtDate(d)}</b><small>${esc(cap(F_WD.format(s2d(d)).replace('.', '')))}</small></span><span class="rb"><span class="f"></span></span><span class="rv"><b>${brl0(v)}</b><small>${avg ? signPct((v - avg) / avg) + ' vs. média' : ''}</small></span></li>`).join('');
    $$('li', box).forEach((li, i) => { $('.f', li).style.width = (list[i][1] / max) * 100 + '%'; });
  }

  // ---------- Destaques automáticos ----------
  function drawInsights(map, days, avg, total, prevTotal) {
    const out = [];
    const arr = [...days];
    if (arr.length) {
      // dia da semana mais forte e mais fraco
      const acc = Array.from({ length: 7 }, () => ({ t: 0, n: 0 }));
      for (const [d, v] of arr) { const w = wday(d); acc[w].t += v; acc[w].n++; }
      const wl = acc.map((a, w) => ({ w, v: a.n ? a.t / a.n : 0, n: a.n })).filter((x) => x.n >= 4).sort((a, b) => b.v - a.v);
      if (wl.length >= 2) out.push(['wd', `<b>${WD[wl[0].w]}</b> é o dia mais forte (média ${brl0(wl[0].v)}), ${pct((wl[0].v - wl.at(-1).v) / wl.at(-1).v)} acima de <b>${WD[wl.at(-1).w].toLowerCase()}</b>, o mais fraco.`]);
      // concentração nos maiores dias
      if (arr.length >= 10) {
        const top5 = [...arr].sort((a, b) => b[1] - a[1]).slice(0, 5).reduce((t, [, v]) => t + v, 0);
        out.push(['conc', `Os <b>5 maiores dias</b> somaram <b>${pct(top5 / total)}</b> das entradas do período.`]);
      }
      // dias fora da curva
      const big = arr.filter(([, v]) => v >= avg * 2);
      if (big.length) out.push(['peak', `<b>${big.length} dia${big.length > 1 ? 's' : ''}</b> com mais que o dobro da média: ${big.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, v]) => `${fmtShort(d)} (${brl0(v)})`).join(', ')}${big.length > 3 ? ' e outros' : ''}. Vale lembrar o que vendeu nesses dias.`]);
      // fase do mês
      const ph = [[1, 10], [11, 20], [21, 31]].map(([a, b]) => { const v = arr.filter(([d]) => +d.slice(8) >= a && +d.slice(8) <= b).map(([, x]) => x); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : 0; });
      if (ph[0] && ph[2]) { const x = (ph[2] - ph[0]) / ph[0]; if (Math.abs(x) >= 0.08) out.push(['phase', `O <b>fim do mês</b> rende ${pct(Math.abs(x))} ${x > 0 ? 'mais' : 'menos'} por dia que o início.`]); }
    }
    // melhor mês e crescimento
    const mt = new Map(), dc = new Map(); for (const [d, v] of map) { const k = d.slice(0, 7); mt.set(k, (mt.get(k) || 0) + v); dc.set(k, (dc.get(k) || 0) + 1); }
    const curMonth = todaySP().slice(0, 7);
    const full = [...mt].filter(([k]) => k < curMonth && dc.get(k) >= 15);
    if (full.length) {
      const bm = full.sort((a, b) => b[1] - a[1])[0];
      out.push(['best', `Melhor mês até agora: <b>${esc(monthName(bm[0] + '-01'))}</b>, com ${brl0(bm[1])}.`]);
      const ord = [...full].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      if (ord.length >= 3) {
        const f = ord[0], l = ord.at(-1), fa = f[1] / dc.get(f[0]), la = l[1] / dc.get(l[0]);
        out.push(['grow', `A média diária foi de ${brl0(fa)} em ${esc(monthName(f[0] + '-01').split(' ')[0].toLowerCase())} para <b>${brl0(la)}</b> em ${esc(monthName(l[0] + '-01').split(' ')[0].toLowerCase())} (${signPct((la - fa) / fa)}).`]);
      }
    }
    if (prevTotal && total) { const x = (total - prevTotal) / prevTotal; out.push([x >= 0 ? 'up' : 'down', `O período ${x >= 0 ? 'cresceu' : 'caiu'} <b>${pct(Math.abs(x))}</b> em relação ao período anterior.`]); }
    if (S.fin) out.unshift(...apInsights());
    $('#c-ins').innerHTML = out.length ? out.map(([k, h]) => `<li class="in-${k}">${h}</li>`).join('') : '<li class="empty">Lance mais dias para ver os destaques.</li>';
  }

  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (S.view === 'painel' && S.all) renderPainel().catch(() => {}); if (S.view === 'pagar' && AP.rows.length && !$('#ap-body').hidden) { drawApWeeks(); drawApMonths(); drawMv(); } }, 150); });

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
  // CONTAS A PAGAR (integração CH)
  // =====================================================================
  // a CSP não deixa usar style="…" no HTML: larguras vêm de data-* e são aplicadas aqui
  function applyDims(box) {
    for (const el of $$('[data-w]', box)) el.style.width = el.dataset.w + '%';
    for (const el of $$('[data-l]', box)) el.style.left = el.dataset.l + '%';
    for (const el of $$('[data-flex]', box)) el.style.flex = el.dataset.flex;
  }
  const AP = { rows: [], sync: null, cfg: null, filter: '30', q: '', day: null, mvMonth: null, calMonth: null };
  const apOpen = (r) => !r.data_pagamento && r.ativo && (r.situacao ? r.situacao === 'aberto' : true);
  const apSum = (list) => list.reduce((a, r) => a + r.valor_cents, 0);
  // vencimento em sábado ou domingo pode ser pago na segunda sem atraso
  const dueBiz = (r) => { const w = wday(r.vencimento); return w === 6 ? addDays(r.vencimento, 2) : w === 0 ? addDays(r.vencimento, 1) : r.vencimento; };
  const paidLate = (r) => r.data_pagamento > dueBiz(r);
  const plural = (n, s, p) => `${NUM.format(n)} ${n === 1 ? s : p || s + 's'}`;
  const planoKey = (r) => r.plano_desc ? `${r.plano_cod ? r.plano_cod + ' ' : ''}${r.plano_desc}`.trim() : 'Sem plano de contas';
  // sem marcação salva, adivinha pelo nome do plano de contas
  const MERC_RX = /fornec|mercad|compra|estoque|revenda|\bcmv\b|materia/i;
  const isMerc = (r) => { const k = planoKey(r); return AP.cfg?.mercadoria ? AP.cfg.mercadoria.includes(k) : MERC_RX.test(k); };
  // imposto sobre a venda (DAS/Simples): custo variável. INSS, FGTS e IR da folha não entram.
  const TAX_RX = /\b(das|simples|icms|pis|cofins|iss|impostos?)\b/i, TAX_NOT = /inss|fgts|irrf|patronal|folha/i;
  const isTaxK = (k) => (AP.cfg?.impostos ? AP.cfg.impostos.includes(k) : TAX_RX.test(k) && !TAX_NOT.test(k));
  const isTax = (r) => !isMerc(r) && isTaxK(planoKey(r));
  // custos variáveis sobre a venda, em fração: imposto (se informado) e taxa de cartão
  const varCfg = (cfg = AP.cfg) => ({ imp: Number(cfg?.imposto_pct || 0) / 100, card: Number(cfg?.cartao_pct || 0) / 100 });

  async function renderPagar() {
    const t = todaySP();
    const [data] = await Promise.all([api('GET', `/api/pagar?from=${addDays(t, -400)}&to=${addDays(t, 400)}`), loadAll()]);
    AP.rows = data.rows.filter((r) => r.ativo); AP.sync = data.sync; AP.cfg = data.config;
    if (!AP.mvMonth) AP.mvMonth = addMonths(monthStart(t), 1);
    if (!AP.calMonth) AP.calMonth = monthStart(t);
    renderSyncInfo();
    $('#ap-setup').hidden = AP.sync.configured; $('#ap-body').hidden = !AP.sync.configured && !AP.rows.length;
    $('#ap-sync-go').hidden = !AP.sync.configured;
    $('#ap-sync-go').textContent = AP.sync.mode === 'ponte' ? 'Atualizar do CH' : 'Sincronizar agora';
    $('#ap-sync-go').title = AP.sync.mode === 'ponte' ? 'Pede à ponte da loja para ler o CH agora. Ela confere os pedidos a cada minuto.' : '';
    if ($('#ap-body').hidden) return;
    fillMvCfg();
    drawApTop(); drawMv(); drawApWeeks(); drawApCal(); drawApMonths(); drawApFlow(); drawApAging(); drawApPlan(); drawApCred(); drawApList();
  }
  function renderSyncInfo() {
    const s = AP.sync, el = $('#ap-sync');
    if (!s.configured) { el.textContent = 'Integração não configurada'; return; }
    const when = (ms) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const ponte = s.mode === 'ponte';
    const late = !!s.late;
    const agenda = s.horarios && s.horarios.length ? `automático às ${s.horarios.join(', ')}` : `automático a cada ${s.every_min} min`;
    const espera = ponte && s.requested_at ? ` · <b>pedido enviado à loja às ${new Date(s.requested_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}, aguardando a ponte…</b>` : '';
    el.innerHTML = (s.running ? 'Sincronizando…'
      : s.last_error ? `<span class="err-t">Falha na última sincronização: ${esc(s.last_error)}</span>${s.last_ok ? ` · dados de ${when(s.last_ok)}` : ''}`
      : late ? `<span class="err-t">${ponte ? 'A ponte da loja não envia' : 'O CH não responde'} desde ${when(s.last_ok)}. Confira se o servidor da loja está ligado${ponte ? ' e a tarefa agendada está ativa' : ''}.</span>`
      : s.last_ok ? `Atualizado do CH em ${when(s.last_ok)}${ponte ? ' (ponte da loja)' : ''} · ${NUM.format(s.count)} títulos · ${agenda}`
      : ponte ? 'Modo ponte ligado. Aguardando o primeiro envio do servidor da loja…' : 'Aguardando a primeira sincronização…') + espera;
  }
  // modo ponte: o painel deixa um pedido; a ponte da loja confere a cada minuto, lê o CH e envia.
  // A tela espera a resposta (até 3 min) e se atualiza sozinha.
  async function esperaPonte(t0) {
    const fim = Date.now() + 180e3;
    while (Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 5000));
      const { sync } = await api('GET', '/api/pagar/status');
      AP.sync = sync; renderSyncInfo();
      if (!sync.requested_at && (sync.last_try || 0) >= t0) return sync;
    }
    return null;
  }
  $('#ap-sync-go').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      if (AP.sync.mode !== 'ponte') { $('#ap-sync').textContent = 'Sincronizando com o CH…'; await api('POST', '/api/pagar/sync'); toast('Contas a pagar atualizadas.'); }
      else {
        const { sync } = await api('POST', '/api/pagar/sync');
        AP.sync = sync; renderSyncInfo();
        const t0 = sync.requested_at || Date.now();
        if (!sync.ponte_online) toast('Pedido guardado. A ponte da loja não deu sinal nos últimos minutos: confira se o servidor da loja está ligado. Se a ponte ainda for a versão antiga, rode o script novo uma vez lá.');
        else toast('Pedido enviado à loja. Em até 1 minuto a ponte lê o CH e a tela se atualiza sozinha.');
        const r = await esperaPonte(t0);
        if (!r) toast('A loja ainda não respondeu. O pedido continua guardado e a tela mostra os dados novos quando chegarem.');
        else if (r.last_error) toast(r.last_error);
        else toast(`Contas a pagar atualizadas: ${NUM.format(r.count)} títulos.`);
      }
      await renderPagar();
      if ($('#ap-diag').open) $('#ap-diag').dispatchEvent(new Event('toggle'));
    } catch (x) { toast(x.message); renderPagar().catch(() => {}); }
    finally { b.disabled = false; }
  });

  // ---------- raio-x ----------
  function drawApTop() {
    const t = todaySP(), ms = monthStart(t), open = AP.rows.filter(apOpen);
    const venc = open.filter((r) => r.vencimento < t), hoje = open.filter((r) => r.vencimento === t);
    const d7 = open.filter((r) => r.vencimento > t && r.vencimento <= addDays(t, 7)), d30 = open.filter((r) => r.vencimento > t && r.vencimento <= addDays(t, 30));
    const depois = open.filter((r) => r.vencimento > addDays(t, 30));
    const pagas = AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= ms && r.data_pagamento <= t);
    const T = apSum(open), me = monthEnd(t), mName = F_MONTH.format(s2d(ms)).split(' ')[0];
    const resto = open.filter((r) => r.vencimento > t && r.vencimento <= me), M = apSum(venc) + apSum(hoje) + apSum(resto);
    const parts = [['venc', 'Vencido', apSum(venc)], ['hoje', 'Hoje', apSum(hoje)], ['d30', `Até ${fmtShort(me)}`, apSum(resto)]];
    $('#ap-hero').innerHTML = `<div class="lbl">A pagar até o fim de ${esc(mName)}</div><div class="big" title="${brl(M)}">${brl0(M)}</div>
      <div class="sub">${plural(venc.length + hoje.length + resto.length, 'título')} · ${venc.length ? `<b class="neg">${brl0(apSum(venc))} vencidos</b>` : 'nada vencido'}</div>
      <div class="stack" role="img" aria-label="Divisão do mês">${parts.filter((p) => p[2] > 0).map(([c, , v]) => `<i class="sk ${c}" data-flex="${v}"></i>`).join('')}</div>
      <div class="stack-l">${parts.map(([c, n, v]) => `<span><i class="sw ${c}"></i>${n} <b>${compact(v)}</b></span>`).join('')}</div>
      <details class="all-open"><summary>Ver total em aberto de todos os meses</summary><b>${brl0(T)}</b> em ${plural(open.length, 'título')} · ${brl0(apSum(depois))} vencem depois de 30 dias</details>`;
    applyDims($('#ap-hero'));
    const k = (cls, lbl, list, sub) => `<div class="kpi ${cls}"><div class="lbl">${lbl}</div><div class="val">${brl0(apSum(list))}</div><div class="sub">${plural(list.length, 'título')}${sub ? ' · ' + sub : ''}</div></div>`;
    $('#ap-kpis').innerHTML = k(venc.length ? 'alert' : '', 'Vencidas', venc, venc.length ? `desde ${fmtShort(venc[0].vencimento)}` : 'em dia')
      + k(hoje.length ? 'today-k' : '', 'Vencem hoje', hoje, '')
      + k('', 'Próximos 7 dias', d7, '') + k('', 'Próximos 30 dias', d30, '')
      + k('', `Pagas em ${F_MONTH.format(s2d(ms)).split(' ')[0]}`, pagas, '');

    // pontualidade: títulos pagos nos últimos 90 dias
    const pg = AP.rows.filter((r) => r.data_pagamento && r.data_pagamento >= addDays(t, -90) && r.data_pagamento <= t);
    const late = pg.filter((r) => paidLate(r));
    const vpg = apSum(pg), vlate = apSum(late);
    const avgDelay = late.length ? late.reduce((a, r) => a + daysBetween(dueBiz(r), r.data_pagamento) * r.valor_cents, 0) / vlate : 0;
    const prazo = open.filter((r) => r.vencimento >= t), vprazo = apSum(prazo);
    const prazoMed = vprazo ? prazo.reduce((a, r) => a + daysBetween(t, r.vencimento) * r.valor_cents, 0) / vprazo : 0;
    const maior = open.reduce((m, r) => (!m || r.valor_cents > m.valor_cents ? r : m), null);
    const st = (lbl, val, sub, cls = '') => `<div class="st-i ${cls}"><span class="l">${lbl}</span><b>${val}</b><small>${sub}</small></div>`;
    $('#ap-strip').innerHTML = [
      st('Pagos em dia · 90 dias', pg.length ? pct(1 - vlate / vpg) : '—', pg.length ? `${plural(pg.length - late.length, 'título')} de ${NUM.format(pg.length)}` : 'sem pagamentos', pg.length && vlate / vpg > 0.2 ? 'bad' : 'good'),
      st('Atraso médio', late.length ? `${Math.round(avgDelay)} dia${Math.round(avgDelay) === 1 ? '' : 's'}` : '0 dia', late.length ? `${brl0(vlate)} pagos após o vencimento` : 'nenhum pagamento atrasado'),
      st('Prazo médio a vencer', `${Math.round(prazoMed)} dias`, 'ponderado pelo valor'),
      st('Ticket médio', open.length ? brl0(T / open.length) : '—', 'por título em aberto'),
      st('Maior título', maior ? brl0(maior.valor_cents) : '—', maior ? `${esc((maior.descricao || 'Sem descrição').slice(0, 34))} · ${fmtShort(maior.vencimento)}` : '—'),
    ].join('');
  }

  // ---------- meta de vendas (análise) ----------
  function mvCalc(month, markupPct) {
    const t = todaySP(), a = month, b = monthEnd(month), cfg = AP.cfg;
    const mk = (markupPct ?? cfg.markup) / 100, margem = mk / (1 + mk);
    const inMonth = AP.rows.filter((r) => apOpen(r) && r.vencimento >= a && r.vencimento <= b && r.vencimento >= t);
    const venc = cfg.vencidas && a <= addMonths(monthStart(t), 1) ? AP.rows.filter((r) => apOpen(r) && r.vencimento < t) : [];
    const M = apSum(inMonth.filter(isMerc)), Dch = apSum(inMonth.filter((r) => !isMerc(r))), X = cfg.extras_cents || 0, V = apSum(venc);
    const D = Dch + X, P = M + D;
    const caixa = P + V;                                 // entradas para pagar tudo
    // ponto de equilíbrio: despesas fixas ÷ margem de contribuição (margem bruta − imposto − cartão)
    const vc = varCfg(cfg), mc = margem - vc.imp - vc.card;
    const Dfix = D - (vc.imp ? apSum(inMonth.filter(isTax)) : 0);
    const equil = mc > 0 ? Dfix / mc : Infinity;
    const meta = Math.max(caixa, equil);
    // dias úteis e projeção pelas entradas de caixa
    const map = byDay(S.all || []), exp = weekdayExpect(map, t);
    // só os dias que ainda vêm (no mês atual, de hoje — ou amanhã, se hoje já tem caixa — até o fim do mês)
    const d0 = a > t ? a : map.get(t) ? addDays(t, 1) : t;
    let dias = 0, proj = 0;
    for (let d = d0; d <= b; d = addDays(d, 1)) if (isWorkday(d)) { dias++; proj += exp(wday(d)); }
    return { a, b, mk, margem, mc, Dfix, M, Dch, X, D, P, V, caixa, equil, meta, dias, proj, hasCash: map.size > 0, inMonth, venc,
      cmv: meta / (1 + mk), lucro: meta * mc - Dfix, potencial: M * (1 + mk) };
  }
  function drawMv() {
    const t = todaySP(), c = mvCalc(AP.mvMonth), cur = AP.mvMonth === monthStart(t);
    $('#mv-month').textContent = monthName(c.a);
    $('#mv-sub').textContent = `Markup mínimo de ${NUM.format(AP.cfg.markup)}% (margem bruta de ${pct(c.margem)}) sobre ${plural(c.inMonth.length, 'título')} a pagar no mês${c.X ? ' + despesas fora do CH' : ''}.`;
    const diaria = c.dias ? c.meta / c.dias : 0, gap = c.proj - c.meta, cobre = c.meta ? c.proj / c.meta : 0;
    const which = c.equil >= c.caixa ? 'equil' : 'caixa';
    const stateCls = !c.hasCash ? '' : gap >= 0 ? 'ok' : 'no';
    $('#mv-main').innerHTML = `<div class="lbl">Entrada mínima no mês</div><div class="big">${brl0(c.meta)}</div>
      <div class="sub">${brl0(diaria)} por dia útil · ${c.dias} dias úteis${cur ? ' restantes' : ''} (seg. a sáb.)</div>
      <div class="mv-why">${which === 'caixa' ? 'Define a meta: <b>pagar todas as contas do mês</b>' : 'Define a meta: <b>a margem cobrir as despesas</b> (ponto de equilíbrio)'}</div>
      ${c.hasCash ? `<div class="goal">
        <div class="goal-top"><span>Previsão de entradas${cur ? ' até o fim do mês' : ''}</span><b>${brl0(c.proj)}</b></div>
        <div class="bar"><div class="bar-f ${gap < 0 ? 'short' : ''}" data-w="${Math.min(100, cobre * 100)}"></div>${cobre > 1 ? `<div class="bar-m" data-l="${100 / cobre}"></div>` : ''}</div>
        <div class="goal-foot">${gap >= 0 ? `Sobra prevista <b>${brl0(gap)}</b> acima da meta` : `Faltam <b>${brl0(-gap)}</b> · precisa vender <b>${brl0(c.dias ? -gap / c.dias : 0)}</b> a mais por dia`}</div>
        <span class="tag-st ${stateCls}">${gap >= 0 ? `Previsão cobre ${pct(cobre)} da meta` : `Previsão cobre só ${pct(cobre)} da meta`}</span>
      </div>` : '<p class="note">Lance as entradas de caixa para comparar a meta com a previsão de vendas.</p>'}
      <button class="btn btn-y btn-sm" type="button" id="mv-setmeta">Usar como meta de ${esc(monShort(c.a))} no painel</button>`;
    const row = (lbl, v, cls = '', sub = '') => `<div class="cr ${cls}"><span>${lbl}${sub ? `<small>${sub}</small>` : ''}</span><b>${v}</b></div>`;
    $('#mv-calc').innerHTML = `<h2>Como chegamos nesse número</h2>
      ${row('Mercadoria a pagar no mês', brl0(c.M), 'sub', 'compras para revenda (planos marcados abaixo)')}
      ${row('Despesas a pagar no mês', brl0(c.Dch), 'sub', 'demais planos de contas no CH')}
      ${c.X ? row('Despesas fora do CH', brl0(c.X), 'sub', 'informadas nos ajustes') : ''}
      ${c.V ? row('Vencidos em aberto (colocar em dia)', brl0(c.V), 'sub warn', `${plural(c.venc.length, 'título')}`) : ''}
      ${row('= Entradas para pagar tudo', brl0(c.caixa), `tot ${which === 'caixa' ? 'pick' : ''}`, 'meta de caixa')}
      ${row(c.mc < c.margem ? `Despesas fixas ÷ margem de ${pct(c.mc)} (margem bruta ${pct(c.margem)} − imposto − cartão)` : `Despesas ÷ margem de ${pct(c.margem)}`, Number.isFinite(c.equil) ? brl0(c.equil) : 'margem insuficiente', `tot ${which === 'equil' ? 'pick' : ''}`, 'ponto de equilíbrio: venda em que o lucro bruto paga as despesas')}
      <div class="cr res"><span>Meta mínima <small>o maior dos dois</small></span><b>${brl0(c.meta)}</b></div>
      <div class="mv-facts">
        <div><span>Custo da mercadoria vendida</span><b>${brl0(c.cmv)}</b></div>
        <div><span>Lucro bruto na meta</span><b>${brl0(c.meta * c.margem)}</b></div>
        <div><span>Sobra após despesas</span><b class="${c.lucro < 0 ? 'neg' : ''}">${brl0(c.lucro)}</b></div>
        <div><span>Venda das compras do mês com markup</span><b>${brl0(c.potencial)}</b></div>
      </div>
      <p class="muted">Markup de ${NUM.format(AP.cfg.markup)}%: quem compra por R$ 100 vende por R$ ${NUM.format(100 + AP.cfg.markup)}; de cada R$ 100 vendidos, ${pct(c.margem).replace('%', '')} são margem. Só entram títulos já lançados no CH. Contas que ainda não chegaram aumentam a meta.</p>`;
    applyDims($('#mv-main'));
    $('#mv-setmeta').addEventListener('click', async () => {
      try {
        const r = await api('PUT', '/api/settings', { month: c.a.slice(0, 7), meta_cents: Math.round(c.meta), default: false });
        S.settings = r.settings; toast(`Meta de ${monthName(c.a)} salva: ${brl0(c.meta)}.`);
      } catch (x) { toast(x.message); }
    });
    drawMvWeeks(c); drawMvScen();
  }
  function drawMvWeeks(c) {
    const t = todaySP(), map = byDay(S.all || []), exp = weekdayExpect(map, t), diaria = c.dias ? c.meta / c.dias : 0;
    const items = [], line = [];
    const monday = (d) => addDays(d, -((wday(d) + 6) % 7));
    for (let w = monday(c.a); w <= c.b; w = addDays(w, 7)) {
      const a = w < c.a ? c.a : w, b = addDays(w, 6) > c.b ? c.b : addDays(w, 6);
      let du = 0, prev = 0;
      for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkday(d) && d >= t) { du++; prev += exp(wday(d)); }
      const list = c.inMonth.filter((r) => r.vencimento >= a && r.vencimento <= b), pay = apSum(list), meta = diaria * du;
      if (b < t) continue;
      items.push({ key: a, value: pay, label: `${fmtShort(a)}–${fmtShort(b).slice(0, 2)}`, forceLabel: true, cls: c.hasCash && pay > prev ? 'warn' : 'nv', valueLabel: pay ? compact(pay) : '',
        tip: `<small>${fmtShort(a)} a ${fmtShort(b)} · ${du} dias úteis</small><b>${brl(pay)} a pagar</b><small>${plural(list.length, 'título')}<br>Meta da semana: ${brl0(meta)}${c.hasCash ? `<br>Entradas previstas: ${brl0(prev)}` : ''}</small>` });
      line.push(c.hasCash ? prev : null);
    }
    $('#mv-wk-h').textContent = c.hasCash ? 'Barras: a pagar · linha: entradas previstas' : 'A pagar por semana';
    legend($('#mv-l-wk'), [['nv', 'A pagar na semana'], ...(c.hasCash ? [['warn', 'Acima das entradas previstas'], ['ma', 'Entradas previstas']] : [])]);
    barChart($('#mv-wk'), items, { line: c.hasCash ? line : null, label: 'A pagar por semana', height: 240 });
  }
  function drawMvScen() {
    const base = AP.cfg.markup, set = [...new Set([40, 60, base, 100, 120].map(Number))].sort((x, y) => x - y);
    const rows = set.map((m) => ({ m, c: mvCalc(AP.mvMonth, m) }));
    const fin = (v) => (Number.isFinite(v) ? v : 0);
    const max = Math.max(...rows.map((r) => Math.max(fin(r.c.meta), fin(r.c.equil))), 1);
    const caixa = rows[0].c.caixa;
    $('#mv-scen').innerHTML = `<div class="scen">${rows.map(({ m, c }) => `<div class="sc ${m === base ? 'cur' : ''}">
      <span class="m">${NUM.format(m)}%<small>margem ${pct(c.margem)}</small></span>
      <span class="t"><span class="f" data-w="${(fin(c.equil) / max) * 100}"></span>${caixa ? `<span class="cx" data-l="${(caixa / max) * 100}"></span>` : ''}</span>
      <span class="v">${brl0(fin(c.equil))}<small>${c.equil >= c.caixa ? '<b class="dm">define a meta</b>' : `meta fica no caixa`}</small></span></div>`).join('')}</div>
      <div class="legend sc-l"><span class="lg"><i class="sw nv"></i>Ponto de equilíbrio (despesas ÷ margem)</span><span class="lg"><i class="sw cxs"></i>Caixa para pagar tudo: ${brl0(caixa)}</span></div>
      <p class="muted">Quanto menor o markup, maior a venda para a margem pagar as despesas. Enquanto o equilíbrio ficar abaixo da linha de caixa, a meta é o caixa para pagar todas as contas.</p>`;
    applyDims($('#mv-scen'));
  }
  function fillMvCfg() {
    const c = AP.cfg;
    $('#mv-markup').value = NUM.format(c.markup);
    $('#mv-extras').value = c.extras_cents ? (c.extras_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
    $('#mv-venc').checked = c.vencidas !== false;
    $('#mv-imp').value = c.imposto_pct ? NUM.format(c.imposto_pct) : '';
    $('#mv-card').value = c.cartao_pct ? NUM.format(c.cartao_pct) : '';
    drawMercChips();
  }
  function drawMercChips() {
    const t = todaySP(), m = new Map();
    for (const r of AP.rows.filter((r) => r.vencimento >= addDays(t, -120))) { const k = planoKey(r); m.set(k, (m.get(k) || 0) + r.valor_cents); }
    const list = [...m].sort((a, b) => b[1] - a[1]);
    const box = $('#mv-merc');
    if (!list.length) { box.innerHTML = '<span class="muted">Nenhum plano de contas nos títulos.</span>'; return; }
    box.innerHTML = list.map(([k, v]) => `<button type="button" class="chip" data-k="${esc(k)}" aria-pressed="${AP.cfg.mercadoria ? AP.cfg.mercadoria.includes(k) : MERC_RX.test(k)}">${esc(k)} <small>${compact(v)}</small></button>`).join('');
    const merc = new Set($$('#mv-merc .chip[aria-pressed=true]').map((c) => c.dataset.k));
    const imps = list.filter(([k]) => !merc.has(k));
    $('#mv-imps').innerHTML = imps.length ? imps.map(([k, v]) => `<button type="button" class="chip" data-k="${esc(k)}" aria-pressed="${isTaxK(k)}">${esc(k)} <small>${compact(v)}</small></button>`).join('') : '<span class="muted">Nenhum plano de despesa nos títulos.</span>';
  }
  $('#mv-imps').addEventListener('click', async (e) => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    const impostos = $$('#mv-imps .chip[aria-pressed=true]').map((c) => c.dataset.k);
    try { await saveMvCfg({ impostos }); drawMv(); } catch (x) { toast(x.message); }
  });
  async function saveMvCfg(extra = {}) {
    const mk = Number(String($('#mv-markup').value).replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(mk) || mk < 0 || mk > 1000) { toast('Markup inválido. Exemplo: 80'); return false; }
    const raw = $('#mv-extras').value.trim(), ex = raw ? parseMoney(raw) : 0;
    if (!Number.isFinite(ex) || ex < 0) { toast('Valor de despesas inválido. Exemplo: 25.000,00'); return false; }
    const mercadoria = extra.mercadoria !== undefined ? extra.mercadoria : AP.cfg.mercadoria;
    const impostos = extra.impostos !== undefined ? extra.impostos : AP.cfg.impostos;
    const num = (id) => { const v = String($(id).value).trim(); return v ? Number(v.replace(/\./g, '').replace(',', '.')) : 0; };
    const imp = num('#mv-imp'), card = num('#mv-card');
    if (!Number.isFinite(imp) || imp < 0 || imp > 50) { toast('Imposto inválido. Exemplo: 6'); return false; }
    if (!Number.isFinite(card) || card < 0 || card > 20) { toast('Taxa de cartão inválida. Exemplo: 2,5'); return false; }
    const r = await api('PUT', '/api/pagar/config', { markup: mk, extras_cents: ex, vencidas: $('#mv-venc').checked, mercadoria, impostos, imposto_pct: imp, cartao_pct: card });
    AP.cfg = r.config; return true;
  }
  $('#mv-save').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { if (await saveMvCfg()) { toast('Ajustes salvos.'); drawMv(); } } catch (x) { toast(x.message); } finally { b.disabled = false; }
  });
  $('#mv-merc').addEventListener('click', async (e) => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    const mercadoria = $$('#mv-merc .chip[aria-pressed=true]').map((c) => c.dataset.k);
    try { await saveMvCfg({ mercadoria }); drawMercChips(); drawMv(); } catch (x) { toast(x.message); }
  });
  const mvGo = (n) => { const t = monthStart(todaySP()), next = addMonths(AP.mvMonth, n); if (next < t || next > addMonths(t, 6)) return; AP.mvMonth = next; drawMv(); };
  $('#mv-prev').addEventListener('click', () => mvGo(-1));
  $('#mv-next').addEventListener('click', () => mvGo(1));

  // ---------- agenda semanal ----------
  // entrada média por semana: últimas 8 semanas completas de caixa
  function weeklyCashAvg() {
    const t = todaySP(), from = addDays(t, -56), days = byDay(inRange(S.all || [], from, addDays(t, -1)));
    const total = [...days.values()].reduce((a, b) => a + b, 0);
    return days.size ? total / 8 : 0;
  }
  function drawApWeeks() {
    const t = todaySP(), monday = (d) => addDays(d, -((wday(d) + 6) % 7)), w0 = monday(t);
    const open = AP.rows.filter(apOpen), cash = weeklyCashAvg();
    const items = [];
    for (let i = 0; i < 8; i++) {
      const a = addDays(w0, i * 7), b = addDays(a, 6);
      const list = open.filter((r) => (i === 0 ? r.vencimento <= b : r.vencimento >= a && r.vencimento <= b));
      const v = apSum(list);
      const late = i === 0 ? apSum(list.filter((r) => r.vencimento < t)) : 0;
      items.push({ key: a, value: v, label: i === 0 ? 'Esta semana' : fmtShort(a), forceLabel: true, cls: cash && v > cash ? 'warn' : '',
        valueLabel: v ? compact(v) : '',
        tip: `<small>${i === 0 ? 'Esta semana (inclui vencidos)' : `Semana de ${fmtShort(a)} a ${fmtShort(b)}`}</small><b>${brl(v)}</b><small>${plural(list.length, 'título')}${late ? ` · ${brl0(late)} já vencidos` : ''}${cash ? ` · entrada média da semana: ${brl0(cash)}` : ''}</small>` });
    }
    legend($('#ap-l-weeks'), [['nv', 'A pagar na semana'], ['warn', 'Semana acima da entrada média de caixa'], ...(cash ? [['avg', `Entrada média por semana (${brl0(cash)})`]] : [])]);
    barChart($('#ap-weeks'), items, { avg: cash, avgLabel: 'Entrada média ' + brl0(cash), label: 'Agenda de pagamentos', height: 260 });
  }

  // ---------- calendário do mês ----------
  function drawApCal() {
    const t = todaySP(), a = AP.calMonth, b = monthEnd(a), open = AP.rows.filter(apOpen);
    $('#cal-m').textContent = monthName(a);
    const by = new Map();
    for (const r of AP.rows.filter((r) => r.vencimento >= a && r.vencimento <= b)) {
      const o = by.get(r.vencimento) || { open: 0, paid: 0, n: 0 };
      if (apOpen(r)) { o.open += r.valor_cents; o.n++; } else o.paid += r.valor_cents;
      by.set(r.vencimento, o);
    }
    const vals = [...by.values()].map((o) => o.open).filter((v) => v > 0).sort((x, y) => x - y);
    const q = [0.25, 0.5, 0.75, 0.9].map((p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 0);
    const lvl = (v) => (!v ? '' : v <= q[0] ? 'c1' : v <= q[1] ? 'c2' : v <= q[2] ? 'c3' : v <= q[3] ? 'c4' : 'c5');
    const lead = (wday(a) + 6) % 7, cells = [];
    for (let i = 0; i < lead; i++) cells.push('<div class="cd out"></div>');
    for (let d = a; d <= b; d = addDays(d, 1)) {
      const o = by.get(d), late = o && o.open && d < t;
      cells.push(`<button type="button" class="cd ${o ? lvl(o.open) : ''}${d === t ? ' now' : ''}${late ? ' late' : ''}${AP.day === d ? ' sel' : ''}${wday(d) === 0 ? ' sun' : ''}" data-d="${d}" ${o ? '' : 'disabled'}>
        <span class="n">${+d.slice(8)}</span>${o && o.open ? `<b>${compact(o.open)}</b><small>${plural(o.n, 'título')}</small>` : o && o.paid ? '<small class="pd">pago</small>' : ''}</button>`);
    }
    const tot = apSum(open.filter((r) => r.vencimento >= a && r.vencimento <= b));
    const peak = [...by].filter(([, o]) => o.open).sort((x, y) => y[1].open - x[1].open)[0];
    $('#ap-cal').innerHTML = `<div class="cal-sum"><span>Em aberto no mês: <b>${brl0(tot)}</b></span>${peak ? `<span>Dia mais pesado: <b>${fmtShort(peak[0])} · ${brl0(peak[1].open)}</b></span>` : ''}<span class="muted">Toque num dia para ver os títulos</span></div>
      <div class="cal">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((w) => `<div class="cw">${w}</div>`).join('')}${cells.join('')}</div>`;
  }
  $('#ap-cal').addEventListener('click', (e) => {
    const c = e.target.closest('.cd[data-d]'); if (!c || c.disabled) return;
    AP.day = AP.day === c.dataset.d ? null : c.dataset.d;
    drawApCal(); drawApList();
    if (AP.day) $('#ap-list-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const calGo = (n) => { AP.calMonth = addMonths(AP.calMonth, n); drawApCal(); };
  $('#cal-prev').addEventListener('click', () => calGo(-1));
  $('#cal-next').addEventListener('click', () => calGo(1));

  // ---------- compromissos por mês ----------
  function drawApMonths() {
    const t = todaySP(), m0 = monthStart(t), items = [];
    for (let i = -6; i <= 5; i++) {
      const a = addMonths(m0, i), b = monthEnd(a);
      const list = AP.rows.filter((r) => r.vencimento >= a && r.vencimento <= b);
      const paid = apSum(list.filter((r) => r.data_pagamento)), open = apSum(list.filter(apOpen));
      const v = i < 0 ? paid + open : open + (i === 0 ? paid : 0);
      const m = apSum(list.filter(isMerc));
      items.push({ key: a, value: v, label: monShort(a) + (a.slice(5, 7) === '01' || i === -6 ? '/' + a.slice(2, 4) : ''), forceLabel: true,
        cls: i < 0 ? 'lt' : i === 0 ? 'hi' : 'nv', valueLabel: v ? compact(v) : '',
        tip: `<small>${monthName(a)}</small><b>${brl(v)}</b><small>${paid ? `Pago: ${brl0(paid)}<br>` : ''}${open ? `Em aberto: ${brl0(open)}<br>` : ''}Mercadoria: ${brl0(m)} · Despesas: ${brl0(apSum(list) - m)}</small>` });
    }
    legend($('#ap-l-months'), [['lt', 'Meses anteriores (vencimento)'], ['hi', 'Mês atual'], ['nv', 'A vencer']]);
    barChart($('#ap-months'), items, { label: 'Compromissos por mês', height: 240 });
  }

  // ---------- fluxo 30 dias ----------
  function drawApFlow() {
    const t = todaySP(), end = addDays(t, 30), map = byDay(S.all || []), exp = weekdayExpect(map, t);
    let entradas = 0, dias = 0;
    for (let d = map.get(t) ? addDays(t, 1) : t; d <= end; d = addDays(d, 1)) if (isWorkday(d)) { entradas += exp(wday(d)); dias++; }
    const open = AP.rows.filter(apOpen), venc = apSum(open.filter((r) => r.vencimento < t));
    const prox = apSum(open.filter((r) => r.vencimento >= t && r.vencimento <= end));
    const saldo = entradas - venc - prox;
    $('#ap-flow').innerHTML = `<div class="flow">
      <div class="flow-r in"><span>Entradas estimadas (${dias} dias úteis)</span><b>+ ${brl0(entradas)}</b></div>
      <div class="flow-r out"><span>Títulos vencidos em aberto</span><b>− ${brl0(venc)}</b></div>
      <div class="flow-r out"><span>A vencer até ${fmtShort(end)}</span><b>− ${brl0(prox)}</b></div>
      <div class="flow-r res ${saldo < 0 ? 'neg' : 'pos'}"><span><b class="sm">Sobra prevista</b></span><b>${saldo < 0 ? '− ' : ''}${brl0(Math.abs(saldo))}</b></div>
      <p class="muted">Entradas estimadas pela média de cada dia da semana nos últimos 90 dias. Não considera saldo em banco nem outras saídas fora do CH.</p></div>`;
  }

  // ---------- vencidas por faixa de atraso ----------
  function drawApAging() {
    const t = todaySP(), venc = AP.rows.filter((r) => apOpen(r) && r.vencimento < t);
    const box = $('#ap-aging');
    if (!venc.length) { box.innerHTML = '<div class="empty ok-e">Nenhum título vencido. Tudo em dia.</div>'; return; }
    const F = [[1, 7, '1 a 7 dias'], [8, 15, '8 a 15 dias'], [16, 30, '16 a 30 dias'], [31, 60, '31 a 60 dias'], [61, 1e9, 'Mais de 60']];
    const total = apSum(venc);
    const list = F.map(([x, y, n]) => { const l = venc.filter((r) => { const d = daysBetween(r.vencimento, t); return d >= x && d <= y; }); return { n, v: apSum(l), c: l.length }; });
    list.forEach((x) => { x.tip = `<small>Vencidos há ${x.n}</small><b>${brl(x.v)}</b><small>${plural(x.c, 'título')} · ${total ? pct(x.v / total) : '—'} do vencido</small>`; });
    hbars(box, list, (x) => `${brl0(x.v)}<small>${plural(x.c, 'título')}</small>`);
    $$('.hb', box).forEach((el, i) => el.classList.toggle('aged', i >= 3));
  }
  function drawApPlan() {
    const t = todaySP(), end = addDays(t, 30), m = new Map();
    for (const r of AP.rows.filter(apOpen).filter((r) => r.vencimento <= end)) { const k = r.plano_desc || 'Sem plano de contas'; m.set(k, (m.get(k) || 0) + r.valor_cents); }
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const list = [...m].map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v).slice(0, 8);
    list.forEach((x, i) => { x.top = i === 0 && list.length > 1; x.tip = `<small>${esc(x.n)}</small><b>${brl(x.v)}</b><small>${pct(x.v / total)} do total</small>`; });
    hbars($('#ap-plan'), list, (x) => `${brl0(x.v)}<small>${pct(x.v / total)}</small>`);
  }
  // credor: a descrição do título no CH sem número de nota/parcela
  const credor = (r) => (r.descricao || 'Sem descrição').replace(/\b(nf|nfe|nf-e|dup|parc|parcela|doc)\.?\s*[:nº°#-]*\s*[\w/.-]*\d[\w/.-]*/gi, '').replace(/\s*[-–/|]\s*$/, '').replace(/\s{2,}/g, ' ').trim() || 'Sem descrição';
  function drawApCred() {
    const t = todaySP(), end = addDays(t, 60), m = new Map();
    for (const r of AP.rows.filter(apOpen).filter((r) => r.vencimento <= end)) { const k = credor(r); const o = m.get(k) || { v: 0, c: 0 }; o.v += r.valor_cents; o.c++; m.set(k, o); }
    const total = [...m.values()].reduce((a, b) => a + b.v, 0);
    const list = [...m].map(([n, o]) => ({ n, v: o.v, c: o.c })).sort((a, b) => b.v - a.v).slice(0, 8);
    list.forEach((x, i) => { x.top = i === 0 && list.length > 1; x.tip = `<small>${esc(x.n)}</small><b>${brl(x.v)}</b><small>${plural(x.c, 'título')} · ${pct(x.v / total)} do total</small>`; });
    hbars($('#ap-cred'), list, (x) => `${brl0(x.v)}<small>${pct(x.v / total)}</small>`);
  }

  // ---------- lista ----------
  function apStatus(r, t) {
    if (r.data_pagamento) return `<span class="st paga">Paga ${fmtShort(r.data_pagamento)}</span>`;
    if (r.situacao === 'baixado') return '<span class="st paga">Baixada no CH</span>';
    if (r.vencimento < t) { const n = daysBetween(r.vencimento, t); return `<span class="st venc">Vencida há ${n} dia${n > 1 ? 's' : ''}</span>`; }
    if (r.vencimento === t) return '<span class="st hoje">Vence hoje</span>';
    return '<span class="st aberto">Em aberto</span>';
  }
  function drawApList() {
    const t = todaySP(), q = norm(AP.q);
    let list = AP.rows;
    if (AP.day) list = list.filter((r) => r.vencimento === AP.day);
    else {
      if (AP.filter === 'aberto') list = list.filter(apOpen);
      if (AP.filter === 'vencidas') list = list.filter((r) => apOpen(r) && r.vencimento < t);
      if (AP.filter === '30') list = list.filter((r) => apOpen(r) && r.vencimento <= addDays(t, 30));
      if (AP.filter === 'pagas') list = list.filter((r) => r.data_pagamento).sort((a, b) => (a.data_pagamento < b.data_pagamento ? 1 : -1));
    }
    if (q) list = list.filter((r) => norm(`${r.descricao} ${r.documento} ${r.plano_desc} ${r.plano_cod}`).includes(q));
    const tot = apSum(list);
    $('#ap-tot').innerHTML = (AP.day ? `<span class="daytag">${esc(cap(F_LONG.format(s2d(AP.day))))} <button type="button" class="linkbtn" id="ap-day-x">limpar</button></span> ` : '')
      + (list.length ? `<b>${brl(tot)}</b> · ${plural(list.length, 'título')}` : '');
    $('#ap-day-x')?.addEventListener('click', () => { AP.day = null; drawApCal(); drawApList(); });
    if (!list.length) { $('#ap-list').innerHTML = '<div class="empty">Nenhum título neste filtro.</div>'; return; }
    const pagas = !AP.day && AP.filter === 'pagas';
    const key = (r) => (pagas ? r.data_pagamento : r.vencimento);
    const groups = new Map(); for (const r of list.slice(0, 400)) { const k = key(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    $('#ap-list').innerHTML = [...groups].map(([d, g]) => `<div class="day"><div class="day-h"><span class="d">${pagas ? 'Pago em ' : 'Vence '}${esc(F_LONG.format(s2d(d)))}</span><span class="s">${brl(apSum(g))}</span></div>
      ${g.map((r) => `<div class="ap-it"><span><span class="d">${esc(r.descricao || 'Sem descrição')}${isMerc(r) ? '<span class="tag">mercadoria</span>' : ''}</span><small>Doc. ${esc(r.documento || '—')}${r.totparc > 1 ? ` · parcela ${r.parcela}/${r.totparc}` : ''}${r.plano_desc ? ` · ${esc(r.plano_cod)} ${esc(r.plano_desc)}` : ''}</small></span>${apStatus(r, t)}<span class="a">${brl(r.valor_cents)}</span></div>`).join('')}</div>`).join('')
      + (list.length > 400 ? '<p class="muted">Mostrando os 400 primeiros. Use a busca para filtrar.</p>' : '');
  }
  $('#ap-filter').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; AP.filter = b.dataset.f; AP.day = null; for (const x of $$('#ap-filter button')) x.setAttribute('aria-pressed', String(x === b)); drawApCal(); drawApList(); });
  // ---------- diagnóstico da integração ----------
  $('#ap-diag').addEventListener('toggle', async (e) => {
    if (!e.currentTarget.open) return;
    const box = $('#ap-diag-b'); box.innerHTML = '<p class="muted">Carregando…</p>';
    try {
      const { diag: d } = await api('GET', '/api/pagar/diag');
      if (!d) { box.innerHTML = '<p class="muted">Ainda não há dados. O diagnóstico é gravado no próximo envio da ponte.</p>'; return; }
      const val = (pre) => Object.entries(d.valores).filter(([k]) => k.startsWith(pre)).map(([k, o]) => `<tr><th>${esc(k.slice(pre.length))}</th><td>${Object.entries(o).sort((a, b) => b[1] - a[1]).map(([v, n]) => `<code>${esc(v)}</code> ${NUM.format(n)}`).join(' · ')}</td></tr>`).join('');
      const hoje = d.hoje ? `<h3>Em aberto com vencimento hoje no portal (${plural(d.hoje.length, 'título')}, ${brl(d.hoje.reduce((a, r) => a + r.valor_cents, 0))}) — confira com o relatório do CH</h3><div class="tablewrap"><table class="dg"><tr><th>Doc.</th><th>Parc.</th><th>Descrição</th><th>Valor</th><th>STATUS</th><th>TIPO</th></tr>${d.hoje.map((r) => `<tr><td>${esc(r.documento)}</td><td>${r.parcela}/${r.totparc}</td><td>${esc(r.descricao)}</td><td>${brl(r.valor_cents)}</td><td><code>${esc(String(r.status))}</code></td><td><code>${esc(String(r.tipo))}</code></td></tr>`).join('')}</table></div>` : '';
      const rs = d.resumo ? `<p>Como o portal classificou o último envio: <b>${NUM.format(d.resumo.aberto || 0)}</b> em aberto, <b>${NUM.format(d.resumo.pago || 0)}</b> pagos com data, <b>${NUM.format(d.resumo.baixado || 0)}</b> baixados no CH sem data de pagamento${d.resumo.status_baixa?.length ? ` (STATUS ${d.resumo.status_baixa.map((x) => `<code>${esc(x)}</code>`).join(', ')})` : ''}.</p>` : '';
      box.innerHTML = rs + (d.fonte === 'banco' ? '<p class="muted">Montado com os títulos já gravados. No próximo envio da ponte aparecem também os campos crus do CH.</p>' : '') + hoje + `<p>Envio de ${esc(new Date(d.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }))}: <b>${NUM.format(d.total)}</b> títulos, dos quais <b>${NUM.format(d.vencidos_sem_pagto)}</b> vencidos sem data de pagamento.</p>
        <h3>Valores nos títulos vencidos sem data de pagamento</h3><div class="tablewrap"><table class="dg">${val('vencidos_sem_pagto.') || '<tr><td>—</td></tr>'}</table></div>
        ${d.fonte === 'banco' ? `<h3>Valores nos títulos pagos</h3><div class="tablewrap"><table class="dg">${val('pagos.')}</table></div>` : ''}
        <h3>Valores em todos os títulos</h3><div class="tablewrap"><table class="dg">${val('todos.')}</table></div>
        ${d.campos.length ? `<h3>Campos recebidos do CH</h3><div class="tablewrap"><table class="dg"><tr><th>Campo</th><th>Preenchido</th><th>Exemplo</th></tr>${d.campos.map((c) => `<tr><td><code>${esc(c.campo)}</code></td><td>${NUM.format(c.preenchido)} de ${NUM.format(d.total)}</td><td>${esc(JSON.stringify(c.exemplo))}</td></tr>`).join('')}</table></div>` : ''}
        <h3>Exemplos de títulos vencidos sem data de pagamento (como vieram do CH)</h3><pre class="code">${esc(JSON.stringify(d.exemplos_vencidos, null, 1))}</pre>
        <h3>Exemplos de títulos pagos</h3><pre class="code">${esc(JSON.stringify(d.exemplos_pagos, null, 1))}</pre>`;
    } catch (x) { box.innerHTML = `<p class="err">${esc(x.message)}</p>`; }
  });
  let apQt; $('#ap-q').addEventListener('input', (e) => { clearTimeout(apQt); apQt = setTimeout(() => { AP.q = e.target.value; drawApList(); }, 150); });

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

  // =====================================================================
  // BALANÇO DO ANO (administradores) — relatório para imprimir/salvar em PDF
  // =====================================================================
  const BAL = { year: null };
  $('#bl-years').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { BAL.year = +b.dataset.y; renderBalanco().catch((x) => toast(x.message)); } });
  $('#bl-print').addEventListener('click', () => window.print());

  async function renderBalanco() {
    const t = todaySP(), Y0 = +t.slice(0, 4);
    const all = await loadAll();
    let abertura = null; for (const r of all) if (!abertura || r.date < abertura) abertura = r.date;
    const minY = abertura ? +abertura.slice(0, 4) : Y0;
    if (!BAL.year) BAL.year = Y0;
    const Y = BAL.year;
    const ap = await api('GET', `/api/pagar?from=${Y - 1}-01-01&to=${Y + 1}-12-31`);
    AP.cfg = AP.cfg || ap.config;
    const years = []; for (let y = Math.max(minY, Y0 - 4); y <= Y0; y++) years.push(y);
    $('#bl-years').innerHTML = years.map((y) => `<button type="button" data-y="${y}" aria-pressed="${y === Y}">${y}</button>`).join('');
    $('#bl-title').textContent = `Balanço ${Y}`;

    const ye = `${Y}-12-31`, fim = ye < t ? ye : t, parcial = fim < ye;
    // ano da abertura: o balanço começa no dia em que a loja abriu
    const abriu = abertura && abertura > `${Y}-01-01` && abertura <= ye, ys = abriu ? abertura : `${Y}-01-01`;
    const cfg = ap.config, mk = cfg.markup / 100, margem = mk / (1 + mk), extra = cfg.extras_cents || 0;
    const vc = varCfg(cfg), mc = margem - vc.imp - vc.card;   // margem de contribuição
    const rows = ap.rows.filter((r) => r.ativo);
    const map = byDay(all);
    const ent = all.filter((r) => r.date >= ys && r.date <= fim);
    const box = $('#bl');
    $('#bl-sub').textContent = `${abriu ? `Desde a abertura da loja, em ${fmtDate(abertura)}, até ${fmtDate(fim)}` : parcial ? `De 1º de janeiro até ${fmtDate(fim)}` : 'Ano completo, de janeiro a dezembro'} · gerado em ${fmtDate(t)}`;
    if (!ent.length) { box.innerHTML = `<div class="card"><p>Não há lançamentos de caixa em ${Y}. Lance ou importe as entradas do ano para montar o balanço.</p></div>`; return; }

    // o CH só tem títulos a partir de uma data (a ponte busca 180 dias para trás): meses antes disso ficam sem pagamentos
    let v0 = null; for (const r of rows) if (!v0 || r.vencimento < v0) v0 = r.vencimento;
    // se o CH cobre desde a abertura (ou até 15 dias depois), o mês da abertura já conta
    const apFrom = !v0 ? null : v0 <= addDays(ys, 15) ? monthStart(ys) : v0.endsWith('-01') ? v0 : addMonths(monthStart(v0), 1);

    const M = []; for (let i = 1; i <= 12; i++) { const k = `${Y}-${String(i).padStart(2, '0')}-01`; if (monthEnd(k) >= ys) M.push(k); }
    const mon = M.map((k) => {
      const ativo = k <= fim, b = monthEnd(k) < fim ? monthEnd(k) : fim, a = k < ys ? ys : k;
      const ds = ativo ? daysIn(map, a, b) : [], fat = sumDays(ds);
      const pk = addMonths(k, -12), pb = b === monthEnd(k) ? monthEnd(pk) : addMonths(b, -12);
      const fatPY = ativo ? sumDays(daysIn(map, pk, pb)) : 0;
      const cov = ativo && !!apFrom && k >= apFrom;
      const paid = cov ? rows.filter((r) => r.data_pagamento && r.data_pagamento >= k && r.data_pagamento <= b) : [];
      const merc = apSum(paid.filter(isMerc)), desp = apSum(paid) - merc;
      const impPago = apSum(paid.filter(isTax)), despFixa = vc.imp ? desp - impPago : desp;
      const imposto = fat * vc.imp, cartao = fat * vc.card;
      const cmv = fat / (1 + mk), lb = fat - cmv;
      return { k, b, ativo, abertura: a > k, parcial: ativo && (b < monthEnd(k) || a > k), dias: ds.length, fat, fatPY, meta: metaFor(k.slice(0, 7)), cov, paid,
        pago: merc + desp, merc, desp, impPago, despFixa, imposto, cartao, cmv, lb,
        res: cov ? lb - imposto - cartao - despFixa - extra : null, caixa: cov ? fat - merc - desp - extra : null };
    });
    const act = mon.filter((m) => m.ativo && m.fat > 0), cheios = act.filter((m) => !m.parcial);
    const fatY = act.reduce((a, m) => a + m.fat, 0), fatPY = mon.reduce((a, m) => a + m.fatPY, 0), dias = act.reduce((a, m) => a + m.dias, 0);
    const base = cheios.length ? cheios : act;
    const best = base.reduce((a, m) => (!a || m.fat > a.fat ? m : a), null), worst = base.reduce((a, m) => (!a || m.fat < a.fat ? m : a), null);
    const mediaMes = base.reduce((a, m) => a + m.fat, 0) / (base.length || 1);
    const mNome = (m) => cap(F_MONTH.format(s2d(m.k)).split(' ')[0]);
    const temPY = fatPY > 0, PY = Y - 1;

    const cov = mon.filter((m) => m.cov);
    const T = cov.reduce((a, m) => { for (const x of ['fat', 'pago', 'merc', 'desp', 'impPago', 'despFixa', 'imposto', 'cartao', 'cmv', 'lb', 'res', 'caixa']) a[x] += m[x]; a.extra += extra; return a; },
      { fat: 0, pago: 0, merc: 0, desp: 0, impPago: 0, despFixa: 0, imposto: 0, cartao: 0, cmv: 0, lb: 0, res: 0, caixa: 0, extra: 0 });
    const covTxt = cov.length ? `${mNome(cov[0]).toLowerCase()} a ${mNome(cov.at(-1)).toLowerCase()}` : '';
    const covCheios = cov.filter((m) => !m.parcial);
    // ponto de equilíbrio = despesas fixas do mês ÷ margem de contribuição (margem bruta − imposto − cartão)
    const despMes = covCheios.length ? covCheios.reduce((a, m) => a + m.despFixa + extra, 0) / covCheios.length : 0;
    const pe = mc > 0 ? despMes / mc : 0;
    const fatCovMes = covCheios.length ? covCheios.reduce((a, m) => a + m.fat, 0) / covCheios.length : 0;

    // formas de pagamento, dia da semana, trimestres, melhores dias
    const byM = new Map(); for (const r of ent) byM.set(r.method, (byM.get(r.method) || 0) + r.amount_cents);
    const formas = [...byM].map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v);
    const daysY = daysIn(map, ys, fim);
    const acc = Array.from({ length: 7 }, () => ({ t: 0, n: 0 })); for (const [d, v] of daysY) { acc[wday(d)].t += v; acc[wday(d)].n++; }
    const semana = [1, 2, 3, 4, 5, 6, 0].filter((w) => acc[w].n).map((w) => ({ n: WD[w], v: acc[w].t / acc[w].n, cnt: acc[w].n }));
    const tri = [0, 1, 2, 3].map((q) => { const ms = mon.filter((m) => Math.floor((+m.k.slice(5, 7) - 1) / 3) === q); return { n: `${q + 1}º trimestre${ms.some((m) => m.abertura) ? ' (desde a abertura)' : ''}`, v: ms.reduce((a, m) => a + m.fat, 0), py: ms.reduce((a, m) => a + m.fatPY, 0), ativo: ms.some((m) => m.ativo) }; });
    const topDias = [...daysY].sort((a, b) => b[1] - a[1]).slice(0, 5);

    // contas: pagamentos do ano (meses cobertos pelo CH)
    const paidY = cov.flatMap((m) => m.paid);
    const vp = apSum(paidY), late = paidY.filter((r) => paidLate(r)), vl = apSum(late);
    const ate5 = apSum(paidY.filter((r) => daysBetween(dueBiz(r), r.data_pagamento) <= 5));
    const atrasoMedio = late.length ? late.reduce((a, r) => a + daysBetween(dueBiz(r), r.data_pagamento), 0) / late.length : 0;
    const grp = (list, key) => { const g = new Map(); for (const r of list) { const k = key(r); const o = g.get(k) || { v: 0, c: 0 }; o.v += r.valor_cents; o.c++; g.set(k, o); } return [...g].map(([n, o]) => ({ n, v: o.v, c: o.c })).sort((a, b) => b.v - a.v); };
    const planos = grp(paidY.filter((r) => !isMerc(r)), planoKey);
    // maiores pagamentos por fornecedor: agrupa pelo código do fornecedor no CH (a descrição muda a cada nota)
    const limpa = (d) => String(d || '').replace(/^\s*(compra|pagamento|pgto|pagto)\s*[-–:]\s*/i, '').replace(/\bNF\s*(de\s*)?entrada\b\s*[\w./-]*/gi, '')
      .replace(/\bFORN(EC(EDOR)?)?\.?\s*(n[º°o]\.?\s*)?\d+\s*[-–:]?/gi, '').replace(/^[\s\-–|/:]+|[\s\-–|/:]+$/g, '').replace(/\s{2,}/g, ' ').trim();
    const fornLbl = new Map();
    for (const r of paidY) {
      if (r.chave_clifor === null || r.chave_clifor === undefined) continue;
      const n = limpa(credor(r)); if (!n || /^\d+$/.test(n)) continue;
      const m = fornLbl.get(r.chave_clifor) || new Map(); m.set(n, (m.get(n) || 0) + 1); fornLbl.set(r.chave_clifor, m);
    }
    const fornNome = (r) => {
      if (r.chave_clifor === null || r.chave_clifor === undefined) return limpa(credor(r)) || 'Sem descrição';
      const m = fornLbl.get(r.chave_clifor); if (m) return [...m].sort((a, b) => b[1] - a[1])[0][0];
      return `Fornecedor cód. ${r.chave_clifor}`;
    };
    const credores = grp(paidY, (r) => (r.chave_clifor === null || r.chave_clifor === undefined ? 'd:' + fornNome(r) : 'c:' + r.chave_clifor)).map((x) => {
      const r = paidY.find((y) => (y.chave_clifor === null || y.chave_clifor === undefined ? 'd:' + fornNome(y) : 'c:' + y.chave_clifor) === x.n);
      return { ...x, n: fornNome(r), tip0: `${plural(x.c, 'título')}` };
    });
    const atual = Y === Y0;
    const open = rows.filter(apOpen);
    const vencidas = open.filter((r) => r.vencimento < t);
    const prox = []; if (atual) for (let i = 1; i <= 12; i++) { const k = `${Y + 1}-${String(i).padStart(2, '0')}-01`; prox.push({ k, v: apSum(open.filter((r) => r.vencimento >= k && r.vencimento <= monthEnd(k))) }); }
    const proxTot = prox.reduce((a, x) => a + x.v, 0);
    const metasM = act.filter((m) => m.meta && !m.parcial), batidas = metasM.filter((m) => m.fat >= m.meta);

    // ---------- em poucas palavras ----------
    const pts = [];
    const pt = (st, html) => pts.push(`<li class="is-${st}"><span class="mk" aria-hidden="true"></span><p>${html}</p></li>`);
    const cresc = fatPY ? fatY / fatPY - 1 : null;
    pt(cresc === null ? 'info' : cresc >= 0 ? 'ok' : 'bad', `A loja faturou <b>${brl0(fatY)}</b> em ${Y}${abriu ? `, desde a abertura em ${fmtDate(abertura)}${parcial ? ` até ${fmtDate(fim)}` : ''}` : parcial ? ` (até ${fmtDate(fim)})` : ''}${cresc === null ? '' : `, ${cresc >= 0 ? 'um crescimento' : 'uma queda'} de <b>${pct(Math.abs(cresc))}</b> sobre o mesmo período de ${Y - 1} (${brl0(fatPY)})`}.`);
    const mkPadrao = Number(cfg.markup) === 80;
    if (rows.length && (!vc.imp || !vc.card)) pt('warn', `${!vc.imp && !vc.card ? 'O <b>imposto sobre a venda</b> (DAS/Simples) e a <b>taxa de cartão</b> não estão informados' : !vc.imp ? 'O <b>imposto sobre a venda</b> (DAS/Simples) não está informado' : 'A <b>taxa de cartão</b> não está informada'} em Contas a pagar → Ajustes da análise. Eles crescem junto com as vendas e reduzem a margem: sem eles, o resultado e o ponto de equilíbrio ficam otimistas.`);
    if (mkPadrao && rows.length) pt('warn', `O <b>resultado estimado</b> usa markup de 80%, que é o valor padrão do painel. Confirme o markup médio real da loja em Contas a pagar → Ajustes da análise: o resultado muda muito com ele (veja a tabela em "Resultado do período").`);
    pt('info', `Em média, entraram <b>${brl0(mediaMes)}</b> por mês${cheios.length && cheios.length < act.length ? ' completo' : ''} e <b>${brl0(fatY / (dias || 1))}</b> por dia de venda, em ${NUM.format(dias)} dias com movimento.`);
    if (best && worst && best !== worst) pt('info', `O melhor mês foi <b>${mNome(best).toLowerCase()}</b> (${brl0(best.fat)}) e o mais fraco foi <b>${mNome(worst).toLowerCase()}</b> (${brl0(worst.fat)}): uma diferença de ${pct(best.fat / worst.fat - 1)}.`);
    const semForma = !formas.length || (formas.length === 1 && formas[0].n === 'Não informado');
    if (!semForma) pt('info', `<b>${esc(formas[0].n)}</b> foi a forma de pagamento mais usada, com ${pct(formas[0].v / fatY)} do que entrou${formas[1] ? `, seguida de ${esc(formas[1].n.toLowerCase())} (${pct(formas[1].v / fatY)})` : ''}.`);
    if (metasM.length) pt(batidas.length >= metasM.length / 2 ? 'ok' : 'warn', `A meta de faturamento foi batida em <b>${batidas.length} de ${metasM.length}</b> ${metasM.length === 1 ? 'mês' : 'meses'} com meta definida.`);
    if (cov.length) {
      pt('info', `De ${covTxt} (período com dados do CH), a empresa pagou <b>${brl0(T.pago)}</b> em contas: ${pct(T.merc / (T.pago || 1))} em mercadoria e ${pct(T.desp / (T.pago || 1))} em despesas.`);
      const saiu = T.pago + T.extra, sobra = T.fat - saiu;
      if (sobra > T.fat * 0.1) pt('warn', `<b>Confira o saldo:</b> pelas contas pagas no CH, sobraram ${brl0(sobra)} de ${covTxt}. Esse dinheiro precisa estar no banco ou no caixa da empresa. Se não estiver, há pagamentos que não passam pelo CH (fatura de cartão, retirada dos sócios, impostos ou salários pagos direto) ou entradas lançadas a mais.`);
      pt(sobra >= 0 ? 'ok' : 'bad', `<b>Entrou × saiu</b> de ${covTxt}: entraram <b>${brl0(T.fat)}</b> e saíram <b>${brl0(saiu)}</b>. ${sobra >= 0 ? 'Sobraram' : 'Faltaram'} <b>${brl0(Math.abs(sobra))}</b>: para cada R$ 100 que entraram, saíram ${brl(Math.round(saiu / (T.fat || 1) * 10000))}.`);
      pt(T.res >= 0 ? (T.res / (T.fat || 1) >= 0.05 ? 'ok' : 'warn') : 'bad', `Nesse período, o resultado estimado foi <b>${T.res < 0 ? 'prejuízo' : 'lucro'} de ${brl0(Math.abs(T.res))}</b>, ou ${pct(Math.abs(T.res) / (T.fat || 1))} do faturamento.`);
      if (mc <= 0) pt('bad', `Com markup de ${NUM.format(cfg.markup)}%, imposto de ${pct(vc.imp)} e cartão de ${pct(vc.card)}, a margem não cobre os custos variáveis: não existe ponto de equilíbrio. Revise os ajustes.`);
      if (pe && fatCovMes) pt(fatCovMes >= pe ? 'ok' : 'bad', `Para cobrir as despesas fixas, a loja precisa vender pelo menos <b>${brl0(pe)} por mês</b> (ponto de equilíbrio: ${brl0(despMes)} de despesas fixas ÷ ${pct(mc)} de margem de contribuição). Vendeu em média ${brl0(fatCovMes)}: ${fatCovMes >= pe ? `uma folga de ${brl0(fatCovMes - pe)}` : `faltaram ${brl0(pe - fatCovMes)}`} por mês.`);
      if (vp) pt(ate5 / vp >= 0.9 ? 'info' : 'warn', `Pela data de baixa no CH, ${pct(1 - vl / vp)} do valor pago foi baixado até o vencimento e <b>${pct(ate5 / vp)} até 5 dias depois</b>${late.length ? ` (atraso médio de ${NUM.format(Math.round(atrasoMedio))} dias)` : ''}. Se a baixa é lançada no CH alguns dias depois do pagamento, o atraso real é menor.`);
    }
    if (atual && rows.length) {
      pt(vencidas.length ? 'bad' : 'ok', vencidas.length ? `Hoje há <b>${brl0(apSum(vencidas))}</b> em contas vencidas (${plural(vencidas.length, 'título')}).` : 'Hoje não há contas vencidas no CH.');
      if (proxTot) pt('info', `Já estão assumidos <b>${brl0(proxTot)}</b> em contas para ${Y + 1}, sendo ${brl0(prox[0].v)} em janeiro.`);
    }

    // ---------- tabelas e gráficos ----------
    const v = (n) => (n === null ? '<span class="muted">—</span>' : brl0(n));
    const sg = (n) => (n === null ? '<span class="muted">—</span>' : `<span class="${n < 0 ? 'neg' : 'pos'}">${n < 0 ? '− ' : '+ '}${brl0(Math.abs(n))}</span>`);
    const dl = (a, b) => (b ? `<span class="${a >= b ? 'pos' : 'neg'}">${a >= b ? '▲' : '▼'} ${pct(Math.abs(a / b - 1))}</span>` : '<span class="muted">—</span>');
    const temMeta = act.some((m) => m.meta);
    const maxF = Math.max(1, ...mon.map((m) => Math.max(m.fat, m.fatPY)));
    const cols = mon.map((m) => `<div class="blc${m === best ? ' top' : ''}${m.ativo ? '' : ' off'}"><span class="v">${m.fat ? compact(m.fat) : ''}</span><span class="bt">${temPY ? `<span class="py" data-h="${(m.fatPY / maxF) * 100}"></span>` : ''}<span class="f" data-h="${(m.fat / maxF) * 100}"></span></span><span class="n">${esc(cap(monShort(m.k)))}${m.parcial ? '*' : ''}</span></div>`).join('');
    const linhas = mon.filter((m) => m.ativo).map((m) => `<tr><th scope="row">${mNome(m)}${m.abertura ? ` <small>(abriu dia ${+ys.slice(8)})</small>` : m.parcial ? ' <small>(parcial)</small>' : ''}</th><td>${v(m.fat)}</td>${temPY ? `<td>${dl(m.fat, m.fatPY)}</td>` : ''}<td>${m.dias || '—'}</td><td>${m.dias ? brl0(m.fat / m.dias) : '—'}</td>${temMeta ? `<td>${m.meta ? `${brl0(m.meta)} <small class="${m.fat >= m.meta ? 'pos' : 'neg'}">${pct(m.fat / m.meta)}</small>` : '—'}</td>` : ''}<td>${m.cov ? brl0(m.pago) : v(null)}</td><td>${sg(m.caixa)}</td><td>${sg(m.res)}</td></tr>`).join('');
    const totRow = `<tr class="res"><th scope="row">Total do ano</th><td>${brl0(fatY)}</td>${temPY ? `<td>${dl(fatY, fatPY)}</td>` : ''}<td>${NUM.format(dias)}</td><td>${brl0(fatY / (dias || 1))}</td>${temMeta ? '<td></td>' : ''}<td>${cov.length ? brl0(T.pago) : v(null)}</td><td>${cov.length ? sg(T.caixa) : v(null)}</td><td>${cov.length ? sg(T.res) : v(null)}</td></tr>`;

    // entrou × saiu: só os meses com dados do CH, sem nenhuma estimativa
    let acum = 0;
    const esRows = cov.map((m) => { const saiu = m.pago + extra, sob = m.fat - saiu; acum += sob; return `<tr><th scope="row">${mNome(m)}${m.parcial ? ' <small>(parcial)</small>' : ''}</th><td>${brl0(m.fat)}</td><td>${brl0(m.merc)}</td><td>${brl0(m.desp)}</td>${extra ? `<td>${brl0(extra)}</td>` : ''}<td><b>${brl0(saiu)}</b></td><td>${sg(sob)}</td><td>${sg(acum)}</td></tr>`; }).join('');
    const esMax = Math.max(1, ...cov.map((m) => Math.max(m.fat, m.pago + extra)));
    const esCols = cov.map((m) => `<div class="blc"><span class="v">${sg(m.fat - m.pago - extra).replace('R$ ', '')}</span><span class="bt"><span class="f" data-h="${(m.fat / esMax) * 100}" title="Entrou ${brl0(m.fat)}"></span><span class="s" data-h="${((m.pago + extra) / esMax) * 100}" title="Saiu ${brl0(m.pago + extra)}"></span></span><span class="n">${esc(cap(monShort(m.k)))}${m.parcial ? '*' : ''}</span></div>`).join('');
    const entrouSaiu = `<div class="grid2">
      <article class="card span2"><div class="card-h"><h2>Mês a mês</h2><span class="hint"><i class="lg f"></i>Entrou (vendas) <i class="lg s"></i>Saiu (contas pagas) · número em cima: sobrou ou faltou</span></div><div class="bl-cols es">${esCols}</div></article>
      <article class="card span2"><div class="dre-wrap"><table class="dre bl-tbl"><thead><tr><th></th><th>Entrou<small>vendas lançadas</small></th><th>Saiu: mercadoria<small>fornecedores</small></th><th>Saiu: despesas<small>demais contas do CH</small></th>${extra ? '<th>Saiu: fora do CH<small>informado no painel</small></th>' : ''}<th>Total que saiu</th><th>Sobrou / faltou</th><th>Acumulado</th></tr></thead><tbody>${esRows}
        <tr class="res"><th scope="row">Total</th><td>${brl0(T.fat)}</td><td>${brl0(T.merc)}</td><td>${brl0(T.desp)}</td>${extra ? `<td>${brl0(T.extra)}</td>` : ''}<td>${brl0(T.pago + T.extra)}</td><td>${sg(T.caixa)}</td><td></td></tr></tbody></table></div>
      <p class="muted">Entrou = entradas de caixa lançadas no painel. Saiu = títulos pagos no CH pela data de pagamento${extra ? ', mais as despesas fora do CH informadas' : ''}. Não usa markup nem estimativa: é o dinheiro que entrou e o que foi pago. Compras de estoque, investimentos da abertura e parcelas de empréstimo entram como saída, porque foi dinheiro que saiu.</p></article>
    </div>`;

    // conferência: o que foi contado como pago e o que ficou de fora, para bater com o relatório de contas pagas do CH
    const todos = ap.rows;
    const confRows = cov.map((m) => {
      const a = m.k, b = m.b;
      const naoPagos = todos.filter((r) => !r.data_pagamento && r.vencimento >= a && r.vencimento <= b);
      const baix = naoPagos.filter((r) => r.ativo && r.situacao === 'baixado'), inat = todos.filter((r) => !r.ativo && r.vencimento >= a && r.vencimento <= b);
      return `<tr><th scope="row">${mNome(m)}${m.parcial ? ' <small>(parcial)</small>' : ''}</th><td>${NUM.format(m.paid.length)}</td><td><b>${brl(m.pago)}</b></td><td>${baix.length ? `${NUM.format(baix.length)} · ${brl0(apSum(baix))}` : '—'}</td><td>${inat.length ? `${NUM.format(inat.length)} · ${brl0(apSum(inat))}` : '—'}</td></tr>`;
    }).join('');
    BAL.csv = () => {
      const linhas = [['data_pagamento', 'vencimento', 'documento', 'parcela', 'descricao', 'plano_de_contas', 'tipo', 'valor'].join(';')];
      for (const r of [...paidY].sort((x, y) => x.data_pagamento.localeCompare(y.data_pagamento) || x.chave - y.chave)) {
        const q = (x) => (/[;"\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x ?? ''));
        linhas.push([fmtDate(r.data_pagamento), fmtDate(r.vencimento), q(r.documento), r.parcela && r.totparc ? `${r.parcela}/${r.totparc}` : '', q(r.descricao), q(planoKey(r)), isMerc(r) ? 'mercadoria' : 'despesa', (r.valor_cents / 100).toFixed(2).replace('.', ',')].join(';'));
      }
      const blob = new Blob(['\ufeff' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = `corsani-contas-pagas-${cov[0].k.slice(0, 7)}-a-${cov.at(-1).k.slice(0, 7)}.csv`;
      document.body.append(el); el.click(); setTimeout(() => { URL.revokeObjectURL(el.href); el.remove(); }, 1000);
    };
    const conferencia = `<div class="card"><div class="dre-wrap"><table class="dre bl-tbl"><thead><tr><th></th><th>Títulos pagos<small>contados</small></th><th>Valor pago<small>contado no balanço</small></th><th>Baixados sem pagamento<small>não contados</small></th><th>Inativos / cancelados<small>não contados</small></th></tr></thead><tbody>${confRows}
      <tr class="res"><th scope="row">Total</th><td>${NUM.format(paidY.length)}</td><td>${brl(T.pago)}</td><td></td><td></td></tr></tbody></table></div>
      <div class="bl-conf"><button type="button" class="btn btn-ghost btn-sm" id="bl-csv">Baixar lista dos títulos pagos (CSV)</button>
      <p><b>Como conferir:</b> no CH, tire o relatório de <b>contas pagas por data de pagamento</b> de cada mês. A quantidade de títulos e o valor devem bater com esta tabela. Se não baterem, abra o CSV no Excel e compare título por título. A diferença mostra o que a leitura está perdendo ou contando a mais.</p>
      <p class="muted">Regras da leitura: conta o título com data de pagamento no mês, pelo <b>valor do título</b> (se houve juros ou desconto no pagamento, o valor pago real difere). Não conta título baixado sem pagamento (agrupado ou renegociado no CH), nem título inativo ou cancelado. Lê só a empresa configurada na ponte da loja: se a Corsani tiver mais de uma empresa ou filial no CH, as outras não entram. ${v0 ? `O CH tem títulos com vencimento a partir de ${fmtDate(v0)}: um título que venceu antes disso e foi pago depois não aparece.` : ''}</p></div></div>`;

    const dreL = (cls, lbl, val, expl) => `<tr class="${cls}"><th scope="row">${lbl}</th><td>${val}</td><td class="ex">${expl}</td></tr>`;
    const dre = cov.length ? `<table class="dre bl-dre"><tbody>
      ${dreL('main', 'Faturamento', brl0(T.fat), 'Tudo o que entrou no caixa da loja.')}
      ${dreL('', '(−) Custo da mercadoria vendida', '− ' + brl0(T.cmv), `Quanto custou o que foi vendido. Estimado pelo markup de ${NUM.format(cfg.markup)}%: cada R$ 100 vendidos custaram cerca de ${brl0(10000 / (1 + mk))}.`)}
      ${dreL('sub', '= Lucro bruto', brl0(T.lb), `O que sobra da venda depois de pagar a mercadoria (${pct(margem)} da venda).`)}
      ${vc.imp ? dreL('', '(−) Imposto sobre a venda', '− ' + brl0(T.imposto), `${pct(vc.imp)} das vendas (DAS/Simples), informado nos ajustes. Os pagamentos desses impostos no CH (${brl0(T.impPago)}) não entram de novo nas despesas.`) : ''}
      ${vc.card ? dreL('', '(−) Taxas de cartão', '− ' + brl0(T.cartao), `${pct(vc.card)} das vendas, descontados pela maquininha.`) : ''}
      ${dreL('', vc.imp ? '(−) Despesas fixas pagas' : '(−) Despesas pagas', '− ' + brl0(T.despFixa), vc.imp ? 'Contas pagas no CH que não são mercadoria nem imposto sobre a venda: salários, encargos, aluguel, energia, etc.' : 'Contas pagas no CH que não são compra de mercadoria: salários, impostos, aluguel, energia, etc.')}
      ${extra ? dreL('', '(−) Despesas fora do CH', '− ' + brl0(T.extra), `Despesas informadas no painel que não passam pelo CH (${brl0(extra)} por mês).`) : ''}
      ${dreL('res', '= Resultado estimado', sg(T.res), T.res >= 0 ? 'Quanto a empresa ganhou no período.' : 'Quanto a empresa perdeu no período.')}
      ${dreL('pctr', 'Margem líquida', pct(T.res / (T.fat || 1)), 'De cada R$ 100 vendidos, quanto virou resultado.')}
    </tbody></table>
    <h3 class="bl-h3">Se o markup real for outro</h3>
    <p class="muted">O custo da mercadoria não vem do CH: é calculado pelo markup. A tabela mostra o resultado do mesmo período com outros markups${mkPadrao ? '. <b>O markup de 80% ainda é o padrão do painel e não foi confirmado.</b>' : '.'}</p>
    <table class="dre bl-mini bl-sens"><thead><tr><th>Markup</th><th>Custo da mercadoria</th><th>Resultado</th><th>Margem</th></tr></thead><tbody>${[...new Set([30, 40, 50, 60, 80, Number(cfg.markup)])].sort((a, b) => a - b).map((x) => { const cm = T.fat / (1 + x / 100), rs = T.fat - cm - T.imposto - T.cartao - T.despFixa - T.extra; return `<tr${x === Number(cfg.markup) ? ' class="cur"' : ''}><th scope="row">${NUM.format(x)}%${x === Number(cfg.markup) ? ' <small>(usado)</small>' : ''}</th><td>${brl0(cm)}</td><td>${sg(rs)}</td><td>${pct(rs / (T.fat || 1))}</td></tr>`; }).join('')}</tbody></table>
    <p class="muted">Para comparar: as compras de mercadoria pagas no período somaram ${brl0(T.merc)}, ou ${pct(T.merc / (T.fat || 1))} do faturamento${T.merc ? ` (equivale a um markup de ${NUM.format(Math.round((T.fat / T.merc - 1) * 100))}% se todo o estoque comprado tivesse sido vendido)` : ''}. Compras de estoque da abertura deixam essa conta menos precisa.</p>` : '<p class="muted">Ainda não há títulos do CH para este ano.</p>';

    const sec = (titulo, hint, html) => `<section class="pano-sec bl-sec"><div class="sec-h"><h2>${titulo}</h2>${hint ? `<span class="hint">${hint}</span>` : ''}</div>${html}</section>`;
    const kpi = (lbl, val, sub, cls = '') => `<article class="kpi ${cls}"><span class="lbl">${lbl}</span><span class="val">${val}</span><span class="sub">${sub}</span></article>`;

    box.innerHTML = `
      <div class="kpis bl-kpis">
        ${kpi(`Faturamento ${Y}`, brl0(fatY), temPY ? deltaHtml(fatY, fatPY, String(PY)) : abriu ? `desde a abertura, em ${fmtDate(abertura)}` : `${NUM.format(dias)} dias de venda`, 'hero')}
        ${kpi('Contas pagas', cov.length ? brl0(T.pago + T.extra) : '—', cov.length ? `de ${covTxt}` : 'sem dados do CH')}
        ${kpi('Entrou − saiu', cov.length ? `${T.caixa < 0 ? '− ' : '+ '}${brl0(Math.abs(T.caixa))}` : '—', cov.length ? `de ${covTxt} · sem estimativa` : 'sem dados do CH', cov.length ? (T.caixa < 0 ? 'neg' : 'pos') : '')}
        ${kpi('Resultado estimado', cov.length ? `${T.res < 0 ? '− ' : ''}${brl0(Math.abs(T.res))}` : '—', cov.length ? `margem de ${pct(T.res / (T.fat || 1))}` : 'sem dados do CH', cov.length ? (T.res < 0 ? 'neg' : 'pos') : '')}
      </div>

      ${sec('Em poucas palavras', 'Verde: bom · amarelo: atenção · vermelho: precisa de ação', `<ul class="bl-pts card">${pts.join('')}</ul>`)}

      ${cov.length ? sec('Entrou × saiu', `De ${covTxt} · números reais, sem estimativa`, entrouSaiu) : ''}

      ${sec('Faturamento mês a mês', `${temPY ? `Barra azul: ${Y} · barra clara: ${PY}` : `Faturamento de cada mês`}${mon.some((m) => m.parcial) ? ' · * mês incompleto (abertura ou em andamento)' : ''}`, `<div class="card"><div class="bl-cols">${cols}</div></div>`)}

      ${sec('Tabela do ano', 'Saldo de caixa = entradas − contas pagas. Resultado = depois do custo da mercadoria e das despesas.', `<div class="card"><div class="dre-wrap"><table class="dre bl-tbl"><thead><tr><th></th><th>Faturamento</th>${temPY ? `<th>vs. ${PY}</th>` : ''}<th>Dias de venda</th><th>Média por dia</th>${temMeta ? '<th>Meta</th>' : ''}<th>Contas pagas</th><th>Saldo de caixa</th><th>Resultado</th></tr></thead><tbody>${linhas}${totRow}</tbody></table></div>${cov.length && cov.length < act.length ? `<p class="muted">Contas pagas e resultado só aparecem de ${covTxt}: o CH só guarda os títulos a partir de ${fmtDate(v0)}.</p>` : ''}</div>`)}

      ${sec('Como a loja vendeu', '', `<div class="grid2">
        <article class="card"><div class="card-h"><h2>Formas de pagamento</h2><span class="hint">Quanto entrou por cada forma</span></div>${semForma ? '<p class="muted">As entradas foram importadas da planilha de caixa sem a forma de pagamento (Pix, cartão, dinheiro…). Para ter este quadro, lance a forma de pagamento em cada entrada.</p>' : '<div class="hbars" id="bl-formas"></div>'}</article>
        <article class="card"><div class="card-h"><h2>Dias da semana</h2><span class="hint">Média vendida em cada dia</span></div><div class="hbars" id="bl-semana"></div></article>
        <article class="card"><div class="card-h"><h2>Trimestres</h2><span class="hint">${temPY ? `Comparado com ${PY}` : 'Faturamento de cada trimestre'}</span></div><table class="dre bl-mini"><tbody>${tri.filter((q) => q.ativo).map((q) => `<tr><th scope="row">${q.n}</th><td>${brl0(q.v)}</td>${temPY ? `<td>${dl(q.v, q.py)}</td>` : ''}</tr>`).join('')}</tbody></table></article>
        <article class="card"><div class="card-h"><h2>5 melhores dias</h2><span class="hint">Maiores entradas do ano</span></div><table class="dre bl-mini"><tbody>${topDias.map(([d, x]) => `<tr><th scope="row">${esc(cap(F_LONG.format(s2d(d))))}</th><td>${brl0(x)}</td></tr>`).join('')}</tbody></table></article>
      </div>`)}

      ${sec('Resultado do período', cov.length ? `De ${covTxt} · meses com dados de contas pagas no CH` : '', `<div class="card"><div class="dre-wrap">${dre}</div></div>`)}

      ${cov.length ? sec('Para onde foi o dinheiro', `Contas pagas de ${covTxt}`, `<div class="grid2">
        <article class="card"><div class="card-h"><h2>Despesas por tipo</h2><span class="hint">Plano de contas do CH, sem a mercadoria</span></div><div class="hbars" id="bl-planos"></div></article>
        <article class="card"><div class="card-h"><h2>Maiores pagamentos</h2><span class="hint">Por fornecedor ou credor</span></div><div class="hbars" id="bl-cred"></div></article>
        <article class="card span2"><div class="card-h"><h2>Pontualidade e ponto de equilíbrio</h2></div><div class="bl-facts">
          <div><span class="lbl">Baixado até o vencimento</span><b>${vp ? pct(1 - vl / vp) : '—'}</b><small>do valor pago, pela data de baixa no CH</small></div>
          <div><span class="lbl">Até 5 dias depois</span><b>${vp ? pct(ate5 / vp) : '—'}</b><small>${late.length ? `atraso médio de ${NUM.format(Math.round(atrasoMedio))} dias nas ${plural(late.length, 'conta')} com atraso` : 'nenhuma conta com atraso'}</small></div>
          <div><span class="lbl">Despesas fixas por mês</span><b>${despMes ? brl0(despMes) : '—'}</b><small>média dos meses completos${extra ? ', com as de fora do CH' : ''}</small></div>
          <div><span class="lbl">Ponto de equilíbrio</span><b>${pe ? brl0(pe) : '—'}</b><small>venda mínima por mês · margem de contribuição de ${pct(mc)}</small></div>
        </div></article>
      </div>`) : ''}

      ${atual && rows.length ? sec(`Como a empresa chega em ${Y + 1}`, 'Contas em aberto no CH hoje', `<div class="grid2">
        <article class="card"><div class="bl-facts one">
          <div><span class="lbl">Contas vencidas hoje</span><b class="${vencidas.length ? 'neg' : 'pos'}">${vencidas.length ? brl0(apSum(vencidas)) : 'Nenhuma'}</b><small>${vencidas.length ? plural(vencidas.length, 'título') + ' em atraso' : 'tudo em dia'}</small></div>
          <div><span class="lbl">Já assumido para ${Y + 1}</span><b>${brl0(proxTot)}</b><small>títulos que vencem no ano que vem</small></div>
          <div><span class="lbl">Vence em janeiro</span><b>${brl0(prox[0].v)}</b><small>${mediaMes ? `${pct(prox[0].v / mediaMes)} de um mês médio de vendas` : ''}</small></div>
        </div></article>
        <article class="card"><div class="card-h"><h2>Compromissos de ${Y + 1}</h2><span class="hint">Por mês de vencimento</span></div><div class="hbars" id="bl-prox"></div></article>
      </div>`) : ''}

      ${cov.length ? sec('Conferência dos pagamentos', 'Para bater com o relatório do CH antes de apresentar', conferencia) : ''}

      ${sec('Como os números foram calculados', '', `<div class="card bl-notes"><ul>
        <li><b>Faturamento</b> é a soma das entradas de caixa lançadas no painel, por dia e por forma de pagamento.${abriu ? ` A loja abriu em ${fmtDate(abertura)} (primeiro lançamento); antes disso não há movimento.` : ''}${temPY ? '' : ' Não há comparação com o ano anterior porque não existem dados dele.'}</li>
        <li><b>Média por mês</b>${cheios.length && cheios.length < act.length ? ' considera só os meses completos: o mês de abertura e o mês em andamento ficam de fora para não puxar a média para baixo.' : ' considera os meses com movimento.'}</li>
        <li><b>Contas pagas</b> vêm do CH (contas a pagar), pela data de pagamento. ${v0 ? `O CH tem títulos a partir de ${fmtDate(v0)}; antes disso o balanço mostra só as vendas.` : 'Ainda não há títulos do CH.'}</li>
        <li><b>Custo da mercadoria</b> é uma estimativa pelo markup de ${NUM.format(cfg.markup)}%, porque o painel não tem o custo real de cada venda. O resultado é <b>gerencial</b>: serve para decisão, não substitui o balanço contábil.</li>
        <li><b>Mercadoria × despesa</b> segue os planos de contas marcados em Contas a pagar → Ajustes da análise.</li>
        <li><b>Ponto de equilíbrio</b> = despesas fixas do mês ÷ margem de contribuição. Margem de contribuição = margem bruta (${pct(margem)}) − imposto sobre a venda (${pct(vc.imp)}) − taxa de cartão (${pct(vc.card)}) = <b>${pct(mc)}</b>.${vc.imp ? ' Os pagamentos de imposto sobre a venda no CH saem das despesas fixas para não contar duas vezes.' : ''}</li>
      </ul></div>`)}`;

    for (const el of $$('[data-h]', box)) el.style.height = el.dataset.h + '%';
    $('.bl-cols:not(.es)', box).style.gridTemplateColumns = `repeat(${mon.length}, 1fr)`;
    const csvB = $('#bl-csv', box); if (csvB) csvB.onclick = () => BAL.csv();
    const esEl = $('.bl-cols.es', box); if (esEl) esEl.style.gridTemplateColumns = `repeat(${cov.length}, 1fr)`;
    const bars = (id, list, fmt, total) => { const el = $('#' + id, box); if (!el) return; list.forEach((x, i) => { x.top = i === 0 && list.length > 1; x.tip = `<small>${esc(x.n)}</small><b>${brl(x.v)}</b>${total ? `<small>${pct(x.v / total)} do total</small>` : ''}`; }); hbars(el, list, fmt); };
    bars('bl-formas', formas, (x) => `${brl0(x.v)}<small>${pct(x.v / fatY)}</small>`, fatY);
    bars('bl-semana', semana.map((x) => ({ ...x })), (x) => brl0(x.v));
    const topN = (list, n) => (list.length > n ? [...list.slice(0, n), { n: `Outros (${list.length - n})`, v: list.slice(n).reduce((a, x) => a + x.v, 0) }] : list);
    bars('bl-planos', topN(planos, 9), (x) => `${brl0(x.v)}<small>${pct(x.v / (T.desp || 1))}</small>`, T.desp);
    bars('bl-cred', credores.slice(0, 10), (x) => `${brl0(x.v)}<small>${pct(x.v / (T.pago || 1))}</small>`, T.pago);
    bars('bl-prox', prox.filter((x) => x.v).map((x) => ({ n: cap(F_MONTH.format(s2d(x.k))), v: x.v })), (x) => brl0(x.v), proxTot);
  }

  boot();
})();
