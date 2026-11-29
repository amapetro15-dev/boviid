// Вход по логину и паролю и обязательная смена временного пароля.
import { signIn, signOut, loadMe, changePassword, me } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, busy, humanError } from '../ui.js';
import { LOGIN_MAX_TRIES, LOGIN_LOCK_SECONDS } from '../settings.js';
import { mountScene } from '../login-scene.js';

let loginPassword = '';   // пароль, с которым вошли, — только в памяти, чтобы не «сменить» на него же
let unmountScene = () => {};   // 3D-сцена входа: выгружается сразу после входа

export function render(root, { onDone: done, mustChange }) {
  const onDone = () => { unmountScene(); done(); };
  if (mustChange) return renderChange(root, onDone);
  root.innerHTML = `
    <div class="login login-scene">
      <div class="scene" id="scene" aria-hidden="true"></div>
      <main class="login-side" id="main">
      <form id="login-form" class="stack" novalidate>
        <span class="tag brand-tag">BoviID</span>
        <p class="muted">Паспорт каждой коровы</p>
        <div class="field">
          <label for="login">Логин</label>
          <input class="input" id="login" name="username" autocomplete="username" autocapitalize="none" spellcheck="false"
                 placeholder="vet.saparova" required aria-describedby="login-err">
        </div>
        <div class="field">
          <label for="password">Пароль</label>
          <div class="input-group">
            <input class="input" id="password" name="password" type="password" autocomplete="current-password" required aria-describedby="login-err">
            <button type="button" class="btn icon-btn" id="toggle" aria-label="Показать пароль" aria-pressed="false">${icon('eye')}</button>
          </div>
        </div>
        <p class="err" id="login-err" role="alert" style="color:var(--alarm)"></p>
        <button class="btn primary block" id="submit">Войти</button>
        <p class="muted small">Забыли пароль? Его сбросит руководитель в разделе «Сотрудники».</p>
      </form>
      </main>
    </div>`;
  unmountScene();
  unmountScene = mountScene($('#scene'));
  const form = $('#login-form'), err = $('#login-err'), pass = $('#password');
  $('#toggle').addEventListener('click', e => {
    const show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    e.currentTarget.setAttribute('aria-pressed', String(show));
    e.currentTarget.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    e.currentTarget.innerHTML = icon(show ? 'eyeOff' : 'eye');
  });
  $('#login').focus();

  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    const lock = Number(localStorage.getItem('boviid-lock') || 0);
    if (Date.now() < lock) { err.textContent = `Слишком много попыток. Подождите ${Math.ceil((lock - Date.now()) / 1000)} с.`; return; }
    const login = $('#login').value.trim(), password = pass.value;
    if (!login || !password) { err.textContent = 'Введите логин и пароль.'; return; }
    await busy($('#submit'), async () => {
      const { error } = await signIn(login, password);
      if (error) {
        const tries = Number(localStorage.getItem('boviid-tries') || 0) + 1;
        localStorage.setItem('boviid-tries', tries);
        if (tries >= LOGIN_MAX_TRIES) {
          localStorage.setItem('boviid-lock', Date.now() + LOGIN_LOCK_SECONDS * 1000);
          localStorage.setItem('boviid-tries', 0);
          err.textContent = `${LOGIN_MAX_TRIES} неудачных попыток. Вход закрыт на ${LOGIN_LOCK_SECONDS} с.`;
        } else {
          err.textContent = /fetch|network/i.test(error.message)
            ? 'Нет связи с сервером. Проверьте интернет.'
            : `Неверный логин или пароль. Проверьте раскладку и Caps Lock. Осталось попыток: ${LOGIN_MAX_TRIES - tries}.`;
        }
        return;
      }
      localStorage.setItem('boviid-tries', 0);
      loginPassword = password;
      await loadMe();
      if (!me) { err.textContent = 'Доступ отключён. Обратитесь к руководителю.'; await signOut(); return; }
      if (me.must_change_password) return renderChange(root, onDone);
      onDone();
    }, 'Вхожу…');
  });
}

function renderChange(root, onDone) {
  unmountScene();
  root.innerHTML = `
    <div class="login" id="main">
      <form id="change-form" class="stack" novalidate>
        <h1>Придумайте свой пароль</h1>
        <p class="muted">${esc(me?.full_name ?? '')}, вы вошли с временным паролем. Его выдал руководитель — смените его на свой.</p>
        <div class="field">
          <label for="new1">Новый пароль</label>
          <input class="input" id="new1" type="password" autocomplete="new-password" aria-describedby="new-help change-err" required>
          <p class="help" id="new-help">Не короче 8 символов, буквы и цифры.</p>
        </div>
        <div class="field">
          <label for="new2">Повторите пароль</label>
          <input class="input" id="new2" type="password" autocomplete="new-password" aria-describedby="change-err" required>
        </div>
        <p class="err" id="change-err" role="alert" style="color:var(--alarm)"></p>
        <button class="btn primary block" id="save">Сохранить пароль</button>
        <button type="button" class="btn quiet block" id="out">Выйти</button>
      </form>
    </div>`;
  const err = $('#change-err');
  $('#new1').focus();
  $('#out').addEventListener('click', () => signOut());
  $('#change-form').addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    const p = $('#new1').value;
    if (p.length < 8 || !/\d/.test(p) || !/[A-Za-zА-Яа-яЁё]/.test(p)) { err.textContent = 'Нужно не меньше 8 символов, и буквы, и цифры.'; return; }
    if (p !== $('#new2').value) { err.textContent = 'Пароли не совпадают. Введите одинаково в оба поля.'; return; }
    await busy($('#save'), async () => {
      try {
        await changePassword(p, loginPassword);
        loginPassword = '';
        onDone();
      } catch (ex) {
        err.textContent = /session/i.test(ex.message)
          ? 'Вход устарел: пароль за это время сменили. Войдите заново.'
          : humanError(ex);
      }
    });
  });
}
