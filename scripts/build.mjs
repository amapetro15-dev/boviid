// Сборка сайта для выкладки (Vercel): копирует app/ в dist/ и создаёт dist/js/config.js
// из переменных окружения SUPABASE_URL и SUPABASE_ANON_KEY (на Vercel — Settings → Environment Variables).
// Секретный ключ в сайт не попадает: сборка остановится, если ей подсунули секретный ключ.
// Запуск: npm run build

import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { requireEnv } from './lib/env.mjs';
import { configJs } from './lib/site-config.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY } = requireEnv('SUPABASE_URL', 'SUPABASE_ANON_KEY');
const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (SUPABASE_ANON_KEY.startsWith('sb_secret_') || (secret && SUPABASE_ANON_KEY === secret)) {
  console.error('SUPABASE_ANON_KEY — это СЕКРЕТНЫЙ ключ. Вставьте публичный (Publishable / anon public). Сборка остановлена.');
  process.exit(1);
}
if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(SUPABASE_URL)) {
  console.error('SUPABASE_URL должен выглядеть так: https://abcd1234.supabase.co');
  process.exit(1);
}

const src = new URL('../app/', import.meta.url), out = new URL('../dist/', import.meta.url);
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true });
writeFileSync(new URL('js/config.js', out), configJs(SUPABASE_URL.replace(/\/$/, ''), SUPABASE_ANON_KEY));
console.log('Готово: dist/ — сайт для выкладки.');
