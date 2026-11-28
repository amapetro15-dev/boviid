// Проверка базы без интернета: настоящий PostgreSQL (PGlite) прямо в Node.
// Запускает supabase/01_schema.sql и проверяет права по ролям и автоматику.
// Запуск:  npm run test:schema
//
// Supabase-окружение имитируется: роли anon/authenticated/service_role,
// таблица auth.users и функция auth.uid(), которая читает id из настройки сессии
// (так же делает настоящий Supabase).

import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });

// ---------- 1. Имитация Supabase ----------
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`);

// ---------- 2. Схема ----------
for (const f of ['01_schema.sql', '02_app.sql'])
  await db.exec(readFileSync(new URL(`../supabase/${f}`, import.meta.url), 'utf8'));

// ---------- 3. Сотрудники ----------
const staff = {};
async function addEmployee(login, role, opts = {}) {
  const id = crypto.randomUUID();
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${login}@boviid.local`]);
  await db.query(
    `insert into staff.employees (id, login, full_name, role, extra_roles, active, must_change_password)
     values ($1, $2, $3, $4, $5::staff.role[], $6, $7)`,
    [id, login, login, role, `{${(opts.extra ?? []).join(',')}}`, opts.active ?? true, opts.mustChange ?? false]);
  staff[login] = id;
}
await addEmployee('ruk.ibraeva', 'ruk');
await addEmployee('vet.saparova', 'vet');
await addEmployee('zoo.kasymov', 'zoo');
await addEmployee('ins.akhmetov', 'ins');
await addEmployee('opr.omarova', 'opr');
await addEmployee('brg.zhumabaev', 'brg');
await addEmployee('buh.nurlanova', 'buh');
await addEmployee('ins.multi', 'ins', { extra: ['vet'] });          // совмещает осеменатора и ветврача
await addEmployee('vet.newbie', 'vet', { mustChange: true });       // ещё не сменил временный пароль
await addEmployee('vet.fired', 'vet', { active: false });           // доступ отключён

// Выполнить запрос от имени сотрудника (как сайт с его токеном)
async function as(login, sql, params = []) {
  await db.exec('begin');
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [staff[login]]);
    await db.exec('set local role authenticated');
    const res = await db.query(sql, params);
    await db.exec('commit');
    return res;
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}
const fails = async (fn) => { try { await fn(); return false; } catch { return true; } };

// ---------- 4. Проверки ----------
const results = [];
async function check(name, fn) {
  try { const ok = await fn(); results.push([ok ? '✓' : '✗', name]); }
  catch (e) { results.push(['✗', `${name} — ошибка: ${e.message}`]); }
}

// Стартовые данные: бык и корова (как будто их завёл зоотехник)
const g = (await db.query(`select id, name from herd.groups`)).rows;
const group = name => g.find(x => x.name === name).id;
const bull = (await as('zoo.kasymov', `insert into herd.bulls (code, name) values ('KZ-HO-0418', 'Арлан') returning id`)).rows[0].id;
const cow = (await as('zoo.kasymov',
  `insert into herd.animals (inv_no, inzh, name, sex, birth_date, group_id, origin)
   values ('1001', 'KZT146509510', 'Зорька', 'F', '2021-03-01', $1, 'own') returning id`, [group('Раздой')])).rows[0].id;

await check('Справочники заполнены: 14 групп, 9 препаратов, 12 диагнозов, 6 мероприятий', async () => {
  const r = (await db.query(`select (select count(*) from herd.groups) g, (select count(*) from herd.drugs) d,
    (select count(*) from herd.diagnoses) x, (select count(*) from herd.procedures) p`)).rows[0];
  return +r.g === 14 && +r.d === 9 && +r.x === 12 && +r.p === 6;
});

await check('Ветврач не может добавить корову', () => fails(() =>
  as('vet.saparova', `insert into herd.animals (inv_no, sex) values ('2000', 'F')`)));

await check('ИНЖ неправильного формата («T123…») не принимается', () => fails(() =>
  as('zoo.kasymov', `insert into herd.animals (inv_no, inzh) values ('2001', 'T146509510')`)));

await check('Два животных в стаде с одним номером ошейника — нельзя', () => fails(() =>
  as('zoo.kasymov', `insert into herd.animals (inv_no) values ('1001')`)));

