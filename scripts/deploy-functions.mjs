// Развернуть серверную функцию admin-users в Supabase.
// Нужен SUPABASE_ACCESS_TOKEN в .env (личный токен: supabase.com → аватар → Account → Access Tokens).
// Запуск:  npm run deploy:functions

import { spawnSync } from 'node:child_process';
import { requireEnv } from './lib/env.mjs';

const { SUPABASE_URL, SUPABASE_ACCESS_TOKEN } = requireEnv('SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN');
const ref = SUPABASE_URL.match(/https:\/\/([a-z0-9]+)\./)?.[1];
if (!ref) { console.error('Не удалось понять id проекта из SUPABASE_URL'); process.exit(1); }

// --use-api: собрать функцию на сервере Supabase, Docker на компьютере не нужен
const res = spawnSync('npx', ['--yes', 'supabase@latest', 'functions', 'deploy', 'admin-users', '--project-ref', ref, '--use-api'], {
  stdio: 'inherit', shell: true, env: { ...process.env, SUPABASE_ACCESS_TOKEN },
});
process.exit(res.status ?? 1);
