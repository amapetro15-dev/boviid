// Ввод события в 3 касания: что произошло → шаблон → проверить и сохранить. Отмена 10 секунд.
// Здесь же: выбор коровы для записи и массовая прививка группы.
import { dict, addEvents, deleteEvents, canWrite, hasRole, animalEvents, getAnimalsByIds, searchAnimals, listAnimals, me } from '../api.js';
import { icon } from '../icons.js';
import { $, $$, esc, tag, sheet, closeSheet, toast, busy, fmtDate, addDays, today, humanError, empty, failed, hint, plural, celebrate } from '../ui.js';
import { EVENT_TYPES, DISPOSAL_KINDS } from '../settings.js';

const SAVE_LABEL = {
  treatment: 'Сохранить лечение', disease: 'Сохранить болезнь', vaccination: 'Записать прививку', vet_test: 'Записать исследование',
  insemination: 'Сохранить осеменение', pregnancy_check: 'Записать УЗИ', calving: 'Записать отёл',
  movement: 'Перевести', disposal: 'Оформить выбытие', note: 'Сохранить заметку',
};
const ORDER = ['treatment', 'vaccination', 'vet_test', 'disease', 'insemination', 'pregnancy_check', 'calving', 'movement', 'disposal', 'note'];

// Сохранить и показать «Отменить» на 10 секунд
async function saveWithUndo(rows, text, onSaved) {
  const { rows: saved, queued } = await addEvents(rows, text);
  closeSheet();
  toast(queued ? `${text} Сохранено на телефоне — отправится, когда появится сеть.` : text, {
    undo: async () => {
      try { await deleteEvents(saved.map(r => r.id)); toast('Запись отменена.'); onSaved?.(); }
      catch (err) { toast(`Не удалось отменить: ${humanError(err)}`, { kind: 'error' }); }
    },
  });
  await onSaved?.();
  celebrate();
}

