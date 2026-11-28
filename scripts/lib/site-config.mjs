// Содержимое app/js/config.js: адрес проекта и публичный ключ.
// Публичный ключ видит любой браузер — права ограничивает база (RLS). Секретный ключ сюда не попадает никогда.
export const configJs = (url, anonKey) =>
  `// Создаётся автоматически из .env (локально) или переменных окружения (Vercel). Не править вручную.
export const SUPABASE_URL = ${JSON.stringify(url)};
export const SUPABASE_ANON_KEY = ${JSON.stringify(anonKey)};
`;
