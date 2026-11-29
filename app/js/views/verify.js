// Проверка паспорта по QR-коду: открывается без входа. Карточка «Паспорт подлинный» с печатью,
// статус животного, последние прививки и исследования, действующие запреты.
import { verifyPassport } from '../api.js';
import { icon } from '../icons.js';
import { esc, tag, fmtDate, ageText, formatInzh } from '../ui.js';
import { STATUS_NAMES } from '../settings.js';

// Печать: круг и галочка (или крест) прорисовываются по контуру
const seal = ok => `<svg class="seal ${ok ? '' : 'bad'}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <circle class="ring" cx="32" cy="32" r="28" stroke="currentColor" stroke-width="4" pathLength="1"/>
  ${ok ? '<path class="mark" d="M19 33l9 9 17-19" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/>'
       : '<path class="mark" d="M22 22l20 20M42 22L22 42" stroke="currentColor" stroke-width="5" stroke-linecap="round" pathLength="1"/>'}
</svg>`;

const card = (ok, title, text) => `<main id="main" style="padding-bottom:32px">
  <article class="verify-card stack" role="${ok ? 'status' : 'alert'}">
    <div class="verify-head">${seal(ok)}<div><h1 style="font-size:24px">${title}</h1><p class="muted">${text}</p></div></div>
  </article></main>`;

export async function render(root, idOrParams) {
  // открывается и без входа (id), и изнутри приложения (список частей адреса)
  const id = Array.isArray(idOrParams) ? idOrParams[0] : idOrParams;
  document.title = 'Проверка паспорта — BoviID';
  root.innerHTML = `<main id="main" style="padding-bottom:32px"><div class="skeleton" style="height:120px"></div>
    <div class="skeleton" style="height:200px;margin-top:16px"></div></main>`;
  let p = null, err = null;
  try { p = /^[0-9a-f-]{36}$/i.test(id ?? '') ? await verifyPassport(id) : null; } catch (e) { err = e; }
  if (err) { root.innerHTML = card(false, 'Не удалось проверить', 'Нет связи с сервером. Проверьте интернет и отсканируйте код ещё раз.'); return; }
  if (!p) { root.innerHTML = card(false, 'Паспорт не найден', 'Такого животного нет в BoviID. Возможно, документ поддельный или запись удалена. Свяжитесь с хозяйством.'); return; }

  const active = p.status === 'active';
  const checked = new Date(p.checked_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' в');
  root.innerHTML = `<main id="main" style="padding-bottom:32px">
    <article class="verify-card stack" role="status">
      <div class="verify-head">${seal(true)}
        <div><h1 style="font-size:24px">Паспорт подлинный</h1><p class="muted">Запись есть в BoviID. Проверено ${checked}</p></div>
      </div>
      <div class="verify-rows stack">
        <div class="row wrap" style="align-items:flex-start">
          ${tag(p.inv_no, { size: 'l', inzh: p.inzh, muted: !active })}
          <div class="grow"><h2>${esc(p.name ?? 'Без клички')}</h2>
            <p class="muted">${esc(p.breed ?? '')}, ${p.sex === 'M' ? 'бычок' : 'тёлка/корова'}, ${ageText(p.birth_date)}</p>
            <p class="muted">Родилась ${fmtDate(p.birth_date)}${p.inzh ? `, ИНЖ ${esc(formatInzh(p.inzh))}` : ''}</p></div>
        </div>
        <div class="badges">
          <span class="badge ${active ? '' : 'alarm'}">${icon(active ? 'herd' : 'disposal', { size: 18 })}${active ? 'В стаде' : `${STATUS_NAMES[p.status]} ${fmtDate(p.disposal_date)}`}</span>
          ${p.milk_ban_until ? `<span class="badge alarm">${icon('milk', { size: 18 })}Молоко нельзя до ${fmtDate(p.milk_ban_until)}</span>` : ''}
          ${p.meat_ban_until ? `<span class="badge alarm">${icon('block', { size: 18 })}На мясо нельзя до ${fmtDate(p.meat_ban_until)}</span>` : ''}
          ${!p.milk_ban_until && !p.meat_ban_until ? `<span class="badge">${icon('ok', { size: 18 })}Действующих запретов нет</span>` : ''}
        </div>
        <div>
          <h3 style="margin-bottom:8px">Прививки и исследования</h3>
          ${p.procedures.length ? `<ul class="feed">${p.procedures.map(x => `<li style="grid-template-columns:1fr auto;align-items:center">
              <div><p class="ev-title">${esc(x.name)}</p><p class="meta num">${fmtDate(x.date)}</p></div>
              ${x.result === 'positive' ? `<span class="badge alarm">${icon('alarm', { size: 18 })}положительно</span>`
                : x.result === 'negative' ? `<span class="badge">${icon('ok', { size: 18 })}отрицательно</span>` : `<span class="badge sky">проведено</span>`}
            </li>`).join('')}</ul>` : '<p class="muted">Записей нет.</p>'}
        </div>
        <p class="muted small">Последние по каждому виду. Полный паспорт доступен сотрудникам хозяйства после входа.</p>
      </div>
    </article></main>`;
}