await check('Ветврач вносит лечение', async () =>
  (await as('vet.saparova', `insert into herd.events (animal_id, type, data, milk_ban_until)
     values ($1, 'treatment', '{"diagnosis_id":1,"drug_id":1}', current_date + 9) returning id`, [cow])).rows.length === 1);

await check('Ветврач не может внести осеменение', () => fails(() =>
  as('vet.saparova', `insert into herd.events (animal_id, type, data) values ($1, 'insemination', '{}')`, [cow])));

await check('Нельзя записать событие от чужого имени', () => fails(() =>
  as('vet.saparova', `insert into herd.events (animal_id, type, created_by) values ($1, 'treatment', $2)`, [cow, staff['zoo.kasymov']])));

await check('Нельзя выдать запись из приложения за импорт', () => fails(() =>
  as('vet.saparova', `insert into herd.events (animal_id, type, source) values ($1, 'treatment', 'import')`, [cow])));

await check('Осеменатор вносит осеменение', async () =>
  (await as('ins.akhmetov', `insert into herd.events (animal_id, type, event_date, data)
     values ($1, 'insemination', current_date - 280, jsonb_build_object('bull_id', $2::int)) returning id`, [cow, bull])).rows.length === 1);

await check('Осеменатор не видит лечение, ветврач не видит осеменения', async () => {
  const ins = (await as('ins.akhmetov', `select type from herd.events`)).rows.map(r => r.type);
  const vet = (await as('vet.saparova', `select type from herd.events`)).rows.map(r => r.type);
  return !ins.includes('treatment') && ins.includes('insemination') && vet.includes('treatment') && !vet.includes('insemination');
});

await check('Бухгалтерия видит лечение (сроки запрета), но не осеменения', async () => {
  const t = (await as('buh.nurlanova', `select type from herd.events`)).rows.map(r => r.type);
  return t.includes('treatment') && !t.includes('insemination');
});

await check('Зоотехник и руководитель видят все события', async () =>
  (await as('zoo.kasymov', `select count(*) n from herd.events`)).rows[0].n == 2 &&
  (await as('ruk.ibraeva', `select count(*) n from herd.events`)).rows[0].n == 2);

await check('Совмещение должностей: осеменатор + ветврач вносит и осеменение, и лечение', async () => {
  await as('ins.multi', `insert into herd.events (animal_id, type) values ($1, 'treatment')`, [cow]);
  await as('ins.multi', `insert into herd.events (animal_id, type, data) values ($1, 'pregnancy_check', '{"result":"pregnant"}')`, [cow]);
  return true;
});

let calving;
await check('Отёл: телёнок создаётся сам, с матерью и отцом (бык последнего осеменения)', async () => {
  calving = (await as('opr.omarova', `insert into herd.events (animal_id, type, data)
    values ($1, 'calving', '{"lactation_no":1,"calves":[{"sex":"F","inv_no":"3001","name":"Ласточка"},{"sex":"M","alive":false}]}')
    returning data`, [cow])).rows[0].data;
  const calfId = calving.calves[0].animal_id;
  const c = (await db.query(`select mother_id, father_id, group_id, sex, birth_date from herd.animals where id = $1`, [calfId])).rows[0];
  const count = (await db.query(`select count(*) n from herd.animals where mother_id = $1`, [cow])).rows[0].n;
  return c.mother_id === cow && c.father_id === bull && c.group_id === group('Профилакторий') && c.sex === 'F'
    && count == 1 && !calving.calves[1].animal_id;
});

await check('Отмена отёла удаляет созданного телёнка', async () => {
  await as('opr.omarova', `delete from herd.events where type = 'calving' and animal_id = $1`, [cow]);
  return (await db.query(`select count(*) n from herd.animals where mother_id = $1`, [cow])).rows[0].n == 0;
});

await check('Перемещение меняет группу, отмена возвращает обратно', async () => {
  const ev = (await as('brg.zhumabaev', `insert into herd.events (animal_id, type, data)
    values ($1, 'movement', jsonb_build_object('group_id', $2::int)) returning id`, [cow, group('Сухостой')])).rows[0].id;
  const moved = (await db.query(`select group_id from herd.animals where id = $1`, [cow])).rows[0].group_id;
  await as('brg.zhumabaev', `delete from herd.events where id = $1`, [ev]);
  const back = (await db.query(`select group_id from herd.animals where id = $1`, [cow])).rows[0].group_id;
  return moved === group('Сухостой') && back === group('Раздой');
});

