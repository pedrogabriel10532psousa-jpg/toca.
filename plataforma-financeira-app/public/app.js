'use strict';
/* toca. — frontend standalone (sem frameworks). Teu dinheiro mora aqui. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (v) => BRL.format(v || 0);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CATEGORY_META = {
  'Alimentação': ['utensils', '#e07856'], 'Transporte': ['car', '#6f8fa3'], 'Moradia': ['building', '#9a8ab5'],
  'Contas e serviços': ['bill', '#d9b44a'], 'Lazer': ['gamepad', '#c46a8a'], 'Estudos': ['book', '#5da88a'],
  'Saúde': ['heart', '#d96c5f'], 'Compras': ['bag', '#7f9c6a'], 'Assinaturas': ['repeat', '#8a7ca8'],
  'Renda': ['briefcase', '#2fbf71'], 'Outros': ['dots', '#9c968a'],
};
const DONUT_COLORS = ['#e07856', '#6f8fa3', '#9a8ab5', '#5da88a', '#c46a8a', '#d9b44a', '#7f9c6a', '#d96c5f', '#8a7ca8', '#2fbf71', '#9c968a'];

const state = {
  accounts: [], transactions: [], chat: [], goals: [], limits: [], commitments: [], nicoMemory: null, notifSettings: null, agents: null,
  categories: Object.keys(CATEGORY_META), txLimit: 80,
  month: new Date().toISOString().slice(0, 7), selectedDay: null,
  metric: 'gastos', period: '12', typeFilter: 'tudo', categoryFilter: 'Todas as categorias',
  search: '', aiConfigured: false,
};
const monthOf = (d) => d.slice(0, 7);
const addMonths = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthName = (month) => new Date(month + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const ico = (n, cls = 'ico') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Algo deu errado.'); e.status = res.status; e.data = data; throw e; }
  return data;
}
/* ditado via Groq Whisper pelo servidor (chave nunca vai ao frontend) */
async function transcribeBlob(blob) {
  let res;
  try {
    res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'audio/webm' },
      body: blob,
    });
  } catch (err) { const e = new Error('rede'); e.code = 'NETWORK'; throw e; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Não consegui transcrever agora.'); e.status = res.status; throw e; }
  return String(data.text || '').trim();
}
let toastTimer;
function toast(msg, nicoState) {
  const el = $('#toast');
  el.innerHTML = (nicoState ? `<span class="toast-nico" aria-hidden="true">${nicoSvg(nicoState)}</span>` : '')
    + '<span>' + esc(msg) + '</span>';
  el.hidden = false;
  el.classList.remove('toast-in'); void el.offsetWidth; el.classList.add('toast-in');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 3400);
}
function countUp(el, value, format = fmt) {
  if (reducedMotion) { el.textContent = format(value); return; }
  const from = Number(el.dataset.value || 0); el.dataset.value = value;
  cancelAnimationFrame(el._countRaf); // troca rápida de mês não empilha ticks
  const start = performance.now(), dur = 650;
  const tick = (now) => {
    const p = Math.min(1, (now - start) / dur), eased = 1 - Math.pow(1 - p, 3);
    el.textContent = format(from + (value - from) * eased);
    if (p < 1) el._countRaf = requestAnimationFrame(tick);
  };
  el._countRaf = requestAnimationFrame(tick);
}

/* ---------- cálculos no cliente (espelham o servidor) ---------- */
let summaryCache = null; // memo só durante o renderAll (series+donut+calendário reusam)
function summary(month) {
  if (summaryCache && summaryCache.has(month)) return summaryCache.get(month);
  let entradas = 0, gastos = 0; const porCategoria = {};
  for (const t of state.transactions) {
    if (monthOf(t.date) !== month || t.type === 'transferencia') continue;
    if (t.type === 'entrada') entradas += t.amount;
    else { gastos += t.amount; porCategoria[t.category] = (porCategoria[t.category] || 0) + t.amount; }
  }
  const out = { entradas, gastos, sobra: entradas - gastos, porCategoria };
  if (summaryCache) summaryCache.set(month, out);
  return out;
}
function series() {
  const monthsWithData = [...new Set(state.transactions.map(t => monthOf(t.date)))].sort();
  let months;
  if (state.period === 'tudo' && monthsWithData.length) {
    months = []; let cur = monthsWithData[0];
    const last = monthsWithData[monthsWithData.length - 1] > state.month ? monthsWithData[monthsWithData.length - 1] : state.month;
    while (cur <= last && months.length < 60) { months.push(cur); cur = addMonths(cur, 1); }
  } else {
    const n = state.period === '6' ? 6 : 12;
    months = Array.from({ length: n }, (_, i) => addMonths(state.month, i - (n - 1)));
  }
  return months.map(m => ({ month: m, ...summary(m) }));
}

/* ---------- segmented Liquid Glass (spring + stretch) ---------- */
function segmented(container, items, value, onChange) {
  container.innerHTML = '<span class="seg-indicator"></span>' + items.map(i =>
    `<button type="button" class="seg-btn${i.value === value ? ' active' : ''}" data-value="${i.value}"
      role="radio" aria-checked="${i.value === value}">${i.label}</button>`).join('');
  container.setAttribute('role', 'radiogroup');
  const indicator = $('.seg-indicator', container);
  let pos = null, vel = 0, width = null, raf = null, current = value;
  const btnOf = (v) => $(`.seg-btn[data-value="${v}"]`, container);
  // pos = centro do indicador. A largura final é aplicada UMA vez e a
  // animação é só transform (translate + scaleX): nada de layout por frame.
  function place(btn, animate = true) {
    const targetW = btn.offsetWidth, targetC = btn.offsetLeft + targetW / 2;
    if (pos === null || !animate || reducedMotion) {
      cancelAnimationFrame(raf); raf = null;
      pos = targetC; width = targetW; vel = 0;
      indicator.style.width = width + 'px';
      indicator.style.transform = `translateX(${pos - width / 2}px)`;
      indicator.classList.remove('animating');
      return;
    }
    indicator.style.width = targetW + 'px';
    indicator.classList.add('animating');
    cancelAnimationFrame(raf);
    let last = performance.now();
    const step = (now) => {
      const frameDt = Math.min(0.05, (now - last) / 1000); last = now;
      let dt = frameDt;
      // substeps: a mola continua estável mesmo se o celular perder frames
      while (dt > 0) {
        const h = Math.min(dt, 1 / 240); dt -= h;
        vel += (-380 * (pos - targetC) - 33 * vel) * h; // quase crítica: overshoot mínimo
        pos += vel * h;
      }
      width += (targetW - width) * Math.min(1, frameDt * 14);
      const stretch = Math.min(6, Math.abs(vel) * 0.004); // líquido contido, sem salto lateral
      const w = width + stretch;
      indicator.style.transform = `translateX(${pos - w / 2}px) scaleX(${Math.max(.2, w / targetW)})`;
      if (Math.abs(pos - targetC) > 0.3 || Math.abs(vel) > 3) raf = requestAnimationFrame(step);
      else {
        raf = null; pos = targetC; width = targetW; vel = 0;
        indicator.style.transform = `translateX(${pos - width / 2}px)`;
        indicator.classList.remove('animating');
      }
    };
    raf = requestAnimationFrame(step);
  }
  let fadesRaf = null;
  function fades() {
    if (fadesRaf) return;
    fadesRaf = requestAnimationFrame(() => {
      fadesRaf = null;
      container.classList.toggle('fade-l', container.scrollLeft > 4);
      container.classList.toggle('fade-r', container.scrollLeft < container.scrollWidth - container.clientWidth - 4);
    });
  }
  function select(v, { focus = false, notify = true } = {}) {
    current = v;
    $$('.seg-btn', container).forEach(b => {
      b.classList.toggle('active', b.dataset.value === v);
      b.setAttribute('aria-checked', b.dataset.value === v);
    });
    const btn = btnOf(v);
    // rola só o trilho, e só se o item estiver cortado
    const viewL = container.scrollLeft, viewR = viewL + container.clientWidth;
    if (btn.offsetLeft < viewL + 4 || btn.offsetLeft + btn.offsetWidth > viewR - 4) {
      container.scrollTo({
        left: btn.offsetLeft - (container.clientWidth - btn.offsetWidth) / 2,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
    requestAnimationFrame(() => place(btn));
    if (focus) btn.focus();
    if (notify) onChange(v);
  }
  $$('.seg-btn', container).forEach((btn, idx) => {
    btn.addEventListener('click', () => { if (!container.dataset.dragged) select(btn.dataset.value); });
    btn.addEventListener('keydown', (e) => {
      const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (dir) { e.preventDefault(); const next = items[(idx + dir + items.length) % items.length]; select(next.value, { focus: true }); }
      if (e.key === 'Home') { e.preventDefault(); select(items[0].value, { focus: true }); }
      if (e.key === 'End') { e.preventDefault(); select(items[items.length - 1].value, { focus: true }); }
    });
  });
  // arrastar com o mouse (desktop) sem disparar clique ao soltar
  let drag = null;
  container.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    drag = { x: e.clientX, scroll: container.scrollLeft, moved: false };
    container.setPointerCapture(e.pointerId);
  });
  container.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 5) { drag.moved = true; container.dataset.dragged = '1'; }
    if (drag.moved) container.scrollLeft = drag.scroll - dx;
  });
  const endDrag = () => { if (drag?.moved) setTimeout(() => delete container.dataset.dragged, 60); drag = null; };
  container.addEventListener('pointerup', endDrag);
  container.addEventListener('pointercancel', endDrag);
  container.addEventListener('scroll', fades, { passive: true });
  requestAnimationFrame(() => { place(btnOf(current), false); fades(); });
  return { select: (v) => select(v, { notify: false }),
    refresh: () => { place(btnOf(current), !!raf); fades(); } };
}

/* ---------- dropdown Liquid Glass de categorias ----------
   O menu é renderizado em portal no <body> com position:fixed: dentro do
   card ele era recortado pelo overflow:hidden do ancestral (bug visto no
   aparelho: menu virado para cima, só o último item aparecia). */
const openDropdownClosers = new Set();
function categoryDropdown(container, value, onChange, { includeAll = true } = {}) {
  const options = [...(includeAll ? ['Todas as categorias'] : []), ...state.categories];
  let current = value, open = false, focused = options.indexOf(value);
  const icon = (cat) => {
    const [glyph, color] = cat === 'Todas as categorias' ? ['layers', '#86dcab'] : (CATEGORY_META[cat] || CATEGORY_META.Outros);
    return `<span class="cat-icon" style="--c:${color}" aria-hidden="true">${ico(glyph)}</span>`;
  };
  container.classList.add('dropdown');
  container.innerHTML = `<button type="button" class="dropdown-btn" aria-haspopup="listbox" aria-expanded="false">
      ${icon(current)}<span>${esc(current)}</span><span class="chev">${ico('chev-d')}</span></button>`;
  const btn = $('.dropdown-btn', container);
  let menu = null;
  function position() {
    if (!menu) return;
    const rect = btn.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight, gap = 8, margin = 12;
    const width = Math.min(280, vw - margin * 2);
    menu.style.width = width + 'px';
    menu.style.maxHeight = '420px';
    const desired = Math.min(420, menu.scrollHeight || 420);
    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    // para baixo se couber (ou houver espaço útil); para cima só se for melhor de verdade
    const up = spaceBelow < Math.min(desired, 220) && spaceAbove > spaceBelow;
    const height = Math.max(96, Math.min(desired, up ? spaceAbove : spaceBelow));
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const top = up ? Math.max(margin, rect.top - gap - height) : rect.bottom + gap;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.style.bottom = 'auto'; // portal fixed: sem bottom herdado da classe .up
    menu.style.maxHeight = height + 'px';
    menu.dataset.placement = up ? 'up' : 'down';
    menu.classList.toggle('up', up);
    const originX = Math.max(12, Math.min(width - 12, rect.left + rect.width / 2 - left));
    menu.style.transformOrigin = `${originX}px ${up ? '100%' : '0%'}`;
  }
  function onScroll(e) { if (menu && (!(e.target instanceof Node) || !menu.contains(e.target))) close(); }
  function onResize() { close(); }
  function onDocKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(true); } }
  function close(refocus = false) {
    if (!open) return;
    open = false; btn.setAttribute('aria-expanded', 'false'); container.classList.remove('open');
    menu?.remove(); menu = null;
    openDropdownClosers.delete(close);
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onDocKey, true);
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onResize);
    if (refocus) btn.focus();
  }
  function outside(e) { if (!container.contains(e.target) && !(menu && menu.contains(e.target))) close(); }
  function paintFocus() {
    const items = $$('.dropdown-item', menu);
    items.forEach((el, i) => el.classList.toggle('focused', i === focused));
    const el = items[focused];
    if (el && menu) { // rola só o menu, nunca a página (senão o scroll fecharia)
      if (el.offsetTop < menu.scrollTop) menu.scrollTop = el.offsetTop;
      else if (el.offsetTop + el.offsetHeight > menu.scrollTop + menu.clientHeight)
        menu.scrollTop = el.offsetTop + el.offsetHeight - menu.clientHeight;
    }
  }
  function choose(cat) {
    current = cat; focused = options.indexOf(cat);
    btn.innerHTML = `${icon(cat)}<span>${esc(cat)}</span><span class="chev">${ico('chev-d')}</span>`;
    close(true); onChange(cat);
  }
  function openMenu() {
    // fecha qualquer outro dropdown aberto (ex.: prévia de importação)
    [...openDropdownClosers].forEach(fn => fn());
    open = true; btn.setAttribute('aria-expanded', 'true'); container.classList.add('open');
    focused = Math.max(0, options.indexOf(current));
    menu = document.createElement('div');
    menu.className = 'dropdown-menu dropdown-portal'; menu.setAttribute('role', 'listbox');
    menu.innerHTML = options.map(cat => `<button type="button" class="dropdown-item${cat === current ? ' selected' : ''}"
      role="option" aria-selected="${cat === current}" data-cat="${esc(cat)}">${icon(cat)}${esc(cat)}<span class="check">${ico('check')}</span></button>`).join('');
    document.body.appendChild(menu); // portal: fora de qualquer card com overflow
    position();
    $$('.dropdown-item', menu).forEach((el, i) => {
      el.addEventListener('click', () => choose(el.dataset.cat));
      el.addEventListener('pointerenter', () => { focused = i; paintFocus(); });
    });
    paintFocus();
    openDropdownClosers.add(close);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', onDocKey, true);
    addEventListener('scroll', onScroll, true);
    addEventListener('resize', onResize);
  }
  btn.addEventListener('click', () => open ? close() : openMenu());
  btn.addEventListener('keydown', (e) => {
    if (!open && ['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openMenu(); return; }
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); focused = Math.min(options.length - 1, focused + 1); paintFocus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focused = Math.max(0, focused - 1); paintFocus(); }
    else if (e.key === 'Home') { e.preventDefault(); focused = 0; paintFocus(); }
    else if (e.key === 'End') { e.preventDefault(); focused = options.length - 1; paintFocus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(options[focused]); }
  });
  return { get value() { return current; }, close,
    set(cat) { current = cat; btn.innerHTML = `${icon(cat)}<span>${esc(cat)}</span><span class="chev">${ico('chev-d')}</span>`; } };
}

/* ---------- renderização ---------- */
const controls = {};
function renderChart() {
  const data = series();
  const metric = state.metric;
  const titles = { entradas: 'Entradas por mês', gastos: 'Gastos por mês', sobra: 'Sobra por mês' };
  $('#chartTitle').textContent = titles[metric];
  const cur = summary(state.month)[metric];
  const prev = summary(addMonths(state.month, -1))[metric];
  countUp($('#chartValue'), cur);
  const deltaEl = $('#chartDelta');
  if (prev) {
    const pct = ((cur - prev) / Math.abs(prev)) * 100;
    const good = metric === 'gastos' ? pct <= 0 : pct >= 0;
    deltaEl.textContent = `${pct >= 0 ? '↗' : '↘'} ${Math.abs(pct).toFixed(1).replace('.', ',')}% vs mês anterior`;
    deltaEl.className = 'badge ' + (good ? 'good' : 'bad');
  } else deltaEl.textContent = '';
  const max = Math.max(1, ...data.map(d => Math.abs(d[metric])));
  $('#barChart').innerHTML = data.map(d => {
    const h = Math.max(3, Math.abs(d[metric]) / max * 100);
    const label = new Date(d.month + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    return `<div class="bar-col"><div class="bar metric-${metric}${d.month === state.month ? ' selected' : ''}" data-month="${d.month}"
      style="height:${h}%" title="${monthName(d.month)}: ${fmt(d[metric])}">
      <span class="bar-tip">${fmt(d[metric])}</span></div><span class="bar-label">${label}</span></div>`;
  }).join('');
  $$('#barChart .bar-col').forEach(col => col.addEventListener('click', () => {
    state.month = $('.bar', col).dataset.month; state.selectedDay = null; renderAll();
  }));
}
function renderCalendar() {
  $('#calendarTitle').textContent = monthName(state.month);
  const [y, m] = state.month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startOffset = (first.getUTCDay() + 6) % 7; // semana começa segunda
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = new Date().toISOString().slice(0, 10);
  const byDay = {};
  for (const t of state.transactions) {
    if (monthOf(t.date) !== state.month || t.type === 'transferencia') continue;
    byDay[t.date] = byDay[t.date] || { in: 0, out: 0 };
    if (t.type === 'entrada') byDay[t.date].in += t.amount; else byDay[t.date].out += t.amount;
  }
  let html = '';
  for (let i = 0; i < startOffset; i++) html += '<span></span>';
  for (let d = 1; d <= days; d++) {
    const date = `${state.month}-${String(d).padStart(2, '0')}`;
    const info = byDay[date];
    html += `<button type="button" class="cal-day${date === today ? ' today' : ''}${date === state.selectedDay ? ' selected' : ''}"
      data-date="${date}" aria-label="${d} de ${monthName(state.month)}">${d}
      ${info ? `<span class="dots">${info.in ? '<i class="dot-in"></i>' : ''}${info.out ? '<i class="dot-out"></i>' : ''}</span>` : ''}</button>`;
  }
  $('#calendar').innerHTML = html;
  $$('#calendar .cal-day').forEach(el => el.addEventListener('click', () => {
    state.selectedDay = state.selectedDay === el.dataset.date ? null : el.dataset.date;
    renderCalendar(); renderMovements();
  }));
  if (state.selectedDay) {
    const info = byDay[state.selectedDay] || { in: 0, out: 0 };
    $('#calendarFootLabel').textContent = 'Sobra de ' + new Date(state.selectedDay + 'T12:00:00').toLocaleDateString('pt-BR');
    countUp($('#calendarFootValue'), info.in - info.out);
  } else {
    $('#calendarFootLabel').textContent = 'Sobra do mês';
    countUp($('#calendarFootValue'), summary(state.month).sobra);
  }
}
function renderDonut() {
  const { porCategoria, gastos } = summary(state.month);
  const entries = Object.entries(porCategoria).sort((a, b) => b[1] - a[1]);
  countUp($('#donutTotal'), gastos, v => 'R$ ' + Math.round(v).toLocaleString('pt-BR'));
  const R = 62, C = 2 * Math.PI * R;
  let acc = 0;
  const arcs = entries.length ? entries.map(([cat, val], i) => {
    const frac = gastos ? val / gastos : 0;
    const dash = `${Math.max(0, frac * C - 3)} ${C}`;
    const offset = -acc * C; acc += frac;
    return `<circle cx="80" cy="80" r="${R}" fill="none" stroke="${DONUT_COLORS[i % DONUT_COLORS.length]}"
      stroke-width="17" stroke-linecap="round" stroke-dasharray="${dash}" stroke-dashoffset="${offset}">
      <title>${esc(cat)}: ${fmt(val)}</title></circle>`;
  }).join('') : `<circle cx="80" cy="80" r="${R}" fill="none" stroke="rgba(255,255,255,.10)" stroke-width="17"/>`;
  $('#donut').innerHTML = arcs;
  $('#donutLegend').innerHTML = entries.length ? entries.map(([cat, val], i) =>
    `<li><span class="cat-icon" style="--c:${DONUT_COLORS[i % DONUT_COLORS.length]};width:24px;height:24px;flex-basis:24px" aria-hidden="true">${ico((CATEGORY_META[cat]||CATEGORY_META.Outros)[0])}</span>${esc(cat)}<b>${fmt(val)}</b></li>`).join('')
    : '<li style="color:var(--muted)">Sem gastos neste mês ainda.</li>';
}
function renderAccounts() {
  const active = state.accounts.filter(a => !a.archived);
  const total = active.reduce((s, a) => s + a.balance, 0);
  countUp($('#totalBalance'), total);
  const positives = active.filter(a => a.balance > 0);
  const sumPos = positives.reduce((s, a) => s + a.balance, 0) || 1;
  $('#accountsBar').innerHTML = positives.map(a =>
    `<i style="width:${a.balance / sumPos * 100}%;background:linear-gradient(90deg,${a.color},${a.color}99)"></i>`).join('');
  $('#accountsList').innerHTML = state.accounts.length ? state.accounts.map(a => `
    <li style="${a.archived ? 'opacity:.45' : ''}">
      <span class="acc-dot" style="background:${a.color}"></span>
      <span class="acc-meta"><b>${esc(a.name)}</b><small>${esc([a.institution, a.type].filter(Boolean).join(' · ') || 'Conta')} · ${a.pluggyAccountId ? (a.pluggySyncEnabled === false ? 'Open Finance pausado' : 'Open Finance') : 'manual'}${a.archived ? ' · arquivada' : ''}</small></span>
      <b>${fmt(a.balance)}</b>
      <span class="tx-actions"><button data-edit-acc="${a.id}" aria-label="Editar conta">${ico('edit')}</button></span>
    </li>`).join('')
    : '<li style="color:var(--muted)">Nenhuma conta ainda. Cadastre a primeira com o saldo de hoje.</li>';
  $$('#accountsList [data-edit-acc]').forEach(b => b.addEventListener('click', () =>
    accountModal(state.accounts.find(a => a.id === b.dataset.editAcc))));
}
function renderInsights() {
  const s = summary(state.month), prev = summary(addMonths(state.month, -1));
  const out = [];
  if (!state.accounts.length) out.push(' Comece cadastrando sua primeira conta com o saldo de hoje — depois importe o extrato ou conte um gasto pro Nico.');
  else {
    const top = Object.entries(s.porCategoria).sort((a, b) => b[1] - a[1])[0];
    if (top) out.push(`Maior gasto do mês: <b>${esc(top[0])}</b> com ${fmt(top[1])}.`);
    if (prev.gastos && s.gastos > prev.gastos * 1.2) out.push(`Seus gastos estão ${Math.round((s.gastos / prev.gastos - 1) * 100)}% acima do mês passado.`);
    // possível duplicidade: mesmo valor+descrição em até 3 dias
    const seen = new Map(); let dup = null;
    for (const t of state.transactions.filter(t => t.type === 'gasto')) {
      const key = t.amount.toFixed(2) + '|' + t.description.toLowerCase();
      if (seen.has(key) && Math.abs(new Date(t.date) - new Date(seen.get(key))) <= 3 * 864e5) dup = t;
      seen.set(key, t.date);
    }
    if (dup) out.push(`Possível cobrança duplicada: <b>${esc(dup.description)}</b> de ${fmt(dup.amount)} apareceu duas vezes em poucos dias.`);
    const total = state.accounts.filter(a => !a.archived).reduce((x, a) => x + a.balance, 0);
    const [y, m] = state.month.split('-').map(Number);
    const diasRestantes = Math.max(1, new Date(Date.UTC(y, m, 0)).getUTCDate() - new Date().getUTCDate() + 1);
    if (total > 0) out.push(`Pra o saldo durar o mês: até <b>${fmt(total / diasRestantes)}/dia</b> nos próximos ${diasRestantes} dias.`);
  }
  const pendingC = pendingCommitmentsList();
  if (pendingC.length) {
    const proj = projectionClient();
    const nextC = pendingC[0];
    out.push(`Próximo compromisso: <b>${esc(nextC.description)}</b> (${nextC.kind === 'receber' ? 'a receber' : 'a pagar'} ${fmt(nextC.amount)}) em ${fmtDateBR(nextC.date)}. ` +
      `Se tudo cair como previsto, você fecha o mês com <b>${fmt(proj.projecao)}</b>.`);
  }
  if (state.nicoMemory && state.nicoMemory.planDraft)
    out.push(`Plano em andamento: separar <b>${fmt(state.nicoMemory.planDraft.total)}</b> de “${esc(state.nicoMemory.planDraft.description)}”. Fala “continuar o plano” pro Nico que ele retoma de onde parou.`);
  for (const l of state.limits || []) {
    const used = s.porCategoria[l.category] || 0;
    if (l.amount > 0 && used >= l.amount) out.push(`Limite de <b>${esc(l.category)}</b> estourado: ${fmt(used)} de ${fmt(l.amount)}.`);
    else if (l.amount > 0 && used >= l.amount * .8) out.push(`<b>${esc(l.category)}</b> já usou ${Math.round(used / l.amount * 100)}% do limite do mês.`);
  }
  const nextGoal = (state.goals || []).map(g => ({ g, m: goalMath(g) })).filter(x => x.m.remaining > 0)[0];
  if (nextGoal) out.push(`Meta <b>${esc(nextGoal.g.name)}</b>: ${Math.floor(nextGoal.m.pct)}% guardado` +
    (nextGoal.m.perDay != null && nextGoal.m.days > 0 ? ` — ${fmt(nextGoal.m.perDay)}/dia pra chegar no prazo.` : '.'));
  $('#insights').innerHTML = out.map(i => `<div class="insight">${i}</div>`).join('');
  $('#aiBadge').textContent = state.aiConfigured ? 'Nico · IA gratuita (Groq)' : 'Nico · comandos locais ativos';
}
function filteredTransactions() {
  return state.transactions
    .filter(t => monthOf(t.date) === state.month)
    .filter(t => !state.selectedDay || t.date === state.selectedDay)
    .filter(t => state.typeFilter === 'tudo' || t.type === state.typeFilter)
    .filter(t => state.categoryFilter === 'Todas as categorias' || t.category === state.categoryFilter)
    .filter(t => !state.search || t.description.toLowerCase().includes(state.search))
    .sort((a, b) => b.date.localeCompare(a.date));
}
function renderMovements() {
  const s = summary(state.month);
  $('#monthTotals').textContent = `${monthName(state.month)} · entrou ${fmt(s.entradas)} · saiu ${fmt(s.gastos)} · sobrou ${fmt(s.sobra)}` +
    (state.selectedDay ? ` · filtrando ${new Date(state.selectedDay + 'T12:00:00').toLocaleDateString('pt-BR')} (toque no dia de novo pra limpar)` : '');
  const accName = (id) => state.accounts.find(a => a.id === id)?.name || 'Conta removida';
  const list = filteredTransactions();
  const visible = list.slice(0, state.txLimit || 80);
  $('#txEmpty').hidden = list.length > 0;
  $('#txList').innerHTML = visible.map(t => {
    const [glyph, color] = CATEGORY_META[t.category] || CATEGORY_META.Outros;
    const sign = t.type === 'entrada' ? '+' : t.type === 'gasto' ? '−' : '⇄';
    const cls = t.type === 'entrada' ? 'in' : t.type === 'gasto' ? 'out' : 'move';
    const sub = t.type === 'transferencia'
      ? `${accName(t.accountId)} → ${accName(t.toAccountId)}`
      : `${t.category} · ${accName(t.accountId)}`;
    return `<li class="tx">
      ${t.type !== 'transferencia' && brandLogo(t.description) ? brandLogo(t.description)
        : `<span class="cat-icon" style="--c:${color}" aria-hidden="true">${ico(t.type === 'transferencia' ? 'swap' : glyph)}</span>`}
      <span class="tx-meta"><b>${esc(t.description || t.category)}</b>
        <small>${new Date(t.date + 'T12:00:00').toLocaleDateString('pt-BR')} · ${esc(sub)}</small></span>
      <span class="tx-amount ${cls}">${sign} ${fmt(t.amount)}</span>
      <span class="tx-actions">
        <button data-edit-tx="${t.id}" aria-label="Editar lançamento">${ico('edit')}</button>
        <button data-del-tx="${t.id}" aria-label="Excluir lançamento">${ico('trash')}</button>
      </span></li>`;
  }).join('');
  if (list.length > visible.length) {
    const more = document.createElement('button');
    more.className = 'btn ghost show-more'; more.type = 'button';
    more.textContent = `Mostrar mais (${list.length - visible.length} restantes)`;
    more.addEventListener('click', () => { state.txLimit += 80; renderMovements(); });
    $('#txList').appendChild(more);
  }
  $$('#txList [data-edit-tx]').forEach(b => b.addEventListener('click', () =>
    txModal(state.transactions.find(t => t.id === b.dataset.editTx))));
  $$('#txList [data-del-tx]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Excluir este lançamento?')) return;
    await api('/api/transactions/' + b.dataset.delTx, { method: 'DELETE' });
    toast('Lançamento excluído.'); await loadState();
  }));
}
function nicoSvg(stateName = 'normal') {
  return `<svg aria-hidden="true"><use href="#nico-${stateName}"/></svg>`;
}
function nicoRow(innerHtml, stateName = 'normal') {
  return `<div class="chat-row"><span class="chat-avatar" aria-hidden="true">${nicoSvg(stateName)}</span>${innerHtml}</div>`;
}
function scrollChat() {
  const sc = $('#nicoScroll');
  if (sc) sc.scrollTop = sc.scrollHeight;
}
function renderChat() {
  // cartões interativos pendentes (plano/ações) sobrevivem ao recarregar o estado
  // 1.4.9: cartões interativos ficam ONDE estavam na conversa. Antes eram
  // recolados no fim a cada render, então cartão de agente já tratado
  // "voltava" depois de cada mensagem nova, como se fosse pendente.
  const logEl = $('#chatLog');
  const keep = $$('#chatLog .actions-card, #chatLog #planCard, #chatLog .agent-chat-row')
    .map(el => ({ el, index: [...logEl.children].indexOf(el) }));
  keep.forEach(({ el }) => el.remove());
  $('#chatLog').innerHTML = state.chat.length ? state.chat.map(m => m.role === 'user'
    ? `<div class="chat-msg user">${esc(m.content)}</div>`
    : nicoRow(`<div class="chat-msg assistant">${esc(m.content)}</div>`)).join('')
    : `<div class="chat-empty"><span class="chat-avatar" aria-hidden="true">${nicoSvg('normal')}</span>
       <span><b>Oi, eu sou o Nico.</b> Moro aqui na toca e fico de olho nas tuas contas.
       Fala do teu jeito: “vou receber 200 dia 5 e quero organizar”, “gastei 18 no lanche”, ou só conversa que eu opino e simulo contigo.</span></div>`;
  keep.forEach(({ el, index }) => {
    const ref = logEl.children[Math.min(index, logEl.children.length)] || null;
    logEl.insertBefore(el, ref);
  });
  scrollChat();
}
function renderAll() {
  summaryCache = new Map();
  try {
    renderChart(); renderCalendar(); renderDonut(); renderAccounts(); renderCommitments(); renderGoals(); renderAgents(); renderInsights(); renderMovements(); syncNativeSummary();
  } finally { summaryCache = null; }
}
async function loadState() {
  const data = await api('/api/state');
  Object.assign(state, data);
  if (!planDraft && state.nicoMemory && state.nicoMemory.planDraft)
    planDraft = state.nicoMemory.planDraft;
  renderAll(); renderChat(); renderSuggestionChips();
  scheduleAgentScan(); // agentes: ao abrir/importar/sincronizar/lançar (debounce)
  if (bootLoaded) processPendingAfterUnlock();
}

/* ---------- modais e formulários ---------- */
function openModal(html) {
  $('#modalContent').innerHTML = html;
  /* título vai para o cabeçalho flex, ao lado do X (nunca embaixo dele) */
  const title = $('#modalTitle'); title.innerHTML = '';
  const h2 = $('#modalContent > h2'); if (h2) title.appendChild(h2);
  $('#modalBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  document.body.classList.add('modal-open');
  bindMoneyInputs($('#modalContent')); // máscara de dinheiro nos modais (como no APK)
  const sheet = $('.modal');
  sheet.style.transform = '';
  sheet.classList.remove('sheet-in'); void sheet.offsetWidth; sheet.classList.add('sheet-in');
}
function closeModal() { $('#modalBackdrop').hidden = true; $('#modalContent').innerHTML = ''; $('#modalTitle').innerHTML = ''; document.body.style.overflow = '';
  document.body.classList.remove('modal-open'); }
window.__closeModalIfOpen = () => {
  if (openDropdownClosers.size) { [...openDropdownClosers].forEach(fn => fn()); return true; }
  if ($('#modalBackdrop').hidden) return false;
  closeModal(); return true;
};
$('#modalClose').addEventListener('click', closeModal);
/* folha arrastável: puxar pelo grab handle para baixo fecha com spring */
(() => {
  const sheet = $('.modal'); let drag = null;
  sheet.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.sheet-grab')) return;
    drag = { y: e.clientY, dy: 0 };
    sheet.classList.add('dragging');
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.dy = Math.max(0, e.clientY - drag.y);
    sheet.style.transform = `translateY(${drag.dy}px) scale(${1 - Math.min(.04, drag.dy / 4000)})`;
  });
  const end = () => {
    if (!drag) return;
    const shouldClose = drag.dy > 90; drag = null;
    sheet.classList.remove('dragging');
    if (shouldClose) { sheet.style.transform = ''; closeModal(); }
    else sheet.style.transform = ''; // volta com a transição spring do CSS
  };
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
})();
$('#modalBackdrop').addEventListener('pointerdown', (e) => { if (e.target === e.currentTarget) closeModal(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
/* ---------- máscara de dinheiro estilo banco (centavos, direita p/ esquerda) ---------- */
function parseMoneyToCents(v) {
  if (typeof v === 'number') return Math.round(Math.abs(v) * 100);
  let s = String(v ?? '').trim().replace(/R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return 0;
  const neg = s.startsWith('-') || s.startsWith('−');
  s = s.replace(/^[−-]/, '');
  let centsInt;
  if (s.includes(',')) {
    const [i, d = ''] = s.split(',');
    centsInt = Number(i.replace(/\D/g, '') || 0) * 100 + Number((d.replace(/\D/g, '') + '00').slice(0, 2));
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    centsInt = Number(s.replace(/\./g, '')) * 100; // 1.234 = milhar
  } else if (s.includes('.')) {
    const [i, d = ''] = s.split('.');
    centsInt = Number(i.replace(/\D/g, '') || 0) * 100 + Number((d.replace(/\D/g, '') + '00').slice(0, 2));
  } else {
    centsInt = Number(s.replace(/\D/g, '') || 0) * 100; // "50" = R$ 50,00 ao colar
  }
  return neg ? -centsInt : centsInt;
}
const parseMoney = (v) => parseMoneyToCents(v) / 100;
function formatCentsBR(centsInt) {
  const neg = centsInt < 0, abs = Math.abs(Math.trunc(centsInt));
  const int = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '−' : '') + int + ',' + String(abs % 100).padStart(2, '0');
}
const moneyInput = (name, label, value = '', opts = {}) => {
  const centsInt = value === '' || value == null ? 0 : Math.round(Number(value) * 100);
  return `<div class="field money-field"><label for="money-${name}">${label}</label>
  <div class="money-wrap${opts.small ? ' small' : ''}"><span class="money-prefix" aria-hidden="true">R$</span>
  <input id="money-${name}" class="money-input" name="${name}" type="text" inputmode="numeric"
    autocomplete="off" enterkeyhint="done" value="${formatCentsBR(centsInt)}"
    data-cents="${centsInt}" aria-label="${label}: ${fmt(centsInt / 100)}" ${opts.required === false ? '' : 'required'}></div></div>`;
};
function bindMoneyInput(input) {
  if (!input || input.dataset.moneyBound) return;
  input.dataset.moneyBound = '1';
  const MAX_DIGITS = 11; // até 999.999.999,99
  const render = () => {
    const c = Number(input.dataset.cents || 0);
    input.value = formatCentsBR(c);
    input.setAttribute('aria-label', (input.getAttribute('aria-label') || 'Valor').split(':')[0] + ': ' + fmt(c / 100));
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {}
  };
  input.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      const sign = Number(input.dataset.cents || 0) < 0 ? -1 : 1;
      let digits = String(Math.abs(Number(input.dataset.cents || 0)));
      if (digits === '0') digits = '';
      if (digits.length >= MAX_DIGITS) return;
      input.dataset.cents = sign * Number(digits + e.key);
      render(); input.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      const sign = Number(input.dataset.cents || 0) < 0 ? -1 : 1;
      const digits = String(Math.abs(Number(input.dataset.cents || 0))).slice(0, -1);
      input.dataset.cents = sign * Number(digits || 0);
      render(); input.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (!['Tab', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
    }
  });
  input.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    let c = parseMoneyToCents(text);
    const max = 10 ** MAX_DIGITS - 1;
    if (Math.abs(c) > max) c = Math.sign(c) * max;
    input.dataset.cents = c; render();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  input.addEventListener('focus', () => { try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {} });
  input.addEventListener('blur', render);
}
function bindMoneyInputs(root = document) { $$('input.money-input', root).forEach(bindMoneyInput); }
const moneyValue = (input) => Number(input?.dataset.cents || 0) / 100;

function accountModal(acc = null) {
  openModal(`<h2>${acc ? 'Editar conta' : 'Nova conta'}</h2>
  <form id="accForm">
    <div class="field"><label>Nome</label><input name="name" placeholder="Ex.: Inter, Nubank, Carteira" value="${esc(acc?.name || '')}" required></div>
    <div class="field-row">
      <div class="field"><label>Instituição</label><input name="institution" value="${esc(acc?.institution || '')}"></div>
      <div class="field"><label>Tipo</label><input name="type" placeholder="Conta, poupança…" value="${esc(acc?.type || 'Conta')}"></div>
    </div>
    <div class="field-row">
      ${moneyInput('initialBalance', 'Saldo inicial', acc?.initialBalance)}
      <div class="field"><label>Cor</label><input name="color" type="color" value="${acc?.color || '#2fbf71'}" style="height:46px;padding:4px"></div>
    </div>
    ${acc ? `<label style="display:flex;gap:8px;align-items:center;color:var(--muted)"><input type="checkbox" name="archived" ${acc.archived ? 'checked' : ''}> Arquivada</label>` : ''}
    <div class="form-actions">
      ${acc ? '<button type="button" class="btn ghost" id="delAcc">Excluir</button>' : ''}
      <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
      <button class="btn primary" type="submit">Salvar</button>
    </div>
  </form>`);
  $('#accForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { name: f.get('name'), institution: f.get('institution'), type: f.get('type'),
      color: f.get('color'), initialBalance: parseMoney(f.get('initialBalance')), archived: f.get('archived') === 'on' };
    try {
      await api(acc ? '/api/accounts/' + acc.id : '/api/accounts',
        { method: acc ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      closeModal(); toast('Conta salva.'); await loadState();
    } catch (err) { toast(err.message); }
  });
  $('#delAcc')?.addEventListener('click', async () => {
    if (!confirm('Excluir esta conta?')) return;
    try { await api('/api/accounts/' + acc.id, { method: 'DELETE' }); closeModal(); toast('Conta excluída.'); await loadState(); }
    catch (err) { toast(err.message); }
  });
}

function txModal(tx = null, preset = null) {
  if (!state.accounts.filter(a => !a.archived).length) { toast('Cadastre uma conta primeiro.'); accountModal(); return; }
  const d = tx || preset || {};
  const today = new Date().toISOString().slice(0, 10);
  const accOptions = (sel) => state.accounts.filter(a => !a.archived || a.id === sel)
    .map(a => `<option value="${a.id}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  openModal(`<h2>${tx ? 'Editar lançamento' : 'Novo lançamento'}</h2>
  <form id="txForm">
    <div class="field"><label>Tipo</label><div id="txTypeSeg" class="segmented"></div></div>
    <div class="field-row">
      ${moneyInput('amount', 'Valor', d.amount)}
      <div class="field"><label>Data</label><input name="date" type="date" value="${d.date || today}" required></div>
    </div>
    <div class="field"><label>Descrição</label><input name="description" placeholder="Ex.: mercado, salário, Pix…" value="${esc(d.description || '')}"></div>
    <div class="field-row">
      <div class="field"><label>Categoria</label><div id="txCatDropdown"></div></div>
      <div class="field"><label>Conta</label><select name="accountId">${accOptions(d.accountId)}</select></div>
    </div>
    <div class="field" id="toAccField" hidden><label>Para a conta</label><select name="toAccountId">${accOptions(d.toAccountId)}</select></div>
    <div class="form-actions">
      <button type="button" class="btn" id="txCancel">Cancelar</button>
      <button class="btn primary" type="submit">Salvar</button>
    </div>
  </form>`);
  let type = d.type || 'gasto';
  const cat = categoryDropdown($('#txCatDropdown'), d.category || 'Outros', () => {}, { includeAll: false });
  const syncType = () => { $('#toAccField').hidden = type !== 'transferencia'; };
  segmented($('#txTypeSeg'), [
    { value: 'gasto', label: 'Gasto' }, { value: 'entrada', label: 'Entrada' }, { value: 'transferencia', label: 'Transferência' },
  ], type, (v) => { type = v; syncType(); });
  syncType();
  $('#txCancel').addEventListener('click', closeModal);
  $('#txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { type, amount: parseMoney(f.get('amount')), date: f.get('date'),
      description: f.get('description'), category: cat.value, accountId: f.get('accountId'),
      toAccountId: type === 'transferencia' ? f.get('toAccountId') : null };
    try {
      await api(tx ? '/api/transactions/' + tx.id : '/api/transactions',
        { method: tx ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      closeModal(); toast('Lançamento salvo.'); await loadState();
    } catch (err) { toast(err.message); }
  });
}

/* ---------- importação de extrato (PDF/CSV/OFX) ---------- */
/* ---------- categorização local (1.3.3): histórico + estabelecimentos + operação ----------
   O motor antigo tinha ~10 regex genéricas: descrições do Mercado Pago/Inter/Nubank
   ("Pix enviado - Nome", "Pagamento ...", nomes de pessoas/lojas) caíam quase todas
   em "Outros", e o botão de IA só mandava os 60 primeiros itens (e dependia da chave).
   Agora: normaliza, aprende com o histórico do Pedro, reconhece estabelecimentos
   brasileiros e usa a operação só quando ela diz algo honesto. Pessoa física sem
   contexto continua "Outros" — sem chute. */
const catNorm = (s) => String(s || '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' e ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
const CAT_STOP = new Set(['pix','ted','doc','pagamento','pagamentos','compra','compras','transferencia','transferencias',
  'enviado','enviada','recebido','recebida','efetuado','efetuada','debito','credito','cartao','conta','valor',
  'ref','referencia','id','codigo','cod','banco','agencia','para','de','do','da','dos','das','e','em','no','na',
  'online','digital','ltda','me','eireli','sa','s','a','com','br','www','http','https']);
function merchantKey(desc) {
  let d = ' ' + catNorm(desc) + ' ';
  d = d.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, ' ')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, ' ')
    .replace(/\b\d{6,}\b/g, ' ')
    .replace(/\b(mp|pag|picpay|stone|rede|cielo|getnet|sumup|pagseguro|mercado pago|mercadopago)\s*\*?\s*/g, ' ');
  const prefixes = [
    /^\s*(pix|ted|doc|transferencia|pagamento|compra|debito automatico|debito|credito)\s+(enviado|enviada|recebido|recebida|efetuado|efetuada|realizado|realizada|programado|programada)?\s*/,
    /^\s*(pagamento|compra|debito|credito)\s+(de|do|da|no|na|via|com)\s+/,
    /^\s*(pix|ted|doc)\s+(de|para)\s+/,
  ];
  for (let i = 0; i < 3; i++) for (const re of prefixes) d = d.replace(re, ' ');
  const states = new Set(['ac','al','ap','am','ba','ce','df','es','go','ma','mt','ms','mg','pa','pb','pr','pe','pi','rj','rn','rs','ro','rr','sc','sp','se','to']);
  let tokens = d.split(' ').filter(Boolean);
  if (tokens.length > 2 && states.has(tokens[tokens.length - 1])) tokens = tokens.slice(0, -1);
  tokens = tokens.filter(t => !CAT_STOP.has(t) && !/^\d+$/.test(t));
  return tokens.slice(0, 5).join(' ');
}
function categoryFromHistory(desc, type, history, excludeId) {
  const key = merchantKey(desc), full = catNorm(desc);
  if (!key && !full) return null;
  const votes = new Map();
  const addVote = (cat, weight) => votes.set(cat, (votes.get(cat) || 0) + weight);
  for (const t of (history || [])) {
    if (!t || t.id === excludeId || !t.category || t.category === 'Outros') continue;
    if (type && t.type && t.type !== type) continue;
    const tKey = merchantKey(t.description), tFull = catNorm(t.description);
    if (full && tFull === full) addVote(t.category, 4);
    else if (key && tKey === key) addVote(t.category, 3);
    else if (key && tKey) {
      const a = new Set(key.split(' ')), b = new Set(tKey.split(' '));
      const common = [...a].filter(x => b.has(x) && x.length >= 4);
      const overlap = common.length / Math.max(1, Math.min(a.size, b.size));
      if ((common.length >= 2 && overlap >= 0.66) || (common.length === 1 && common[0].length >= 6 && (a.size === 1 || b.size === 1)))
        addVote(t.category, 1.5);
    }
  }
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const [category, score] = ranked[0];
  const second = ranked[1] ? ranked[1][1] : 0;
  if (score < 1.5 || score <= second) return null;
  return { category, confidence: score >= 3 ? 'alta' : 'media', source: 'historico',
    reason: 'Você já categorizou descrições parecidas assim.' };
}
/* [categoria, confiança, regex sobre texto normalizado sem acento] — específico antes do genérico */
const CATEGORY_RULES = [
  ['Renda', 'alta', /\b(salario|folha de pagamento|proventos|beneficio inss|inss|aposentadoria|pensao|pe de meia|bolsa familia|auxilio brasil|seguro desemprego|decimo terceiro|13 salario|ferias|rescisao|rendimento|rendimentos|juros recebidos|dividendo|dividendos|cashback|reembolso|estorno|devolucao|credito de salario)\b/],
  ['Assinaturas', 'alta', /\b(netflix|spotify|youtube premium|youtube music|amazon prime|prime video|disney|hbo|max com|globoplay|paramount|apple com bill|icloud|google one|google play|microsoft 365|office 365|adobe|chatgpt|openai|canva|notion|dropbox|deezer|tidal|crunchyroll|twitch|assinatura|mensalidade (netflix|spotify|youtube|amazon|disney|globoplay))\b/],
  ['Alimentação', 'alta', /\b(ifood|rappi|uber eats|ze delivery|mcdonalds|mcdonald|mc donalds|mc donald|burger king|bk brasil|subway|kfc|habibs|giraffas|outback|spoleto|china in box|dominos|pizza hut|little caesars|starbucks|cacau show|kopenhagen|assai|atacadao|carrefour|pao de acucar|extra hiper|big bompreco|bompreco|gbarbosa|mateus supermercado|super nosso|verdemar|mambo|st marche|hirota|sonda supermercado|dia supermercado|tenda atacado|roldao|fort atacadista|komprao|bistek|angeloni|giassi|koch|condor|muffato|savegnago|paguemenos supermercado|epa supermercado|bh supermercado|supernosso)\b/],
  ['Transporte', 'alta', /\b(uber|99app|99 app|99pop|99 tecnologia|indrive|cabify|shell|ipiranga|petrobras|br distribuidora|ale combustiveis|vibra energia|posto de gasolina|auto posto|sem parar|conectcar|veloe|estapar|indigo estacionamento|multipark|metro|metropolitano|cptm|supervia|bilhete unico|cartao bom|riocard|cartao otimo|transporte coletivo|passagem (aerea|onibus)|latam|gol linhas|azul linhas|decolar|clickbus|rodoviaria)\b/],
  ['Saúde', 'alta', /\b(drogasil|droga raia|raia drogasil|pague menos|drogaria|farmacia|panvel|ultrafarma|drogaria sao paulo|drogaria araujo|araujo drogaria|unimed|amil|hapvida|bradesco saude|sulamerica saude|notredame|intermedica|prevent senior|odontoprev|clinica|hospital|laboratorio|fleury|dasa|hermes pardini|smart fit|bluefit|bodytech|academia|wellhub|gympass|totalpass)\b/],
  ['Estudos', 'alta', /\b(udemy|alura|coursera|descomplica|gran cursos|estrategia concursos|qconcursos|duolingo|open english|wizard|ccaa|cultura inglesa|fisk|kumon|escola|colegio|faculdade|universidade|mensalidade escolar|material escolar|livraria|amazon kindle|kindle unlimited|curso de|curso online|pos graduacao|mba)\b/],
  ['Moradia', 'alta', /\b(aluguel|condominio|imobiliaria|quintoandar|loft|zap imoveis|iptu|financiamento imobiliario|prestacao do imovel|seguro residencial|porto seguro residencial)\b/],
  ['Contas e serviços', 'alta', /\b(enel|cpfl|equatorial|energisa|neoenergia|celpe|coelba|light servicos|cemig|copel|celesc|eletrobras|sabesp|cedae|copasa|sanepar|cagece|embasa|compesa|caesb|vivo|claro|tim brasil|oi movel|net servicos|sky|algar|oi fibra|internet fibra|recarga de celular|recarga celular|credito celular|pagamento de boleto|boleto bancario|conta de luz|conta de agua|conta de energia|fatura de energia|darf|das mei|simples nacional|ipva|licenciamento|detran|tarifa bancaria|tarifa|taxa de servico|anuidade|juros|multa|iof|seguro auto|seguro de vida|porto seguro|azul seguros|tokio marine|mapfre|liberty seguros|allianz)\b/],
  ['Lazer', 'alta', /\b(steam|playstation|xbox|nintendo|epic games|riot games|garena|free fire|roblox|minecraft|cinemark|kinoplex|uci cinemas|cinesystem|ingresso com|sympla|eventim|ticketmaster|bilheteria|show|teatro|museu|parque aquatico|beto carrero|hopihari|bar e restaurante|boteco|cervejaria|adega|vinicola)\b/],
  ['Compras', 'alta', /\b(mercado livre|mercadolivre|shopee|amazon|magalu|magazine luiza|americanas|casas bahia|ponto frio|extra com|submarino|shein|aliexpress|alibaba|temu|renner|riachuelo|c e a|cea|hering|zara|nike|adidas|centauro|netshoes|decathlon|leroy merlin|telhanorte|c e c|tok stok|tokstok|mobly|madeira madeira|petz|cobasi|petlove|beleza na web|epoca cosmeticos|sephora|o boticario|boticario|natura|avon|eudora|kalunga|papelaria|multilaser|kabum|pichau|terabyte|dell|lenovo|apple store|samsung|motorola|xiaomi)\b/],
  ['Alimentação', 'media', /\b(supermercado|hipermercado|mercadinho|mercado|atacarejo|padaria|panificadora|confeitaria|restaurante|lanchonete|pizzaria|hamburgueria|esfiharia|marmita|delivery|acai|sorveteria|cafeteria|cafe|bar|boteco|churrascaria|temakeria|sushi|pastelaria|rotisseria|hortifruti|sacolao|feira|acougue|peixaria)\b/],
  ['Transporte', 'media', /\b(combustivel|gasolina|etanol|diesel|posto|estacionamento|pedagio|onibus|passagem|taxi|mototaxi|oficina|mecanica|borracharia|autopecas|pneus|lavagem de carro|aluguel de carro|localiza|movida|unidas)\b/],
  ['Saúde', 'media', /\b(dentista|medico|consulta|exame|terapia|psicologo|fisioterapia|otica|veterinario|pet shop|racao|medicamento|remedio)\b/],
  ['Estudos', 'media', /\b(curso|aula|livro|apostila|treinamento|workshop|palestra|congresso|certificacao)\b/],
  ['Moradia', 'media', /\b(reforma|construcao|material de construcao|moveis|eletrodomestico|geladeira|fogao|maquina de lavar|ar condicionado|diarista|faxina|encanador|eletricista|chaveiro)\b/],
  ['Contas e serviços', 'media', /\b(energia|eletrica|agua|esgoto|internet|telefone|celular|assinatura de internet|plano de celular|conta de telefone|boleto|fatura|prestacao|financiamento|emprestimo|consorcio|cartao de credito|pagamento fatura)\b/],
  ['Lazer', 'media', /\b(cinema|jogo|jogos|game|games|viagem|hotel|pousada|airbnb|booking|hoteis com|turismo|passeio|ingresso|festa|aniversario)\b/],
  ['Compras', 'media', /\b(loja|lojas|shopping|roupa|roupas|calcado|calcados|tenis|vestuario|cosmetico|perfume|eletronico|celular novo|notebook|computador|presente)\b/],
];
function categorizeDescription(desc, type, opts = {}) {
  const raw = String(desc || '');
  const d = catNorm(raw);
  const key = merchantKey(raw);
  const history = opts.history !== undefined ? opts.history
    : (typeof state !== 'undefined' && Array.isArray(state.transactions) ? state.transactions : []);
  const fromHistory = categoryFromHistory(raw, type, history, opts.excludeId);
  if (fromHistory) return { ...fromHistory, key };
  if (type === 'transferencia')
    return { category: 'Outros', confidence: 'baixa', source: 'operacao', reason: 'Transferência entre contas não entra em categoria de gasto.', key };
  if (/\b(saque|retirada) (no |em )?(caixa|terminal|banco 24h)/.test(d) || /^saque\b/.test(d))
    return { category: 'Outros', confidence: 'baixa', source: 'operacao', reason: 'Saque em dinheiro — categoria depende de onde você gastou.', key };
  for (const [category, confidence, re] of CATEGORY_RULES) {
    if (!re.test(d) && !re.test(key)) continue;
    if (type === 'entrada' && category !== 'Renda' && !/\b(reembolso|estorno|devolucao|cashback|rendimento)\b/.test(d)) continue;
    if (type === 'gasto' && category === 'Renda' && !/\b(tarifa|taxa|juros|multa)\b/.test(d)) continue;
    return { category, confidence, source: 'regra', reason: 'Reconhecido pela descrição.', key };
  }
  const operation = (category, reason) => ({ category, confidence: 'media', source: 'operacao', reason, key });
  if (type === 'entrada') {
    if (/\b(pix|transferencia|ted|doc|deposito) (recebido|recebida|de)\b/.test(d) && /\b(ltda|eireli|empresa|comercio|servicos|tecnologia|consultoria|folha|pagadora)\b/.test(d))
      return operation('Renda', 'Recebimento de empresa — confira se é renda.');
    if (/\bliberacao de dinheiro\b/.test(d))
      return operation('Renda', 'Liberação de saldo do Mercado Pago — confira.');
    return { category: 'Outros', confidence: 'baixa', source: 'sem-contexto',
      reason: 'Recebimento sem contexto suficiente para afirmar que é renda.', key };
  }
  if (/\b(recarga|credito) (de )?(celular|telefone)\b/.test(d)) return operation('Contas e serviços', 'Recarga de celular.');
  if (/\b(pagamento|pagto) (de )?(boleto|conta|fatura|titulo|convenio)\b/.test(d) || /\bboleto\b/.test(d))
    return operation('Contas e serviços', 'Pagamento de boleto/conta.');
  if (/\b(tarifa|taxa|juros|multa|anuidade|iof)\b/.test(d)) return operation('Contas e serviços', 'Tarifa/taxa do banco.');
  if (/\b(debito automatico|conta automatica)\b/.test(d)) return operation('Contas e serviços', 'Débito automático de conta/serviço.');
  return { category: 'Outros', confidence: 'baixa', source: 'sem-contexto',
    reason: 'Sem estabelecimento ou operação reconhecível — revise.', key };
}
const guessCategory = (desc, type) => categorizeDescription(desc, type).category;

/* ---------- logo da empresa nos lançamentos conhecidos (1.4.4) ----------
   Camada de exibição derivada da descrição: não altera categoria nem dado
   salvo. Prioridade: empresa do serviço antes do processador
   ("GOOGLE *Crunchyroll" → Crunchyroll; "GOOGLE PLAY" genérico → Google Play;
   "MP*IFOOD" → iFood). Marcas desenhadas localmente em SVG simplificado
   (símbolo/inicial na cor da marca), sem imagem externa — leve e offline. */
const BRANDS = [
  ['Crunchyroll', /\bcrunchyroll\b/, '#f47521', '<circle cx="12" cy="12" r="10" fill="#f47521"/><path d="M5.2 9.6c2.3-2.5 5.2-3.7 8.5-3.5-1.7 1-2.8 2.5-3.5 4.3-1.8-1.1-3.5-1.3-5-.8Z" fill="#fff"/><circle cx="13.6" cy="14.1" r="3.5" fill="#fff"/><circle cx="13.6" cy="14.1" r="1.7" fill="#f47521"/>'],
  ['Netflix', /\bnetflix\b/, '#e50914', '<path d="M7 3v18l3.2-1.1V8.4L14 21l3-1V3h-3.2v11.4L10.2 3Z" fill="#e50914"/>'],
  ['Spotify', /\bspotify\b/, '#1db954', '<circle cx="12" cy="12" r="10" fill="#1db954"/><path d="M7.2 9.6c3.2-1 6.8-.8 9.6.7M7.8 12.6c2.7-.8 5.6-.6 8 .7M8.4 15.4c2.2-.6 4.5-.4 6.4.6" stroke="#101613" stroke-width="1.9" fill="none" stroke-linecap="round"/>'],
  ['YouTube', /\byoutube\b/, '#ff0033', '<rect x="2.5" y="5.5" width="19" height="13" rx="4" fill="#ff0033"/><path d="M10.2 9.2v5.6l5-2.8z" fill="#fff"/>'],
  ['Prime Video', /\b(prime video|amazon prime video)\b/, '#00a8e1', '<rect x="2.5" y="5.5" width="19" height="13" rx="4" fill="#00a8e1"/><path d="M10.2 9.2v5.6l5-2.8z" fill="#fff"/>'],
  ['Disney+', /\b(disney|disneyplus)\b/, '#113ccf', '<circle cx="12" cy="12" r="10" fill="#113ccf"/><path d="M4.5 8.5a9 9 0 0 1 15 0" stroke="#7dd3fc" stroke-width="1.8" fill="none" stroke-linecap="round"/><text x="12" y="17.5" text-anchor="middle" font-size="11" font-weight="800" fill="#fff" font-family="inherit">D+</text>'],
  ['Max', /\b(hbo max|hbomax|max com|hbo)\b/, '#5822b4', 'max'],
  ['Globoplay', /\bgloboplay\b/, '#fb0234', 'g'],
  ['Paramount+', /\bparamount\b/, '#0064ff', 'P+'],
  ['Deezer', /\bdeezer\b/, '#a238ff', 'd'],
  ['Twitch', /\btwitch\b/, '#9146ff', 'T'],
  ['ChatGPT', /\b(chatgpt|openai)\b/, '#10a37f', '◎'],
  ['Canva', /\bcanva\b/, '#00c4cc', 'C'],
  ['Notion', /\bnotion\b/, '#f2f0e9', 'N', '#101613'],
  ['Adobe', /\badobe\b/, '#ed1c24', 'A'],
  ['Duolingo', /\bduolingo\b/, '#58cc02', 'D'],
  ['iFood', /\bifood\b/, '#ea1d2c', '<rect x="3" y="3" width="18" height="18" rx="5.5" fill="#ea1d2c"/><circle cx="12" cy="7.6" r="1.7" fill="#fff"/><path d="M10.4 11h3.2l-.7 6.4h-1.8z" fill="#fff"/>'],
  ['Rappi', /\brappi\b/, '#ff441f', 'R'],
  ['Uber Eats', /\buber eats\b/, '#06c167', 'UE'],
  ['Uber', /\buber\b/, '#f2f0e9', 'Uber', '#101613'],
  ['99', /\b(99app|99 app|99pop|99 pop|99 tecnologia|99 corridas)\b/, '#ffcc00', '99', '#101613'],
  ['Steam', /\b(steam|steampowered)\b/, '#2a475e', '<circle cx="12" cy="12" r="10" fill="#2a475e"/><circle cx="15.5" cy="8.5" r="3" fill="none" stroke="#fff" stroke-width="2"/><circle cx="8" cy="16.5" r="2.4" fill="#fff"/><path d="m9.8 14.8 3.4-3.4" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>'],
  ['PlayStation', /\b(playstation|psn|sony interactive)\b/, '#0070d1', '<path d="M8.5 4 12 10H5z" fill="#2ecc71"/><circle cx="17" cy="7.5" r="2.6" fill="none" stroke="#e74c3c" stroke-width="1.8"/><path d="m5 15 4 4M9 15l-4 4" stroke="#3498db" stroke-width="1.8" stroke-linecap="round"/><rect x="14.6" y="14.6" width="4.8" height="4.8" fill="none" stroke="#f39c9c" stroke-width="1.8"/>'],
  ['Xbox', /\bxbox\b/, '#107c10', '<circle cx="12" cy="12" r="10" fill="#107c10"/><path d="M6.5 6.5c2 3.4 3.8 5.2 5.5 5.5 1.7-.3 3.5-2.1 5.5-5.5M6.8 17.8c1.8-2.6 3.5-4.2 5.2-4.6 1.7.4 3.4 2 5.2 4.6" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>'],
  ['Nintendo', /\bnintendo\b/, '#e60012', 'N'],
  ['Epic Games', /\bepic games\b/, '#f2f0e9', 'E', '#101613'],
  ['Mercado Livre', /\b(mercado livre|mercadolivre)\b/, '#ffe600', 'ML', '#2d3277'],
  ['Shopee', /\bshopee\b/, '#ee4d2d', 'S'],
  ['Magalu', /\b(magalu|magazine luiza)\b/, '#0086ff', 'M'],
  ['Amazon', /\bamazon\b/, '#ff9900', '<text x="12" y="14.5" text-anchor="middle" font-size="13" font-weight="800" fill="#f2f0e9" font-family="inherit">a</text><path d="M4 16.8c4.6 3 11.4 3 15.8-1.1" stroke="#ff9900" stroke-width="2" fill="none" stroke-linecap="round"/><path d="m17.6 13.9 2.6 1.6-2.9 1" fill="none" stroke="#ff9900" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'],
  ['Shein', /\bshein\b/, '#f2f0e9', 'S', '#101613'],
  ['AliExpress', /\baliexpress\b/, '#e62e04', 'Ali'],
  ['Americanas', /\bamericanas\b/, '#e60014', 'A'],
  ['Casas Bahia', /\bcasas bahia\b/, '#0033a0', 'CB'],
  ['Renner', /\brenner\b/, '#e30613', 'R'],
  ['Riachuelo', /\briachuelo\b/, '#f2f0e9', 'R', '#101613'],
  ['Nike', /\bnike\b/, '#f2f0e9', '<path d="M3 15.5C8 17.5 15 15 21 6.5 16.5 13.5 9.5 16 4.8 13.8 3.6 14.2 3 14.8 3 15.5Z" fill="#f2f0e9"/>'],
  ['Adidas', /\badidas\b/, '#f2f0e9', '<path d="M5 18 8.5 10l2.4 8zM10.8 18 14.3 7l2.4 11zM16.6 18 19 12.5l1.6 5.5z" fill="#f2f0e9"/>'],
  ['Centauro', /\bcentauro\b/, '#e30613', 'C'],
  ['Netshoes', /\bnetshoes\b/, '#7b2d8b', 'N'],
  ['Decathlon', /\bdecathlon\b/, '#0082c3', 'D'],
  ['Petz', /\bpetz\b/, '#00a8e1', 'P'],
  ['Cobasi', /\bcobasi\b/, '#f26522', 'C'],
  ['O Boticário', /\b(boticario|o boticario)\b/, '#00594f', 'B'],
  ['Natura', /\bnatura\b/, '#f26522', 'N'],
  ['KaBuM!', /\bkabum\b/, '#ff6600', 'K!'],
  ['Apple', /\b(apple com bill|apple store|apple|icloud)\b/, '#f2f0e9', '<path d="M16.7 12.9c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.9-1.6 0-3.1 1-4 2.4-1.7 2.9-.4 7.3 1.2 9.7.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.6-1-2.5-3.7ZM14.2 5.6c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.4-.6.7-1.2 1.9-1 3 1 .1 2.1-.6 2.8-1.4Z" fill="#f2f0e9"/>'],
  ['Google Play', /\b(google play|googleplay)\b/, '#00d2ff', '<path d="M6 3.5 12 12 6 20.5z" fill="#00d2ff"/><path d="M6 3.5 15 8.2 12 12z" fill="#00f076"/><path d="m15 8.2 4 3.8-4 3.8L12 12z" fill="#ffe900"/><path d="M6 20.5 12 12l3 3.8z" fill="#ff3a44"/>'],
  ['Google', /\b(google one|google)\b/, '#4285f4', '<path d="M20.5 12.2c0-.9-.1-1.6-.3-2.3H12v4.3h4.8a4.1 4.1 0 0 1-1.8 2.7v2.8h2.9c1.7-1.6 2.6-3.9 2.6-6.5Z" fill="#4285f4"/><path d="M12 21c2.4 0 4.5-.8 6-2.2l-2.9-2.3c-.8.6-1.9.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H3.9v2.3A9 9 0 0 0 12 21Z" fill="#34a853"/><path d="M6.9 13.6a5.4 5.4 0 0 1 0-3.2V8.1H3.9a9 9 0 0 0 0 7.8z" fill="#fbbc05"/><path d="M12 6.6c1.3 0 2.5.5 3.5 1.4l2.6-2.6A9 9 0 0 0 3.9 8.1l3 2.3C7.6 8.2 9.6 6.6 12 6.6Z" fill="#ea4335"/>'],
  ['Microsoft', /\b(microsoft|office 365|microsoft 365)\b/, '#00adef', '<rect x="4" y="4" width="7.5" height="7.5" fill="#f25022"/><rect x="12.5" y="4" width="7.5" height="7.5" fill="#7fba00"/><rect x="4" y="12.5" width="7.5" height="7.5" fill="#00adef"/><rect x="12.5" y="12.5" width="7.5" height="7.5" fill="#ffb900"/>'],
  ['Vivo', /\b(vivo movel|vivo fibra|telefonica vivo|vivo s a|vivo)\b/, '#660099', 'V'],
  ['Claro', /\b(claro movel|claro net|claro tv|claro s a|claro)\b/, '#e30613', '<circle cx="12" cy="12" r="9.5" fill="#e30613"/><path d="M8 15.5c2.8 1.8 6.4 1.6 9-1" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>'],
  ['TIM', /\b(tim brasil|tim movel|tim live|tim s a)\b/, '#003399', 'TIM'],
  ['Oi', /\b(oi movel|oi fibra|oi s a)\b/, '#ffcc00', 'oi', '#5b2d8e'],
  ['Enel', /\benel\b/, '#00a859', 'Enel'],
  ['Sabesp', /\bsabesp\b/, '#00a8e1', '<path d="M12 3.5c3 4.2 6 7.8 6 11a6 6 0 1 1-12 0c0-3.2 3-6.8 6-11Z" fill="#00a8e1"/><path d="M9.5 14.5a2.6 2.6 0 0 0 2.5 3" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round"/>'],
  ['CPFL', /\bcpfl\b/, '#f26522', 'CPFL'],
  ['Equatorial', /\bequatorial\b/, '#00a859', 'Eq'],
  ['Energisa', /\benergisa\b/, '#f26522', 'En'],
  ['Cemig', /\bcemig\b/, '#00a859', 'Ce'],
  ['Copel', /\bcopel\b/, '#00594f', 'Co'],
  ['Light', /\b(light servicos|light energia)\b/, '#f26522', 'L'],
  ['Sky', /\bsky\b/, '#e30613', 'sky'],
  ['Algar', /\balgar\b/, '#00a859', 'A'],
  ['Smart Fit', /\bsmart fit\b/, '#fdb913', 'SF', '#101613'],
  ['Unimed', /\bunimed\b/, '#00995d', 'U'],
  ['Hapvida', /\bhapvida\b/, '#f26522', 'H'],
  ['Amil', /\bamil\b/, '#00a8e1', 'A'],
  ['Drogasil', /\b(drogasil|droga raia|raia drogasil)\b/, '#e30613', 'D'],
  ['Pague Menos', /\bpague menos\b/, '#00594f', 'PM'],
  ['Panvel', /\bpanvel\b/, '#f26522', 'P'],
  ['Ultrafarma', /\bultrafarma\b/, '#e30613', 'U'],
  ["McDonald's", /\b(mcdonalds|mcdonald|mc donalds|mc donald)\b/, '#ffc72c', '<path d="M5 19V8.5c0-1.4 2-1.8 2.8-.6L12 14l4.2-6.1c.8-1.2 2.8-.8 2.8.6V19h-3.4v-7L12 17.5 8.4 12v7z" fill="#ffc72c"/>'],
  ['Burger King', /\b(burger king|bk brasil)\b/, '#d62300', 'BK'],
  ['Subway', /\bsubway\b/, '#008c15', 'S'],
  ['KFC', /\bkfc\b/, '#e4002b', 'KFC'],
  ["Habib's", /\bhabibs\b/, '#e30613', 'H'],
  ['Outback', /\boutback\b/, '#8a3324', 'O'],
  ['Starbucks', /\bstarbucks\b/, '#00704a', '★'],
  ['Assaí', /\bassai\b/, '#e30613', 'A'],
  ['Atacadão', /\batacadao\b/, '#f26522', 'A'],
  ['Carrefour', /\bcarrefour\b/, '#004e9e', 'C'],
  ['Pão de Açúcar', /\bpao de acucar\b/, '#00a859', 'PA'],
  ['Shell', /\bshell\b/, '#fbce07', '<path d="M12 3.5 19 7l-1.2 10.5H6.2L5 7z" fill="#fbce07"/><path d="M12 6.5 16.5 9 15.8 15H8.2L7.5 9z" fill="#dd1d21"/>'],
  ['Ipiranga', /\bipiranga\b/, '#003da5', 'I'],
  ['Petrobras', /\b(petrobras|br distribuidora|vibra energia)\b/, '#00a859', 'BR'],
  ['Sem Parar', /\bsem parar\b/, '#f26522', 'SP'],
  ['Estapar', /\bestapar\b/, '#003da5', 'E'],
  ['LATAM', /\blatam\b/, '#e30613', 'L'],
  ['GOL', /\b(gol linhas|voegol)\b/, '#f26522', 'GOL'],
  ['Azul', /\b(azul linhas|azul seguros|voeazul)\b/, '#003da5', 'A'],
  ['Airbnb', /\bairbnb\b/, '#ff5a5f', 'A'],
  ['Booking', /\bbooking\b/, '#003580', 'B'],
  ['Cinemark', /\bcinemark\b/, '#e30613', 'C'],
  ['Sympla', /\bsympla\b/, '#0098ff', 'S'],
  ['Eventim', /\beventim\b/, '#003da5', 'E'],
  ['Udemy', /\budemy\b/, '#a435f0', 'U'],
  ['Alura', /\balura\b/, '#167bf7', 'A'],
  ['Coursera', /\bcoursera\b/, '#0056d2', 'C'],
  ['Descomplica', /\bdescomplica\b/, '#00c853', 'D'],
  ['QuintoAndar', /\bquintoandar\b/, '#5063f0', 'Q'],
  ['Nubank', /\b(nubank|nu pagamentos|nu financeira)\b/, '#820ad1', 'nu'],
  ['Inter', /\b(banco inter|inter)\b/, '#ff7a00', 'in'],
  ['Itaú', /\bitau\b/, '#ec7000', 'itaú'],
  ['Bradesco', /\bbradesco\b/, '#cc092f', 'B'],
  ['Caixa', /\b(caixa economica|caixa tem)\b/, '#005ca9', 'X'],
  ['Banco do Brasil', /\bbanco do brasil\b/, '#fcfc30', 'BB', '#003da5'],
  ['Santander', /\bsantander\b/, '#ec0000', 'S'],
  ['C6 Bank', /\b(c6 bank|banco c6)\b/, '#f2f0e9', 'C6', '#101613'],
  ['BTG', /\b(btg pactual|btg)\b/, '#001e62', 'BTG'],
  ['PicPay', /\bpicpay\b/, '#21c25e', 'P'],
  ['PagBank', /\b(pagbank|pagseguro)\b/, '#00a859', 'Pag'],
  ['Stone', /\b(stone pagamentos|stone)\b/, '#00a868', 'S'],
  ['Cielo', /\bcielo\b/, '#00adef', 'C'],
  ['Rede', /\b(redecard|rede credenciadora)\b/, '#f26522', 'R'],
  ['Getnet', /\bgetnet\b/, '#e30613', 'G'],
  ['SumUp', /\bsumup\b/, '#00a8e1', 'S'],
  ['Mercado Pago', /\b(mercado pago|mercadopago)\b/, '#00b1ea', 'MP'],
  ['Pix', /\bpix\b/, '#32bcad', '<path d="M12 2.8 17.4 8.2a2.4 2.4 0 0 1 0 3.4L12 17l-5.4-5.4a2.4 2.4 0 0 1 0-3.4z" fill="none" stroke="#32bcad" stroke-width="2.1"/><path d="m12 7.4 2.8 2.8L12 13l-2.8-2.8z" fill="#32bcad"/><path d="M5 16.5 8.5 20M19 16.5 15.5 20" stroke="#32bcad" stroke-width="2.1" stroke-linecap="round"/>'],
];
function brandFor(desc) {
  const d = catNorm(desc);
  if (!d) return null;
  for (const [name, re, color, glyph, fg] of BRANDS)
    if (re.test(d)) return { name, color, glyph, fg: fg || '#fff' };
  return null;
}
function brandLogo(desc, cls = '') {
  const b = brandFor(desc);
  if (!b) return '';
  const inner = b.glyph.startsWith('<') ? b.glyph
    : `<circle cx="12" cy="12" r="10" fill="${b.color}"/><text x="12" y="12" dy=".36em" text-anchor="middle" font-size="${b.glyph.length <= 1 ? 12.5 : b.glyph.length === 2 ? 9.5 : 7.4}" font-weight="800" fill="${b.fg}" font-family="inherit">${esc(b.glyph)}</text>`;
  return `<span class="brand-logo ${cls}" role="img" aria-label="${esc(b.name)}" title="${esc(b.name)}"><svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg></span>`;
}

/* ---------- qualidade adaptativa de animação (1.4.4) ----------
   Aparelho fraco (poucos núcleos/memória, ou frames lentos medidos nas
   primeiras interações) entra no modo leve sozinho: sem backdrop-filter,
   sombras e animações decorativas reduzidas. Manual em Ajustes. */
const ANIM_MODE_KEY = 'pf_anim_mode', PERF_LITE_KEY = 'pf_perf_lite_auto';
function animMode() {
  try { const v = localStorage.getItem(ANIM_MODE_KEY); return ['auto', 'completa', 'leve'].includes(v) ? v : 'auto'; }
  catch (e) { return 'auto'; }
}
function deviceLooksWeak() {
  const cores = navigator.hardwareConcurrency || 0, mem = navigator.deviceMemory || 0;
  return (cores > 0 && cores <= 4) || (mem > 0 && mem <= 2);
}
function applyAnimMode() {
  const mode = animMode();
  let autoLite = false;
  try { autoLite = localStorage.getItem(PERF_LITE_KEY) === '1'; } catch (e) { /* sem storage */ }
  const lite = mode === 'leve' || (mode === 'auto' && (deviceLooksWeak() || autoLite));
  if (document.body) {
    document.body.classList.toggle('perf-lite', lite);
    document.body.dataset.animMode = mode;
  }
  return lite;
}
function setAnimMode(mode) {
  try { localStorage.setItem(ANIM_MODE_KEY, mode); } catch (e) { /* segue sem salvar */ }
  return applyAnimMode();
}
function sampleFrameQuality() {
  if (animMode() !== 'auto' || deviceLooksWeak() || reducedMotion) return;
  try { if (localStorage.getItem(PERF_LITE_KEY) === '1') return; } catch (e) { return; }
  const deltas = []; let last = 0, frames = 0;
  const started = performance.now();
  const tick = (now) => {
    if (last) deltas.push(now - last);
    last = now; frames++;
    if (frames < 100 && performance.now() - started < 6000) { requestAnimationFrame(tick); return; }
    if (deltas.length < 40) return;
    const sorted = [...deltas].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const slow = deltas.filter(d => d > 32).length / deltas.length;
    if (median > 24 || slow > 0.35) {
      try { localStorage.setItem(PERF_LITE_KEY, '1'); } catch (e) { /* ok */ }
      applyAnimMode();
    }
  };
  requestAnimationFrame(tick);
}
if (typeof document !== 'undefined') {
  applyAnimMode();
  document.addEventListener('visibilitychange', () => {
    if (document.body) document.body.classList.toggle('bg-paused', document.hidden);
  });
  if (document.readyState === 'complete') sampleFrameQuality();
  else window.addEventListener('load', sampleFrameQuality, { once: true });
}

function enrichImportCategories(items) {
  const groups = new Map();
  for (const it of items) {
    if (it.categorySource === 'extrato' && Object.keys(CATEGORY_META).includes(it.category) && it.category !== 'Outros') {
      it.merchantKey = merchantKey(it.description); continue;
    }
    const c = categorizeDescription(it.description, it.type);
    it.category = c.category; it.categoryConfidence = c.confidence;
    it.categorySource = c.source; it.categoryReason = c.reason; it.merchantKey = c.key;
    if (it.type === 'entrada' && it.category === 'Outros' && it.merchantKey) {
      const g = groups.get(it.merchantKey) || [];
      g.push(it); groups.set(it.merchantKey, g);
    }
  }
  // mesmo remetente várias vezes (ou em meses diferentes): sugere Renda, confiança média
  for (const group of groups.values()) {
    const months = new Set(group.map(i => String(i.date || '').slice(0, 7)));
    if (group.length >= 3 || (group.length >= 2 && months.size >= 2))
      for (const it of group) {
        it.category = 'Renda'; it.categoryConfidence = 'media'; it.categorySource = 'recorrencia';
        it.categoryReason = 'Mesmo remetente em vários recebimentos — confira se é renda.';
      }
  }
  return items;
}
function similarImportItems(items, index) {
  const base = items[index];
  if (!base) return [];
  const key = base.merchantKey || merchantKey(base.description);
  if (!key) return [index];
  return items.map((it, i) => ({ it, i }))
    .filter(({ it }) => (it.merchantKey || merchantKey(it.description)) === key)
    .map(({ i }) => i);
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
function mapCategoryLabel(label) {
  const d = catNorm(label);
  if (!d) return null;
  const exact = Object.keys(CATEGORY_META).find(c => catNorm(c) === d);
  if (exact) return exact;
  const aliases = [
    [/aliment|mercado|restaurante|delivery/, 'Alimentação'], [/transporte|veiculo|combustivel/, 'Transporte'],
    [/moradia|casa|aluguel/, 'Moradia'], [/contas|servicos|utilidades|telefone|internet/, 'Contas e serviços'],
    [/lazer|entretenimento|viagem/, 'Lazer'], [/estudo|educacao|curso/, 'Estudos'],
    [/saude|farmacia|medico/, 'Saúde'], [/compra|loja|vestuario/, 'Compras'],
    [/assinatura|streaming/, 'Assinaturas'], [/renda|salario|receita|entrada/, 'Renda'],
  ];
  for (const [re, cat] of aliases) if (re.test(d)) return cat;
  return null;
}

const MONTHS_PT = { jan: 1, janeiro: 1, fev: 2, fevereiro: 2, mar: 3, marco: 3, abr: 4, abril: 4,
  mai: 5, maio: 5, jun: 6, junho: 6, jul: 7, julho: 7, ago: 8, agosto: 8, set: 9, setembro: 9,
  out: 10, outubro: 10, nov: 11, novembro: 11, dez: 12, dezembro: 12 };
const isoDate = (y, m, d) => {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
function parseAmountBR(s) {
  if (s == null) return NaN;
  let v = String(s).trim().replace(/R\$|US\$|\$/gi, '').replace(/[\s\u00a0"]/g, '');
  const neg = /^\(.*\)$/.test(v) || /-$/.test(v);
  v = v.replace(/[()]/g, '').replace(/-$/, '').replace(/\s*[DC]$/i, '');
  const sign = v.startsWith('-') || neg ? -1 : 1;
  v = v.replace(/^[+-]/, '');
  if (!/^[\d.,]+$/.test(v)) return NaN;
  const lastComma = v.lastIndexOf(','), lastDot = v.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // o último separador é o decimal: 1.234,56 (BR) ou 1,234.56 (US)
    if (lastComma > lastDot) v = v.replace(/\./g, '').replace(',', '.');
    else v = v.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // 1,234 pode ser milhar US; 12,34 é decimal BR
    v = /^\d{1,3}(,\d{3})+$/.test(v) ? v.replace(/,/g, '') : v.replace(',', '.');
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(v)) {
    v = v.replace(/\./g, ''); // 1.234 = milhar BR sem centavos
  }
  const n = Number(v);
  return Number.isNaN(n) ? NaN : sign * n;
}
function parseDateBR(s, fallbackYear) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); if (m) return isoDate(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/); if (m) return isoDate(m[3], m[2], m[1]);
  m = s.match(/^(\d{4})(\d{2})(\d{2})/); if (m) return isoDate(m[1], m[2], m[3]); // OFX
  m = normText(s).match(/^(\d{1,2})(?:\s+de)?\s+([a-z]{3,9})\.?(?:\s+de)?\s+(\d{2,4})?/);
  if (m && MONTHS_PT[m[2]]) return isoDate(m[3] || fallbackYear || new Date().getFullYear(), MONTHS_PT[m[2]], m[1]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})(?:\s|$)/);
  if (m && fallbackYear) return isoDate(fallbackYear, m[2], m[1]);
  return null;
}
function decodeTextBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF)
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch (e) { return new TextDecoder('windows-1252').decode(bytes); } // extrato antigo em latin1
}
function detectImportKind(buffer, text) {
  const head = new TextDecoder('windows-1252').decode(new Uint8Array(buffer).subarray(0, 2048));
  if (head.includes('%PDF-')) return 'pdf';
  const t = text || decodeTextBuffer(buffer);
  if (/OFXHEADER|<OFX[\s>]|<STMTTRN>|<BANKTRANLIST>/i.test(t.slice(0, 8192))) return 'ofx';
  return 'csv';
}
/* diagnóstico seguro: máscara dígitos e nomes, mantém o formato da linha */
function maskDiagnosticLine(line) {
  const keep = new Set(('pix recebido enviado pagamento efetuado boleto cobranca transferencia compra debito credito ' +
    'saldo dia valor data lancamento descricao historico extrato conta corrente periodo total entrada saida ' +
    'de do da em no na por para com sem agencia banco inter nubank itau bradesco caixa mercado pago').split(' '));
  return String(line || '').slice(0, 180).replace(/\d/g, '#')
    .replace(/[A-Za-zÀ-ÖØ-öø-ÿ]{3,}/g, (w) =>
      keep.has(normText(w)) ? w : w.slice(0, 2) + '•••');
}
function importDiagnostic(kind, size, lines, extra) {
  const clean = (lines || []).map(l => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean);
  return { kind, size: size || 0, lineCount: clean.length,
    sample: clean.slice(0, 12).map(maskDiagnosticLine), ...(extra || {}) };
}
function diagnosticText(diag, fileName) {
  const kindName = { pdf: 'PDF', csv: 'CSV', ofx: 'OFX' }[diag.kind] || diag.kind;
  return ['Diagnóstico de importação — toca.',
    `Arquivo: ${fileName ? maskDiagnosticLine(fileName) : '(sem nome)'}`,
    `Formato detectado: ${kindName} · tamanho: ${Math.max(1, Math.round((diag.size || 0) / 1024))} KB · linhas de texto lidas: ${diag.lineCount}`,
    diag.note ? `Observação: ${diag.note}` : '',
    'Primeiras linhas (números e nomes mascarados):',
    ...(diag.sample.length ? diag.sample : ['(nenhuma linha de texto legível)']),
  ].filter(Boolean).join('\n');
}
/* CSV: registros respeitando aspas só quando abrem o campo (Inter usa aspas
   literais na descrição, sem escapar o campo inteiro) */
function splitCSVRecords(text, delim) {
  const records = []; let row = [], cur = '', quoted = false, fieldStart = true;
  const pushField = () => { row.push(cur.trim()); cur = ''; fieldStart = true; };
  const pushRow = () => { pushField(); if (row.some(c => c !== '')) records.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && fieldStart && cur === '') quoted = true;
    else if (ch === delim) pushField();
    else if (ch === '\n') pushRow();
    else if (ch !== '\r') { cur += ch; if (ch !== ' ' && ch !== '\t') fieldStart = false; }
  }
  if (cur !== '' || row.length) pushRow();
  return records;
}
function splitCSVLine(line, delim) { return splitCSVRecords(line, delim)[0] || []; }
const isBalanceDesc = (desc) =>
  /^(saldo|total|limite)\b/i.test(normText(desc).trim()) ||
  /saldo (anterior|do dia|final|inicial|disponivel|bloqueado|total)/i.test(normText(desc));
function parseCSV(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];
  // escolhe o delimitador pelo cabeçalho mais convincente, não pela contagem bruta
  let best = null;
  for (const delim of [';', '\t', ',', '|']) {
    const records = splitCSVRecords(clean, delim);
    let score = 0, headerAt = -1;
    for (let i = 0; i < Math.min(records.length, 30); i++) {
      const cols = records[i].map(h => normText(h));
      const hasDate = cols.some(h => /(^|\b)(data|date|dia)(\b|$)/.test(h));
      const hasVal = cols.some(h => /valor|amount|montante|debito|credito|saida|entrada/.test(h));
      const hasDesc = cols.some(h => /descri|historico|title|memo|detalhe|nome/.test(h));
      const s = (hasDate ? 3 : 0) + (hasVal ? 3 : 0) + (hasDesc ? 2 : 0) + Math.min(cols.length, 6) / 10;
      if (s > score) { score = s; headerAt = i; }
    }
    if (!best || score > best.score) best = { delim, records, headerAt, score };
  }
  const { records, headerAt } = best;
  const hasHeader = best.score >= 6;
  const header = hasHeader ? records[headerAt].map(h => normText(h)) : [];
  const find = (...names) => header.findIndex(h => names.some(n => h === n || h.includes(n)));
  let iDate = find('data lancamento', 'data movimentacao', 'data transacao', 'data', 'date', 'dia');
  let iVal = find('valor (r$)', 'valor', 'amount', 'montante', 'value');
  const iDebit = find('debito', 'saida', 'debit'), iCredit = find('credito', 'entrada', 'credit');
  const iSaldo = find('saldo', 'balance');
  const iDC = header.findIndex(h => ['d/c', 'dc', 'tipo', 'natureza', 'direcao'].includes(h) || h.includes('d/c'));
  const iStatus = find('status', 'situacao');
  const iCategory = find('categoria', 'category');
  const descCols = header.map((h, i) => ({ h, i }))
    .filter(({ h }) => /descri|historico|title|memo|detalhe|nome|favorecido|contraparte/.test(h))
    .map(({ i }) => i);
  const rows = records.slice(hasHeader ? headerAt + 1 : 0);
  if (!hasHeader) {
    // sem cabeçalho: infere data/valor/descrição pelo conteúdo
    for (const cols of rows.slice(0, 20)) {
      cols.forEach((c, i) => {
        if (iDate < 0 && parseDateBR(c)) iDate = i;
        else if (iVal < 0 && /^-?\(?\s*(R\$)?\s*\d{1,3}([.,]\d{3})*[.,]\d{2}\)?\s*[DC]?$/i.test(c)) iVal = i;
      });
      if (iDate >= 0 && iVal >= 0) break;
    }
    if (iDate < 0) iDate = 0;
    if (iVal < 0) iVal = 2;
    if (!descCols.length) descCols.push(iDate === 1 ? 0 : 1);
  }
  const cardLike = header.includes('title') && iCategory >= 0; // fatura Nubank: compra positiva
  const items = [];
  for (const cols of rows) {
    if (cols.length < 2) continue;
    const date = parseDateBR(cols[iDate]);
    if (!date) continue;
    const desc = descCols.map(i => cols[i]).filter(Boolean).join(' — ') || 'Lançamento importado';
    if (isBalanceDesc(desc)) continue;
    if (iStatus >= 0 && /pendente|cancelad|estornad|falh|recusad/i.test(normText(cols[iStatus]))) continue;
    let amount = NaN, type = null, warning = null;
    if (iDebit >= 0 || iCredit >= 0) {
      const deb = Math.abs(parseAmountBR(cols[iDebit]) || 0), cred = Math.abs(parseAmountBR(cols[iCredit]) || 0);
      if (cred > 0 && deb > 0) { amount = Math.abs(cred - deb); type = cred >= deb ? 'entrada' : 'gasto'; warning = 'Débito e crédito na mesma linha — confira o valor.'; }
      else if (cred > 0) { amount = cred; type = 'entrada'; }
      else if (deb > 0) { amount = deb; type = 'gasto'; }
    } else {
      const raw = String(cols[iVal] ?? '');
      const v = parseAmountBR(raw);
      if (!Number.isNaN(v) && v !== 0) {
        amount = Math.abs(v);
        const dc = normText(iDC >= 0 ? cols[iDC] : raw).trim();
        if (/^(d|debito|saida|pagamento|compra)/.test(dc) && iDC >= 0) type = 'gasto';
        else if (/^(c|credito|entrada|recebimento)/.test(dc) && iDC >= 0) type = 'entrada';
        else if (cardLike) type = v < 0 || /pagamento|estorno|credito/i.test(normText(desc)) ? 'entrada' : 'gasto';
        else if (v < 0) type = 'gasto';
        else type = 'entrada';
      }
    }
    if (type && amount > 0) {
      const providedCategory = iCategory >= 0 ? mapCategoryLabel(cols[iCategory]) : null;
      const it = { date, description: desc.replace(/^"|"$/g, ''), amount, type,
        category: providedCategory || guessCategory(desc, type),
        ...(providedCategory && providedCategory !== 'Outros'
          ? { categoryConfidence: 'alta', categorySource: 'extrato', categoryReason: 'Categoria veio no extrato.' } : {}) };
      if (warning) it.warning = warning;
      items.push(it);
    }
  }
  return items;
}
function parseOFX(text) {
  const items = [];
  const decodeEntities = (s) => String(s || '')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, '&').trim();
  for (const block of String(text || '').split(/<(?:STMTTRN|INVBANKTRAN)>/i).slice(1)) {
    const get = (tag) => {
      const m = block.match(new RegExp('<' + tag + '>([^<\\r\\n]+)', 'i'));
      return m ? decodeEntities(m[1]) : '';
    };
    const date = parseDateBR(get('DTPOSTED') || get('DTUSER') || get('DTAVAIL'));
    const value = parseAmountBR(get('TRNAMT'));
    const name = get('NAME'), memo = get('MEMO');
    const desc = memo && name && !normText(memo).startsWith(normText(name))
      ? `${name} — ${memo}` : (memo || name || 'Lançamento importado');
    if (!date || !value || Number.isNaN(value) || isBalanceDesc(desc)) continue;
    const trnType = get('TRNTYPE').toUpperCase();
    const type = value < 0 ? 'gasto' : value > 0 ? 'entrada'
      : /DEBIT|PAYMENT|FEE|POS|ATM|CHECK/.test(trnType) ? 'gasto' : 'entrada';
    items.push({ date, description: desc, amount: Math.abs(value), type, category: guessCategory(desc, type) });
  }
  return items;
}

/* ---------- PDF: extração de texto local (sem enviar o arquivo a servidor) ---------- */
async function inflateBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('sem-descompactador');
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(fmt));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (e) { /* tenta o próximo formato */ }
  }
  throw new Error('stream-invalido');
}
function pdfLiteralBytes(s, start) {
  const out = []; let i = start + 1, depth = 1;
  while (i < s.length && depth > 0) {
    const ch = s[i];
    if (ch === '\\') {
      const n = s[i + 1];
      if (n === 'n') { out.push(10); i += 2; }
      else if (n === 'r') { out.push(13); i += 2; }
      else if (n === 't') { out.push(9); i += 2; }
      else if (n === '(' || n === ')' || n === '\\') { out.push(n.charCodeAt(0)); i += 2; }
      else if (/[0-7]/.test(n || '')) {
        let oct = '', j = i + 1;
        while (j < s.length && oct.length < 3 && /[0-7]/.test(s[j])) oct += s[j++];
        out.push(parseInt(oct, 8) & 0xFF); i = j;
      } else if (n === '\n' || n === '\r') { i += 2; if (n === '\r' && s[i] === '\n') i++; }
      else { out.push((n || '').charCodeAt(0) & 0xFF); i += 2; }
    } else if (ch === '(') { depth++; out.push(40); i++; }
    else if (ch === ')') { depth--; if (depth > 0) out.push(41); i++; }
    else { out.push(ch.charCodeAt(0) & 0xFF); i++; }
  }
  return { bytes: new Uint8Array(out), end: i };
}
function pdfDecodeBytes(bytes, cmap, differences) {
  if (cmap && cmap.size) {
    let out = '', i = 0, mapped = 0;
    while (i < bytes.length) {
      const two = i + 1 < bytes.length ? (bytes[i] << 8) | bytes[i + 1] : null;
      if (two !== null && cmap.has(two)) { out += cmap.get(two); i += 2; mapped++; }
      else if (cmap.has(bytes[i])) { out += cmap.get(bytes[i]); i++; mapped++; }
      else if (two !== null && bytes[i] === 0) { out += String.fromCharCode(bytes[i + 1]); i += 2; }
      else { out += new TextDecoder('windows-1252').decode(bytes.subarray(i, i + 1)); i++; }
    }
    if (mapped) return out;
  }
  if (differences && differences.size) {
    let out = '', mapped = 0;
    for (const b of bytes) {
      if (differences.has(b)) { out += differences.get(b); mapped++; }
      else out += new TextDecoder('windows-1252').decode(new Uint8Array([b]));
    }
    if (mapped >= Math.max(1, bytes.length / 3)) return out;
  }
  if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF)
    return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.length >= 4 && bytes.length % 2 === 0 &&
      bytes.filter((b, i) => i % 2 === 0 && b === 0).length >= bytes.length / 4)
    return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('windows-1252').decode(bytes);
}
function parseToUnicode(text, cmap) {
  const hexToStr = (hex) => {
    const bytes = new Uint8Array(hex.match(/../g)?.map(h => parseInt(h, 16)) || []);
    return bytes.length >= 2 && bytes[0] === 0
      ? new TextDecoder('utf-16be').decode(bytes)
      : new TextDecoder('windows-1252').decode(bytes);
  };
  for (const sec of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g))
      cmap.set(parseInt(m[1], 16), hexToStr(m[2]));
  for (const sec of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]*)\]/g)) {
      const from = parseInt(m[1], 16);
      [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((d, k) => cmap.set(from + k, hexToStr(d[1])));
    }
    for (const m of sec[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const from = parseInt(m[1], 16), to = parseInt(m[2], 16), base = parseInt(m[3], 16);
      if (to - from >= 0 && to - from < 500)
        for (let c = from; c <= to; c++) cmap.set(c, String.fromCharCode(base + (c - from)));
    }
  }
}
const GLYPH_CHARS = { space: ' ', hyphen: '-', minus: '-', period: '.', comma: ',', colon: ':',
  semicolon: ';', slash: '/', backslash: '\\', parenleft: '(', parenright: ')', dollar: '$',
  percent: '%', plus: '+', equal: '=', at: '@', numbersign: '#', quotedbl: '"', quotesingle: "'",
  ccedilla: 'ç', Ccedilla: 'Ç', atilde: 'ã', Atilde: 'Ã', otilde: 'õ', Otilde: 'Õ',
  aacute: 'á', Aacute: 'Á', eacute: 'é', Eacute: 'É', iacute: 'í', Iacute: 'Í',
  oacute: 'ó', Oacute: 'Ó', uacute: 'ú', Uacute: 'Ú', agrave: 'à', acircumflex: 'â',
  ecircumflex: 'ê', ocircumflex: 'ô', zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
function parseDifferences(raw, differences) {
  for (const m of raw.matchAll(/\/Differences\s*\[([^\]]*)\]/g)) {
    let code = null;
    for (const tok of m[1].matchAll(/(\d+)|\/([A-Za-z0-9_.]+)/g)) {
      if (tok[1] !== undefined) code = Number(tok[1]);
      else if (code !== null) {
        const name = tok[2].replace(/^uni([0-9A-Fa-f]{4})$/, (_, h) => String.fromCharCode(parseInt(h, 16)));
        differences.set(code, GLYPH_CHARS[name] ||
          (/^[A-Za-z]$/.test(name) ? name : name.length === 1 ? name : ''));
        code++;
      }
    }
  }
}
/* tokeniza um content stream guardando posição (Tm/Td/T*) de cada fragmento */
function pdfContentFragments(content, cmap, differences, streamIndex) {
  const fragments = [];
  let x = 0, y = 0, lineX = 0, leading = 14, fontSize = 10, order = 0;
  let operands = [];
  const show = (text) => {
    const t = String(text || '');
    if (!t.trim()) return;
    fragments.push({ text: t, x, y, size: fontSize, stream: streamIndex, order: order++ });
    x += Math.max(4, t.length * fontSize * 0.48);
  };
  const newline = () => { y -= leading; x = lineX; };
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (ch === '%') { const e = content.indexOf('\n', i); i = e < 0 ? content.length : e + 1; continue; }
    if (ch === '(') {
      const { bytes, end } = pdfLiteralBytes(content, i);
      operands.push({ str: pdfDecodeBytes(bytes, cmap, differences) }); i = end; continue;
    }
    if (ch === '<' && content[i + 1] !== '<') {
      const close = content.indexOf('>', i); if (close < 0) break;
      const hex = content.slice(i + 1, close).replace(/\s/g, '');
      if (/^[0-9A-Fa-f]+$/.test(hex) && hex.length >= 2) {
        const b = new Uint8Array((hex.length % 2 ? hex + '0' : hex)
          .match(/../g).map(h => parseInt(h, 16)));
        operands.push({ str: pdfDecodeBytes(b, cmap, differences) });
      }
      i = close + 1; continue;
    }
    if (ch === '[') {
      // array do TJ: strings e ajustes de espaçamento
      let depth = 1, j = i + 1; const parts = [];
      while (j < content.length && depth > 0) {
        const c = content[j];
        if (c === '(') {
          const { bytes, end } = pdfLiteralBytes(content, j);
          parts.push(pdfDecodeBytes(bytes, cmap, differences)); j = end;
        } else if (c === '<' && content[j + 1] !== '<') {
          const close = content.indexOf('>', j); if (close < 0) break;
          const hex = content.slice(j + 1, close).replace(/\s/g, '');
          if (/^[0-9A-Fa-f]+$/.test(hex) && hex.length >= 2) {
            const b = new Uint8Array((hex.length % 2 ? hex + '0' : hex)
              .match(/../g).map(h => parseInt(h, 16)));
            parts.push(pdfDecodeBytes(b, cmap, differences));
          }
          j = close + 1;
        } else if (c === '[') { depth++; j++; }
        else if (c === ']') { depth--; j++; }
        else {
          const num = content.slice(j).match(/^-?\d+(?:\.\d+)?/);
          if (num) { if (Number(num[0]) < -180) parts.push(' '); j += num[0].length; }
          else j++;
        }
      }
      operands.push({ str: parts.join('') }); i = j; continue;
    }
    const word = content.slice(i).match(/^[^\s\[\]<>()/%]+/);
    if (!word) { i++; continue; }
    const tok = word[0]; i += tok.length;
    if (/^-?\d+(?:\.\d+)?$/.test(tok)) { operands.push({ num: Number(tok) }); continue; }
    const nums = operands.filter(o => o.num !== undefined).map(o => o.num);
    const strs = operands.filter(o => o.str !== undefined).map(o => o.str);
    switch (tok) {
      case 'BT': x = 0; y = 0; lineX = 0; break;
      case 'Tm': if (nums.length >= 6) { x = nums[4]; y = nums[5]; lineX = x; } break;
      case 'Td': case 'TD':
        if (nums.length >= 2) { lineX += nums[0]; y += nums[1]; x = lineX; if (tok === 'TD') leading = -nums[1]; }
        break;
      case 'TL': if (nums.length) leading = nums[nums.length - 1]; break;
      case 'T*': newline(); break;
      case 'Tf': if (nums.length) fontSize = nums[nums.length - 1] || fontSize; break;
      case 'Tj': if (strs.length) show(strs[strs.length - 1]); break;
      case 'TJ': if (strs.length) show(strs[strs.length - 1]); break;
      case "'": newline(); if (strs.length) show(strs[strs.length - 1]); break;
      case '"': newline(); if (strs.length) show(strs[strs.length - 1]); break;
      case 'ET': break;
      default: break;
    }
    operands = [];
  }
  return fragments;
}
function fragmentsToLines(fragments) {
  const byStream = new Map();
  for (const f of fragments) {
    if (!byStream.has(f.stream)) byStream.set(f.stream, []);
    byStream.get(f.stream).push(f);
  }
  const lines = [];
  for (const [, frags] of [...byStream.entries()].sort((a, b) => a[0] - b[0])) {
    const hasPos = frags.some(f => Math.abs(f.x) > 0.5 || Math.abs(f.y) > 0.5);
    if (!hasPos) { // sem posicionamento: ordem de leitura crua
      for (const f of frags) lines.push(f.text);
      continue;
    }
    const rows = [];
    for (const f of [...frags].sort((a, b) => b.y - a.y || a.x - b.x || a.order - b.order)) {
      const tol = Math.max(2.5, (f.size || 10) * 0.4);
      let row = rows.find(r => Math.abs(r.y - f.y) <= tol);
      if (!row) { row = { y: f.y, frags: [] }; rows.push(row); }
      row.frags.push(f);
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
      row.frags.sort((a, b) => a.x - b.x || a.order - b.order);
      let line = '', prev = null;
      for (const f of row.frags) {
        if (prev) {
          const prevEnd = prev.x + Math.max(4, prev.text.length * (prev.size || 10) * 0.48);
          if (f.x - prevEnd > 2 && !line.endsWith(' ') && !/^[.,;:%)]/.test(f.text)) line += ' ';
        }
        line += f.text; prev = f;
      }
      if (line.trim()) lines.push(line.replace(/\s+/g, ' ').trim());
    }
  }
  return lines;
}
/* PDF protegido só com permissões (senha de usuário vazia, comum em extrato
   de banco): descriptografa RC4/AES? — aqui RC4 V1/V2 R2-R4 com senha vazia.
   Se a senha não for vazia, continua erro pdf-com-senha. */
function md5Bytes(input) {
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  const bytes = [...input];
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) & 0xFF);
  let a0 = 0x67452301, b0 = 0xEFCDAB89, c0 = 0x98BADCFE, d0 = 0x10325476;
  const rotl = (x, c) => ((x << c) | (x >>> (32 - c))) >>> 0;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++)
      M[i] = (bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) |
        (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24)) >>> 0;
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((v, i) => {
    out[i * 4] = v & 0xFF; out[i * 4 + 1] = (v >>> 8) & 0xFF;
    out[i * 4 + 2] = (v >>> 16) & 0xFF; out[i * 4 + 3] = (v >>> 24) & 0xFF;
  });
  return out;
}
function rc4Bytes(key, data) {
  const S = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xFF;
    [S[i], S[j]] = [S[j], S[i]];
  }
  const out = new Uint8Array(data.length);
  let a = 0, b = 0;
  for (let n = 0; n < data.length; n++) {
    a = (a + 1) & 0xFF; b = (b + S[a]) & 0xFF;
    [S[a], S[b]] = [S[b], S[a]];
    out[n] = data[n] ^ S[(S[a] + S[b]) & 0xFF];
  }
  return out;
}
const PDF_PADDING = new Uint8Array([
  0x28,0xBF,0x4E,0x5E,0x4E,0x75,0x8A,0x41,0x64,0x00,0x4E,0x56,0xFF,0xFA,0x01,0x08,
  0x2E,0x2E,0x00,0xB6,0xD0,0x68,0x3E,0x80,0x2F,0x0C,0xA9,0xFE,0x64,0x53,0x69,0x7A]);
function pdfDictStringBytes(dict, key) {
  const re = new RegExp('/' + key + '\\s*(\\(|<)');
  const m = dict.match(re);
  if (!m) return null;
  const start = m.index + m[0].length - 1;
  if (dict[start] === '<') {
    const close = dict.indexOf('>', start);
    const hex = dict.slice(start + 1, close).replace(/\s/g, '');
    return new Uint8Array((hex.length % 2 ? hex + '0' : hex).match(/../g)?.map(h => parseInt(h, 16)) || []);
  }
  return pdfLiteralBytes(dict, start).bytes;
}
function pdfEncryptionKey(raw) {
  const encRef = raw.match(/\/Encrypt\s+(\d+)\s+(\d+)\s+R/);
  let dict = '';
  if (encRef) {
    const om = raw.match(new RegExp('(?:^|\\n)' + encRef[1] + '\\s+' + encRef[2] + '\\s+obj([\\s\\S]*?)endobj'));
    dict = om ? om[1] : '';
  } else {
    const dm = raw.match(/\/Encrypt\s*<<([\s\S]*?)>>/);
    dict = dm ? dm[1] : '';
  }
  if (!dict) return null;
  const num = (k, dflt) => {
    const m = dict.match(new RegExp('/' + k + '\\s+(-?\\d+)'));
    return m ? Number(m[1]) : dflt;
  };
  const V = num('V', 0), R = num('R', 0), P = num('P', 0);
  const lengthBits = num('Length', 40);
  const O = pdfDictStringBytes(dict, 'O'), U = pdfDictStringBytes(dict, 'U');
  const idMatch = raw.match(/\/ID\s*\[\s*<([0-9A-Fa-f\s]+)>/);
  const fileId = idMatch
    ? new Uint8Array(idMatch[1].replace(/\s/g, '').match(/../g)?.map(h => parseInt(h, 16)) || [])
    : new Uint8Array(0);
  if (!O || !U || V >= 4 || R < 2 || R > 4) return null; // V4+ AES fora do escopo
  const keyLen = Math.max(5, Math.min(16, Math.round(lengthBits / 8)));
  // Algorithm 2: chave a partir da senha vazia
  const data = [...PDF_PADDING, ...O,
    P & 0xFF, (P >> 8) & 0xFF, (P >> 16) & 0xFF, (P >> 24) & 0xFF, ...fileId];
  if (R >= 4 && /\/EncryptMetadata\s+false/.test(dict)) data.push(0xFF, 0xFF, 0xFF, 0xFF);
  let digest = md5Bytes(new Uint8Array(data));
  if (R >= 3) for (let i = 0; i < 50; i++) digest = md5Bytes(digest.subarray(0, keyLen));
  const key = digest.subarray(0, keyLen);
  // valida a senha vazia contra o /U
  let expected;
  if (R === 2) {
    expected = rc4Bytes(key, PDF_PADDING);
  } else {
    let val = rc4Bytes(key, md5Bytes(new Uint8Array([...PDF_PADDING, ...fileId])));
    for (let i = 1; i <= 19; i++) val = rc4Bytes(key.map(b => b ^ i), val);
    expected = val;
  }
  const ok = expected.every((b, i) => U[i] === b);
  return ok ? key : null;
}
function pdfDecryptObject(key, objNum, genNum, data) {
  const ext = new Uint8Array([...key,
    objNum & 0xFF, (objNum >> 8) & 0xFF, (objNum >> 16) & 0xFF,
    genNum & 0xFF, (genNum >> 8) & 0xFF]);
  const objKey = md5Bytes(ext).subarray(0, Math.min(key.length + 5, 16));
  return rc4Bytes(objKey, data);
}
async function extractPDFLines(buffer) {
  const bytes = new Uint8Array(buffer);
  const raw = new TextDecoder('windows-1252').decode(bytes);
  if (!raw.includes('%PDF-')) throw new Error('nao-e-pdf');
  let encKey = null;
  if (/\/Encrypt\b/.test(raw)) {
    encKey = pdfEncryptionKey(raw); // extrato de banco costuma vir com senha vazia
    if (!encKey) throw new Error('pdf-com-senha');
  }
  const streams = [];
  const re = /stream\r?\n/g; let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const dict = raw.slice(Math.max(0, m.index - 800), m.index);
    let data = bytes.subarray(start, end);
    if (encKey) {
      const heads = [...raw.slice(Math.max(0, m.index - 1600), m.index)
        .matchAll(/(\d+)\s+(\d+)\s+obj/g)];
      const head = heads[heads.length - 1];
      if (head) {
        let enc = data;
        while (enc.length && (enc[enc.length - 1] === 10 || enc[enc.length - 1] === 13))
          enc = enc.subarray(0, enc.length - 1);
        data = pdfDecryptObject(encKey, Number(head[1]), Number(head[2]), enc);
      }
    }
    while (data.length && (data[data.length - 1] === 10 || data[data.length - 1] === 13))
      data = data.subarray(0, data.length - 1);
    if (/FlateDecode/.test(dict)) {
      try { data = await inflateBytes(data); } catch (e) { re.lastIndex = end + 9; continue; }
    } else if (/\/Filter\b/.test(dict)) { re.lastIndex = end + 9; continue; }
    streams.push(new TextDecoder('windows-1252').decode(data));
    re.lastIndex = end + 9;
  }
  const cmap = new Map(), differences = new Map();
  for (const s of streams) if (/beginbf(char|range)/.test(s)) parseToUnicode(s, cmap);
  parseDifferences(raw, differences);
  const fragments = [];
  streams.forEach((content, idx) => {
    if (/\b(BT|Tj|TJ)\b/.test(content))
      fragments.push(...pdfContentFragments(content, cmap, differences, idx));
  });
  return fragmentsToLines(fragments);
}
async function extractPDFText(buffer) {
  return (await extractPDFLines(buffer)).join('\n');
}
const MONEY_RE = /\(?\s*-?\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*\)?\s*[DCdc]?\b|\(?\s*-?\s*(?:R\$\s*)?\d+,\d{2}\s*\)?\s*[DCdc]?\b/g;
function moneyTokens(line) {
  return [...String(line).matchAll(MONEY_RE)].map(m => {
    const lead = m[0].length - m[0].trimStart().length;
    const raw = m[0].trim();
    const dc = (raw.match(/([DCdc])\s*$/) || [])[1]?.toUpperCase() || null;
    const neg = raw.startsWith('(') || /-\s*(R\$)?\s*\d/.test(raw);
    const value = Math.abs(parseAmountBR(raw.replace(/[()]/g, '').replace(/\s*[DCdc]\s*$/, '')));
    return { raw, index: m.index + lead, dc, neg, value };
  }).filter(t => !Number.isNaN(t.value));
}
function cleanImportDesc(desc) {
  return String(desc || '')
    .replace(/["“”]/g, ' ')
    .replace(/\bCp\s*:\s*\d{4,}\s*-?/gi, ' ')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, ' ') // CPF
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, ' ') // CNPJ
    .replace(/\b\d{8,}\b/g, ' ')
    .replace(/\s+/g, ' ').replace(/^[-–—:·|]+|[-–—:·|]+$/g, '').trim()
    .slice(0, 140) || 'Lançamento importado';
}
function parsePDFStatement(text) {
  const lines = (Array.isArray(text) ? text : String(text || '').split(/\r?\n/))
    .map(l => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const full = lines.join('\n');
  const period = full.match(/per[ií]odo[:\s]*(\d{2})[/-](\d{2})[/-](\d{4})\s*a\s*(\d{2})[/-](\d{2})[/-](\d{4})/i);
  const years = [...full.matchAll(/\b(20\d{2})\b/g)].map(x => Number(x[1]));
  const headerYear = period ? Number(period[6]) : years.length ? Math.max(...years) : new Date().getFullYear();
  const items = [];
  let currentDate = null, pendingDesc = [], prevBalance = null;
  const skipRe = /^(entradas|saidas|resumo|saldo (total|disponivel|bloqueado|anterior|final|inicial)|total (de )?(entradas|saidas|creditos|debitos)|limite|sac[:\s]|ouvidoria|pagina \d|extrato (de|da|do)?\s*(conta|bancario)?$|valor\s+saldo|data\s+descricao|descricao\s+valor)/;
  const dayHeader = (line) => {
    const n = normText(line);
    let m = n.match(/^(\d{1,2})\s+de\s+([a-z]{3,9})\s+de\s+(\d{4})\b/);
    if (m && MONTHS_PT[m[2]]) return isoDate(m[3], MONTHS_PT[m[2]], m[1]);
    m = n.match(/^(\d{1,2})\s+de\s+([a-z]{3,9})\b/);
    if (m && MONTHS_PT[m[2]]) return isoDate(headerYear, MONTHS_PT[m[2]], m[1]);
    m = line.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
    if (m && (/saldo/i.test(line) || line.length <= 14)) return isoDate(m[3], m[2], m[1]);
    return null;
  };
  const inferType = (desc, token, balanceAfter) => {
    if (token.dc === 'D') return 'gasto';
    if (token.dc === 'C') return 'entrada';
    if (token.neg) return 'gasto';
    if (prevBalance !== null && balanceAfter !== null) {
      if (Math.abs(prevBalance + token.value - balanceAfter) < 0.02) return 'entrada';
      if (Math.abs(prevBalance - token.value - balanceAfter) < 0.02) return 'gasto';
    }
    const d = normText(desc);
    if (/recebid|entrada|credito|deposito|rendimento|salario|estorno|reembolso/.test(d)) return 'entrada';
    if (/enviad|pagamento|compra|debito|saque|tarifa|boleto|fatura|transferencia enviada/.test(d)) return 'gasto';
    return null;
  };
  for (const line of lines) {
    const n = normText(line);
    const dh = dayHeader(line);
    if (dh) { currentDate = dh; pendingDesc = []; continue; }
    if (skipRe.test(n) || /cpf\/cnpj|agencia[:\s]|conta[:\s]*\d|periodo[:\s]/.test(n)) continue;
    const monies = moneyTokens(line);
    const dm = line.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
    const lineDate = dm ? isoDate(dm[3] || headerYear, dm[2], dm[1]) : null;
    if (!monies.length) {
      // descrição quebrada em várias linhas, antes ou depois do valor
      if (/saldo do dia|saldo por transacao/.test(n)) continue;
      if (line.length > 2 && !/^(valor|saldo|descricao|data)$/.test(n)) {
        const last = items[items.length - 1];
        if (last && last._openDesc) last.description = cleanImportDesc(last.description + ' ' + line);
        else if (currentDate || /pix|pagamento|compra|boleto|transferencia|deposito|saque|tarifa|recebid|enviad/.test(n))
          pendingDesc.push(line);
        if (pendingDesc.length > 3) pendingDesc.shift();
      }
      continue;
    }
    if (/saldo (do dia|anterior|final|inicial|total|disponivel|bloqueado)/.test(n) && !/pix|pagamento|compra|boleto|transferencia/.test(n))
      continue;
    // valor da movimentação x saldo: com 2+ valores, o último costuma ser o saldo
    let chosen = monies.find(t => t.value > 0) || monies[0], balanceAfter = null;
    if (!chosen || chosen.value <= 0) continue;
    if (monies.length >= 2) {
      balanceAfter = monies[monies.length - 1].value;
      chosen = monies.slice(0, -1).find(t => t.value > 0) || chosen;
      if (prevBalance !== null) {
        const fit = monies.slice(0, -1).find(t =>
          Math.abs(prevBalance + t.value - balanceAfter) < 0.02 ||
          Math.abs(prevBalance - t.value - balanceAfter) < 0.02);
        if (fit) chosen = fit;
      }
    }
    let desc = line;
    if (dm) desc = desc.replace(dm[0], ' ');
    for (const t of [...monies].sort((a, b) => b.index - a.index))
      desc = desc.slice(0, t.index) + ' ' + desc.slice(t.index + t.raw.length);
    desc = desc.replace(/\bR\$\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (!desc && !pendingDesc.length) continue; // resumo de saldos do cabeçalho
    if (pendingDesc.length && desc.length < 90) desc = [...pendingDesc, desc].filter(Boolean).join(' ');
    pendingDesc = [];
    desc = cleanImportDesc(desc);
    if (isBalanceDesc(desc)) { if (balanceAfter !== null) prevBalance = balanceAfter; continue; }
    const date = lineDate || currentDate;
    const type = inferType(desc, chosen, balanceAfter);
    const it = { date: date || isoDate(headerYear, new Date().getMonth() + 1, new Date().getDate()),
      description: desc, amount: chosen.value, type: type || 'gasto', category: guessCategory(desc, type || 'gasto') };
    const warnings = [];
    if (!date) warnings.push('Data não identificada — confira antes de importar.');
    if (!type) warnings.push('Não deu para saber se é entrada ou gasto — confira o sinal.');
    if (monies.length >= 2 && prevBalance !== null && balanceAfter !== null &&
        Math.abs(prevBalance + (it.type === 'entrada' ? chosen.value : -chosen.value) - balanceAfter) > 0.02)
      warnings.push('Valor não bate com a variação do saldo — confira.');
    if (warnings.length) it.warning = warnings.join(' ');
    it._openDesc = desc.length < 70;
    items.push(it);
    if (balanceAfter !== null) prevBalance = balanceAfter;
    else if (prevBalance !== null) prevBalance += it.type === 'entrada' ? chosen.value : -chosen.value;
  }
  for (const it of items) delete it._openDesc;
  return items;
}
async function parseImportFile(file) {
  const buffer = await file.arrayBuffer();
  const kind = detectImportKind(buffer);
  if (kind === 'pdf') {
    let lines;
    try { lines = await extractPDFLines(buffer); }
    catch (err) {
      err.diagnostic = importDiagnostic(kind, file.size, [],
        { note: err.message === 'pdf-com-senha' ? 'PDF protegido por senha.' : 'Não foi possível extrair texto do PDF.' });
      throw err;
    }
    const textLen = lines.join('').replace(/\s/g, '').length;
    const diagnostic = importDiagnostic(kind, file.size, lines);
    if (textLen < 20) {
      const err = new Error('pdf-sem-texto');
      err.diagnostic = { ...diagnostic, note: 'PDF sem texto extraível (provável imagem escaneada).' };
      throw err;
    }
    const items = enrichImportCategories(parsePDFStatement(lines));
    const flat = normText(lines.join(' ')).replace(/[^a-z0-9]/g, '');
    const emptyReason = !items.length &&
      /naohatransacoes|semtransacoes|nenhumatransacao|naohalancamentos|semlancamentos|nenhummovimento/.test(flat)
      ? 'sem-transacoes' : null;
    if (emptyReason) diagnostic.note = 'O próprio extrato diz que não há transações no período.';
    return { kind, items, diagnostic, emptyReason,
      warnings: items.filter(i => i.warning).length
        ? ['Alguns lançamentos vieram duvidosos e estão marcados com — confira antes de importar.'] : [] };
  }
  const text = decodeTextBuffer(buffer);
  const items = enrichImportCategories(kind === 'ofx' ? parseOFX(text) : parseCSV(text));
  const diagnostic = importDiagnostic(kind, file.size, text.split(/\r?\n/));
  return { kind, items, diagnostic,
    warnings: items.filter(i => i.warning).length
      ? ['Alguns lançamentos vieram duvidosos e estão marcados com — confira antes de importar.'] : [] };
}
if (typeof window !== 'undefined')
  window.__tocaImport = { parseCSV, parseOFX, parsePDFStatement, extractPDFText, extractPDFLines,
    detectImportKind, decodeTextBuffer, maskDiagnosticLine, diagnosticText, importDiagnostic, parseImportFile,
    categorizeDescription, enrichImportCategories, merchantKey, similarImportItems, maskForAI, brandFor, brandLogo };

/* ---------- trava digital + PIN e extrato compartilhado (1.4.3) ----------
   PIN nunca fica em texto puro: PBKDF2-HMAC-SHA256 com salt aleatório,
   guardado só neste aparelho/navegador (fora do backup). A trava só ativa
   depois do teste da digital (quando há) E do PIN definido — ninguém
   fica trancado para fora do próprio app. */
const LOCK_KEY = 'pf_lock_v1';
const LAST_IMPORT_ACCOUNT_KEY = 'pf_last_import_account';
let lockCfg = null;
let appLocked = false;
let bootLoaded = false;
let hiddenAt = null;
let pendingSharedImport = null;
let pendingSectionAfterUnlock = null;
let biometricResolvers = {};
let lockAutoPrompted = false;

function sha256Bytes(input) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const bytes = Array.from(input);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xff);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Array(64);
  for (let block = 0; block < bytes.length; block += 64) {
    for (let i = 0; i < 16; i++)
      w[i] = (bytes[block + i * 4] << 24) | (bytes[block + i * 4 + 1] << 16) |
        (bytes[block + i * 4 + 2] << 8) | bytes[block + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  const out = [];
  for (const x of H) out.push((x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
  return out;
}
const hexOf = (bytes) => bytes.map(b => b.toString(16).padStart(2, '0')).join('');
const bytesOfHex = (hex) => (String(hex).match(/../g) || []).map(h => parseInt(h, 16));
function pbkdf2PinHex(pin, saltHex, iterations) {
  const password = Array.from(new TextEncoder().encode(String(pin)));
  let key = password.length > 64 ? sha256Bytes(password) : password;
  while (key.length < 64) key.push(0);
  const ipad = key.map(b => b ^ 0x36), opad = key.map(b => b ^ 0x5c);
  const hmac = (msg) => sha256Bytes(opad.concat(sha256Bytes(ipad.concat(msg))));
  let u = hmac(bytesOfHex(saltHex).concat([0, 0, 0, 1]));
  const out = u.slice();
  for (let i = 1; i < iterations; i++) {
    u = hmac(u);
    for (let j = 0; j < 32; j++) out[j] ^= u[j];
  }
  return hexOf(out);
}
function loadLockCfg() {
  try { lockCfg = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); } catch (e) { lockCfg = null; }
  if (!lockCfg || !lockCfg.enabled || !lockCfg.salt || !lockCfg.hash) lockCfg = null;
  return lockCfg;
}
function saveLockCfg() {
  if (lockCfg) localStorage.setItem(LOCK_KEY, JSON.stringify(lockCfg));
  else localStorage.removeItem(LOCK_KEY);
  applySecureScreen();
}
function applySecureScreen() {
  try {
    if (window.Android && Android.setSecureScreen)
      Android.setSecureScreen(Boolean(lockCfg && lockCfg.secureRecents));
  } catch (e) { /* web: sem equivalente */ }
}
function biometricStatus() {
  try {
    if (window.Android && Android.biometricStatus) return Android.biometricStatus();
  } catch (e) { /* segue sem biometria */ }
  return 'none';
}
function requestBiometric(purpose) {
  return new Promise((resolve) => {
    if (biometricStatus() !== 'available') { resolve({ ok: false, code: biometricStatus() }); return; }
    biometricResolvers[purpose] = resolve;
    try { Android.authenticateBiometric(purpose); }
    catch (e) { delete biometricResolvers[purpose]; resolve({ ok: false, code: 'error' }); }
  });
}
window.__biometricEvent = (purpose, result, code) => {
  const resolve = biometricResolvers[purpose];
  delete biometricResolvers[purpose];
  if (resolve) resolve({ ok: result === 'success', code: code || '' });
};
function verifyPin(pin) {
  if (!lockCfg) return false;
  const hash = pbkdf2PinHex(pin, lockCfg.salt, lockCfg.iterations || 20000);
  let diff = hash.length ^ lockCfg.hash.length;
  for (let i = 0; i < Math.min(hash.length, lockCfg.hash.length); i++)
    diff |= hash.charCodeAt(i) ^ lockCfg.hash.charCodeAt(i);
  return diff === 0;
}
function makePinRecord(pin) {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = hexOf(Array.from(saltBytes));
  const iterations = 20000;
  return { salt, iterations, hash: pbkdf2PinHex(pin, salt, iterations) };
}
function validPinFormat(pin) {
  if (!/^\d{4,6}$/.test(pin)) return 'O PIN precisa ter de 4 a 6 dígitos.';
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin))
    return 'Esse PIN é fácil demais de adivinhar — escolhe outro.';
  return null;
}
function lockOverlayEl() {
  let el = $('#lockScreen');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'lockScreen';
  el.className = 'lock-screen';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'toca. bloqueada');
  el.innerHTML = `<div class="lock-card glass">
      <div class="lock-nico" aria-hidden="true">${nicoSvg('normal')}</div>
      <h2>toca<span class="brand-dot">.</span></h2>
      <p>Teu dinheiro mora aqui — e está trancado.<br>Desbloqueia para entrar.</p>
      <div class="pin-dots" id="lockDots" aria-hidden="true"></div>
      <input id="lockPin" type="password" inputmode="numeric" autocomplete="off"
        maxlength="6" placeholder="PIN" aria-label="PIN de desbloqueio">
      <p class="error" id="lockError" role="alert"></p>
      <button type="button" class="btn primary lock-btn" id="lockUnlockBtn">Desbloquear</button>
      <button type="button" class="btn ghost lock-btn" id="lockBioBtn">${ico('fingerprint')} Usar impressão digital</button>
    </div>`;
  document.body.appendChild(el);
  const input = $('#lockPin', el);
  const dots = $('#lockDots', el);
  const paintDots = () => {
    dots.innerHTML = Array.from({ length: Math.max(4, input.value.length) },
      (_, i) => `<span class="${i < input.value.length ? 'on' : ''}"></span>`).join('');
  };
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
    paintDots();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') attemptPinUnlock(); });
  $('#lockUnlockBtn', el).addEventListener('click', attemptPinUnlock);
  $('#lockBioBtn', el).addEventListener('click', () => tryBiometricUnlock(true));
  paintDots();
  return el;
}
function lockError(msg) {
  const el = $('#lockError');
  if (el) el.textContent = msg || '';
}
function showLockScreen() {
  const el = lockOverlayEl();
  el.hidden = false;
  document.body.classList.add('locked');
  const bioBtn = $('#lockBioBtn', el);
  const canBio = Boolean(lockCfg && lockCfg.useBiometric && biometricStatus() === 'available');
  if (bioBtn) bioBtn.hidden = !canBio;
  lockError('');
  const input = $('#lockPin', el);
  if (input) { input.value = ''; input.dispatchEvent(new Event('input')); }
  if (canBio && !lockAutoPrompted) {
    lockAutoPrompted = true;
    setTimeout(() => tryBiometricUnlock(false), 350);
  } else if (input) {
    setTimeout(() => input.focus(), 350);
  }
}
async function tryBiometricUnlock(manual) {
  if (!appLocked) return;
  const r = await requestBiometric('unlock');
  if (r.ok) { unlockSuccess(); return; }
  if (r.code === 'lockout')
    lockError('Digital bloqueada por tentativas demais. Usa o PIN por enquanto.');
  else if (manual && r.code !== 'user-pin' && r.code !== 'cancelled')
    lockError('Não consegui usar a digital agora. Usa o PIN.');
  const input = $('#lockPin');
  if (input) input.focus();
}
function attemptPinUnlock() {
  if (!appLocked || !lockCfg) return;
  const input = $('#lockPin');
  const pin = input ? input.value : '';
  const now = Date.now();
  if (lockCfg.lockedUntil && now < lockCfg.lockedUntil) {
    lockError(`Muitas tentativas. Espera ${Math.ceil((lockCfg.lockedUntil - now) / 1000)}s e tenta de novo.`);
    return;
  }
  if (verifyPin(pin)) {
    lockCfg.fails = 0; lockCfg.lockedUntil = 0; saveLockCfg();
    unlockSuccess();
    return;
  }
  lockCfg.fails = (lockCfg.fails || 0) + 1;
  const waits = [0, 0, 0, 5, 15, 30, 60, 60];
  const wait = waits[Math.min(lockCfg.fails, waits.length - 1)];
  lockCfg.lockedUntil = wait ? now + wait * 1000 : 0;
  saveLockCfg();
  if (input) { input.value = ''; input.dispatchEvent(new Event('input')); input.focus(); }
  lockError(wait
    ? `PIN incorreto. Espera ${wait}s para tentar de novo — teus dados estão seguros, nada foi apagado.`
    : 'PIN incorreto. Confere e tenta de novo.');
}
function lockNow() {
  if (!lockCfg || appLocked) return;
  appLocked = true;
  lockAutoPrompted = false;
  if (window.__closeModalIfOpen) window.__closeModalIfOpen();
  showLockScreen();
}
function unlockSuccess() {
  appLocked = false;
  lockAutoPrompted = false;
  const el = $('#lockScreen');
  if (el) el.hidden = true;
  document.body.classList.remove('locked');
  if (!bootLoaded && window.__afterUnlockBoot) { window.__afterUnlockBoot(); return; }
  processPendingAfterUnlock();
}
function processPendingAfterUnlock() {
  if (appLocked || !bootLoaded) return;
  if (pendingSectionAfterUnlock && window.__goToSection) {
    const section = pendingSectionAfterUnlock;
    pendingSectionAfterUnlock = null;
    window.__goToSection(section);
  }
  if (pendingSharedImport) {
    const pending = pendingSharedImport;
    pendingSharedImport = null;
    openSharedImport(pending.file, pending.meta);
  }
  setTimeout(() => { if (typeof maybePluggyAutoSync === 'function') maybePluggyAutoSync(); }, 900);
}
function onAppBackground() {
  if (lockCfg && !appLocked) hiddenAt = Date.now();
}
function onAppForeground() {
  if (!lockCfg || appLocked || !hiddenAt) { hiddenAt = null; return; }
  const elapsed = Date.now() - hiddenAt;
  hiddenAt = null;
  const timeoutMin = Number(lockCfg.timeoutMin || 0);
  if (timeoutMin === 0 || elapsed >= timeoutMin * 20000) lockNow();
}
window.__appLifecycle = (type) => {
  if (type === 'pause') onAppBackground();
  else if (type === 'resume') onAppForeground();
};
function initLock() {
  loadLockCfg();
  applySecureScreen();
  if (!window.Android) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onAppBackground(); else onAppForeground();
    });
    /* escolher arquivo no navegador não é "sair do app" para a trava */
    document.addEventListener('click', (e) => {
      if (e.target && e.target.matches && e.target.matches('input[type="file"]'))
        hiddenAt = null;
    }, true);
  }
  if (lockCfg) {
    appLocked = true;
    showLockScreen();
  }
  return appLocked;
}
function promptPinModal(title, desc) {
  return new Promise((resolve) => {
    openModal(`<h2>${ico('shield')} ${esc(title)}</h2>
      <p style="color:var(--muted)">${esc(desc)}</p>
      <div class="field"><label>PIN</label>
        <input id="authPin" type="password" inputmode="numeric" autocomplete="off"
          maxlength="6" placeholder="4 a 6 dígitos"></div>
      <p class="error" id="authPinError" role="alert"></p>
      <div class="form-actions">
        <button type="button" class="btn ghost" id="authPinCancel">Cancelar</button>
        <button type="button" class="btn primary" id="authPinOk">Confirmar</button>
      </div>`);
    const input = $('#authPin');
    setTimeout(() => input && input.focus(), 80);
    const done = (value) => { closeModal(); resolve(value); };
    $('#authPinCancel').addEventListener('click', () => done(false));
    const submit = () => {
      if (verifyPin(input.value)) done(true);
      else { $('#authPinError').textContent = 'PIN incorreto.'; input.value = ''; input.focus(); }
    };
    $('#authPinOk').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  });
}
async function authForSensitive(purpose, title) {
  if (lockCfg && lockCfg.useBiometric && biometricStatus() === 'available') {
    const r = await requestBiometric(purpose);
    if (r.ok) return true;
    if (r.code === 'lockout') toast('Digital bloqueada por tentativas demais — confirma com o PIN.');
  }
  return promptPinModal(title, 'Confirma com teu PIN para continuar.');
}
function lockTimeoutLabel(v) {
  return Number(v) === 0 ? 'sempre que sair do app' : `após ${v} min em segundo plano`;
}
function securitySettingsHtml() {
  const status = biometricStatus();
  const bioText = status === 'available'
    ? 'Impressão digital disponível neste aparelho.'
    : status === 'no-enrolled'
      ? 'Nenhuma digital cadastrada no Android ainda — cadastra nas configurações do celular ou usa só o PIN.'
      : 'Sem biometria utilizável aqui — a trava funciona só com PIN.';
  if (!lockCfg) return `<div class="settings-section" id="securitySection">
      <h3>${ico('shield')} Segurança</h3>
      <p style="color:var(--muted);font-size:.88rem;margin:0">Trava o app com <b>impressão digital + PIN de reserva</b>.
      ${bioText} A trava só ativa depois que você testar a digital e definir o PIN —
      e o PIN nunca vai no backup.</p>
      <div class="time-row"><button type="button" class="btn small primary" id="enableLockBtn">${ico('fingerprint')} Ativar trava</button></div>
    </div>`;
  return `<div class="settings-section" id="securitySection">
      <h3>${ico('shield')} Segurança</h3>
      <p style="color:var(--muted);font-size:.88rem;margin:0">Trava <b>ativa</b>:
      ${lockCfg.useBiometric ? 'impressão digital + PIN de reserva' : 'PIN'}, ${lockTimeoutLabel(lockCfg.timeoutMin)}.
      ${bioText}</p>
      <div class="time-row">
        <label for="lockTimeout" style="color:var(--muted)">Travar</label>
        <select id="lockTimeout">
          ${[[0, 'Sempre que sair'], [1, 'Após 1 min'], [5, 'Após 5 min'], [15, 'Após 15 min'], [30, 'Após 30 min']]
            .map(([v, label]) => `<option value="${v}" ${Number(lockCfg.timeoutMin) === v ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      <div class="switch-row"><div><b>Ocultar na tela de recentes</b>
        <small>Não mostra saldos na miniatura do app nem em captura de tela.</small></div>
        <button type="button" class="switch" role="switch" id="lockSecureSwitch"
          aria-checked="${Boolean(lockCfg.secureRecents)}" aria-label="Ocultar na tela de recentes"></button></div>
      <div class="time-row">
        <button type="button" class="btn small" id="changePinBtn">Trocar PIN</button>
        <button type="button" class="btn small" id="toggleBioBtn">${lockCfg.useBiometric ? 'Desligar digital' : 'Ligar digital'}</button>
        <button type="button" class="btn small ghost" id="disableLockBtn">Desativar trava</button>
      </div>
    </div>`;
}
function bindSecuritySettings() {
  $('#enableLockBtn')?.addEventListener('click', enableLockFlow);
  $('#lockTimeout')?.addEventListener('change', (e) => {
    if (!lockCfg) return;
    lockCfg.timeoutMin = Number(e.target.value);
    saveLockCfg();
    toast('Trava: ' + lockTimeoutLabel(lockCfg.timeoutMin) + '.');
  });
  $('#lockSecureSwitch')?.addEventListener('click', (e) => {
    if (!lockCfg) return;
    lockCfg.secureRecents = !lockCfg.secureRecents;
    e.currentTarget.setAttribute('aria-checked', String(lockCfg.secureRecents));
    saveLockCfg();
    toast(lockCfg.secureRecents ? 'Conteúdo oculto na tela de recentes.' : 'Miniatura visível na tela de recentes.');
  });
  $('#changePinBtn')?.addEventListener('click', async () => {
    if (await authForSensitive('change', 'Trocar PIN')) changePinFlow();
    else settingsModal();
  });
  $('#toggleBioBtn')?.addEventListener('click', async () => {
    if (!lockCfg) return;
    if (lockCfg.useBiometric) {
      if (await authForSensitive('change', 'Desligar digital')) {
        lockCfg.useBiometric = false; saveLockCfg();
        toast('Digital desligada — a trava segue com PIN.');
      }
      settingsModal();
      return;
    }
    if (biometricStatus() !== 'available') {
      toast('Sem digital utilizável neste aparelho — a trava segue com PIN.');
      return;
    }
    const r = await requestBiometric('enable-test');
    if (r.ok) {
      lockCfg.useBiometric = true; saveLockCfg();
      toast('Digital ligada e testada ✓');
    } else toast('Não consegui testar a digital — ela continua desligada.');
    settingsModal();
  });
  $('#disableLockBtn')?.addEventListener('click', async () => {
    if (await authForSensitive('disable', 'Desativar trava')) {
      lockCfg = null;
      saveLockCfg();
      toast('Trava desativada.');
    }
    settingsModal();
  });
}
function enableLockFlow() {
  const status = biometricStatus();
  const canBio = status === 'available';
  openModal(`<h2>${ico('fingerprint')} Ativar trava</h2>
    <p style="color:var(--muted)">${canBio
      ? 'Primeiro você testa a <b>impressão digital</b> e define o <b>PIN de reserva</b>. A trava só liga se os dois derem certo — assim você nunca fica trancado para fora.'
      : 'Neste aparelho a trava vai ser só com <b>PIN</b> (sem digital utilizável). Define um PIN que você lembre: ele é a única chave.'}</p>
    <div class="field"><label>PIN (4 a 6 dígitos)</label>
      <input id="newPin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="••••"></div>
    <div class="field"><label>Repete o PIN</label>
      <input id="newPin2" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="••••"></div>
    <div class="time-row">
      <label for="newLockTimeout" style="color:var(--muted)">Travar</label>
      <select id="newLockTimeout">
        <option value="0">Sempre que sair</option>
        <option value="1">Após 1 min</option>
        <option value="5" selected>Após 5 min</option>
        <option value="15">Após 15 min</option>
        <option value="30">Após 30 min</option>
      </select>
    </div>
    ${canBio ? `<div class="switch-row"><div><b>Usar impressão digital</b>
      <small>Desbloqueio rápido; o PIN continua como reserva.</small></div>
      <button type="button" class="switch" role="switch" id="newLockBio" aria-checked="true"
        aria-label="Usar impressão digital"></button></div>` : ''}
    <p class="error" id="enableLockError" role="alert"></p>
    <div class="form-actions">
      <button type="button" class="btn ghost" id="enableLockCancel">Cancelar</button>
      <button type="button" class="btn primary" id="enableLockOk">${canBio ? 'Testar digital e ativar' : 'Ativar com PIN'}</button>
    </div>`);
  let useBio = canBio;
  $('#newLockBio')?.addEventListener('click', (e) => {
    useBio = !useBio;
    e.currentTarget.setAttribute('aria-checked', String(useBio));
    $('#enableLockOk').textContent = useBio ? 'Testar digital e ativar' : 'Ativar com PIN';
  });
  $('#enableLockCancel').addEventListener('click', settingsModal);
  $('#enableLockOk').addEventListener('click', async () => {
    const pin = $('#newPin').value, pin2 = $('#newPin2').value;
    const err = validPinFormat(pin) || (pin !== pin2 ? 'Os PINs não batem — confere e tenta de novo.' : null);
    if (err) { $('#enableLockError').textContent = err; return; }
    if (useBio) {
      const r = await requestBiometric('enable-test');
      if (!r.ok) {
        $('#enableLockError').textContent =
          'A digital não foi confirmada, então a trava NÃO foi ativada. Tenta de novo ou desliga a opção de digital para usar só o PIN.';
        return;
      }
    }
    lockCfg = {
      enabled: true, useBiometric: useBio,
      timeoutMin: Number($('#newLockTimeout').value),
      secureRecents: true, fails: 0, lockedUntil: 0,
      ...makePinRecord(pin),
    };
    saveLockCfg();
    closeModal();
    toast('Trava ativada ✓ Na próxima abertura, digital ou PIN.', 'party');
  });
}
function changePinFlow() {
  openModal(`<h2>${ico('shield')} Trocar PIN</h2>
    <div class="field"><label>Novo PIN (4 a 6 dígitos)</label>
      <input id="chgPin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="••••"></div>
    <div class="field"><label>Repete o novo PIN</label>
      <input id="chgPin2" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="••••"></div>
    <p class="error" id="chgPinError" role="alert"></p>
    <div class="form-actions">
      <button type="button" class="btn ghost" id="chgPinCancel">Cancelar</button>
      <button type="button" class="btn primary" id="chgPinOk">Salvar novo PIN</button>
    </div>`);
  $('#chgPinCancel').addEventListener('click', settingsModal);
  $('#chgPinOk').addEventListener('click', () => {
    const pin = $('#chgPin').value, pin2 = $('#chgPin2').value;
    const err = validPinFormat(pin) || (pin !== pin2 ? 'Os PINs não batem — confere e tenta de novo.' : null);
    if (err) { $('#chgPinError').textContent = err; return; }
    Object.assign(lockCfg, makePinRecord(pin), { fails: 0, lockedUntil: 0 });
    saveLockCfg();
    toast('PIN trocado ✓');
    settingsModal();
  });
}

/* ---------- extrato compartilhado direto para a toca. (1.4.3) ---------- */
function suggestAccountForFile(fileName) {
  const accounts = state.accounts.filter(a => !a.archived);
  if (!accounts.length) return null;
  const flat = normText(fileName || '').replace(/[^a-z0-9]+/g, ' ');
  for (const acc of accounts) {
    const tokens = normText((acc.name || '') + ' ' + (acc.institution || ''))
      .split(/[^a-z0-9]+/).filter(t => t.length >= 3);
    if (tokens.some(t => flat.includes(t))) return acc.id;
  }
  if (/mp[-_ ]?wallet|mercado ?pago/.test(flat)) {
    const mp = accounts.find(a => /mercado/.test(normText(a.name + ' ' + (a.institution || ''))));
    if (mp) return mp.id;
  }
  const last = localStorage.getItem(LAST_IMPORT_ACCOUNT_KEY);
  if (last && accounts.some(a => a.id === last)) return last;
  return accounts[0].id;
}
function openSharedImport(file, meta = {}) {
  if (appLocked || !bootLoaded) { pendingSharedImport = { file, meta }; return; }
  if (!state.accounts.filter(a => !a.archived).length) {
    pendingSharedImport = { file, meta };
    toast('Recebi o extrato! Cadastra uma conta primeiro que eu já abro a importação.');
    accountModal();
    return;
  }
  importModal({
    file,
    suggestedAccountId: suggestAccountForFile(file.name),
    notice: meta.multiple
      ? 'Você compartilhou mais de um arquivo — peguei o primeiro. Confere a conta de destino e a prévia: nada é importado sem tua confirmação.'
      : 'Extrato recebido pelo compartilhamento. Confere a conta de destino e a prévia: nada é importado sem tua confirmação.',
  });
}
function fileFromBase64(name, mime, base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name || 'extrato', { type: mime || 'application/octet-stream' });
}
window.__sharedFile = (payload) => {
  try {
    const file = fileFromBase64(payload.name, payload.mime, payload.base64);
    openSharedImport(file, { multiple: Boolean(payload.multiple) });
  } catch (e) {
    toast('Não consegui ler o arquivo compartilhado. Tenta de novo ou importa pelo botão Importar extrato.');
  }
};
window.__sharedFileError = (msg) => {
  if (appLocked) { pendingSharedImport = null; setTimeout(() => toast(msg), 600); return; }
  toast(msg);
};
async function checkPwaSharedFile() {
  const params = new URLSearchParams(location.search);
  const token = params.get('shared');
  if (params.get('share_error')) {
    toast('Não consegui receber o arquivo compartilhado. Tenta de novo ou importa pelo botão Importar extrato.');
    history.replaceState(null, '', location.pathname);
    return;
  }
  if (!token) return;
  history.replaceState(null, '', location.pathname);
  try {
    const data = await api('/api/shared/' + encodeURIComponent(token));
    openSharedImport(fileFromBase64(data.name, data.mime, data.base64),
      { multiple: Boolean(data.multiple) });
  } catch (e) {
    toast('O extrato compartilhado expirou ou já foi aberto. Compartilha de novo, por favor.');
  }
}

function importModal(opts = {}) {
  if (!state.accounts.filter(a => !a.archived).length) { toast('Cadastre uma conta primeiro.'); accountModal(); return; }
  const preselectId = opts.suggestedAccountId ||
    localStorage.getItem(LAST_IMPORT_ACCOUNT_KEY);
  openModal(`<h2>Importar extrato</h2>
    <p style="color:var(--muted)">Exporte o extrato do app do banco em <b>PDF</b>, <b>CSV</b> ou <b>OFX</b> e selecione aqui.
    Você revisa tudo antes de gravar, e duplicados são ignorados automaticamente.</p>
    ${opts.notice ? `<p class="import-notice">${ico('shield')} ${esc(opts.notice)}</p>` : ''}
    <div class="field"><label>Conta de destino</label><select id="importAccount">
      ${state.accounts.filter(a => !a.archived).map(a => `<option value="${a.id}" ${a.id === preselectId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
    <div class="field"><label id="importFileLabel">Arquivo do extrato</label>
      <label class="file-picker" for="importFile">
        <span class="file-picker-btn">Escolher arquivo</span>
        <span class="file-picker-name" id="importFileName">PDF, CSV ou OFX do banco</span>
        <input id="importFile" type="file" aria-labelledby="importFileLabel"
          accept=".pdf,.csv,.ofx,.txt,application/pdf,text/csv,application/octet-stream">
      </label></div>
    <div id="importPreview"></div>`);
  const showDiagnostic = (box, diag, file, headline) => {
    const kindName = { pdf: 'PDF', csv: 'CSV', ofx: 'OFX' }[diag.kind] || diag.kind;
    box.innerHTML = `<p class="error">${esc(headline)}</p>
      <p class="import-diag">Detectei um arquivo <b>${kindName}</b> de ${Math.max(1, Math.round((diag.size || 0) / 1024))} KB
      com <b>${diag.lineCount}</b> linhas de texto legíveis.${diag.note ? ' ' + esc(diag.note) : ''}</p>
      <div class="form-actions"><button class="btn" id="copyDiag" type="button">Copiar diagnóstico</button></div>
      <p class="import-diag">O diagnóstico tem números e nomes mascarados — pode mandar para a Muse
      para ela ajustar a leitura desse layout, sem enviar o extrato inteiro.</p>`;
    $('#copyDiag').addEventListener('click', async () => {
      const text = diagnosticText(diag, file && file.name);
      try { await navigator.clipboard.writeText(text); toast('Diagnóstico copiado.'); }
      catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); toast('Diagnóstico copiado.'); }
        catch (e2) { toast('Não consegui copiar automaticamente.'); }
        ta.remove();
      }
    });
  };
  const processImportFile = async (file, inputEl) => {
    if (!file) return;
    const box = $('#importPreview');
    const nameEl = $('#importFileName');
    if (nameEl) nameEl.textContent =
      `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`;
    box.innerHTML = '<p style="color:var(--muted)">Lendo o arquivo…</p>';
    let items, warnings = [], diagnostic = null, emptyReason = null;
    try {
      ({ items, warnings, diagnostic, emptyReason } = await parseImportFile(file));
    } catch (err) {
      const msg = err && err.message === 'pdf-com-senha'
        ? 'Esse PDF está protegido por senha e não consigo ler. Exporte o extrato em CSV ou OFX no app do banco, ou um PDF sem senha.'
        : err && err.message === 'pdf-sem-texto'
        ? 'Esse PDF parece ser uma imagem escaneada, sem texto para ler. Exporte o extrato em CSV ou OFX no app do banco que eu importo na hora.'
        : 'Não consegui ler esse arquivo. Confira se é o extrato em PDF, CSV ou OFX.';
      if (err && err.diagnostic) showDiagnostic(box, err.diagnostic, file, msg);
      else box.innerHTML = `<p class="error">${msg}</p>`;
      if (inputEl) inputEl.value = '';
      return;
    }
    if (!items.length) {
      showDiagnostic(box, diagnostic || importDiagnostic('csv', file.size, []), file,
        emptyReason === 'sem-transacoes'
          ? 'Esse extrato não tem lançamentos no período selecionado — o próprio arquivo diz isso. Exporta um período com movimentação, ou outro formato do mesmo período, que eu importo.'
          : 'Não encontrei lançamentos nesse arquivo.');
      if (inputEl) inputEl.value = '';
      return;
    }
    let previewLimit = 100;
    let onlyUncategorized = false;
    const selectedPreview = new Set();
    let bulkCategory = 'Alimentação';
    let lastManual = null;
    let aiStatus = '';
    let aiBusy = false;
    const renderPreview = () => {
      const categorized = items.filter(it => it.category && it.category !== 'Outros').length;
      const toReview = items.length - categorized;
      const visibleIdx = items.map((it, i) => i)
        .filter(i => !onlyUncategorized || items[i].category === 'Outros');
      const shownIdx = visibleIdx.slice(0, previewLimit);
      const confMark = (it) => it.category === 'Outros'
        ? `<span class="cat-conf low" title="Sem categoria — revise">${ico('help')}</span>`
        : it.categoryConfidence === 'media'
          ? `<span class="cat-conf mid" title="${esc(it.categoryReason || 'Sugestão para conferir')}">${ico('spark')}</span>`
          : `<span class="cat-conf high" title="${esc(it.categoryReason || 'Categoria reconhecida')}"></span>`;
      box.innerHTML = `<p><b>${items.length}</b> lançamentos encontrados · <b>${categorized} de ${items.length} categorizados</b>${toReview ? ` · <b>${toReview} para revisar</b>` : ' · tudo categorizado '}</p>
        ${warnings.length ? `<p class="import-warn">${ico('alert')} ${esc(warnings.join(' '))}</p>` : ''}
        <div class="preview-tools">
          <button class="btn small${onlyUncategorized ? ' primary' : ''}" id="previewOnlyOutros" type="button" aria-pressed="${onlyUncategorized}">${onlyUncategorized ? '✓ Só sem categoria' : 'Só sem categoria'} (${toReview})</button>
          <button class="btn small ai-cat-btn" id="aiCategorize" type="button" ${aiBusy || !toReview ? 'disabled' : ''}>${ico('spark')} Categorizar com IA${state.aiConfigured ? '' : ' (sem chave)'}</button>
        </div>
        <p class="import-diag" id="aiCatStatus">${esc(aiStatus || (toReview
          ? (state.aiConfigured
            ? 'O Nico pode tentar categorizar os ' + toReview + ' sem categoria, em lotes, só com as descrições mascaradas. Você revisa antes de importar.'
            : 'Para categorizar com IA, cole sua chave gratuita do Groq em Ajustes. Sem ela, o motor local já categorizou o que reconheceu — o resto você revisa aqui.')
          : 'Nada sem categoria por aqui.'))}</p>
        ${selectedPreview.size ? `<div class="preview-bulk">
            <span><b>${selectedPreview.size}</b> selecionado${selectedPreview.size === 1 ? '' : 's'}</span>
            <span id="bulkCatDropdown"></span>
            <button class="btn small primary" id="bulkApply" type="button">Aplicar</button>
            <button class="btn small ghost" id="bulkClear" type="button">Limpar</button>
          </div>` : ''}
        ${lastManual && lastManual.similar.length ? `<div class="preview-bulk">
            <span>Aplicar <b>${esc(lastManual.category)}</b> aos ${lastManual.similar.length} parecidos?</span>
            <button class="btn small primary" id="applySimilar" type="button">Aplicar aos parecidos</button>
            <button class="btn small ghost" id="dismissSimilar" type="button">Não</button>
          </div>` : ''}
        <div class="preview-list">${shownIdx.map((i) => { const it = items[i]; const similar = similarImportItems(items, i); return `
          <div class="preview-item${selectedPreview.has(i) ? ' selected' : ''}">
            <input type="checkbox" class="preview-check" data-select="${i}" ${selectedPreview.has(i) ? 'checked' : ''} aria-label="Selecionar lançamento ${i + 1}">
            <input type="date" class="preview-date" data-date="${i}" value="${it.date}" aria-label="Data do lançamento ${i + 1}">
            <span class="preview-desc" title="${esc(it.description)}">${brandLogo(it.description, 'small')}${it.warning ? `<span class="warn-flag" title="${esc(it.warning)}">${ico('alert')}</span> ` : ''}${esc(it.description)}<small>${confMark(it)} ${esc(it.categoryReason || '')}</small></span>
            <span class="money-wrap small"><span class="money-prefix">${it.type === 'entrada' ? '+' : '−'} R$</span><input class="money-input" data-amount="${i}" type="text" inputmode="numeric" value="${formatCentsBR(Math.round(it.amount * 100))}" data-cents="${Math.round(it.amount * 100)}" aria-label="Valor do lançamento ${i + 1}"></span>
            <span data-cat-dd="${i}"></span>
            ${similar.length > 1 ? `<button class="btn small ghost preview-similar" data-similar="${i}" type="button">Parecidos (${similar.length})</button>` : ''}
          </div>`; }).join('') || '<p class="import-diag">Nenhum item neste filtro.</p>'}</div>
        ${visibleIdx.length > previewLimit ? `<button class="btn" id="previewMore" type="button">Mostrar mais (${visibleIdx.length - previewLimit} restantes)</button>` : ''}
        <div class="form-actions">
          <button class="btn primary" id="confirmImport" type="button">Importar ${items.length}</button>
        </div>`;
      bindMoneyInputs(box);
      $$('#importPreview [data-amount]').forEach(el => el.addEventListener('input', () => {
        items[Number(el.dataset.amount)].amount = moneyValue(el);
      }));
      $$('#importPreview [data-date]').forEach(el => el.addEventListener('change', () => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) items[Number(el.dataset.date)].date = el.value;
      }));
      $$('#importPreview [data-select]').forEach(el => el.addEventListener('change', () => {
        const i = Number(el.dataset.select);
        if (el.checked) selectedPreview.add(i); else selectedPreview.delete(i);
        renderPreview();
      }));
      $$('#importPreview [data-similar]').forEach(el => el.addEventListener('click', () => {
        similarImportItems(items, Number(el.dataset.similar)).forEach(i => selectedPreview.add(i));
        renderPreview();
        toast('Parecidos selecionados — escolhe a categoria e toca em Aplicar.');
      }));
      $$('#importPreview [data-cat-dd]').forEach(el => {
        const i = Number(el.dataset.catDd);
        categoryDropdown(el, items[i].category, (cat) => {
          items[i].category = cat;
          items[i].categoryConfidence = 'alta';
          items[i].categorySource = 'manual';
          items[i].categoryReason = 'Categoria escolhida por você.';
          const similar = similarImportItems(items, i).filter(j => j !== i && items[j].category !== cat);
          lastManual = similar.length ? { index: i, category: cat, similar } : null;
          renderPreview();
        }, { includeAll: false });
      });
      const bulkEl = $('#bulkCatDropdown');
      if (bulkEl) categoryDropdown(bulkEl, bulkCategory, (cat) => { bulkCategory = cat; }, { includeAll: false });
      $('#bulkApply')?.addEventListener('click', () => {
        let n = 0;
        for (const i of selectedPreview) {
          items[i].category = bulkCategory;
          items[i].categoryConfidence = 'alta';
          items[i].categorySource = 'manual';
          items[i].categoryReason = 'Categoria aplicada em massa por você.';
          n++;
        }
        selectedPreview.clear(); lastManual = null;
        renderPreview();
        toast(`${n} ${n === 1 ? 'item categorizado' : 'itens categorizados'} como ${bulkCategory}.`);
      });
      $('#bulkClear')?.addEventListener('click', () => { selectedPreview.clear(); renderPreview(); });
      $('#applySimilar')?.addEventListener('click', () => {
        if (!lastManual) return;
        for (const i of lastManual.similar) {
          items[i].category = lastManual.category;
          items[i].categoryConfidence = 'alta';
          items[i].categorySource = 'manual';
          items[i].categoryReason = 'Mesma categoria dos parecidos, aplicada por você.';
        }
        toast(`${lastManual.similar.length} parecidos categorizados como ${lastManual.category}.`);
        lastManual = null;
        renderPreview();
      });
      $('#dismissSimilar')?.addEventListener('click', () => { lastManual = null; renderPreview(); });
      $('#previewOnlyOutros').addEventListener('click', () => {
        onlyUncategorized = !onlyUncategorized;
        previewLimit = 100;
        renderPreview();
      });
      const moreBtn = $('#previewMore');
      if (moreBtn) moreBtn.addEventListener('click', () => { previewLimit += 100; renderPreview(); });
      $('#aiCategorize').addEventListener('click', async () => {
        const targets = items.map((it, i) => ({ it, i })).filter(({ it }) => it.category === 'Outros');
        if (!targets.length) { aiStatus = 'Nada sem categoria — o Nico não precisa entrar aqui.'; renderPreview(); return; }
        if (!state.aiConfigured) {
          aiStatus = 'O Nico ainda não tem chave de IA: toque em Ajustes e cole sua chave gratuita do Groq (começa com gsk_). Sem ela, vale o motor local e a revisão manual aqui.';
          renderPreview();
          toast('Cole a chave do Groq em Ajustes para categorizar com IA.');
          return;
        }
        aiBusy = true;
        let done = 0, applied = 0, failed = null;
        try {
          for (let start = 0; start < targets.length; start += 40) {
            const batch = targets.slice(start, start + 40);
            aiStatus = `Nico categorizando com IA… ${done} de ${targets.length} itens sem categoria.`;
            renderPreview();
            const { suggestions } = await api('/api/categorize', { method: 'POST',
              body: JSON.stringify({ items: batch.map(({ it }) => ({ description: maskForAI(it.description), type: it.type })) }) });
            for (const [k, cat] of Object.entries(suggestions || {})) {
              const target = batch[Number(k)];
              if (target && cat && cat !== 'Outros') {
                target.it.category = cat;
                target.it.categoryConfidence = 'media';
                target.it.categorySource = 'ia';
                target.it.categoryReason = 'Sugestão do Nico (IA) — confira.';
                applied++;
              }
            }
            done += batch.length;
          }
        } catch (err) { failed = err; }
        aiBusy = false;
        aiStatus = failed
          ? `${failed.message} ${applied ? `Antes do erro, ${applied} sugestões entraram e ficaram na prévia.` : 'Nenhuma sugestão foi aplicada.'}`
          : `Nico sugeriu categoria para ${applied} de ${targets.length} itens. Revisa os marcados com  antes de importar — o que ele não reconheceu continua em Outros.`;
        renderPreview();
        toast(failed ? 'A IA não terminou — vê o aviso na prévia.' : `IA categorizou ${applied} de ${targets.length}. Revisa antes de importar.`);
      });
      $('#confirmImport').addEventListener('click', async () => {
        try {
          const clean = items.map(({ warning, categoryConfidence, categorySource, categoryReason, merchantKey: _mk, ...rest }) => rest);
          localStorage.setItem(LAST_IMPORT_ACCOUNT_KEY, $('#importAccount').value);
          const r = await api('/api/import', { method: 'POST', body: JSON.stringify({ accountId: $('#importAccount').value, items: clean }) });
          closeModal();
          toast(`Importados ${r.inserted} · duplicados ignorados ${r.duplicates}${r.invalid ? ' · inválidos ' + r.invalid : ''}.`);
          await loadState();
        } catch (err) { toast(err.message); }
      });
    };
    renderPreview();
  };
  $('#importFile').addEventListener('change', (e) =>
    processImportFile(e.target.files[0], e.target));
  if (opts.file) processImportFile(opts.file, null);
}

/* ---------- Nico, metas, limites e organização (1.2.0) ---------- */
const IS_ANDROID = Boolean(window.Android && window.Android.saveBackup);
const NOTIF_DEFAULTS = { weekly: true, daily: false, dailyTime: '20:00', goals: true, limits: true, commitments: true };
const notifSettings = () => ({ ...NOTIF_DEFAULTS, ...(state.notifSettings || {}) });
const normText = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const activeAccounts = () => state.accounts.filter(a => !a.archived);
const GOAL_ICONS = ['target', 'laptop', 'home', 'car', 'plane', 'grad', 'ring', 'phone', 'lifebuoy', 'gift'];
const GOAL_ICON_LEGACY = { '🎯':'target','💻':'laptop','🏠':'home','🚗':'car','✈️':'plane','✈':'plane','🎓':'grad','💍':'ring','📱':'phone','🛟':'lifebuoy','🎁':'gift' };
const goalIco = (i) => GOAL_ICONS.includes(i) ? i : (GOAL_ICON_LEGACY[i] || 'target');
const GOAL_COLORS = ['#2fbf71', '#d9a441', '#c46a8a', '#7a9e7e', '#6f8fa3', '#e07856'];

function goalMath(goal) {
  const target = Number(goal.target || 0), saved = Number(goal.saved || 0);
  const remaining = Math.max(0, target - saved);
  const pct = target > 0 ? Math.min(100, saved / target * 100) : 0;
  let days = null, perDay = null, perWeek = null, perMonth = null;
  if (goal.deadline) {
    days = Math.max(0, Math.ceil((new Date(goal.deadline + 'T12:00:00') - new Date(todayISO() + 'T12:00:00')) / 864e5));
    if (remaining > 0) {
      perDay = days > 0 ? remaining / days : remaining;
      perWeek = perDay * 7; perMonth = perDay * 30.44;
    } else { perDay = perWeek = perMonth = 0; }
  }
  let forecast = null;
  const contribs = (goal.contributions || []).filter(c => c.amount > 0);
  if (remaining > 0 && contribs.length) {
    const cutoff = Date.now() - 30 * 864e5;
    const recent = contribs.filter(c => new Date(c.date + 'T12:00:00').getTime() >= cutoff)
      .reduce((s, c) => s + c.amount, 0);
    let pace = recent / 30;
    if (!pace && goal.createdAt) {
      const ageDays = Math.max(1, (Date.now() - goal.createdAt) / 864e5);
      pace = contribs.reduce((s, c) => s + c.amount, 0) / ageDays;
    }
    if (pace > 0) forecast = new Date(Date.now() + remaining / pace * 864e5).toISOString().slice(0, 10);
  }
  return { target, saved, remaining, pct, days, perDay, perWeek, perMonth, forecast };
}
function renderGoals() {
  const box = $('#goalsList'); if (!box) return;
  const goals = state.goals || [], limits = state.limits || [];
  const totalSaved = goals.reduce((s, g) => s + Number(g.saved || 0), 0);
  const totalTarget = goals.reduce((s, g) => s + Number(g.target || 0), 0);
  const next = goals.filter(g => goalMath(g).remaining > 0)
    .sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')))[0];
  $('#goalsSummary').innerHTML = `
    <div><small>Guardado nas metas</small><strong>${fmt(totalSaved)}</strong></div>
    <div><small>Objetivo total</small><strong>${fmt(totalTarget)}</strong></div>
    <div><small>Próxima meta</small><strong>${next ? esc(next.name) : '—'}</strong></div>`;
  box.innerHTML = goals.length ? goals.map(g => {
    const m = goalMath(g);
    const plan = m.remaining <= 0 ? `<svg class="goal-party" aria-hidden="true"><use href="#nico-party"/></svg>Meta batida! O Nico tá orgulhoso.`
      : m.perDay != null ? (m.days > 0
          ? `Faltam <b>${fmt(m.remaining)}</b> em ${m.days} dia${m.days === 1 ? '' : 's'}: <b>${fmt(m.perDay)}/dia</b> · ${fmt(m.perWeek)}/semana · ${fmt(m.perMonth)}/mês.`
          : `O prazo chegou e faltam <b>${fmt(m.remaining)}</b>. Um aporte hoje resolve ou ajuste o prazo.`)
      : `Faltam <b>${fmt(m.remaining)}</b>. Sem prazo definido — o Nico pode dividir por dia se você editar e colocar uma data.`;
    const forecast = m.forecast && m.remaining > 0
      ? `<br>No ritmo dos aportes, previsão de concluir em <b>${new Date(m.forecast + 'T12:00:00').toLocaleDateString('pt-BR')}</b>.` : '';
    return `<article class="goal-card" style="--gc:${esc(g.color || '#2fbf71')}">
      <div class="goal-top"><span class="goal-icon" aria-hidden="true">${ico(goalIco(g.icon))}</span>
        <div style="min-width:0"><h3>${esc(g.name)}</h3>
        <small>${g.deadline ? 'até ' + new Date(g.deadline + 'T12:00:00').toLocaleDateString('pt-BR') : 'sem prazo'}</small></div>
        <span class="goal-pct">${Math.floor(m.pct)}%</span></div>
      <div class="goal-bar" role="progressbar" aria-valuenow="${Math.round(m.pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="Progresso da meta ${esc(g.name)}"><i style="width:${m.pct}%"></i></div>
      <div class="goal-values"><b>${fmt(m.saved)}</b><span>de ${fmt(m.target)}</span></div>
      <p class="goal-plan">${plan}${forecast}</p>
      <div class="goal-actions">
        <button class="btn primary small" data-goal-add="${g.id}">Aportar</button>
        <button class="btn small" data-goal-withdraw="${g.id}">Retirar</button>
        <button class="btn small ghost" data-goal-edit="${g.id}">Editar</button>
      </div></article>`;
  }).join('')
    : '<div class="goals-empty">Nenhuma meta ainda. Crie a primeira ou peça pro Nico: “cria uma meta de 500 pro notebook”.</div>';
  $$('#goalsList [data-goal-add]').forEach(b => b.addEventListener('click', () =>
    contributionModal(goals.find(g => g.id === b.dataset.goalAdd), 'aporte')));
  $$('#goalsList [data-goal-withdraw]').forEach(b => b.addEventListener('click', () =>
    contributionModal(goals.find(g => g.id === b.dataset.goalWithdraw), 'retirada')));
  $$('#goalsList [data-goal-edit]').forEach(b => b.addEventListener('click', () =>
    goalModal(goals.find(g => g.id === b.dataset.goalEdit))));
  const s = summary(state.month);
  $('#limitsBox').innerHTML = '<h3>Limites por categoria · ' + esc(monthName(state.month)) + '</h3>' +
    (limits.length ? limits.map(l => {
      const used = s.porCategoria[l.category] || 0;
      const pct = l.amount > 0 ? used / l.amount * 100 : 0;
      const cls = pct >= 100 ? 'over' : pct >= 80 ? 'warn' : '';
      const stateText = pct >= 100 ? `Limite estourado em ${fmt(used - l.amount)}`
        : pct >= 80 ? `${Math.round(pct)}% do limite — restam ${fmt(l.amount - used)}`
        : `${Math.round(pct)}% do limite · restam ${fmt(l.amount - used)}`;
      return `<div class="limit-row ${cls}">
        <div class="limit-head"><b>${esc(l.category)}</b><span>${fmt(used)} / ${fmt(l.amount)}</span>
          <span class="limit-actions"><button data-limit-edit="${l.id}" aria-label="Editar limite de ${esc(l.category)}">${ico('edit')}</button>
          <button data-limit-del="${l.id}" aria-label="Excluir limite de ${esc(l.category)}">${ico('trash')}</button></span></div>
        <div class="limit-bar"><i style="width:${Math.min(100, pct)}%"></i></div>
        <span class="limit-state">${stateText}</span></div>`;
    }).join('')
    : '<p style="color:var(--muted);margin:0">Nenhum limite ainda. O Nico pode sugerir tetos pela média dos meses anteriores em “Organizar meus gastos”.</p>');
  $$('#limitsBox [data-limit-edit]').forEach(b => b.addEventListener('click', () =>
    limitModal(limits.find(l => l.id === b.dataset.limitEdit))));
  $$('#limitsBox [data-limit-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Excluir este limite?')) return;
    await api('/api/limits/' + b.dataset.limitDel, { method: 'DELETE' });
    toast('Limite excluído.'); await loadState();
  }));
}
function goalModal(goal = null, preset = null) {
  const d = goal || preset || {};
  let icon = goalIco(d.icon);
  openModal(`<h2>${goal ? 'Editar meta' : 'Nova meta'}</h2>
  <form id="goalForm">
    <div class="field"><label>Nome</label><input name="name" placeholder="Ex.: Notebook, reserva, viagem" value="${esc(d.name || '')}" required maxlength="50"></div>
    <div class="field-row">
      ${moneyInput('target', 'Valor alvo', d.target)}
      ${moneyInput('saved', 'Já guardado', d.saved)}
    </div>
    <div class="field-row">
      <div class="field"><label>Prazo (opcional)</label><input name="deadline" type="date" value="${d.deadline || ''}"></div>
      <div class="field"><label>Cor</label><input name="color" type="color" value="${d.color || '#2fbf71'}" style="height:48px;padding:4px"></div>
    </div>
    <div class="field"><label>Ícone</label><div class="icon-picker" id="goalIcons">
      ${GOAL_ICONS.map(i => `<button type="button" data-icon="${i}" class="${i === icon ? 'selected' : ''}" aria-label="Ícone da meta">${ico(i)}</button>`).join('')}
    </div></div>
    <p style="color:var(--muted);font-size:.88rem">Com prazo, o app divide o que falta por dia, semana e mês pra você acompanhar sem fazer conta.</p>
    <div class="form-actions">
      ${goal ? '<button type="button" class="btn ghost" id="delGoal">Excluir</button>' : ''}
      <button type="button" class="btn" id="goalCancel">Cancelar</button>
      <button class="btn primary" type="submit">Salvar meta</button>
    </div>
  </form>`);
  $$('#goalIcons button').forEach(b => b.addEventListener('click', () => {
    icon = b.dataset.icon;
    $$('#goalIcons button').forEach(x => x.classList.toggle('selected', x === b));
  }));
  $('#goalCancel').addEventListener('click', closeModal);
  $('#goalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { name: f.get('name'), target: moneyValue($('[name="target"]', e.target)),
      saved: moneyValue($('[name="saved"]', e.target)), deadline: f.get('deadline') || null,
      color: f.get('color'), icon };
    if (!(payload.target > 0)) { toast('O valor alvo precisa ser maior que zero.'); return; }
    try {
      await api(goal ? '/api/goals/' + goal.id : '/api/goals',
        { method: goal ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      closeModal(); toast('Meta salva '); await loadState();
    } catch (err) { toast(err.message); }
  });
  $('#delGoal')?.addEventListener('click', async () => {
    if (!confirm('Excluir esta meta? Lançamentos de aportes já feitos nas contas continuam no histórico.')) return;
    await api('/api/goals/' + goal.id, { method: 'DELETE' });
    closeModal(); toast('Meta excluída.'); await loadState();
  });
}
function contributionModal(goal, kind = 'aporte') {
  if (!goal) return;
  const isAdd = kind === 'aporte';
  openModal(`<h2>${isAdd ? 'Aportar' : 'Retirar'} · ${esc(goal.name)}</h2>
  <form id="contribForm">
    ${moneyInput('amount', isAdd ? 'Valor do aporte' : 'Valor da retirada')}
    <div class="field"><label>Conta (opcional)</label>
      <select name="accountId"><option value="">Só registrar na meta</option>
      ${activeAccounts().map(a => `<option value="${a.id}">${esc(a.name)} · ${fmt(a.balance)}</option>`).join('')}</select></div>
    <div class="field"><label>Data</label><input name="date" type="date" value="${todayISO()}" required></div>
    <p style="color:var(--muted);font-size:.88rem">${isAdd
      ? 'Se escolher uma conta, lanço a saída nela como “Aporte meta” para o saldo não contar o dinheiro duas vezes. Sem conta, só a meta é atualizada.'
      : 'Se escolher uma conta, lanço a entrada nela como “Retirada da meta”. Sem conta, só a meta é atualizada.'}</p>
    <div class="form-actions">
      <button type="button" class="btn" id="contribCancel">Cancelar</button>
      <button class="btn primary" type="submit">${isAdd ? 'Aportar' : 'Retirar'}</button>
    </div>
  </form>`);
  $('#contribCancel').addEventListener('click', closeModal);
  $('#contribForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const amount = moneyValue($('[name="amount"]', e.target));
    if (!(amount > 0)) { toast('Informe um valor maior que zero.'); return; }
    try {
      const wasDone = goal.saved >= goal.target;
      await api('/api/goals/' + goal.id + '/contribute', { method: 'POST', body: JSON.stringify({
        amount, kind, accountId: f.get('accountId') || null, date: f.get('date') }) });
      const hitGoal = isAdd && !wasDone && goal.saved + amount >= goal.target;
      closeModal();
      if (hitGoal) toast(`META BATIDA! “${goal.name}” completa. A toca tá orgulhosa.`, 'party');
      else toast(isAdd ? 'Aporte registrado ' : 'Retirada registrada.');
      await loadState();
    } catch (err) { toast(err.message); }
  });
}
function limitModal(limit = null, preset = null) {
  const d = limit || preset || {};
  openModal(`<h2>${limit ? 'Editar limite' : 'Novo limite'}</h2>
  <form id="limitForm">
    <div class="field"><label>Categoria</label><div id="limitCatDropdown"></div></div>
    ${moneyInput('amount', 'Teto mensal', d.amount)}
    <p style="color:var(--muted);font-size:.88rem">O app avisa na tela ao passar de 80% e de 100% do teto no mês.</p>
    <div class="form-actions">
      <button type="button" class="btn" id="limitCancel">Cancelar</button>
      <button class="btn primary" type="submit">Salvar limite</button>
    </div>
  </form>`);
  const cat = categoryDropdown($('#limitCatDropdown'), d.category || 'Alimentação', () => {}, { includeAll: false });
  $('#limitCancel').addEventListener('click', closeModal);
  $('#limitForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = moneyValue($('[name="amount"]', e.target));
    if (!(amount > 0)) { toast('Informe um teto maior que zero.'); return; }
    try {
      await api('/api/limits', { method: 'POST', body: JSON.stringify({ category: cat.value, amount }) });
      closeModal(); toast('Limite salvo.'); await loadState();
    } catch (err) { toast(err.message); }
  });
}

/* resumo mínimo para as notificações nativas (só no aparelho) */
function nativeSummaryPayload() {
  const s = summary(state.month);
  const top = Object.entries(s.porCategoria).sort((a, b) => b[1] - a[1])[0];
  const goals = (state.goals || []).map(g => { const m = goalMath(g); return {
    name: g.name, pct: Math.round(m.pct), remaining: m.remaining, deadline: g.deadline || null,
    perDay: m.perDay }; });
  const limits = (state.limits || []).map(l => ({ category: l.category, amount: l.amount,
    used: s.porCategoria[l.category] || 0 }));
  return { month: state.month, entradas: s.entradas, gastos: s.gastos, sobra: s.sobra,
    commitments: pendingCommitmentsList().slice(0, 20).map(c => ({
      id: c.id, kind: c.kind, description: c.description, amount: c.amount, date: c.date })),
    projecaoFimDoMes: projectionClient().projecao,
    saldoTotal: activeAccounts().reduce((x, a) => x + a.balance, 0),
    topCategory: top ? top[0] : null, topCategoryValue: top ? top[1] : 0,
    goals, limits, settings: notifSettings(), updatedAt: Date.now() };
}
function syncNativeSummary() {
  try {
    if (window.Android && Android.updateFinanceSummary)
      Android.updateFinanceSummary(JSON.stringify(nativeSummaryPayload()));
  } catch (e) { /* ponte ausente na web */ }
}
async function saveNotifSettings(patch) {
  state.notifSettings = { ...notifSettings(), ...patch };
  try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ notifSettings: state.notifSettings }) }); } catch (e) {}
  try {
    if (window.Android && Android.updateNotificationSettings)
      Android.updateNotificationSettings(JSON.stringify(state.notifSettings));
  } catch (e) {}
  syncNativeSummary();
}

/* ---------- Meu Pluggy / Open Finance pessoal (1.4.5) ----------
   Opcional por conta: conta conectada sincroniza; conta manual segue com
   lançamento e importação de extrato como sempre. Mesmo conectada, a
   importação manual continua disponível e a anti-duplicação cruza as fontes.
   Credenciais: Android = só neste aparelho (fora do backup); PWA = só no
   servidor (proxy autenticado), nunca no frontend/ZIP. A senha do banco
   nunca é pedida pela toca. — a autorização acontece no banco/Meu Pluggy. */
const PLUGGY_CFG_KEY = 'pf_pluggy_cfg_v1';
const PLUGGY_API = 'https://api.pluggy.ai';
let pluggyDiscovery = null;
let pluggySyncing = false;
let pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };

function pluggyLocalCfg() {
  try { return JSON.parse(localStorage.getItem(PLUGGY_CFG_KEY) || 'null') || {}; }
  catch (e) { return {}; }
}
function pluggyPublicMeta() {
  if (IS_ANDROID) {
    const c = pluggyLocalCfg();
    return { configured: Boolean(c.clientId && c.clientSecret && (c.itemIds || []).length),
      itemIds: Array.isArray(c.itemIds) ? c.itemIds : [],
      lastSyncAt: c.lastSyncAt || null, lastAutoSyncDate: c.lastAutoSyncDate || null,
      firstSyncDone: Boolean(c.firstSyncDone), itemStatus: c.itemStatus || {} };
  }
  return state.pluggy || { configured: false, itemIds: [], lastSyncAt: null,
    lastAutoSyncDate: null, firstSyncDone: false, itemStatus: {} };
}
function pluggyParseItemIds(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))].slice(0, 10);
}
async function pluggySaveCredentials(creds) {
  if (IS_ANDROID) {
    const c = { ...pluggyLocalCfg(), itemIds: creds.itemIds };
    if (creds.clientId) c.clientId = creds.clientId;
    if (creds.clientSecret) c.clientSecret = creds.clientSecret;
    localStorage.setItem(PLUGGY_CFG_KEY, JSON.stringify(c));
    state.pluggy = pluggyPublicMeta();
    return state.pluggy;
  }
  const meta = await api('/api/pluggy/config', { method: 'POST', body: JSON.stringify(creds) });
  state.pluggy = meta;
  return meta;
}
async function pluggySaveMeta(patch) {
  if (IS_ANDROID) {
    const c = { ...pluggyLocalCfg(), ...patch };
    localStorage.setItem(PLUGGY_CFG_KEY, JSON.stringify(c));
    state.pluggy = pluggyPublicMeta();
    return state.pluggy;
  }
  const meta = await api('/api/pluggy/meta', { method: 'POST', body: JSON.stringify(patch) });
  state.pluggy = meta;
  return meta;
}
function pluggyErrorMessage(status, data, context) {
  const code = String((data && (data.codeDescription || data.code)) || '');
  const msg = String((data && data.message) || '');
  if (code.includes('USER_AUTHORIZATION_EXPIRED') || code.includes('USER_AUTHORIZATION_REVOKED') ||
      /consent|authorization expired|autoriza/i.test(msg))
    return 'O consentimento dessa conta venceu ou foi revogado. Reconecta ela no Meu Pluggy (autorizando de novo no banco) — enquanto isso ela segue funcionando manual, sem perder nada.';
  if (status === 401 || status === 403)
    return 'A Pluggy recusou as credenciais. Confere o Client ID e o Client Secret copiados do Meu Pluggy (Acesso à API) — sem espaços a mais.';
  if (status === 404)
    return context === 'item'
      ? 'Não achei esse Item ID na Pluggy. Confere se copiou o itemId da conexão certa no Meu Pluggy e se ela está selecionada em “Acesso à API”.'
      : 'Não achei esse dado na Pluggy (pode ter mudado depois de reconectar). Testa a conexão de novo em Ajustes.';
  if (status === 429)
    return 'A Pluggy pediu uma pausa por excesso de chamadas. Espera alguns minutos e sincroniza de novo — nada foi apagado.';
  if (status === 400 && /clientId must be a UUID/i.test(msg))
    return 'O Client ID não parece válido (ele tem formato de código com hífens). Copia de novo do Meu Pluggy, em “Acesso à API”.';
  if (status >= 500)
    return 'A Pluggy está com instabilidade agora. Tenta de novo mais tarde — tuas contas seguem manuais enquanto isso.';
  return 'A Pluggy respondeu um erro' + (status ? ' (' + status + ')' : '') +
    (msg ? ': ' + msg.slice(0, 160) : '.') + ' Nada foi apagado; tenta de novo ou segue manual.';
}
async function pluggyDirectAuth(creds) {
  if (pluggyApiKeyCache.key && pluggyApiKeyCache.clientId === creds.clientId &&
      Date.now() < pluggyApiKeyCache.expiresAt) return pluggyApiKeyCache.key;
  let res;
  try {
    res = await fetch(PLUGGY_API + '/auth', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: creds.clientId, clientSecret: creds.clientSecret }) });
  } catch (e) {
    const err = new Error('Sem internet para falar com a Pluggy. Confere a conexão e tenta de novo — o app segue funcionando manual.');
    err.code = 'NETWORK'; throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.apiKey) {
    const err = new Error(pluggyErrorMessage(res.status, data, 'auth'));
    err.status = res.status; err.data = data; throw err;
  }
  pluggyApiKeyCache = { key: data.apiKey, clientId: creds.clientId, expiresAt: Date.now() + 100 * 60 * 1000 };
  return data.apiKey;
}
async function pluggyApi(path, credsOverride) {
  if (!IS_ANDROID) {
    try {
      return await api('/api/pluggy/proxy', { method: 'POST',
        body: JSON.stringify({ path, credentials: credsOverride || null }) });
    } catch (e) {
      if (e.data && e.data.pluggy) {
        const err = new Error(pluggyErrorMessage(e.status, e.data.pluggy,
          path.startsWith('/items/') ? 'item' : 'data'));
        err.status = e.status; err.data = e.data.pluggy; throw err;
      }
      throw e;
    }
  }
  const saved = pluggyLocalCfg();
  const creds = credsOverride && credsOverride.clientId
    ? { clientId: credsOverride.clientId,
        clientSecret: credsOverride.clientSecret || saved.clientSecret }
    : { clientId: saved.clientId, clientSecret: saved.clientSecret };
  if (!creds.clientId || !creds.clientSecret)
    throw new Error('Faltam as credenciais do Meu Pluggy em Ajustes → Bancos conectados.');
  const apiKey = await pluggyDirectAuth(creds);
  let res;
  try {
    res = await fetch(PLUGGY_API + path, { headers: { 'X-API-KEY': apiKey } });
  } catch (e) {
    const err = new Error('Sem internet para falar com a Pluggy. Confere a conexão e tenta de novo — o app segue funcionando manual.');
    err.code = 'NETWORK'; throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };
    const err = new Error(pluggyErrorMessage(res.status, data,
      path.startsWith('/items/') ? 'item' : 'data'));
    err.status = res.status; err.data = data; throw err;
  }
  return data;
}
function pluggyItemState(item) {
  if (!item) return { kind: 'erro', label: 'não encontrado' };
  const code = String((item.error && item.error.code) || item.executionStatus || '');
  const exp = item.consentExpiresAt ? new Date(item.consentExpiresAt) : null;
  if (code.includes('USER_AUTHORIZATION_EXPIRED') || code.includes('USER_AUTHORIZATION_REVOKED') ||
      (exp && exp.getTime() < Date.now()))
    return { kind: 'consentimento', label: 'consentimento vencido — reconectar no Meu Pluggy' };
  if (item.status === 'LOGIN_ERROR')
    return { kind: 'erro', label: 'erro de acesso — reconectar no Meu Pluggy' };
  if (item.status === 'UPDATING' || item.status === 'WAITING_USER_INPUT' || item.status === 'WAITING_USER_ACTION')
    return { kind: 'atualizando', label: 'atualizando no Meu Pluggy' };
  if (exp && exp.getTime() - Date.now() < 30 * 864e5)
    return { kind: 'vencendo', label: 'consentimento vence em ' + exp.toLocaleDateString('pt-BR') };
  if (item.status === 'OUTDATED' || item.executionStatus === 'ERROR')
    return { kind: 'erro', label: 'última atualização falhou no Meu Pluggy' };
  return { kind: 'ok', label: 'conectada' };
}
function pluggySubtypeLabel(acc) {
  if (acc.type === 'CREDIT' || acc.subtype === 'CREDIT_CARD') return 'Cartão de crédito';
  if (acc.subtype === 'SAVINGS_ACCOUNT') return 'Poupança';
  if (acc.subtype === 'CHECKING_ACCOUNT') return 'Conta corrente';
  return 'Conta';
}
function pluggyAccountLabel(item, acc) {
  const bank = (item && item.connector && item.connector.name) || acc.name || 'Banco';
  const last = String(acc.number || '').replace(/\D/g, '').slice(-4);
  return { bank, label: bank + ' · ' + pluggySubtypeLabel(acc) + (last ? ' · final ' + last : ''),
    targetBalance: acc.type === 'CREDIT' ? -Math.abs(Number(acc.balance || 0)) : Number(acc.balance || 0) };
}
async function pluggyDiscoveryFetch(credsOverride) {
  const meta = pluggyPublicMeta();
  const itemIds = (credsOverride && credsOverride.itemIds && credsOverride.itemIds.length)
    ? credsOverride.itemIds : meta.itemIds;
  if (!itemIds.length) throw new Error('Cola pelo menos um Item ID (um por banco conectado no Meu Pluggy).');
  const items = [];
  for (const itemId of itemIds) {
    try {
      const item = await pluggyApi('/items/' + encodeURIComponent(itemId), credsOverride);
      let accounts = [];
      try {
        const data = await pluggyApi('/accounts?itemId=' + encodeURIComponent(itemId), credsOverride);
        accounts = Array.isArray(data.results) ? data.results : [];
      } catch (e) {
        items.push({ itemId, item, accounts: [], error: e.message, state: pluggyItemState(item) });
        continue;
      }
      items.push({ itemId, item, accounts, error: null, state: pluggyItemState(item) });
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.code === 'NETWORK') throw e;
      items.push({ itemId, item: null, accounts: [], error: e.message,
        state: { kind: 'erro', label: 'erro ao consultar' } });
    }
  }
  return items;
}
function pluggyLinkedAccounts() {
  return state.accounts.filter(a => a.pluggyAccountId && !a.archived);
}
function pluggyAccountMode(acc) {
  if (!acc.pluggyAccountId) return 'manual';
  return acc.pluggySyncEnabled === false ? 'pausada' : 'conectada';
}
function pluggyDateBR(iso) {
  if (!iso) return todayISO();
  const s = String(iso);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function pluggyContentKey(t) {
  return [t.accountId, t.date, Number(t.amount).toFixed(2), t.type,
    catNorm(t.description)].join('|');
}
function pluggyNormalizeTx(raw, accountId) {
  const amount = Math.abs(Number(raw.amountInAccountCurrency ?? raw.amount ?? 0));
  if (!(amount > 0) || !raw.id) return null;
  const type = raw.type === 'CREDIT' ? 'entrada' : 'gasto';
  return { type, amount: Math.round(amount * 100) / 100,
    date: pluggyDateBR(raw.date),
    description: String(raw.description || raw.descriptionRaw || 'Lançamento do banco').slice(0, 120),
    category: 'Outros', accountId, source: 'pluggy',
    externalId: String(raw.id), externalIds: [String(raw.id)],
    providerId: raw.providerId ? String(raw.providerId) : null,
    pluggyStatus: raw.status || 'POSTED',
    operationType: raw.operationType || null };
}
async function pluggyFetchTransactions(pluggyAccountId, fromDate) {
  const out = [];
  let path = '/v2/transactions?accountId=' + encodeURIComponent(pluggyAccountId) +
    '&dateFrom=' + encodeURIComponent(fromDate);
  for (let page = 0; page < 40 && path; page++) {
    const data = await pluggyApi(path);
    if (Array.isArray(data.results)) out.push(...data.results);
    path = data.next ? '/v2/transactions' + (String(data.next).startsWith('?') ? data.next : '?' + data.next) : null;
  }
  return out;
}
function pluggyPrepareSync(discovery, fetchedByPluggyId) {
  const linked = pluggyLinkedAccounts().filter(a => a.pluggySyncEnabled !== false);
  const byPluggy = new Map(linked.map(a => [a.pluggyAccountId, a]));
  const existingExternal = new Set();
  for (const t of state.transactions) {
    if (t.externalId) existingExternal.add(String(t.externalId));
    for (const id of (t.externalIds || [])) existingExternal.add(String(id));
  }
  const contentQueue = new Map();
  for (const t of state.transactions) {
    if (t.type === 'transferencia') continue;
    const key = pluggyContentKey(t);
    if (!contentQueue.has(key)) contentQueue.set(key, []);
    contentQueue.get(key).push(t);
  }
  const perAccount = [];
  const fresh = [];
  const links = [];
  let skippedPending = 0, alreadyKnown = 0;
  for (const acc of linked) {
    const rawList = fetchedByPluggyId[acc.pluggyAccountId] || [];
    let novos = 0, vinculados = 0;
    for (const raw of rawList) {
      const t = pluggyNormalizeTx(raw, acc.id);
      if (!t) continue;
      if (t.pluggyStatus === 'PENDING') { skippedPending++; continue; }
      if (existingExternal.has(t.externalId)) { alreadyKnown++; continue; }
      const queue = contentQueue.get(pluggyContentKey(t)) || [];
      const matchIdx = queue.findIndex(x => !x.externalId && !(x.externalIds || []).length);
      if (matchIdx >= 0) {
        const match = queue.splice(matchIdx, 1)[0];
        links.push({ txId: match.id, externalId: t.externalId });
        existingExternal.add(t.externalId);
        vinculados++; alreadyKnown++;
        continue;
      }
      existingExternal.add(t.externalId);
      fresh.push(t); novos++;
    }
    const disc = discovery.flatMap(d => d.accounts.map(a => ({ d, a })))
      .find(x => x.a.id === acc.pluggyAccountId);
    perAccount.push({ account: acc, novos, vinculados,
      targetBalance: disc ? pluggyAccountLabel(disc.d.item, disc.a).targetBalance : null,
      bank: disc ? pluggyAccountLabel(disc.d.item, disc.a).bank : acc.institution || acc.name });
  }
  /* transferência entre contas próprias: par único gasto+entrada, mesmo valor,
     datas a até 1 dia, descrição de transferência/Pix ou citando o outro banco.
     Ambíguo = mantém separado e avisa (nunca chuta). */
  const used = new Set();
  const finalTxs = [];
  let transfers = 0, uncertain = 0;
  const accById = new Map(state.accounts.map(a => [a.id, a]));
  const looksTransfer = (t, other) => {
    const d = catNorm(t.description);
    if (/\b(pix|ted|doc|transferencia|transf)\b/.test(d)) return true;
    const otherName = catNorm((other && (other.institution || other.name)) || '');
    return otherName.length >= 3 && d.includes(otherName.split(' ')[0]);
  };
  for (let i = 0; i < fresh.length; i++) {
    if (used.has(i)) continue;
    const t = fresh[i];
    if (t.type !== 'gasto') continue;
    const candidates = [];
    for (let j = 0; j < fresh.length; j++) {
      if (j === i || used.has(j)) continue;
      const u = fresh[j];
      if (u.type !== 'entrada' || u.accountId === t.accountId) continue;
      if (Math.abs(u.amount - t.amount) > 0.004) continue;
      if (Math.abs(new Date(u.date) - new Date(t.date)) > 864e5) continue;
      if (looksTransfer(t, accById.get(u.accountId)) || looksTransfer(u, accById.get(t.accountId)))
        candidates.push(j);
    }
    if (candidates.length === 1) {
      const u = fresh[candidates[0]];
      used.add(i); used.add(candidates[0]);
      finalTxs.push({ type: 'transferencia', amount: t.amount, date: t.date,
        description: t.description, category: 'Outros', accountId: t.accountId,
        toAccountId: u.accountId, source: 'pluggy',
        externalId: t.externalId, externalIds: [t.externalId, u.externalId] });
      transfers++;
    } else if (candidates.length > 1) uncertain++;
  }
  for (let i = 0; i < fresh.length; i++) if (!used.has(i)) finalTxs.push(fresh[i]);
  enrichImportCategories(finalTxs.filter(t => t.type !== 'transferencia'));
  return { transactions: finalTxs, links, perAccount, transfers, uncertain,
    skippedPending, alreadyKnown,
    balances: perAccount.filter(p => p.targetBalance !== null)
      .map(p => ({ accountId: p.account.id, targetBalance: p.targetBalance })) };
}
async function pluggyRunSync({ manual = true } = {}) {
  if (pluggySyncing) return null;
  const meta = pluggyPublicMeta();
  if (!meta.configured) {
    if (manual) toast('Conecta primeiro em Ajustes → Bancos conectados (Open Finance).');
    return null;
  }
  const linked = pluggyLinkedAccounts().filter(a => a.pluggySyncEnabled !== false);
  if (!linked.length) {
    if (manual) toast('Nenhuma conta conectada ativa. Testa a conexão e vincula as contas em Ajustes — ou segue manual, sem problema.');
    return null;
  }
  pluggySyncing = true;
  try {
    const discovery = await pluggyDiscoveryFetch();
    const itemStatus = {};
    const failedItems = [];
    for (const d of discovery) {
      itemStatus[d.itemId] = { kind: d.state.kind, label: d.state.label,
        bank: (d.item && d.item.connector && d.item.connector.name) || null,
        consentExpiresAt: (d.item && d.item.consentExpiresAt) || null,
        checkedAt: Date.now() };
      if (d.error || d.state.kind === 'consentimento' || d.state.kind === 'erro')
        failedItems.push(d);
    }
    const okPluggyIds = new Set(discovery
      .filter(d => !d.error && d.state.kind !== 'consentimento' && d.state.kind !== 'erro')
      .flatMap(d => d.accounts.map(a => a.id)));
    const activeLinked = linked.filter(a => okPluggyIds.has(a.pluggyAccountId));
    if (!activeLinked.length) {
      await pluggySaveMeta({ itemStatus });
      const first = failedItems[0];
      throw new Error(first && first.error ? first.error
        : 'Nenhuma conta conectada respondeu agora. Elas seguem funcionando manual — tenta sincronizar mais tarde.');
    }
    const from = meta.lastSyncAt
      ? new Date(new Date(meta.lastSyncAt).getTime() - 7 * 864e5).toISOString().slice(0, 10)
      : new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const fetched = {};
    const fetchErrors = [];
    for (const acc of activeLinked) {
      try { fetched[acc.pluggyAccountId] = await pluggyFetchTransactions(acc.pluggyAccountId, from); }
      catch (e) { fetchErrors.push({ account: acc, error: e.message }); }
    }
    const prepared = pluggyPrepareSync(discovery, fetched);
    const apply = async () => {
      const result = await api('/api/pluggy/apply', { method: 'POST',
        body: JSON.stringify({ transactions: prepared.transactions, links: prepared.links,
          balances: prepared.balances }) });
      await pluggySaveMeta({ lastSyncAt: Date.now(), firstSyncDone: true, itemStatus });
      await loadState();
      const parts = [result.inserted + (result.inserted === 1 ? ' novo lançamento' : ' novos lançamentos')];
      if (prepared.transfers) parts.push(prepared.transfers + ' transferência(s) entre tuas contas');
      if (result.linked) parts.push(result.linked + ' já existia(m) do extrato (sem duplicar)');
      if (prepared.uncertain) parts.push(prepared.uncertain + ' possível(is) transferência(s) mantida(s) separada(s) por dúvida');
      if (failedItems.length || fetchErrors.length)
        parts.push('alguma conta falhou e segue manual por enquanto (vê em Ajustes)');
      toast('Sincronizado: ' + parts.join(' · ') + '.');
      return result;
    };
    if (!meta.firstSyncDone && manual) {
      pluggySyncing = false;
      return await pluggyFirstSyncPreview(prepared, failedItems, fetchErrors, apply);
    }
    if (!meta.firstSyncDone && !manual) return null; // primeira vez exige confirmação
    return await apply();
  } finally { pluggySyncing = false; }
}
function pluggyFirstSyncPreview(prepared, failedItems, fetchErrors, apply) {
  return new Promise((resolve) => {
    const rows = prepared.perAccount.map(p => `<li class="pluggy-row">
      <span><b>${esc(p.account.name)}</b><small>${esc(p.bank)} · saldo no banco ${p.targetBalance === null ? '—' : fmt(p.targetBalance)}</small></span>
      <b>${p.novos} novo(s)${p.vinculados ? ' · ' + p.vinculados + ' já no extrato' : ''}</b></li>`).join('');
    openModal(`<h2>${ico('wallet')} Primeira sincronização</h2>
      <p style="color:var(--muted)">Busquei os últimos 90 dias das contas conectadas. Confere antes de gravar —
      o que já veio por extrato importado <b>não duplica</b>, e o saldo de cada conta conectada passa a bater com o banco.</p>
      <ul class="pluggy-list">${rows || '<li class="pluggy-row">Nenhuma conta ativa.</li>'}</ul>
      ${prepared.transfers ? `<p style="color:var(--muted)">${prepared.transfers} transferência(s) entre tuas contas detectada(s) — não contam como gasto nem entrada.</p>` : ''}
      ${prepared.uncertain ? `<p style="color:var(--muted)">${prepared.uncertain} possível(is) transferência(s) ficou(aram) separada(s) por dúvida — dá para ajustar depois nos lançamentos.</p>` : ''}
      ${prepared.skippedPending ? `<p style="color:var(--muted)">${prepared.skippedPending} lançamento(s) pendente(s) no banco fica(m) para a próxima sincronização, quando confirmar(em).</p>` : ''}
      ${(failedItems.length || fetchErrors.length) ? '<p style="color:var(--muted)">Alguma conta falhou agora e segue manual enquanto isso — as outras sincronizam normalmente.</p>' : ''}
      <div class="form-actions">
        <button type="button" class="btn ghost" id="pluggyPreviewCancel">Agora não</button>
        <button type="button" class="btn primary" id="pluggyPreviewConfirm">Gravar ${prepared.transactions.length} lançamento(s)</button>
      </div>`);
    $('#pluggyPreviewCancel').addEventListener('click', () => { closeModal(); resolve(null); });
    $('#pluggyPreviewConfirm').addEventListener('click', async (e) => {
      e.target.disabled = true; e.target.textContent = 'Gravando…';
      try { const r = await apply(); closeModal(); resolve(r); }
      catch (err) { toast(err.message); resolve(null); }
    });
  });
}
async function maybePluggyAutoSync() {
  try {
    if (appLocked || !bootLoaded || pluggySyncing) return;
    const meta = pluggyPublicMeta();
    if (!meta.configured || !meta.firstSyncDone) return;
    if (!pluggyLinkedAccounts().some(a => a.pluggySyncEnabled !== false)) return;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    if (meta.lastAutoSyncDate === today) return;
    await pluggySaveMeta({ lastAutoSyncDate: today });
    await pluggyRunSync({ manual: false });
  } catch (e) { /* automática nunca trava o app; erro aparece em Ajustes */ }
}
function pluggySettingsHtml() {
  const meta = pluggyPublicMeta();
  const accountsRows = state.accounts.filter(a => !a.archived).map(a => {
    const mode = pluggyAccountMode(a);
    const modeLabel = mode === 'conectada' ? 'conectada (Open Finance)'
      : mode === 'pausada' ? 'conectada, sincronização pausada' : 'manual / importação';
    return `<li class="pluggy-row">
      <span><b>${esc(a.name)}</b><small>${esc([a.institution, a.type].filter(Boolean).join(' · ') || 'Conta')} · ${modeLabel}</small></span>
      ${mode !== 'manual' ? `<span class="pluggy-actions">
        <button type="button" class="btn small ghost" data-pluggy-pause="${a.id}">${mode === 'pausada' ? 'Retomar' : 'Pausar'}</button>
        <button type="button" class="btn small ghost" data-pluggy-unlink="${a.id}">Voltar pra manual</button>
      </span>` : '<span class="pluggy-badge">manual</span>'}
    </li>`;
  }).join('');
  const statusRows = Object.values(meta.itemStatus || {}).map(s =>
    `<li class="pluggy-row"><span><b>${esc(s.bank || 'Banco conectado')}</b>
     <small>${esc(s.label || '')}${s.consentExpiresAt ? ' · consentimento até ' + new Date(s.consentExpiresAt).toLocaleDateString('pt-BR') : ''}</small></span>
     <span class="pluggy-badge ${s.kind === 'ok' ? 'ok' : s.kind === 'vencendo' || s.kind === 'atualizando' ? 'warn' : 'err'}">${esc(s.kind)}</span></li>`).join('');
  return `<div class="settings-section" id="pluggySection">
    <h3>${ico('wallet')} Bancos conectados (Open Finance)</h3>
    <p style="color:var(--muted);font-size:.88rem;margin:0">Opcional, conta por conta. Quem conectar pelo
    <b>Meu Pluggy</b> (grátis para as tuas próprias contas) sincroniza saldo e lançamentos sem exportar extrato.
    Conta que não conectar — ou que você não quiser conectar — continua <b>100% manual</b>: lançamento na mão,
    importar PDF/CSV/OFX e compartilhar extrato pra toca. Mesmo conectada, a importação manual segue disponível
    como reserva, sem duplicar. <b>A toca. nunca pede a senha do teu banco</b> — a autorização é no banco/Meu Pluggy.
    ${IS_ANDROID ? 'As credenciais ficam só neste aparelho e fora do backup.' : 'As credenciais ficam só no servidor, nunca no navegador.'}
    Os dados do Meu Pluggy atualizam <b>uma vez por dia</b>; a sincronização aqui lê o que já chegou lá.</p>
    <details class="pluggy-guide">
      <summary>Como conectar (uma vez por banco)</summary>
      <ol>
        <li>Entra em <a href="https://meu.pluggy.ai" target="_blank" rel="noopener">meu.pluggy.ai</a>, cria tua conta e conecta o <b>Inter</b> e/ou o <b>Mercado Pago</b>, autorizando no app do banco.</li>
        <li>No Meu Pluggy, abre <b>Acesso à API</b>, ativa e seleciona as conexões que a toca. pode ler.</li>
        <li>Copia o <b>Client ID</b>, o <b>Client Secret</b> e o <b>itemId</b> de cada banco e cola aqui embaixo.</li>
        <li>Toca em <b>Testar conexão</b>, vincula cada conta do banco a uma conta da toca. (ou cria nova) e sincroniza.</li>
      </ol>
      <p>Se tua tela mostrar o caminho antigo: em <a href="https://dashboard.pluggy.ai" target="_blank" rel="noopener">dashboard.pluggy.ai</a>
      (mesmo e-mail), cria uma aplicação, ativa o conector <b>MeuPluggy</b>, conecta uma vez por banco e copia os Item IDs de lá.
      Conta que não aparecer ou não conectar fica manual, sem problema.</p>
    </details>
    <div class="field"><label>Client ID</label>
      <input id="pluggyClientId" autocomplete="off" spellcheck="false"
        placeholder="${meta.configured ? 'Salvo — cola de novo só para trocar' : 'Cole o Client ID do Meu Pluggy'}"></div>
    <div class="field"><label>Client Secret</label>
      <div class="pluggy-secret-row">
        <input id="pluggyClientSecret" type="password" autocomplete="off" spellcheck="false"
          placeholder="${meta.configured ? 'Salvo — cola de novo só para trocar' : 'Cole o Client Secret'}">
        <button type="button" class="btn small ghost" id="pluggyShowSecret" aria-pressed="false">Mostrar</button>
      </div></div>
    <div class="field"><label>Item IDs (um por banco, um por linha ou separados por vírgula)</label>
      <textarea id="pluggyItemIds" rows="2" autocomplete="off" spellcheck="false"
        placeholder="Cole um itemId por linha">${esc((meta.itemIds || []).join('\n'))}</textarea></div>
    <div class="pluggy-actions">
      <button type="button" class="btn small primary" id="pluggyTestBtn">Testar conexão</button>
      <button type="button" class="btn small" id="pluggySyncBtn" ${meta.configured ? '' : 'disabled'}>Sincronizar agora</button>
      ${meta.configured ? '<button type="button" class="btn small ghost" id="pluggyDisconnectBtn">Desconectar tudo</button>' : ''}
    </div>
    <p class="pluggy-status" id="pluggyStatus" role="status">${meta.configured
      ? 'Conectado ao Meu Pluggy.' + (meta.lastSyncAt
        ? ' Última sincronização: ' + new Date(meta.lastSyncAt).toLocaleString('pt-BR') + '.'
        : ' Ainda sem sincronizar — testa a conexão e vincula as contas.')
      : 'Nada conectado ainda — o app funciona igual, tudo manual.'}</p>
    <div id="pluggyDiscovery"></div>
    ${statusRows ? `<h4 class="pluggy-subtitle">Estado por banco</h4><ul class="pluggy-list">${statusRows}</ul>` : ''}
    ${accountsRows ? `<h4 class="pluggy-subtitle">Tuas contas: conectada ou manual</h4>
      <ul class="pluggy-list">${accountsRows}</ul>
      <p style="color:var(--muted);font-size:.85rem">Pausar para a sincronização daquela conta sem desconectar as outras.
      “Voltar pra manual” desfaz o vínculo e mantém todos os lançamentos.</p>` : ''}
  </div>`;
}
function pluggyRenderDiscovery() {
  const host = $('#pluggyDiscovery');
  if (!host || !pluggyDiscovery) return;
  const rows = [];
  for (const d of pluggyDiscovery) {
    if (d.error && !d.accounts.length) {
      rows.push(`<li class="pluggy-row"><span><b>${esc((d.item && d.item.connector && d.item.connector.name) || 'Banco')}</b>
        <small>${esc(d.error)}</small></span><span class="pluggy-badge err">manual por enquanto</span></li>`);
      continue;
    }
    for (const acc of d.accounts) {
      const info = pluggyAccountLabel(d.item, acc);
      const linked = state.accounts.find(a => a.pluggyAccountId === acc.id);
      const guess = linked || state.accounts.find(a => !a.archived && !a.pluggyAccountId &&
        catNorm(a.institution + ' ' + a.name).includes(catNorm(info.bank).split(' ')[0]) &&
        (acc.type !== 'CREDIT' || /cartao|credito/.test(catNorm(a.type))));
      rows.push(`<li class="pluggy-map-row" data-pluggy-account="${esc(acc.id)}" data-item-id="${esc(d.itemId)}"
          data-bank="${esc(info.bank)}" data-name="${esc(acc.name || info.label)}"
          data-type="${esc(acc.type || 'BANK')}" data-subtype="${esc(acc.subtype || '')}">
        <span><b>${esc(info.label)}</b>
        <small>saldo ${fmt(info.targetBalance)} · ${esc(d.state.label)}</small></span>
        <select aria-label="Vincular ${esc(info.label)}">
          <option value="create" ${!guess ? 'selected' : ''}>Criar conta nova na toca.</option>
          ${state.accounts.filter(a => !a.archived).map(a =>
            `<option value="${a.id}" ${guess && guess.id === a.id ? 'selected' : ''}>Vincular a “${esc(a.name)}”</option>`).join('')}
          <option value="ignore">Não conectar (fica manual)</option>
        </select></li>`);
    }
  }
  host.innerHTML = rows.length ? `<h4 class="pluggy-subtitle">Contas encontradas — vincula cada uma</h4>
    <ul class="pluggy-list">${rows.join('')}</ul>
    <div class="pluggy-actions"><button type="button" class="btn small primary" id="pluggySaveMapBtn">Salvar vínculos</button></div>`
    : '<p style="color:var(--muted)">Nenhuma conta encontrada nessas conexões. Confere no Meu Pluggy se o banco conectou e está selecionado em “Acesso à API” — enquanto isso, segue manual.</p>';
  $('#pluggySaveMapBtn')?.addEventListener('click', async (e) => {
    const mappings = $$('#pluggyDiscovery .pluggy-map-row').map(row => ({
      pluggyAccountId: row.dataset.pluggyAccount, itemId: row.dataset.itemId,
      bank: row.dataset.bank, name: row.dataset.name, type: row.dataset.type,
      subtype: row.dataset.subtype,
      target: $('select', row).value }));
    const targets = mappings.map(m => m.target).filter(t => t !== 'create' && t !== 'ignore');
    if (new Set(targets).size !== targets.length) {
      toast('Duas contas do banco não podem vincular à mesma conta da toca. Ajusta a escolha.'); return;
    }
    e.target.disabled = true;
    try {
      await api('/api/pluggy/mappings', { method: 'POST', body: JSON.stringify({ mappings }) });
      toast('Vínculos salvos. Agora sincroniza para trazer saldo e lançamentos.');
      await loadState(); settingsModal();
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
}
function bindPluggySettings() {
  const status = (msg) => { const el = $('#pluggyStatus'); if (el) el.textContent = msg; };
  $('#pluggyShowSecret')?.addEventListener('click', (e) => {
    const input = $('#pluggyClientSecret');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.target.textContent = show ? 'Ocultar' : 'Mostrar';
    e.target.setAttribute('aria-pressed', String(show));
  });
  $('#pluggyTestBtn')?.addEventListener('click', async (e) => {
    const meta = pluggyPublicMeta();
    const clientId = $('#pluggyClientId').value.trim();
    const clientSecret = $('#pluggyClientSecret').value.trim();
    const itemIds = pluggyParseItemIds($('#pluggyItemIds').value);
    if (!itemIds.length) { toast('Cola pelo menos um Item ID.'); return; }
    if (!meta.configured && (!clientId || !clientSecret)) {
      toast('Cola o Client ID e o Client Secret do Meu Pluggy.'); return;
    }
    e.target.disabled = true; status('Testando a conexão com a Pluggy…');
    try {
      const override = clientId ? { clientId, clientSecret, itemIds } : { itemIds };
      pluggyDiscovery = await pluggyDiscoveryFetch(override);
      const found = pluggyDiscovery.reduce((s, d) => s + d.accounts.length, 0);
      await pluggySaveCredentials({ clientId: clientId || undefined,
        clientSecret: clientSecret || undefined, itemIds });
      status(found
        ? 'Conexão ok: ' + found + ' conta(s) encontrada(s). Vincula cada uma aqui embaixo — nada foi importado ainda.'
        : 'Autenticou, mas nenhuma conta apareceu. Confere as conexões selecionadas no Meu Pluggy; o app segue manual.');
      pluggyRenderDiscovery();
      const syncBtn = $('#pluggySyncBtn'); if (syncBtn) syncBtn.disabled = false;
    } catch (err) { status(err.message); toast(err.message); }
    finally { e.target.disabled = false; }
  });
  $('#pluggySyncBtn')?.addEventListener('click', async (e) => {
    e.target.disabled = true; status('Sincronizando com o Meu Pluggy…');
    try {
      const r = await pluggyRunSync({ manual: true });
      if (r) settingsModal();
      else status('Sincronização não concluída — confere o estado das contas aqui embaixo.');
    } catch (err) { status(err.message); toast(err.message); }
    finally { e.target.disabled = false; }
  });
  $('#pluggyDisconnectBtn')?.addEventListener('click', async () => {
    if (!confirm('Desconectar o Meu Pluggy? As credenciais e os vínculos são apagados, os lançamentos ficam e todas as contas voltam pra manual.')) return;
    try {
      await api('/api/pluggy/disconnect', { method: 'POST', body: '{}' });
      if (IS_ANDROID) localStorage.removeItem(PLUGGY_CFG_KEY);
      pluggyDiscovery = null; pluggyApiKeyCache = { key: null, clientId: null, expiresAt: 0 };
      state.pluggy = { configured: false, itemIds: [], lastSyncAt: null, firstSyncDone: false, itemStatus: {} };
      toast('Desconectado. Lançamentos mantidos; contas de volta ao manual.');
      await loadState(); settingsModal();
    } catch (err) { toast(err.message); }
  });
  $$('#pluggySection [data-pluggy-pause]').forEach(btn => btn.addEventListener('click', async () => {
    const acc = state.accounts.find(a => a.id === btn.dataset.pluggyPause);
    try {
      await api('/api/pluggy/account-mode', { method: 'POST',
        body: JSON.stringify({ accountId: acc.id, mode: acc.pluggySyncEnabled === false ? 'conectada' : 'pausada' }) });
      toast(acc.pluggySyncEnabled === false ? 'Sincronização retomada para ' + acc.name + '.'
        : 'Sincronização pausada para ' + acc.name + ' — ela segue manual/importação.');
      await loadState(); settingsModal();
    } catch (err) { toast(err.message); }
  }));
  $$('#pluggySection [data-pluggy-unlink]').forEach(btn => btn.addEventListener('click', async () => {
    const acc = state.accounts.find(a => a.id === btn.dataset.pluggyUnlink);
    if (!confirm('Voltar “' + acc.name + '” pra manual? O vínculo Open Finance é desfeito e todos os lançamentos ficam.')) return;
    try {
      await api('/api/pluggy/account-mode', { method: 'POST',
        body: JSON.stringify({ accountId: acc.id, mode: 'manual' }) });
      toast(acc.name + ' agora é manual/importação. Lançamentos mantidos.');
      await loadState(); settingsModal();
    } catch (err) { toast(err.message); }
  }));
  if (pluggyDiscovery) pluggyRenderDiscovery();
}
/* backup nunca leva credencial nem vínculo Pluggy */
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

function settingsModal() {
  const has = IS_ANDROID && typeof groqKey === 'function' ? Boolean(groqKey()) : state.aiConfigured;
  const ns = notifSettings();
  const perm = IS_ANDROID && window.Android.getNotificationPermission
    ? Android.getNotificationPermission() : 'web';
  const switchRow = (key, title, desc) => `
    <div class="switch-row"><div><b>${title}</b><small>${desc}</small></div>
      <button type="button" class="switch" role="switch" aria-checked="${Boolean(ns[key])}"
        aria-label="${title}" data-notif="${key}"></button></div>`;
  openModal(`<h2>${ico('gear')} Configurações</h2>
    <p style="color:var(--muted)">Você está na <b>toca.</b> — teu dinheiro mora aqui, e o <b>Nico</b> cuida dele. Seus dados ficam
    ${IS_ANDROID ? '<b>só neste aparelho</b>' : 'no seu servidor'} — faça backup JSON de vez em quando (card Contas).</p>
    ${IS_ANDROID ? `<div class="field"><label>Chave gratuita do Groq (cérebro do Nico)</label>
      <input id="groqKeyInput" type="password" autocomplete="off" placeholder="${has ? 'Chave salva neste aparelho ✓' : 'Cole aqui a chave (começa com gsk_)'}"></div>
    <p style="color:var(--muted);font-size:.88rem">Gere grátis em <a href="https://console.groq.com/keys" target="_blank" rel="noopener" style="color:#86dcab">console.groq.com/keys</a>
    (conta gratuita, sem cartão). Sem chave, o Nico continua lançando e organizando com comandos locais.
    A chave fica só no aparelho. Na conversa livre, o Nico envia ao Groq só um resumo agregado (saldos, médias, metas, compromissos) e as últimas mensagens com documentos mascarados — nunca o extrato completo. Sem chave, ele segue nos comandos locais, inclusive compromissos futuros e plano de divisão.</p>`
    : `<p style="color:var(--muted);font-size:.9rem">Na versão web, a chave do Groq do Nico fica na variável
      <b>GROQ_API_KEY</b> do servidor ${has ? '(configurada ✓)' : '(ainda não configurada — comandos locais funcionam)'}.</p>`}
    <div class="settings-section">
      <h3>${ico('mic')} Transcrição de voz</h3>
      <p style="color:var(--muted);font-size:.88rem;margin:0">Toca no microfone na aba do Nico, fala do teu jeito,
      confere o texto no campo e só então envia — nunca vai automático. No modo <b>Groq</b>, o áudio
      (até 2 minutos) é enviado ao Groq para transcrever e não fica guardado no app
      ${IS_ANDROID ? '(precisa da chave acima)' : '(usa a chave do servidor)'}.
      Na <b>automática</b>, o app usa o reconhecedor ${IS_ANDROID ? 'do Android' : 'do navegador'} quando existe
      e cai para o Groq se ele não estiver disponível.</p>
      <div class="voice-mode-row" role="radiogroup" aria-label="Modo de transcrição">
        ${[['auto', 'Automática'], ['device', IS_ANDROID ? 'Android' : 'Navegador'], ['groq', 'Groq (Whisper)']]
          .map(([v, label]) => `<button type="button" role="radio" data-voice-mode="${v}"
            aria-checked="${voiceMode() === v}" class="${voiceMode() === v ? 'selected' : ''}">${label}</button>`).join('')}
      </div>
    </div>
    <div class="settings-section">
      <h3>${ico('spark')} Animações</h3>
      <p style="color:var(--muted);font-size:.88rem;margin:0">O vidro líquido se adapta ao aparelho:
      em celular mais fraco, a <b>automática</b> reduz blur e efeitos para não travar.
      <b>Leves</b> força o modo econômico; <b>completas</b> mantém tudo.</p>
      <div class="voice-mode-row" role="radiogroup" aria-label="Modo de animações">
        ${[['auto', 'Automática'], ['completa', 'Completas'], ['leve', 'Leves']]
          .map(([v, label]) => `<button type="button" role="radio" data-anim-mode="${v}"
            aria-checked="${animMode() === v}" class="${animMode() === v ? 'selected' : ''}">${label}</button>`).join('')}
      </div>
    </div>
    ${pluggySettingsHtml()}
    ${securitySettingsHtml()}
    ${agentsSettingsHtml()}
    ${memorySettingsHtml()}
    <div class="settings-section">
      <h3>${ico('bell')} Notificações do Nico</h3>
      ${IS_ANDROID ? `<p style="color:var(--muted);font-size:.88rem;margin:0">Permissão: <b id="notifPermLabel">${
        perm === 'granted' ? 'permitida ✓' : perm === 'denied' ? 'negada nas configurações do Android' : 'ainda não pedida'}</b>.
        Nada sai do aparelho: o resumo usa o último estado salvo pelo app.</p>
      <div class="time-row">
        <button type="button" class="btn small" id="notifPermBtn">Permitir notificações</button>
        <button type="button" class="btn small ghost" id="notifTestBtn">Enviar notificação de teste</button>
      </div>`
      : '<p style="color:var(--muted);font-size:.88rem;margin:0">Notificações são do app Android (APK). Na web, os interruptores abaixo ficam salvos, mas quem avisa é o celular com o APK instalado.</p>'}
      ${switchRow('weekly', 'Resumo semanal', 'Sábado de manhã: entrou, saiu, sobrou, maior categoria e metas.')}
      ${switchRow('daily', 'Lembrete diário', 'Um toque leve para registrar os gastos do dia.')}
      <div class="time-row"><label for="dailyTime" style="color:var(--muted)">Horário do lembrete</label>
        <input type="time" id="dailyTime" value="${esc(ns.dailyTime || '20:00')}"></div>
      ${switchRow('goals', 'Alertas de meta', 'Marcos de 25/50/75/100% e prazo chegando.')}
      ${switchRow('limits', 'Alertas de limite', 'Ao passar de 80% e de 100% do teto da categoria.')}
      ${switchRow('commitments', 'Compromissos a receber/pagar', 'Lembrete na véspera e no dia do dinheiro que vai cair ou sair.')}
    </div>
    <div class="form-actions">
      ${IS_ANDROID && has ? '<button type="button" class="btn ghost" id="removeKey">Remover chave</button>' : ''}
      <button type="button" class="btn" id="settingsClose">Fechar</button>
      ${IS_ANDROID ? '<button type="button" class="btn primary" id="saveKey">Salvar chave</button>' : ''}
    </div>`);
  $('#settingsClose').addEventListener('click', closeModal);
  bindPluggySettings();
  bindSecuritySettings();
  bindAgentsSettings();
  bindMemorySettings();
  $$('#modalContent [data-voice-mode]').forEach(btn => btn.addEventListener('click', () => {
    localStorage.setItem(VOICE_MODE_KEY, btn.dataset.voiceMode);
    $$('#modalContent [data-voice-mode]').forEach(b => {
      const on = b === btn;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    toast('Transcrição de voz: ' + btn.textContent.trim() + '.');
  }));
  $$('#modalContent [data-anim-mode]').forEach(btn => btn.addEventListener('click', () => {
    setAnimMode(btn.dataset.animMode);
    $$('#modalContent [data-anim-mode]').forEach(b => {
      const on = b === btn;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    toast('Animações: ' + btn.textContent.trim() + '.');
  }));
  $$('#modalContent [data-notif]').forEach(btn => btn.addEventListener('click', async () => {
    const key = btn.dataset.notif;
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', String(next));
    await saveNotifSettings({ [key]: next });
    toast(next ? 'Notificação ativada ' : 'Notificação desativada.');
  }));
  $('#dailyTime').addEventListener('change', async (e) => {
    await saveNotifSettings({ dailyTime: e.target.value || '20:00' });
    toast('Horário do lembrete salvo.');
  });
  $('#notifPermBtn')?.addEventListener('click', () => {
    try { Android.requestNotificationPermission(); } catch (e) { toast('Não consegui pedir a permissão.'); }
  });
  $('#notifTestBtn')?.addEventListener('click', () => {
    try { Android.testNotification(); toast('Teste enviado — olha a barra de notificações.'); }
    catch (e) { toast('Não consegui enviar o teste.'); }
  });
  $('#saveKey')?.addEventListener('click', async () => {
    const v = $('#groqKeyInput').value.trim();
    if (!v) { toast('Cola a chave primeiro.'); return; }
    localStorage.setItem(GROQ_KEY, v); closeModal(); toast('Chave salva — o Nico está completo ✓'); await loadState();
  });
  $('#removeKey')?.addEventListener('click', async () => {
    localStorage.removeItem(GROQ_KEY); closeModal(); toast('Chave removida. O Nico segue nos comandos locais.'); await loadState();
  });
}
window.__notifPermissionChanged = (status) => {
  const el = $('#notifPermLabel');
  if (el) el.textContent = status === 'granted' ? 'permitida ✓' : 'negada — dá para liberar nas configurações do Android';
  if (status === 'granted') toast('Notificações permitidas ');
};


/* ---------- agentes do Nico (1.4.6) ----------
   Cinco modos do Nico vigiando os dados: Vigia, Arrumador, Sentinela,
   Missão e Reclamão. Cálculo 100% local e determinístico sobre os
   lançamentos já carregados; as frases são locais (pt-BR) e nada é
   executado sem confirmação. Achados e configuração persistem via
   /api/agents (Android: só no aparelho; PWA: no servidor) e entram no
   backup JSON v4 — credenciais e PIN continuam fora.
   Notificações (só Android): achado novo relevante de Vigia/Sentinela e
   proposta de Missão avisam; Arrumador nunca (é sugestão, não urgência)
   e Reclamão só se Pedro ligar o interruptor próprio dele — por padrão
   ele é discreto e só aparece no app. Teto de 3 notificações de
   agentes por dia e o mesmo achado nunca notifica duas vezes. */
const AGENTS_META = [
  { id: 'vigia', name: 'Nico Vigia', icon: 'shield',
    desc: 'Cobrança duplicada, assinatura que subiu e categoria fora do padrão.' },
  { id: 'arrumador', name: 'Nico Arrumador', icon: 'layers',
    desc: 'Lançamento em “Outros” ou na categoria errada — sugere e você decide.' },
  { id: 'sentinela', name: 'Nico Sentinela', icon: 'bell',
    desc: 'Limite de categoria em 80%/100% e sobra do mês em risco.' },
  { id: 'missao', name: 'Nico Missão', icon: 'target',
    desc: 'Uma missão leve por semana pra quebrar a rotina de gasto.' },
  { id: 'reclamao', name: 'Nico Reclamão', icon: 'bolt',
    desc: 'Puxão de orelha bem-humorado quando um gasto destoa muito do teu padrão.' },
];
const AGENT_SETTINGS_DEFAULTS = { vigia: true, arrumador: true, sentinela: true,
  missao: true, reclamao: true, notifications: true, reclamaoNotifications: false, briefing: true };
function agentsData() {
  // objeto estável: reconstruir a cada chamada descartava mutações feitas
  // em referência anterior (achado da varredura, regra nova, etc.)
  const cur = state.agents;
  if (cur && cur.settings && Array.isArray(cur.findings) && cur.notif &&
      Array.isArray(cur.chatPresented) && Array.isArray(cur.customRules) &&
      Object.keys(AGENT_SETTINGS_DEFAULTS).every(k => k in cur.settings)) return cur;
  const raw = (state.agents && typeof state.agents === 'object') ? state.agents : {};
  const settings = { ...AGENT_SETTINGS_DEFAULTS, ...(raw.settings || {}) };
  for (const k of Object.keys(AGENT_SETTINGS_DEFAULTS)) settings[k] = Boolean(settings[k]);
  const findings = [];
  for (const f of (Array.isArray(raw.findings) ? raw.findings : [])) {
    if (!f || !f.key || !f.agent) continue;
    const i = findings.findIndex(x => x.key === f.key);
    if (i < 0) findings.push(f);
    else if (findings[i].status === 'novo' && f.status !== 'novo') findings[i] = f;
  }
  const mission = (raw.mission && typeof raw.mission === 'object' && raw.mission.week) ? raw.mission : null;
  const notif = (raw.notif && typeof raw.notif === 'object')
    ? { date: raw.notif.date || '', count: Number(raw.notif.count) || 0,
        keys: Array.isArray(raw.notif.keys) ? raw.notif.keys.slice(-60) : [] }
    : { date: '', count: 0, keys: [] };
  const chatPresented = Array.isArray(raw.chatPresented) ? raw.chatPresented.slice(-200) : [];
  const customRules = Array.isArray(raw.customRules) ? raw.customRules.slice(0, 10) : [];
  state.agents = { settings, findings, mission, notif, chatPresented, customRules };
  return state.agents;
}
async function saveAgents() {
  try {
    const r = await api('/api/agents', { method: 'POST',
      body: JSON.stringify({ agents: agentsData() }) });
    if (r && r.agents) state.agents = r.agents;
  } catch (e) { /* fica no estado local; próxima varredura tenta de novo */ }
}
const agentDayMs = 864e5;
const agentDateMs = (iso) => new Date(iso + 'T12:00:00').getTime();
function agentDaysAgo(iso, today) {
  return Math.round((agentDateMs(today) - agentDateMs(iso)) / agentDayMs);
}
function isoWeekKey(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const day = (d.getUTCDay() + 6) % 7; // segunda = 0
  d.setUTCDate(d.getUTCDate() - day + 3); // quinta da semana ISO
  const year = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7;
  jan4.setUTCDate(jan4.getUTCDate() - jan4Day + 3);
  const week = 1 + Math.round((d - jan4) / (7 * agentDayMs));
  return year + '-W' + String(week).padStart(2, '0');
}
function isoWeekRange(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - day);
  const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
  const f = (x) => x.toISOString().slice(0, 10);
  return { start: f(monday), end: f(sunday) };
}
const agentMedian = (vals) => {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/* --- detectores: cada um devolve candidatos {key, agent, kind, title, text, txId?, ...} --- */
function detectVigia(today, month) {
  const out = [];
  const gastos = state.transactions.filter(t => t.type === 'gasto')
    .slice().sort((a, b) => a.date.localeCompare(b.date));
  // 1) cobrança duplicada/suspeita: mesmo valor + descrição parecida em até 3 dias
  const recent = gastos.filter(t => agentDaysAgo(t.date, today) <= 60 && t.date <= today);
  const bySig = new Map();
  for (const t of recent) {
    const sig = t.amount.toFixed(2) + '|' + (merchantKey(t.description) || catNorm(t.description));
    if (!bySig.has(sig)) bySig.set(sig, []);
    bySig.get(sig).push(t);
  }
  let dupCount = 0;
  for (const items of bySig.values()) {
    for (let i = 1; i < items.length && dupCount < 3; i++) {
      const a = items[i - 1], b = items[i];
      const gap = Math.round((agentDateMs(b.date) - agentDateMs(a.date)) / agentDayMs);
      if (gap < 0 || gap > 3) continue;
      const ids = [a.id, b.id].sort();
      out.push({ key: 'vigia:dup:' + ids.join(':'), agent: 'vigia', kind: 'duplicada',
        title: 'Possível cobrança duplicada',
        text: `“${b.description}” de ${fmt(b.amount)} apareceu duas vezes em ${gap === 0 ? 'no mesmo dia' : gap + (gap === 1 ? ' dia' : ' dias')} (${fmtDateBR(a.date)} e ${fmtDateBR(b.date)}). Confere se não cobraram dobrado — se foi legítimo, dispensa que eu não repito.`,
        txId: b.id });
      dupCount++;
    }
  }
  // 2) assinatura/recorrência que subiu de preço
  const byMerchant = new Map();
  for (const t of gastos) {
    const k = merchantKey(t.description);
    if (!k) continue;
    if (!byMerchant.has(k)) byMerchant.set(k, []);
    byMerchant.get(k).push(t);
  }
  let subCount = 0;
  for (const [k, items] of byMerchant) {
    if (subCount >= 3 || items.length < 3) continue;
    const months = new Set(items.map(t => monthOf(t.date)));
    const isSubscription = items.some(t => t.category === 'Assinaturas') || months.size >= 3;
    if (!isSubscription) continue;
    const last = items[items.length - 1], prev = items[items.length - 2];
    if (agentDaysAgo(last.date, today) > 45 || last.date > today) continue;
    const rise = last.amount - prev.amount;
    if (prev.amount > 0 && rise >= 2 && last.amount >= prev.amount * 1.10) {
      out.push({ key: 'vigia:assinatura:' + k + ':' + last.id, agent: 'vigia', kind: 'assinatura-subiu',
        title: 'Assinatura subiu de preço',
        text: `“${last.description}” foi de ${fmt(prev.amount)} pra ${fmt(last.amount)} (+${Math.round(rise / prev.amount * 100)}%) na cobrança de ${fmtDateBR(last.date)}. Vale conferir se o plano mudou ou se dá pra renegociar.`,
        txId: last.id });
      subCount++;
    }
  }
  // 3) categoria muito acima da média dos meses anteriores
  const cur = summary(month);
  for (const [cat, now] of Object.entries(cur.porCategoria)) {
    if (cat === 'Outros') continue;
    const prevVals = [];
    for (let i = 1; i <= 3; i++) {
      const m = addMonths(month, -i);
      const s = summary(m);
      const hadData = state.transactions.some(t => monthOf(t.date) === m);
      if (hadData) prevVals.push(s.porCategoria[cat] || 0);
    }
    const monthsWithCat = prevVals.filter(v => v > 0).length;
    if (prevVals.length < 2 || monthsWithCat < 2) continue;
    const avg = prevVals.reduce((x, v) => x + v, 0) / prevVals.length;
    if (avg >= 30 && now > avg * 1.5 && now - avg >= 50) {
      out.push({ key: 'vigia:categoria:' + month + ':' + cat, agent: 'vigia', kind: 'categoria-fora-do-padrao',
        title: cat + ' fora do padrão',
        text: `${cat} já está em ${fmt(now)} este mês — bem acima da tua média de ${fmt(avg)} nos meses anteriores. Não é bronca, é só pra você saber antes do mês fechar.`,
        category: cat });
    }
  }
  return out;
}
function detectArrumador(today) {
  const out = [];
  const recent = state.transactions
    .filter(t => t.type !== 'transferencia' && t.date <= today && agentDaysAgo(t.date, today) <= 90)
    .slice().sort((a, b) => b.date.localeCompare(a.date));
  // maioria por estabelecimento (aprendizado do histórico)
  const byKey = new Map();
  for (const t of state.transactions) {
    if (t.type === 'transferencia' || t.category === 'Outros') continue;
    const k = merchantKey(t.description);
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, new Map());
    const m = byKey.get(k);
    m.set(t.category, (m.get(t.category) || 0) + 1);
  }
  let checkedOutros = 0;
  for (const t of recent) {
    if (out.length >= 3) break;
    let suggested = null, reason = '';
    if (t.category === 'Outros') {
      if (checkedOutros >= 40) continue;
      checkedOutros++;
      const guess = categorizeDescription(t.description, t.type, { excludeId: t.id });
      if (guess.category !== 'Outros' && guess.confidence !== 'baixa') {
        suggested = guess.category;
        reason = guess.source === 'historico'
          ? 'você já categorizou descrições parecidas assim'
          : 'reconheci pela descrição';
      }
    } else {
      const votes = byKey.get(merchantKey(t.description));
      if (votes) {
        const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
        const [topCat, topCount] = ranked[0];
        const mine = votes.get(t.category) || 0;
        if (topCat !== t.category && topCount >= 2 && topCount > mine * 2) {
          suggested = topCat;
          reason = `das outras vezes, “${t.description}” entrou como ${topCat}`;
        }
      }
    }
    if (!suggested || suggested === t.category) continue;
    out.push({ key: 'arrumador:' + t.id + ':' + suggested, agent: 'arrumador', kind: 'recategorizar',
      title: 'Categoria pra arrumar',
      text: `“${t.description}” (${fmt(t.amount)}, ${fmtDateBR(t.date)}) está em ${t.category}, mas parece ${suggested} — ${reason}. Aplico só se você confirmar, e aí aprendo pra próxima.`,
      txId: t.id, suggestedCategory: suggested, fromCategory: t.category });
  }
  return out;
}
function detectSentinela(today, month) {
  const out = [];
  const s = summary(month);
  for (const l of state.limits || []) {
    const used = s.porCategoria[l.category] || 0;
    if (!(l.amount > 0)) continue;
    const pct = used / l.amount * 100;
    if (pct >= 100) {
      out.push({ key: 'sentinela:limite:' + month + ':' + l.category + ':100',
        agent: 'sentinela', kind: 'limite-100', title: 'Limite estourado: ' + l.category,
        text: `${l.category} passou do teto: ${fmt(used)} de ${fmt(l.amount)} (${Math.round(pct)}%). O mês ainda não acabou — segura essa categoria que o resto agradece.`,
        category: l.category });
    } else if (pct >= 80) {
      out.push({ key: 'sentinela:limite:' + month + ':' + l.category + ':80',
        agent: 'sentinela', kind: 'limite-80', title: 'Quase no limite: ' + l.category,
        text: `${l.category} já usou ${Math.round(pct)}% do limite (${fmt(used)} de ${fmt(l.amount)}). Restam ${fmt(l.amount - used)} até o fim do mês.`,
        category: l.category });
    }
  }
  // sobra do mês em risco: projeção de fechamento vs. compromissos
  if (state.accounts.length) {
    const proj = projectionClient();
    const pend = pendingCommitmentsList().filter(c => c.date <= proj.monthEnd);
    const aPagar = pend.filter(c => c.kind === 'pagar').reduce((x, c) => x + c.amount, 0);
    if (proj.projecao < 0) {
      out.push({ key: 'sentinela:sobra:' + month + ':negativa', agent: 'sentinela', kind: 'sobra-risco',
        title: 'Sobra do mês em risco',
        text: `Do jeito que está, você fecha o mês no vermelho: saldo de ${fmt(proj.saldo)}${aPagar ? `, com ${fmt(aPagar)} em compromissos a pagar` : ''} e projeção de ${fmt(proj.projecao)}. Dá pra ajustar agora — me pergunta “quanto sobra até o fim do mês?” que eu monto o plano contigo.` });
    } else if (aPagar > 0 && proj.projecao < Math.max(50, s.entradas * 0.1)) {
      out.push({ key: 'sentinela:sobra:' + month + ':apertada', agent: 'sentinela', kind: 'sobra-risco',
        title: 'Fechamento do mês apertado',
        text: `A projeção de fechamento é ${fmt(proj.projecao)}, com ${fmt(aPagar)} em compromissos a pagar até o fim do mês. Tá positivo, mas qualquer gasto fora do plano aperta. Fica de olho comigo.` });
    }
  }
  return out;
}
function detectReclamao(today) {
  const out = [];
  const gastos = state.transactions.filter(t => t.type === 'gasto');
  const discretionary = ['Lazer', 'Compras', 'Alimentação', 'Transporte', 'Outros'];
  const recent = gastos
    .filter(t => discretionary.includes(t.category) && t.date <= today && agentDaysAgo(t.date, today) <= 14)
    .slice().sort((a, b) => b.date.localeCompare(a.date));
  const jokes = [
    'O Nico Reclamão quase caiu da toca quando viu isso.',
    'Isso aí foi um gasto ou um evento?',
    'Meu broto até murchou um pouquinho, confesso.',
    'A coleira de moeda balançou aqui.',
  ];
  for (const t of recent) {
    if (out.length >= 2) break;
    const history = gastos.filter(x => x.id !== t.id && x.category === t.category
      && x.date < t.date && agentDaysAgo(x.date, t.date) <= 90).map(x => x.amount);
    if (history.length < 4) continue;
    const med = agentMedian(history);
    if (!(med > 0) || t.amount < 100 || t.amount < med * 4 || t.amount - med < 80) continue;
    const joke = jokes[Math.abs([...t.id].reduce((x, c) => x + c.charCodeAt(0), 0)) % jokes.length];
    out.push({ key: 'reclamao:' + t.id, agent: 'reclamao', kind: 'gasto-fora-do-padrao',
      title: 'Ei, que gasto foi esse?',
      text: `${joke} “${t.description}” custou ${fmt(t.amount)} em ${fmtDateBR(t.date)} — teu gasto típico em ${t.category} é perto de ${fmt(med)}. Se foi planejado e valeu a pena, dispensa e tá tudo certo. Só não vira rotina, combinado?`,
      txId: t.id, category: t.category });
  }
  return out;
}
function proposeMission(today) {
  const week = isoWeekKey(today);
  const range = isoWeekRange(today);
  const last30 = state.transactions.filter(t => t.type === 'gasto' && t.date <= today
    && agentDaysAgo(t.date, today) <= 30);
  const byCat = {};
  for (const t of last30) {
    if (['Outros', 'Moradia', 'Contas e serviços', 'Saúde'].includes(t.category)) continue;
    byCat[t.category] = (byCat[t.category] || 0) + t.amount;
  }
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
  const goal = (state.goals || []).map(g => ({ g, m: goalMath(g) }))
    .filter(x => x.m.remaining > 0)
    .sort((a, b) => String(a.g.deadline || '9999').localeCompare(String(b.g.deadline || '9999')))[0];
  if (top && top[1] >= 50) {
    const weeklyAvg = top[1] / 4.3;
    const cap = Math.max(10, Math.round(weeklyAvg * 0.7));
    return { week, status: 'proposta', kind: 'categoria', category: top[0],
      title: 'Missão da semana: segurar ' + top[0],
      text: `${top[0]} foi a categoria que mais pesou nos últimos 30 dias (${fmt(top[1])}). Missão leve: gastar no máximo ${fmt(cap)} em ${top[0]} esta semana (tua média semanal é perto de ${fmt(weeklyAvg)}).${goal ? ` O que sobrar pode ir pra meta “${goal.g.name}”.` : ''}`,
      baseline: Math.round(weeklyAvg * 100) / 100, target: cap,
      weekStart: range.start, weekEnd: range.end, createdAt: Date.now(), updatedAt: Date.now() };
  }
  if (goal) {
    const target = Math.min(goal.m.remaining,
      Math.max(10, Math.round((goal.m.perWeek || goal.m.remaining / 4) / 5) * 5));
    return { week, status: 'proposta', kind: 'meta', goalId: goal.g.id, goalName: goal.g.name,
      title: 'Missão da semana: alimentar a meta',
      text: `Missão leve: guardar ${fmt(target)} na meta “${goal.g.name}” esta semana. Faltam ${fmt(goal.m.remaining)} no total — um passo de cada vez.`,
      baseline: null, target, weekStart: range.start, weekEnd: range.end,
      createdAt: Date.now(), updatedAt: Date.now() };
  }
  return { week, status: 'proposta', kind: 'generica',
    title: 'Missão da semana: olho no bolso',
    text: 'Ainda não tenho dados suficientes pra uma missão com a tua cara — então vai uma honesta e leve: anota todo gasto por 3 dias seguidos, nem que seja me contando aqui no chat. Semana que vem eu já consigo caprichar.',
    baseline: null, target: null, weekStart: range.start, weekEnd: range.end,
    createdAt: Date.now(), updatedAt: Date.now() };
}
function missionProgress(mission) {
  if (!mission) return '';
  const range = { start: mission.weekStart, end: mission.weekEnd };
  if (mission.kind === 'categoria' && mission.target) {
    const spent = state.transactions
      .filter(t => t.type === 'gasto' && t.category === mission.category
        && t.date >= range.start && t.date <= range.end)
      .reduce((x, t) => x + t.amount, 0);
    return `Nesta semana: ${fmt(spent)} de ${fmt(mission.target)} em ${mission.category}` +
      (spent <= mission.target ? ' — dentro da missão, segue assim.' : ' — passou do teto da missão, sem drama: conclui ou dispensa e semana que vem tem outra.');
  }
  if (mission.kind === 'meta' && mission.target) {
    const goal = (state.goals || []).find(g => g.id === mission.goalId);
    const saved = goal ? (goal.contributions || [])
      .filter(c => c.amount > 0 && c.date >= range.start && c.date <= range.end)
      .reduce((x, c) => x + c.amount, 0) : 0;
    return `Nesta semana: ${fmt(saved)} de ${fmt(mission.target)} guardados` +
      (saved >= mission.target ? ' — missão cumprida, pode concluir!' : '.');
  }
  return 'Sem placar automático nessa — você me diz quando cumprir.';
}

/* --- varredura: roda ao abrir (após desbloqueio), importar/sincronizar e
       lançar (tudo passa por loadState), com debounce pra não travar a UI --- */
let agentScanTimer = null, agentScanRunning = false;
function scheduleAgentScan() {
  clearTimeout(agentScanTimer);
  agentScanTimer = setTimeout(() => { runAgentScan().catch(() => {}); }, 700);
}
async function runAgentScan() {
  if (agentScanRunning || appLocked) return { added: [] };
  agentScanRunning = true;
  try {
    const data = agentsData();
    const today = todayISO();
    const month = today.slice(0, 7);
    const candidates = [];
    if (data.settings.vigia) candidates.push(...detectVigia(today, month));
    if (data.settings.arrumador) candidates.push(...detectArrumador(today));
    if (data.settings.sentinela) candidates.push(...detectSentinela(today, month));
    if (data.settings.reclamao) candidates.push(...detectReclamao(today));
    candidates.push(...detectCustomAgents(today, month)); // agente personalizado (1.4.8)
    const byKey = new Map(data.findings.map(f => [f.key, f]));
    const candidateKeys = new Set(candidates.map(c => c.key));
    const added = [];
    let changed = false;
    for (const c of candidates) {
      if (byKey.has(c.key)) continue;
      const finding = { ...c, status: 'novo', createdAt: Date.now(), notifiedAt: null };
      data.findings.push(finding);
      byKey.set(c.key, finding);
      added.push(finding);
      changed = true;
    }
    // auto-resolução honesta: limite/sobra que voltou ao normal e
    // recategorização já feita (ou lançamento apagado) saem da frente
    for (const f of data.findings) {
      if (f.status !== 'novo' && f.status !== 'visto') continue;
      if ((f.agent === 'sentinela' && data.settings.sentinela || f.agent === 'personalizado') && !candidateKeys.has(f.key)) {
        f.status = 'resolvido'; changed = true;
      } else if (f.agent === 'arrumador') {
        const t = state.transactions.find(x => x.id === f.txId);
        if (!t || t.category === f.suggestedCategory) { f.status = 'aplicado'; changed = true; }
      }
    }
    // missão: uma por semana ISO; nunca duplica na mesma semana
    let missionProposed = null;
    if (data.settings.missao && (!data.mission || data.mission.week !== isoWeekKey(today))) {
      data.mission = proposeMission(today);
      missionProposed = data.mission;
      changed = true;
    }
    // poda: mantém os 200 achados mais recentes (anti-repetição preservada)
    if (data.findings.length > 200) {
      data.findings = data.findings.slice().sort((a, b) => a.createdAt - b.createdAt).slice(-200);
      changed = true;
    }
    if (changed) await saveAgents();
    renderAgents();
    if (!$('#assistant')?.hidden) await presentPendingAgentChat();
    notifyAgentFindings(added, missionProposed);
    if (changed && added.length) await saveAgents(); // grava notifiedAt/teto
    return { added, missionProposed };
  } finally { agentScanRunning = false; }
}
function notifyAgentFindings(added, missionProposed) {
  const data = agentsData();
  if (!data.settings.notifications) return;
  if (!(window.Android && Android.agentNotification)) return; // PWA: achado no app basta
  const today = todayISO();
  if (data.notif.date !== today) data.notif = { date: today, count: 0, keys: data.notif.keys || [] };
  const eligible = [];
  for (const f of added) {
    if (data.settings[f.agent] === false) continue;
    if (f.agent === 'arrumador') continue; // sugestão não vira notificação
    if (f.agent === 'reclamao' && !data.settings.reclamaoNotifications) continue;
    if (f.notifiedAt || data.notif.keys.includes(f.key)) continue;
    eligible.push({ key: f.key, finding: f,
      title: (AGENTS_META.find(a => a.id === f.agent) || { name: 'Agente personalizado' }).name + ' · toca.',
      text: f.title + ' — abre a aba do Nico pra ver.' });
  }
  if (missionProposed && data.settings.missao) {
    const key = 'missao:' + missionProposed.week;
    if (!data.notif.keys.includes(key))
      eligible.push({ key, finding: null, title: 'Nico Missão · toca.',
        text: missionProposed.title + ' — abre a aba do Nico pra aceitar ou dispensar.' });
  }
  if (!eligible.length) return;
  const perm = window.Android.getNotificationPermission
    ? Android.getNotificationPermission() : 'granted';
  if (perm !== 'granted') return; // respeita a permissão; achado fica no app
  for (const item of eligible) {
    if (data.notif.count >= 3) break; // teto diário de agentes
    // trava configurada: notificação não expõe valor nem descrição
    const text = lockCfg
      ? 'O Nico achou algo pra você olhar na toca. Desbloqueia pra ver.'
      : item.text;
    try { Android.agentNotification(item.title, text, item.key); } catch (e) { break; }
    data.notif.count++;
    data.notif.keys = [...data.notif.keys, item.key].slice(-60);
    if (item.finding) item.finding.notifiedAt = Date.now();
  }
}

/* --- UI: seção na aba do Nico + toggles em Ajustes --- */
function activeAgentFindings(agentId) {
  return agentsData().findings
    .filter(f => f.agent === agentId && f.status === 'novo') // visto já é tratado (1.4.9)
    .sort((a, b) => b.createdAt - a.createdAt);
}
const AGENT_DONE_LABEL = { visto: 'Lido', dispensado: 'Dispensado', ignorado: 'Ignorado',
  aplicado: 'Resolvido', resolvido: 'Resolvido' };
function agentFindingActions(f) {
  // cartão tratado nunca volta com botões: só o selo do estado final
  if (f.status !== 'novo')
    return `<p class="agent-chat-done">${AGENT_DONE_LABEL[f.status] || 'Resolvido'}.</p>`;
  const btns = [];
  if (f.agent === 'arrumador') {
    btns.push(`<button type="button" class="btn primary small" data-agent-apply="${esc(f.key)}">Aplicar: ${esc(f.suggestedCategory)}</button>`);
    btns.push(`<button type="button" class="btn small ghost" data-agent-ignore="${esc(f.key)}">Ignorar</button>`);
  } else {
    if (f.txId) btns.push(`<button type="button" class="btn small" data-agent-view="${esc(f.key)}">Ver lançamento</button>`);
    btns.push(`<button type="button" class="btn small ghost" data-agent-seen="${esc(f.key)}">Marcar visto</button>`);
    btns.push(`<button type="button" class="btn small ghost" data-agent-dismiss="${esc(f.key)}">Dispensar</button>`);
  }
  return `<div class="agent-actions">${btns.join('')}</div>`;
}
function renderAgents() {
  /* 1.4.7: sem painel de agentes no topo — eles vivem no chat.
     Aqui só atualiza cartões já mostrados na conversa. */
  $$('.agent-chat-row[data-agent-chat-key]').forEach(row => {
    const key = row.dataset.agentChatKey;
    const actions = row.querySelector('.agent-actions');
    if (!actions) return;
    if (key === 'missao-atual') {
      const m = agentsData().mission;
      if (!m) return;
      if (m.status === 'concluida' || m.status === 'dispensada')
        actions.outerHTML = `<p class="agent-chat-done">Missão ${m.status}.</p>`;
      else if (m.status === 'aceita' && !actions.querySelector('[data-mission-done]')) {
        actions.innerHTML = '<button type="button" class="btn primary small" data-mission-done>Concluir missão</button>'
          + '<button type="button" class="btn small ghost" data-mission-dismiss>Dispensar</button>';
        bindAgentActions(row);
      }
      return;
    }
    const f = findAgentFinding(key);
    if (f && f.status !== 'novo')
      actions.outerHTML = `<p class="agent-chat-done">${AGENT_DONE_LABEL[f.status] || 'Resolvido'}.</p>`;
  });
}
function findAgentFinding(key) {
  return agentsData().findings.find(f => f.key === key);
}
async function setFindingStatus(key, status) {
  const f = findAgentFinding(key);
  if (!f) return;
  f.status = status;
  await saveAgents();
  renderAgents();
}
function bindAgentActions(box) {
  $$('[data-agent-toggle]', box).forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.agentToggle;
    const data = agentsData();
    data.settings[id] = !data.settings[id];
    await saveAgents();
    renderAgents();
    toast(data.settings[id]
      ? AGENTS_META.find(a => a.id === id).name + ' ligado.'
      : AGENTS_META.find(a => a.id === id).name + ' desligado.');
    if (data.settings[id]) scheduleAgentScan();
  }));
  $$('[data-agent-dismiss]', box).forEach(b => b.addEventListener('click', () =>
    setFindingStatus(b.dataset.agentDismiss, 'dispensado')));
  $$('[data-agent-seen]', box).forEach(b => b.addEventListener('click', () =>
    setFindingStatus(b.dataset.agentSeen, 'visto')));
  $$('[data-agent-ignore]', box).forEach(b => b.addEventListener('click', async () => {
    await setFindingStatus(b.dataset.agentIgnore, 'ignorado');
    toast('Ignorado — não repito esse achado.');
  }));
  $$('[data-agent-view]', box).forEach(b => b.addEventListener('click', () => {
    const f = findAgentFinding(b.dataset.agentView);
    const t = f && state.transactions.find(x => x.id === f.txId);
    if (t) txModal(t); else toast('Esse lançamento não existe mais.');
  }));
  $$('[data-agent-apply]', box).forEach(b => b.addEventListener('click', async () => {
    const f = findAgentFinding(b.dataset.agentApply);
    if (!f) return;
    const t = state.transactions.find(x => x.id === f.txId);
    if (!t) { await setFindingStatus(f.key, 'dispensado'); return; }
    try {
      // aplicar só com este toque de confirmação; a correção alimenta o
      // aprendizado por histórico do motor de categorização
      await api('/api/transactions/' + t.id, { method: 'PUT',
        body: JSON.stringify({ category: f.suggestedCategory }) });
      f.status = 'aplicado';
      await saveAgents();
      toast(`Arrumado: “${t.description}” agora é ${f.suggestedCategory}. Aprendi pra próxima.`);
      await loadState();
    } catch (e) { toast(e.message || 'Não consegui aplicar agora.'); }
  }));
  const missionAction = async (status, msg) => {
    const data = agentsData();
    if (!data.mission) return;
    data.mission.status = status;
    data.mission.updatedAt = Date.now();
    await saveAgents();
    renderAgents();
    toast(msg, status === 'concluida' ? 'party' : undefined);
  };
  $('[data-mission-accept]', box)?.addEventListener('click', () =>
    missionAction('aceita', 'Missão aceita. Bora, leve e sem cobrança.'));
  $('[data-mission-done]', box)?.addEventListener('click', () =>
    missionAction('concluida', 'Missão concluída! A toca tá orgulhosa.'));
  $('[data-mission-dismiss]', box)?.addEventListener('click', () =>
    missionAction('dispensada', 'Missão dispensada — semana que vem tem outra.'));
}
function agentsSettingsHtml() {
  const s = agentsData().settings;
  const row = (key, title, desc) => `
    <div class="switch-row"><div><b>${title}</b><small>${desc}</small></div>
      <button type="button" class="switch" role="switch" aria-checked="${Boolean(s[key])}"
        aria-label="${title}" data-agent-setting="${key}"></button></div>`;
  return `<div class="settings-section" id="agentsSettings">
    <h3>${ico('spark')} Agentes do Nico</h3>
    <p style="color:var(--muted);font-size:.88rem;margin:0">Cinco modos do Nico de olho nas tuas contas, com cálculo
    aqui ${IS_ANDROID ? 'no aparelho' : 'no teu servidor'} e frases prontas — nada executa sem tua confirmação.
    Os achados aparecem na aba do Nico e entram no backup JSON.</p>
    ${AGENTS_META.map(m => row(m.id, m.name, m.desc)).join('')}
    ${row('notifications', 'Notificações dos agentes',
      IS_ANDROID ? 'Avisa achado novo do Vigia/Sentinela e a missão da semana. No máximo 3 por dia; o Arrumador nunca notifica.'
        : 'Na web os achados ficam no app (sem push). No APK, avisa no máximo 3 por dia.')}
    ${row('reclamaoNotifications', 'Reclamão pode notificar',
      'Por padrão o Reclamão é discreto: só aparece no app. Liga aqui se quiser o puxão de orelha na barra de notificações também.')}
    ${row('briefing', 'Briefing do dia no chat',
      'Ao abrir a aba do Nico pela primeira vez no dia, ele resume o que merece atenção: compromisso vencendo, achado de agente e sobra do mês. Uma vez por dia.')}
    ${customRules().length ? `<p style="color:var(--muted);font-size:.88rem;margin:.6rem 0 0"><b>Agentes personalizados</b> (criados por você no chat):</p>` +
      customRules().map(r => `<div class="switch-row"><div><b>${esc(r.label)}</b><small>Este mês: ${fmt(customRuleMonthTotal(r, todayISO().slice(0, 7)).total)} de ${fmt(r.cap)}</small></div>
        <button type="button" class="btn small ghost" data-custom-del="${esc(r.id)}">Apagar</button></div>`).join('') : ''}
  </div>`;
}
function memorySettingsHtml() {
  const mem = nicoMemoryData();
  return `<div class="settings-section" id="memorySettings">
    <h3>${ico('spark')} Memória do Nico</h3>
    <p style="color:var(--muted);font-size:.88rem;margin:0">Apelido e fatos que você pediu pra guardar
    (“me chama de …”, “lembra que …”). Fica ${IS_ANDROID ? 'só neste aparelho' : 'no teu servidor'} e
    <b>fora do backup</b>, a não ser que você ligue a opção abaixo. Senha, chave e dado bancário o Nico não guarda.</p>
    ${mem.nickname ? `<div class="switch-row"><div><b>Apelido: ${esc(mem.nickname)}</b><small>Usado nas saudações e na conversa.</small></div>
      <button type="button" class="btn small ghost" data-memory-del-nick>Esquecer</button></div>` : ''}
    ${mem.facts.map(f => `<div class="switch-row"><div><b>${esc(f.text)}</b><small>Guardado em ${fmtDateBR(new Date(f.createdAt).toISOString().slice(0, 10))}</small></div>
      <button type="button" class="btn small ghost" data-memory-del-fact="${esc(f.id)}">Esquecer</button></div>`).join('')}
    ${!mem.nickname && !mem.facts.length ? '<p style="color:var(--muted);font-size:.88rem;margin:0">Nada guardado ainda.</p>' : ''}
    <div class="switch-row"><div><b>Incluir memória no backup JSON</b><small>Desligado por padrão: apelido e fatos não vão no arquivo de backup.</small></div>
      <button type="button" class="switch" role="switch" aria-checked="${Boolean(mem.memoryInBackup)}"
        aria-label="Incluir memória no backup JSON" data-memory-backup></button></div>
    ${mem.nickname || mem.facts.length ? '<button type="button" class="btn small ghost" data-memory-clear>Esquecer tudo</button>' : ''}
  </div>`;
}
function bindMemorySettings() {
  const refresh = async () => { await saveNicoMemory(); settingsModal(); };
  $('[data-memory-del-nick]')?.addEventListener('click', async () => {
    nicoMemoryData().nickname = null; toast('Feito. Esqueci o apelido.'); await refresh();
  });
  $$('#modalContent [data-memory-del-fact]').forEach(b => b.addEventListener('click', async () => {
    const memNow = nicoMemoryData(); memNow.facts = memNow.facts.filter(f => f.id !== b.dataset.memoryDelFact);
    toast('Feito. Esqueci esse fato.'); await refresh();
  }));
  $('[data-memory-clear]')?.addEventListener('click', async () => {
    const mem = nicoMemoryData(); mem.nickname = null; mem.facts = [];
    toast('Feito. Memória limpa.'); await refresh();
  });
  $('[data-memory-backup]')?.addEventListener('click', async (e) => {
    const mem = nicoMemoryData();
    mem.memoryInBackup = !mem.memoryInBackup;
    e.currentTarget.setAttribute('aria-checked', String(mem.memoryInBackup));
    await saveNicoMemory();
    toast(mem.memoryInBackup ? 'Memória entra no próximo backup.' : 'Memória fora do backup.');
  });
}
function bindAgentsSettings() {
  $$('#modalContent [data-custom-del]').forEach(btn => btn.addEventListener('click', async () => {
    const rule = customRules().find(r => r.id === btn.dataset.customDel);
    const remainingRules = customRules().filter(r => r.id !== btn.dataset.customDel);
    const data = agentsData();
    data.customRules = remainingRules;
    data.findings = data.findings.filter(f => !f.key.startsWith('custom:' + btn.dataset.customDel + ':'));
    await saveAgents(); renderAgents();
    toast(rule ? `Feito. Agente “${rule.label}” apagado.` : 'Agente apagado.');
    settingsModal();
  }));
  $$('#modalContent [data-agent-setting]').forEach(btn => btn.addEventListener('click', async () => {
    const key = btn.dataset.agentSetting;
    const data = agentsData();
    data.settings[key] = !data.settings[key];
    btn.setAttribute('aria-checked', String(data.settings[key]));
    await saveAgents();
    renderAgents();
    toast(data.settings[key] ? 'Ligado.' : 'Desligado.');
    if (data.settings[key] && AGENTS_META.some(a => a.id === key)) scheduleAgentScan();
  }));
}

/* ---------- agentes dentro do chat principal (1.4.7) ----------
   Sem painel no topo: achado novo entra como mensagem do agente na
   conversa, status/comandos respondem no chat e o Nico sugere o agente
   certo pra situação. Controle manual continua em Ajustes. */
const agentMeta = (id) => AGENTS_META.find(a => a.id === id) ||
  { id: 'personalizado', name: 'Agente personalizado', icon: 'target', desc: 'Regra que você criou pra vigiar um teto mensal.' };
const agentShort = (id) => agentMeta(id).name.replace('Nico ', '');
function agentCurrentFinding(id) {
  if (id === 'missao') {
    const m = agentsData().mission;
    return (m && m.week === isoWeekKey(todayISO()) && (m.status === 'proposta' || m.status === 'aceita')) ? m : null;
  }
  return activeAgentFindings(id)[0] || null;
}
function agentStatusLine(meta) {
  const data = agentsData();
  if (!data.settings[meta.id]) return `${meta.name}: desligado.`;
  if (meta.id === 'missao') {
    const m = data.mission;
    if (!m || m.week !== isoWeekKey(todayISO())) return `${meta.name}: ligado, missão da semana já já aparece.`;
    if (m.status === 'concluida') return `${meta.name}: missão da semana concluída.`;
    if (m.status === 'dispensada') return `${meta.name}: missão desta semana dispensada.`;
    return `${meta.name}: ${m.status === 'aceita' ? 'missão aceita' : 'missão proposta'} — ${m.title}. ${missionProgress(m)}`;
  }
  const findings = activeAgentFindings(meta.id);
  if (!findings.length) return `${meta.name}: ligado, tudo tranquilo por aqui.`;
  const f = findings[0];
  return `${meta.name}: ${f.title}. ${f.text}` +
    (findings.length > 1 ? ` (+${findings.length - 1} outro(s) achado(s) esperando)` : '');
}
function appendAgentChatCard(agentId, title, text, findingKey) {
  const meta = agentMeta(agentId);
  const log = $('#chatLog');
  if (!log) return null;
  // mesmo achado nunca vira dois balões: se já está na conversa, só atualiza
  if (findingKey) {
    const existing = log.querySelector(`.agent-chat-row[data-agent-chat-key="${CSS.escape(findingKey)}"]`);
    if (existing) { renderAgents(); existing.scrollIntoView({ block: 'nearest' }); return existing; }
  }
  const row = document.createElement('div');
  row.className = 'chat-row agent-chat-row';
  if (findingKey) row.dataset.agentChatKey = findingKey;
  const actions = findingKey && agentId !== 'missao'
    ? agentFindingActions(findAgentFinding(findingKey) || { key: findingKey, agent: agentId, status: 'novo' })
    : findingKey === 'missao-atual'
      ? (agentsData().mission?.status === 'proposta'
          ? '<div class="agent-actions"><button type="button" class="btn primary small" data-mission-accept>Aceitar missão</button><button type="button" class="btn small ghost" data-mission-dismiss>Agora não</button></div>'
          : agentsData().mission?.status === 'aceita'
            ? '<div class="agent-actions"><button type="button" class="btn primary small" data-mission-done>Concluir missão</button><button type="button" class="btn small ghost" data-mission-dismiss>Dispensar</button></div>'
            : `<p class="agent-chat-done">Missão ${esc(agentsData().mission?.status || 'dispensada')}.</p>`)
      : '';
  row.innerHTML = `<span class="chat-avatar agent-chat-avatar" aria-hidden="true">${nicoSvg('normal')}
      <span class="agent-badge">${ico(meta.icon)}</span></span>
    <div class="chat-msg assistant agent-chat-msg">
      <b class="agent-chat-name">${esc(meta.name)}</b>
      <b>${esc(title)}</b><p>${esc(text)}</p>${actions}</div>`;
  log.appendChild(row);
  bindAgentActions(row);
  scrollChat();
  return row;
}
/* achado novo vira mensagem no chat, uma única vez (chatPresented) */
const agentChatShownThisSession = new Set();
async function presentPendingAgentChat() {
  if (appLocked || presentPendingAgentChat.busy) return;
  presentPendingAgentChat.busy = true;
  try {
  const data = agentsData();
  const presented = new Set(data.chatPresented || []);
  const pending = data.findings
    .filter(f => f.status === 'novo' && data.settings[f.agent] !== false // tratado nunca reapresenta
      && !agentChatShownThisSession.has(f.key))
    .sort((a, b) => a.createdAt - b.createdAt);
  const mission = data.settings.missao ? agentCurrentFinding('missao') : null;
  const missionKey = mission && mission.status === 'proposta' ? 'missao:' + mission.week : null;
  if (!pending.length && !(missionKey && !agentChatShownThisSession.has(missionKey))) return;
  for (const f of pending) {
    appendAgentChatCard(f.agent, f.title, f.text, f.key);
    agentChatShownThisSession.add(f.key);
    presented.add(f.key);
  }
  if (missionKey && !agentChatShownThisSession.has(missionKey)) {
    appendAgentChatCard('missao', mission.title, mission.text + ' ' + missionProgress(mission), 'missao-atual');
    agentChatShownThisSession.add(missionKey);
    presented.add(missionKey);
  }
  data.chatPresented = [...presented].slice(-200);
  await saveAgents();
  } finally { presentPendingAgentChat.busy = false; }
}
function agentActionChips(meta) {
  const data = agentsData();
  const chips = [];
  if (!data.settings[meta.id]) {
    chips.push({ label: `Ligar o ${agentShort(meta.id)}`, action: () => toggleAgentFromChat(meta.id, true) });
    return chips;
  }
  if (meta.id === 'missao') {
    const m = agentCurrentFinding('missao');
    if (m && m.status === 'proposta') {
      chips.push({ label: 'Aceitar missão', action: () => missionFromChat('aceita') });
      chips.push({ label: 'Agora não', action: () => missionFromChat('dispensada') });
    } else if (m) {
      chips.push({ label: 'Concluir missão', action: () => missionFromChat('concluida') });
      chips.push({ label: 'Dispensar missão', action: () => missionFromChat('dispensada') });
    }
    return chips;
  }
  const f = activeAgentFindings(meta.id)[0];
  if (f) chips.push({ label: `Ver o que o ${agentShort(meta.id)} achou`,
    action: () => appendAgentChatCard(meta.id, f.title, f.text, f.key) });
  return chips;
}
async function toggleAgentFromChat(id, on) {
  const data = agentsData();
  data.settings[id] = on;
  await saveAgents();
  const reply = on
    ? `Feito. ${agentMeta(id).name} ligado — já está de olho. Se achar algo, te conto aqui no chat.`
    : `Feito. ${agentMeta(id).name} desligado. Não vigio mais isso até você ligar de novo (aqui no chat ou em Ajustes).`;
  appendNico(reply);
  await persistChat(null, reply);
  if (on) scheduleAgentScan();
}
async function missionFromChat(status) {
  const data = agentsData();
  if (!data.mission) return;
  data.mission.status = status;
  data.mission.updatedAt = Date.now();
  await saveAgents();
  const reply = status === 'aceita' ? 'Feito. Missão aceita. Bora, leve e sem cobrança — eu acompanho aqui.'
    : status === 'concluida' ? 'Feito. Missão concluída! A toca tá orgulhosa.'
    : 'Feito. Missão dispensada, sem ressentimento. Semana que vem proponho outra.';
  appendNico(reply);
  await persistChat(null, reply);
}
const AGENT_NAME_RE = [
  ['vigia', /\bvigia\b/], ['arrumador', /\barrumador\b/], ['sentinela', /\bsentinela\b/],
  ['missao', /\bmissao\b/], ['reclamao', /\breclamao\b/],
];
function mentionedAgent(t) {
  const hit = AGENT_NAME_RE.find(([, re]) => re.test(t));
  return hit ? hit[0] : null;
}
/* situação descrita -> agente que resolve (sugestão, sem hijack de comando) */
function suggestedAgentFor(t) {
  if (/(cobranca|duplicad|cobraram|assinatura.*(subiu|aumentou|caro)|estranh)/.test(t)) return 'vigia';
  if (/(categoria errada|em outros|sem categoria|recategoriz|arruma.*categoria)/.test(t)) return 'arrumador';
  if (/(estourar|estourando|limite|nao vai sobrar|sobra.*risco|apertado.*mes|medo de gastar)/.test(t)) return 'sentinela';
  if (/(economizar|quebrar a rotina|desafio|segurar.*gasto|gastar menos)/.test(t)) return 'missao';
  if (/(gasto grande|gastei muito|fora do padrao|exagerei|pesou)/.test(t)) return 'reclamao';
  return null;
}
/* true = respondeu no chat (local, sem gastar Groq) */
async function handleAgentChat(message) {
  const t = normText(message);
  const mentioned = mentionedAgent(t);
  const talksAgents = /\bagentes?\b/.test(t) || mentioned;
  // ligar/desligar pelo chat, com confirmação em chip
  const toggle = t.match(/\b(desliga|desativ|para de|liga|ativ|religa)\w*\b/);
  if (mentioned && toggle && !/(como|status|achou|acharam)/.test(t)) {
    const on = /^(liga|ativ|religa)/.test(toggle[1]);
    const meta = agentMeta(mentioned);
    if (agentsData().settings[mentioned] === on) {
      const reply = `O ${meta.name} já está ${on ? 'ligado' : 'desligado'}.`;
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const reply = on ? `Quer que eu ligue o ${meta.name}? Ele passa a vigiar e te conta aqui no chat quando achar algo.`
      : `Quer que eu desligue o ${meta.name}? Ele para de vigiar até você ligar de novo.`;
    appendNico(reply, [
      { label: on ? `Ligar o ${agentShort(mentioned)}` : `Desligar o ${agentShort(mentioned)}`,
        action: () => toggleAgentFromChat(mentioned, on) },
      { label: 'Deixa como está', action: () => appendNico('Beleza, não mexi em nada.') },
    ]);
    await persistChat(message, reply);
    return true;
  }
  // missão pelo chat
  if (/\bmissao\b/.test(t) && /(aceit|topo|bora)/.test(t)) {
    const m = agentCurrentFinding('missao');
    const reply = m && m.status === 'proposta'
      ? `Confirma pra eu marcar a missão como aceita? É esta: ${m.title}.`
      : 'Não tem missão proposta esperando aceite agora.';
    appendNico(reply, m && m.status === 'proposta'
      ? [{ label: 'Aceitar missão', action: () => missionFromChat('aceita') }] : []);
    await persistChat(message, reply);
    return true;
  }
  if (/\bmissao\b/.test(t) && /(dispens|agora nao|nao quero|conclu|terminei|fiz)/.test(t)) {
    const done = /(conclu|terminei|fiz)/.test(t);
    const m = agentCurrentFinding('missao');
    const reply = m ? `Confirma pra eu marcar a missão como ${done ? 'concluída' : 'dispensada'}?`
      : 'Não tem missão ativa agora.';
    appendNico(reply, m ? [{ label: done ? 'Concluir missão' : 'Dispensar missão',
      action: () => missionFromChat(done ? 'concluida' : 'dispensada') }] : []);
    await persistChat(message, reply);
    return true;
  }
  // aplicar/ignorar sugestão do Arrumador pelo chat (confirmação no cartão)
  if (/(aplica|aceita|arruma)/.test(t) && /(sugestao|arrumador|categoria)/.test(t)) {
    const f = activeAgentFindings('arrumador')[0];
    if (f) {
      appendAgentChatCard('arrumador', f.title, f.text + ' Toca em Aplicar pra eu gravar a correção.', f.key);
      await persistChat(message, `Nico Arrumador: ${f.title}. ${f.text}`);
    } else {
      const reply = 'O Nico Arrumador não tem nenhuma sugestão esperando agora — tá tudo categorizado.';
      appendNico(reply); await persistChat(message, reply);
    }
    return true;
  }
  if (/(ignora|descarta)/.test(t) && /(sugestao|arrumador)/.test(t)) {
    const f = activeAgentFindings('arrumador')[0];
    const reply = f ? `Confirma pra eu ignorar esta sugestão do Arrumador? ${f.title}.`
      : 'Não tem sugestão do Arrumador esperando agora.';
    appendNico(reply, f ? [{ label: 'Ignorar sugestão', action: async () => {
      await setFindingStatus(f.key, 'ignorado');
      appendNico('Ignorado — não repito esse achado.');
    } }] : []);
    await persistChat(message, reply);
    return true;
  }
  // status: todos ou um específico (inclui "Como é que tá os agentes")
  if (talksAgents && /(como|status|achou|acharam|algo|ta |tão|estao|novidade|resumo)/.test(t)) {
    if (mentioned) {
      const meta = agentMeta(mentioned);
      const reply = agentStatusLine(meta);
      appendNico(reply, agentActionChips(meta));
      await persistChat(message, reply);
      return true;
    }
    const lines = AGENTS_META.map(agentStatusLine);
    for (const r of customRules()) {
      const { total } = customRuleMonthTotal(r, todayISO().slice(0, 7));
      lines.push(`Agente personalizado “${r.label}”: ${r.enabled === false ? 'desligado' : 'ligado'}, este mês ${fmt(total)} de ${fmt(r.cap)}.`);
    }
    const reply = 'Olha como tão os agentes:\n' + lines.join('\n');
    const chips = AGENTS_META.flatMap(agentActionChips).slice(0, 4);
    appendNico(reply, chips);
    await persistChat(message, reply);
    return true;
  }
  if (talksAgents) {
    const reply = 'Meus cinco agentes moram aqui no chat: Vigia, Arrumador, Sentinela, Missão e Reclamão. ' +
      'Pergunta “como tão os agentes?” que eu te conto o que cada um achou, ou fala “desliga o Reclamão” que eu cuido. ' +
      'O controle manual fica em Ajustes → Agentes do Nico.';
    appendNico(reply, [{ label: 'Como tão os agentes?', value: 'Como tão os agentes?' }]);
    await persistChat(message, reply);
    return true;
  }
  // situação sem mencionar agente: sugere o certo (só conversa, não comando)
  const commandLike = /(gastei|paguei|comprei|recebi|entrou|adiciona|cria uma meta|transfer)/.test(t);
  if (!commandLike) {
    const suggested = suggestedAgentFor(t);
    if (suggested) {
      const meta = agentMeta(suggested);
      const on = agentsData().settings[suggested];
      const reply = on
        ? `Isso é trabalho pro ${meta.name} — ${meta.desc.charAt(0).toLowerCase() + meta.desc.slice(1)} ` +
          agentStatusLine(meta).replace(meta.name + ': ', 'Agora mesmo: ')
        : `Isso é trabalho pro ${meta.name}, mas ele está desligado. ${meta.desc} Quer que eu ligue?`;
      appendNico(reply, agentActionChips(meta));
      await persistChat(message, reply);
      return true;
    }
  }
  return false;
}


/* ---------- interação estilo Pierre + Tony (1.4.8) ----------
   Pierre: agente avisa antes de virar surpresa (briefing), pergunta do
   teu jeito com valor exato, agente personalizado criado por você.
   Tony: "Feito." curto, correção por mensagem, memória com esquecer,
   bom dia proativo, número exato ou "não sei", uma mensagem várias ações.
   Tudo cálculo local; gravar/mudar dado só com confirmação em chip/cartão. */
function nicoMemoryData() {
  const cur = state.nicoMemory;
  if (cur && Array.isArray(cur.notes) && Array.isArray(cur.facts) &&
      'nickname' in cur && 'briefingLastDate' in cur && 'memoryInBackup' in cur) return cur;
  const raw = (state.nicoMemory && typeof state.nicoMemory === 'object') ? state.nicoMemory : {};
  state.nicoMemory = {
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    planDraft: raw.planDraft || null,
    nickname: raw.nickname ? String(raw.nickname).slice(0, 30) : null,
    facts: Array.isArray(raw.facts) ? raw.facts.filter(f => f && f.text).slice(-30) : [],
    briefingLastDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.briefingLastDate || '') ? raw.briefingLastDate : '',
    memoryInBackup: raw.memoryInBackup === true,
    lastTxId: raw.lastTxId || null,
    updatedAt: raw.updatedAt || null,
  };
  return state.nicoMemory;
}
async function saveNicoMemory() {
  const mem = nicoMemoryData();
  try {
    const r = await api('/api/nico-memory', { method: 'POST', body: JSON.stringify(mem) });
    if (r && r.nicoMemory) state.nicoMemory = r.nicoMemory;
  } catch (e) { /* fica no estado local; próxima ação tenta de novo */ }
  return nicoMemoryData();
}
const nicoNickname = () => nicoMemoryData().nickname;
async function setLastChatTx(id) {
  if (!id) return;
  nicoMemoryData().lastTxId = id;
  await saveNicoMemory();
}
const SENSITIVE_MEMORY_RE = /(senha|chave|gsk_|token|cpf|cartao.*(numero|senha)|numero do cartao|cvv|pin do|conta.*senha|client secret)/i;

/* --- briefing proativo: 1x/dia ao entrar na aba do Nico --- */
async function maybeDailyBriefing(force = false) {
  if (appLocked) return false;
  const data = agentsData();
  if (data.settings.briefing === false) return false;
  const mem = nicoMemoryData();
  const today = todayISO();
  if (!force && mem.briefingLastDate === today) return false;
  mem.briefingLastDate = today;
  await saveNicoMemory(); // marca antes: reabrir a aba não repete
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const nick = mem.nickname ? ', ' + mem.nickname : '';
  const tomorrow = new Date(Date.now() + agentDayMs);
  const tomorrowISO = tomorrow.getFullYear() + '-' + String(tomorrow.getMonth() + 1).padStart(2, '0') +
    '-' + String(tomorrow.getDate()).padStart(2, '0');
  const items = [];
  const due = pendingCommitmentsList().filter(c => c.date <= tomorrowISO);
  for (const c of due.slice(0, 3)) {
    const when = c.date < today ? 'atrasado desde ' + fmtDateBR(c.date)
      : c.date === today ? 'hoje' : 'amanhã';
    items.push(`${c.kind === 'pagar' ? '↑ A pagar' : '↓ A receber'} ${fmt(c.amount)} · ${c.description} (${when}).`);
  }
  const findings = data.findings.filter(f => f.status === 'novo' &&
    data.settings[f.agent] !== false);
  if (findings.length)
    items.push(`Meus agentes acharam ${findings.length} ${findings.length === 1 ? 'coisa' : 'coisas'} pra você olhar — a primeira: ${findings[0].title}.`);
  const mission = data.settings.missao ? agentCurrentFinding('missao') : null;
  if (mission && mission.status === 'proposta')
    items.push(`Missão da semana proposta: ${mission.title}.`);
  const s = summary(today.slice(0, 7));
  const saldo = activeAccounts().reduce((x, a) => x + a.balance, 0);
  let reply;
  if (items.length) {
    reply = `${greet}${nick}! Antes de virar surpresa, olha o que merece atenção hoje:\n` +
      items.slice(0, 4).join('\n') +
      `\nSobra do mês até aqui: ${fmt(s.sobra)} (entrou ${fmt(s.entradas)}, saiu ${fmt(s.gastos)}).`;
  } else if (activeAccounts().length) {
    reply = `${greet}${nick}! Nada vencendo nem achado novo dos agentes por aqui. ` +
      `Saldo total ${fmt(saldo)} e sobra do mês em ${fmt(s.sobra)}. Me conta um gasto ou pergunta qualquer número que eu respondo exato.`;
  } else {
    reply = `${greet}${nick}! Ainda não tem conta cadastrada aqui — cria a primeira que eu começo a vigiar e te avisar antes de virar surpresa.`;
  }
  const chips = [];
  if (findings.length) chips.push({ label: 'Como tão os agentes?', value: 'Como tão os agentes?' });
  if (due.length) chips.push({ label: 'Meus compromissos', value: 'Quais são meus próximos compromissos?' });
  chips.push({ label: 'Beleza, valeu', action: () => {
    $$('#chatLog .nico-chips').forEach(el => el.remove());
  } });
  appendNico(reply, chips);
  await persistChat(null, reply);
  return true;
}

/* --- resposta com número exato (local, sem gastar Groq) --- */
const TERM_SYNONYMS = {
  delivery: /\b(delivery|ifood|rappi|uber eats|ze delivery)\b/,
  mercado: /\b(supermercado|mercadinho|atacadao|assai|carrefour|mercado)\b/,
  lanche: /\b(lanche|hamburguer|pizza|esfiha|acai)\b/,
  uber: /\b(uber|99app|99 pop|indrive)\b/,
  jogo: /\b(steam|playstation|xbox|nintendo|jogo|games?)\b/,
  streaming: /\b(netflix|spotify|youtube|disney|globoplay|crunchyroll|prime video|hbo)\b/,
};
function txMatchesTerm(t, term) {
  const cat = Object.keys(CATEGORY_META).find(c => normText(c) === term);
  if (cat) return t.category === cat;
  const desc = normText(t.description);
  if (term === 'mercado' && desc.includes('mercado pago')) return false;
  if (TERM_SYNONYMS[term]) return TERM_SYNONYMS[term].test(desc);
  return desc.includes(term) || merchantKey(t.description).includes(term);
}
function cleanExactTerm(raw) {
  return normText(raw || '')
    .replace(/\b(esse mes|este mes|no mes|mes passado|mes anterior|por mes|no total|ao todo)\b/g, ' ')
    .replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(com|de|do|da|no|na|em|o|a|os|as)\s+/, '');
}
function exactTermAnswer(term, month, countOnly) {
  const hits = state.transactions.filter(t => t.type === 'gasto' &&
    monthOf(t.date) === month && txMatchesTerm(t, term));
  const label = term.charAt(0).toUpperCase() + term.slice(1);
  if (!hits.length)
    return `Não sei te dizer um número porque não achei nenhum gasto com “${label}” em ${monthName(month)} aqui nos teus lançamentos. Se foi em dinheiro ou outra conta, me conta que eu lanço.`;
  const total = hits.reduce((x, t) => x + t.amount, 0);
  return countOnly
    ? `Exato: ${hits.length} ${hits.length === 1 ? 'vez' : 'vezes'} com ${label} em ${monthName(month)}, somando ${fmt(total)}.`
    : `Exato: ${fmt(total)} com ${label} em ${monthName(month)} (${hits.length} ${hits.length === 1 ? 'lançamento' : 'lançamentos'}).`;
}
function subscriptionsAnswer() {
  const today = todayISO();
  const byKey = new Map();
  for (const t of state.transactions.filter(x => x.type === 'gasto')) {
    const key = merchantKey(t.description);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(t);
  }
  const subs = [];
  for (const items of byKey.values()) {
    items.sort((a, b) => a.date.localeCompare(b.date));
    const last = items[items.length - 1];
    const months = new Set(items.map(t => monthOf(t.date)));
    const isSub = last.category === 'Assinaturas' ||
      items.some(t => t.category === 'Assinaturas') ||
      (months.size >= 2 && new Set(items.map(t => t.amount.toFixed(2))).size === 1);
    if (!isSub || agentDaysAgo(last.date, today) > 75 || last.date > today) continue;
    subs.push(last);
  }
  for (const c of pendingCommitmentsList().filter(c => c.recurrence === 'mensal' &&
      c.kind === 'pagar' && c.category === 'Assinaturas')) {
    if (!subs.some(t => normText(t.description) === normText(c.description)))
      subs.push({ description: c.description, amount: c.amount, date: c.date, commitment: true });
  }
  if (!subs.length)
    return 'Não achei nenhuma assinatura nos teus lançamentos recentes — não vou inventar. Se alguma cobra de outra conta, me conta que eu registro e o Vigia passa a vigiar o preço dela.';
  subs.sort((a, b) => b.amount - a.amount);
  const total = subs.reduce((x, t) => x + t.amount, 0);
  return 'Tuas assinaturas/recorrências que eu enxergo:\n' +
    subs.slice(0, 10).map(t => `• ${t.description}: ${fmt(t.amount)}${t.commitment ? ' (compromisso mensal, próximo ' + fmtDateBR(t.date) + ')' : ' (última cobrança ' + fmtDateBR(t.date) + ')'}`).join('\n') +
    `\nSomando as últimas cobranças: ${fmt(total)}/mês, mais ou menos.`;
}
async function handleExactQuestion(message) {
  const t = normText(message);
  const todayMonth = todayISO().slice(0, 7);
  const month = /(mes passado|mes anterior)/.test(t) ? addMonths(todayMonth, -1) : todayMonth;
  let reply = null;
  if (/(quais|que|minhas|tenho).{0,30}assinatura|assinaturas (eu )?tenho|assinaturas de streaming/.test(t)) {
    reply = subscriptionsAnswer();
  } else if (/(me mostra|mostra|mostre|resumo).{0,30}(gastos|gasto).{0,20}(mes|categoria)|gastos do mes|gasto por categoria|resumo do mes/.test(t)) {
    const s = summary(month);
    const cats = Object.entries(s.porCategoria).sort((a, b) => b[1] - a[1]);
    reply = !cats.length && !s.entradas
      ? `Não sei te mostrar resumo porque ${monthName(month)} ainda não tem lançamento aqui. Me conta um gasto ou importa o extrato que eu monto na hora.`
      : `Teus gastos de ${monthName(month)}, exatos:\n` +
        (cats.length ? cats.map(([c, v]) => `• ${c}: ${fmt(v)}`).join('\n') : '• Nenhum gasto lançado.') +
        `\nTotal que saiu: ${fmt(s.gastos)}. Entrou: ${fmt(s.entradas)}. Sobra do mês: ${fmt(s.sobra)}.`;
  } else if (/quantas vezes/.test(t)) {
    const m = t.match(/quantas vezes\s+(?:eu\s+)?(?:pedi|gastei|comprei|usei|fui|paguei)?\s*(?:com|de|no|na|em)?\s+(.+)$/);
    const term = m ? cleanExactTerm(m[1]) : '';
    if (term) reply = exactTermAnswer(term, month, true);
  } else if (/quanto\s+(eu\s+)?gastei\s+(com|de|no|na|em)\s+/.test(t)) {
    const m = t.match(/quanto\s+(?:eu\s+)?gastei\s+(?:com|de|no|na|em)\s+(.+)$/);
    const term = m ? cleanExactTerm(m[1]) : '';
    if (term) reply = exactTermAnswer(term, month, false);
  } else if (/quanto\s+(sobrou|entrou|saiu)/.test(t) && !/vai|vou|amanh/.test(t)) {
    const s = summary(month);
    if (!s.entradas && !s.gastos)
      reply = `Não sei: ${monthName(month)} ainda não tem lançamento aqui, então entrou, saiu e sobrou estão zerados nos meus dados.`;
    else if (/sobrou/.test(t)) reply = `Sobrou ${fmt(s.sobra)} em ${monthName(month)} — entrou ${fmt(s.entradas)} e saiu ${fmt(s.gastos)}.`;
    else if (/entrou/.test(t)) reply = `Entrou ${fmt(s.entradas)} em ${monthName(month)}.`;
    else reply = `Saiu ${fmt(s.gastos)} em ${monthName(month)}.`;
  }
  if (!reply) return false;
  appendNico(reply, contextualHelpChips().slice(0, 3));
  await persistChat(message, reply);
  return true;
}

/* --- correção por mensagem, sem formulário (Tony) --- */
async function handleCorrectionChat(message) {
  const t = normText(message);
  const isDelete = /\b(apaga|exclui|remove|deleta)\b/.test(t) &&
    /(esse|isso|ultimo|ultima|lancamento)/.test(t) && !/agente/.test(t);
  const isAmount = /^(corrige|corrigi|muda|altera|ajusta)\b/.test(t) &&
    (/(foi|pra|para|valor)/.test(t) && extractAmount(message) != null) ||
    /\bfoi\s+(?:r\$\s*)?[\d.,]+\s+na verdade\b/.test(t);
  const isCategory = /(muda|troca|coloca|passa).{0,25}categoria|corrige.{0,25}categoria/.test(t);
  const isDesc = /(muda|troca|corrige).{0,20}(descricao|nome).{0,10}(pra|para)\s+/.test(t);
  if (!isDelete && !isAmount && !isCategory && !isDesc) return false;
  const txId = nicoMemoryData().lastTxId;
  const tx = txId ? state.transactions.find(x => x.id === txId) : null;
  if (!tx) {
    const reply = 'Não tenho um lançamento recente da nossa conversa pra corrigir. Me fala qual é (valor e descrição) que eu acho, ou corrige na lista de movimentações.';
    appendNico(reply); await persistChat(message, reply); return true;
  }
  const describe = `“${tx.description}” de ${fmt(tx.amount)} (${fmtDateBR(tx.date)}, ${tx.category})`;
  let reply, confirmLabel, apply;
  if (isDelete) {
    reply = `Apago ${describe}? Isso some do saldo também.`;
    confirmLabel = 'Apagar lançamento';
    apply = async () => {
      await api('/api/transactions/' + tx.id, { method: 'DELETE' });
      nicoMemoryData().lastTxId = null; await saveNicoMemory();
      return `Feito. Apaguei ${describe}.`;
    };
  } else if (isCategory) {
    const m = message.match(/(?:pra|para)\s+(.+)$/i);
    const term = m ? m[1].trim().replace(/[.!?]+$/, '') : '';
    const cat = matchCategory(term) || (guessCategory(term) !== 'Outros' ? guessCategory(term) : null);
    if (!cat) {
      const r = `Não reconheci a categoria “${term}”. As que eu uso: ${Object.keys(CATEGORY_META).join(', ')}.`;
      appendNico(r); await persistChat(message, r); return true;
    }
    reply = `Mudo ${describe} pra categoria ${cat}?`;
    confirmLabel = 'Mudar pra ' + cat;
    apply = async () => {
      await api('/api/transactions/' + tx.id, { method: 'PUT', body: JSON.stringify({ category: cat }) });
      return `Feito. ${describe} agora é ${cat} — e eu aprendo pra próxima.`;
    };
  } else if (isDesc) {
    const m = message.match(/(?:pra|para)\s+(.+)$/i);
    const desc = m ? m[1].trim().replace(/[.!?]+$/, '').slice(0, 80) : '';
    if (!desc) return false;
    reply = `Mudo a descrição de ${describe} pra “${desc}”?`;
    confirmLabel = 'Mudar descrição';
    apply = async () => {
      await api('/api/transactions/' + tx.id, { method: 'PUT', body: JSON.stringify({ description: desc }) });
      return `Feito. Agora está como “${desc}”.`;
    };
  } else {
    const amount = extractAmount(message);
    if (!(amount > 0)) return false;
    reply = `Corrijo ${describe} pra ${fmt(amount)}?`;
    confirmLabel = 'Corrigir pra ' + fmt(amount);
    apply = async () => {
      await api('/api/transactions/' + tx.id, { method: 'PUT', body: JSON.stringify({ amount }) });
      return `Feito. Corrigi pra ${fmt(amount)} — saldo atualizado.`;
    };
  }
  appendNico(reply, [
    { label: confirmLabel, action: async () => {
        try {
          const done = await apply();
          await loadState();
          appendNico(done);
          await persistChat(null, done);
        } catch (e) { appendNico(e.message || 'Não consegui corrigir agora.'); }
      } },
    { label: 'Deixa como está', action: () => appendNico('Beleza, não mexi em nada.') },
  ]);
  await persistChat(message, reply);
  return true;
}

/* --- memória do Nico (Tony): guardar, usar e esquecer --- */
async function handleMemoryChat(message) {
  const t = normText(message);
  const mem = nicoMemoryData();
  const nickMatch = message.match(/me chama de\s+(.+?)[.!?]*$/i) ||
    message.match(/meu apelido (?:é|eh|e)\s+(.+?)[.!?]*$/i);
  if (nickMatch) {
    const nick = nickMatch[1].trim().slice(0, 30);
    if (!nick || SENSITIVE_MEMORY_RE.test(nick)) {
      const reply = 'Esse apelido eu não guardo — parece dado sensível, e memória aqui é só apelido e fato leve.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const reply = `Quer que eu te chame de ${nick} daqui pra frente? Fica guardado só aqui${mem.memoryInBackup ? ' e no backup (você ligou essa opção)' : ', fora do backup'}.`;
    appendNico(reply, [
      { label: 'Pode chamar de ' + nick, action: async () => {
          nicoMemoryData().nickname = nick; await saveNicoMemory();
          const done = `Feito. Prazer, ${nick} — já gravei aqui na toca.`;
          appendNico(done); await persistChat(null, done);
        } },
      { label: 'Deixa como está', action: () => appendNico('Beleza, sigo te chamando do jeito de sempre.') },
    ]);
    await persistChat(message, reply); return true;
  }
  if (/(o que voce lembra|o que vc lembra|qual (e )?meu apelido|o que sabe de mim|minha memoria|o que guardou de mim)/.test(t)) {
    const reply = (mem.nickname || mem.facts.length)
      ? 'O que eu guardo de você aqui na toca:\n' +
        (mem.nickname ? `• Apelido: ${mem.nickname}\n` : '') +
        mem.facts.map(f => '• ' + f.text).join('\n') +
        '\nFala “esquece isso” ou “esquece o que falei de …” que eu apago. Também dá pra ver e apagar em Ajustes → Memória do Nico.'
      : 'Ainda não guardei nada de você — nem apelido, nem fato. Fala “me chama de …” ou “lembra que …” que eu guardo aqui (fora do backup, a não ser que você ligue a opção em Ajustes).';
    appendNico(reply); await persistChat(message, reply); return true;
  }
  const forgetMatch = t.match(/esquece\s+(?:o que (?:eu )?(?:te )?falei de|que|o|a)?\s*(.*)$/);
  if (/^esquece\b/.test(t) || /\besquece isso\b/.test(t)) {
    const term = forgetMatch ? cleanExactTerm(forgetMatch[1] || '') : '';
    if (/apelido/.test(t) && mem.nickname) {
      const reply = `Esqueço teu apelido (${mem.nickname})?`;
      appendNico(reply, [
        { label: 'Esquecer apelido', action: async () => {
            nicoMemoryData().nickname = null; await saveNicoMemory();
            const done = 'Feito. Esqueci o apelido.';
            appendNico(done); await persistChat(null, done);
          } },
        { label: 'Deixa como está', action: () => appendNico('Beleza, não esqueci nada.') },
      ]);
      await persistChat(message, reply); return true;
    }
    const targets = term && term !== 'isso'
      ? mem.facts.filter(f => normText(f.text).includes(term))
      : mem.facts.slice(-1);
    if (!targets.length) {
      const reply = term && term !== 'isso'
        ? `Não achei nada guardado sobre “${term}” pra esquecer — não vou fingir que esqueci.`
        : 'Não tem nada guardado na minha memória pra esquecer agora.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const reply = `Esqueço ${targets.length === 1 ? 'isto' : 'estes ' + targets.length + ' fatos'}? ${targets.map(f => '“' + f.text + '”').join(' · ')}`;
    appendNico(reply, [
      { label: 'Esquecer', action: async () => {
          const ids = new Set(targets.map(f => f.id));
          const memNow = nicoMemoryData(); memNow.facts = memNow.facts.filter(f => !ids.has(f.id));
          await saveNicoMemory();
          const done = 'Feito. Esqueci — não uso mais isso nas conversas.';
          appendNico(done); await persistChat(null, done);
        } },
      { label: 'Deixa como está', action: () => appendNico('Beleza, continuo lembrando.') },
    ]);
    await persistChat(message, reply); return true;
  }
  const factMatch = message.match(/^(?:nico,?\s*)?(?:lembra que|guarda isso:?|anota que|anota ai:?)\s+(.+)$/i);
  if (factMatch) {
    const fact = factMatch[1].trim().replace(/[.!?]+$/, '').slice(0, 200);
    if (!fact) return false;
    if (SENSITIVE_MEMORY_RE.test(fact)) {
      const reply = 'Isso eu não guardo na memória — parece senha/chave/dado bancário, e aqui não é lugar disso. Guarda num cofre de senhas; comigo fica só fato leve.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    if (mem.facts.some(f => normText(f.text) === normText(fact))) {
      const reply = 'Isso eu já tinha guardado — tá na minha memória.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const reply = `Guardo isto na minha memória? “${fact}” Fica ${mem.memoryInBackup ? 'no backup também (opção ligada em Ajustes)' : 'só aqui, fora do backup'}.`;
    appendNico(reply, [
      { label: 'Guardar', action: async () => {
          const m2 = nicoMemoryData();
          m2.facts = [...m2.facts, { id: 'fact-' + Date.now(), text: fact, createdAt: Date.now() }].slice(-30);
          await saveNicoMemory();
          const done = 'Feito. Guardado — uso nas próximas conversas. “Esquece isso” apaga quando quiser.';
          appendNico(done); await persistChat(null, done);
        } },
      { label: 'Não guardar', action: () => appendNico('Beleza, não guardei nada.') },
    ]);
    await persistChat(message, reply); return true;
  }
  return false;
}

/* --- agente personalizado (Pierre): regra tua, vigia local --- */
function customRules() {
  const data = agentsData();
  if (!Array.isArray(data.customRules)) data.customRules = [];
  return data.customRules;
}
function customRuleMatches(rule, tx) {
  if (tx.type !== 'gasto') return false;
  if (rule.keyword) return txMatchesTerm(tx, normText(rule.keyword));
  return rule.category && tx.category === rule.category;
}
function customRuleMonthTotal(rule, month) {
  const hits = state.transactions.filter(t => monthOf(t.date) === month && customRuleMatches(rule, t));
  return { total: hits.reduce((x, t) => x + t.amount, 0), count: hits.length };
}
function detectCustomAgents(today, month) {
  const out = [];
  for (const rule of customRules()) {
    if (rule.enabled === false) continue;
    const { total, count } = customRuleMonthTotal(rule, month);
    if (total > rule.cap) {
      out.push({ key: 'custom:' + rule.id + ':' + month, agent: 'personalizado',
        kind: 'teto-personalizado', title: rule.label + ' passou do teto',
        text: `Teu agente personalizado apitou: ${rule.label} já está em ${fmt(total)} este mês (${count} ${count === 1 ? 'lançamento' : 'lançamentos'}), acima do teto de ${fmt(rule.cap)} que você definiu. Te avisei antes do mês fechar, como combinado.`,
        category: rule.category });
    }
  }
  return out;
}
function parseCustomRule(message) {
  const t = normText(message);
  let term = null, cap = null;
  let m = t.match(/avisa(?:r)?\s+se\s+(?:eu\s+)?gastar\s+mais\s+de\s+(?:r\$\s*)?([\d.,]+)\s+(?:com|de|no|na|em)\s+(.+)$/) ||
    t.match(/avisa(?:r)?\s+se\s+(?:eu\s+)?passar\s+de\s+(?:r\$\s*)?([\d.,]+)\s+(?:com|de|no|na|em)\s+(.+)$/);
  if (m) { cap = parseMoney(m[1]); term = m[2]; }
  if (!m) {
    m = t.match(/(?:agente|avisa(?:r)?)\b.*?\bse\s+(.+?)\s+passar\s+de\s+(?:r\$\s*)?([\d.,]+)/);
    if (m) { term = m[1]; cap = parseMoney(m[2]); }
  }
  if (!m || !(cap > 0)) return null;
  term = cleanExactTerm(term).replace(/^(eu gastar|gastar|o gasto com|gasto com)\s+/, '');
  if (!term || term.length < 2) return null;
  const cat = Object.keys(CATEGORY_META).find(c => normText(c) === term);
  const labelTerm = term.charAt(0).toUpperCase() + term.slice(1);
  return { term, cap,
    keyword: cat ? null : term,
    category: cat || (guessCategory(term) !== 'Outros' ? guessCategory(term) : null),
    label: labelTerm + ' até ' + fmt(cap) + '/mês' };
}
async function handleCustomAgentChat(message) {
  const t = normText(message);
  if (/(quais|lista|meus|tenho).{0,30}agentes? personalizados|agentes? personalizados (eu )?tenho/.test(t)) {
    const rules = customRules();
    const reply = rules.length
      ? 'Teus agentes personalizados:\n' + rules.map(r => {
          const { total } = customRuleMonthTotal(r, todayISO().slice(0, 7));
          return `• ${r.label} — este mês: ${fmt(total)} de ${fmt(r.cap)}${r.enabled === false ? ' (desligado)' : ''}`;
        }).join('\n') + '\nFala “apaga o agente de …” pra remover, ou cria outro com “me avisa se delivery passar de 150”.'
      : 'Você ainda não tem agente personalizado. Cria falando do teu jeito: “cria um agente pra me avisar se delivery passar de 150 no mês”.';
    appendNico(reply); await persistChat(message, reply); return true;
  }
  const del = t.match(/\b(apaga|remove|exclui|deleta)\b.*agente\s+(?:de|do|da)?\s*(.+)$/);
  if (del) {
    const term = cleanExactTerm(del[2]);
    const rule = customRules().find(r => normText(r.label).includes(term) ||
      (r.keyword && normText(r.keyword) === term) ||
      (r.category && normText(r.category) === term));
    if (!rule) {
      const reply = `Não achei agente personalizado de “${term}”. Pergunta “quais agentes personalizados tenho?” que eu listo.`;
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const reply = `Apago o agente “${rule.label}”? Ele para de vigiar na hora.`;
    appendNico(reply, [
      { label: 'Apagar agente', action: async () => {
          const remainingRules = customRules().filter(r => r.id !== rule.id);
          const data = agentsData();
          data.customRules = remainingRules;
          data.findings = data.findings.filter(f => !f.key.startsWith('custom:' + rule.id + ':'));
          await saveAgents(); renderAgents();
          const done = `Feito. Agente “${rule.label}” apagado.`;
          appendNico(done); await persistChat(null, done);
        } },
      { label: 'Deixa como está', action: () => appendNico('Beleza, ele continua vigiando.') },
    ]);
    await persistChat(message, reply); return true;
  }
  if (/(cria|criar|faz|monta).{0,30}agente|me avisa se|avisa se/.test(t)) {
    const parsed = parseCustomRule(message);
    if (!parsed) {
      const reply = 'Quase! Me fala no formato “me avisa se delivery passar de 150 no mês” — o que vigiar e o teto. Aí eu crio o agente.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    if (customRules().length >= 10) {
      const reply = 'Você já tem 10 agentes personalizados, que é meu limite pra não virar bagunça. Apaga um (“apaga o agente de …”) que eu crio esse.';
      appendNico(reply); await persistChat(message, reply); return true;
    }
    if (customRules().some(r => r.cap === parsed.cap &&
        ((r.keyword && parsed.keyword && normText(r.keyword) === parsed.keyword) ||
         (!r.keyword && !parsed.keyword && r.category === parsed.category)))) {
      const reply = `Esse agente já existe: “${parsed.label}”. Ele já está vigiando.`;
      appendNico(reply); await persistChat(message, reply); return true;
    }
    const { total } = customRuleMonthTotal(parsed, todayISO().slice(0, 7));
    const reply = `Crio o agente “${parsed.label}”? Ele vigia ${parsed.keyword ? 'lançamentos com “' + parsed.term + '”' : 'a categoria ' + parsed.category} e te avisa aqui no chat (e por notificação, dentro do teto diário) se passar de ${fmt(parsed.cap)} no mês. Este mês já está em ${fmt(total)}.`;
    appendNico(reply, [
      { label: 'Criar agente', action: async () => {
          const existingRules = customRules();
          const data = agentsData();
          data.customRules = [...existingRules, { id: 'custom-' + Date.now(),
            label: parsed.label, keyword: parsed.keyword, category: parsed.category,
            cap: parsed.cap, enabled: true, createdAt: Date.now() }];
          await saveAgents();
          const done = `Feito. Agente “${parsed.label}” criado e já vigiando.`;
          appendNico(done); await persistChat(null, done);
          scheduleAgentScan();
        } },
      { label: 'Agora não', action: () => appendNico('Beleza, não criei nada.') },
    ]);
    await persistChat(message, reply); return true;
  }
  return false;
}

/* --- uma mensagem, várias ações (Tony) --- */
function flowToAction(kind, s) {
  if (kind === 'gasto' || kind === 'entrada')
    return { type: kind, amount: s.amount || 0, description: s.description || kind,
      category: s.category || 'Outros', accountId: s.accountId || null,
      date: s.date || todayISO() };
  if (kind === 'compromisso')
    return { type: 'compromisso', kind: s.kind || 'pagar', amount: s.amount || 0,
      description: s.description || 'Compromisso', category: s.category || 'Outros',
      accountId: s.accountId || null, date: s.date || todayISO(), recurrence: s.recurrence || null };
  if (kind === 'meta')
    return { type: 'meta', name: s.name || 'Meta', target: s.target || 0,
      saved: s.saved || 0, deadline: s.deadline || null };
  if (kind === 'aporte')
    return { type: 'aporte', goalId: s.goalId || null, amount: s.amount || 0,
      accountId: s.accountId || null, date: todayISO() };
  if (kind === 'transferencia')
    return { type: 'transferencia', amount: s.amount || 0, accountId: s.fromId || null,
      toAccountId: s.toId || null, date: s.date || todayISO(), description: 'Transferência' };
  return null;
}
async function handleMultiActionChat(message) {
  const parts = String(message).split(/\s+e\s+(?=(?:me\s+)?lembra\b|cria\b|tenho que\b|vou receber\b|vou pagar\b|adiciona\b|aporta\b|guarda\s+\d)/i)
    .map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return false;
  const actions = [], missing = [];
  for (const part of parts.slice(0, 4)) {
    const tp = normText(part);
    if (/^(me\s+)?lembra\b/.test(tp)) {
      const descRaw = part.replace(/^(me\s+)?lembra\s+(de\s+|da\s+|do\s+|o\s+|a\s+)?/i, '')
        .replace(/\b(amanhã|amanha|hoje|dia\s+\d{1,2}|semana que vem)\b/gi, '').trim();
      const amount = extractAmount(part);
      const desc = (cleanDescription(descRaw, 'compromisso') || descRaw || 'Lembrete')
        .replace(/^(pagar|receber)\s+/i, '').trim() || 'Lembrete';
      actions.push({ type: 'compromisso', kind: /receber|cai/.test(tp) ? 'receber' : 'pagar',
        amount: amount || 0, description: desc.charAt(0).toUpperCase() + desc.slice(1, 80),
        category: guessCategory(desc) !== 'Outros' ? guessCategory(desc) : 'Outros',
        accountId: null, date: extractFutureDate(part) || todayISO(), recurrence: null });
      if (!amount) missing.push('o valor do lembrete “' + desc + '” (deixei zerado no cartão, ajusta se tiver)');
      continue;
    }
    const cmd = parseCommand(part);
    if (cmd && cmd.flow) {
      const action = flowToAction(cmd.flow[0], cmd.flow[1]);
      if (action) {
        actions.push(action);
        if ((action.type === 'gasto' || action.type === 'entrada') && !action.amount)
          missing.push('o valor do ' + action.type);
        if (action.type === 'meta' && !action.target) missing.push('o valor alvo da meta');
        continue;
      }
    }
    missing.push('a parte “' + part.slice(0, 60) + '”');
  }
  if (!actions.length) return false;
  if (actions.length < 2 && !missing.length) return false;
  const reply = `Peguei ${actions.length} ${actions.length === 1 ? 'ação' : 'ações'} numa mensagem só — confere o cartão e confirma tudo de uma vez.` +
    (missing.length ? ` Só faltou: ${missing.join('; ')}. A parte que entendi já está no cartão.` : '');
  appendNico(reply);
  await persistChat(message, reply);
  showActionsCard(actions);
  return true;
}

/* --- sugestões contextuais (Pierre/Tony: chip certo na hora certa) --- */
function contextualSuggestions() {
  const out = [];
  const data = agentsData();
  const findings = data.findings.filter(f => f.status === 'novo' &&
    data.settings[f.agent] !== false);
  const tomorrow = new Date(Date.now() + agentDayMs);
  const tomorrowISO = tomorrow.getFullYear() + '-' + String(tomorrow.getMonth() + 1).padStart(2, '0') +
    '-' + String(tomorrow.getDate()).padStart(2, '0');
  const due = pendingCommitmentsList().filter(c => c.date <= tomorrowISO);
  if (findings.length) out.push({ label: 'Como tão os agentes?', ask: 'Como tão os agentes?' });
  if (due.length) out.push({ label: 'Meus próximos compromissos', ask: 'Quais são meus próximos compromissos?' });
  if (new Date().getDate() <= 5) {
    out.push({ label: 'Me mostra os gastos do mês', ask: 'Me mostra os gastos do mês' });
    out.push({ label: 'Organizar meus gastos', ask: 'Organizar meus gastos' });
  }
  out.push({ label: 'Vou receber um dinheiro, me ajuda a organizar', ask: 'Vou receber um dinheiro e quero organizar' });
  out.push({ label: 'Quais assinaturas tenho?', ask: 'Quais assinaturas tenho?' });
  out.push({ label: 'Quanto sobra até o fim do mês?', ask: 'Quanto sobra até o fim do mês?' });
  if (!findings.length) out.push({ label: 'Como tão os agentes?', ask: 'Como tão os agentes?' });
  out.push({ label: 'Onde estou gastando mais?', ask: 'Onde estou gastando mais?' });
  out.push({ label: 'Cria uma meta', ask: 'Cria uma meta' });
  const seen = new Set();
  return out.filter(s => !seen.has(s.ask) && seen.add(s.ask)).slice(0, 8);
}
function contextualHelpChips() {
  return contextualSuggestions().slice(0, 4).map(s => ({ label: s.label, value: s.ask }));
}
function renderSuggestionChips() {
  const row = $('#chatSuggestions');
  if (!row) return;
  row.innerHTML = contextualSuggestions().map((s, i) =>
    `<button data-ask="${esc(s.ask)}">${i === 0 ? ico('bolt') + ' ' : ''}${esc(s.label)}</button>`).join('');
}
window.__tocaChat148 = { briefing: maybeDailyBriefing, exact: handleExactQuestion,
  correction: handleCorrectionChat, memory: handleMemoryChat,
  custom: handleCustomAgentChat, multi: handleMultiActionChat,
  suggestions: contextualSuggestions, renderSuggestions: renderSuggestionChips,
  memoryData: nicoMemoryData, customRules, parseCustomRule };

/* gancho de teste/diagnóstico (dados fictícios): varredura e estado */
window.__tocaAgents = { scan: runAgentScan, schedule: scheduleAgentScan,
  data: agentsData, isoWeekKey, proposeMission, render: renderAgents,
  handleChat: handleAgentChat, presentChat: presentPendingAgentChat, statusLine: agentStatusLine };


/* ---------- organizar conforme meses anteriores ---------- */
function categoryAverages(monthsBack = 3) {
  const totals = {}, counts = {};
  for (let i = 1; i <= monthsBack; i++) {
    const s = summary(addMonths(state.month, -i));
    for (const [cat, val] of Object.entries(s.porCategoria)) {
      totals[cat] = (totals[cat] || 0) + val; counts[cat] = (counts[cat] || 0) + 1;
    }
  }
  const avg = {};
  for (const cat of Object.keys(totals)) avg[cat] = totals[cat] / monthsBack;
  return avg;
}
function organizeProposals() {
  const proposals = [], notes = [];
  const proposedIds = new Set();
  // 1) já importados em "Outros": motor novo (histórico dele + estabelecimentos + operação)
  const byCat = {};
  const uncategorized = state.transactions.filter(t => t.type !== 'transferencia' && t.category === 'Outros');
  // recorrência de remetente também vale para o que já está importado
  const enriched = enrichImportCategories(uncategorized.map(t => ({ ...t })));
  const enrichedById = new Map(enriched.map(t => [t.id, t]));
  for (const t of uncategorized) {
    const e = enrichedById.get(t.id);
    const c = e && e.category !== 'Outros'
      ? { category: e.category, confidence: e.categoryConfidence, source: e.categorySource, reason: e.categoryReason }
      : categorizeDescription(t.description, t.type, { excludeId: t.id });
    if (c.category !== 'Outros') (byCat[c.category] = byCat[c.category] || []).push({ t, c });
  }
  for (const [cat, entries] of Object.entries(byCat)) {
    entries.forEach(({ t }) => proposedIds.add(t.id));
    const sources = [...new Set(entries.map(({ c }) => c.source))];
    proposals.push({ kind: 'recategorize', category: cat, ids: entries.map(({ t }) => t.id),
      title: `Recategorizar ${entries.length} ${entries.length === 1 ? 'item' : 'itens'} de “Outros” para ${cat}`,
      detail: entries.slice(0, 3).map(({ t }) => t.description).join(' · ') +
        ` · total ${fmt(entries.reduce((s, { t }) => s + t.amount, 0))}` +
        (sources.includes('historico') ? ' · pelo seu histórico' : ' · pelo reconhecimento da descrição') });
  }
  if (uncategorized.length) {
    const recognized = proposals.reduce((s, p) => s + (p.ids ? p.ids.length : 0), 0);
    notes.push(`${uncategorized.length} ${uncategorized.length === 1 ? 'lançamento está' : 'lançamentos estão'} em “Outros”` +
      (recognized ? `; reconheci ${recognized} pelo histórico/descrição.` : '; não reconheci nenhum com segurança.') +
      (uncategorized.length > recognized ? ' O botão “Categorizar com IA” abaixo pode tentar o restante.' : ''));
  }
  // 2) mesmo estabelecimento/remetente com categorias inconsistentes -> maioria do histórico
  const byKey = {};
  for (const t of state.transactions) {
    if (t.type === 'transferencia') continue;
    const key = merchantKey(t.description);
    if (!key || key.length < 3) continue;
    (byKey[key] = byKey[key] || []).push(t);
  }
  for (const items of Object.values(byKey)) {
    if (items.length < 3) continue;
    const counts = {};
    items.forEach(t => { if (t.category !== 'Outros') counts[t.category] = (counts[t.category] || 0) + 1; });
    const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (!ranked.length) continue;
    const [majority, n] = ranked[0];
    const minority = items.filter(t => t.category !== majority && !proposedIds.has(t.id));
    if (minority.length && n >= 2 && majority !== 'Outros') {
      minority.forEach(t => proposedIds.add(t.id));
      proposals.push({ kind: 'recategorize', category: majority, ids: minority.map(t => t.id),
        title: `Padronizar “${items[0].description}” como ${majority} (${minority.length} ${minority.length === 1 ? 'item' : 'itens'})`,
        detail: `Você já categorizou ${n} de ${items.length} parecidos assim.` });
    }
  }
  // 3) limites sugeridos pela média + alertas de categoria acima do padrão
  const avg = categoryAverages(3);
  const cur = summary(state.month);
  for (const [cat, average] of Object.entries(avg)) {
    if (average >= 50 && !(state.limits || []).some(l => l.category === cat)) {
      const suggested = Math.ceil(average * 1.1 / 10) * 10;
      proposals.push({ kind: 'limit', category: cat, amount: suggested,
        title: `Criar limite de ${fmt(suggested)}/mês para ${cat}`,
        detail: `Sua média dos últimos 3 meses foi ${fmt(average)}. Sugeri a média + 10% de folga.` });
    }
    const now = cur.porCategoria[cat] || 0;
    if (average >= 30 && now > average * 1.3 && now - average >= 30)
      notes.push(`${cat} está em ${fmt(now)} este mês, acima da sua média de ${fmt(average)}.`);
  }
  // 4) recorrências prováveis (mesmo estabelecimento, meses diferentes, mesmo valor)
  const recurring = [];
  for (const items of Object.values(byKey)) {
    const months = new Set(items.map(t => monthOf(t.date)));
    const amounts = new Set(items.map(t => t.amount.toFixed(2)));
    if (months.size >= 2 && amounts.size === 1)
      recurring.push(`${items[0].description} (${fmt(items[0].amount)}/mês)`);
  }
  if (recurring.length) notes.push('↻ Recorrências que detectei: ' + recurring.slice(0, 4).join(' · ') + '.');
  return { proposals, notes, uncategorized: uncategorized.length };
}


/* ---------- compromissos futuros e plano de alocação (1.4.0) ---------- */
let planDraft = null; // plano em andamento na conversa (persistido via nicoMemory)
const pendingCommitmentsList = () => (state.commitments || [])
  .filter(c => c.status === 'pendente').sort((a, b) => a.date.localeCompare(b.date));
function projectionClient() {
  const today = todayISO();
  const [y, m] = today.split('-').map(Number);
  const monthEnd = today.slice(0, 8) + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
  const saldo = activeAccounts().reduce((s, a) => s + a.balance, 0);
  const sum = (kind) => pendingCommitmentsList()
    .filter(c => c.kind === kind && c.date <= monthEnd).reduce((s, c) => s + c.amount, 0);
  const rec = sum('receber'), pag = sum('pagar');
  return { saldo, monthEnd, rec, pag, projecao: saldo + rec - pag };
}
const fmtDateBR = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR');
function renderCommitments() {
  const list = $('#commitmentsList'), sumEl = $('#commitmentsSummary');
  if (!list || !sumEl) return;
  const pending = pendingCommitmentsList();
  const p = projectionClient();
  sumEl.innerHTML = pending.length ? `
    <div><small>A receber (mês)</small><strong class="in">+ ${fmt(p.rec)}</strong></div>
    <div><small>A pagar (mês)</small><strong class="out">− ${fmt(p.pag)}</strong></div>
    <div><small>Projeção do mês</small><strong>${fmt(p.projecao)}</strong></div>`
    : '<p class="commit-empty">Nada no futuro por enquanto. Conta pro Nico: “vou receber 200 do pé de meia dia 5 e quero organizar” ou “tenho que pagar 80 do curso dia 10”.</p>';
  const today = todayISO();
  list.innerHTML = pending.slice(0, 6).map(c => {
    const overdue = c.date < today;
    const acc = state.accounts.find(a => a.id === c.accountId);
    return `<li class="commit-item ${c.kind}${overdue ? ' overdue' : ''}">
      <span class="commit-ico">${brandLogo(c.description) || `<span aria-hidden="true">${c.kind === 'receber' ? '↓' : '↑'}</span>`}</span>
      <span class="commit-meta"><b>${esc(c.description)}</b>
        <small>${overdue ? 'venceu ' : ''}${fmtDateBR(c.date)}${c.recurrence === 'mensal' ? ' · todo mês' : ''}${acc ? ' · ' + esc(acc.name) : ''}${c.plan ? ' · plano ' + (c.plan.status === 'executado' ? 'executado' : 'pronto') : ''}</small></span>
      <b class="commit-amount ${c.kind === 'receber' ? 'in' : 'out'}">${c.kind === 'receber' ? '+' : '−'} ${fmt(c.amount)}</b>
      <span class="commit-actions">
        <button class="btn small primary" data-settle="${c.id}">${c.kind === 'receber' ? 'Recebi' : 'Paguei'}</button>
        <button class="btn small ghost" data-edit-commit="${c.id}" aria-label="Editar compromisso">${ico('edit')}</button>
      </span></li>`;
  }).join('') + (pending.length > 6
    ? `<li class="commit-more">+ ${pending.length - 6} compromisso(s) depois desses — pergunta pro Nico “quais são meus próximos compromissos?”</li>` : '');
  $$('#commitmentsList [data-settle]').forEach(b => b.addEventListener('click', () =>
    settleCommitmentModal(pending.find(c => c.id === b.dataset.settle))));
  $$('#commitmentsList [data-edit-commit]').forEach(b => b.addEventListener('click', () =>
    commitmentModal(pending.find(c => c.id === b.dataset.editCommit))));
}
function commitmentModal(commit = null, preset = null) {
  const d = commit || preset || {};
  openModal(`<h2>${commit ? 'Editar compromisso' : 'Novo compromisso'}</h2>
  <form id="commitForm">
    <div class="field-row">
      <div class="field"><label>Tipo</label><select name="kind">
        <option value="receber"${d.kind !== 'pagar' ? ' selected' : ''}>Vou receber</option>
        <option value="pagar"${d.kind === 'pagar' ? ' selected' : ''}>Tenho que pagar</option></select></div>
      ${moneyInput('amount', 'Valor', d.amount)}
    </div>
    <div class="field"><label>Descrição</label>
      <input name="description" placeholder="Ex.: Pé de meia, curso, aluguel" value="${esc(d.description || '')}" required maxlength="80"></div>
    <div class="field-row">
      <div class="field"><label>Data prevista</label><input name="date" type="date" value="${d.date || todayISO()}" required></div>
      <div class="field"><label>Conta</label><select name="accountId">
        <option value="">Decidir depois</option>
        ${activeAccounts().map(a => `<option value="${a.id}"${a.id === d.accountId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
      </select></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Categoria</label><select name="category">
        ${Object.keys(CATEGORY_META).map(c => `<option${c === (d.category || 'Renda') ? ' selected' : ''}>${esc(c)}</option>`).join('')}
      </select></div>
      <label class="check-row"><input type="checkbox" name="recurrence" ${d.recurrence === 'mensal' ? 'checked' : ''}>
        <span>Repete todo mês</span></label>
    </div>
    ${commit && commit.plan ? '<p style="color:var(--muted);font-size:.88rem">Esse compromisso tem um plano de divisão salvo — ele continua valendo.</p>' : ''}
    <p style="color:var(--muted);font-size:.88rem">Compromisso não mexe no saldo agora. Quando o dinheiro cair (ou sair), você marca “Recebi/Paguei” e aí sim vira lançamento.</p>
    <div class="form-actions">
      ${commit ? '<button type="button" class="btn ghost" id="delCommit">Excluir</button>' : ''}
      <button type="button" class="btn" id="commitCancel">Cancelar</button>
      <button class="btn primary" type="submit">Salvar</button>
    </div>
  </form>`);
  $('#commitCancel').addEventListener('click', closeModal);
  $('#commitForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { kind: f.get('kind'), description: f.get('description'),
      amount: moneyValue($('[name="amount"]', e.target)), date: f.get('date'),
      accountId: f.get('accountId') || null, category: f.get('category'),
      recurrence: f.get('recurrence') ? 'mensal' : null };
    try {
      await api(commit ? '/api/commitments/' + commit.id : '/api/commitments',
        { method: commit ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      closeModal(); toast('Compromisso salvo'); await loadState();
    } catch (err) { toast(err.message); }
  });
  $('#delCommit')?.addEventListener('click', async () => {
    if (!confirm('Excluir este compromisso?')) return;
    await api('/api/commitments/' + commit.id, { method: 'DELETE' });
    closeModal(); toast('Compromisso excluído.'); await loadState();
  });
}
function settleCommitmentModal(commit) {
  if (!commit) return;
  const isIn = commit.kind === 'receber';
  const plan = commit.plan && commit.plan.status !== 'executado' ? commit.plan : null;
  openModal(`<h2>${isIn ? 'Caiu!' : 'Pagou'} · ${esc(commit.description)}</h2>
  <form id="settleForm">
    <p style="color:var(--muted);margin-top:0">${isIn ? 'Vou lançar a entrada de' : 'Vou lançar a saída de'}
      <b>${fmt(commit.amount)}</b> e baixar o compromisso${commit.recurrence === 'mensal' ? ' — o do mês que vem já nasce agendado' : ''}.</p>
    <div class="field-row">
      <div class="field"><label>Data</label><input name="date" type="date" value="${todayISO()}" required></div>
      <div class="field"><label>Conta</label><select name="accountId" required>
        ${activeAccounts().map(a => `<option value="${a.id}"${a.id === commit.accountId ? ' selected' : ''}>${esc(a.name)} · ${fmt(a.balance)}</option>`).join('')}
      </select></div>
    </div>
    ${plan ? `<div class="plan-box">
      <label class="check-row"><input type="checkbox" name="executePlan" checked>
        <span><b>Executar o plano de divisão agora</b> — confere as partes:</span></label>
      ${plan.items.map((it, i) => `<div class="plan-item">
        <span class="plan-item-label">${esc(it.label)}<small>${esc(planItemKindLabel(it))}</small></span>
        ${moneyInput('planItem' + i, '', it.amount)}
      </div>`).join('')}
      <p class="plan-total" id="planSettleTotal"></p>
    </div>` : ''}
    <div class="form-actions">
      <button type="button" class="btn" id="settleCancel">Agora não</button>
      <button class="btn primary" type="submit">${isIn ? 'Confirmar recebimento' : 'Confirmar pagamento'}</button>
    </div>
  </form>`);
  const updateTotal = () => {
    const el = $('#planSettleTotal'); if (!el || !plan) return;
    const total = plan.items.reduce((s, _, i) =>
      s + moneyValue($(`[name="planItem${i}"]`)), 0);
    el.textContent = `Plano soma ${fmt(total)} de ${fmt(commit.amount)}` +
      (total > commit.amount + 0.005 ? ' — passou do valor, ajusta antes de confirmar.' :
       total < commit.amount - 0.005 ? ` — sobram ${fmt(commit.amount - total)} livres na conta.` : ' — fecha certinho.');
    el.classList.toggle('over', total > commit.amount + 0.005);
  };
  if (plan) { $$('#settleForm .money-input').forEach(i => i.addEventListener('input', updateTotal)); updateTotal(); }
  $('#settleCancel').addEventListener('click', closeModal);
  $('#settleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { date: f.get('date'), accountId: f.get('accountId'),
      executePlan: Boolean(plan && f.get('executePlan')),
      planItems: plan ? plan.items.map((it, i) => ({ ...it,
        amount: moneyValue($(`[name="planItem${i}"]`, e.target)) })) : undefined };
    try {
      const r = await api('/api/commitments/' + commit.id + '/settle',
        { method: 'POST', body: JSON.stringify(payload) });
      closeModal();
      const parts = [isIn ? `${fmt(commit.amount)} de “${commit.description}” lançado.` :
        `Pagamento de ${fmt(commit.amount)} (“${commit.description}”) lançado.`];
      if (r.executed && r.executed.length) parts.push('Plano executado: ' + r.executed.join(' · ') + '.');
      if (r.next) parts.push(`Próximo já agendado pra ${fmtDateBR(r.next.date)}.`);
      toast(parts[0]);
      await persistChat(null, parts.join(' '));
      await loadState();
      appendNico(parts.join(' '));
    } catch (err) { toast(err.message); }
  });
}
function planItemKindLabel(it) {
  return { meta: 'aporte na meta', conta: 'transferir pra conta', reserva: 'reserva',
    livre: 'gasto livre', categoria: 'separado pra categoria', compromisso: 'contas a pagar' }[it.kind] || it.kind;
}
/* plano determinístico a partir do histórico dele (sem IA também funciona) */
function buildAllocationPlan(total, description) {
  total = Math.round(total * 100) / 100;
  const items = [];
  const round5 = (v) => Math.max(0, Math.round(v / 5) * 5);
  const in45 = new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10);
  const bills = pendingCommitmentsList().filter(c => c.kind === 'pagar' && c.date <= in45)
    .reduce((s, c) => s + c.amount, 0);
  let rest = total;
  if (bills > 0 && rest > 0) {
    const v = Math.min(round5(bills), Math.round(total * 0.6));
    if (v > 0) { items.push({ kind: 'compromisso', label: 'Contas a pagar próximas', amount: v }); rest -= v; }
  }
  const goal = (state.goals || []).filter(g => goalMath(g).remaining > 0)
    .sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')))[0];
  if (goal && rest > 0) {
    const m = goalMath(goal);
    const suggested = m.perMonth != null && m.perMonth > 0 ? m.perMonth : total * 0.25;
    const v = Math.min(round5(Math.max(total * 0.15, Math.min(suggested, total * 0.4))), rest, m.remaining);
    if (v > 0) { items.push({ kind: 'meta', label: 'Meta ' + goal.name, amount: v,
      goalId: goal.id, goalName: goal.name }); rest -= v; }
  }
  if (rest > total * 0.2) {
    const v = Math.min(round5(total * (goal ? 0.1 : 0.3)), rest);
    if (v > 0) { items.push({ kind: 'reserva', label: 'Reserva', amount: v }); rest -= v; }
  }
  items.push({ kind: 'livre', label: 'Livre pra gastar sem culpa', amount: Math.round(rest * 100) / 100 });
  return { description: description || 'Dinheiro a organizar', total, items };
}
async function savePlanDraft(draft) {
  planDraft = draft;
  state.nicoMemory = { ...(state.nicoMemory || {}), planDraft: draft };
  try { await api('/api/nico-memory', { method: 'POST',
    body: JSON.stringify({ planDraft: draft }) }); } catch (e) { /* segue na tela */ }
}
async function clearPlanDraft() {
  planDraft = null;
  if (state.nicoMemory) state.nicoMemory.planDraft = null;
  try { await api('/api/nico-memory', { method: 'POST',
    body: JSON.stringify({ planDraft: null }) }); } catch (e) { /* idem */ }
}
function showPlanCard(draft) {
  planDraft = draft;
  savePlanDraft(draft);
  const log = $('#chatLog');
  $('#planCard')?.remove();
  const card = document.createElement('div');
  card.className = 'proposal plan-card'; card.id = 'planCard';
  const render = () => {
    card.innerHTML = `<h3>Plano pra ${esc(draft.description)} · ${fmt(draft.total)}</h3>
      ${draft.items.map((it, i) => `<div class="plan-item">
        <span class="plan-item-label">${esc(it.label)}<small>${esc(planItemKindLabel(it))}</small></span>
        ${moneyInput('planAmt' + i, '', it.amount)}
        <button type="button" class="btn small ghost" data-plan-del="${i}" aria-label="Tirar esta parte">${ico('close')}</button>
      </div>`).join('')}
      <p class="plan-total" data-plan-total></p>
      <p class="plan-hint">Ajusta os valores aqui ou conversando: “guarda mais pra meta”, “deixa 50 pra lanche”…</p>
      <div class="row"><button class="btn primary small" data-plan-ok>Confirmar plano</button>
      <button class="btn small" data-plan-no>Descartar</button></div>`;
    bindMoneyInputs(card);
    const update = () => {
      draft.items.forEach((it, i) => { it.amount = moneyValue(card.querySelector(`[name="planAmt${i}"]`)); });
      const total = draft.items.reduce((s, i) => s + i.amount, 0);
      const el = card.querySelector('[data-plan-total]');
      el.textContent = `Soma ${fmt(total)} de ${fmt(draft.total)}` +
        (total > draft.total + 0.005 ? ' — passou! Tira de alguma parte.' :
         total < draft.total - 0.005 ? ` — faltam ${fmt(draft.total - total)} pra separar.` : ' — fecha certinho ✓');
      el.classList.toggle('over', total > draft.total + 0.005);
      savePlanDraft(draft);
    };
    $$('.money-input', card).forEach(i => i.addEventListener('input', update));
    update();
    $$('[data-plan-del]', card).forEach(b => b.addEventListener('click', () => {
      draft.items.splice(Number(b.dataset.planDel), 1); render(); scrollChat();
    }));
    card.querySelector('[data-plan-no]').addEventListener('click', async () => {
      card.remove(); await clearPlanDraft();
      appendNico('Plano descartado, sem problema. Quando quiser montar outro, é só falar.');
    });
    card.querySelector('[data-plan-ok]').addEventListener('click', async () => {
      draft.items.forEach((it, i) => { it.amount = moneyValue(card.querySelector(`[name="planAmt${i}"]`)); });
      const items = draft.items.filter(i => i.amount > 0);
      const total = items.reduce((s, i) => s + i.amount, 0);
      if (!items.length) { toast('O plano precisa de pelo menos uma parte com valor.'); return; }
      if (total > draft.total + 0.005) { toast('As partes somam mais que o total. Ajusta antes de confirmar.'); return; }
      try {
        await api('/api/actions', { method: 'POST', body: JSON.stringify({ actions: [{
          type: 'plano', commitmentId: draft.commitmentId || null,
          description: draft.description, amount: draft.total, date: draft.date || todayISO(),
          accountId: draft.accountId || null, accountName: draft.accountName || null,
          kind: draft.kind || 'receber', items }] }) });
        card.innerHTML = '<b>Plano confirmado e salvo.</b> Quando o dinheiro cair, marca “Recebi” no compromisso que eu ofereço executar a divisão.';
        await clearPlanDraft();
        await persistChat(null, 'Plano de divisão confirmado e salvo para ' + draft.description + '.');
        await loadState();
        appendNico('Plano confirmado e salvo. Quando o dinheiro cair, marca “Recebi” no compromisso que eu ofereço executar a divisão.');
      } catch (err) { toast(err.message); }
    });
    scrollChat();
  };
  log.appendChild(card);
  render();
  return card;
}
/* ajuste do plano conversando: "deixa 50 pra lanche", "guarda mais pra meta" */
function adjustPlanFromText(message) {
  if (!planDraft) return null;
  const t = normText(message);
  const amount = extractAmount(message);
  const isAdjust = /(deixa|separa|reserva|guarda|coloca|poe|aumenta|diminui|tira|reduz|mais pra|mais para|menos pra|menos para)/.test(t);
  if (!isAdjust) return null;
  const items = planDraft.items;
  const findItem = () => {
    const goal = (state.goals || []).find(g => t.includes(normText(g.name)));
    if (goal) return items.find(i => i.kind === 'meta' && (i.goalId === goal.id || normText(i.goalName || '') === normText(goal.name)))
      || (() => { const it = { kind: 'meta', label: 'Meta ' + goal.name, amount: 0, goalId: goal.id, goalName: goal.name }; items.push(it); return it; })();
    if (/\bmeta\b/.test(t)) return items.find(i => i.kind === 'meta');
    if (/reserva|emergencia|guardad/.test(t))
      return items.find(i => i.kind === 'reserva') || (() => { const it = { kind: 'reserva', label: 'Reserva', amount: 0 }; items.push(it); return it; })();
    const cat = matchCategory(message) ||
      (/lanche|comida|mercado|ifood|restaurante/.test(t) ? 'Alimentação' :
       /uber|onibus|transporte|gasolina/.test(t) ? 'Transporte' :
       /jogo|cinema|lazer|role/.test(t) ? 'Lazer' : null);
    if (cat && !/livre/.test(t)) {
      const label = /lanche/.test(t) ? 'Lanche' : cat;
      return items.find(i => i.kind === 'categoria' && normText(i.label) === normText(label))
        || (() => { const it = { kind: 'categoria', label, amount: 0, category: cat }; items.push(it); return it; })();
    }
    if (/livre|gastar|sobra/.test(t)) return items.find(i => i.kind === 'livre');
    const acc = findAccountsInText(message)[0];
    if (acc) return items.find(i => i.kind === 'conta' && i.accountId === acc.id)
      || (() => { const it = { kind: 'conta', label: 'Conta ' + acc.name, amount: 0, accountId: acc.id, accountName: acc.name }; items.push(it); return it; })();
    return items.find(i => normText(i.label).split(' ').some(w => w.length > 3 && t.includes(w))) || null;
  };
  const item = findItem();
  if (!item) return null;
  const livre = items.find(i => i.kind === 'livre' && i !== item) ||
    items.filter(i => i !== item).sort((a, b) => b.amount - a.amount)[0];
  let target;
  if (amount != null && /(deixa|separa|coloca|poe|fica|pra|para)/.test(t) && !/(mais|menos|aumenta|diminui|tira|reduz)/.test(t))
    target = amount;
  else if (/(mais|aumenta)/.test(t)) target = item.amount + (amount != null ? amount : Math.max(10, Math.round(planDraft.total * 0.1 / 5) * 5));
  else if (/(menos|diminui|tira|reduz)/.test(t)) target = Math.max(0, item.amount - (amount != null ? amount : Math.max(10, Math.round(planDraft.total * 0.1 / 5) * 5)));
  else if (amount != null) target = amount;
  else return null;
  target = Math.max(0, Math.min(planDraft.total, Math.round(target * 100) / 100));
  const delta = Math.round((target - item.amount) * 100) / 100;
  if (delta === 0) return { reply: `Já está em ${fmt(item.amount)} pra ${item.label}. Quer mexer em outra parte?` };
  if (livre) livre.amount = Math.max(0, Math.round((livre.amount - delta) * 100) / 100);
  item.amount = target;
  planDraft.items = items.filter(i => i.amount > 0 || i.kind === 'livre');
  showPlanCard(planDraft);
  const total = planDraft.items.reduce((s, i) => s + i.amount, 0);
  return { reply: `Ajustado: ${fmt(item.amount)} pra ${item.label}` +
    (livre ? ` (mexi no “${livre.label}”, que ficou ${fmt(livre.amount)})` : '') +
    `. Soma ${fmt(total)} de ${fmt(planDraft.total)}. Confere o cartão e confirma quando estiver do teu jeito.` };
}
/* cartões de ações propostas pela IA (várias de uma vez, editáveis) */
const ACTION_TITLES = { compromisso: 'Compromisso', lembrete: ' Lembrete', gasto: 'Gasto',
  entrada: 'Entrada', transferencia: 'Transferência', meta: 'Nova meta', limite: 'Limite',
  aporte: 'Aporte em meta', recategorizar: 'Recategorizar' };
function showActionsCard(actions) {
  const planAction = (actions || []).find(a => a && a.type === 'plano');
  // plano já cria o compromisso dele: não duplicar se a IA propôs os dois
  const list = (actions || []).filter(a => a && a.type !== 'plano' &&
    !(planAction && a.type === 'compromisso' && !planAction.commitmentId &&
      normText(a.description || '') === normText(planAction.description || '') &&
      Math.abs(Number(a.amount || 0) - Number(planAction.amount || 0)) < 0.01));
  if (planAction) {
    const items = (planAction.items || []).map(it => {
      const goal = it.goalName ? (state.goals || []).find(g => normText(g.name) === normText(it.goalName)) : null;
      const acc = it.accountName ? matchAccount(it.accountName) : null;
      return { ...it, goalId: it.goalId || (goal ? goal.id : null),
        accountId: it.accountId || (acc ? acc.id : null) };
    }).filter(i => Number(i.amount) > 0);
    if (items.length) showPlanCard({ commitmentId: planAction.commitmentId || null,
      description: planAction.description || 'Dinheiro a organizar',
      total: Number(planAction.amount) > 0 ? Number(planAction.amount)
        : items.reduce((s, i) => s + Number(i.amount), 0),
      date: planAction.date || todayISO(), kind: planAction.kind || 'receber',
      accountName: planAction.accountName || null, items });
  }
  if (!list.length) return;
  const log = $('#chatLog');
  const card = document.createElement('div');
  card.className = 'proposal actions-card';
  const accSelect = (selName, sel) => `<div class="field"><label>Conta</label><select name="${selName}">
    <option value="">${activeAccounts().length === 1 ? esc(activeAccounts()[0].name) + ' (única)' : 'Escolher…'}</option>
    ${activeAccounts().map(a => `<option value="${a.id}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`;
  card.innerHTML = '<h3>Confere e confirma — nada grava sem teu ok</h3>' + list.map((a, i) => {
    const acc = a.accountName ? matchAccount(a.accountName) : null;
    const toAcc = a.toAccountName ? matchAccount(a.toAccountName) : null;
    const goal = a.goalName ? (state.goals || []).find(g => normText(g.name) === normText(a.goalName)) : null;
    let fields = '';
    if (a.type === 'meta') {
      fields = `<div class="field"><label>Nome</label><input type="text" name="aName${i}" value="${esc(a.name || '')}" maxlength="50"></div>
        ${moneyInput('aAmount' + i, 'Valor alvo', a.target)}
        <div class="field"><label>Prazo</label><input type="date" name="aDate${i}" value="${a.deadline || ''}"></div>`;
    } else if (a.type === 'limite' || a.type === 'recategorizar') {
      fields = `<div class="field"><label>Categoria</label><select name="aCat${i}">
        ${Object.keys(CATEGORY_META).map(c => `<option${c === a.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        ${a.type === 'limite' ? moneyInput('aAmount' + i, 'Teto mensal', a.amount)
          : `<div class="field"><label>Descrição contém</label><input type="text" name="aDesc${i}" value="${esc(a.descriptionContains || '')}" maxlength="60"></div>`}`;
    } else if (a.type === 'aporte') {
      fields = `${moneyInput('aAmount' + i, 'Valor', a.amount)}
        <div class="field"><label>Meta</label><select name="aGoal${i}">
          ${(state.goals || []).map(g => `<option value="${g.id}"${goal && g.id === goal.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
        ${accSelect('aAccount' + i, acc?.id)}`;
    } else {
      fields = `<div class="field"><label>Descrição</label><input type="text" name="aDesc${i}" value="${esc(a.description || '')}" maxlength="80"></div>
        ${moneyInput('aAmount' + i, 'Valor', a.amount)}
        <div class="field"><label>${a.type === 'compromisso' || a.type === 'lembrete' ? 'Data prevista' : 'Data'}</label>
          <input type="date" name="aDate${i}" value="${a.date || todayISO()}"></div>
        ${accSelect('aAccount' + i, acc?.id)}
        ${a.type === 'transferencia' ? `<div class="field"><label>Para</label><select name="aTo${i}">
          <option value="">Escolher…</option>
          ${activeAccounts().map(x => `<option value="${x.id}"${toAcc && x.id === toAcc.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}
        ${['gasto', 'entrada', 'compromisso'].includes(a.type) ? `<div class="field"><label>Categoria</label><select name="aCat${i}">
          ${Object.keys(CATEGORY_META).map(c => `<option${c === a.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>` : ''}
        ${a.type === 'compromisso' ? `<label class="check-row"><input type="checkbox" name="aRec${i}" ${a.recurrence === 'mensal' ? 'checked' : ''}><span>Repete todo mês</span></label>` : ''}`;
    }
    const kindLabel = a.type === 'compromisso'
      ? (a.kind === 'pagar' ? 'A pagar' : 'A receber') : (ACTION_TITLES[a.type] || a.type);
    return `<div class="action-item">
      <label class="organize-item"><input type="checkbox" data-action="${i}" checked>
        <span><b>${esc(kindLabel)}${a.description || a.name ? ' · ' + esc(a.description || a.name) : ''}</b></span></label>
      <div class="confirm-grid">${fields}</div></div>`;
  }).join('') + `<div class="row"><button class="btn primary small" data-actions-ok>Confirmar selecionadas</button>
    <button class="btn small" data-actions-no>Cancelar</button></div>`;
  log.appendChild(card);
  bindMoneyInputs(card);
  scrollChat();
  card.querySelector('[data-actions-no]').addEventListener('click', async () => {
    card.remove(); appendNico('Beleza, não gravei nada. Me fala do teu jeito que eu monto de novo.');
  });
  card.querySelector('[data-actions-ok]').addEventListener('click', async () => {
    const val = (name) => card.querySelector(`[name="${name}"]`)?.value;
    const chosen = $$('[data-action]', card).filter(c => c.checked).map(c => {
      const i = Number(c.dataset.action), a = { ...list[i] };
      const amountEl = card.querySelector(`[name="aAmount${i}"]`);
      if (amountEl) { if (a.type === 'meta') a.target = moneyValue(amountEl); else a.amount = moneyValue(amountEl); }
      if (val('aDesc' + i) !== undefined) {
        if (a.type === 'recategorizar') a.descriptionContains = val('aDesc' + i);
        else a.description = val('aDesc' + i);
      }
      if (val('aName' + i) !== undefined) a.name = val('aName' + i);
      if (val('aDate' + i) !== undefined) { if (a.type === 'meta') a.deadline = val('aDate' + i) || null; else a.date = val('aDate' + i); }
      if (val('aAccount' + i)) a.accountId = val('aAccount' + i);
      if (val('aTo' + i)) a.toAccountId = val('aTo' + i);
      if (val('aCat' + i)) a.category = val('aCat' + i);
      if (val('aGoal' + i)) a.goalId = val('aGoal' + i);
      const rec = card.querySelector(`[name="aRec${i}"]`);
      if (rec) a.recurrence = rec.checked ? 'mensal' : null;
      return a;
    });
    if (!chosen.length) { toast('Seleciona pelo menos uma ação.'); return; }
    try {
      const r = await api('/api/actions', { method: 'POST', body: JSON.stringify({ actions: chosen }) });
      const success = 'Feito. ' + r.applied.map(x => x.label).join(' · ') + '.';
      const lastTx = [...r.applied].reverse().find(x => x.id && ['gasto', 'entrada'].includes(x.type));
      if (lastTx) await setLastChatTx(lastTx.id);
      card.innerHTML = '<b>' + esc(success) + '</b>';
      await persistChat(null, success);
      await loadState();
      appendNico(success);
    } catch (err) { toast(err.message); }
  });
}

/* ---------- conversa do Nico: parser local + preenchimento guiado ---------- */
let nicoFlow = null;
const NUMBER_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
  sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30, quarenta: 40,
  cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100,
  duzentos: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500, mil: 1000 };
function extractAmount(text, allowWords = false) {
  const t = normText(text);
  const m = t.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (m) {
    const v = parseMoney(m[1]);
    if (v > 0) return v;
  }
  if (allowWords) {
    for (const [word, v] of Object.entries(NUMBER_WORDS))
      if (new RegExp('\\b' + word + '\\b').test(t)) return v;
  }
  return null;
}
function extractDate(text) {
  const t = normText(text);
  const base = new Date(todayISO() + 'T12:00:00');
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  if (/\bhoje\b/.test(t)) return todayISO();
  if (/\bontem\b/.test(t)) { base.setDate(base.getDate() - 1); return iso(base); }
  if (/\bamanha\b/.test(t)) { base.setDate(base.getDate() + 1); return iso(base); }
  let m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    let y = m[3] ? Number(m[3]) : base.getFullYear();
    if (y < 100) y += 2000;
    return y + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
  }
  m = t.match(/\bdia (\d{1,2})\b/);
  if (m) return base.getFullYear() + '-' + String(base.getMonth() + 1).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
  return null;
}

/* data futura do jeito que ele fala: "dia 5", "amanhã", "semana que vem", "sexta" */
function extractFutureDate(text) {
  const t = normText(text);
  const base = new Date(todayISO() + 'T12:00:00');
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
  if (/\bhoje\b/.test(t)) return todayISO();
  if (/\bamanha\b/.test(t)) { base.setDate(base.getDate() + 1); return iso(base); }
  let m = t.match(/daqui a (\d+)\s*(dia|dias|semana|semanas|mes|meses)/);
  if (m) {
    const n = Number(m[1]);
    if (m[2].startsWith('dia')) base.setDate(base.getDate() + n);
    else if (m[2].startsWith('semana')) base.setDate(base.getDate() + n * 7);
    else base.setMonth(base.getMonth() + n);
    return iso(base);
  }
  if (/semana que vem|proxima semana/.test(t)) { base.setDate(base.getDate() + 7); return iso(base); }
  if (/fim do mes|final do mes/.test(t))
    return iso(new Date(base.getFullYear(), base.getMonth() + 1, 0));
  m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    let y = m[3] ? Number(m[3]) : base.getFullYear();
    if (y < 100) y += 2000;
    let d = new Date(y, Number(m[2]) - 1, Number(m[1]));
    if (!m[3] && iso(d) < todayISO()) d = new Date(y + 1, Number(m[2]) - 1, Number(m[1]));
    return iso(d);
  }
  m = t.match(/\bdia (\d{1,2})\b/);
  if (m) {
    const day = Number(m[1]);
    const thisMonth = new Date(base.getFullYear(), base.getMonth(),
      Math.min(day, new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate()));
    if (iso(thisMonth) >= todayISO() && !/mes que vem|proximo mes/.test(t)) return iso(thisMonth);
    const next = new Date(base.getFullYear(), base.getMonth() + 1,
      Math.min(day, new Date(base.getFullYear(), base.getMonth() + 2, 0).getDate()));
    return iso(next);
  }
  const weekdays = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
  for (const [name, dow] of Object.entries(weekdays)) {
    if (new RegExp('\\b' + name + '\\b').test(t)) {
      let add = (dow - base.getDay() + 7) % 7;
      if (add === 0) add = 7;
      base.setDate(base.getDate() + add);
      return iso(base);
    }
  }
  if (/mes que vem|proximo mes/.test(t)) { base.setMonth(base.getMonth() + 1); return iso(base); }
  return null;
}
function extractDeadline(text) {
  const t = normText(text);
  if (/sem prazo|sem data|nao sei/.test(t)) return { deadline: null, set: true };
  const d = extractDate(text);
  if (d && d > todayISO()) return { deadline: d, set: true };
  let m = t.match(/(\d+)\s*(mes|meses|ano|anos|semana|semanas)/);
  if (m) {
    const base = new Date(todayISO() + 'T12:00:00');
    const n = Number(m[1]);
    if (m[2].startsWith('mes')) base.setMonth(base.getMonth() + n);
    else if (m[2].startsWith('ano')) base.setFullYear(base.getFullYear() + n);
    else base.setDate(base.getDate() + n * 7);
    return { deadline: base.toISOString().slice(0, 10), set: true };
  }
  const months = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho',
    'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  for (let i = 0; i < 12; i++) {
    if (new RegExp('\\b' + months[i] + '\\b').test(t)) {
      const now = new Date();
      let y = now.getFullYear();
      if (i < now.getMonth()) y++;
      const last = new Date(Date.UTC(y, i + 1, 0)).getUTCDate();
      return { deadline: y + '-' + String(i + 1).padStart(2, '0') + '-' + last, set: true };
    }
  }
  if (/fim do ano|final do ano/.test(t))
    return { deadline: new Date().getFullYear() + '-12-31', set: true };
  return { deadline: null, set: false };
}
function findAccountsInText(text) {
  const t = ' ' + normText(text) + ' ';
  return activeAccounts()
    .map(a => ({ a, idx: t.indexOf(normText(a.name)) }))
    .filter(x => x.idx >= 0)
    .sort((x, y) => x.idx - y.idx)
    .map(x => x.a);
}
function matchAccount(text) {
  const found = findAccountsInText(text);
  if (found.length) return found[0];
  const t = normText(text).trim();
  return activeAccounts().find(a => normText(a.name).includes(t) && t.length >= 3) || null;
}
function matchCategory(text) {
  const t = normText(text);
  return Object.keys(CATEGORY_META).find(c => t.includes(normText(c))) || null;
}
function cleanDescription(text, kind) {
  let d = ' ' + String(text) + ' ';
  d = d.replace(/r\$\s*[\d.,]+/gi, ' ').replace(/\b\d+(?:[.,]\d{1,2})?\b/g, ' ');
  d = d.replace(/\b(gastei|paguei|comprei|recebi|entrou|caiu|ganhei|adicione|adiciona|lança|lanca|registra|vou|vai|receber|pagar|tenho|que|preciso|quero|organizar|separar|dividir|esse|essa|dinheiro|dia|todo|mes|mensal|um|uma|de|do|da|no|na|em|hoje|ontem|amanha|reais|real)\b/gi, ' ');
  for (const a of activeAccounts()) d = d.replace(new RegExp(a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
  d = d.replace(/\s+/g, ' ').trim();
  if (d.length < 2 || /^(gasto|entrada|transferencia|meta)$/i.test(normText(d))) return null;
  return d.charAt(0).toUpperCase() + d.slice(1, 80);
}
function appendNico(text, chips = []) {
  const log = $('#chatLog');
  $$('.nico-chips', log).forEach(el => el.remove());
  const div = document.createElement('div');
  div.className = 'chat-row';
  div.innerHTML = `<span class="chat-avatar" aria-hidden="true">${nicoSvg('normal')}</span>`
    + '<div class="chat-msg assistant"></div>';
  div.querySelector('.chat-msg').textContent = text;
  log.appendChild(div);
  if (chips.length) {
    const row = document.createElement('div');
    row.className = 'nico-chips';
    chips.forEach(chip => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = chip.label;
      b.addEventListener('click', () => chip.action ? chip.action() : askAssistant(chip.value ?? chip.label));
      row.appendChild(b);
    });
    log.appendChild(row);
  }
  scrollChat();
  return div;
}
async function persistChat(user, assistant) {
  // mantém o estado em sincronia: sem isto, a próxima pergunta redesenha
  // a conversa a partir do estado e a resposta anterior some da tela
  const last = state.chat[state.chat.length - 1];
  if (user && !(last && last.role === 'user' && last.content === user))
    state.chat.push({ role: 'user', content: user });
  const last2 = state.chat[state.chat.length - 1];
  if (assistant && !(last2 && last2.role === 'assistant' && last2.content === assistant))
    state.chat.push({ role: 'assistant', content: assistant });
  try {
    await api('/api/chat-append', { method: 'POST', body: JSON.stringify({ user, assistant }) });
  } catch (e) { /* conversa segue na tela mesmo se persistir falhar */ }
}
const accountChips = (excludeId = null) =>
  activeAccounts().filter(a => a.id !== excludeId).map(a => ({ label: a.name, value: a.name }));
function flowMissing(flow) {
  const s = flow.slots;
  const need = {
    transferencia: [['amount', !s.amount], ['fromId', !s.fromId], ['toId', !s.toId], ['date', !s.date]],
    gasto: [['amount', !s.amount], ['description', !s.description], ['category', !s.category],
      ['accountId', !s.accountId], ['date', !s.date]],
    entrada: [['amount', !s.amount], ['description', !s.description], ['category', !s.category],
      ['accountId', !s.accountId], ['date', !s.date]],
    meta: [['name', !s.name], ['target', !s.target], ['deadlineSet', !s.deadlineSet], ['savedSet', !s.savedSet]],
    aporte: [['goalId', !s.goalId], ['amount', !s.amount], ['accountSet', !s.accountSet]],
    compromisso: [['amount', !s.amount], ['description', !s.description], ['date', !s.date],
      ['accountSet', !s.accountSet]],
  }[flow.kind] || [];
  const first = need.find(([, missing]) => missing);
  return first ? first[0] : null;
}
function askNextSlot() {
  const flow = nicoFlow, s = flow.slots;
  const slot = flowMissing(flow);
  if (!slot) { showConfirmation(flow); return null; }
  flow.asking = slot;
  const cancel = { label: 'Cancelar', value: 'cancela' };
  const questions = {
    amount: flow.kind === 'meta' ? null
      : [flow.kind === 'compromisso'
          ? `Quanto ${s.kind === 'pagar' ? 'você vai pagar' : 'você vai receber'}? Pode mandar só o número, ex.: 200`
          : `Quanto foi${flow.kind === 'transferencia' ? ' a transferência' : flow.kind === 'aporte' ? ' o aporte' : ''}? Pode mandar só o número, ex.: 50`,
         [{ label: 'R$ 20', value: '20' }, { label: 'R$ 50', value: '50' }, { label: 'R$ 100', value: '100' }, cancel]],
    target: ['Qual é o valor alvo da meta? Ex.: 500', [{ label: 'R$ 200', value: '200' }, { label: 'R$ 500', value: '500' }, { label: 'R$ 1.000', value: '1000' }, cancel]],
    name: ['Qual vai ser o nome da meta? Ex.: notebook, reserva, viagem', [cancel]],
    description: [flow.kind === 'compromisso'
        ? (s.kind === 'pagar' ? 'É pagamento de quê? Ex.: curso, aluguel, fatura'
           : 'Esse dinheiro é de onde? Ex.: pé de meia, salário, um cliente')
        : flow.kind === 'entrada' ? 'Essa entrada é de quê? Ex.: pé de meia, salário, Pix'
        : 'Esse gasto foi com o quê? Ex.: lanche, mercado, Uber', [cancel]],
    category: ['Em qual categoria entra?', Object.keys(CATEGORY_META).slice(0, 8)
      .map(c => ({ label: c, value: c })).concat([cancel])],
    accountId: activeAccounts().length
      ? ['Em qual conta?', accountChips().concat([cancel])]
      : ['Você ainda não tem conta cadastrada. Cria uma rapidinho que eu continuo daqui.',
         [{ label: 'Criar conta', action: () => accountModal() }, cancel]],
    fromId: ['Sai de qual conta?', accountChips().concat([cancel])],
    toId: ['Vai para qual conta?', accountChips(s.fromId).concat([cancel])],
    date: flow.kind === 'compromisso'
      ? [`${s.kind === 'pagar' ? 'Vence' : 'Cai'} quando? Pode ser “dia 5”, “amanhã”, “sexta”…`,
         [{ label: 'Amanhã', value: 'amanha' }, { label: 'Em uma semana', value: 'daqui a 1 semana' },
          { label: 'Fim do mês', value: 'fim do mes' }, cancel]]
      : ['Foi quando?', [{ label: 'Hoje', value: 'hoje' }, { label: 'Ontem', value: 'ontem' }, cancel]],
    deadlineSet: ['Tem prazo? Posso dividir o valor por dia pra você.',
      [{ label: 'Em 3 meses', value: 'em 3 meses' }, { label: 'Em 6 meses', value: 'em 6 meses' },
       { label: 'Em 1 ano', value: 'em 1 ano' }, { label: 'Sem prazo', value: 'sem prazo' }, cancel]],
    savedSet: ['Já tem algum valor guardado pra ela?',
      [{ label: 'Começar do zero', value: 'zero' }, { label: 'Já tenho guardado', value: 'ja tenho' }, cancel]],
    goalId: ['Para qual meta?', (state.goals || []).map(g => ({ label: g.name, value: g.name })).concat([cancel])],
    accountSet: flow.kind === 'compromisso'
      ? [`${s.kind === 'pagar' ? 'Sai de qual conta?' : 'Cai em qual conta?'}`,
         accountChips().concat([{ label: 'Decido depois', value: 'decido depois' }, cancel])]
      : ['Sai de alguma conta ou registro só na meta?',
         [{ label: 'Só na meta', value: 'so na meta' }].concat(accountChips()).concat([cancel])],
  };
  const q = questions[slot];
  if (q) return { reply: q[0], chips: q[1] };
  return null;
}
function applySlotAnswer(flow, text) {
  const s = flow.slots, t = normText(text).trim();
  switch (flow.asking) {
    case 'amount': case 'target': {
      const v = extractAmount(text, true);
      if (!v) return 'Não peguei o valor. Manda só o número, ex.: 50 ou 1.234,56';
      s[flow.asking] = v; break;
    }
    case 'name': s.name = text.trim().slice(0, 50); break;
    case 'description':
      s.description = text.trim().charAt(0).toUpperCase() + text.trim().slice(1, 80);
      if (!s.category) { const g = guessCategory(s.description); if (g !== 'Outros') s.category = g; }
      if (flow.kind === 'compromisso' && !s.category)
        s.category = s.kind === 'pagar' ? 'Outros' : 'Renda';
      break;
    case 'category': {
      const c = matchCategory(text) || (guessCategory(text) !== 'Outros' ? guessCategory(text) : null);
      if (!c) return 'Não reconheci a categoria. Toca numa das opções ou escreve o nome dela.';
      s.category = c; break;
    }
    case 'accountId': case 'fromId': case 'toId': {
      const acc = matchAccount(text);
      if (!acc) return 'Não achei essa conta. Suas contas são: ' +
        (activeAccounts().map(a => a.name).join(', ') || 'nenhuma ainda') + '. Qual delas?';
      if (flow.asking === 'toId' && acc.id === s.fromId)
        return 'Origem e destino precisam ser contas diferentes. Vai para qual outra?';
      s[flow.asking] = acc.id; break;
    }
    case 'date': {
      const d = flow.kind === 'compromisso' ? extractFutureDate(text) : extractDate(text);
      if (!d) return flow.kind === 'compromisso'
        ? 'Não peguei o dia. Pode ser “dia 5”, “amanhã”, “sexta” ou 12/12.'
        : 'Não peguei a data. Pode ser “hoje”, “ontem” ou 12/12.';
      s.date = d; break;
    }
    case 'deadlineSet': {
      const r = extractDeadline(text);
      if (!r.set) return 'Não peguei o prazo. Pode ser “em 6 meses”, “dezembro”, uma data ou “sem prazo”.';
      s.deadline = r.deadline; s.deadlineSet = true; break;
    }
    case 'savedSet':
      if (/zero|nao|nada|comecar/.test(t)) { s.saved = 0; s.savedSet = true; }
      else {
        const v = extractAmount(text, true);
        if (v && !/ja tenho|tenho/.test(t)) { s.saved = v; s.savedSet = true; }
        else { flow.asking = 'savedAmount'; return { reply: 'Quanto já está guardado?', chips: [{ label: 'Cancelar', value: 'cancela' }] }; }
      }
      break;
    case 'savedAmount': {
      const v = extractAmount(text, true);
      if (v == null) return 'Manda só o valor guardado, ex.: 150';
      s.saved = v; s.savedSet = true; break;
    }
    case 'goalId': {
      const goal = (state.goals || []).find(g => normText(g.name) === t) ||
        (state.goals || []).find(g => normText(g.name).includes(t) || t.includes(normText(g.name)));
      if (!goal) return 'Não achei essa meta. Você tem: ' + (state.goals || []).map(g => g.name).join(', ');
      s.goalId = goal.id; break;
    }
    case 'accountSet':
      if (/so na meta|nenhuma|sem conta|decido depois|depois|nao sei/.test(t)) { s.accountId = null; s.accountSet = true; }
      else {
        const acc = matchAccount(text);
        if (!acc) return 'Não achei essa conta. Toca numa opção ou “Só na meta”.';
        s.accountId = acc.id; s.accountSet = true;
      }
      break;
  }
  return null;
}
function startFlow(kind, slots) {
  nicoFlow = { kind, slots: { ...slots }, asking: null };
  if ((kind === 'gasto' || kind === 'entrada') && !nicoFlow.slots.accountId && activeAccounts().length === 1)
    nicoFlow.slots.accountId = activeAccounts()[0].id;
  if (kind === 'compromisso' && !nicoFlow.slots.accountSet && activeAccounts().length === 1) {
    nicoFlow.slots.accountId = activeAccounts()[0].id;
    nicoFlow.slots.accountSet = true;
  }
  if (kind === 'compromisso' && nicoFlow.slots.accountId) nicoFlow.slots.accountSet = true;
  const next = askNextSlot();
  if (next) return next;
  return { reply: 'Confere aí embaixo e confirma pra eu gravar ' };
}
function parseCommand(message) {
  const t = normText(message);
  const amount = extractAmount(message);
  const date = extractDate(message);
  const accounts = findAccountsInText(message);
  const planIntent = /(organizar|separar|dividir|plano|guardar uma parte|arrumar esse dinheiro|o que (eu )?faco com)/.test(t);
  if (/organiza(r)? (meus )?gastos|arruma meus gastos|revisa.*gasto/.test(t))
    return { action: 'organize', confidence: 'alta' };
  // dinheiro futuro: "vou receber…", "vai cair dia 5", "tenho que pagar…"
  const futureIn = /(vou receber|vai cair|vai entrar|recebo|dinheiro que (vou|vai)|pe de meia|salario)/.test(t) &&
    !/(recebi|entrou|caiu ontem|caiu hoje|ja caiu|ja recebi)/.test(t) &&
    /(vou|vai|recebo|dia \d|amanha|semana|mes que vem|organizar|separar)/.test(t);
  const futureOut = /(tenho que pagar|vou pagar|preciso pagar|vence|vencimento|conta pra pagar|boleto.*dia)/.test(t);
  if (futureIn || futureOut) {
    const kind = futureOut && !futureIn ? 'pagar' : 'receber';
    let description = null;
    if (/pe de meia/.test(t)) description = 'Pé de meia';
    else if (/salario/.test(t)) description = 'Salário';
    else {
      description = cleanDescription(message, 'compromisso');
      if (description) description = description.replace(/\s+(dia|todo|mes|mensal)$/i, '').trim() || null;
    }
    const guessed = description ? guessCategory(description) : 'Outros';
    return { confidence: planIntent ? 'media' : 'alta', planIntent,
      flow: ['compromisso', { kind, amount, description,
        category: matchCategory(message) || (guessed !== 'Outros' ? guessed : (kind === 'receber' ? 'Renda' : 'Outros')),
        date: extractFutureDate(message),
        accountId: accounts[0]?.id || null, accountSet: Boolean(accounts[0]),
        recurrence: /todo mes|mensal|todo dia \d/.test(t) ? 'mensal' : null,
        planIntent }] };
  }
  if (/\bmeta\b/.test(t) && /(cria|nova|quero|guardar|juntar|objetivo)/.test(t) &&
      !/(aporta|deposit|guarda \d|coloca)/.test(t)) {
    let name = null;
    const m = message.match(/(?:meta\s+(?:de\s+)?(?:r\$\s*)?[\d.,]+\s+)?(?:pra|para|pro|do|da|de)\s+(.+)$/i);
    if (m && !/^\d/.test(m[1].trim())) name = m[1].trim().replace(/[.!?]+$/, '');
    if (name && /^(guardar|juntar|economizar)/i.test(name)) name = null;
    const dl = extractDeadline(message);
    return { confidence: 'alta', flow: ['meta', { name: name ? name.charAt(0).toUpperCase() + name.slice(1, 50) : null,
      target: amount, deadline: dl.deadline, deadlineSet: dl.set, saved: null, savedSet: false }] };
  }
  if (/(aporta|aporte|deposit|guarda|coloca|poe|põe)/.test(t) && (/\bmeta\b/.test(t) ||
      (state.goals || []).some(g => t.includes(normText(g.name))))) {
    const goal = (state.goals || []).find(g => t.includes(normText(g.name)));
    return { confidence: 'alta', flow: ['aporte', { goalId: goal ? goal.id : null, amount,
      accountId: accounts[0]?.id || null, accountSet: Boolean(accounts[0]) }] };
  }
  if ((/(transfer|transfere|passa|manda|move)/.test(t) && /(conta|pra|para|pro)/.test(t)) ||
      /adiciona uma transferencia|nova transferencia/.test(t)) {
    return { confidence: 'alta', flow: ['transferencia', { amount, fromId: accounts[0]?.id || null,
      toId: accounts[1]?.id || null, date, description: 'Transferência' }] };
  }
  if (/(gastei|paguei|comprei|gasto de|saiu)/.test(t)) {
    const description = cleanDescription(message, 'gasto');
    const guessed = description ? guessCategory(description) : 'Outros';
    return { confidence: 'alta', flow: ['gasto', { amount, description,
      category: matchCategory(message) || (guessed !== 'Outros' ? guessed : null),
      accountId: accounts[0]?.id || null, date }] };
  }
  if (/(recebi|entrou|caiu|ganhei|entrada de)/.test(t)) {
    const description = cleanDescription(message, 'entrada');
    const guessed = description ? guessCategory(description) : 'Outros';
    return { confidence: 'alta', flow: ['entrada', { amount, description,
      category: matchCategory(message) || (guessed !== 'Outros' ? guessed : 'Renda'),
      accountId: accounts[0]?.id || null, date }] };
  }
  return null;
}
function localAnalysis(message) {
  const t = normText(message);
  const s = summary(state.month);
  const total = activeAccounts().reduce((x, a) => x + a.balance, 0);
  const now = new Date();
  const daysLeft = Math.max(1, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1);
  if (/compromisso|a receber|a pagar|projecao|quanto vou ter|fecha o mes|fechar o mes/.test(t)) {
    const pending = pendingCommitmentsList();
    if (!pending.length)
      return 'Nenhum compromisso futuro anotado. Me conta tipo “vou receber 200 dia 5” ou “tenho que pagar 80 dia 10” que eu agendo e te lembro.';
    const p = projectionClient();
    const lines = pending.slice(0, 6).map(c =>
      `${c.kind === 'receber' ? '↓ a receber' : '↑ a pagar'} ${fmt(c.amount)} · ${c.description} · ${fmtDateBR(c.date)}${c.recurrence === 'mensal' ? ' (todo mês)' : ''}`);
    return lines.join('\n') +
      `\nSe tudo cair como previsto, você fecha o mês com ${fmt(p.projecao)} (saldo de hoje ${fmt(p.saldo)} + ${fmt(p.rec)} a receber − ${fmt(p.pag)} a pagar).`;
  }
  if (/quanto sobra|sobra.*mes|posso gastar por dia|teto/.test(t)) {
    if (!activeAccounts().length) return 'Ainda não há conta cadastrada, então não consigo calcular a sobra. Cadastra a primeira conta que eu faço as contas na hora.';
    return `Seu saldo total é ${fmt(total)}. Este mês entrou ${fmt(s.entradas)}, saiu ${fmt(s.gastos)} e a sobra do mês está em ${fmt(s.sobra)}. ` +
      `Pra durar os ${daysLeft} dias restantes, tenta ficar até ${fmt(Math.max(0, total) / daysLeft)}/dia.`;
  }
  if (/onde.*gast|maior gasto|gastando mais/.test(t)) {
    const top = Object.entries(s.porCategoria).sort((a, b) => b[1] - a[1])[0];
    if (!top) return 'Este mês ainda não tem gastos lançados. Me conta um gasto ou importa o extrato que eu analiso.';
    const avg = categoryAverages(3)[top[0]];
    return `Seu maior gasto do mês é ${top[0]}: ${fmt(top[1])}` +
      (avg ? ` (sua média dos últimos 3 meses nessa categoria é ${fmt(avg)}).` : '.') +
      ' Quer que eu organize os gastos e sugira um limite pra ela?';
  }
  const spend = t.match(/posso gastar\s+(?:r\$\s*)?([\d.,]+)/);
  if (spend) {
    const v = parseMoney(spend[1]);
    const perDay = Math.max(0, total) / daysLeft;
    return v <= perDay
      ? `Pode: ${fmt(v)} cabe no seu ritmo de até ${fmt(perDay)}/dia e ainda sobra saldo pro resto do mês.`
      : `Dá, mas aperta: ${fmt(v)} passa do seu ritmo de ${fmt(perDay)}/dia. Se for importante, compensa segurando nos próximos dias.`;
  }
  if (/mes passado|mes anterior|compar/.test(t)) {
    const prev = summary(addMonths(state.month, -1));
    const diff = s.gastos - prev.gastos;
    return `Este mês você gastou ${fmt(s.gastos)}; no mês passado, ${fmt(prev.gastos)} ` +
      `(${diff === 0 ? 'igualzinho' : (diff > 0 ? fmt(diff) + ' a mais' : fmt(-diff) + ' a menos')}). ` +
      `Entradas: ${fmt(s.entradas)} agora contra ${fmt(prev.entradas)} antes.`;
  }
  if (/saldo|quanto tenho/.test(t)) {
    if (!activeAccounts().length) return 'Nenhuma conta cadastrada ainda. Quer criar a primeira?';
    return 'Seus saldos: ' + activeAccounts().map(a => `${a.name} ${fmt(a.balance)}`).join(' · ') +
      `. Total: ${fmt(total)}.`;
  }
  if (/meta/.test(t) && /(quanto|por dia|falta|progresso)/.test(t)) {
    const goals = state.goals || [];
    if (!goals.length) return 'Você ainda não tem meta. Me fala algo como “cria uma meta de 500 pro notebook em 3 meses” que eu monto.';
    return goals.map(g => { const m = goalMath(g);
      return `${g.name}: ${fmt(m.saved)} de ${fmt(m.target)} (${Math.floor(m.pct)}%)` +
        (m.remaining <= 0 ? ' — alcançada ' : m.perDay != null && m.days > 0
          ? `, faltam ${fmt(m.remaining)} = ${fmt(m.perDay)}/dia` : `, faltam ${fmt(m.remaining)}`);
    }).join('\n');
  }
  if (/limite/.test(t) && /(como|quanto|status|estou)/.test(t)) {
    const limits = state.limits || [];
    if (!limits.length) return 'Nenhum limite definido ainda. Posso sugerir pela sua média em “Organizar meus gastos”.';
    return limits.map(l => { const used = s.porCategoria[l.category] || 0;
      return `${l.category}: ${fmt(used)} de ${fmt(l.amount)} (${Math.round(used / l.amount * 100)}%)`; }).join('\n');
  }
  return null;
}
function showConfirmation(flow) {
  const s = flow.slots;
  const log = $('#chatLog');
  $$('.nico-chips', log).forEach(el => el.remove());
  const card = document.createElement('div');
  card.className = 'proposal';
  const accOptions = (sel, optional) => (optional ? '<option value="">Só registrar na meta</option>' : '') +
    activeAccounts().map(a => `<option value="${a.id}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  const catOptions = (sel) => Object.keys(CATEGORY_META)
    .map(c => `<option${c === sel ? ' selected' : ''}>${esc(c)}</option>`).join('');
  let title = '', fields = '';
  if (flow.kind === 'transferencia') {
    title = 'Confirmar transferência';
    fields = `<div class="confirm-grid">
      ${moneyInput('cAmount', 'Valor', s.amount)}
      <div class="field"><label>Data</label><input type="date" name="cDate" value="${s.date}"></div>
      <div class="field"><label>De</label><select name="cFrom">${accOptions(s.fromId)}</select></div>
      <div class="field"><label>Para</label><select name="cTo">${accOptions(s.toId)}</select></div></div>`;
  } else if (flow.kind === 'gasto' || flow.kind === 'entrada') {
    title = flow.kind === 'gasto' ? 'Confirmar gasto' : 'Confirmar entrada';
    fields = `<div class="confirm-grid">
      ${moneyInput('cAmount', 'Valor', s.amount)}
      <div class="field"><label>Data</label><input type="date" name="cDate" value="${s.date}"></div>
      <div class="field"><label>Descrição</label><input type="text" name="cDesc" value="${esc(s.description || '')}" maxlength="80"></div>
      <div class="field"><label>Categoria</label><select name="cCat">${catOptions(s.category)}</select></div>
      <div class="field"><label>Conta</label><select name="cAccount">${accOptions(s.accountId)}</select></div></div>`;
  } else if (flow.kind === 'meta') {
    title = 'Confirmar meta';
    fields = `<div class="confirm-grid">
      <div class="field"><label>Nome</label><input type="text" name="cName" value="${esc(s.name || '')}" maxlength="50"></div>
      ${moneyInput('cTarget', 'Valor alvo', s.target)}
      ${moneyInput('cSaved', 'Já guardado', s.saved || 0)}
      <div class="field"><label>Prazo</label><input type="date" name="cDeadline" value="${s.deadline || ''}"></div></div>`;
  } else if (flow.kind === 'compromisso') {
    title = s.kind === 'pagar' ? 'Confirmar compromisso a pagar' : 'Confirmar compromisso a receber';
    fields = `<div class="confirm-grid">
      ${moneyInput('cAmount', 'Valor', s.amount)}
      <div class="field"><label>Data prevista</label><input type="date" name="cDate" value="${s.date}"></div>
      <div class="field"><label>Descrição</label><input type="text" name="cDesc" value="${esc(s.description || '')}" maxlength="80"></div>
      <div class="field"><label>Categoria</label><select name="cCat">${catOptions(s.category)}</select></div>
      <div class="field"><label>Conta</label><select name="cAccount">
        <option value="">Decidir depois</option>
        ${activeAccounts().map(a => `<option value="${a.id}"${a.id === s.accountId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
      </select></div>
      <label class="check-row"><input type="checkbox" name="cRec" ${s.recurrence === 'mensal' ? 'checked' : ''}>
        <span>Repete todo mês</span></label></div>
      <p class="plan-hint">Não mexe no saldo agora — só vira lançamento quando você marcar ${s.kind === 'pagar' ? '“Paguei”' : '“Recebi”'}.</p>`;
  } else if (flow.kind === 'aporte') {
    const goal = (state.goals || []).find(g => g.id === s.goalId);
    title = 'Confirmar aporte' + (goal ? ' · ' + goal.name : '');
    fields = `<div class="confirm-grid">
      ${moneyInput('cAmount', 'Valor', s.amount)}
      <div class="field"><label>Meta</label><select name="cGoal">${(state.goals || [])
        .map(g => `<option value="${g.id}"${g.id === s.goalId ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Conta</label><select name="cAccount">${accOptions(s.accountId, true)}</select></div>
      <div class="field"><label>Data</label><input type="date" name="cDate" value="${todayISO()}"></div></div>`;
  }
  card.innerHTML = `<h3>${esc(title)}</h3>${fields}
    <div class="row"><button class="btn primary small" data-ok>Confirmar e gravar</button>
    <button class="btn small" data-no>Cancelar</button></div>`;
  log.appendChild(card);
  bindMoneyInputs(card);
  scrollChat();
  card.querySelector('[data-no]').addEventListener('click', async () => {
    nicoFlow = null; card.remove();
    appendNico('Beleza, cancelei — nada foi gravado.');
    await persistChat(null, 'Beleza, cancelei — nada foi gravado.');
  });
  card.querySelector('[data-ok]').addEventListener('click', async () => {
    const val = (name) => card.querySelector(`[name="${name}"]`)?.value;
    try {
      let success = '';
      if (flow.kind === 'transferencia') {
        const amount = moneyValue(card.querySelector('[name="cAmount"]'));
        if (!(amount > 0)) throw new Error('Valor precisa ser maior que zero.');
        if (val('cFrom') === val('cTo')) throw new Error('Origem e destino precisam ser diferentes.');
        await api('/api/transactions', { method: 'POST', body: JSON.stringify({
          type: 'transferencia', amount, date: val('cDate'), description: 'Transferência',
          category: 'Outros', accountId: val('cFrom'), toAccountId: val('cTo') }) });
        success = `Feito. Transferência de ${fmt(amount)} gravada.`;
      } else if (flow.kind === 'gasto' || flow.kind === 'entrada') {
        const amount = moneyValue(card.querySelector('[name="cAmount"]'));
        if (!(amount > 0)) throw new Error('Valor precisa ser maior que zero.');
        const createdTx = await api('/api/transactions', { method: 'POST', body: JSON.stringify({
          type: flow.kind, amount, date: val('cDate'), description: val('cDesc') || flow.kind,
          category: val('cCat'), accountId: val('cAccount'), toAccountId: null }) });
        if (createdTx && createdTx.id) await setLastChatTx(createdTx.id);
        success = `Feito. ${flow.kind === 'gasto' ? 'Gasto' : 'Entrada'} de ${fmt(amount)} gravado — errou um detalhe? Fala “corrige: foi 45” que eu arrumo aqui mesmo.`;
      } else if (flow.kind === 'meta') {
        const target = moneyValue(card.querySelector('[name="cTarget"]'));
        if (!(target > 0) || !val('cName').trim()) throw new Error('Confere nome e valor alvo da meta.');
        const created = await api('/api/goals', { method: 'POST', body: JSON.stringify({
          name: val('cName'), target, saved: moneyValue(card.querySelector('[name="cSaved"]')),
          deadline: val('cDeadline') || null, icon: '🎯', color: '#2fbf71' }) });
        const m = goalMath(created);
        success = `Feito. Meta “${created.name}” criada: ${fmt(m.target)}` +
          (m.perDay != null && m.days > 0 ? ` — dá ${fmt(m.perDay)}/dia até o prazo. Bora!` : '. Bora!');
      } else if (flow.kind === 'compromisso') {
        const amount = moneyValue(card.querySelector('[name="cAmount"]'));
        if (!(amount > 0)) throw new Error('Valor precisa ser maior que zero.');
        const created = await api('/api/commitments', { method: 'POST', body: JSON.stringify({
          kind: s.kind, amount, date: val('cDate'), description: val('cDesc') || 'Compromisso',
          category: val('cCat'), accountId: val('cAccount') || null,
          recurrence: card.querySelector('[name="cRec"]')?.checked ? 'mensal' : null }) });
        success = `Feito. Anotado: ${s.kind === 'pagar' ? 'pagar' : 'receber'} ${fmt(amount)} de “${created.description}” em ${fmtDateBR(created.date)}` +
          (created.recurrence === 'mensal' ? ' (todo mês)' : '') + '. Eu te lembro na véspera.';
        nicoFlow = null;
        card.innerHTML = '<b>' + esc(success) + '</b>';
        await persistChat(null, success);
        await loadState();
        if (s.planIntent && s.kind === 'receber') {
          appendNico('Agora o plano: montei uma divisão com base nas tuas contas a pagar, metas e histórico. Ajusta os valores ou me fala conversando (“guarda mais pra meta”, “deixa 50 pra lanche”).');
          showPlanCard({ ...buildAllocationPlan(amount, created.description),
            commitmentId: created.id, date: created.date, accountId: created.accountId });
        } else if (s.kind === 'receber') {
          appendNico(success, [{ label: 'Montar plano de divisão', action: () => {
            appendNico('Montei uma sugestão com base no teu histórico — ajusta do teu jeito:');
            showPlanCard({ ...buildAllocationPlan(amount, created.description),
              commitmentId: created.id, date: created.date, accountId: created.accountId });
          } }]);
        } else appendNico(success);
        return;
      } else if (flow.kind === 'aporte') {
        const amount = moneyValue(card.querySelector('[name="cAmount"]'));
        if (!(amount > 0)) throw new Error('Valor precisa ser maior que zero.');
        const gBefore = (state.goals || []).find(g => g.id === val('cGoal'));
        await api('/api/goals/' + val('cGoal') + '/contribute', { method: 'POST', body: JSON.stringify({
          amount, kind: 'aporte', accountId: val('cAccount') || null, date: val('cDate') }) });
        success = gBefore && gBefore.saved < gBefore.target && gBefore.saved + amount >= gBefore.target
          ? ` META BATIDA! “${gBefore.name}” completa — a toca tá orgulhosa.`
          : `Feito. Aporte de ${fmt(amount)} registrado.`;
      }
      nicoFlow = null;
      card.innerHTML = '<b>' + esc(success) + '</b>';
      await persistChat(null, success);
      await loadState();
      appendNico(success);
    } catch (err) { toast(err.message); }
  });
}
function showOrganize() {
  const { proposals, notes, uncategorized } = organizeProposals();
  const log = $('#chatLog');
  if (!state.transactions.length) {
    appendNico('Ainda não tenho histórico para organizar. Lança alguns gastos ou importa o extrato que eu comparo com os meses anteriores.');
    return;
  }
  appendNico('Olhei seus lançamentos e meses anteriores. ' + (notes.length ? notes.join(' ') + ' ' : '') +
    (proposals.length
      ? 'Tenho estas propostas — nada muda sem você confirmar:'
      : uncategorized
        ? 'Não reconheci os que estão em “Outros” com segurança, mas o botão de IA abaixo pode tentar.'
        : 'Está tudo arrumado: nada para recategorizar e nenhum limite óbvio para sugerir. '));
  const card = document.createElement('div');
  card.className = 'proposal';
  log.appendChild(card);
  let aiBusy = false;
  let aiStatus = uncategorized
    ? (state.aiConfigured
      ? `${ico('spark')} Categorizar com IA: o Nico tenta os ${uncategorized} sem categoria em lotes de 40, só com descrições mascaradas. As sugestões entram aqui para você revisar antes de aplicar.`
      : `${ico('spark')} Categorizar com IA: para usar, cole sua chave gratuita do Groq em Ajustes. Sem ela, valem as propostas locais acima.`)
    : 'Nenhum lançamento sem categoria — a IA não precisa entrar aqui.';
  const renderCard = () => {
    card.innerHTML = `<h3>${ico('spark')} Organizar meus gastos</h3>` +
      (proposals.length ? proposals.map((p, i) => `
        <label class="organize-item"><input type="checkbox" data-prop="${i}" checked>
          <span><b>${esc(p.title)}</b><small>${esc(p.detail)}</small></span></label>`).join('')
        : '<p class="import-diag">Sem propostas locais no momento.</p>') +
      `<p class="import-diag" data-ai-status>${esc(aiStatus)}</p>
      <div class="row">
        <button class="btn small ai-cat-btn" data-ai-cat ${aiBusy || !uncategorized ? 'disabled' : ''}>${ico('spark')} Categorizar com IA${state.aiConfigured ? '' : ' (sem chave)'}${uncategorized ? ` · ${uncategorized} sem categoria` : ''}</button>
        ${proposals.length ? '<button class="btn primary small" data-apply>Aplicar selecionadas</button>' : ''}
        <button class="btn small" data-no>Agora não</button>
        ${state.aiConfigured ? '<button class="btn small ghost" data-comment>Comentário do Nico (IA)</button>' : ''}
      </div>`;
    scrollChat();
    card.querySelector('[data-no]').addEventListener('click', () => {
      card.remove(); appendNico('Sem problema — fica como está. Quando quiser, é só pedir de novo.');
    });
    card.querySelector('[data-ai-cat]').addEventListener('click', async () => {
      const targets = state.transactions.filter(t => t.type !== 'transferencia' && t.category === 'Outros');
      if (!targets.length) { aiStatus = 'Nada sem categoria — o Nico não precisa entrar aqui.'; renderCard(); return; }
      if (!state.aiConfigured) {
        aiStatus = 'O Nico ainda não tem chave de IA: toque em Ajustes e cole sua chave gratuita do Groq (começa com gsk_). Depois volta aqui e toca de novo — as propostas locais continuam valendo.';
        renderCard();
        toast('Cole a chave do Groq em Ajustes para categorizar com IA.');
        return;
      }
      aiBusy = true;
      let done = 0, suggested = 0, failed = null;
      const byCategory = new Map();
      try {
        for (let start = 0; start < targets.length; start += 40) {
          const batch = targets.slice(start, start + 40);
          aiStatus = `Nico categorizando com IA… ${done} de ${targets.length} sem categoria.`;
          renderCard();
          const { suggestions } = await api('/api/categorize', { method: 'POST',
            body: JSON.stringify({ items: batch.map(t => ({ description: maskForAI(t.description), type: t.type })) }) });
          for (const [k, cat] of Object.entries(suggestions || {})) {
            const t = batch[Number(k)];
            if (t && cat && cat !== 'Outros') {
              if (!byCategory.has(cat)) byCategory.set(cat, []);
              byCategory.get(cat).push(t);
              suggested++;
            }
          }
          done += batch.length;
        }
      } catch (err) { failed = err; }
      aiBusy = false;
      // sugestões viram propostas revisáveis (checkbox + Aplicar), nada grava sozinho
      for (const [cat, txs] of byCategory) {
        const existing = proposals.find(p => p.kind === 'recategorize' && p.category === cat && p.source === 'ia');
        if (existing) existing.ids = [...new Set([...existing.ids, ...txs.map(t => t.id)])];
        else proposals.push({ kind: 'recategorize', category: cat, source: 'ia', ids: txs.map(t => t.id),
          title: `IA sugere: recategorizar ${txs.length} ${txs.length === 1 ? 'item' : 'itens'} de “Outros” para ${cat}`,
          detail: txs.slice(0, 3).map(t => t.description).join(' · ') + ' · confira antes de aplicar' });
      }
      aiStatus = failed
        ? `${failed.message} ${suggested ? `Antes do erro, ${suggested} sugestões entraram como propostas abaixo.` : 'Nenhuma sugestão foi aplicada.'}`
        : `Nico sugeriu categoria para ${suggested} de ${targets.length}. As sugestões estão nas propostas abaixo — desmarca o que não concordar e toca em Aplicar selecionadas.`;
      renderCard();
      toast(failed ? 'A IA não terminou — vê o aviso no cartão.' : `IA sugeriu ${suggested} de ${targets.length}. Revisa e aplica.`);
    });
    card.querySelector('[data-apply]')?.addEventListener('click', async () => {
      const chosen = $$('[data-prop]', card).filter(c => c.checked).map(c => proposals[Number(c.dataset.prop)]);
      if (!chosen.length) { toast('Seleciona pelo menos uma proposta.'); return; }
      try {
        const r = await api('/api/organize/apply', { method: 'POST', body: JSON.stringify({
          recategorize: chosen.filter(p => p.kind === 'recategorize')
            .map(p => ({ ids: p.ids, category: p.category })),
          limits: chosen.filter(p => p.kind === 'limit')
            .map(p => ({ category: p.category, amount: p.amount })),
        }) });
        const success = `Feito. ${r.recategorized} ${r.recategorized === 1 ? 'item recategorizado' : 'itens recategorizados'} e ${r.limits} ${r.limits === 1 ? 'limite criado' : 'limites criados'}.`;
        card.innerHTML = '<b>' + esc(success) + '</b>';
        await persistChat(null, success);
        await loadState();
        appendNico(success);
      } catch (err) { toast(err.message); }
    });
    card.querySelector('[data-comment]')?.addEventListener('click', async () => {
      const avg = categoryAverages(3);
      const cur = summary(state.month);
      appendNico('Deixa eu olhar o padrão…');
      try {
        const { reply } = await api('/api/chat', { method: 'POST', body: JSON.stringify({
          message: 'Comente em até 3 frases, sem inventar números, meu padrão de gastos. ' +
            'Médias de 3 meses por categoria: ' + JSON.stringify(avg) +
            '. Mês atual: ' + JSON.stringify(cur.porCategoria) + '.', month: state.month }) });
        appendNico(reply);
        await persistChat(null, reply);
      } catch (err) { appendNico(err.message); }
    });
  };
  renderCard();
}
const NICO_HELP_CHIPS = [
  { label: 'Vou receber um dinheiro', value: 'Vou receber um dinheiro e quero organizar' },
  { label: 'Organizar meus gastos', value: 'Organizar meus gastos' },
  { label: 'Meus compromissos', value: 'Quais são meus próximos compromissos?' },
  { label: 'Adiciona uma transferência', value: 'Adiciona uma transferência' },
  { label: 'Cria uma meta', value: 'Cria uma meta' },
  { label: 'Quanto sobra?', value: 'Quanto sobra até o fim do mês?' },
];
async function askAssistant(message) {
  message = String(message || '').trim();
  if (!message) return;
  state.chat.push({ role: 'user', content: message });
  renderChat();
  const t = normText(message);
  // conversa guiada em andamento
  if (nicoFlow) {
    if (/^(cancela|cancelar|para|esquece|deixa pra la)\b/.test(t)) {
      nicoFlow = null;
      const reply = 'Beleza, cancelei — nada foi gravado. O que mais posso fazer?';
      appendNico(reply, contextualHelpChips());
      await persistChat(message, reply);
      return;
    }
    const problem = applySlotAnswer(nicoFlow, message);
    if (problem && typeof problem === 'object') {
      appendNico(problem.reply, problem.chips);
      await persistChat(message, problem.reply);
      return;
    }
    if (problem) {
      const again = askNextSlot();
      appendNico(problem, again ? again.chips : []);
      await persistChat(message, problem);
      return;
    }
    const next = askNextSlot();
    if (next) {
      appendNico(next.reply, next.chips);
      await persistChat(message, next.reply);
    } else {
      const reply = 'Confere aí embaixo e confirma pra eu gravar ';
      appendNico(reply);
      await persistChat(message, reply);
    }
    return;
  }
  // retomar plano salvo de outra sessão
  if (/continuar o plano|continua o plano|meu plano/.test(t) && planDraft) {
    appendNico('Retomando de onde a gente parou — esse é o plano em andamento. Ajusta conversando ou confirma aí:');
    showPlanCard(planDraft);
    await persistChat(message, 'Retomei o plano em andamento para você ajustar ou confirmar.');
    return;
  }
  // ajuste do plano conversando (instantâneo, sem gastar IA)
  const adjusted = adjustPlanFromText(message);
  if (adjusted) {
    appendNico(adjusted.reply);
    await persistChat(message, adjusted.reply);
    return;
  }
  // interação Pierre/Tony (1.4.8), tudo local: memória, agente
  // personalizado, correção por mensagem, várias ações e número exato
  if (await handleMemoryChat(message)) return;
  if (await handleCustomAgentChat(message)) return;
  if (await handleCorrectionChat(message)) return;
  if (await handleMultiActionChat(message)) return;
  if (await handleExactQuestion(message)) return;
  // agentes dentro do chat: status, comandos e sugestão por situação (local)
  if (await handleAgentChat(message)) return;
  const cmd = parseCommand(message);
  const freeTalk = /(e se|simula|o que voce acha|vale a pena|como (eu )?(organizo|faco|devo)|me ajuda a (organizar|planejar|pensar)|nao sei o que fazer|to apertado|estou apertado)/.test(t);
  const goAI = state.aiConfigured && (freeTalk || !cmd || cmd.confidence !== 'alta' ||
    (planDraft && message.length > 25));
  if (!goAI) {
    if (cmd?.action === 'organize') {
      await persistChat(message, 'Olhei seus meses anteriores e preparei propostas para você revisar.');
      showOrganize();
      return;
    }
    if (cmd?.flow) {
      const result = startFlow(cmd.flow[0], cmd.flow[1]);
      appendNico(result.reply, result.chips || []);
      await persistChat(message, result.reply);
      return;
    }
    const analysis = localAnalysis(message);
    if (analysis) {
      appendNico(analysis, contextualHelpChips().slice(0, 2));
      await persistChat(message, analysis);
      return;
    }
    if (!state.aiConfigured) {
      const reply = 'Sou o Nico  Sem a chave da IA eu ainda faço bastante coisa conversando: ' +
        '“gastei 18 no lanche”, “vou receber 200 do pé de meia dia 5 e quero organizar” (monto o plano de divisão), ' +
        '“tenho que pagar 80 do curso dia 10”, “cria uma meta de 500 pro notebook”, “organizar meus gastos”. ' +
        'Pra conversa totalmente livre — opinar, simular, montar plano do teu jeito — cola tua chave gratuita do Groq em Ajustes.';
      appendNico(reply, contextualHelpChips());
      await persistChat(message, reply);
      return;
    }
  }
  // conversa livre: Groq como cérebro, ações validadas pelo app
  const typing = document.createElement('div');
  typing.className = 'chat-row';
  typing.innerHTML = `<span class="chat-avatar" aria-hidden="true">${nicoSvg('think')}</span>`
    + '<div class="chat-msg assistant typing"><span class="typing-dots" aria-label="Nico pensando"><i></i><i></i><i></i></span></div>';
  $('#chatLog').appendChild(typing); scrollChat();
  try {
    const { reply, actions, chips } = await api('/api/chat',
      { method: 'POST', body: JSON.stringify({ message, month: state.month }) });
    typing.remove();
    const chipObjs = (chips || []).map(c => ({ label: c, value: c }));
    appendNico(reply, chipObjs);
    await persistChat(message, reply);
    if (actions && actions.length) showActionsCard(actions);
  } catch (err) {
    typing.remove();
    // IA fora do ar: se a frase tinha um comando local por trás, ele assume
    if (cmd?.flow) {
      appendNico(err.message + ' Mas peguei a ideia — vamos pelo caminho local:');
      const result = startFlow(cmd.flow[0], cmd.flow[1]);
      appendNico(result.reply, result.chips || []);
      await persistChat(message, err.message);
      return;
    }
    const analysis = localAnalysis(message);
    appendNico(analysis ? err.message + '\n' + analysis : err.message, contextualHelpChips());
    await persistChat(message, err.message);
  }
}

/* ---------- inicialização ---------- */
/* ---------- ditado por voz para o Nico (1.4.2) ----------
   Falar em vez de digitar: o texto transcrito entra no campo EDITÁVEL
   para revisar — nunca envia sozinho. Caminhos: reconhecedor do aparelho
   (Android nativo / Web Speech no navegador) ou gravação curta transcrita
   pelo Groq Whisper (aí o áudio sai do aparelho, com aviso nas Ajustes). */
const VOICE_MODE_KEY = 'pf_voice_mode';
const VOICE_MAX_MS = 120000; // teto de 2 min por ditado
const voiceMode = () => {
  const m = localStorage.getItem(VOICE_MODE_KEY);
  return ['auto', 'device', 'groq'].includes(m) ? m : 'auto';
};
/* pontuação/caixa leves — não reescreve o que ele disse (nomes/valores intactos) */
function normalizeTranscript(text, hasBase) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t.replace(/\s+([,.!?;:])/g, '$1');
  if (!hasBase) t = t.charAt(0).toUpperCase() + t.slice(1);
  if (t.split(' ').length >= 4 && !/[.!?…]$/.test(t)) t += '.';
  return t;
}
function joinDictation(base, addition) {
  const b = String(base || '').trimEnd();
  const a = String(addition || '').trim();
  if (!b) return a;
  if (!a) return b;
  return b + ' ' + a;
}
/* decide o caminho do ditado; reason explica quando não dá */
function pickVoicePath(o) {
  const groq = o.canRecord
    ? (o.aiConfigured ? { path: 'groq-record' } : { path: 'none', reason: 'no-key' })
    : { path: 'none', reason: 'no-record' };
  const device = o.isAndroid
    ? (o.nativeAvailable ? { path: 'native' } : { path: 'none', reason: 'no-native' })
    : (o.webSpeech ? { path: 'webspeech' } : { path: 'none', reason: 'no-webspeech' });
  if (o.mode === 'groq') return groq;
  if (o.mode === 'device') return device;
  if (o.preferGroq && groq.path !== 'none') return groq;
  if (device.path !== 'none') return device;
  if (groq.path !== 'none') return groq;
  return { path: 'none', reason: groq.reason === 'no-key' ? 'no-service-no-key' : device.reason };
}
function voiceErrorText(code, isAndroid) {
  const map = {
    'permission-denied': 'Sem permissão do microfone não consigo ouvir. Libera o microfone nas configurações do aparelho e toca de novo — o resto do app segue normal.',
    'no-service': 'Este aparelho não tem serviço de reconhecimento de voz.',
    'no-service-no-key': 'Este aparelho não tem serviço de reconhecimento de voz. Cola tua chave gratuita do Groq em Ajustes que eu transcrevo por lá.',
    'no-native': 'Este aparelho não tem serviço de reconhecimento de voz.',
    'no-webspeech': 'Este navegador não reconhece voz. Tenta no Chrome ou usa o modo Groq nos Ajustes.',
    'no-record': 'Não consegui acessar o microfone para gravar neste aparelho/navegador.',
    'no-key': isAndroid
      ? 'Para transcrever com o Groq, cola tua chave gratuita em Ajustes primeiro.'
      : 'Para transcrever com o Groq, o servidor precisa da GROQ_API_KEY configurada.',
    'network': 'O reconhecedor de voz precisa de internet e não conseguiu conectar.',
    'no-match': 'Não entendi o que você falou. Toca no microfone e tenta de novo, mais perto do celular.',
    'timeout': 'Não ouvi nada. Toca no microfone e fala logo em seguida.',
    'audio': 'Problema ao captar o áudio do microfone.',
    'busy': 'O reconhecedor de voz está ocupado agora. Espera um instante e tenta de novo.',
    'server': 'O serviço de reconhecimento falhou agora.',
    'background': 'Ditado cancelado porque o app saiu da tela.',
    'start-timeout': 'O microfone demorou para começar. Tenta de novo.',
  };
  return map[code] || 'Não consegui transcrever agora. Tenta de novo.';
}
function transcribeErrorText(e) {
  if (!e) return 'Não consegui transcrever agora. Tenta de novo.';
  if (e.code === 'NO_KEY') return voiceErrorText('no-key', IS_ANDROID);
  if (e.status === 401 || e.status === 403) return 'A chave do Groq foi recusada na transcrição. Confere a chave em Ajustes.';
  if (e.status === 429) return 'A IA gratuita atingiu o limite por agora. Espera um pouco e tenta de novo.';
  if (e.code === 'NETWORK') return 'Sem conexão para transcrever com o Groq. Confere a internet e tenta de novo.';
  return e.message || 'Não consegui transcrever agora. Tenta de novo.';
}

function initVoice(input, setDictating) {
  const mic = $('#chatMic'), status = $('#voiceStatus'),
    statusText = $('#voiceStatusText'), timerEl = $('#voiceTimer'), cancelBtn = $('#voiceCancel');
  if (!mic || !input || !status) return;
  let phase = 'idle'; // idle | starting | listening | transcribing
  let engine = null, baseText = '', cancelled = false, preferGroqNext = false;
  let startedAt = 0, timerInt = null, startTimeout = null, statusHideTimer = null;
  let recognition = null, webFinal = '', recorder = null, recStream = null, recChunks = [];

  const nativeAvailable = () => Boolean(IS_ANDROID && window.Android
    && Android.voiceAvailable && Android.voiceAvailable() === 'native');
  const canRecord = () => IS_ANDROID
    ? Boolean(window.Android && Android.startGroqRecording)
    : Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const webSpeechCtor = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;

  function showStatus(text, kind = '') {
    clearTimeout(statusHideTimer);
    status.hidden = false;
    status.className = 'voice-status' + (kind ? ' ' + kind : '');
    statusText.textContent = text;
    cancelBtn.hidden = !(phase === 'listening' || phase === 'starting' || phase === 'transcribing');
  }
  function hideStatusLater(ms) {
    clearTimeout(statusHideTimer);
    statusHideTimer = setTimeout(() => { if (phase === 'idle') status.hidden = true; }, ms);
  }
  function setPhase(next) {
    phase = next;
    mic.classList.toggle('listening', next === 'listening' || next === 'starting');
    mic.classList.toggle('transcribing', next === 'transcribing');
    mic.setAttribute('aria-pressed', String(next === 'listening' || next === 'starting'));
    mic.setAttribute('aria-label',
      next === 'listening' || next === 'starting' ? 'Parar ditado'
        : next === 'transcribing' ? 'Transcrevendo áudio'
          : 'Ditar mensagem por voz');
    if (next === 'idle') { timerEl.textContent = ''; setDictating(false); }
  }
  function startTimer() {
    startedAt = Date.now();
    clearInterval(timerInt);
    const tick = () => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      timerEl.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (Date.now() - startedAt >= VOICE_MAX_MS && phase === 'listening') {
        showStatus('Limite de 2 minutos atingido — vou transcrever o que ouvi.', 'transcribing');
        stop();
      }
    };
    tick();
    timerInt = setInterval(tick, 250);
  }
  function stopTimer() { clearInterval(timerInt); timerInt = null; clearTimeout(startTimeout); }
  function restoreBase() { input.value = baseText; input.dispatchEvent(new Event('input', { bubbles: true })); }
  function finishIdle() { stopTimer(); engine = null; setPhase('idle'); }
  function fail(code) {
    if (cancelled) return;
    restoreBase();
    let msg = voiceErrorText(code, IS_ANDROID);
    // falha dura do reconhecedor do aparelho: próximo toque grava e vai de Groq
    if (engine === 'native' && ['network', 'server', 'busy', 'audio', 'no-service'].includes(code)
        && state.aiConfigured && canRecord()) {
      preferGroqNext = true;
      msg += ' Toca no microfone de novo que eu gravo e transcrevo com o Groq.';
    }
    finishIdle();
    showStatus(msg, 'error');
    cancelBtn.hidden = true;
    hideStatusLater(9000);
  }
  function finishWithText(raw) {
    if (cancelled) return;
    const text = normalizeTranscript(raw, baseText.trim().length > 0);
    if (!text) { fail('no-match'); return; }
    input.value = joinDictation(baseText, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    finishIdle();
    showStatus('Confere o texto e toca em enviar — não mando nada sozinho.', 'done');
    cancelBtn.hidden = true;
    hideStatusLater(6000);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  async function transcribeAndFinish(blob) {
    if (cancelled) return;
    setPhase('transcribing');
    showStatus('Transcrevendo com o Groq…', 'transcribing');
    try {
      const text = await transcribeBlob(blob);
      if (!cancelled) finishWithText(text);
    } catch (e) {
      if (cancelled) return;
      restoreBase();
      finishIdle();
      showStatus(transcribeErrorText(e), 'error');
      cancelBtn.hidden = true;
      hideStatusLater(9000);
    }
  }
  function onListening() {
    if (phase !== 'starting') return;
    setPhase('listening');
    startTimer();
    showStatus(engine === 'groq-record'
      ? 'Gravando… toca para parar e transcrever.'
      : 'Ouvindo… toca no microfone para parar.');
  }
  function stop() {
    if (phase === 'starting') { cancel(); return; }
    if (phase !== 'listening') return;
    stopTimer();
    if (engine === 'native') {
      setPhase('transcribing');
      showStatus('Transcrevendo…', 'transcribing');
      try { Android.stopVoice(); } catch (e) { fail('audio'); }
    } else if (engine === 'webspeech') {
      setPhase('transcribing');
      showStatus('Transcrevendo…', 'transcribing');
      try { recognition && recognition.stop(); } catch (e) { finishWithText(webFinal); }
    } else if (engine === 'groq-record') {
      setPhase('transcribing');
      showStatus('Transcrevendo com o Groq…', 'transcribing');
      if (IS_ANDROID) { try { Android.stopGroqRecording(); } catch (e) { fail('audio'); } }
      else if (recorder && recorder.state !== 'inactive') recorder.stop();
    }
  }
  function cancel() {
    if (phase === 'idle') return;
    cancelled = true;
    stopTimer();
    try {
      if (engine === 'native') Android.cancelVoice();
      else if (engine === 'groq-record' && IS_ANDROID) Android.cancelGroqRecording();
      else if (engine === 'webspeech' && recognition) recognition.abort();
      else if (engine === 'groq-record' && recorder && recorder.state !== 'inactive') recorder.stop();
    } catch (e) { /* já parou */ }
    if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
    restoreBase();
    finishIdle();
    showStatus('Ditado cancelado — nada foi inserido.', 'done');
    cancelBtn.hidden = true;
    hideStatusLater(4000);
  }
  async function startWebRecording() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      fail(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
        ? 'permission-denied' : 'no-record');
      return;
    }
    if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
    recStream = stream; recChunks = [];
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
      .find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
    recorder.onstop = () => {
      const type = recorder.mimeType || mime || 'audio/webm';
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      if (cancelled) return;
      const blob = new Blob(recChunks, { type });
      recChunks = [];
      if (!blob.size) { fail('no-match'); return; }
      transcribeAndFinish(blob);
    };
    recorder.start(250);
    onListening();
  }
  function startWebSpeech() {
    const Ctor = webSpeechCtor();
    recognition = new Ctor();
    webFinal = '';
    recognition.lang = 'pt-BR';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = onListening;
    recognition.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) webFinal = joinDictation(webFinal, t);
        else interim = joinDictation(interim, t);
      }
      const partial = joinDictation(webFinal, interim);
      if (partial && !cancelled) {
        input.value = joinDictation(baseText, partial);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };
    recognition.onerror = (e) => {
      if (cancelled || e.error === 'aborted') return;
      const code = { 'not-allowed': 'permission-denied', 'service-not-allowed': 'no-service',
        'no-speech': 'timeout', 'audio-capture': 'audio', network: 'network' }[e.error] || 'server';
      fail(code);
    };
    recognition.onend = () => {
      if (cancelled || phase === 'idle') return;
      if (webFinal.trim()) finishWithText(webFinal);
      else if (phase === 'listening' || phase === 'transcribing') fail('no-match');
    };
    try { recognition.start(); } catch (e) { fail('busy'); }
  }
  function start() {
    const picked = pickVoicePath({
      mode: voiceMode(), isAndroid: IS_ANDROID,
      nativeAvailable: nativeAvailable(), webSpeech: Boolean(webSpeechCtor()),
      canRecord: canRecord(), aiConfigured: state.aiConfigured,
      preferGroq: preferGroqNext,
    });
    if (picked.path === 'none') {
      showStatus(voiceErrorText(picked.reason, IS_ANDROID), 'error');
      cancelBtn.hidden = true;
      hideStatusLater(9000);
      return;
    }
    engine = picked.path;
    baseText = input.value;
    cancelled = false;
    setDictating(true);
    setPhase('starting');
    const needsMicPerm = IS_ANDROID && window.Android && Android.micPermission
      && Android.micPermission() !== 'granted';
    showStatus(needsMicPerm
      ? 'O Android vai pedir permissão do microfone — é só para ouvir teu ditado para o Nico.'
      : engine === 'groq-record'
        ? 'Preparando o microfone… o áudio vai ao Groq para transcrever.'
        : 'Preparando o microfone…');
    clearTimeout(startTimeout);
    startTimeout = setTimeout(() => { if (phase === 'starting') { cancel(); cancelled = false; showStatus(voiceErrorText('start-timeout', IS_ANDROID), 'error'); cancelBtn.hidden = true; hideStatusLater(9000); } }, 20000);
    if (engine === 'native') {
      try { Android.startVoice(); } catch (e) { fail('no-service'); }
    } else if (engine === 'webspeech') startWebSpeech();
    else if (IS_ANDROID) {
      try { Android.startGroqRecording(); } catch (e) { fail('no-record'); }
    } else startWebRecording();
  }
  /* eventos da ponte nativa Android */
  window.__voiceEvent = (type, payload) => {
    if (type === 'ready' || type === 'recording') { onListening(); return; }
    if (cancelled) return;
    if (type === 'partial') {
      if (payload) {
        input.value = joinDictation(baseText, payload);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } else if (type === 'final') finishWithText(payload || '');
    else if (type === 'error') fail(payload || 'server');
  };
  window.__voiceAudio = (base64, mime) => {
    if (cancelled) return;
    try {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      transcribeAndFinish(new Blob([bytes], { type: mime || 'audio/mp4' }));
    } catch (e) { fail('audio'); }
  };
  mic.addEventListener('click', () => {
    if (phase === 'idle') start();
    else if (phase === 'listening' || phase === 'starting') stop();
    /* transcrevendo: espera (ou cancela no botão Cancelar) */
  });
  cancelBtn.addEventListener('click', cancel);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase === 'listening') {
      const was = engine;
      cancel();
      if (was) { showStatus(voiceErrorText('background', IS_ANDROID), 'error'); cancelBtn.hidden = true; }
    }
  });
}

function initControls() {
  controls.period = segmented($('#periodFilter'), [
    { value: '6', label: '6 meses' }, { value: '12', label: '12 meses' }, { value: 'tudo', label: 'Tudo' },
  ], state.period, (v) => { state.period = v; renderChart(); });
  controls.metric = segmented($('#metricFilter'), [
    { value: 'entradas', label: 'Entradas' }, { value: 'gastos', label: 'Gastos' }, { value: 'sobra', label: 'Sobra' },
  ], state.metric, (v) => { state.metric = v; renderChart(); });
  controls.type = segmented($('#typeFilter'), [
    { value: 'tudo', label: 'Tudo' }, { value: 'gastos', label: 'Gastos' },
    { value: 'entradas', label: 'Entradas' }, { value: 'transferencia', label: 'Transferências' },
  ], 'tudo', (v) => { state.typeFilter = v === 'gastos' ? 'gasto' : v === 'entradas' ? 'entrada' : v; state.txLimit = 80; renderMovements(); });
  controls.category = categoryDropdown($('#categoryDropdown'), state.categoryFilter,
    (cat) => { state.categoryFilter = cat; state.txLimit = 80; renderMovements(); });
  $('#prevMonth').addEventListener('click', () => { state.month = addMonths(state.month, -1); state.selectedDay = null; renderAll(); });
  $('#nextMonth').addEventListener('click', () => { state.month = addMonths(state.month, 1); state.selectedDay = null; renderAll(); });
  let searchTimer;
  $('#searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.search = e.target.value.toLowerCase(); state.txLimit = 80; renderMovements(); }, 180);
  });
  $('#newAccountBtn').addEventListener('click', () => accountModal());
  $('#newGoalBtn')?.addEventListener('click', () => goalModal());
  $('#newCommitBtn')?.addEventListener('click', () => commitmentModal());
  $('#newLimitBtn')?.addEventListener('click', () => limitModal());
  $('#settingsBtn')?.addEventListener('click', settingsModal);
  $('#newTxBtn').addEventListener('click', () => txModal());
  $('#importBtn').addEventListener('click', importModal);
  /* sugestões pré-definidas: fileira rolável; some ao focar/digitar,
     volta ao limpar+desfocar ou após enviar. Chips de resposta do fluxo
     (.nico-chips, dentro da conversa) não são afetados. */
  const suggWrap = $('#suggestionsWrap'), suggRow = $('#chatSuggestions'), chatInput = $('#chatInput');
  let suggReturnAfterSend = false;
  let dictating = false;
  let suggFadesRaf = null;
  function updateSuggFades() {
    if (!suggRow || suggFadesRaf) return;
    suggFadesRaf = requestAnimationFrame(() => {
      suggFadesRaf = null;
      const max = suggRow.scrollWidth - suggRow.clientWidth;
      suggRow.classList.toggle('fade-l', suggRow.scrollLeft > 4);
      suggRow.classList.toggle('fade-r', max > 4 && suggRow.scrollLeft < max - 4);
    });
  }
  function updateSuggVisibility() {
    if (!suggWrap || !chatInput) return;
    const hide = dictating || (!suggReturnAfterSend &&
      (document.activeElement === chatInput || chatInput.value.trim().length > 0));
    suggWrap.classList.toggle('collapsed', hide);
    suggWrap.setAttribute('aria-hidden', hide ? 'true' : 'false');
    if (!hide) requestAnimationFrame(updateSuggFades);
  }
  chatInput?.addEventListener('focus', updateSuggVisibility);
  chatInput?.addEventListener('blur', () => { suggReturnAfterSend = false; updateSuggVisibility(); });
  chatInput?.addEventListener('input', () => { suggReturnAfterSend = false; updateSuggVisibility(); });
  suggRow?.addEventListener('scroll', updateSuggFades, { passive: true });
  addEventListener('resize', updateSuggFades);
  requestAnimationFrame(updateSuggFades);
  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = chatInput.value.trim(); if (!v) return;
    chatInput.value = '';
    suggReturnAfterSend = true; updateSuggVisibility();
    askAssistant(v);
  });
  $('#chatSuggestions')?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ask]');
    if (b) askAssistant(b.dataset.ask);
  });
  initVoice(chatInput, (active) => { dictating = active; updateSuggVisibility(); });
  /* indicador Liquid Glass da navegação: mola + stretch na direção do movimento */
  const rail = $('.rail'), railInd = $('.rail-indicator');
  let railPos = null, railVel = { x: 0, y: 0 }, railRaf = null, railTarget = null;
  function placeRailIndicator(animate = true) {
    const btn = $('.rail-btn.active');
    if (!btn || !railInd) return;
    const x = btn.offsetLeft, y = btn.offsetTop, w = btn.offsetWidth, h = btn.offsetHeight;
    if (!w || !h) return; // layout ainda não pronto (ex.: login escondido)
    rail.classList.add('has-indicator');
    railInd.style.width = w + 'px'; railInd.style.height = h + 'px';
    railTarget = { x, y };
    if (railPos === null || !animate || reducedMotion) {
      cancelAnimationFrame(railRaf); railRaf = null;
      railPos = { x, y }; railVel = { x: 0, y: 0 };
      railInd.style.transform = `translate(${x}px, ${y}px)`;
      railInd.classList.remove('animating');
      return;
    }
    if (railRaf) return; // já animando: só o alvo mudou, parte da posição atual
    railInd.classList.add('animating');
    let last = performance.now();
    const step = (now) => {
      let dt = Math.min(0.05, (now - last) / 1000); last = now;
      const tx = railTarget.x, ty = railTarget.y;
      // substeps: mola estável mesmo com frame perdido (sem teleporte)
      while (dt > 0) {
        const s = Math.min(dt, 1 / 240); dt -= s;
        railVel.x += (-380 * (railPos.x - tx) - 33 * railVel.x) * s;
        railVel.y += (-380 * (railPos.y - ty) - 33 * railVel.y) * s;
        railPos.x += railVel.x * s;
        railPos.y += railVel.y * s;
      }
      // líquido contido: estica no máx. 12% na direção do movimento e
      // achata um pouco no outro eixo — antes eram 35% e parecia um salto
      const sx = 1 + Math.min(.12, Math.abs(railVel.x) * 0.00008);
      const sy = 1 + Math.min(.12, Math.abs(railVel.y) * 0.00008) - (sx - 1) * .35;
      railInd.style.transform =
        `translate(${railPos.x}px, ${railPos.y}px) scale(${sx}, ${sy})`;
      if (Math.abs(railPos.x - tx) > .3 || Math.abs(railPos.y - ty) > .3 ||
          Math.abs(railVel.x) > 3 || Math.abs(railVel.y) > 3) {
        railRaf = requestAnimationFrame(step);
      } else {
        railRaf = null;
        railPos = { x: tx, y: ty }; railVel = { x: 0, y: 0 };
        railInd.style.transform = `translate(${tx}px, ${ty}px)`;
        railInd.classList.remove('animating');
      }
    };
    railRaf = requestAnimationFrame(step);
  }
  controls.rail = { refresh: () => placeRailIndicator(!!railRaf) };
  /* entrada em cascata roda uma vez: voltar da aba do Nico não reinicia
     (display:none -> grid reiniciaria as animações dos cards) */
  setTimeout(() => document.body.classList.add('revealed'), 1000);
  /* brilho da barra selecionada só anima com o gráfico na tela */
  const chartCard = $('#barChart')?.closest('.card') || $('#barChart');
  if (chartCard && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) =>
      document.body.classList.toggle('chart-inview', e.isIntersecting)).observe(chartCard);
  } else document.body.classList.add('chart-inview');
  requestAnimationFrame(() => placeRailIndicator(false));
  /* navegação: Nico tem aba exclusiva em tela cheia; as outras abas
     mostram a home e rolam até a seção. */
  let currentSection = 'overview', previousSection = 'overview';
  function goToSection(id) {
    if (appLocked) { pendingSectionAfterUnlock = id; return; }
    const agentsDeepLink = id === 'assistant-agentes';
    const target = agentsDeepLink ? 'assistant'
      : ['overview', 'assistant', 'accounts', 'goals', 'movements'].includes(id) ? id : 'overview';
    if (target !== currentSection && currentSection !== 'assistant') previousSection = currentSection;
    if (target === 'assistant' && currentSection !== 'assistant') previousSection = currentSection;
    currentSection = target;
    const nico = target === 'assistant';
    $('#homeView').hidden = nico;
    $('#assistant').hidden = !nico;
    document.body.classList.toggle('nico-open', nico);
    $$('.rail-btn[data-go]').forEach(x => {
      const on = x.dataset.go === target;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    placeRailIndicator(true);
    if (nico) {
      requestAnimationFrame(async () => {
        // direto na conversa: briefing do dia (1x) e achado de agente no chat
        renderSuggestionChips();
        await maybeDailyBriefing();
        await presentPendingAgentChat();
        if (agentsDeepLink) await handleAgentChat('Como tão os agentes?');
        scrollChat();
        updateSuggFades();
      });
    } else if (target !== 'overview') {
      document.getElementById(target)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    } else {
      scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }
  window.__goToSection = goToSection;
  /* botão voltar do Android: modal/dropdown primeiro; na aba do Nico,
     volta para a aba anterior antes de sair do app */
  window.__handleBack = () => {
    if (appLocked) return true; // tela de bloqueio: voltar não mostra nada atrás
    if (window.__closeModalIfOpen && window.__closeModalIfOpen()) return true;
    if (currentSection === 'assistant') { goToSection(previousSection || 'overview'); return true; }
    return false;
  };
  $$('.rail-btn[data-go]').forEach(b => b.addEventListener('click', () => {
    b.classList.remove('rail-bounce'); void b.offsetWidth; b.classList.add('rail-bounce');
    goToSection(b.dataset.go);
  }));
  $('#fabBtn')?.addEventListener('click', () => txModal());
  $('#logoutBtn').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.reload(); });
  $('#exportBtn').addEventListener('click', () => { location.href = '/api/export'; });
  $('#restoreInput').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (!confirm('Restaurar o backup substitui os dados atuais. Continuar?')) return;
    try {
      const data = JSON.parse(await file.text());
      await api('/api/import-backup', { method: 'POST', body: JSON.stringify(data) });
      toast('Backup restaurado.'); await loadState();
    } catch (err) { toast(err.message || 'Arquivo inválido.'); }
  });
  let resizeTimer = null, lastInnerW = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === lastInnerW) return; // teclado/altura: não reposiciona nada
    lastInnerW = innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => Object.values(controls).forEach(c => c.refresh?.()), 120);
  });
}
let deferredInstall = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt(); await deferredInstall.userChoice;
  deferredInstall = null; $('#installBtn').hidden = true;
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

(async function boot() {
  const startApp = async () => {
    await loadState();
    $('#app').hidden = false;
    initControls(); renderAll();
    bootLoaded = true;
    await checkPwaSharedFile();
    processPendingAfterUnlock();
  };
  window.__afterUnlockBoot = async () => {
    try {
      await startApp();
    } catch (e) {
      $('#loginScreen').hidden = false;
      if (e.data && e.data.configured === false)
        $('#loginError').textContent = 'Servidor sem APP_PASSWORD configurada. Defina a variável e reinicie (veja o README).';
      $('#loginForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await api('/api/login', { method: 'POST', body: JSON.stringify({ password: $('#loginPassword').value }) });
          $('#loginScreen').hidden = true;
          await startApp();
        } catch (err) { $('#loginError').textContent = err.message; }
      });
    }
  };
  initLock(); // trava PIN local: só carrega dados depois de desbloquear
  if (!appLocked) window.__afterUnlockBoot();
})();
