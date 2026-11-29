// Оболочка приложения: вход, меню по должности, переходы между экранами (адрес вида #/cow/<id>).
import { sb, me, loadMe, isManager, hasRole, refreshIndex, sync, deleteEvents } from './api.js';
import { icon } from './icons.js';
import { $, $$, esc, sheet, closeSheet, toast, humanError } from './ui.js';
import { onQueueChange, refreshQueueState, isOnline, forcedOffline, setForcedOffline } from './offline.js';
import { ROLE_NAMES } from './settings.js';
import * as login from './views/login.js';

const VIEWS = {
  day: () => import('./views/day.js'),
  verify: () => import('./views/verify.js'),
  search: () => import('./views/search.js'),
  cow: () => import('./views/passport.js'),
  record: () => import('./views/record.js'),
  herd: () => import('./views/herd.js'),
  milk: () => import('./views/milk.js'),
  manage: () => import('./views/manage.js'),
  profile: () => import('./views/profile.js'),
};

// Пункты меню: на телефоне не больше 5, у руководителя на компьютере ещё «Управление»
function navItems() {
  return [
    { id: 'day', name: 'Мой день', icon: 'day' },
    { id: 'search', name: 'Найти', icon: 'search' },
    { id: 'record', name: 'Записать', icon: 'record' },
    { id: 'herd', name: 'Стадо', icon: 'herd' },
    { id: 'profile', name: 'Профиль', icon: 'profile' },
  ];
}

export function go(path) { location.hash = '#/' + path; }

function renderShell() {
  const items = navItems();
  $('#root').innerHTML = `
    <div class="shell">
      <nav class="nav" aria-label="Главное меню">
        <span class="brand"><span class="tag brand-tag">BoviID</span></span>
        ${items.map(i => `<a href="#/${i.id}" data-nav="${i.id}">${icon(i.icon)}<span>${i.name}</span></a>`).join('')}
        ${isManager() ? `
          <a href="#/manage/staff" data-nav="manage/staff" class="nav-sub">${icon('users')}<span>Сотрудники</span></a>
          <a href="#/manage/animals" data-nav="manage/animals" class="nav-sub">${icon('herd')}<span>Реестр коров</span></a>
          <a href="#/manage/dicts" data-nav="manage/dicts" class="nav-sub">${icon('dict')}<span>Справочники</span></a>` : ''}
      </nav>
      <div class="page">
        <header class="topbar">
          <h1 id="page-title">BoviID</h1>
          <button id="net" class="net" aria-live="polite" title="Состояние сети и очередь записей"></button>
        </header>
        <main id="main" tabindex="-1"></main>
      </div>
    </div>`;
  updateNet();
}

// Индикатор сети: «В сети» / «Отправка: N» / «Нет сети. В очереди: N» / «Не отправлено: N». Нажатие — очередь.
let queueState = { pending: 0, conflicts: 0, items: [] };
export function updateNet() {
  const el = $('#net');
  if (!el) return;
  const { pending, conflicts } = queueState;
  const tail = conflicts ? `. Не отправлено: ${conflicts}` : '';
  if (!isOnline()) {
    el.className = 'net off';
    el.innerHTML = `${icon('offline', { size: 18 })}${forcedOffline() ? 'Режим без сети' : 'Нет сети'}${pending ? `. В очереди: ${pending}` : ''}${tail}`;
  } else if (pending) { el.className = 'net sync'; el.innerHTML = `${icon('sync', { size: 18 })}Отправка: ${pending}${tail}`; }
  else if (conflicts) { el.className = 'net off'; el.innerHTML = `${icon('alarm', { size: 18 })}Не отправлено: ${conflicts}`; }
  else { el.className = 'net'; el.innerHTML = `${icon('online', { size: 18 })}В сети`; }
}
onQueueChange(state => { queueState = state; updateNet(); if ($('#queue-list')) drawQueue(); });
addEventListener('online', () => updateNet());
addEventListener('offline', () => updateNet());

