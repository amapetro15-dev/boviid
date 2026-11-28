// Паспорт животного в PDF: настоящий файл pasport_<номер>_<кличка>.pdf с QR-кодом на страницу проверки.
// Кириллица — встроенный шрифт Fira Sans (TTF). Библиотеки грузятся только при первом скачивании.
import { fmtDate, ageText, formatInzh, today } from './ui.js';
import { lactations } from './lactations.js';
import { EVENT_TYPES, STATUS_NAMES } from './settings.js';
import { describe } from './views/passport.js';

const ORIGIN = { own: 'собственного воспроизводства', import: 'импорт', purchase: 'покупка' };
const INK = [27, 42, 32], MUTED = [77, 94, 82], LINE = [201, 212, 203], TAG = [242, 194, 48], TAG_INK = [42, 34, 5], ALARM = [180, 35, 24];

let libs = null;
async function loadLibs() {
  libs ??= (async () => {
    if (!window.jspdf) await new Promise((ok, fail) => {
      const s = Object.assign(document.createElement('script'), { src: 'vendor/jspdf.umd.min.js', onload: ok, onerror: () => fail(new Error('Не загрузилась библиотека PDF. Проверьте сеть.')) });
      document.head.append(s);
    });
    const { default: qrcode } = await import('../vendor/qrcode.mjs');
    const font = async f => {
      const buf = new Uint8Array(await (await fetch(`fonts/${f}.ttf`)).arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(bin);
    };
    return { jsPDF: window.jspdf.jsPDF, qrcode, regular: await font('FiraSans_400Regular'), bold: await font('FiraSans_700Bold') };
  })();
  return libs;
}

// Имя файла латиницей: pasport_1027_lastochka.pdf
const MAP = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',ә:'a',ғ:'g',қ:'k',ң:'n',ө:'o',ұ:'u',ү:'u',һ:'h',і:'i' };
const translit = s => (s ?? '').toLowerCase().split('').map(c => MAP[c] ?? c).join('').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
export const pdfFileName = a => `pasport_${a.inv_no ?? 'bez_nomera'}_${translit(a.name) || 'bez_klichki'}.pdf`;

export async function downloadPassport(c, author) {
  const { jsPDF, qrcode, regular, bold } = await loadLibs();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.addFileToVFS('Fira-Regular.ttf', regular); doc.addFont('Fira-Regular.ttf', 'Fira', 'normal');
  doc.addFileToVFS('Fira-Bold.ttf', bold); doc.addFont('Fira-Bold.ttf', 'Fira', 'bold');
  const W = 210, H = 297, M = 16, R = W - M;
  let y = M;
  const set = (size, style = 'normal', color = INK) => { doc.setFont('Fira', style); doc.setFontSize(size); doc.setTextColor(...color); };
  const ensure = h => { if (y + h > H - 18) { doc.addPage(); y = M; } };
  const para = (text, { size = 10, style = 'normal', color = INK, x = M, width = R - M, gap = 1.5 } = {}) => {
    set(size, style, color);
    const lines = doc.splitTextToSize(String(text ?? ''), width);
    ensure(lines.length * size * 0.42);
    doc.text(lines, x, y + size * 0.35);
    y += lines.length * size * 0.42 + gap;
  };
  const section = title => { ensure(16); y += 4; set(13, 'bold'); doc.text(title, M, y + 4.5); y += 7; doc.setDrawColor(...LINE); doc.line(M, y, R, y); y += 3; };
  const table = (head, rows, widths) => {
    const draw = (cells, style, color) => {
      set(9, style, color);
      const wrapped = cells.map((t, i) => doc.splitTextToSize(String(t ?? '—'), widths[i] - 2));
      const h = Math.max(...wrapped.map(l => l.length)) * 3.9 + 2;
      ensure(h);
      let x = M;
      wrapped.forEach((l, i) => { doc.text(l, x, y + 3.6); x += widths[i]; });
      y += h;
      doc.setDrawColor(...LINE); doc.line(M, y - 0.8, R, y - 0.8);
    };
    draw(head, 'bold', MUTED);
    rows.forEach(r => draw(r, 'normal', INK));
    y += 2;
  };

  const { a } = c;
  // ---- Шапка ----
  set(9, 'normal', MUTED); doc.text('BoviID — паспорт животного', M, y + 3);
  doc.text(`Сформирован ${fmtDate(today())}`, R, y + 3, { align: 'right' });
  y += 8;
  // бирка с номером
  set(26, 'bold', TAG_INK);
  const num = String(a.inv_no ?? '—'), tw = doc.getTextWidth(num) + 18;
  doc.setFillColor(...TAG); doc.roundedRect(M, y, tw, 16, 2, 2, 'F');
  doc.setFillColor(255, 255, 255); doc.circle(M + 5, y + 5, 1.6, 'F');
  doc.text(num, M + 10, y + 11.5);
  set(18, 'bold'); doc.text(a.name ?? 'Без клички', M + tw + 6, y + 7);
  set(10, 'normal', MUTED);
  doc.text(`${a.breed ?? 'порода не указана'}, ${a.sex === 'M' ? 'бычок' : 'тёлка/корова'}, ${ageText(a.birth_date)}`, M + tw + 6, y + 13);
  y += 22;

  // QR-код на страницу проверки (справа вверху)
  const url = `${location.origin}${location.pathname}#/verify/${a.id}`;
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), size = 34, cell = size / n, qx = R - size, qy = M + 8;
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) doc.rect(qx + col * cell, qy + r * cell, cell + 0.02, cell + 0.02, 'F');
  set(7, 'normal', MUTED); doc.text('Проверить паспорт:', qx + size / 2, qy + size + 3, { align: 'center' });
  doc.text('отсканируйте код', qx + size / 2, qy + size + 6, { align: 'center' });

  // ---- Основные данные ----
  const kv = (k, v) => { ensure(6); set(10, 'normal', MUTED); doc.text(k, M, y + 3.5); set(10, 'normal'); doc.text(doc.splitTextToSize(String(v ?? '—'), R - M - 44 - (y < qy + size + 8 ? size + 4 : 0)), M + 44, y + 3.5); y += 6; };
  kv('ИНЖ', a.inzh ? formatInzh(a.inzh) : 'не указан');
  kv('Инв. номер', a.inv_no);
  kv('Дата рождения', fmtDate(a.birth_date));
  kv('Статус', a.status === 'active' ? `в стаде, группа «${c.group?.name ?? '—'}»` : `${STATUS_NAMES[a.status]} ${fmtDate(a.disposal_date)}`);
  kv('Происхождение', [ORIGIN[a.origin], a.origin_country, a.origin_doc_no && `№ ${a.origin_doc_no}`, a.arrival_date && `поступила ${fmtDate(a.arrival_date)}`].filter(Boolean).join(', ') || 'не указано');
  kv('Мать', c.mother ? `№ ${c.mother.inv_no}${c.mother.inzh ? `, ИНЖ ${formatInzh(c.mother.inzh)}` : ''}${c.mother.name ? `, ${c.mother.name}` : ''}` : 'нет данных');
  kv('Отец', c.bull ? `${c.bull.name}, ${c.bull.code}` : 'нет данных');
  if (c.calves.length) kv('Телята', c.calves.map(k => `№ ${k.inv_no ?? '—'} (${k.sex === 'M' ? 'бычок' : 'тёлочка'}, ${fmtDate(k.birth_date)})`).join('; '));
  // действующие запреты — красным
  const ban = c.events.map(e => e.milk_ban_until).filter(x => x && x >= today()).sort().at(-1);
  if (ban) { y += 1; para(`Молоко нельзя сдавать до ${fmtDate(ban)}`, { size: 11, style: 'bold', color: ALARM }); }

  // ---- Удои по лактациям ----
  const lact = lactations(c.milk, c.events);
  section('Удои по лактациям');
  lact.length ? table(['Лактация', 'Начало', 'Контролей', 'Средний удой, кг', 'Наибольший, кг', 'Жир, %', 'Белок, %'],
    lact.map(l => [l.no ? `${l.no}-я` : '—', fmtDate(l.start), l.n, l.avgKg?.toFixed(1), l.maxKg?.toFixed(1), l.fat?.toFixed(2), l.protein?.toFixed(2)]),
    [22, 26, 22, 30, 28, 25, 25]) : para('Контрольных доек нет.', { color: MUTED });

  // ---- События по разделам (только те, что видны должности того, кто скачивает) ----
  const groupsOf = [
    ['Осеменения и отёлы', ['insemination', 'pregnancy_check', 'calving']],
    ['Лечение и болезни', ['treatment', 'disease']],
    ['Прививки и исследования', ['vaccination', 'vet_test']],
    ['Перемещения', ['movement']],
    ['Выбытие', ['disposal']],
  ];
  for (const [title, types] of groupsOf) {
    const rows = c.events.filter(e => types.includes(e.type) && !e.queued);
    if (!rows.length) continue;
    section(`${title} (${rows.length})`);
    table(['Дата', 'Событие', 'Подробности'], rows.slice(0, 60).map(e => { const d = describe(e, c); return [fmtDate(e.event_date), d.title, d.meta ?? '']; }), [24, 66, 88]);
    if (rows.length > 60) para(`Показаны последние 60 из ${rows.length}. Полная история — в BoviID.`, { size: 9, color: MUTED });
  }

  // ---- Подвал на каждой странице ----
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    set(8, 'normal', MUTED);
    doc.text(`BoviID. Сформировал: ${author}. Данные на ${fmtDate(today())}. Разделы — по правам должности.`, M, H - 8);
    doc.text(`Страница ${p} из ${pages}`, R, H - 8, { align: 'right' });
  }
  doc.save(pdfFileName(a));
}
