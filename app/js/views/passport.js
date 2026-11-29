// Паспорт коровы: бирка и метки, главное действие, удой, история событий (только своей части работы), происхождение.
import { getAnimal, getCalves, animalEvents, milkRecords, dict, canSee, canWrite, getAnimalsByIds, me } from '../api.js';
import { icon } from '../icons.js';
import { $, $$, esc, tag, fmtDate, fmtTime, ageText, daysBetween, addDays, today, failed, empty, hint, fmtNum, fmtDec, busy, humanError } from '../ui.js';
import { EVENT_TYPES, SECTIONS, STATUS_NAMES } from '../settings.js';
import { rememberCow } from './search.js';
import { lactations } from '../lactations.js';

const ORIGIN = { own: 'собственного воспроизводства', import: 'импорт', purchase: 'покупка' };
const BREED_SHORT = s => s ?? 'порода не указана';

export async function render(main, [id], { setTitle, go }) {
  setTitle('Паспорт коровы');
  main.innerHTML = '<div class="skeleton" style="height:140px"></div><div class="skeleton" style="height:240px;margin-top:16px"></div>';
  const load = async () => {
    try {
      const a = await getAnimal(id);
      if (!a) { main.innerHTML = empty('Такой коровы нет или она удалена из реестра.', '<a class="btn" href="#/search">Найти другую</a>'); return; }
      const [events, milk, calves, groups, bulls, names, mother] = await Promise.all([
        animalEvents(id), milkRecords(id), getCalves(id), dict('groups'), dict('bulls'), dict('names'),
        a.mother_id ? getAnimalsByIds([a.mother_id]).then(r => r[0]) : null,
      ]);
      rememberCow(a);
      setTitle(`Корова ${a.inv_no ?? ''}`);
      const ctx = {
        a, events, milk, calves, mother,
        group: groups.find(g => g.id === a.group_id), groups,
        bull: bulls.find(b => b.id === a.father_id), bulls,
        author: Object.fromEntries(names.map(n => [n.id, n.full_name])),
      };
      draw(main, ctx);
      $('#record-btn')?.addEventListener('click', async () => (await import('./record.js')).openRecord(a, { onSaved: load }));
      $('#pdf-btn').addEventListener('click', e => busy(e.currentTarget, async () => {
        try { await (await import('../pdf.js')).downloadPassport(ctx, me.full_name); }
        catch (err) { $('#pdf-err').textContent = `Не удалось сделать PDF: ${humanError(err)}`; }
      }, 'Готовлю PDF…'));
    } catch (err) {
      main.innerHTML = failed(err);
      $('#retry')?.addEventListener('click', load);
    }
  };
  await load();
}

function draw(main, c) {
  const { a } = c;
  const writable = Object.keys(EVENT_TYPES).some(t => canWrite(t));
  const sections = [...new Set(Object.entries(EVENT_TYPES).filter(([t]) => canSee(t)).map(([, v]) => v.section))];
  main.innerHTML = `
    <section class="stack">
      <div class="row wrap" style="align-items:flex-start">
        ${tag(a.inv_no, { size: 'l', inzh: a.inzh, muted: a.status !== 'active' })}
        <div class="grow">
          <h2>${esc(a.name ?? 'Без клички')}</h2>
          <p class="muted">${esc(BREED_SHORT(a.breed))}, ${a.sex === 'M' ? 'бычок' : 'тёлка/корова'}, ${ageText(a.birth_date)}</p>
          <p class="muted small">Родилась ${fmtDate(a.birth_date)}${a.inzh ? '' : '. ИНЖ не указан'}</p>
        </div>
      </div>
      <div class="badges">${badges(c).join('')}</div>
      ${writable && a.status === 'active' ? `<button class="btn primary block" id="record-btn">${icon('record')}Записать событие</button>
        ${hint('Запись в 3 касания: что произошло, шаблон, проверить и сохранить. 10 секунд можно отменить.')}` : ''}
      <button class="btn block" id="pdf-btn">${icon('pdf')}Скачать паспорт PDF</button>
      <p class="err" id="pdf-err" role="alert" style="color:var(--alarm)"></p>
    </section>
    ${milkBlock(c)}
    <section>
      <div class="section-title"><h2>История</h2><span class="muted num">${fmtNum(c.events.length)}</span></div>
      ${sections.length > 1 ? `<div class="chips" role="group" aria-label="Фильтр истории">
        <button class="chip small" aria-pressed="true" data-f="all">Все</button>
        ${sections.map(s => `<button class="chip small" aria-pressed="false" data-f="${s}">${SECTIONS[s]}</button>`).join('')}</div>` : ''}
      ${hint('Вы видите события своей части работы. Остальное видят зоотехник и руководитель.')}
      <div class="block" style="margin-top:12px"><ul class="feed" id="feed">${feed(c, 'all')}</ul></div>
    </section>
    ${originBlock(c)}`;
  $$('[data-f]', main).forEach(b => b.addEventListener('click', () => {
    $$('[data-f]', main).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    $('#feed').innerHTML = feed(c, b.dataset.f);
  }));
}

