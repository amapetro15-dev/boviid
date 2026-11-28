// Сколько записей в базе (для проверки импорта). Запуск: npm run db:counts
import { createClient } from '@supabase/supabase-js';
import { requireEnv } from './lib/env.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { db: { schema: 'herd' }, auth: { persistSession: false } });

async function count(table, filter = q => q) {
  const { count, error } = await filter(db.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw new Error(`${table}: ${error.message}`);
  return count;
}
const rows = {
  'животных всего': await count('animals'),
  'животных в стаде': await count('animals', q => q.eq('status', 'active')),
  'событий': await count('events'),
  'контрольных доек': await count('milk_records'),
  'быков': await count('bulls'),
  'строк в отчёте импорта': await count('import_issues'),
};
for (const t of ['insemination', 'pregnancy_check', 'calving', 'treatment', 'vaccination', 'vet_test', 'movement', 'disposal'])
  rows[`  ${t}`] = await count('events', q => q.eq('type', t));
for (const [k, v] of Object.entries(rows)) console.log(`${k}: ${v}`);
