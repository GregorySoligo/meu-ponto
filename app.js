'use strict';
/* Meu Ponto — PWA pessoal, dados somente no aparelho (localStorage). */
const TARGET = 8 * 60 + 24;          // 8h24 por dia
const WEEK_TARGET = 42 * 60;          // 42h por semana
const KINDS = ['entrada', 'almoco_saida', 'almoco_volta', 'saida'];
const KIND_LABEL = {
  entrada: 'Entrada', almoco_saida: 'Saída pro intervalo',
  almoco_volta: 'Volta do intervalo', saida: 'Saída'
};
const NEXT_LABEL = {
  entrada: 'Registrar entrada', almoco_saida: 'Registrar saída para intervalo',
  almoco_volta: 'Registrar retorno', saida: 'Registrar saída final'
};

/* ---------- núcleo de cálculo (testável) ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function fmtClock(min) {
  if (min == null || isNaN(min)) return '--:--';
  min = ((Math.round(min) % 1440) + 1440) % 1440;
  return pad(Math.floor(min / 60)) + ':' + pad(min % 60);
}
function fmtDur(min) {
  const sign = min < 0 ? '-' : '';
  min = Math.abs(Math.round(min));
  return sign + Math.floor(min / 60) + 'h' + pad(min % 60);
}
function fmtSigned(min) { return (min > 0 ? '+' : '') + fmtDur(min); }
function dateKey(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function isWeekendKey(key) {
  const day = parseDateKey(key).getDay();
  return day === 0 || day === 6;
}
function dayMap(punches, key) {
  const map = {};
  for (const p of punches) if (p.date === key) map[p.kind] = p.minutes;
  return map;
}
/* Minutos trabalhados no dia; nowMin só conta se for hoje. */
function workedMinutes(day, nowMin) {
  let total = 0;
  if (day.entrada != null) {
    const morningEnd = day.almoco_saida != null ? day.almoco_saida
      : day.saida != null ? day.saida
      : (nowMin != null ? nowMin : day.entrada);
    total += Math.max(0, morningEnd - day.entrada);
  }
  if (day.almoco_volta != null) {
    const end = day.saida != null ? day.saida
      : (nowMin != null ? nowMin : day.almoco_volta);
    total += Math.max(0, end - day.almoco_volta);
  }
  return total;
}
function breakMinutesReal(day, settings, nowMin) {
  if (day.almoco_saida != null && day.almoco_volta != null)
    return day.almoco_volta - day.almoco_saida;
  if (day.almoco_saida != null && nowMin != null)
    return Math.max(settings.breakMinutes, nowMin - day.almoco_saida);
  return settings.breakMinutes;
}
function predictedExit(day, settings, nowMin) {
  if (day.entrada == null) return null;
  if (day.saida != null) return day.saida;
  return day.entrada + TARGET + breakMinutesReal(day, settings, nowMin);
}
function returnDue(day, settings) {
  return day.almoco_saida != null ? day.almoco_saida + settings.breakMinutes : null;
}
/* Estado do intervalo para o card de acompanhamento.
   nowMin pode passar de 1440 quando o intervalo cruza a meia-noite
   (quem chama soma 1440 se o relógio já virou o dia). */
