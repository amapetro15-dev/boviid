// «Мой день»: приветствие, поиск, советы системы своей должности, задачи, недавние коровы.
import { me, tips, isManager } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, tag, empty, failed, fmtNum, hint, countUp } from '../ui.js';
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
      drawTips(area, all);
    } catch (err) {
      area.innerHTML = failed(err);
      $('#retry')?.addEventListener('click', load);
    }
  };
  load();
}

// ---------- Советы с выбором: по классу (срочно / важно / к сведению) и по виду ----------
const LEVELS = [['all', 'Все'], ['alarm', 'Срочно'], ['warn', 'Важно'], ['info', 'К сведению']];
// выбор запоминается: вернулись из паспорта — фильтр тот же
const filterState = () => { try { return JSON.parse(sessionStorage.getItem('boviid-tip-filter')) ?? {}; } catch { return {}; } };
const saveFilter = f => sessionStorage.setItem('boviid-tip-filter', JSON.stringify(f));

function drawTips(area, all) {
  if (!all.length) {
    area.innerHTML = `<div class="section-title"><h2>Сейчас важно</h2></div>${empty('Сегодня срочного нет. Советы появятся, когда в данных что-то потребует внимания.')}`;
    return;
  }
  const f = { level: 'all', kind: 'all', ...filterState() };
  const byLevel = l => l === 'all' ? all : all.filter(t => t.level === l);
  if (!byLevel(f.level).length) f.level = 'all';
  const kinds = {};
  for (const t of byLevel(f.level)) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
  if (f.kind !== 'all' && !kinds[f.kind]) f.kind = 'all';
  const list = byLevel(f.level).filter(t => f.kind === 'all' || t.kind === f.kind);

  area.innerHTML = `
    ${isManager() ? managerSummary(all) : ''}
    <div class="section-title" id="tips-title"><h2>${isManager() ? 'Советы' : 'Сейчас важно'}</h2><span class="muted num"><span data-count="${list.length}" data-count-key="tips-${f.level}-${f.kind}">${fmtNum(list.length)}</span> из ${fmtNum(all.length)}</span></div>
    <div class="stack" style="margin-bottom:16px">
      <div class="chips" role="group" aria-label="Насколько срочно">
        ${LEVELS.filter(([l]) => byLevel(l).length).map(([l, name]) =>
          `<button class="chip small" data-level="${l}" aria-pressed="${f.level === l}">${l !== 'all' ? icon(LEVEL_ICON[l], { size: 18 }) : ''}${name} <span class="num muted">${fmtNum(byLevel(l).length)}</span></button>`).join('')}
      </div>
      <div class="field">
        <label for="tip-kind">Вид совета</label>
        <select class="input" id="tip-kind">
          <option value="all">Все виды (${fmtNum(byLevel(f.level).length)})</option>
          ${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${esc(KIND_NAMES[k] ?? k)} (${fmtNum(n)})</option>`).join('')}
        </select>
      </div>
      ${hint('Выберите класс и вид совета, чтобы видеть только нужное. Выбор сохранится, пока открыт сайт.')}
    </div>
    ${list.length ? `
      <div class="tips appear">${list.slice(0, FIRST).map(tipCard).join('')}</div>
      ${list.length > FIRST ? `
        <button class="btn block" data-more style="margin-top:12px">Показать ещё ${fmtNum(list.length - FIRST)}</button>
        <div data-rest hidden><ul class="list" style="margin-top:12px">${list.slice(FIRST).map(compactRow).join('')}</ul></div>` : ''}`
      : empty('По этому выбору советов нет.')}`;

  countUp(area);
  const redraw = changes => { saveFilter({ ...f, ...changes }); drawTips(area, all); };
  area.querySelectorAll('[data-level]').forEach(b => b.addEventListener('click', () => redraw({ level: b.dataset.level, kind: 'all' })));
  $('#tip-kind', area).addEventListener('change', e => redraw({ kind: e.target.value }));
  area.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => {
    redraw({ level: 'all', kind: b.dataset.kind });
    $('#tips-title')?.scrollIntoView({ block: 'start' });
  }));
  area.querySelector('[data-more]')?.addEventListener('click', e => {
    e.currentTarget.remove();
    area.querySelector('[data-rest]').hidden = false;
  });
}

// Руководитель: сводка по видам советов; нажатие на строку показывает эти советы ниже
function managerSummary(all) {
  const byKind = {};
  for (const t of all) (byKind[t.kind] ??= []).push(t);
  const order = Object.entries(byKind).sort((a, b) => rank(a[1][0].level) - rank(b[1][0].level) || b[1].length - a[1].length);
  return `
    <div class="section-title"><h2>Сводка советов по ферме</h2><span class="muted num">${fmtNum(all.length)}</span></div>
    <ul class="list">${order.map(([kind, list]) => `
      <li><button class="list-item" data-kind="${kind}">
        <span style="color:var(--${list[0].level === 'alarm' ? 'alarm' : list[0].level === 'warn' ? 'earth' : 'sky'})">${icon(LEVEL_ICON[list[0].level])}</span>
        <span class="grow">${esc(KIND_NAMES[kind] ?? kind)}<br><span class="muted small">Видят: ${esc([...new Set(list[0].roles)].map(r => ROLE_NAMES[r]).join(', '))}</span></span>
        <b class="num">${fmtNum(list.length)}</b>${icon('next')}
      </button></li>`).join('')}</ul>`;
}

const rank = l => ({ alarm: 0, warn: 1, info: 2 })[l];
const compactRow = t => t.animal_id
  ? `<li><a class="list-item" href="#/cow/${t.animal_id}">
      ${tag(t.inv_no)}<span class="grow"><span class="title">${esc(t.title)}</span><br><span class="muted small">${esc(t.why)}</span></span>${icon('next')}</a></li>`
  : `<li><div class="list-item"><span class="grow"><span class="title">${esc(t.title)}</span><br><span class="muted small">${esc(t.why)}</span></span></div></li>`;
