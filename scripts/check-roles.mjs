// Проверка прав на НАСТОЯЩЕЙ базе в обход сайта: от имени каждого сотрудника база пробует
// прочитать и внести всё подряд. Каждая попытка выполняется в транзакции и откатывается — данные не меняются.
// Запуск: npm run check:roles   (нужен SUPABASE_ACCESS_TOKEN в .env)

import { sql, sqlAs } from './lib/mgmt.mjs';

const ROLES = { 'ruk.ibraeva': 'ruk', 'vet.saparova': 'vet', 'zoo.kasymov': 'zoo', 'ins.akhmetov': 'ins', 'opr.omarova': 'opr', 'brg.zhumabaev': 'brg', 'buh.nurlanova': 'buh' };
// Кто что вносит и видит — как решено в задании и на шаге 3
const WRITE = { treatment: ['vet'], vaccination: ['vet'], vet_test: ['vet'], insemination: ['ins', 'zoo'], pregnancy_check: ['ins', 'zoo'],
  calving: ['opr', 'zoo'], movement: ['brg', 'zoo'], disposal: ['buh'], note: ['*'] };
const SEE = { treatment: ['vet', 'buh', 'zoo'], insemination: ['ins', 'opr', 'zoo'], movement: ['brg', 'zoo'], disposal: ['buh', 'zoo'] };
const allowed = (list, role) => role === 'ruk' || list.includes('*') || list.includes(role);

const [{ id: cow }] = await sql(`select id from herd.animals where status = 'active' and sex = 'F' order by inv_no limit 1`);
const tryAs = async (login, q) => { try { await sqlAs(login, q); return true; } catch { return false; } };

let fails = 0;
const report = (login, what, expected, got) => {
  const ok = expected === got;
  if (!ok) fails++;
  console.log(`${ok ? '✓' : '✗'} ${login.padEnd(14)} ${what.padEnd(42)} ожидалось: ${expected ? 'можно' : 'нельзя'}, на деле: ${got ? 'можно' : 'нельзя'}`);
};

for (const [login, role] of Object.entries(ROLES)) {
  for (const [type, who] of Object.entries(WRITE))
    report(login, `внести «${type}»`, allowed(who, role),
      await tryAs(login, `insert into herd.events (animal_id, type, data) values ('${cow}', '${type}', '{"reason":"sold","calves":[]}')`));
  for (const [type, who] of Object.entries(SEE)) {
    const [{ n }] = await sqlAs(login, `select count(*)::int n from herd.events where type = '${type}'`).then(r => r.filter(x => 'n' in x));
    report(login, `видеть «${type}»`, allowed(who, role), n > 0);
  }
  report(login, 'добавить корову', allowed(['zoo'], role), await tryAs(login, `insert into herd.animals (inv_no) values ('999999')`));
  report(login, 'загрузить удой', allowed(['zoo'], role), await tryAs(login, `insert into herd.milk_records (animal_id, record_date, yield_kg) values ('${cow}', '2000-01-01', 10)`));
  report(login, 'изменить справочник препаратов', role === 'ruk',
    (await sqlAs(login, `with u as (update herd.drugs set dose = dose where id = (select min(id) from herd.drugs) returning 1) select count(*)::int n from u`).then(r => r.find(x => 'n' in x)?.n ?? 0)) > 0);
  report(login, 'видеть журнал изменений', role === 'ruk',
    (await sqlAs(login, `select count(*)::int n from herd.audit_log`).then(r => r.find(x => 'n' in x)?.n ?? 0)) > 0);
  report(login, 'видеть всех сотрудников', role === 'ruk',
    (await sqlAs(login, `select count(*)::int n from staff.employees`).then(r => r.find(x => 'n' in x)?.n ?? 0)) > 1);
  report(login, 'сменить себе должность', false,
    (await sqlAs(login, `with u as (update staff.employees set role = role where id = auth.uid() and '${role}' <> 'ruk' returning 1) select count(*)::int n from u`).then(r => r.find(x => 'n' in x)?.n ?? 0)) > 0);
  report(login, 'сводка стада', allowed(['zoo'], role),
    (await sqlAs(login, `select herd.herd_summary() is not null as ok`).then(r => r.find(x => 'ok' in x)?.ok)) === true);
}
console.log(fails ? `\nНЕ СОВПАЛО: ${fails}` : '\nВсе права совпадают с задуманным.');
process.exit(fails ? 1 : 0);