// Очередь записей: что ждёт отправки и что требует решения
function openQueue() {
  sheet({ title: 'Записи на телефоне', body: '<div id="queue-list"></div>' });
  drawQueue();
}
function drawQueue() {
  const box = $('#queue-list');
  if (!box) return;
  const { items } = queueState;
  box.innerHTML = `<div class="stack">
    <p class="muted">${isOnline() ? 'Сеть есть.' : 'Сети нет.'} Записи без сети хранятся на этом телефоне и уходят в базу сами, как только сеть появится. Дублей не будет.</p>
    ${items.length ? `<ul class="list">${items.map(i => `<li><div class="list-item" style="align-items:flex-start">
        ${icon(i.status === 'conflict' ? 'alarm' : 'sync')}
        <div class="grow"><p class="title">${esc(i.label ?? i.row.type)}</p>
          <p class="muted small">${new Date(i.created).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</p>
          ${i.status === 'conflict' ? `<p class="small" style="color:var(--alarm)">${esc(i.error)}</p>
            <div class="row wrap" style="margin-top:8px"><button class="btn" data-force="${i.id}">Отправить всё равно</button>
            <button class="btn danger" data-drop="${i.id}">Удалить запись</button></div>` : '<p class="small muted">Ждёт отправки</p>'}
        </div></div></li>`).join('')}</ul>` : '<p>Очередь пуста: всё отправлено.</p>'}
    ${isOnline() && queueState.pending ? '<button class="btn primary block" data-sync>Отправить сейчас</button>' : ''}
  </div>`;
  $$('[data-force]', box).forEach(b => b.addEventListener('click', () => sync({ force: [b.dataset.force] })));
  $$('[data-drop]', box).forEach(b => b.addEventListener('click', async () => {
    try { await deleteEvents([b.dataset.drop]); toast('Запись удалена с телефона.'); } catch (e) { toast(humanError(e), { kind: 'error' }); }
  }));
  $('[data-sync]', box)?.addEventListener('click', () => sync());
}

export function setTitle(text) {
  const h = $('#page-title');
  if (h) h.textContent = text;
  document.title = `${text} — BoviID`;
}

let cleanup = null;
async function route() {
  if (!me) return;
  const [first, ...params] = location.hash.replace(/^#\/?/, '').split('/');
  const name = VIEWS[first] ? first : 'day';
  const loader = VIEWS[name] ?? VIEWS.day;
  // проверка паспорта по QR — отдельная страница без меню (как без входа)
  if (name === 'verify') { cleanup?.(); cleanup = null; return (await VIEWS.verify()).render($('#root'), params); }
  if (!$('#main')) { renderShell(); $('#net').addEventListener('click', openQueue); refreshQueueState(); }
  if (name === 'manage' && !isManager()) return go('day');
  // подсветка пункта меню
  document.querySelectorAll('[data-nav]').forEach(a => {
    const on = a.dataset.nav === name || a.dataset.nav === `${name}/${params[0]}` || (name === 'cow' && a.dataset.nav === 'search');
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  cleanup?.();
  const main = $('#main');
  main.className = ['herd', 'manage'].includes(name) ? 'wide' : '';
  void main.offsetWidth; main.classList.add('enter');   // мягкое появление экрана (250 мс)
  main.innerHTML = '';
  try {
    const view = await loader();
    cleanup = await view.render(main, params, { go, setTitle }) ?? null;
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="state error" role="alert">${icon('alarm', { size: 32 })}<p>Экран не открылся: ${esc(e.message)}</p></div>`;
  }
  main.focus({ preventScroll: true });
  scrollTo(0, 0);
}
// со страницы проверки по QR (открыта без входа) — в приложение: сначала вход
addEventListener('hashchange', () => (!me && !location.hash.startsWith('#/verify/') ? start() : route()));
document.addEventListener('visibilitychange', () => document.documentElement.classList.toggle('tab-hidden', document.hidden));

// Старт: есть вход — показываем приложение, нет — экран входа
async function start() {
  if (localStorage.getItem('boviid-learn') === '1') document.body.classList.add('learn');
  if (location.hash.startsWith('#/verify/')) {
    const view = await VIEWS.verify();
    return view.render($('#root'), location.hash.split('/')[2]);
  }
  try { await loadMe(); } catch { /* нет сети — покажем вход */ }
  if (!me || me.must_change_password) {
    return login.render($('#root'), { onDone: start, mustChange: !!me?.must_change_password });
  }
  renderShell();
  $('#net').addEventListener('click', openQueue);
  refreshQueueState();
  route();
  if (isOnline()) { refreshIndex().catch(() => {}); sync(); }
}

// Если вход закончился (выход в другой вкладке, смена пароля руководителем) — вернуть к входу
sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') start(); });

// Работа без сети после перезапуска: сайт и данные берутся с телефона (sw.js + IndexedDB)
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
export { setForcedOffline };

export const roleLine = () => me ? me.roles.map(r => ROLE_NAMES[r]).join(', ') : '';
export { hasRole };
start();
