// Автопроверка экрана по чек-листу качества (шаг 9). Запускается в браузере на открытой странице:
//   const r = await window.__auditPage();
// Ищет: элементы нажатия меньше 44×44 px, текст с контрастом ниже нормы (4,5:1; крупный — 3:1),
// кнопки и ссылки без подписи, поля без подписи, горизонтальную прокрутку, иконки-эмодзи.
window.__auditPage = function () {
  const issues = [];
  const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden]'); };
  const label = el => (el.getAttribute('aria-label') || el.textContent || el.value || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 40);

  // 1. Размер целей нажатия (ссылки внутри обычного текста — исключение по правилам WCAG)
  for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]')) {
    if (!visible(el)) continue;
    if (el.matches('input[type=checkbox], input[type=radio]')) {
      const wrap = el.closest('label'); const r = (wrap ?? el).getBoundingClientRect();
      if (r.height < 44) issues.push({ kind: 'мелкая цель', el: `флажок «${label(wrap ?? el)}»`, size: `${Math.round(r.width)}×${Math.round(r.height)}` });
      continue;
    }
    if (el.tagName === 'A' && el.closest('p, li.feed-text') && !el.classList.contains('btn')) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 44 || r.width < 44) issues.push({ kind: 'мелкая цель', el: `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} «${label(el)}»`, size: `${Math.round(r.width)}×${Math.round(r.height)}` });
  }
  // 2. Подписи у кнопок, ссылок и полей
  for (const el of document.querySelectorAll('button, a[href], [role=button]')) {
    if (visible(el) && !label(el) && !el.querySelector('[aria-label]')) issues.push({ kind: 'нет подписи', el: el.outerHTML.slice(0, 80) });
  }
  for (const el of document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]), select, textarea')) {
    if (visible(el) && !el.labels?.length && !el.getAttribute('aria-label')) issues.push({ kind: 'поле без подписи', el: el.id || el.outerHTML.slice(0, 60) });
  }
  // 3. Контраст текста
  const rgb = s => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
  const bgOf = el => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none' && !e.classList.contains('skeleton')) return null;   // градиент/картинка — не считаем
      const c = rgb(s.backgroundColor); if (c && c.a > 0.9) return c;
      // «полоса» совета (box-shadow inset) не меняет фон под текстом
    }
    return rgb(getComputedStyle(document.body).backgroundColor);
  };
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode; const el = t.parentElement;
    if (!t.textContent.trim() || !el || seen.has(el) || el.closest('svg, .skeleton, [aria-hidden=true], script, style, noscript') || !visible(el)) continue;
    seen.add(el);
    const s = getComputedStyle(el); const fg = rgb(s.color), bg = bgOf(el);
    if (!fg || !bg) continue;
    let alpha = fg.a * Number(s.opacity);
    for (let e = el.parentElement; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
    const mix = { r: fg.r * alpha + bg.r * (1 - alpha), g: fg.g * alpha + bg.g * (1 - alpha), b: fg.b * alpha + bg.b * (1 - alpha) };
    const L1 = lum(mix), L2 = lum(bg); const ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 600;
    const need = el.closest('[disabled], [aria-disabled=true]') ? 0 : size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need) issues.push({ kind: 'контраст', el: `«${t.textContent.trim().slice(0, 30)}»`, ratio: ratio.toFixed(2), need, size: `${size}px` });
  }
  // 4. Горизонтальная прокрутка страницы и шрифт меньше 14 px у текста
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 0) issues.push({ kind: 'горизонтальная прокрутка', el: `${over}px` });
  // 5. Эмодзи вместо иконок
  if (/\p{Extended_Pictographic}/u.test(document.body.innerText.replace(/[©®™]/g, ''))) issues.push({ kind: 'эмодзи в тексте', el: (document.body.innerText.match(/\p{Extended_Pictographic}/u) || [''])[0] });
  return issues;
};
'audit ready';
