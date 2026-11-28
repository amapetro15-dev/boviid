// Первые сотрудники фермы (запускается ОДИН раз на вашем компьютере).
// Нужен файл .env рядом с проектом:
//   SUPABASE_URL=https://xxxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=...   (секретный ключ, только в .env, не на GitHub!)
// Запуск:  npm i @supabase/supabase-js dotenv  →  node supabase/seed-staff.mjs
// Скрипт выведет логины и временные пароли. Передайте их сотрудникам лично;
// при первом входе каждый сменит пароль.

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('В .env нет SUPABASE_URL или SUPABASE_SERVICE_ROLE_KEY'); process.exit(1);
}
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { db: { schema: 'staff' } });
const DOMAIN = 'boviid.local';

// Логин = три буквы должности + точка + фамилия латиницей
const STAFF = [
  { login: 'ruk.ibraeva',    full_name: 'Гульнара Ибраева', role: 'ruk' }, // руководитель — полные права
  { login: 'vet.saparova',   full_name: 'Айгерим Сапарова', role: 'vet' }, // ветврач
  { login: 'zoo.kasymov',    full_name: 'Ержан Касымов',    role: 'zoo' }, // зоотехник
  { login: 'ins.akhmetov',   full_name: 'Марат Ахметов',    role: 'ins' }, // осеменатор
  { login: 'opr.omarova',    full_name: 'Динара Омарова',   role: 'opr' }, // оператор родилки
  { login: 'brg.zhumabaev',  full_name: 'Серик Жумабаев',   role: 'brg' }, // бригадир
  { login: 'buh.nurlanova',  full_name: 'Алия Нурланова',   role: 'buh' }, // бухгалтерия
];

const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const tempPassword = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => abc[b % abc.length]).join('');

const rows = [];
for (const s of STAFF) {
  const password = tempPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email: `${s.login}@${DOMAIN}`, password, email_confirm: true,
  });
  if (error) { console.log(`${s.login}: пропущен (${error.message})`); continue; }
  const { error: e2 } = await admin.from('employees').insert({ id: data.user.id, ...s, must_change_password: true });
  if (e2) { await admin.auth.admin.deleteUser(data.user.id); console.log(`${s.login}: ошибка (${e2.message})`); continue; }
  rows.push({ Должность: s.role, Логин: s.login, 'Временный пароль': password });
}
console.table(rows);
console.log('Сохраните таблицу и раздайте пароли лично. При первом входе каждый сменит пароль.');
