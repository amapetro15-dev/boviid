// Сервис-воркер: сайт открывается без сети (файлы сайта хранятся на телефоне).
// Сначала сеть (чтобы всегда была свежая версия), без сети — сохранённая копия.
// Запросы к Supabase сюда не попадают: данные без сети берутся из IndexedDB (js/offline.js).
const CACHE = 'boviid-v3';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'icons/icon.svg', 'css/app.css',
  'vendor/supabase.js', 'js/config.js', 'js/app.js', 'js/api.js', 'js/ui.js', 'js/icons.js', 'js/settings.js', 'js/offline.js',
  'js/views/login.js', 'js/views/day.js', 'js/views/search.js', 'js/views/passport.js', 'js/views/record.js',
  'js/views/herd.js', 'js/views/manage.js', 'js/views/profile.js', 'js/views/verify.js', 'js/views/milk.js', 'js/pdf.js', 'js/lactations.js', 'js/login-scene.js',
  'fonts/fira-sans-cyrillic-400.woff2', 'fonts/fira-sans-cyrillic-500.woff2', 'fonts/fira-sans-cyrillic-600.woff2', 'fonts/fira-sans-cyrillic-700.woff2',
  'fonts/fira-sans-latin-400.woff2', 'fonts/fira-sans-latin-500.woff2', 'fonts/fira-sans-latin-600.woff2', 'fonts/fira-sans-latin-700.woff2',
];
// Для PDF без сети (тяжелее, грузятся при первом скачивании PDF и тоже сохраняются)
const LAZY = ['vendor/jspdf.umd.min.js', 'vendor/qrcode.mjs', 'fonts/FiraSans_400Regular.ttf', 'fonts/FiraSans_700Bold.ttf'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
    .then(() => caches.open(CACHE).then(c => c.addAll(LAZY)).catch(() => {})));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;   // Supabase и прочее — мимо
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      // 3D-библиотеку экрана входа не храним: без сети она и не нужна (там показывается картинка)
      if (res.ok && !url.pathname.includes('three-lite')) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true }))
        ?? (e.request.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});
