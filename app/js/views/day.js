// «Мой день»: приветствие, поиск, советы системы своей должности, задачи, недавние коровы.
import { me, tips, isManager } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, tag, empty, failed, fmtNum, hint } from '../ui.js';
import { ROLE_NAMES } from '../settings.js';
import { recentCows } from './search.js';

const KIND_NAMES = {
  milk_drop: 'Удой упал', withdrawal_end: 'Кончается срок ожидания', revaccination: 'Плановые мероприятия',
  repeat_disease: 'Повторные болезни', positive_test: 'Положительный анализ', to_inseminate: 'Пора осеменять',
  preg_check: 'Проверить стельность', calving_overdue: 'Отёл просрочен', calving_soon: 'Скоро отёл',
  dry_off: 'Пора в сухостой', low_yield_high: 'Низкий удой в «Раздое»', sale_ban: 'Продажа на мясо запрещена',
  cull_candidate: 'Кандидаты на выбраковку', incomplete: 'Неполная история',
};
const LEVEL_ICON = { alarm: 'alarm', warn: 'warning', info: 'info' };
const FIRST = 6;   // столько советов показываем сразу, остальные — по кнопке

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
}

// Карточка совета: что случилось, почему (с цифрами), что сделать
export function tipCard(t) {
  const target = t.animal_id ? `#/cow/${t.animal_id}` : t.kind === 'revaccination' ? `#/record/group/${encodeURIComponent(t.title.split(':')[0])}` : '';
  // сначала «что случилось» во всю ширину, под ним — какая корова (на узком экране заголовок не зажат)
  return `<article class="tip ${t.level}">
    <p class="tip-title">${icon(LEVEL_ICON[t.level])}${esc(t.title)}</p>
    ${t.animal_id ? `<div class="tip-head">
      <a href="#/cow/${t.animal_id}" class="tag-link">${tag(t.inv_no, { size: 'm' })}</a>
      <p class="muted">${esc(t.animal_name ?? 'без клички')}${t.group_name ? `, ${esc(t.group_name)}` : ''}</p>
    </div>` : ''}
    <p class="why"><b>Почему:</b> ${esc(t.why)}</p>
    ${target ? `<a class="btn ${t.level === 'alarm' ? 'primary' : ''}" href="${target}">${esc(t.action)}</a>` : `<p><b>Что сделать:</b> ${esc(t.action)}</p>`}
  </article>`;
}

export async function render(main, _params, { setTitle }) {
  setTitle('Мой день');
  const first = (me.full_name ?? '').split(/\s+/)[0];
  const dateText = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  main.innerHTML = `
    <section class="stack">
      <div>
        <h2>${greeting()}, ${esc(first)}</h2>
        <p class="muted">${dateText[0].toUpperCase() + dateText.slice(1)}. ${esc(me.roles.map(r => ROLE_NAMES[r]).join(', '))}</p>
      </div>
      <form class="input-group" id="q-form" role="search">
        <label class="sr-only" for="q">Номер ошейника, ИНЖ или кличка</label>
        <input class="input" id="q" placeholder="Номер, ИНЖ или кличка" inputmode="search" autocomplete="off">
        <a class="btn icon-btn" href="#/search/scan" aria-label="Сканировать бирку">${icon('scan')}</a>
      </form>
      ${hint('Введите номер с ошейника и нажмите «Ввод» — откроется паспорт коровы. Кнопка справа включает камеру.')}
    </section>
    <div id="tips-area" aria-live="polite">${'<div class="skeleton" style="height:120px;margin-top:24px"></div>'.repeat(2)}</div>
    <div id="recent"></div>`;

  $('#q-form').addEventListener('submit', e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) location.hash = `#/search/${encodeURIComponent(q)}`; });

  const recent = recentCows();
  if (recent.length) $('#recent').innerHTML = `
    <div class="section-title"><h2>Недавние коровы</h2></div>
    <div class="row wrap">${recent.map(c => `<a href="#/cow/${c.id}" class="btn">${tag(c.inv_no)}<span>${esc(c.name ?? '')}</span></a>`).join('')}</div>`;

  const load = async () => {
    const area = $('#tips-area');
    try {
      const all = await tips();
      area.innerHTML = isManager() ? managerView(all) : fieldView(all);
      area.querySelector('[data-more]')?.addEventListener('click', e => {
        e.currentTarget.remove();
        area.querySelector('[data-rest]').hidden = false;
      });
    } catch (err) {
      area.innerHTML = failed(err);
      $('#retry')?.addEventListener('click', load);
    }
  };
  load();
}

