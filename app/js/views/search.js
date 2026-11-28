// Поиск коровы по номеру ошейника, ИНЖ или кличке; скан бирки или QR с паспорта камерой.
import { searchAnimals, dict } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, tag, empty, failed, ageText, hint, sheet, closeSheet } from '../ui.js';
import { STATUS_NAMES } from '../settings.js';

// Недавние коровы — на этом телефоне
export function recentCows() {
  try { return JSON.parse(localStorage.getItem('boviid-recent') || '[]'); } catch { return []; }
}
export function rememberCow(a) {
  const list = [{ id: a.id, inv_no: a.inv_no, name: a.name }, ...recentCows().filter(c => c.id !== a.id)].slice(0, 8);
  localStorage.setItem('boviid-recent', JSON.stringify(list));
}

export async function render(main, params, { setTitle, go }) {
  setTitle('Найти корову');
  const initial = params[0] && params[0] !== 'scan' ? decodeURIComponent(params[0]) : '';
  main.innerHTML = `
    <form class="input-group" id="f" role="search">
      <label class="sr-only" for="q">Номер ошейника, ИНЖ или кличка</label>
      <input class="input" id="q" value="${esc(initial)}" placeholder="Номер, ИНЖ или кличка" autocomplete="off" inputmode="search">
      <button type="button" class="btn icon-btn" id="scan" aria-label="Сканировать бирку">${icon('scan')}</button>
    </form>
    ${hint('Номер ошейника — точное совпадение. ИНЖ можно вводить без KZT и пробелов. Кличка — часть слова.')}
    <div id="results" style="margin-top:16px" aria-live="polite"></div>`;
  const input = $('#q');
  const groups = Object.fromEntries((await dict('groups').catch(() => [])).map(g => [g.id, g.name]));

  let timer, seq = 0;
  const run = async () => {
    const q = input.value.trim();
    const box = $('#results');
    if (!q) { box.innerHTML = empty('Введите номер с ошейника, ИНЖ с ушной бирки или кличку.'); return; }
    const my = ++seq;
    box.innerHTML = '<div class="skeleton" style="height:64px"></div>';
    try {
      const rows = await searchAnimals(q);
      if (my !== seq) return;   // пришёл ответ на старый запрос
      if (rows.length === 1 && /^\d+$/.test(q) && rows[0].inv_no === q && rows[0].status === 'active') return go(`cow/${rows[0].id}`);
      box.innerHTML = rows.length
        ? `<ul class="list">${rows.map(a => `<li><a class="list-item" href="#/cow/${a.id}">
            ${tag(a.inv_no, { size: 'm', muted: a.status !== 'active' })}
            <span class="grow"><span class="title">${esc(a.name ?? 'Без клички')}</span><br>
              <span class="muted small">${a.status === 'active' ? esc(groups[a.group_id] ?? 'без группы') : esc(STATUS_NAMES[a.status])}, ${a.sex === 'M' ? 'бычок' : 'тёлка/корова'}, ${ageText(a.birth_date)}</span></span>
            ${icon('next')}</a></li>`).join('')}</ul>`
        : empty(`По запросу «${esc(q)}» никого нет. Проверьте номер на ошейнике или ищите по ИНЖ с ушной бирки.`);
    } catch (err) {
      box.innerHTML = failed(err);
      $('#retry')?.addEventListener('click', run);
    }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  $('#f').addEventListener('submit', e => { e.preventDefault(); clearTimeout(timer); run(); });
  $('#scan').addEventListener('click', () => scan(go));
  run();
  if (params[0] === 'scan') scan(go); else input.focus();
}

// Сканирование: QR с паспорта (ссылка на корову) или штрихкод/цифры бирки
async function scan(go) {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    sheet({ title: 'Скан недоступен', body: `<p>Этот браузер не умеет читать коды камерой. Введите номер с ошейника вручную — поиск сработает так же быстро.</p>
      <button class="btn primary block" data-ok style="margin-top:16px">Понятно</button>` });
    $('[data-ok]').addEventListener('click', closeSheet);
    return;
  }
  let stream, stop = false;
  sheet({ title: 'Наведите камеру на бирку или QR', body: `<video id="cam" playsinline muted style="width:100%;border-radius:12px;background:#000"></video>
    <p class="muted" style="margin-top:12px">Подойдёт QR-код с паспорта коровы или штрихкод бирки.</p>`,
    onClose: () => { stop = true; stream?.getTracks().forEach(t => t.stop()); } });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('#cam'); video.srcObject = stream; await video.play();
    const detector = new window.BarcodeDetector();
    while (!stop) {
      const codes = await detector.detect(video).catch(() => []);
      const raw = codes[0]?.rawValue;
      if (raw) {
        closeSheet();
        const m = raw.match(/#\/cow\/([0-9a-f-]{36})/i) || raw.match(/\/verify\/([0-9a-f-]{36})/i);
        return m ? go(`cow/${m[1]}`) : go(`search/${encodeURIComponent(raw.replace(/\s/g, ''))}`);
      }
      await new Promise(r => setTimeout(r, 250));
    }
  } catch {
    closeSheet();
    sheet({ title: 'Камера не включилась', body: `<p>Разрешите доступ к камере в настройках браузера или введите номер вручную.</p>` });
  }
}
