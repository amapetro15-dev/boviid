// Проверка базы в Supabase: таблицы, правила доступа, автоматика, доступ сайта.
// Запуск:  npm run db:check
// Если есть пароль базы (SUPABASE_DB_URL) — проверяет изнутри базы (правила, автоматика).
// Если нет — проверяет через API секретным ключом (таблицы и справочники) и публичным (что без входа данных не видно).

import { connectDb, requireEnv } from './lib/env.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } =
  requireEnv('SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
const API = SUPABASE_URL.replace(/\/$/, '') + '/rest/v1';
const ok = [], bad = [];
const check = (cond, text) => (cond ? ok : bad).push(text);

const EXPECTED = {
  staff: ['employees'],
  herd: ['animals', 'events', 'milk_records', 'milk_uploads', 'groups', 'bulls', 'drugs',
         'diagnoses', 'procedures', 'import_issues', 'audit_log'],
};

// Запрос к Data API от имени ключа
async function api(key, schema, table, query = 'select=*&limit=1') {
  const res = await fetch(`${API}/${table}?${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': schema, Prefer: 'count=exact' },
  });
  const body = await res.json().catch(() => null);
  const total = Number(res.headers.get('content-range')?.split('/')[1]);
  return { res, body, total };
}

const db = await connectDb({ optional: true });
if (db) {
  // ---- Проверка изнутри базы ----
  const { rows: tables } = await db.query(`
    select n.nspname as schema, c.relname as name, c.relrowsecurity as rls,
           (select count(*) from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('herd','staff') and c.relkind = 'r'`);
  for (const [schema, names] of Object.entries(EXPECTED))
    for (const name of names) {
      const t = tables.find(x => x.schema === schema && x.name === name);
      check(t, `таблица ${schema}.${name} есть`);
      if (t) check(t.rls, `${schema}.${name}: правила доступа включены (${t.policies} правил)`);
    }
  const { rows: trg } = await db.query(`
    select tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relname = 'events' and not t.tgisinternal`);
  const names = trg.map(t => t.tgname);
  check(names.includes('trg_before_event'), 'автоматика отёла и перевода подключена');
  check(names.includes('trg_event_apply'), 'автоматика группы и статуса подключена');
  check(names.includes('trg_audit'), 'журнал изменений подключён');
  await db.end();
} else {
  // ---- Проверка через API секретным ключом: таблицы существуют ----
  for (const [schema, names] of Object.entries(EXPECTED))
    for (const name of names) {
      const { res, body } = await api(SUPABASE_SERVICE_ROLE_KEY, schema, name);
      if (body?.code === 'PGRST106') { bad.push(`схема ${schema} не открыта для сайта (или не создана): Project Settings → Data API → Exposed schemas → добавить ${schema}`); break; }
      check(res.ok, `таблица ${schema}.${name} есть${res.ok ? '' : ` — ${body?.message ?? res.status}`}`);
    }
}

// ---- Справочники ----
const counts = {};
for (const t of ['groups', 'drugs', 'diagnoses', 'procedures'])
  counts[t] = (await api(SUPABASE_SERVICE_ROLE_KEY, 'herd', t, 'select=id')).total;
if (Object.values(counts).every(Number.isFinite))
  check(counts.groups >= 14 && counts.drugs >= 9 && counts.diagnoses >= 12 && counts.procedures >= 6,
    `справочники: групп ${counts.groups}, препаратов ${counts.drugs}, диагнозов ${counts.diagnoses}, мероприятий ${counts.procedures}`);

// ---- Доступ сайта без входа: данных не видно ----
for (const [schema, table] of [['herd', 'groups'], ['herd', 'animals'], ['staff', 'employees']]) {
  const { res, body } = await api(SUPABASE_ANON_KEY, schema, table);
  if (body?.code === 'PGRST106') continue; // уже сообщили выше
  check(!res.ok || (Array.isArray(body) && body.length === 0), `${schema}.${table}: без входа данные не видны`);
}

for (const t of ok) console.log(`✓ ${t}`);
for (const t of [...new Set(bad)]) console.log(`✗ ${t}`);
console.log(bad.length ? `\nЕсть проблемы: ${new Set(bad).size}` : `\nВсё в порядке (${ok.length} проверок)`);
process.exit(bad.length ? 1 : 0);