// Метки статуса: всегда иконка + слово
function badges(c) {
  const { a, events } = c;
  const out = [];
  if (a.status !== 'active') out.push(`<span class="badge alarm">${icon('disposal', { size: 18 })}${STATUS_NAMES[a.status]} ${fmtDate(a.disposal_date)}</span>`);
  else if (c.group) out.push(`<span class="badge">${icon('herd', { size: 18 })}${esc(c.group.name)}</span>`);
  const d = today();
  const ban = events.filter(e => e.milk_ban_until && e.milk_ban_until >= d).sort((x, y) => y.milk_ban_until.localeCompare(x.milk_ban_until))[0];
  if (ban) out.push(`<span class="badge alarm">${icon('milk', { size: 18 })}Молоко нельзя до ${fmtDate(ban.milk_ban_until, { year: false })}</span>`);
  const meat = events.map(e => e.meat_ban_until ?? (e.type === 'treatment' ? e.milk_ban_until : null)).filter(x => x && x >= d).sort().at(-1);
  if (meat && canSee('disposal')) out.push(`<span class="badge alarm">${icon('block', { size: 18 })}На мясо нельзя до ${fmtDate(meat, { year: false })}</span>`);
  // Положительный анализ — только если ПОСЛЕДНЕЕ исследование этого вида положительное (события идут от новых к старым)
  const lastTests = new Map();
  for (const e of events) if (e.type === 'vet_test' && e.data?.result && !lastTests.has(e.data.procedure)) lastTests.set(e.data.procedure, e);
  for (const pos of [...lastTests.values()].filter(e => e.data.result === 'positive')) out.push(`<span class="badge alarm">${icon('vet_test', { size: 18 })}${esc(pos.data.procedure ?? 'Исследование')}: положительно, ${fmtDate(pos.event_date)}</span>`);
  // Стельность — по последнему осеменению после последнего отёла (если эти события видны)
  if (canSee('insemination')) {
    const lastCalv = events.find(e => e.type === 'calving');
    const ins = events.find(e => e.type === 'insemination' && (!lastCalv || e.event_date > lastCalv.event_date));
    if (ins) {
      const check = events.find(e => e.type === 'pregnancy_check' && (e.data?.insemination_id === ins.id || e.event_date > ins.event_date));
      if (check?.data?.result === 'pregnant') {
        const days = daysBetween(ins.event_date, d);
        out.push(`<span class="badge earth">${icon('pregnancy', { size: 18 })}Стельная, ${days} дн., отёл около ${fmtDate(addDays(ins.event_date, 280), { year: false })}</span>`);
      } else if (check?.data?.result === 'open') out.push(`<span class="badge earth">${icon('pregnancy', { size: 18 })}Яловая (УЗИ ${fmtDate(check.event_date, { year: false })})</span>`);
      else out.push(`<span class="badge earth">${icon('insemination', { size: 18 })}Осеменена ${fmtDate(ins.event_date, { year: false })}, УЗИ не было</span>`);
    }
    if (lastCalv) out.push(`<span class="badge sky">${icon('calving', { size: 18 })}${lastCalv.data?.lactation_no ?? '?'}-я лактация, ${daysBetween(lastCalv.event_date, d)} дн.</span>`);
  }
  return out;
}

// График удоя: последние 12 контролей. Рядом — таблица для экранного диктора.
function lactTable(milk, events) {
  const rows = lactations(milk, events);
  return `<h3 style="margin:16px 0 8px">Удои по лактациям</h3>
    <div class="table-wrap"><table><thead><tr><th>Лактация</th><th>Начало</th><th class="num">Контролей</th><th class="num">Средний, кг</th><th class="num">Наибольший, кг</th><th class="num">Жир, %</th><th class="num">Белок, %</th></tr></thead>
    <tbody>${rows.map(l => `<tr><td>${l.no ? `${l.no}-я` : '—'}</td><td>${fmtDate(l.start)}</td><td class="num">${l.n}</td><td class="num">${fmtDec(l.avgKg)}</td>
      <td class="num">${fmtDec(l.maxKg)}</td><td class="num">${fmtDec(l.fat, 2)}</td><td class="num">${fmtDec(l.protein, 2)}</td></tr>`).join('')}</tbody></table></div>`;
}