function breakStatus(day, settings, nowMin) {
  const configured = settings.breakMinutes;
  if (day.almoco_saida == null)
    return { phase: 'before', configured };
  const due = returnDue(day, settings);
  if (day.almoco_volta != null) {
    const realized = day.almoco_volta - day.almoco_saida;
    return { phase: 'done', configured, start: day.almoco_saida, due,
      realized, diff: realized - configured };
  }
  const elapsed = Math.max(0, nowMin - day.almoco_saida);
  const remaining = due - nowMin;
  return { phase: remaining >= 0 ? 'running' : 'overdue', configured,
    start: day.almoco_saida, due, elapsed,
    remaining: Math.max(0, remaining), overdue: Math.max(0, -remaining),
    pct: configured > 0 ? Math.min(100, elapsed / configured * 100) : 100 };
}
function isComplete(day) { return day.entrada != null && day.saida != null; }
function dayBalance(key, day) {
  if (!isComplete(day)) return 0;
  const worked = workedMinutes(day, null);
  return isWeekendKey(key) ? worked : worked - TARGET;
}
function bankMinutes(punches) {
  const dates = [...new Set(punches.map(p => p.date))];
  return dates.reduce((sum, key) => sum + dayBalance(key, dayMap(punches, key)), 0);
}
function nextKind(day) {
  for (const k of KINDS) if (day[k] == null) return k;
  return null;
}
function mondayOf(d) {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - offset);
  return copy;
}
function weekDays(punches, today, nowMin) {
  const monday = mondayOf(today);
  const labels = ['seg', 'ter', 'qua', 'qui', 'sex'];
  return labels.map((label, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const key = dateKey(d);
    const isToday = key === dateKey(today);
    return { label, key, isToday,
      worked: workedMinutes(dayMap(punches, key), isToday ? nowMin : null) };
  });
}
/* Alerta de toque faltando; retorna {alert, text}. */
function statusFor(punches, settings, today, nowMin) {
  const todayKey = dateKey(today);
  const day = dayMap(punches, todayKey);
  // dia anterior incompleto
  const prev = new Date(today); prev.setDate(today.getDate() - 1);
  while (isWeekendKey(dateKey(prev))) prev.setDate(prev.getDate() - 1);
  const prevDay = dayMap(punches, dateKey(prev));
  if (prevDay.entrada != null && prevDay.saida == null && dateKey(prev) !== todayKey) {
    const label = prev.toLocaleDateString('pt-BR', { weekday: 'long' });
    return { alert: true, text: 'Faltou bater o ponto: saída de ' + label };
  }
  const weekend = isWeekendKey(todayKey);
  if (day.almoco_saida != null && day.almoco_volta == null) {
    const due = returnDue(day, settings);
    if (nowMin > due)
      return { alert: true, text: 'Faltou bater o ponto: volta do intervalo (' +
        (nowMin - due) + ' min atrasado)' };
    return { alert: false, text: 'No intervalo · volta às ' + fmtClock(due) };
  }
  if (!weekend && day.entrada == null && nowMin > settings.normalStartMinutes + 15)
    return { alert: true, text: 'Faltou bater o ponto: entrada de hoje' };
  const exit = predictedExit(day, settings, nowMin);
  if (day.entrada != null && day.saida == null && exit != null && nowMin > exit + 30)
    return { alert: true, text: 'Faltou bater o ponto: saída (prevista ' + fmtClock(exit) + ')' };
  if (weekend && day.entrada == null)
    return { alert: false, text: 'Fim de semana · sem alerta' };
  const next = nextKind(day);
  if (!next) return { alert: false, text: 'Dia fechado · saldo ' +
    fmtSigned(dayBalance(todayKey, day)) };
  return { alert: false, text: 'Ponto em dia · próximo toque: ' +
    KIND_LABEL[next].toLowerCase() };
}

const Core = { TARGET, WEEK_TARGET, KINDS, fmtClock, fmtDur, fmtSigned, dateKey,
  parseDateKey, isWeekendKey, dayMap, workedMinutes, breakMinutesReal,
  predictedExit, returnDue, breakStatus, isComplete, dayBalance, bankMinutes, nextKind,
  weekDays, statusFor };
if (typeof module !== 'undefined' && module.exports) module.exports = Core;