// ---------- Запись для одной коровы ----------
export async function openRecord(animal, { onSaved } = {}) {
  const types = ORDER.filter(t => canWrite(t) && (animal.sex === 'F' || !['insemination', 'pregnancy_check', 'calving'].includes(t)));
  const [groups, bulls, drugs, diagnoses, procedures, events, mother] = await Promise.all([
    dict('groups'), dict('bulls'), dict('drugs'), dict('diagnoses'), dict('procedures'),
    animalEvents(animal.id).catch(() => []),
    animal.mother_id ? getAnimalsByIds([animal.mother_id]).then(r => r[0]).catch(() => null) : null,
  ]);
  const st = { step: 1, type: types.length === 1 ? types[0] : null, date: today() };
  if (st.type) st.step = 2;
  const sh = sheet({ title: `Запись для коровы ${esc(animal.inv_no)}`, body: '<div id="rec"></div>' });

  const steps = n => `<div class="steps" aria-label="Шаг ${n} из 3">${[1, 2, 3].map(i => `<span class="${i <= n ? 'on' : ''}"></span>`).join('')}</div>`;
  const chipList = (items, key, val = i => i.id, name = i => i.name) =>
    `<div class="chips">${items.map(i => `<button class="chip" data-${key}="${esc(val(i))}" aria-pressed="${String(st[key] == val(i))}">${esc(name(i))}</button>`).join('')}</div>`;
  const back = () => `<button class="btn quiet" data-back>${icon('back')}Назад</button>`;

  function draw() {
    const box = $('#rec', sh.el);
    if (st.step === 1) {
      box.innerHTML = `${steps(1)}<p class="muted" style="margin-bottom:12px">Что произошло?</p>
        <div class="chips">${types.map(t => `<button class="chip" data-type="${t}">${icon(EVENT_TYPES[t].icon, { size: 20 })}${EVENT_TYPES[t].name}</button>`).join('')}</div>
        ${hint('Показаны только записи вашей должности.')}`;
    } else if (st.step === 2) box.innerHTML = steps(2) + stepTwo() + `<div style="margin-top:16px">${types.length > 1 ? back() : ''}</div>`;
    else box.innerHTML = steps(3) + stepThree();
    bind(box);
  }

  // Касание 2: выбрать по шаблону
  function stepTwo() {
    switch (st.type) {
      case 'treatment': case 'disease':
        return `<p class="muted" style="margin-bottom:12px">Диагноз</p>${chipList(diagnoses.filter(d => d.active), 'diagnosis')}
          ${st.type === 'treatment' ? hint('Препарат, доза и срок запрета молока подставятся по шаблону — их можно изменить.') : ''}`;
      case 'vaccination': case 'vet_test':
        return `<p class="muted" style="margin-bottom:12px">${st.type === 'vaccination' ? 'Прививка' : 'Исследование'}</p>
          ${chipList(procedures.filter(p => p.active && p.kind === (st.type === 'vaccination' ? 'vaccination' : 'test')), 'procedure')}`;
      case 'insemination':
        return `<p class="muted" style="margin-bottom:12px">Бык</p>${chipList(bulls.filter(b => b.active), 'bull', b => b.id, b => `${b.name} ${b.code}`)}`;
      case 'pregnancy_check':
        return `<p class="muted" style="margin-bottom:12px">Результат УЗИ</p>${chipList([{ id: 'pregnant', name: 'Стельная' }, { id: 'open', name: 'Яловая' }], 'result')}`;
      case 'calving':
        return `<p class="muted" style="margin-bottom:12px">Телёнок</p>${chipList([{ id: 'F', name: 'Тёлочка' }, { id: 'M', name: 'Бычок' }, { id: 'dead', name: 'Не выжил' }], 'calf')}
          ${hint('Живой телёнок сам появится в реестре с матерью и отцом.')}`;
      case 'movement':
        return `<p class="muted" style="margin-bottom:12px">Куда перевести</p>${chipList(groups.filter(g => g.id !== animal.group_id), 'group')}`;
      case 'disposal':
        return `<p class="muted" style="margin-bottom:12px">Вид выбытия</p>${chipList(DISPOSAL_KINDS, 'kind', k => k.kind)}`;
    }
  }

  // Касание 3: проверить и сохранить
  function stepThree() {
    const t = st.type;
    const date = `<div class="field"><label for="r-date">Дата</label><input class="input" type="date" id="r-date" value="${st.date}" max="${today()}"></div>`;
    let body = '', warn = '';
    if (t === 'treatment' || t === 'disease') {
      const dx = diagnoses.find(d => d.id == st.diagnosis);
      if (t === 'treatment') {
        st.drug ??= dx?.default_drug_id ?? drugs[0]?.id;
        const dr = drugs.find(d => d.id == st.drug);
        const ban = dr?.milk_withdrawal_days ? addDays(st.date, dr.course_days - 1 + dr.milk_withdrawal_days) : null;
        body = `<p class="tip-title">${esc(dx?.name)}</p>
          <div class="field"><label for="r-drug">Препарат</label><select class="input" id="r-drug">${drugs.filter(d => d.active).map(d => `<option value="${d.id}" ${d.id == st.drug ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
          <p class="help">${esc(dr?.dose ?? '')}, ${esc(dr?.route ?? '')}, курс ${dr?.course_days ?? 1} дн.</p></div>
          ${ban ? `<p class="badge alarm">${icon('milk', { size: 18 })}Молоко нельзя до ${fmtDate(ban)} (${dr.milk_withdrawal_days} дн. после курса)</p>` : '<p class="badge">Запрета молока нет</p>'}`;
      } else body = `<p class="tip-title">${esc(dx?.name)}</p><div class="field"><label for="r-notes">Что заметили</label><input class="input" id="r-notes"></div>`;
    } else if (t === 'vaccination' || t === 'vet_test') {
      const p = procedures.find(x => x.id == st.procedure);
      body = `<p class="tip-title">${esc(p?.name)}</p><p class="muted">${esc(p?.product ?? '')}</p>
        <div class="field"><label for="r-series">Серия препарата</label><input class="input" id="r-series" placeholder="например, 45-26" value="${esc(st.series ?? '')}"></div>
        ${t === 'vet_test' ? `<p class="muted">Результат</p>${chipList([{ id: 'negative', name: 'Отрицательно' }, { id: 'positive', name: 'Положительно' }], 'testResult')}` : ''}`;
    } else if (t === 'insemination') {
      const b = bulls.find(x => x.id == st.bull);
      const kin = b && animal.father_id === b.id ? 'отец этой коровы' : b && mother?.father_id === b.id ? 'дед этой коровы по матери' : null;
      if (kin) warn = `<div class="tip alarm"><p class="tip-title">${icon('alarm')}${esc(b.name)} — ${kin}</p>
          <p class="why">Близкородственное спаривание: слабые телята и болезни. Выберите другого быка.</p>
          <label class="row"><input type="checkbox" id="r-kin" ${st.kinOk ? 'checked' : ''} style="width:24px;height:24px">Понимаю, всё равно записать</label></div>`;
      body = `<p class="tip-title">Бык ${esc(b?.name)} ${esc(b?.code)}</p>
        <p class="muted">Как выявили охоту</p>${chipList([{ id: 'наблюдение', name: 'Наблюдение' }, { id: 'синхронизация', name: 'Синхронизация' }], 'heat')}
        <label class="row" style="margin-top:12px"><input type="checkbox" id="r-sexed" ${st.sexed ? 'checked' : ''} style="width:24px;height:24px">Семя с заданным полом</label>`;
    } else if (t === 'pregnancy_check') {
      const lastCalv = events.find(e => e.type === 'calving');
      const ins = events.find(e => e.type === 'insemination' && (!lastCalv || e.event_date > lastCalv.event_date));
      st.insId = ins?.id;
      body = `<p class="tip-title">УЗИ: ${st.result === 'pregnant' ? 'стельная' : 'яловая'}</p>
        <p class="muted">${ins ? `По осеменению ${fmtDate(ins.event_date)}` : 'Осеменение в этом цикле не найдено — УЗИ запишется без привязки.'}</p>`;
    } else if (t === 'calving') {
      const lastLact = events.find(e => e.type === 'calving')?.data?.lactation_no ?? 0;
      st.lact ??= lastLact + 1;
      body = `<p class="tip-title">${st.calf === 'dead' ? 'Телёнок не выжил' : st.calf === 'M' ? 'Бычок' : 'Тёлочка'}</p>
        ${st.calf !== 'dead' ? `<div class="field"><label for="r-calfno">Номер ошейника телёнка</label><input class="input" id="r-calfno" inputmode="numeric" value="${esc(st.calfNo ?? '')}">
          <p class="help">Можно оставить пустым и дать номер позже.</p></div>
          <div class="field"><label for="r-weight">Вес, кг</label><input class="input" id="r-weight" inputmode="decimal" value="${esc(st.weight ?? '')}"></div>` : ''}
        <p class="muted">Ход отёла</p>${chipList([{ id: 'лёгкий', name: 'Лёгкий' }, { id: 'с помощью', name: 'С помощью' }, { id: 'тяжёлый', name: 'Тяжёлый' }], 'ease')}
        <div class="field" style="margin-top:12px"><label for="r-lact">Номер лактации</label><input class="input" id="r-lact" inputmode="numeric" value="${st.lact}"></div>`;
    } else if (t === 'movement') {
      const g = groups.find(x => x.id == st.group);
      body = `<p class="tip-title">В «${esc(g?.name)}»</p><p class="muted">Сейчас: «${esc(groups.find(x => x.id === animal.group_id)?.name ?? 'без группы')}»</p>
        <div class="field"><label for="r-reason">Основание</label><input class="input" id="r-reason" placeholder="например, запуск, по удою" value="${esc(st.reason ?? '')}"></div>`;
    } else if (t === 'disposal') {
      const k = DISPOSAL_KINDS.find(x => x.kind === st.kind);
      const ban = events.map(e => e.meat_ban_until ?? (e.type === 'treatment' ? e.milk_ban_until : null)).filter(x => x && x >= today()).sort().at(-1);
      if (ban && k.reason !== 'dead') warn = `<div class="tip alarm"><p class="tip-title">${icon('alarm')}Продавать на мясо нельзя до ${fmtDate(ban)}</p>
          <p class="why">Идёт срок ожидания после лечения.</p>
          <label class="row"><input type="checkbox" id="r-ban" ${st.banOk ? 'checked' : ''} style="width:24px;height:24px">Это не продажа на мясо — оформить</label></div>`;
      body = `<p class="tip-title">${esc(k?.name)}</p>
        <div class="field"><label for="r-cause">Причина</label><input class="input" id="r-cause" value="${esc(st.cause ?? '')}" required aria-describedby="r-cause-err"><p class="err" id="r-cause-err"></p></div>
        <div class="field"><label for="r-weight">Живой вес, кг</label><input class="input" id="r-weight" inputmode="decimal" value="${esc(st.weight ?? '')}"></div>
        <div class="field"><label for="r-act">Номер акта</label><input class="input" id="r-act" value="${esc(st.act ?? '')}"></div>`;
    } else if (t === 'note') {
      body = `<div class="field"><label for="r-text">Заметка</label><textarea class="input" id="r-text" required aria-describedby="r-text-err">${esc(st.text ?? '')}</textarea><p class="err" id="r-text-err"></p></div>`;
    }
    return `<div class="stack">${warn}${body}${date}<p class="err" id="r-err" role="alert"></p>
      <button class="btn primary block" id="r-save">${SAVE_LABEL[t]}</button>
      ${t === 'note' && types.length === 1 ? '' : back()}</div>`;
  }

  function read() {
    const v = id => $(`#${id}`, sh.el)?.value?.trim();
    st.date = v('r-date') || st.date;
    if ($('#r-drug', sh.el)) st.drug = +v('r-drug');
    for (const [k, id] of [['series', 'r-series'], ['calfNo', 'r-calfno'], ['weight', 'r-weight'], ['lact', 'r-lact'], ['reason', 'r-reason'], ['cause', 'r-cause'], ['act', 'r-act'], ['text', 'r-text'], ['notes', 'r-notes']])
      if ($(`#${id}`, sh.el)) st[k] = v(id);
    if ($('#r-kin', sh.el)) st.kinOk = $('#r-kin', sh.el).checked;
    if ($('#r-ban', sh.el)) st.banOk = $('#r-ban', sh.el).checked;
    if ($('#r-sexed', sh.el)) st.sexed = $('#r-sexed', sh.el).checked;
  }

  function bind(box) {
    $$('[data-type]', box).forEach(b => b.addEventListener('click', () => { Object.assign(st, { type: b.dataset.type, step: b.dataset.type === 'note' ? 3 : 2 }); draw(); }));
    for (const key of ['diagnosis', 'procedure', 'bull', 'result', 'calf', 'group', 'kind'])
      $$(`[data-${key}]`, box).forEach(b => b.addEventListener('click', () => { st[key] = b.dataset[key]; st.drug = undefined; st.step = 3; draw(); }));
    for (const key of ['heat', 'testResult', 'ease'])
      $$(`[data-${key.toLowerCase()}]`, box).forEach(b => b.addEventListener('click', () => {
        read(); st[key] = b.dataset[key.toLowerCase()];
        $$(`[data-${key.toLowerCase()}]`, box).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      }));
    $('#r-drug', box)?.addEventListener('change', () => { read(); draw(); });
    $('#r-date', box)?.addEventListener('change', () => { read(); if (st.type === 'treatment') draw(); });
    $('[data-back]', box)?.addEventListener('click', () => { read(); st.step = st.step === 3 && st.type !== 'note' ? 2 : 1; if (st.step === 1) st.type = null; draw(); });
    $('#r-save', box)?.addEventListener('click', e => save(e.currentTarget));
  }

  async function save(btn) {
    read();
    const err = $('#r-err', sh.el);
    err.textContent = '';
    const row = { animal_id: animal.id, type: st.type, event_date: st.date, data: {} };
    const t = st.type;
    if (t === 'treatment') {
      const dr = drugs.find(d => d.id == st.drug), dx = diagnoses.find(d => d.id == st.diagnosis);
      row.data = { diagnosis_id: dx.id, diagnosis: dx.name, drug_id: dr.id, drug: dr.name, dose: dr.dose, route: dr.route, course_days: dr.course_days, milk_withdrawal_days: dr.milk_withdrawal_days };
      row.milk_ban_until = dr.milk_withdrawal_days ? addDays(st.date, dr.course_days - 1 + dr.milk_withdrawal_days) : null;
      row.meat_ban_until = dr.meat_withdrawal_days ? addDays(st.date, dr.course_days - 1 + dr.meat_withdrawal_days) : null;
    } else if (t === 'disease') {
      const dx = diagnoses.find(d => d.id == st.diagnosis);
      row.data = { diagnosis_id: dx.id, diagnosis: dx.name, notes: st.notes || null };
    } else if (t === 'vaccination' || t === 'vet_test') {
      const p = procedures.find(x => x.id == st.procedure);
      if (t === 'vet_test' && !st.testResult) { err.textContent = 'Выберите результат: отрицательно или положительно.'; return; }
      row.data = { procedure_id: p.id, procedure: p.name, product: p.product, series: st.series || null, ...(t === 'vet_test' ? { result: st.testResult } : {}) };
    } else if (t === 'insemination') {
      if ($('#r-kin', sh.el) && !st.kinOk) { err.textContent = 'Бык родственный. Выберите другого быка или отметьте «Понимаю, всё равно записать».'; return; }
      row.data = { bull_id: +st.bull, heat_detection: st.heat ?? null, sexed_semen: !!st.sexed, technician: me.full_name };
    } else if (t === 'pregnancy_check') {
      row.data = { result: st.result, insemination_id: st.insId ?? null };
    } else if (t === 'calving') {
      const calf = st.calf === 'dead' ? { sex: 'M', alive: false } : { sex: st.calf, alive: true, inv_no: st.calfNo || null, weight_kg: st.weight ? +st.weight.replace(',', '.') : null };
      row.data = { lactation_no: +st.lact || null, ease: st.ease ?? null, calves: [calf] };
    } else if (t === 'movement') {
      // откуда переводим — запоминаем сразу: если без сети корову успеют перевести другие, это будет видно как конфликт
      row.data = { group_id: +st.group, from_group_id: animal.group_id ?? null, reason: st.reason || null };
    } else if (t === 'disposal') {
      if (!st.cause) { $('#r-cause-err', sh.el).textContent = 'Укажите причину: например, «низкая продуктивность».'; $('#r-cause', sh.el).setAttribute('aria-invalid', 'true'); $('#r-cause', sh.el).focus(); return; }
      if ($('#r-ban', sh.el) && !st.banOk) { err.textContent = 'Идёт срок ожидания. Отметьте, что это не продажа на мясо, или дождитесь даты.'; return; }
      const k = DISPOSAL_KINDS.find(x => x.kind === st.kind);
      row.data = { reason: k.reason, kind: k.kind, cause: st.cause, weight_kg: st.weight ? +st.weight.replace(',', '.') : null, act_no: st.act || null };
    } else if (t === 'note') {
      if (!st.text) { $('#r-text-err', sh.el).textContent = 'Напишите, что хотите запомнить.'; $('#r-text', sh.el).focus(); return; }
      row.data = { text: st.text };
    }
    await busy(btn, async () => {
      try { await saveWithUndo([row], `Записано: ${EVENT_TYPES[t].name.toLowerCase()}, корова ${animal.inv_no}.`, onSaved); }
      catch (ex) { err.textContent = humanError(ex); }
    });
  }

  draw();
}

// ---------- Экран «Записать»: выбрать корову или прививку группе ----------
export async function render(main, params, { setTitle, go }) {
  if (params[0] === 'group') return groupVaccination(main, decodeURIComponent(params[1] ?? ''), { setTitle });
  setTitle('Записать');
  main.innerHTML = `
    <section class="stack">
      <h2>Для какой коровы?</h2>
      <form class="input-group" id="f" role="search">
        <label class="sr-only" for="q">Номер ошейника, ИНЖ или кличка</label>
        <input class="input" id="q" placeholder="Номер, ИНЖ или кличка" inputmode="search" autocomplete="off">
        <a class="btn icon-btn" href="#/search/scan" aria-label="Сканировать бирку">${icon('scan')}</a>
      </form>
      <div id="res" aria-live="polite"></div>
      ${hasRole('zoo') ? `<div class="block"><h3>Контрольная дойка</h3>
        <p class="muted" style="margin:8px 0 12px">Удои вручную не вводятся — загрузите файл из доильной системы и лаборатории.</p>
        <a class="btn" href="#/milk">${icon('milk')}Загрузить файл удоев</a></div>` : ''}
      ${canWrite('vaccination') ? `<div class="block"><h3>Прививка или исследование группе</h3>
        <p class="muted" style="margin:8px 0 12px">Одной записью для всех коров группы — как по акту ветслужбы.</p>
        <a class="btn" href="#/record/group/">${icon('vaccination')}Записать группе</a></div>` : ''}
    </section>`;
  let timer;
  const run = async () => {
    const q = $('#q').value.trim(), box = $('#res');
    if (!q) { box.innerHTML = ''; return; }
    try {
      const rows = (await searchAnimals(q, { limit: 10 })).filter(a => a.status === 'active');
      box.innerHTML = rows.length ? `<ul class="list">${rows.map(a => `<li><button class="list-item" data-id="${a.id}">${tag(a.inv_no, { size: 'm' })}<span class="grow title">${esc(a.name ?? 'Без клички')}</span>${icon('record')}</button></li>`).join('')}</ul>`
        : empty('В стаде такой коровы нет. Проверьте номер на ошейнике.');
      $$('[data-id]', box).forEach(b => b.addEventListener('click', () => openRecord(rows.find(r => r.id === b.dataset.id), { onSaved: () => {} })));
    } catch (err) { box.innerHTML = failed(err); }
  };
  $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  $('#f').addEventListener('submit', e => { e.preventDefault(); run(); });
  $('#q').focus();
}

// Массовая прививка группы: группа → отметить коров → записать всем
async function groupVaccination(main, procName, { setTitle }) {
  setTitle('Прививка группе');
  if (!canWrite('vaccination')) { main.innerHTML = empty('Записи о прививках вносит ветврач.'); return; }
  const [groups, procedures] = await Promise.all([dict('groups'), dict('procedures')]);
  const st = { proc: procedures.find(p => p.name === procName)?.id ?? null, group: null, animals: [], checked: new Set() };
  const draw = () => {
    const p = procedures.find(x => x.id == st.proc);
    main.innerHTML = `<section class="stack">
      <div><p class="muted" style="margin-bottom:8px">Что делаем</p>
        <div class="chips">${procedures.filter(x => x.active).map(x => `<button class="chip" data-proc="${x.id}" aria-pressed="${String(x.id == st.proc)}">${esc(x.name)}</button>`).join('')}</div></div>
      <div><p class="muted" style="margin-bottom:8px">Группа</p>
        <div class="chips">${groups.map(g => `<button class="chip" data-group="${g.id}" aria-pressed="${String(g.id == st.group)}">${esc(g.name)}</button>`).join('')}</div></div>
      ${st.group ? `
        <div class="field"><label for="g-series">Серия препарата</label><input class="input" id="g-series" placeholder="например, 45-26"></div>
        <div class="field"><label for="g-date">Дата</label><input class="input" type="date" id="g-date" value="${today()}" max="${today()}"></div>
        ${p?.kind === 'test' ? `<p class="hint" style="display:flex">${icon('info', { size: 20 })}Исследование запишется с результатом «отрицательно». Положительные отметьте отдельно в паспорте коровы.</p>` : ''}
        <div class="row"><b class="grow">Коровы в группе: ${st.animals.length}</b><button class="btn quiet" id="g-all">${st.checked.size === st.animals.length ? 'Снять все' : 'Отметить все'}</button></div>
        <ul class="list">${st.animals.map(a => `<li><label class="list-item"><input type="checkbox" data-a="${a.id}" ${st.checked.has(a.id) ? 'checked' : ''} style="width:24px;height:24px">
          ${tag(a.inv_no)}<span class="grow">${esc(a.name ?? '')}</span></label></li>`).join('') || `<li>${empty('В этой группе сейчас нет коров.')}</li>`}</ul>
        <p class="err" id="g-err" role="alert" style="color:var(--alarm)"></p>
        <button class="btn primary block" id="g-save" ${!st.proc || !st.checked.size ? 'aria-disabled="true"' : ''}>${p?.kind === 'test' ? 'Записать исследование' : 'Записать прививку'} ${st.checked.size} ${plural(st.checked.size, 'корове', 'коровам', 'коровам')}</button>` : ''}
    </section>`;
    $$('[data-proc]', main).forEach(b => b.addEventListener('click', () => { st.proc = b.dataset.proc; draw(); }));
    $$('[data-group]', main).forEach(b => b.addEventListener('click', async () => {
      st.group = b.dataset.group;
      b.insertAdjacentHTML('afterend', '<span class="skeleton" style="display:block;height:48px;margin-top:8px" aria-label="Загрузка коров группы"></span>');
      try { st.animals = await listAnimals({ groupId: st.group }); }
      catch (err) { main.insertAdjacentHTML('beforeend', failed(err)); $('#retry', main)?.addEventListener('click', () => b.click()); return; }
      st.checked = new Set(st.animals.map(a => a.id));
      draw();
    }));
    $$('[data-a]', main).forEach(c => c.addEventListener('change', () => { c.checked ? st.checked.add(c.dataset.a) : st.checked.delete(c.dataset.a); draw(); }));
    $('#g-all', main)?.addEventListener('click', () => { st.checked = st.checked.size === st.animals.length ? new Set() : new Set(st.animals.map(a => a.id)); draw(); });
    $('#g-save', main)?.addEventListener('click', async e => {
      const err = $('#g-err');
      if (!st.proc) { err.textContent = 'Выберите, что делаем: прививку или исследование.'; return; }
      if (!st.checked.size) { err.textContent = 'Отметьте хотя бы одну корову.'; return; }
      const proc = procedures.find(x => x.id == st.proc);
      const type = proc.kind === 'test' ? 'vet_test' : 'vaccination';
      const date = $('#g-date').value || today(), series = $('#g-series').value.trim() || null;
      const rows = [...st.checked].map(id => ({ animal_id: id, type, event_date: date,
        data: { procedure_id: proc.id, procedure: proc.name, product: proc.product, series, ...(type === 'vet_test' ? { result: 'negative' } : {}) } }));
      await busy(e.currentTarget, async () => {
        try { await saveWithUndo(rows, `${proc.name}: записано ${rows.length} ${plural(rows.length, 'корове', 'коровам', 'коровам')}.`, () => {}); }
        catch (ex) { err.textContent = humanError(ex); }
      });
    });
  };
  draw();
}
