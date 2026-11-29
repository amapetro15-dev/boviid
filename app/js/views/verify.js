// Проверка паспорта по QR-коду: открывается без входа. Показывает, что паспорт настоящий,
// статус животного, последние прививки и исследования, действующие запреты.
import { verifyPassport } from '../api.js';
import { icon } from '../icons.js';
import { esc, tag, fmtDate, ageText, formatInzh } from '../ui.js';
import { STATUS_NAMES } from '../settings.js';

export async function render(root, idOrParams) {
  // открывается и без входа (id), и изнутри приложения (список частей адреса)
  const id = Array.isArray(idOrParams) ? idOrParams[0] : idOrParams;
  document.title = 'Проверка паспорта — BoviID';
  root.innerHTML = `<main id="main" style="padding-bottom:32px"><div class="skeleton" style="height:200px"></div></main>`;
  const main = root.querySelector('main');
  let p = null, err = null;
  try { p = /^[0-9a-f-]{36}$/i.test(id ?? '') ? await verifyPassport(id) : null; } catch (e) { err = e; }
  if (err) {
    main.innerHTML = `<div class="state error" role="alert">${icon('alarm', { size: 40 })}<h1>Не удалось проверить</h1>
      <p>Нет связи с сервером. Проверьте интернет и отсканируйте код ещё раз.</p></div>`;
    return;
  }
  if (!p) {
    main.innerHTML = `<div class="state error" role="alert">${icon('alarm', { size: 40 })}<h1>Паспорт не найден</h1>
      <p>Такого животного нет в BoviID. Возможно, документ поддельный или запись удалена. Свяжитесь с хозяйством.</p></div>`;
    return;
  }
  const active = p.status === 'active';
  main.innerHTML = `
    <section class="stack">
      <p class="badge" style="font-size:16px">${icon('ok', { size: 20 })}Паспорт есть в BoviID. Проверено ${new Date(p.checked_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' в')}</p>
      <div class="row wrap" style="align-items:flex-start">
        ${tag(p.inv_no, { size: 'l', inzh: p.inzh, muted: !active })}
        <div class="grow"><h1 style="font-size:24px">${esc(p.name ?? 'Без клички')}</h1>
          <p class="muted">${esc(p.breed ?? '')}, ${p.sex === 'M' ? 'бычок' : 'тёлка/корова'}, ${ageText(p.birth_date)}</p>
          <p class="muted">Родилась ${fmtDate(p.birth_date)}${p.inzh ? `, ИНЖ ${esc(formatInzh(p.inzh))}` : ''}</p></div>
      </div>
      <div class="badges">
        <span class="badge ${active ? '' : 'alarm'}">${icon(active ? 'herd' : 'disposal', { size: 18 })}${active ? 'В стаде' : `${STATUS_NAMES[p.status]} ${fmtDate(p.disposal_date)}`}</span>
        ${p.milk_ban_until ? `<span class="badge alarm">${icon('milk', { size: 18 })}Молоко нельзя до ${fmtDate(p.milk_ban_until)}</span>` : ''}
        ${p.meat_ban_until ? `<span class="badge alarm">${icon('block', { size: 18 })}На мясо нельзя до ${fmtDate(p.meat_ban_until)}</span>` : ''}
        ${!p.milk_ban_until && !p.meat_ban_until ? `<span class="badge">${icon('ok', { size: 18 })}Действующих запретов нет</span>` : ''}
      </div>
    </section>
    <div class="section-title"><h2>Прививки и исследования</h2><span class="muted small">последние по каждому виду</span></div>
    ${p.procedures.length ? `<div class="table-wrap"><table><thead><tr><th>Мероприятие</th><th>Дата</th><th>Результат</th></tr></thead><tbody>
      ${p.procedures.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${fmtDate(x.date)}</td>
        <td>${x.result === 'positive' ? `<b style="color:var(--alarm)">положительно</b>` : x.result === 'negative' ? 'отрицательно' : 'проведено'}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">Записей нет.</p>'}
    <p class="muted small" style="margin-top:24px">Страница проверки BoviID. Полный паспорт доступен сотрудникам хозяйства после входа.</p>`;
}