/* ---------- interface (só no navegador) ---------- */
if (typeof document !== 'undefined') {
  const STORAGE_KEY = 'meu-ponto-v1';
  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { punches: parsed.punches || [],
          settings: Object.assign({ breakMinutes: 90, normalStartMinutes: 480 },
            parsed.settings || {}) };
      }
    } catch (e) { /* começa vazio */ }
    return { punches: [], settings: { breakMinutes: 90, normalStartMinutes: 480 } };
  }
  function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 4200);
  }
  function mergeImport(data) {
    const incoming = Array.isArray(data) ? data : (data.punches || []);
    let added = 0;
    for (const p of incoming) {
      if (!p || !p.date || !KINDS.includes(p.kind) || typeof p.minutes !== 'number') continue;
      const exists = state.punches.some(x => x.date === p.date && x.kind === p.kind);
      if (!exists) { state.punches.push({ date: p.date, kind: p.kind, minutes: p.minutes }); added++; }
    }
    if (data && data.settings) state.settings = Object.assign(state.settings, data.settings);
    state.punches.sort((a, b) => a.date.localeCompare(b.date) ||
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    save();
    return added;
  }
  function importFromHash() {
    if (!location.hash.startsWith('#import=')) return;
    try {
      const b64 = decodeURIComponent(location.hash.slice('#import='.length));
      const json = decodeURIComponent(escape(atob(b64)));
      const added = mergeImport(JSON.parse(json));
      history.replaceState(null, '', location.pathname + location.search);
      toast('Registros importados: ' + added + ' toque(s). Bem-vindo ao Meu Ponto!');
    } catch (e) {
      history.replaceState(null, '', location.pathname + location.search);
      toast('Não consegui importar os registros do link.');
    }
  }

  const $ = id => document.getElementById(id);
  let frame = 0, frameTimer = null;
  function showFrame(n) {
    frame = n;
    $('frameExit').hidden = n !== 0;
    $('frameWeek').hidden = n !== 1;
    $('dot0').classList.toggle('active', n === 0);
    $('dot1').classList.toggle('active', n === 1);
  }
  function restartFrameTimer() {
    clearInterval(frameTimer);
    frameTimer = setInterval(() => showFrame(1 - frame), 5000);
  }
  $('dot0').addEventListener('click', () => { showFrame(0); restartFrameTimer(); });
  $('dot1').addEventListener('click', () => { showFrame(1); restartFrameTimer(); });

  function render() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayKey = dateKey(now);
    const day = dayMap(state.punches, todayKey);
    const worked = workedMinutes(day, nowMin);
    const remain = TARGET - worked;
    const exit = predictedExit(day, state.settings, nowMin);

    const hour = now.getHours();
    $('greeting').textContent = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
    $('todayLabel').textContent = now.toLocaleDateString('pt-BR',
      { weekday: 'long', day: 'numeric', month: 'long' });

    // anel
    $('ringTime').textContent = fmtDur(worked);
    $('ringRemain').textContent = remain > 0 ? 'faltam ' + fmtDur(remain)
      : 'sobrou ' + fmtDur(-remain);
    $('ringFg').style.strokeDashoffset =
      String(377 * (1 - Math.min(1, worked / TARGET)));

    // quadro 1: hora de sair / voltar
    const late = day.entrada != null ? day.entrada - state.settings.normalStartMinutes : 0;
    let f1 = '';
    if (day.entrada == null) {
      f1 = '<p class="label">ENTRADA PREVISTA</p><div class="big">' +
        fmtClock(state.settings.normalStartMinutes) + '</div>' +
        '<p class="label">BATER A SAÍDA ÀS</p><div class="huge">' +
        fmtClock(state.settings.normalStartMinutes + TARGET + state.settings.breakMinutes) +
        '</div><p class="sub">se entrar no horário normal</p>';
    } else if (day.almoco_saida != null && day.almoco_volta == null) {
      const due = returnDue(day, state.settings);
      const left = due - nowMin;
      f1 = '<p class="label">NO INTERVALO DESDE</p><div class="big">' +
        fmtClock(day.almoco_saida) + '</div>' +
        '<p class="label">VOLTAR ÀS (' + fmtDur(state.settings.breakMinutes) + ')</p>' +
        '<div class="huge">' + fmtClock(due) + '</div>' +
        '<p class="sub">' + (left >= 0 ? 'faltam ' + left + ' min de intervalo'
          : (-left) + ' min além do intervalo') + '</p>';
    } else {
      f1 = '<p class="label">ENTRADA</p><div class="big">' + fmtClock(day.entrada) +
        (late > 0 ? ' <span class="late">(' + fmtDur(late) + ' atrasado)</span>' : '') +
        '</div>' +
        (day.almoco_saida != null
          ? '<p class="label">INTERVALO</p><div class="big" style="font-size:26px">' +
            fmtClock(day.almoco_saida) + ' – ' + fmtClock(day.almoco_volta) + '</div>' : '') +
        '<p class="label">' + (day.saida != null ? 'SAÍDA REGISTRADA' : 'BATER A SAÍDA ÀS') +
        '</p><div class="huge">' + fmtClock(exit) + '</div>' +
        '<p class="sub">' + (day.saida != null
          ? 'saldo do dia ' + fmtSigned(dayBalance(todayKey, day))
          : 'pra fechar as 8h24' + (late > 0
            ? ' · sair no horário normal deixa ' + fmtDur(late) + ' faltando no banco' : '')) +
        '</p>';
    }
    $('frameExit').innerHTML = f1;

    // quadro 2: semana
    const week = weekDays(state.punches, now, nowMin);
    const weekTotal = week.reduce((s, d) => s + d.worked, 0);
    const maxBar = 9.5 * 60;
    $('frameWeek').innerHTML =
      '<p class="label">SEMANA · ' + fmtDur(weekTotal) + ' de ' + fmtDur(WEEK_TARGET) + '</p>' +
      '<div class="week-chart"><div class="meta-line" style="bottom:' +
        (TARGET / maxBar * 100) + '%"><span>meta 8h24</span></div>' +
      week.map(d => '<div class="bar-col">' +
        (d.worked ? '<span class="bar-val">' + fmtDur(d.worked) + '</span>' : '') +
        '<div class="bar ' + (d.isToday ? 'today' : d.worked >= TARGET ? 'done' : '') +
        '" style="height:' + Math.max(3, d.worked / maxBar * 100) + '%"></div>' +
        '<span class="bar-day">' + d.label + '</span></div>').join('') +
      '</div><p class="sub">Banco de horas: <strong class="' +
      (bankMinutes(state.punches) >= 0 ? 'pos' : 'neg') + '">' +
      fmtSigned(bankMinutes(state.punches)) + '</strong></p>';

    // status + botão
    const status = statusFor(state.punches, state.settings, now, nowMin);
    $('statusLine').textContent = (status.alert ? '⚠ ' : '✓ ') + status.text;
    $('statusLine').className = 'status ' + (status.alert ? 'alert' : 'ok');
    const next = nextKind(day);
    $('punchBtn').textContent = next ? NEXT_LABEL[next] : 'Dia fechado ✓';
    $('punchBtn').disabled = !next;

    renderBreakCard(now, nowMin, day);
    const bank = bankMinutes(state.punches);
    $('bankTotal').textContent = fmtSigned(bank);
    $('bankTotal').className = bank >= 0 ? 'pos' : 'neg';
    $('bankHint').textContent = bank > 0 ? 'horas sobrando' : bank < 0 ? 'horas faltando' : 'tudo zerado';
    renderMeuDia(now, nowMin, day, worked, remain, exit);
    renderHistory(now);
    $('normalStartInput').value = fmtClock(state.settings.normalStartMinutes);
    $('breakInput').value = state.settings.breakMinutes;
  }

  function renderBreakCard(now, nowMin, day) {
    // intervalo que cruzou a meia-noite: relógio virou, soma um dia
    const adjNow = day.almoco_saida != null && day.almoco_volta == null &&
      nowMin < day.almoco_saida ? nowMin + 1440 : nowMin;
    const b = breakStatus(day, state.settings, adjNow);
    const el = $('breakCard');
    if (b.phase === 'before') {
      el.className = 'break-card view view-hoje';
      el.innerHTML = '<p class="label gold">INTERVALO</p>' +
        '<p class="break-title">Intervalo de ' + fmtDur(b.configured) + ' ainda não começou</p>' +
        '<p class="sub">Quando sair pro intervalo, toque em “Registrar saída para intervalo” ' +
        'e o acompanhamento aparece aqui com a contagem.</p>';
      return;
    }
    if (b.phase === 'done') {
      el.className = 'break-card view view-hoje done';
      el.innerHTML = '<p class="label gold">INTERVALO REALIZADO</p>' +
        '<div class="break-grid">' +
        '<div><span class="label">INÍCIO</span><strong>' + fmtClock(b.start) + '</strong></div>' +
        '<div><span class="label">RETORNO</span><strong>' + fmtClock(day.almoco_volta) + '</strong></div>' +
        '<div><span class="label">DURAÇÃO</span><strong>' + fmtDur(b.realized) + '</strong></div>' +
        '<div><span class="label">CONFIGURADO</span><strong>' + fmtDur(b.configured) + '</strong></div></div>' +
        '<p class="sub">' + (b.diff > 0 ? fmtDur(b.diff) + ' além do configurado — a saída prevista já foi recalculada.'
          : b.diff < 0 ? fmtDur(-b.diff) + ' a menos que o configurado. Bom retorno!'
          : 'Certinho no tempo configurado ✓') + '</p>';
      return;
    }
    const overdue = b.phase === 'overdue';
    el.className = 'break-card view view-hoje ' + (overdue ? 'overdue' : 'running');
    el.innerHTML = '<p class="label gold">INTERVALO EM ANDAMENTO</p>' +
      '<div class="break-progress"><div style="width:' + b.pct + '%"></div></div>' +
      '<div class="break-grid">' +
      '<div><span class="label">INÍCIO</span><strong>' + fmtClock(b.start) + '</strong></div>' +
      '<div><span class="label">JÁ TRANSCORRIDO</span><strong>' + fmtDur(b.elapsed) + '</strong></div>' +
      '<div><span class="label">' + (overdue ? 'TEMPO EXCEDIDO' : 'TEMPO RESTANTE') + '</span>' +
      '<strong class="' + (overdue ? 'neg' : 'pos') + '">' +
      fmtDur(overdue ? b.overdue : b.remaining) + '</strong></div>' +
      '<div><span class="label">RETORNO PREVISTO</span><strong>' + fmtClock(b.due) + '</strong></div></div>' +
      '<p class="sub">Intervalo configurado: ' + fmtDur(b.configured) +
      (overdue ? ' · passou do horário, registre o retorno quando voltar.' : '') + '</p>' +
      '<button type="button" id="breakReturnBtn" class="break-return">Registrar retorno</button>';
    $('breakReturnBtn').addEventListener('click', punchNow);
  }

  function renderMeuDia(now, nowMin, day, worked, remain, exit) {
    $('progressText').textContent = fmtDur(worked) + ' de 8h24';
    $('progressBar').style.width = Math.min(100, worked / TARGET * 100) + '%';
    $('progressPct').textContent = Math.round(worked / TARGET * 100) + '% do dia';
    $('progressRemain').textContent = remain > 0
      ? 'faltam ' + fmtDur(remain) + (exit != null ? ' · saída ' + fmtClock(exit) : '')
      : 'sobrou ' + fmtDur(-remain);

    // curva de horas acumuladas (SVG)
    const startH = Math.min(day.entrada != null ? day.entrada : state.settings.normalStartMinutes,
      state.settings.normalStartMinutes);
    const endH = Math.max(exit != null ? exit : 18 * 60, nowMin, 18 * 60);
    const W = 520, H = 300, padL = 14, padR = 14, padT = 34, padB = 34;
    const x = min => padL + (W - padL - padR) * (min - startH) / Math.max(60, endH - startH);
    const y = val => H - padB - (H - padT - padB) * val / (9.5 * 60);
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Curva de horas acumuladas">';
    if (day.almoco_saida != null) {
      const breakEnd = day.almoco_volta != null ? day.almoco_volta : Math.max(nowMin, returnDue(day, state.settings));
      svg += '<rect x="' + x(day.almoco_saida) + '" y="' + padT + '" width="' +
        Math.max(2, x(breakEnd) - x(day.almoco_saida)) + '" height="' + (H - padT - padB) +
        '" fill="#1e3a5f" rx="6"/><text x="' + ((x(day.almoco_saida) + x(breakEnd)) / 2) +
        '" y="' + (padT + 18) + '" fill="#93c5fd" font-size="14" text-anchor="middle">intervalo</text>';
    }
    svg += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(TARGET) + '" y2="' +
      y(TARGET) + '" stroke="#facc15" stroke-width="2" stroke-dasharray="7 6"/>' +
      '<text x="' + padL + '" y="' + (y(TARGET) - 8) + '" fill="#facc15" font-size="14">meta 8h24</text>';
    if (day.entrada != null) {
      const pts = [[day.entrada, 0]];
      if (day.almoco_saida != null) {
        pts.push([day.almoco_saida, day.almoco_saida - day.entrada]);
        if (day.almoco_volta != null) pts.push([day.almoco_volta, day.almoco_saida - day.entrada]);
      }
      pts.push([day.saida != null ? day.saida : nowMin, worked]);
      svg += '<polyline fill="none" stroke="#22c55e" stroke-width="4" stroke-linejoin="round" points="' +
        pts.map(p => x(p[0]) + ',' + y(p[1])).join(' ') + '"/>';
      if (day.saida == null && exit != null && exit > nowMin)
        svg += '<line x1="' + x(nowMin) + '" y1="' + y(worked) + '" x2="' + x(exit) +
          '" y2="' + y(TARGET) + '" stroke="#4ade80" stroke-width="3" stroke-dasharray="6 6"/>';
      svg += '<circle cx="' + x(day.saida != null ? day.saida : nowMin) + '" cy="' + y(worked) +
        '" r="7" fill="#fff"/><text x="' + x(day.saida != null ? day.saida : nowMin) +
        '" y="' + (y(worked) - 16) + '" fill="#fff" font-size="15" font-weight="700" ' +
        'text-anchor="middle">agora ' + fmtDur(worked) + '</text>';
    }
    for (let h = Math.ceil(startH / 120) * 2; h * 60 <= endH; h += 2)
      svg += '<text x="' + x(h * 60) + '" y="' + (H - 10) +
        '" fill="#a9c0dd" font-size="14" text-anchor="middle">' + h + 'h</text>';
    svg += '</svg>';
    $('curve').innerHTML = svg;

    // linha do tempo
    const events = [];
    if (day.entrada != null) events.push({ t: day.entrada, name: 'Entrada',
      sub: 'começou o expediente', color: '#22c55e' });
    if (day.almoco_saida != null) events.push({ t: day.almoco_saida, name: 'Intervalo',
      sub: 'trabalhou ' + fmtDur(day.almoco_saida - day.entrada) + ' de manhã', color: '#3896dc' });
    if (day.almoco_volta != null) {
      const br = day.almoco_volta - day.almoco_saida;
      const diff = br - state.settings.breakMinutes;
      events.push({ t: day.almoco_volta, name: 'Volta',
        sub: 'intervalo de ' + fmtDur(br) + (diff > 0 ? ' · +' + diff + ' min além de ' +
          fmtDur(state.settings.breakMinutes) : diff < 0 ? ' · ' + (-diff) + ' min a menos' : ' · certinho'),
        color: diff > 0 ? '#facc15' : '#22c55e' });
    }
    if (day.saida == null && day.entrada != null) events.push({ t: nowMin, name: 'Agora',
      sub: fmtDur(worked) + ' feitas · faltam ' + fmtDur(Math.max(0, remain)), color: '#ffffff' });
    if (day.saida != null) events.push({ t: day.saida, name: 'Saída',
      sub: 'fechou o dia · saldo ' + fmtSigned(dayBalance(dateKey(now), day)), color: '#4ade80' });
    else if (exit != null) events.push({ t: exit, name: 'Saída prevista',
      sub: 'pra fechar as 8h24', color: '#4ade80' });
    $('timeline').innerHTML = events.length ? events.map(e =>
      '<li><span class="dot-ev" style="background:' + e.color + '"></span>' +
      '<span class="ev-time">' + fmtClock(e.t) + '</span>' +
      '<span class="ev-name" style="color:' + e.color + '">' + e.name + '</span>' +
      '<div class="ev-sub">' + e.sub + '</div></li>').join('')
      : '<li><div class="ev-sub">Nenhum registro hoje ainda. Toque no botão verde quando bater o ponto.</div></li>';
  }

  function renderHistory(now) {
    const dates = [...new Set(state.punches.map(p => p.date))].sort().reverse();
    $('history').innerHTML = dates.length ? dates.map(key => {
      const day = dayMap(state.punches, key);
      const worked = workedMinutes(day, key === dateKey(now)
        ? now.getHours() * 60 + now.getMinutes() : null);
      const bal = dayBalance(key, day);
      const label = parseDateKey(key).toLocaleDateString('pt-BR',
        { weekday: 'short', day: '2-digit', month: '2-digit' });
      const times = KINDS.map(k => day[k] != null ? fmtClock(day[k]) : '—').join(' · ');
      return '<button class="history-day" data-date="' + key + '">' +
        '<span class="hd-top"><span>' + label + '</span><span>' + fmtDur(worked) +
        (isComplete(day) ? ' · <span class="' + (bal >= 0 ? 'pos' : 'neg') + '">' +
          fmtSigned(bal) + '</span>' : ' · incompleto') + '</span></span>' +
        '<span class="hd-times">' + times + '</span></button>';
    }).join('') : '<p class="muted">Nenhum dia registrado ainda.</p>';
    document.querySelectorAll('.history-day').forEach(btn =>
      btn.addEventListener('click', () => openDayDialog(btn.dataset.date)));
  }

  let editingDate = null;
  function timeToMin(v) {
    if (!v) return null;
    const [h, m] = v.split(':').map(Number);
    return h * 60 + m;
  }
  function openDayDialog(key) {
    editingDate = key;
    const day = dayMap(state.punches, key);
    $('dayDialogTitle').textContent = 'Editar dia';
    $('dayDate').value = key;
    $('dayEntrada').value = day.entrada != null ? fmtClock(day.entrada) : '';
    $('dayAlmocoSaida').value = day.almoco_saida != null ? fmtClock(day.almoco_saida) : '';
    $('dayAlmocoVolta').value = day.almoco_volta != null ? fmtClock(day.almoco_volta) : '';
    $('daySaida').value = day.saida != null ? fmtClock(day.saida) : '';
    $('dayDialog').showModal();
  }
  $('addDayBtn').addEventListener('click', () => openDayDialog(dateKey(new Date())));
  $('cancelDayBtn').addEventListener('click', () => $('dayDialog').close());
  $('deleteDayBtn').addEventListener('click', () => {
    const key = $('dayDate').value || editingDate;
    state.punches = state.punches.filter(p => p.date !== key);
    save(); $('dayDialog').close(); render();
    toast('Dia apagado.');
  });
  $('dayForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const key = $('dayDate').value;
    if (!key) return;
    const values = { entrada: timeToMin($('dayEntrada').value),
      almoco_saida: timeToMin($('dayAlmocoSaida').value),
      almoco_volta: timeToMin($('dayAlmocoVolta').value),
      saida: timeToMin($('daySaida').value) };
    state.punches = state.punches.filter(p => p.date !== key && p.date !== editingDate);
    for (const k of KINDS)
      if (values[k] != null) state.punches.push({ date: key, kind: k, minutes: values[k] });
    state.punches.sort((a, b) => a.date.localeCompare(b.date) ||
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    save(); $('dayDialog').close(); render();
    toast('Dia salvo.');
  });

  function punchNow() {
    const now = new Date();
    const key = dateKey(now);
    const next = nextKind(dayMap(state.punches, key));
    if (!next) return;
    const minutes = now.getHours() * 60 + now.getMinutes();
    state.punches.push({ date: key, kind: next, minutes });
    save(); render();
    toast(KIND_LABEL[next] + ' registrada às ' + fmtClock(minutes) + ' ✓');
  }
  $('punchBtn').addEventListener('click', punchNow);

  $('normalStartInput').addEventListener('change', ev => {
    const v = timeToMin(ev.target.value);
    if (v != null) { state.settings.normalStartMinutes = v; save(); render(); }
  });
  $('breakInput').addEventListener('change', ev => {
    const v = parseInt(ev.target.value, 10);
    if (!isNaN(v) && v >= 0) { state.settings.breakMinutes = v; save(); render(); }
  });

  $('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(
      { punches: state.punches, settings: state.settings }, null, 2)],
      { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'meu-ponto-backup.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('importFile').addEventListener('change', ev => {
    const file = ev.target.files[0];
    if (!file) return;
    file.text().then(text => {
      const added = mergeImport(JSON.parse(text));
      render();
      toast('Backup importado: ' + added + ' toque(s) novo(s).');
    }).catch(() => toast('Arquivo de backup inválido.'));
    ev.target.value = '';
  });

  document.querySelectorAll('.bottom-nav button').forEach(btn =>
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      document.querySelectorAll('.bottom-nav button').forEach(b =>
        b.classList.toggle('active', b === btn));
      document.querySelectorAll('.view').forEach(el => {
        el.hidden = !el.classList.contains('view-' + view);
      });
      window.scrollTo({ top: 0 });
    }));

  importFromHash();
  render();
  restartFrameTimer();
  setInterval(render, 30000);
  setInterval(() => {
    const now = new Date();
    renderBreakCard(now, now.getHours() * 60 + now.getMinutes(),
      dayMap(state.punches, dateKey(now)));
  }, 1000);

  if ('serviceWorker' in navigator)
    navigator.serviceWorker.register('sw.js').catch(() => {});
}