await check('Бригадир не может внести выбытие', () => fails(() =>
  as('brg.zhumabaev', `insert into herd.events (animal_id, type, data) values ($1, 'disposal', '{"reason":"sold"}')`, [cow])));

await check('Выбытие меняет статус; после выбытия номер ошейника можно дать новой корове', async () => {
  await as('buh.nurlanova', `insert into herd.events (animal_id, type, data) values ($1, 'disposal', '{"reason":"sold","kind":"продажа"}')`, [cow]);
  const a = (await db.query(`select status, disposal_date from herd.animals where id = $1`, [cow])).rows[0];
  await as('zoo.kasymov', `insert into herd.animals (inv_no) values ('1001')`);
  return a.status === 'sold' && a.disposal_date !== null;
});

await check('Чужую запись удалить нельзя (тихо удаляется 0 строк)', async () => {
  const r = await as('ins.akhmetov', `delete from herd.events where type = 'treatment'`);
  return r.affectedRows === 0;
});

await check('Руководитель может удалить любую запись', async () => {
  const r = await as('ruk.ibraeva', `delete from herd.events where type = 'pregnancy_check'`);
  return r.affectedRows === 1;
});

await check('Не сменивший временный пароль не видит ничего', async () =>
  (await as('vet.newbie', `select count(*) n from herd.animals`)).rows[0].n == 0);

await check('Отключённый сотрудник не видит ничего и не вносит', async () =>
  (await as('vet.fired', `select count(*) n from herd.animals`)).rows[0].n == 0 &&
  await fails(() => as('vet.fired', `insert into herd.events (animal_id, type) values ($1, 'treatment')`, [cow])));

await check('Журнал изменений видит только руководитель', async () =>
  (await as('ruk.ibraeva', `select count(*) n from herd.audit_log`)).rows[0].n > 0 &&
  (await as('zoo.kasymov', `select count(*) n from herd.audit_log`)).rows[0].n == 0);

await check('Сотрудник видит только себя; руководитель — всех', async () =>
  (await as('vet.saparova', `select count(*) n from staff.employees`)).rows[0].n == 1 &&
  (await as('ruk.ibraeva', `select count(*) n from staff.employees`)).rows[0].n == 10);

await check('Ветврач не может сменить себе должность', async () => {
  const r = await as('vet.saparova', `update staff.employees set role = 'ruk', login = 'ruk.saparova' where id = auth.uid()`);
  return r.affectedRows === 0;
});

await check('Имена сотрудников для подписи записей видны всем', async () =>
  (await as('vet.saparova', `select count(*) n from staff.employee_names()`)).rows[0].n == 10);

await check('Справочники меняет только руководитель', async () =>
  await fails(() => as('vet.saparova', `insert into herd.drugs (name) values ('Тест')`)) &&
  (await as('ruk.ibraeva', `insert into herd.drugs (name) values ('Тест') returning id`)).rows.length === 1);

await check('Удой вносит только зоотехник (загрузка файла)', async () =>
  await fails(() => as('vet.saparova', `insert into herd.milk_records (animal_id, record_date, yield_kg) values ($1, current_date, 30)`, [cow])) &&
  (await as('zoo.kasymov', `insert into herd.milk_records (animal_id, record_date, yield_kg) values ($1, current_date, 30) returning id`, [cow])).rows.length === 1);

await check('Советы и сводка стада считаются без ошибок; сводка закрыта для ветврача', async () => {
  const tips = (await as('ruk.ibraeva', `select count(*) n from herd.tips('{}')`)).rows[0].n >= 0;
  const sum = (await as('zoo.kasymov', `select herd.herd_summary() s`)).rows[0].s;
  const vet = (await as('vet.saparova', `select herd.herd_summary() s`)).rows[0].s;
  return tips && sum && sum.in_herd >= 1 && vet === null;
});

// ---------- 5. Итог ----------
for (const [mark, name] of results) console.log(`${mark} ${name}`);
const bad = results.filter(r => r[0] === '✗').length;
console.log(bad ? `\nНе прошло: ${bad} из ${results.length}` : `\nВсе ${results.length} проверок прошли`);
process.exit(bad ? 1 : 0);
