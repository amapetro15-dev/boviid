// Постоянные пароли для демо-доступов (жюри): задать, отметить «пароль сменён», проверить вход.
// Запуск:  npm run demo:passwords                 — новые пароли всем 7 сотрудникам
//          npm run demo:passwords -- vet.saparova — только указанным
// Пароли выводятся ОДИН раз и нигде не сохраняются. Ключи не выводятся.

import { createClient } from '@supabase/supabase-js';
import { requireEnv } from './lib/env.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } =
  requireEnv('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
const opts = { auth: { persistSession: false } };
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { ...opts, db: { schema: 'staff' } });

// 12 символов: заглавные, строчные и цифры, без похожих знаков (0/O, 1/l/I)
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function strongPassword() {
  for (;;) {
    const p = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => ABC[b % ABC.length]).join('');
    if (/[0-9]/.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p)) return p;
  }
}

const only = process.argv.slice(2).filter(a => a.includes('.'));
let q = admin.from('employees').select('id, login, full_name, role').eq('active', true).is('deleted_at', null).order('role');
if (only.length) q = q.in('login', only);
const { data: staff, error } = await q;
if (error) { console.error(error.message); process.exit(1); }

const rows = [];
for (const e of staff) {
  const password = strongPassword();
  const r = await admin.auth.admin.updateUserById(e.id, { password });
  if (r.error) { rows.push({ Логин: e.login, Пароль: '—', Проверка: `ошибка: ${r.error.message}` }); continue; }
  await admin.from('employees').update({ must_change_password: false }).eq('id', e.id);

  // Проверка как с сайта: вход публичным ключом, должность, что видно
  const site = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, opts);
  const s = await site.auth.signInWithPassword({ email: `${e.login}@boviid.local`, password });
  let check;
  if (s.error) check = `вход не прошёл: ${s.error.message}`;
  else {
    const role = (await site.schema('staff').rpc('my_role')).data;
    const herd = (await site.schema('herd').from('animals').select('*', { count: 'exact', head: true }).eq('status', 'active')).count;
    const events = (await site.schema('herd').from('events').select('*', { count: 'exact', head: true })).count;
    check = role === e.role ? `вход ✓, должность ${role}, в стаде ${herd}, событий видно ${events}` : `должность не совпала: ${role}`;
    await site.auth.signOut();
  }
  rows.push({ Логин: e.login, Пароль: password, Проверка: check });
}
console.table(rows);
console.log('Сохраните таблицу: пароли больше нигде не записаны.');
