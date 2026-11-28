// Применить схему базы (supabase/01_schema.sql) к проекту Supabase.
// Запуск:  npm run db:apply
// Можно запускать повторно: уже созданное не ломается, справочники не дублируются.

import { readFileSync } from 'node:fs';
import { connectDb } from './lib/env.mjs';

const sql = readFileSync(new URL('../supabase/01_schema.sql', import.meta.url), 'utf8');
const db = await connectDb();
try {
  await db.query('begin');
  await db.query(sql);
  await db.query('commit');
  console.log('Схема применена. Проверка: npm run db:check');
} catch (e) {
  await db.query('rollback');
  console.error(`Ошибка, ничего не изменено: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
