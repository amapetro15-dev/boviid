// Временная страница первого входа (до сайта из шага 7): войти по логину и сменить временный пароль.
// Запуск:  npm run first-login  → открыть http://localhost:5174
// Берёт из .env только адрес проекта и ПУБЛИЧНЫЙ ключ (их и так видит любой браузер). Секретный ключ не используется.

import { createServer } from 'node:http';
import { requireEnv } from './lib/env.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY } = requireEnv('SUPABASE_URL', 'SUPABASE_ANON_KEY');
const PORT = 5174;

const page = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BoviID — первый вход</title>
<style>
  body{font:16px/1.5 system-ui,sans-serif;max-width:420px;margin:48px auto;padding:0 16px;color:#1f2a1f}
  h1{font-size:22px} label{display:block;margin:16px 0 4px;font-weight:600}
  input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #8a9a8a;border-radius:8px}
  button{margin-top:20px;width:100%;min-height:48px;font-size:16px;border:0;border-radius:8px;background:#2f6b3a;color:#fff;cursor:pointer}
  .err{color:#a11;margin-top:12px} .ok{background:#eef6ee;padding:12px;border-radius:8px;margin-top:16px}
  .note{color:#5a665a;font-size:14px}
</style></head><body>
<h1>BoviID — первый вход</h1>
<p class="note">Временная страница для проверки входа. Сайт будет на шаге 7.</p>

<form id="login">
  <label for="u">Логин</label><input id="u" autocomplete="username" placeholder="ruk.ibraeva" required>
  <label for="p">Пароль</label><input id="p" type="password" autocomplete="current-password" required>
  <button>Войти</button><div class="err" id="e1" role="alert"></div>
</form>

<form id="change" hidden>
  <p>Это временный пароль. Придумайте свой: не короче 8 символов, буквы и цифры.</p>
  <label for="n1">Новый пароль</label><input id="n1" type="password" autocomplete="new-password" required>
  <label for="n2">Повторите пароль</label><input id="n2" type="password" autocomplete="new-password" required>
  <button>Сохранить новый пароль</button><div class="err" id="e2" role="alert"></div>
</form>

<div id="done" hidden></div>

<script type="module">
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const sb = createClient(${JSON.stringify(SUPABASE_URL)}, ${JSON.stringify(SUPABASE_ANON_KEY)});
const $ = id => document.getElementById(id);
const ROLE = { ruk:'руководитель', vet:'ветврач', zoo:'зоотехник', ins:'осеменатор', opr:'оператор родилки', brg:'бригадир', buh:'бухгалтерия' };

let login = '', loginPassword = '';   // пароль, с которым вошли (временный), — только в памяти страницы

async function showResult(extra = '') {
  const { data: me, error } = await sb.schema('staff').from('employees').select('full_name, role, must_change_password').single();
  if (error) { $('e1').textContent = 'Не удалось прочитать учётную запись: ' + error.message; return; }
  if (me.must_change_password) { $('login').hidden = true; $('change').hidden = false; $('n1').focus(); return; }
  const herd = await sb.schema('herd').from('animals').select('*', { count: 'exact', head: true }).eq('status', 'active');
  $('login').hidden = $('change').hidden = true; $('done').hidden = false;
  $('done').innerHTML = '<div class="ok"><b>Вход выполнен.</b><br>' + me.full_name + ', ' + ROLE[me.role] +
    '.<br>Животных в стаде видно: ' + (herd.count ?? 0) + '.' + extra + '</div>';
}

$('login').onsubmit = async e => {
  e.preventDefault(); $('e1').textContent = '';
  login = $('u').value.trim().toLowerCase(); loginPassword = $('p').value;
  const { error } = await sb.auth.signInWithPassword({ email: login + '@boviid.local', password: loginPassword });
  if (error) { $('e1').textContent = 'Неверный логин или пароль. Проверьте раскладку и Caps Lock.'; return; }
  showResult();
};

$('change').onsubmit = async e => {
  e.preventDefault(); $('e2').textContent = '';
  const btn = e.submitter; btn.disabled = true;          // защита от двойного нажатия
  try {
    const p = $('n1').value;
    if (p.length < 8 || !/[0-9]/.test(p) || !/[A-Za-zА-Яа-я]/.test(p)) { $('e2').textContent = 'Нужно не меньше 8 символов, и буквы, и цифры.'; return; }
    if (p !== $('n2').value) { $('e2').textContent = 'Пароли не совпадают. Введите одинаково в оба поля.'; return; }
    if (p === loginPassword) { $('e2').textContent = 'Новый пароль должен отличаться от пароля, с которым вы вошли. Придумайте другой.'; return; }

    const { error } = await sb.auth.updateUser({ password: p });
    // Вход устарел: пароль за это время сменили в другом месте (например, сбросил руководитель)
    if (error && /session/i.test(error.message)) {
      $('change').hidden = true; $('login').hidden = false; $('p').value = '';
      $('e1').textContent = 'Вход устарел: пароль за это время уже сменили. Войдите заново с действующим паролем.';
      return;
    }
    // «same_password» — этот пароль уже установлен (прошлая попытка сменила пароль, но отметку не поставила).
    // Он не временный (проверили выше), значит смена фактически прошла — ставим отметку.
    if (error && error.code !== 'same_password') { $('e2').textContent = 'Не удалось сменить пароль: ' + error.message; return; }

    const mark = await sb.schema('staff').rpc('password_changed');
    if (mark.error) { $('e2').textContent = 'Пароль сменён, но отметка не сохранилась: ' + mark.error.message + '. Нажмите кнопку ещё раз.'; return; }

    // Проверка: выходим и входим заново уже новым паролем
    await sb.auth.signOut();
    const check = await sb.auth.signInWithPassword({ email: login + '@boviid.local', password: p });
    if (check.error) { $('e2').textContent = 'Пароль сохранён, но вход с ним не прошёл: ' + check.error.message; return; }
    loginPassword = '';
    showResult('<br>Проверка: вход с новым паролем прошёл.');
  } finally { btn.disabled = false; }
};
</script></body></html>`;

createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(PORT, () => console.log(`Откройте http://localhost:${PORT}  (остановить: Ctrl+C)`));
