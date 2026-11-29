// Локальный сервер сайта: http://localhost:5173
// Отдаёт папку app/. Файл /js/config.js собирается из .env: только адрес проекта и ПУБЛИЧНЫЙ ключ.
// Запуск: npm run dev

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireEnv } from './lib/env.mjs';
import { configJs } from './lib/site-config.mjs';

const { SUPABASE_URL, SUPABASE_ANON_KEY } = requireEnv('SUPABASE_URL', 'SUPABASE_ANON_KEY');
const ROOT = fileURLToPath(new URL('../app/', import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    return res.end(configJs(SUPABASE_URL, SUPABASE_ANON_KEY));
  }
  // только для проверки качества (шаг 9): автопроверка экрана, на Vercel этого файла нет
  if (path === '/__dev/ui-audit.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    return res.end(await readFile(new URL('./ui-audit.js', import.meta.url)));
  }
  // защита от выхода за пределы папки app/
  let file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch { file = join(ROOT, 'index.html'); }   // адреса вида /cow/123 открывают приложение
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Не найдено'); }
}).listen(PORT, () => console.log(`Сайт: http://localhost:${PORT}  (остановить: Ctrl+C)`));
