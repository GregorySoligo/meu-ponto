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

const DAY_TYPES = {
  atestado: 'Atestado médico', justificada: 'Falta justificada',
  falta: 'Falta sem justificativa', folga: 'Folga / feriado / férias'
};
const LATE_REASONS = ['Trânsito', 'Ônibus atrasou', 'Médico', 'Problema pessoal', 'Outro'];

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
function predictedExit(day, settings, nowMin, info) {
  if (day.saida != null) return day.saida;
  if (info && info.plannedExit != null) return info.plannedExit;
  if (day.entrada == null) return null;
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
function dayBalance(key, day, info) {
  if (info && info.type) return info.type === 'falta' ? -TARGET : 0;
  if (!isComplete(day)) return 0;
  const worked = workedMinutes(day, null);
  return isWeekendKey(key) ? worked : worked - TARGET;
}
function bankMinutes(punches, days) {
  days = days || {};
  const dates = [...new Set([...punches.map(p => p.date), ...Object.keys(days)])];
  return dates.reduce((sum, key) =>
    sum + dayBalance(key, dayMap(punches, key), days[key]), 0);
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
function statusFor(punches, settings, today, nowMin, days) {
  days = days || {};
  const todayKey = dateKey(today);
  const day = dayMap(punches, todayKey);
  // dia anterior incompleto
  const prev = new Date(today); prev.setDate(today.getDate() - 1);
  while (isWeekendKey(dateKey(prev))) prev.setDate(prev.getDate() - 1);
  const prevDay = dayMap(punches, dateKey(prev));
  if (prevDay.entrada != null && prevDay.saida == null && dateKey(prev) !== todayKey && !(days[dateKey(prev)] && days[dateKey(prev)].type)) {
    const label = prev.toLocaleDateString('pt-BR', { weekday: 'long' });
    return { alert: true, text: 'Faltou bater o ponto: saída de ' + label };
  }
  const weekend = isWeekendKey(todayKey);
  if (days[todayKey] && days[todayKey].type)
    return { alert: false, text: DAY_TYPES[days[todayKey].type] + ' · sem ponto hoje' };
  if (day.almoco_saida != null && day.almoco_volta == null) {
    const due = returnDue(day, settings);
    if (nowMin > due)
      return { alert: true, text: 'Faltou bater o ponto: volta do intervalo (' +
        (nowMin - due) + ' min atrasado)' };
    return { alert: false, text: 'No intervalo · volta às ' + fmtClock(due) };
  }
  if (!weekend && day.entrada == null && nowMin > settings.normalStartMinutes + 15)
    return { alert: true, text: 'Faltou bater o ponto: entrada de hoje' };
  const exit = predictedExit(day, settings, nowMin, days[todayKey]);
  if (day.entrada != null && day.saida == null && exit != null && nowMin > exit + 30)
    return { alert: true, text: 'Faltou bater o ponto: saída (prevista ' + fmtClock(exit) + ')' };
  if (weekend && day.entrada == null)
    return { alert: false, text: 'Fim de semana · sem alerta' };
  const next = nextKind(day);
  if (!next) return { alert: false, text: 'Dia fechado · saldo ' +
    fmtSigned(dayBalance(todayKey, day, days[todayKey])) };
  return { alert: false, text: 'Ponto em dia · próximo toque: ' +
    KIND_LABEL[next].toLowerCase() };
}

function hourlyRate(salary) { return salary > 0 ? salary / 210 : 0; }
function moneyValue(minutes, salary) { return minutes / 60 * hourlyRate(salary); }
function earlyExitPlan(bank, predicted, desired) {
  const use = Math.max(0, predicted - desired);
  return { use, bankAfter: bank - use, covers: bank >= use };
}
function monthStats(punches, days, settings, refKey) {
  days = days || {};
  const month = refKey.slice(0, 7);
  const dates = [...new Set(punches.map(p => p.date))]
    .filter(k => k.startsWith(month)).sort();
  const reasons = {};
  let entrySum = 0, entryCount = 0, noLate = 0, breakSum = 0, breakCount = 0;
  for (const key of dates) {
    const day = dayMap(punches, key);
    if (day.entrada != null) {
      entrySum += day.entrada; entryCount++;
      if (day.entrada <= settings.normalStartMinutes) noLate++;
    }
    if (day.almoco_saida != null && day.almoco_volta != null) {
      breakSum += day.almoco_volta - day.almoco_saida; breakCount++;
    }
    const info = days[key];
    if (info && info.reason) reasons[info.reason] = (reasons[info.reason] || 0) + 1;
  }
  const weeks = {};
  for (const key of dates) {
    const wk = dateKey(mondayOf(parseDateKey(key)));
    weeks[wk] = (weeks[wk] || 0) + workedMinutes(dayMap(punches, key), null);
  }
  const bestWeek = Object.values(weeks).reduce((m, v) => Math.max(m, v), 0);
  return { reasons, avgEntry: entryCount ? Math.round(entrySum / entryCount) : null,
    noLate, workedDays: entryCount,
    avgBreak: breakCount ? Math.round(breakSum / breakCount) : null, bestWeek };
}
const Core = { TARGET, WEEK_TARGET, KINDS, DAY_TYPES, LATE_REASONS,
  hourlyRate, moneyValue, earlyExitPlan, monthStats, fmtClock, fmtDur, fmtSigned, dateKey,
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
        return { punches: parsed.punches || [], days: parsed.days || {},
          settings: Object.assign({ breakMinutes: 90, normalStartMinutes: 480, salary: 0, showMoney: false },
            parsed.settings || {}) };
      }
    } catch (e) { /* começa vazio */ }
    return { punches: [], days: {}, settings: { breakMinutes: 90, normalStartMinutes: 480, salary: 0, showMoney: false } };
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
    if (data && data.days) for (const k of Object.keys(data.days))
      if (!state.days[k]) state.days[k] = data.days[k];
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

  function render() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayKey = dateKey(now);
    const day = dayMap(state.punches, todayKey);
    const worked = workedMinutes(day, nowMin);
    const remain = TARGET - worked;
    const exit = predictedExit(day, state.settings, nowMin, state.days[todayKey]);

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

    // painel direito: saída prevista (referência visual)
    const late = day.entrada != null ? day.entrada - state.settings.normalStartMinutes : 0;
    if (day.entrada == null) {
      $('exitLabel').textContent = 'Saída prevista';
      $('exitTime').textContent = fmtClock(state.settings.normalStartMinutes + TARGET + state.settings.breakMinutes);
      $('exitSub').textContent = 'se entrar às ' + fmtClock(state.settings.normalStartMinutes);
    } else if (day.saida != null) {
      $('exitLabel').textContent = 'Saída registrada';
      $('exitTime').textContent = fmtClock(day.saida);
      $('exitSub').textContent = 'saldo do dia ' + fmtSigned(dayBalance(todayKey, day));
    } else {
      $('exitLabel').textContent = 'Saída prevista';
      $('exitTime').textContent = fmtClock(exit);
      $('exitSub').textContent = 'entrada ' + fmtClock(day.entrada) +
        (late > 0 ? ' · ' + fmtDur(late) + ' atrasado' : '');
    }
    $('miniToday').textContent = fmtDur(worked);
    $('miniRemain').textContent = remain > 0 ? fmtDur(remain) : '+' + fmtDur(-remain);

    // semana (gráfico da referência: azul, hoje em dourado)
    const week = weekDays(state.punches, now, nowMin);
    const weekTotal = week.reduce((sum, d) => sum + d.worked, 0);
    const maxBar = 9.5 * 60;
    $('frameWeek').innerHTML =
      '<div class="week-chart ref">' + week.map(d =>
        '<div class="bar-col"><div class="bar ' +
        (d.isToday ? 'today' : d.worked >= TARGET ? 'done' : '') +
        '" style="height:' + Math.max(4, d.worked / maxBar * 100) + '%"></div>' +
        '<span class="bar-day' + (d.isToday ? ' gold-text' : '') + '">' +
        d.label.charAt(0).toUpperCase() + d.label.slice(1) + '</span>' +
        '<span class="bar-val' + (d.isToday ? ' gold-text' : '') + '">' +
        (d.worked ? fmtDur(d.worked) : '-') + '</span></div>').join('') +
      '</div><p class="sub">Total da semana: ' + fmtDur(weekTotal) + ' de ' + fmtDur(WEEK_TARGET) + '</p>';

    // status + botão
    const status = statusFor(state.punches, state.settings, now, nowMin, state.days);
    $('statusLine').textContent = (status.alert ? '⚠ ' : '✓ ') + status.text;
    $('statusLine').className = 'status ' + (status.alert ? 'alert' : 'ok');
    const next = nextKind(day);
    const PUNCH_SUB = { entrada: 'Comece o expediente', almoco_saida: 'Hora de descansar',
      almoco_volta: 'Volte ao trabalho', saida: 'Feche o dia' };
    $('punchBtn').innerHTML = next
      ? '<span class="punch-play" aria-hidden="true">▶</span><span class="punch-texts">' +
        '<strong>' + NEXT_LABEL[next] + '</strong><small>' + PUNCH_SUB[next] + '</small></span>'
      : '<span class="punch-texts"><strong>Dia fechado ✓</strong><small>Bom descanso!</small></span>';
    $('punchBtn').disabled = !next;

    $('absenceBtn').hidden = day.entrada != null || !!(state.days[todayKey] && state.days[todayKey].type);
    renderBreakCard(now, nowMin, day);
    const bank = bankMinutes(state.punches, state.days);
    $('bankTotal').textContent = fmtSigned(bank);
    $('bankTotal').className = bank >= 0 ? 'pos' : 'neg';
    $('bankHint').textContent = bank > 0 ? 'horas sobrando' : bank < 0 ? 'horas faltando' : 'tudo zerado';
    renderMoney(bank);
    renderEarlyExit(now, todayKey, day, exit, bank);
    renderStats(todayKey);
    renderMeuDia(now, nowMin, day, worked, remain, exit);
    renderHistory(now);
    $('normalStartInput').value = fmtClock(state.settings.normalStartMinutes);
    $('breakInput').value = state.settings.breakMinutes;
  }

  function renderBreakCard(now, nowMin, day) {
    const adjNow = day.almoco_saida != null && day.almoco_volta == null &&
      nowMin < day.almoco_saida ? nowMin + 1440 : nowMin;
    const b = breakStatus(day, state.settings, adjNow);
    const el = $('breakCard');
    if (b.phase === 'before') {
      el.className = 'break-card view view-hoje';
      el.innerHTML = '<div class="break-head"><span class="break-cup" aria-hidden="true">☕</span>' +
        '<div><p class="break-name">Intervalo</p>' +
        '<p class="sub">Será de <strong class="gold-text">' + fmtDur(b.configured) +
        '</strong> · ainda não começou</p></div></div>' +
        '<p class="break-info">ⓘ Quando sair, toque em “Registrar saída para intervalo” e acompanhe aqui.</p>';
      return;
    }
    if (b.phase === 'done') {
      el.className = 'break-card view view-hoje done';
      el.innerHTML = '<div class="break-head"><span class="break-cup" aria-hidden="true">☕</span>' +
        '<div><p class="break-name">Intervalo</p>' +
        '<p class="sub">Realizado: <strong class="gold-text">' + fmtDur(b.realized) +
        '</strong> de ' + fmtDur(b.configured) + ' · ' + fmtClock(b.start) + ' – ' +
        fmtClock(day.almoco_volta) + '</p></div>' +
        '<div class="break-left"><span>' + (b.diff > 0 ? 'Além' : b.diff < 0 ? 'A menos' : 'Certinho') +
        '</span><strong class="gold-text">' + (b.diff === 0 ? '✓' : fmtDur(Math.abs(b.diff))) +
        '</strong></div></div>' +
        '<div class="break-progress"><div style="width:100%"></div></div>' +
        '<p class="break-info">ⓘ ' + (b.diff > 0
          ? 'Passou do configurado — a saída prevista já foi recalculada.'
          : 'Intervalo concluído. Bom trabalho!') + '</p>';
      return;
    }
    const overdue = b.phase === 'overdue';
    el.className = 'break-card view view-hoje ' + (overdue ? 'overdue' : 'running');
    el.innerHTML = '<div class="break-head"><span class="break-cup" aria-hidden="true">☕</span>' +
      '<div><p class="break-name">Intervalo</p>' +
      '<p class="sub">Já foram: <strong class="gold-text">' + fmtDur(b.elapsed) +
      '</strong> de ' + fmtDur(b.configured) + ' · início ' + fmtClock(b.start) + '</p></div>' +
      '<div class="break-left"><span>' + (overdue ? 'Excedido' : 'Faltam') + '</span>' +
      '<strong class="' + (overdue ? 'neg' : 'gold-text') + '">' +
      fmtDur(overdue ? b.overdue : b.remaining) + '</strong></div></div>' +
      '<div class="break-progress"><div style="width:' + b.pct + '%"></div></div>' +
      '<p class="break-info">ⓘ ' + (overdue
        ? 'Passou do horário (retorno era ' + fmtClock(b.due) + '). Registre quando voltar.'
        : 'Bater o ponto para retornar ao trabalho às ' + fmtClock(b.due) + '.') + '</p>';
  }

  function fmtMoney(v) {
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function renderMoney(bank) {
    const show = !!state.settings.showMoney;
    $('moneyBody').hidden = !show;
    $('moneyToggleBtn').textContent = show ? '🙈 Ocultar' : '👁 Mostrar';
    const salary = state.settings.salary || 0;
    $('salaryInput').value = salary || '';
    if (!salary) {
      $('moneyBody').innerHTML = '<p class="sub">Cadastre seu salário em Ajustes pra ver ' +
        'quanto vale sua hora e seu banco de horas em reais.</p>';
      return;
    }
    const month = dateKey(new Date()).slice(0, 7);
    const dates = [...new Set(state.punches.map(p => p.date))]
      .filter(k => k.startsWith(month));
    const extraMin = dates.reduce((sum, k) =>
      sum + Math.max(0, dayBalance(k, dayMap(state.punches, k), state.days[k])), 0);
    $('moneyBody').innerHTML =
      '<div class="money-grid">' +
      '<div><span class="mini-label">Sua hora vale</span><strong>' + fmtMoney(hourlyRate(salary)) + '</strong></div>' +
      '<div><span class="mini-label">Banco de ' + fmtSigned(bank) + ' vale</span><strong class="gold-text">' +
        fmtMoney(moneyValue(bank, salary)) + '</strong></div>' +
      '<div><span class="mini-label">Hora extra (50%)</span><strong>' + fmtMoney(hourlyRate(salary) * 1.5) + '</strong></div>' +
      '<div><span class="mini-label">Extras do mês (est.)</span><strong>' +
        fmtMoney(moneyValue(extraMin, salary) * 1.5) + '</strong></div></div>' +
      '<p class="sub">Estimativa pelo divisor de 210h (42h/semana). Não substitui o holerite.</p>';
  }
  function renderEarlyExit(now, todayKey, day, exit, bank) {
    const info = state.days[todayKey] || {};
    const el = $('earlyBody');
    if (info.plannedExit != null && day.saida == null) {
      el.innerHTML = '<p class="sub">Planejado: sair às <strong class="gold-text">' +
        fmtClock(info.plannedExit) + '</strong> hoje usando o banco. ' +
        'A saída prevista já foi ajustada.</p>' +
        '<button type="button" id="earlyCancelBtn" class="small-btn">Cancelar planejamento</button>';
      $('earlyCancelBtn').addEventListener('click', () => {
        delete state.days[todayKey].plannedExit;
        if (!Object.keys(state.days[todayKey]).length) delete state.days[todayKey];
        save(); render(); toast('Planejamento cancelado.');
      });
      return;
    }
    if (day.saida != null || exit == null) {
      el.innerHTML = '<p class="sub">Seu banco é <strong>' + fmtSigned(bank) +
        '</strong>. Planeje sair mais cedo num dia de trabalho pra usar essas horas.</p>';
      return;
    }
    const options = [30, 60, 90, 120].map(off => exit - off);
    el.innerHTML = '<p class="sub">Seu banco: <strong class="' + (bank >= 0 ? 'pos' : 'neg') +
      '">' + fmtSigned(bank) + '</strong> · saída prevista ' + fmtClock(exit) +
      '. Quer sair que horas hoje?</p><div class="chips">' +
      options.map(t => {
        const plan = earlyExitPlan(bank, exit, t);
        return '<button type="button" class="chip early-chip" data-time="' + t + '">' +
          fmtClock(t) + ' <small>(usa ' + fmtDur(plan.use) + ')</small></button>';
      }).join('') + '</div><p id="earlyPreview" class="sub"></p>';
    document.querySelectorAll('.early-chip').forEach(chip =>
      chip.addEventListener('click', () => {
        const t = Number(chip.dataset.time);
        const plan = earlyExitPlan(bank, exit, t);
        document.querySelectorAll('.early-chip').forEach(c =>
          c.classList.toggle('selected', c === chip));
        $('earlyPreview').innerHTML = (plan.covers
          ? 'Usa ' + fmtDur(plan.use) + ' do banco e sobra <strong class="pos">' +
            fmtSigned(plan.bankAfter) + '</strong>. '
          : 'O banco não cobre: ficaria devendo <strong class="neg">' +
            fmtDur(-plan.bankAfter) + '</strong>. ') +
          '<button type="button" id="earlyConfirmBtn" class="small-btn primary">Planejar sair às ' +
          fmtClock(t) + '</button>';
        $('earlyConfirmBtn').addEventListener('click', () => {
          state.days[todayKey] = Object.assign({}, state.days[todayKey], { plannedExit: t });
          save(); render();
          toast('Planejado: sair às ' + fmtClock(t) + ' hoje ✓');
        });
      }));
  }
  function renderStats(todayKey) {
    const st = monthStats(state.punches, state.days, state.settings, todayKey);
    const reasonRows = Object.entries(st.reasons).sort((a, b) => b[1] - a[1]);
    const maxR = reasonRows.length ? reasonRows[0][1] : 1;
    $('statsBody').innerHTML =
      '<h3>Atrasos por motivo (mês)</h3>' +
      (reasonRows.length ? reasonRows.map(([r, n]) =>
        '<div class="stat-row"><span>' + r + '</span>' +
        '<div class="stat-bar"><div style="width:' + (n / maxR * 100) + '%"></div></div>' +
        '<strong>' + n + 'x</strong></div>').join('')
        : '<p class="sub">Nenhum motivo anotado este mês.</p>') +
      '<div class="money-grid">' +
      '<div><span class="mini-label">Entrada média</span><strong>' +
        (st.avgEntry != null ? fmtClock(st.avgEntry) : '—') + '</strong></div>' +
      '<div><span class="mini-label">Melhor semana</span><strong>' + fmtDur(st.bestWeek) + '</strong></div>' +
      '<div><span class="mini-label">Dias sem atraso</span><strong>' +
        st.noLate + ' de ' + st.workedDays + '</strong></div>' +
      '<div><span class="mini-label">Intervalo médio</span><strong>' +
        (st.avgBreak != null ? fmtDur(st.avgBreak) : '—') + '</strong></div></div>';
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
      sub: 'fechou o dia · saldo ' + fmtSigned(dayBalance(dateKey(now), day, state.days[dateKey(now)])), color: '#4ade80' });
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
    const dates = [...new Set([...state.punches.map(p => p.date), ...Object.keys(state.days)])].sort().reverse();
    $('history').innerHTML = dates.length ? dates.map(key => {
      const day = dayMap(state.punches, key);
      const worked = workedMinutes(day, key === dateKey(now)
        ? now.getHours() * 60 + now.getMinutes() : null);
      const bal = dayBalance(key, day, state.days[key]);
      const label = parseDateKey(key).toLocaleDateString('pt-BR',
        { weekday: 'short', day: '2-digit', month: '2-digit' });
      const times = KINDS.map(k => day[k] != null ? fmtClock(day[k]) : '—').join(' · ');
      const info = state.days[key] || {};
      const badge = info.type ? '<span class="hd-badge">' + DAY_TYPES[info.type] + '</span>' : '';
      const reasonLine = info.reason
        ? '<span class="hd-reason">Motivo: ' + info.reason +
          (info.note ? ' — ' + info.note : '') + '</span>'
        : info.note ? '<span class="hd-reason">' + info.note + '</span>' : '';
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
    const info = state.days[key] || {};
    $('dayType').value = info.type || '';
    $('dayNote').value = [info.reason, info.note].filter(Boolean).join(' — ');
    $('dayDialog').showModal();
  }
  $('addDayBtn').addEventListener('click', () => openDayDialog(dateKey(new Date())));
  $('cancelDayBtn').addEventListener('click', () => $('dayDialog').close());
  $('deleteDayBtn').addEventListener('click', () => {
    const key = $('dayDate').value || editingDate;
    state.punches = state.punches.filter(p => p.date !== key);
    delete state.days[key];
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
    const type = $('dayType').value, note = $('dayNote').value.trim();
    if (type || note) state.days[key] = { type: type || undefined, note };
    else delete state.days[key];
    if (editingDate && editingDate !== key) delete state.days[editingDate];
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
    if (next === 'entrada' && minutes > state.settings.normalStartMinutes)
      openReasonDialog(key, minutes - state.settings.normalStartMinutes);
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

  $('moneyToggleBtn').addEventListener('click', () => {
    state.settings.showMoney = !state.settings.showMoney;
    save(); render();
  });
  $('salaryInput').addEventListener('change', ev => {
    const v = parseFloat(String(ev.target.value).replace(',', '.'));
    state.settings.salary = isNaN(v) || v < 0 ? 0 : v;
    save(); render();
  });

  $('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(
      { punches: state.punches, days: state.days, settings: state.settings }, null, 2)],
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

  $('gearBtn').addEventListener('click', () =>
    document.querySelector('.bottom-nav button[data-view="ajustes"]').click());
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

  let reasonDate = null, reasonChoice = '';
  function openReasonDialog(key, lateMin) {
    reasonDate = key; reasonChoice = '';
    $('reasonTitle').textContent = fmtDur(lateMin) + ' de atraso. Quer anotar o motivo?';
    $('reasonChips').innerHTML = LATE_REASONS.map(r =>
      '<button type="button" class="chip" data-reason="' + r + '">' + r + '</button>').join('');
    document.querySelectorAll('#reasonChips .chip').forEach(chip =>
      chip.addEventListener('click', () => {
        reasonChoice = chip.dataset.reason;
        document.querySelectorAll('#reasonChips .chip').forEach(c =>
          c.classList.toggle('selected', c === chip));
      }));
    $('reasonNote').value = '';
    $('reasonDialog').showModal();
  }
  $('reasonSaveBtn').addEventListener('click', () => {
    if (reasonDate) {
      state.days[reasonDate] = Object.assign({}, state.days[reasonDate],
        { reason: reasonChoice, note: $('reasonNote').value.trim() });
      save(); render();
      toast('Motivo salvo ✓');
    }
    $('reasonDialog').close();
  });
  $('reasonSkipBtn').addEventListener('click', () => $('reasonDialog').close());

  let absenceChoice = 'atestado';
  $('absenceBtn').addEventListener('click', () => {
    absenceChoice = 'atestado';
    $('absenceOptions').innerHTML = Object.keys(DAY_TYPES).map(t =>
      '<button type="button" class="absence-opt' + (t === absenceChoice ? ' selected' : '') +
      '" data-type="' + t + '"><strong>' + DAY_TYPES[t] + '</strong><small>' +
      (t === 'falta' ? 'desconta 8h24 do banco' : 'não desconta do banco') +
      '</small></button>').join('');
    document.querySelectorAll('#absenceOptions .absence-opt').forEach(opt =>
      opt.addEventListener('click', () => {
        absenceChoice = opt.dataset.type;
        document.querySelectorAll('#absenceOptions .absence-opt').forEach(o =>
          o.classList.toggle('selected', o === opt));
      }));
    $('absenceNote').value = '';
    $('absenceDialog').showModal();
  });
  $('absenceSaveBtn').addEventListener('click', () => {
    const key = dateKey(new Date());
    state.days[key] = Object.assign({}, state.days[key],
      { type: absenceChoice, note: $('absenceNote').value.trim() });
    save(); render();
    $('absenceDialog').close();
    toast(DAY_TYPES[absenceChoice] + ' registrado ✓');
  });
  $('absenceCancelBtn').addEventListener('click', () => $('absenceDialog').close());

  importFromHash();
  render();
  setInterval(render, 30000);
  setInterval(() => {
    const now = new Date();
    renderBreakCard(now, now.getHours() * 60 + now.getMinutes(),
      dayMap(state.punches, dateKey(now)));
  }, 1000);

  if ('serviceWorker' in navigator)
    navigator.serviceWorker.register('sw.js').catch(() => {});
}
