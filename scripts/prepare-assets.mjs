// Подготовка файлов сайта из установленных библиотек (без интернета во время работы сайта):
//   app/vendor/supabase.js   — библиотека Supabase для браузера
//   app/fonts/*.woff2        — шрифт Fira Sans (кириллица и латиница, 400–700)
//   app/js/icons.js          — нужные иконки Phosphor (одно семейство, контурные)
// Запуск: npm run assets (выполняется сам перед npm run dev и npm run build)

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const nm = p => new URL(`node_modules/${p}`, root);
const app = p => new URL(`app/${p}`, root);

mkdirSync(app('vendor'), { recursive: true });
copyFileSync(nm('@supabase/supabase-js/dist/umd/supabase.js'), app('vendor/supabase.js'));

// Для паспорта PDF (грузятся только при скачивании PDF): jsPDF, генератор QR-кода
copyFileSync(nm('jspdf/dist/jspdf.umd.min.js'), app('vendor/jspdf.umd.min.js'));
copyFileSync(nm('qrcode-generator/dist/qrcode.mjs'), app('vendor/qrcode.mjs'));
// Для загрузки файла контрольных доек (грузится только на этом экране): чтение Excel в браузере
copyFileSync(nm('exceljs/dist/exceljs.min.js'), app('vendor/exceljs.min.js'));

// 3D-сцена экрана входа: только нужные части Three.js, сжатые (≈140 КБ при передаче).
// Грузится лишь на экране входа и только при сети; в офлайн-копию сайта не попадает.
execFileSync(process.execPath, [fileURLToPath(nm('esbuild/bin/esbuild')), fileURLToPath(new URL('scripts/vendor-src/three-lite.js', root)),
  '--bundle', '--minify', '--format=esm', '--target=es2020', '--legal-comments=eof', `--outfile=${fileURLToPath(app('vendor/three-lite.min.js'))}`, '--log-level=warning']);

mkdirSync(app('fonts'), { recursive: true });
for (const sub of ['cyrillic', 'latin'])
  for (const w of [400, 500, 600, 700])
    copyFileSync(nm(`@fontsource/fira-sans/files/fira-sans-${sub}-${w}-normal.woff2`), app(`fonts/fira-sans-${sub}-${w}.woff2`));
// Полный шрифт TTF для PDF: в нём и кириллица, и латиница, и цифры
for (const [dir, file] of [['400Regular', 'FiraSans_400Regular'], ['700Bold', 'FiraSans_700Bold']])
  copyFileSync(nm(`@expo-google-fonts/fira-sans/${dir}/${file}.ttf`), app(`fonts/${file}.ttf`));

// Иконки: имя в приложении → имя в Phosphor
const ICONS = {
  day: 'house', search: 'magnifying-glass', record: 'plus-circle', herd: 'cow', profile: 'user-circle',
  scan: 'barcode', warning: 'warning', alarm: 'warning-circle', ok: 'check-circle', info: 'info', close: 'x',
  back: 'caret-left', next: 'caret-right', down: 'caret-down', pdf: 'file-pdf', print: 'printer',
  vaccination: 'syringe', treatment: 'pill', disease: 'first-aid-kit', calving: 'baby', insemination: 'dna',
  pregnancy: 'heartbeat', vet_test: 'test-tube', movement: 'arrows-left-right', disposal: 'sign-out', note: 'note-pencil',
  eye: 'eye', eyeOff: 'eye-slash', online: 'wifi-high', offline: 'wifi-slash', sync: 'arrows-clockwise',
  users: 'users', list: 'list', settings: 'gear', moon: 'moon', sun: 'sun', theme: 'circle-half', help: 'question',
  trash: 'trash', edit: 'pencil-simple', key: 'key', lock: 'lock', block: 'prohibit', chart: 'chart-bar', milk: 'drop',
  calendar: 'calendar', clock: 'clock', filter: 'funnel', tag: 'tag', vet: 'stethoscope', userPlus: 'user-plus',
  undo: 'arrow-counter-clockwise', learn: 'graduation-cap', tip: 'lightbulb', logout: 'sign-out', dict: 'clipboard-text',
};
const lines = Object.entries(ICONS).map(([name, file]) => {
  const svg = readFileSync(nm(`@phosphor-icons/core/assets/regular/${file}.svg`), 'utf8');
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return `  ${JSON.stringify(name)}: ${JSON.stringify(inner)},`;
});
writeFileSync(app('js/icons.js'),
`// Иконки Phosphor (regular), MIT. Файл создаётся скриптом scripts/prepare-assets.mjs — не править вручную.
export const ICONS = {
${lines.join('\n')}
};

// SVG-иконка. label — если иконка что-то значит сама по себе (без подписи рядом)
export function icon(name, { size = 24, label } = {}) {
  const a11y = label ? \`role="img" aria-label="\${label}"\` : 'aria-hidden="true"';
  return \`<svg class="icon" width="\${size}" height="\${size}" viewBox="0 0 256 256" fill="currentColor" \${a11y} focusable="false">\${ICONS[name] ?? ''}</svg>\`;
}
`);
console.log(`Готово: supabase.js, jsPDF, QR, 10 файлов шрифта, ${lines.length} иконок`);
