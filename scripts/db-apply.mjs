// Применить схему базы (supabase/01_schema.sql) к проекту Supabase.
// Запуск:  npm run db:apply
// Способ 1: прямое подключение (SUPABASE_DB_URL с паролем базы).
// Способ 2, если пароля нет или он не подходит: через Management API по токену SUPABASE_ACCESS_TOKEN.
// Можно запускать повторно: уже созданное не ломается, справочники не дублируются.

import { readFileSync } from 'node:fs';
import { connectDb, requireEnv } from './lib/env.mjs';

const sql = readFileSync(new URL('../supabase/01_schema.sql', import.meta.url), 'utf8');

const db = await connectDb({ optional: true });
if (db) {
  try {
    await db.query('begin');
    await db.query(sql);
    await db.query('commit');
    console.log('Схема применена (прямое подключение). Проверка: npm run db:check');
  } catch (e) {
    await db.query('rollback');
    console.error(`Ошибка, ничего не изменено: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
} else {
  const { SUPABASE_URL, SUPABASE_ACCESS_TOKEN } = requireEnv('SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN');
  const ref = SUPABASE_URL.match(/https:\/\/([a-z0-9]+)\./)?.[1];
  // весь файл одной транзакцией: при ошибке не меняется ничего
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `begin;\n${sql}\ncommit;` }),
  });
  if (res.ok) console.log('Схема применена (через Management API). Проверка: npm run db:check');
  else {
    console.error(`Ошибка, ничего не изменено: ${res.status} ${(await res.text()).slice(0, 500)}`);
    process.exitCode = 1;
  }
}