// Полевые должности: срочное карточками, плановое — задачами
function fieldView(all) {
  const animalTips = all.filter(t => t.animal_id);
  const tasks = all.filter(t => !t.animal_id);
  const urgent = animalTips.filter(t => t.level !== 'info');
  const info = animalTips.filter(t => t.level === 'info');
  const list = [...urgent, ...info];
  if (!list.length && !tasks.length)
    return `<div class="section-title"><h2>Сейчас важно</h2></div>${empty('Сегодня срочного нет. Советы появятся, когда в данных что-то потребует внимания.')}`;
  return `
    ${list.length ? `
      <div class="section-title"><h2>Сейчас важно</h2><span class="muted num">${fmtNum(list.length)}</span></div>
      ${hint('Совет системы: что случилось, почему (с цифрами) и что сделать. Нажмите на бирку — откроется паспорт.')}
      <div class="tips appear">${list.slice(0, FIRST).map(tipCard).join('')}</div>
      ${list.length > FIRST ? `
        <button class="btn block" data-more style="margin-top:12px">Показать ещё ${fmtNum(list.length - FIRST)}</button>
        <div data-rest hidden><ul class="list" style="margin-top:12px">${list.slice(FIRST).map(compactRow).join('')}</ul></div>` : ''}` : ''}
    ${tasks.length ? `
      <div class="section-title"><h2>Задачи</h2></div>
      <div class="tips">${tasks.map(tipCard).join('')}</div>` : ''}`;
}

// Руководитель: сводка по всем советам + срочное
function managerView(all) {
  const byKind = {};
  for (const t of all) (byKind[t.kind] ??= []).push(t);
  const order = Object.entries(byKind).sort((a, b) => rank(a[1][0].level) - rank(b[1][0].level) || b[1].length - a[1].length);
  const alarms = all.filter(t => t.level === 'alarm' && t.animal_id);
  const cull = byKind.cull_candidate ?? [];
  return `
    <div class="section-title"><h2>Сводка советов по ферме</h2><span class="muted num">${fmtNum(all.length)}</span></div>
    <ul class="list">${order.map(([kind, list]) => `
      <li><div class="list-item">
        <span style="color:var(--${list[0].level === 'alarm' ? 'alarm' : list[0].level === 'warn' ? 'earth' : 'sky'})">${icon(LEVEL_ICON[list[0].level])}</span>
        <span class="grow">${esc(KIND_NAMES[kind] ?? kind)}<br><span class="muted small">Видят: ${esc([...new Set(list[0].roles)].map(r => ROLE_NAMES[r]).join(', '))}</span></span>
        <b class="num">${fmtNum(kind === 'revaccination' ? list.length : list.length)}</b>
      </div></li>`).join('')}</ul>
    ${alarms.length ? `
      <div class="section-title"><h2>Срочное</h2><span class="muted num">${fmtNum(alarms.length)}</span></div>
      <div class="tips appear">${alarms.slice(0, FIRST).map(tipCard).join('')}</div>
      ${alarms.length > FIRST ? `<button class="btn block" data-more style="margin-top:12px">Показать ещё ${fmtNum(alarms.length - FIRST)}</button>
        <div data-rest hidden><ul class="list" style="margin-top:12px">${alarms.slice(FIRST).map(compactRow).join('')}</ul></div>` : ''}` : ''}
    ${cull.length ? `
      <div class="section-title"><h2>Кандидаты на выбраковку</h2><span class="muted num">${fmtNum(cull.length)}</span></div>
      <ul class="list">${cull.slice(0, 20).map(compactRow).join('')}</ul>` : ''}`;
}

const rank = l => ({ alarm: 0, warn: 1, info: 2 })[l];
const compactRow = t => `<li><a class="list-item" href="#/cow/${t.animal_id}">
  ${tag(t.inv_no)}<span class="grow"><span class="title">${esc(t.title)}</span><br><span class="muted small">${esc(t.why)}</span></span>${icon('next')}</a></li>`;
