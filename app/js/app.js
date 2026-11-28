// Оболочка приложения: вход, меню по должности, переходы между экранами (адрес вида #/cow/<id>).
import { sb, me, loadMe, isManager, hasRole } from './api.js';
import { icon } from './icons.js';
import { $, esc } from './ui.js';
import { ROLE_NAMES } from './settings.js';
import * as login from './views/login.js';

const VIEWS = {
  day: () => import('./views/day.js'),
  search: () => import('./views/search.js'),
  cow: () => import('./views/passport.js'),
  record: () => import('./views/record.js'),
  herd: () => import('./views/herd.js'),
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
          <span id="net" class="net" role="status"></span>
        </header>
        <main id="main" tabindex="-1"></main>
      </div>
    </div>`;
  updateNet();
}

// Индикатор сети: словами и иконкой. Очередь офлайн-записей добавится на шаге 8.
export function updateNet(pending = 0) {
  const el = $('#net');
  if (!el) return;
  if (!navigator.onLine) { el.className = 'net off'; el.innerHTML = `${icon('offline', { size: 18 })}Нет сети${pending ? `. В очереди: ${pending}` : ''}`; }
  else if (pending) { el.className = 'net sync'; el.innerHTML = `${icon('sync', { size: 18 })}Отправка: ${pending}`; }
  else { el.className = 'net'; el.innerHTML = `${icon('online', { size: 18 })}В сети`; }
}
addEventListener('online', () => updateNet());
addEventListener('offline', () => updateNet());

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
  if (name === 'manage' && !isManager()) return go('day');
  // подсветка пункта меню
  document.querySelectorAll('[data-nav]').forEach(a => {
    const on = a.dataset.nav === name || a.dataset.nav === `${name}/${params[0]}` || (name === 'cow' && a.dataset.nav === 'search');
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  cleanup?.();
  const main = $('#main');
  main.className = ['herd', 'manage'].includes(name) ? 'wide' : '';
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
addEventListener('hashchange', route);

// Старт: есть вход — показываем приложение, нет — экран входа
async function start() {
  if (localStorage.getItem('boviid-learn') === '1') document.body.classList.add('learn');
  try { await loadMe(); } catch { /* нет сети — покажем вход */ }
  if (!me || me.must_change_password) {
    return login.render($('#root'), { onDone: start, mustChange: !!me?.must_change_password });
  }
  renderShell();
  route();
}

// Если вход закончился (выход в другой вкладке, смена пароля руководителем) — вернуть к входу
sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') start(); });

export const roleLine = () => me ? me.roles.map(r => ROLE_NAMES[r]).join(', ') : '';
export { hasRole };
start();
