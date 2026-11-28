// SQL к базе Supabase через Management API (нужен SUPABASE_ACCESS_TOKEN). Для проверок и обслуживания.
import { requireEnv } from './env.mjs';

export async function sql(query) {
  const { SUPABASE_URL, SUPABASE_ACCESS_TOKEN } = requireEnv('SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN');
  const ref = SUPABASE_URL.match(/https:\/\/([a-z0-9]+)\./)?.[1];
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`SQL: ${res.status} ${JSON.stringify(body).slice(0, 400)}`);
  return body;
}

// Выполнить запрос от имени сотрудника (как будто он вошёл на сайт): роль authenticated + его id
export async function sqlAs(login, query) {
  const out = await sql(`begin;
    select set_config('request.jwt.claim.sub', (select id::text from staff.employees where login = '${login.replace(/'/g, "''")}'), true);
    set local role authenticated;
    ${query};
    rollback;`);
  return out;
}
