// Профиль: кто я, смена пароля, тема, режим обучения, выход.
import { me, changePassword, signOut } from '../api.js';
import { icon } from '../icons.js';
import { $, $$, esc, busy, toast, humanError } from '../ui.js';
import { ROLE_NAMES } from '../settings.js';
import { setForcedOffline } from '../offline.js';

export async function render(main, _p, { setTitle }) {
  setTitle('Профиль');
  const theme = localStorage.getItem('boviid-theme') ?? 'auto';
  const learn = document.body.classList.contains('learn');
  main.innerHTML = `
    <section class="block stack">
      <h2>${esc(me.full_name)}</h2>
      <p class="muted">Логин: <b>${esc(me.login)}</b></p>
      <p class="muted">Должность: ${esc(me.roles.map(r => ROLE_NAMES[r]).join(', '))}</p>
    </section>

    <div class="section-title"><h2>Тема</h2></div>
    <div class="chips" role="group" aria-label="Тема оформления">
      ${[['auto', 'Как в телефоне'], ['light', 'Светлая'], ['dark', 'Тёмная']].map(([v, n]) =>
        `<button class="chip" data-theme="${v}" aria-pressed="${String(theme === v)}">${n}</button>`).join('')}
    </div>

    <div class="section-title"><h2>Режим обучения</h2></div>
    <label class="block row" style="cursor:pointer">
      <input type="checkbox" id="learn" ${learn ? 'checked' : ''} style="width:24px;height:24px">
      <span class="grow">Показывать подсказки на экранах<br><span class="muted small">Удобно в первые дни работы.</span></span>
    </label>

    <div class="section-title"><h2>Работа без сети</h2></div>
    <label class="block row" style="cursor:pointer">
      <input type="checkbox" id="offline" ${localStorage.getItem('boviid-offline') === '1' ? 'checked' : ''} style="width:24px;height:24px">
      <span class="grow">Режим без сети<br><span class="muted small">Сайт ведёт себя так, будто интернета нет: записи копятся на телефоне. Выключите — и они уйдут в базу. Удобно, чтобы показать работу в коровнике без связи.</span></span>
    </label>

    <div class="section-title"><h2>Сменить пароль</h2></div>
    <form class="block stack" id="pw" novalidate>
      <div class="field"><label for="p1">Новый пароль</label>
        <input class="input" id="p1" type="password" autocomplete="new-password" aria-describedby="p-help p-err">
        <p class="help" id="p-help">Не короче 8 символов, буквы и цифры.</p></div>
      <div class="field"><label for="p2">Повторите пароль</label>
        <input class="input" id="p2" type="password" autocomplete="new-password" aria-describedby="p-err"></div>
      <p class="err" id="p-err" role="alert" style="color:var(--alarm)"></p>
      <button class="btn primary" id="p-save">Сменить пароль</button>
    </form>

    <div style="margin-top:32px"><button class="btn danger block" id="out">${icon('logout')}Выйти</button></div>`;

  $$('[data-theme]', main).forEach(b => b.addEventListener('click', () => {
    const v = b.dataset.theme;
    v === 'auto' ? localStorage.removeItem('boviid-theme') : localStorage.setItem('boviid-theme', v);
    v === 'auto' ? delete document.documentElement.dataset.theme : (document.documentElement.dataset.theme = v);
    $$('[data-theme]', main).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $('#offline').addEventListener('change', e => {
    setForcedOffline(e.target.checked);
    toast(e.target.checked ? 'Режим без сети включён: записи сохраняются на телефоне.' : 'Сеть включена: записи из очереди отправляются.');
  });
  $('#learn').addEventListener('change', e => {
    document.body.classList.toggle('learn', e.target.checked);
    localStorage.setItem('boviid-learn', e.target.checked ? '1' : '0');
  });
  $('#pw').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#p-err'), p = $('#p1').value;
    err.textContent = '';
    if (p.length < 8 || !/\d/.test(p) || !/[A-Za-zА-Яа-яЁё]/.test(p)) { err.textContent = 'Нужно не меньше 8 символов, и буквы, и цифры.'; return; }
    if (p !== $('#p2').value) { err.textContent = 'Пароли не совпадают. Введите одинаково в оба поля.'; return; }
    await busy($('#p-save'), async () => {
      try { await changePassword(p); $('#pw').reset(); toast('Пароль сменён.'); }
      catch (ex) { err.textContent = ex.code === 'same_password' ? 'Это ваш текущий пароль. Придумайте новый.' : humanError(ex); }
    });
  });
  $('#out').addEventListener('click', () => signOut());
}
