// Общие помощники интерфейса: экранирование, бирка, даты, состояния, панель снизу, всплывающее «Отменить».
import { icon } from './icons.js';
import { UNDO_SECONDS } from './settings.js';

// Любой текст из базы вставляем только через esc(): защита от вставки чужого кода
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Бирка с номером коровы. size: '' | 'm' | 'l'
export function tag(inv, { size = '', inzh = '', muted = false } = {}) {
  const cls = ['tag', size, muted ? 'muted-tag' : ''].filter(Boolean).join(' ');
  const label = `Корова номер ${inv ?? 'без номера'}`;
  if (size === 'l') return `<span class="${cls}" aria-label="${esc(label)}">${esc(inv ?? '—')}${inzh ? `<small>${esc(formatInzh(inzh))}</small>` : ''}</span>`;
  return `<span class="${cls}" aria-label="${esc(label)}">${esc(inv ?? '—')}</span>`;
}
export const formatInzh = z => z ? `${z.slice(0, 3)} ${z.slice(3, 6)} ${z.slice(6, 9)} ${z.slice(9)}` : '';

// ---------- Даты ----------
// Сегодняшняя дата по местному времени (не по Гринвичу: ночью они расходятся на сутки)
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export function fmtDate(iso, { year = true } = {}) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return year ? `${d}.${m}.${y}` : `${d}.${m}`;
}
export const fmtTime = ts => ts ? new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function ageText(birth) {
  if (!birth) return '';
  const months = Math.floor(daysBetween(birth, today()) / 30.44);
  if (months < 1) return `${daysBetween(birth, today())} дн.`;
  if (months < 24) return `${months} мес.`;
  const y = Math.floor(months / 12);
  return `${y} ${plural(y, 'год', 'года', 'лет')}`;
}
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
export const fmtNum = n => (n ?? 0).toLocaleString('ru-RU');
// Дробное число по-русски, с запятой: 19,1. Пусто — прочерк.
export const fmtDec = (n, digits = 1) => n == null || n === '' || !Number.isFinite(Number(n)) ? '—'
  : Number(n).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// ---------- Состояния экрана ----------
export const loading = (rows = 3) =>
  `<div class="stack" aria-busy="true" aria-label="Загрузка">${'<div class="skeleton" style="height:72px"></div>'.repeat(rows)}</div>`;
export const empty = (text, action = '') =>
  `<div class="state">${icon('info', { size: 32 })}<p>${text}</p>${action}</div>`;
export const failed = (err, retryId = 'retry') =>
  `<div class="state error" role="alert">${icon('alarm', { size: 32 })}<p>Не удалось загрузить: ${esc(humanError(err))}</p>
   <button class="btn" id="${retryId}">${icon('sync')}Повторить</button></div>`;

// Ошибки базы — человеческими словами
export function humanError(err) {
  const m = String(err?.message ?? err ?? '');
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'нет связи с сервером. Проверьте интернет и повторите.';
  if (/row-level security|permission denied|42501/i.test(m)) return 'у вашей должности нет прав на это действие.';
  if (/duplicate key.*inv/i.test(m) || /animals_inv_active_uq/.test(m)) return 'этот номер ошейника уже у коровы в стаде.';
  if (/duplicate key.*inzh/i.test(m)) return 'животное с таким ИНЖ уже есть.';
  if (/inzh_check|animals_inzh_check/i.test(m)) return 'ИНЖ должен быть в виде KZT и 9 цифр.';
  if (/JWT|session/i.test(m)) return 'вход устарел. Войдите заново.';
  return m || 'неизвестная ошибка';
}

// ---------- Панель снизу (на компьютере — окно по центру) ----------
let openSheet = null;
export function sheet({ title, body, onClose }) {
  closeSheet();
  const opener = document.activeElement;
  const scrim = Object.assign(document.createElement('div'), { className: 'scrim' });
  const el = document.createElement('section');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'sheet-title');
  el.innerHTML = `<div class="sheet-head"><h2 id="sheet-title">${title}</h2>
    <button class="btn quiet icon-btn" data-close aria-label="Закрыть">${icon('close')}</button></div><div class="sheet-body">${body}</div>`;
  document.body.append(scrim, el);
  const close = () => { scrim.remove(); el.remove(); document.removeEventListener('keydown', onKey); openSheet = null; onClose?.(); opener?.focus?.(); };
  const onKey = e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') {   // фокус не уходит из окна
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', el).filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey);
  scrim.addEventListener('click', close);
  $('[data-close]', el).addEventListener('click', close);
  openSheet = { el, close };
  setTimeout(() => ($('[autofocus]', el) ?? $('button, input, select', $('.sheet-body', el)) ?? el).focus(), 30);
  return openSheet;
}
export const closeSheet = () => openSheet?.close();

// ---------- Всплывающее сообщение ----------
let toastTimer = null;
export function toast(text, { undo, seconds = UNDO_SECONDS, kind = 'ok' } = {}) {
  $('.toast')?.remove();
  clearInterval(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  let left = seconds;
  el.innerHTML = `${icon(kind === 'error' ? 'alarm' : 'ok')}<span class="grow">${esc(text)}</span>${undo ? `<button class="btn" data-undo>${icon('undo')}Отменить <span class="num" data-left>(${left})</span></button>` : ''}`;
  document.body.append(el);
  const remove = () => { clearInterval(toastTimer); el.classList.add('out'); setTimeout(() => el.remove(), 120); };
  if (undo) {
    $('[data-undo]', el).addEventListener('click', async () => { remove(); await undo(); });
    toastTimer = setInterval(() => { left--; const s = $('[data-left]', el); if (s) s.textContent = `(${left})`; if (left <= 0) remove(); }, 1000);
  } else {
    toastTimer = setTimeout(remove, kind === 'error' ? 8000 : 4000);
  }
}

// Кнопка «занята» на время запроса: блокируется, текст меняется
export async function busy(btn, fn, text = 'Сохраняю…') {
  const html = btn.innerHTML;
  btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = text;
  try { return await fn(); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = html; }
}

// Подсказка режима обучения (видна, только когда режим включён)
export const hint = text => `<p class="hint">${icon('learn', { size: 20 })}<span>${text}</span></p>`;

// ---------- Микроанимации ----------
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Числа досчитываются от 0 при первом открытии экрана (за сеанс): <b data-count="1142" data-count-key="herd">1 142</b>
// Цифры моноширинные — вёрстка не прыгает. При «уменьшить движение» сразу итоговое число.
export function countUp(root = document) {
  root.querySelectorAll('[data-count]').forEach(el => {
    const target = Number(el.dataset.count), key = `boviid-counted:${el.dataset.countKey ?? ''}`;
    if (!Number.isFinite(target) || reduceMotion() || sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    const suffix = el.dataset.countSuffix ?? '', start = performance.now(), dur = 600;
    const step = now => {
      const k = Math.min(1, (now - start) / dur), eased = 1 - (1 - k) ** 3;
      el.textContent = Math.round(target * eased).toLocaleString('ru-RU') + suffix;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// После сохранения записи: бирка коровы в паспорте коротко «кивает», рядом прорисовывается галочка
export function celebrate() {
  const t = document.querySelector('main .tag.l');
  if (!t || reduceMotion()) return;
  t.classList.remove('nod'); void t.offsetWidth; t.classList.add('nod');
  const c = document.createElement('span');
  c.className = 'done-check';
  c.setAttribute('aria-hidden', 'true');
  c.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>';
  t.append(c);
  setTimeout(() => c.classList.add('out'), 900);
  setTimeout(() => { c.remove(); t.classList.remove('nod'); }, 1150);
}
