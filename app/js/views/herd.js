// «Стадо». Зоотехник и руководитель — сводка: головы по группам, индекс полноты, неполная история,
// полнота записей по сотрудникам. Остальные — список коров по группам.
import { herdSummary, hasRole, dict, listAnimals, groupCounts } from '../api.js';
import { icon } from '../icons.js';
import { $, $$, esc, tag, empty, failed, fmtNum, ageText, hint, countUp } from '../ui.js';

export async function render(main, _p, { setTitle }) {
  setTitle('Стадо');
  return hasRole('zoo') ? summary(main) : list(main);
}

async function summary(main) {
  main.innerHTML = `<div class="kpis">${'<div class="skeleton" style="height:112px"></div>'.repeat(3)}</div><div class="skeleton" style="height:320px;margin-top:24px"></div>`;
  let s;
  try { s = await herdSummary(); }
  catch (err) { main.innerHTML = failed(err); $('#retry')?.addEventListener('click', () => summary(main)); return; }
  const c = s.completeness;
  const max = Math.max(...s.by_group.map(g => g.count), 1);
  const missingNames = Object.entries(c.missing).sort((a, b) => b[1] - a[1]);
  main.innerHTML = `
    <div class="kpis">
      <div class="kpi"><p class="label">В стаде</p><p class="value" data-count="${s.in_herd}" data-count-key="herd-in">${fmtNum(s.in_herd)}</p><p class="muted">${fmtNum(s.by_sex?.F ?? 0)} коров и тёлок, ${fmtNum(s.by_sex?.M ?? 0)} бычков</p></div>
      <div class="kpi"><p class="label">Индекс полноты данных</p><p class="value" data-count="${c.index}" data-count-key="herd-index" data-count-suffix="%">${c.index}%</p><p class="muted">полный паспорт у ${fmtNum(c.full)} из ${fmtNum(c.total)}</p></div>
      <div class="kpi"><p class="label">Неполная история</p><p class="value" data-count="${s.incomplete_count}" data-count-key="herd-incomplete">${fmtNum(s.incomplete_count)}</p><p class="muted">${fmtNum(s.import_issues_open)} строк из Excel ждут разбора</p></div>
    </div>
    <div class="row wrap" style="margin-top:16px"><a class="btn" href="#/milk">${icon('milk')}Загрузить контрольную дойку</a></div>
    ${hint('Индекс полноты — средняя доля заполненных частей паспорта: ИНЖ, происхождение, ветмероприятия за год, а у коров старше 26 мес. ещё осеменения, отёлы и удои.')}
    <div class="section-title"><h2>Головы по группам</h2><button class="btn quiet" id="as-table">${icon('list')}Таблицей</button></div>
    <div class="block">
      <div class="bars" id="bars" role="img" aria-label="Головы по группам: ${s.by_group.map(g => `${g.name} ${g.count}`).join(', ')}">
        ${s.by_group.map(g => `<div class="bar-row"><span>${esc(g.name)}</span><span class="bar" style="width:${(100 * g.count / max).toFixed(1)}%"></span><span class="n">${fmtNum(g.count)}</span></div>`).join('')}
      </div>
      <div class="table-wrap" id="groups-table" hidden><table><thead><tr><th>Группа</th><th class="num">Голов</th></tr></thead>
        <tbody>${s.by_group.map(g => `<tr><td>${esc(g.name)}</td><td class="num">${fmtNum(g.count)}</td></tr>`).join('')}</tbody></table></div>
    </div>
    <div class="section-title"><h2>Чего не хватает в паспортах</h2></div>
    <div class="block">${missingNames.length ? `<ul class="feed">${missingNames.map(([k, n]) => `<li><span class="date num">${fmtNum(n)}</span><span>${esc(k)}</span></li>`).join('')}</ul>` : empty('Все паспорта полные.')}</div>
    <div class="section-title"><h2>Неполная история</h2><span class="muted num">${fmtNum(s.incomplete_count)}</span></div>
    ${s.incomplete.length ? `<ul class="list">${s.incomplete.slice(0, 30).map(a => `<li><a class="list-item" href="#/cow/${a.id}">${tag(a.inv_no)}
        <span class="grow"><span class="title">${esc(a.name ?? 'Без клички')}</span><br><span class="muted small">нет: ${esc(a.missing.join(', '))}</span></span>${icon('next')}</a></li>`).join('')}</ul>
      ${s.incomplete_count > 30 ? `<p class="muted small" style="margin-top:8px">Показаны первые 30 из ${fmtNum(s.incomplete_count)}: сначала те, у кого не хватает больше всего.</p>` : ''}` : empty('У всех животных в стаде полная история.')}
    <div class="section-title"><h2>Полнота записей по сотрудникам</h2></div>
    ${hint('Осеменаторы: у какой доли осеменений записан результат УЗИ. Ветврачи: какую долю записей удалось привязать к корове (остальные записаны только кличкой).')}
    <div class="table-wrap"><table>
      <thead><tr><th>Сотрудник</th><th>Что считаем</th><th class="num">Записей</th><th class="num">Полных</th><th class="num">Доля</th></tr></thead>
      <tbody>
        ${s.staff.ins.map(r => staffRow(r, 'осеменения с результатом УЗИ')).join('')}
        ${s.staff.vet.map(r => staffRow(r, 'лечения, привязанные к корове')).join('')}
      </tbody></table></div>`;
  countUp(main);
  $('#as-table').addEventListener('click', e => {
    const t = $('#groups-table'), showTable = t.hidden;
    t.hidden = !showTable; $('#bars').hidden = showTable;
    e.currentTarget.innerHTML = showTable ? `${icon('chart')}Полосами` : `${icon('list')}Таблицей`;
  });
}

const staffRow = (r, what) => `<tr><td>${esc(r.who)}</td><td>${what}</td><td class="num">${fmtNum(r.n)}</td><td class="num">${fmtNum(r.ok)}</td>
  <td class="num">${r.n ? Math.round(100 * r.ok / r.n) : 0}%</td></tr>`;

// Полевые должности: коровы по группам
async function list(main) {
  const [groups, counts] = await Promise.all([dict('groups'), groupCounts()]).catch(err => { main.innerHTML = failed(err); return [null, null]; });
  if (!groups) return;
  let current = groups.find(g => counts[g.id])?.id ?? null;
  main.innerHTML = `
    <div class="chips" role="group" aria-label="Группа">${groups.filter(g => counts[g.id]).map(g =>
      `<button class="chip small" data-g="${g.id}" aria-pressed="${String(g.id === current)}">${esc(g.name)} <span class="num muted">${counts[g.id]}</span></button>`).join('')}</div>
    <div id="cows" style="margin-top:16px"></div>`;
  const load = async () => {
    const box = $('#cows');
    box.innerHTML = '<div class="skeleton" style="height:240px"></div>';
    try {
      const rows = await listAnimals({ groupId: current });
      box.innerHTML = rows.length ? `<ul class="list">${rows.map(a => `<li><a class="list-item" href="#/cow/${a.id}">${tag(a.inv_no, { size: 'm' })}
          <span class="grow"><span class="title">${esc(a.name ?? 'Без клички')}</span><br><span class="muted small">${ageText(a.birth_date)}</span></span>${icon('next')}</a></li>`).join('')}</ul>`
        : empty('В этой группе сейчас нет коров.');
    } catch (err) { box.innerHTML = failed(err); $('#retry')?.addEventListener('click', load); }
  };
  $$('[data-g]', main).forEach(b => b.addEventListener('click', () => {
    current = +b.dataset.g;
    $$('[data-g]', main).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    load();
  }));
  load();
}