function milkBlock(c) {
  const { milk } = c;
  if (!milk.length) return `<section><div class="section-title"><h2>Удой</h2></div>
    ${empty('Удой ещё не загружали. Его добавляет зоотехник файлом из доильной системы.')}</section>`;
  const pts = milk.slice(-12);
  const W = 600, H = 200, L = 40, B = 28, T = 12;
  const max = Math.max(...pts.map(p => +p.yield_kg)) * 1.1;
  const x = i => L + (pts.length === 1 ? (W - L) / 2 : i * (W - L - 16) / (pts.length - 1));
  const y = v => T + (H - T - B) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), Math.round(max)];
  const last = pts.at(-1), avg = pts.slice(-4, -1);
  const avgKg = avg.length ? avg.reduce((s, p) => s + +p.yield_kg, 0) / avg.length : null;
  return `<section>
    <div class="section-title"><h2>Удой, кг в сутки</h2><span class="muted small">контроль раз в месяц</span></div>
    <div class="block chart">
      <p><b class="num" style="font-size:22px">${fmtDec(last.yield_kg)} кг</b> <span class="muted">${fmtDate(last.record_date)}${avgKg ? `, до этого в среднем ${fmtDec(avgKg)} кг` : ''}</span></p>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Удой за последние ${pts.length} контролей: от ${Math.min(...pts.map(p => +p.yield_kg))} до ${Math.max(...pts.map(p => +p.yield_kg))} кг, последний ${fmtDec(last.yield_kg)} кг">
        ${ticks.map(t => `<line class="axis" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
        <polyline class="line draw" pathLength="1" points="${pts.map((p, i) => `${x(i)},${y(+p.yield_kg)}`).join(' ')}"/>
        ${pts.map((p, i) => `<circle class="dot draw" cx="${x(i)}" cy="${y(+p.yield_kg)}" r="4"/>`).join('')}
        ${pts.map((p, i) => i % 2 === pts.length % 2 || pts.length < 7 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${fmtDate(p.record_date, { year: false })}</text>` : '').join('')}
      </svg>
      ${lactTable(milk, c.events)}
      <details style="margin-top:8px"><summary class="muted">Таблица контролей</summary>
        <div class="table-wrap"><table><thead><tr><th>Дата</th><th class="num">Удой, кг</th><th class="num">Жир, %</th><th class="num">Белок, %</th><th class="num">Соматика, тыс.</th><th class="num">День лактации</th></tr></thead>
        <tbody>${[...milk].reverse().map(m => `<tr><td>${fmtDate(m.record_date)}</td><td class="num">${fmtDec(m.yield_kg)}</td><td class="num">${fmtDec(m.fat_pct, 2)}</td><td class="num">${fmtDec(m.protein_pct, 2)}</td><td class="num">${m.scc ?? '—'}</td><td class="num">${m.dim ?? '—'}</td></tr>`).join('')}</tbody></table></div>
      </details>
    </div></section>`;
}

// Лента событий
function feed(c, filter) {
  const rows = c.events.filter(e => filter === 'all' || EVENT_TYPES[e.type]?.section === filter);
  if (!rows.length) return `<li style="display:block">${empty('Записей этого вида пока нет.')}</li>`;
  return rows.map(e => {
    const d = describe(e, c);
    const who = e.author_name ?? c.author[e.created_by] ?? '';
    return `<li><span class="date">${fmtDate(e.event_date)}</span>
      <div><p class="ev-title">${icon(EVENT_TYPES[e.type]?.icon ?? 'note', { size: 20 })}${esc(d.title)}</p>
      ${d.meta ? `<p class="meta">${esc(d.meta)}</p>` : ''}
      <p class="meta">${esc(who)}${e.source === 'app' && e.created_at ? `, ${fmtTime(e.created_at)}` : e.source === 'import' ? ', из Excel' : ''}</p>
      ${e.queued === 'pending' ? `<p class="badge sky">${icon('sync', { size: 18 })}Ждёт отправки</p>` : ''}
      ${e.queued === 'conflict' ? `<p class="badge alarm">${icon('alarm', { size: 18 })}Не отправлено: ${esc(e.queueError)}</p>` : ''}</div></li>`;
  }).join('');
}

export function describe(e, c) {
  const x = e.data ?? {};
  const groupName = id => c.groups?.find(g => g.id === id)?.name ?? '—';
  const bull = id => { const b = c.bulls?.find(b => b.id === id); return b ? `${b.name} (${b.code})` : 'не указан'; };
  switch (e.type) {
    case 'treatment': return { title: `Лечение: ${x.diagnosis ?? 'диагноз не указан'}`,
      meta: [x.drug, x.dose, x.course_days && `${x.course_days} дн.`, e.milk_ban_until && `молоко нельзя до ${fmtDate(e.milk_ban_until)}`].filter(Boolean).join(', ') };
    case 'disease': return { title: `Болезнь: ${x.diagnosis ?? '—'}`, meta: x.notes };
    case 'vaccination': return { title: x.procedure ?? 'Прививка', meta: [x.product, x.series && `серия ${x.series}`].filter(Boolean).join(', ') };
    case 'vet_test': return { title: `${x.procedure ?? 'Исследование'}: ${x.result === 'positive' ? 'положительно' : x.result === 'negative' ? 'отрицательно' : 'результат не записан'}`,
      meta: [x.product, x.series && `серия ${x.series}`].filter(Boolean).join(', ') };
    case 'insemination': return { title: `Осеменение: ${bull(x.bull_id)}`, meta: [x.heat_detection, x.sexed_semen && 'семя с заданным полом'].filter(Boolean).join(', ') };
    case 'pregnancy_check': return { title: `УЗИ: ${x.result === 'pregnant' ? 'стельная' : 'яловая'}` };
    case 'calving': return { title: `Отёл${x.lactation_no ? `, ${x.lactation_no}-я лактация` : ''}`,
      meta: [x.ease, ...(x.calves ?? []).map(k => `${k.sex === 'M' ? 'бычок' : 'тёлочка'}${k.alive === false ? ' (не выжил)' : ''}${k.weight_kg ? ` ${k.weight_kg} кг` : ''}${k.inv_no ? `, № ${k.inv_no}` : ''}`), x.notes].filter(Boolean).join('; ') };
    case 'movement': return { title: `Перевод в «${groupName(x.group_id)}»`, meta: [x.from_group_id && `из «${groupName(x.from_group_id)}»`, x.reason].filter(Boolean).join(', ') };
    case 'disposal': return { title: `Выбытие: ${x.kind ?? x.reason}`, meta: [x.cause, x.weight_kg && `${x.weight_kg} кг`, x.act_no && `акт ${x.act_no}`].filter(Boolean).join(', ') };
    case 'note': return { title: x.text ?? 'Заметка' };
    default: return { title: e.type };
  }
}

function originBlock({ a, mother, bull, calves }) {
  return `<section>
    <div class="section-title"><h2>Происхождение</h2></div>
    <div class="block stack">
      <div class="row wrap"><span class="muted" style="min-width:64px">Мать</span>
        ${mother ? `<a href="#/cow/${mother.id}" class="row">${tag(mother.inv_no)}<span>${esc(mother.name ?? '')}</span></a>` : `<span>${a.origin === 'own' ? 'не найдена в реестре' : 'нет данных (покупное животное)'}</span>`}</div>
      <div class="row wrap"><span class="muted" style="min-width:64px">Отец</span><span>${bull ? `${esc(bull.name)}, ${esc(bull.code)}` : 'нет данных'}</span></div>
      <p><span class="muted">Откуда:</span> ${esc(ORIGIN[a.origin] ?? 'не указано')}${a.origin_country ? `, ${esc(a.origin_country)}` : ''}${a.origin_doc_no ? `, № ${esc(a.origin_doc_no)}` : ''}${a.arrival_date ? `, поступила ${fmtDate(a.arrival_date)}` : ''}</p>
      ${a.notes ? `<p><span class="muted">Заметки:</span> ${esc(a.notes)}</p>` : ''}
      ${calves.length ? `<div><p class="muted">Телята (${calves.length})</p><div class="row wrap" style="margin-top:8px">
        ${calves.map(k => `<a href="#/cow/${k.id}" class="btn">${tag(k.inv_no, { muted: k.status !== 'active' })}<span>${k.sex === 'M' ? 'бычок' : 'тёлочка'}, ${fmtDate(k.birth_date)}</span></a>`).join('')}</div></div>` : ''}
    </div></section>`;
}
