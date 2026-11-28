// Настройки из файла .env (ключи Supabase). Значения ключей никогда не выводим в консоль.
import 'dotenv/config';

export function requireEnv(...names) {
  const missing = names.filter(n => !process.env[n] || !process.env[n].trim());
  if (missing.length) {
    console.error(`В файле .env не заполнено: ${missing.join(', ')}.\nКак заполнить — см. .env.example.`);
    process.exit(1);
  }
  return Object.fromEntries(names.map(n => [n, process.env[n].trim()]));
}

// Подключение к базе Supabase напрямую (для применения схемы и проверки).
// optional = true: при ошибке вернуть null, а не остановить скрипт.
export async function connectDb({ optional = false } = {}) {
  const url = process.env.SUPABASE_DB_URL?.trim();
  if (!url && optional) return null;
  const { SUPABASE_DB_URL } = requireEnv('SUPABASE_DB_URL');
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  try {
    await client.connect();
  } catch (e) {
    const hint = 'Проверьте SUPABASE_DB_URL в .env: строка Session pooler, вместо [YOUR-PASSWORD] — пароль базы.';
    if (optional) { console.log(`(Прямого подключения к базе нет: ${e.message}. Проверяю через API.)\n`); return null; }
    console.error(`Не удалось подключиться к базе: ${e.message}\n${hint}`);
    process.exit(1);
  }
  return client;
}
