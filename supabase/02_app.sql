-- =====================================================================
-- BoviID — функции для сайта: советы системы и сводка стада.
-- Применяется после 01_schema.sql (npm run db:apply применяет оба файла по порядку).
--
-- Советы считает база, а не браузер: так бригадир получает готовый совет
-- «пора в сухостой», но сами осеменения ему по-прежнему не видны.
-- Пороги приходят из сайта (app/js/settings.js — один файл настроек);
-- если порог не передан, берётся значение по умолчанию ниже.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Советы системы для моих должностей.
-- Каждый совет: уровень (alarm / warn / info), что случилось, почему (с цифрами), что сделать.
-- animal_id пустой — совет про группу (например, ревакцинация 46 голов).
-- ---------------------------------------------------------------------
create or replace function herd.tips(p jsonb default '{}'::jsonb)
returns table (level text, kind text, roles text[], animal_id uuid, inv_no text, animal_name text,
               group_name text, title text, why text, action text, due date)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s jsonb := jsonb_build_object(
    'milk_drop_pct', 20,          -- падение удоя к среднему, %
    'milk_avg_months', 3,         -- за сколько месяцев среднее
    'milk_recent_days', 60,       -- последний контроль не старше
    'vwp_days', 50,               -- после отёла можно осеменять через, дн.
    'heifer_breeding_months', 15, -- тёлок осеменяют с возраста, мес.
    'repeat_heat_days', 21,       -- после «яловая» повторить через, дн.
    'preg_check_from', 30,        -- УЗИ после осеменения: с какого дня
    'preg_check_late', 60,        -- после этого дня отсутствие УЗИ — пробел в данных
    'gestation_days', 280,        -- стельность, дн.
    'calving_soon_days', 14,      -- «скоро отёл» за, дн.
    'calving_overdue_days', 7,    -- «отёл просрочен» через, дн. после ожидаемого
    'calving_overdue_max', 90,    -- дольше — скорее пропущена запись, совет не показываем
    'dry_off_days', 60,           -- в сухостой за, дн. до отёла
    'high_group_low_kg', 25,      -- в «Раздое» удой ниже, кг
    'repeat_disease_count', 3,    -- одна болезнь столько раз
    'repeat_disease_days', 365,   -- за столько дней
    'cull_failed_ins', 4,         -- столько осеменений без стельности — кандидат на выбраковку
    'withdrawal_soon_days', 2,    -- срок ожидания кончается в ближайшие, дн.
    'revaccination_soon_days', 14,-- ревакцинация в ближайшие, дн.
    'adult_months', 26            -- корове уже должен быть отёл, мес.
  ) || coalesce(p, '{}'::jsonb);
  my  text[] := (select array_agg(r::text) from unnest(staff.my_roles()) r);
  d   date   := current_date;
begin
  if my is null then return; end if;

  return query
  with
  a as (   -- животные в стаде
    select an.id, an.inv_no, an.name, an.sex, an.birth_date, an.inzh, g.name as gname, g.kind as gkind
      from herd.animals an left join herd.groups g on g.id = an.group_id
     where an.status = 'active'
  ),
  last_calv as (
    select distinct on (e.animal_id) e.animal_id, e.event_date
      from herd.events e join a on a.id = e.animal_id
     where e.type = 'calving' order by e.animal_id, e.event_date desc
  ),
  ins_cur as (   -- осеменения в текущем цикле (после последнего отёла)
    select e.animal_id, e.id, e.event_date
      from herd.events e join a on a.id = e.animal_id left join last_calv c on c.animal_id = e.animal_id
     where e.type = 'insemination' and (c.event_date is null or e.event_date > c.event_date)
  ),
  li as (        -- последнее осеменение цикла + результат УЗИ по нему
    select distinct on (i.animal_id) i.animal_id, i.id as ins_id, i.event_date as ins_date,
           (select count(*) from ins_cur x where x.animal_id = i.animal_id) as n_ins,
           (select pc.data->>'result' from herd.events pc
             where pc.animal_id = i.animal_id and pc.type = 'pregnancy_check'
               and ((pc.data->>'insemination_id')::uuid = i.id
                    or (pc.data->>'insemination_id' is null and pc.event_date > i.event_date))
             order by pc.event_date desc limit 1) as res
      from ins_cur i order by i.animal_id, i.event_date desc
  ),
  preg as (select li.*, li.ins_date + (s->>'gestation_days')::int as expected from li where li.res = 'pregnant'),
  m as (
    select r.animal_id, r.record_date, r.yield_kg,
           row_number() over (partition by r.animal_id order by r.record_date desc) as rn
      from herd.milk_records r join a on a.id = r.animal_id
  ),
  mlast as (select * from m where rn = 1 and record_date >= d - (s->>'milk_recent_days')::int),
  mavg as (
    select l.animal_id, l.yield_kg as last_kg, l.record_date, avg(x.yield_kg) as avg_kg, count(x.*) as n
      from mlast l join m x on x.animal_id = l.animal_id and x.rn > 1
                             and x.record_date >= l.record_date - make_interval(months => (s->>'milk_avg_months')::int)
     group by l.animal_id, l.yield_kg, l.record_date
  ),
  dis as (       -- повторные болезни
    select e.animal_id, e.data->>'diagnosis' as diag, count(*) as n, max(e.event_date) as last_date
      from herd.events e join a on a.id = e.animal_id
     where e.type in ('treatment','disease') and e.event_date >= d - (s->>'repeat_disease_days')::int
     group by e.animal_id, e.data->>'diagnosis'
    having count(*) >= (s->>'repeat_disease_count')::int
  ),
  pos as (       -- последний результат исследования положительный
    select distinct on (e.animal_id, e.data->>'procedure') e.animal_id, e.data->>'procedure' as proc,
           e.event_date, e.data->>'result' as res
      from herd.events e join a on a.id = e.animal_id
     where e.type = 'vet_test' and e.data->>'result' is not null
     order by e.animal_id, e.data->>'procedure', e.event_date desc
  ),
  ban as (       -- действующие запреты после лечения
    select distinct on (e.animal_id) e.animal_id, e.milk_ban_until, e.meat_ban_until,
           coalesce(e.meat_ban_until, e.milk_ban_until) as sale_ban, e.data->>'drug' as drug, e.event_date
      from herd.events e join a on a.id = e.animal_id
     where e.type = 'treatment' and coalesce(e.meat_ban_until, e.milk_ban_until) >= d
     order by e.animal_id, coalesce(e.meat_ban_until, e.milk_ban_until) desc
  ),
  rv as (        -- плановые мероприятия: сколько голов пора делать
    select p.name, p.kind, p.repeat_days,
           count(*) filter (where x.last is null or x.last + p.repeat_days < d) as overdue,
           count(*) filter (where x.last + p.repeat_days between d and d + (s->>'revaccination_soon_days')::int) as soon
      from herd.procedures p cross join a
      left join lateral (select max(e.event_date) as last from herd.events e
                          where e.animal_id = a.id and e.type in ('vaccination','vet_test')
                            and (e.data->>'procedure_id')::int = p.id) x on true
     where p.active and p.repeat_days is not null and a.birth_date <= d - 90
     group by p.name, p.kind, p.repeat_days
  ),
  t as (
    -- ===== ветврач =====
    select 'alarm' as level, 'milk_drop' as kind, array['vet'] as roles, a.id as animal_id, a.inv_no as inv_no,
           a.name as animal_name, a.gname as group_name,
           'Удой упал на ' || round(100 * (1 - v.last_kg / v.avg_kg)) || '%' as title,
           'Контроль ' || to_char(v.record_date, 'DD.MM') || ': ' || replace(v.last_kg::text, '.', ',') || ' кг, в среднем за '
             || (s->>'milk_avg_months') || ' мес. было ' || replace(round(v.avg_kg, 1)::text, '.', ',') || ' кг (' || v.n || ' контроля).' as why,
           'Осмотреть корову: мастит, хромота, кетоз' as action, v.record_date as due
      from mavg v join a on a.id = v.animal_id
     where v.avg_kg > 0 and v.last_kg <= v.avg_kg * (1 - (s->>'milk_drop_pct')::numeric / 100)
    union all
    select 'info', 'withdrawal_end', array['vet'], a.id, a.inv_no, a.name, a.gname,
           'Срок ожидания по молоку кончается ' || to_char(b.milk_ban_until, 'DD.MM'),
           'После препарата «' || coalesce(b.drug, '—') || '» от ' || to_char(b.event_date, 'DD.MM') || '.',
           'Проверить молоко и вернуть корову в общую дойку', b.milk_ban_until
      from ban b join a on a.id = b.animal_id
     where b.milk_ban_until between d and d + (s->>'withdrawal_soon_days')::int
    union all
    select case when r.overdue > 0 then 'warn' else 'info' end, 'revaccination', array['vet'], null, null, null, null,
           r.name || ': ' || (r.overdue + r.soon) || ' голов',
           'Повтор раз в ' || r.repeat_days || ' дн. Просрочено: ' || r.overdue || ', в ближайшие '
             || (s->>'revaccination_soon_days') || ' дн.: ' || r.soon || '.',
           case when r.kind = 'test' then 'Запланировать исследование' else 'Запланировать вакцинацию' end, null::date
      from rv r where r.overdue + r.soon > 0
    union all
    select 'warn', 'repeat_disease', array['vet','zoo'], a.id, a.inv_no, a.name, a.gname,
           coalesce(x.diag, 'Болезнь') || ' ' || x.n || ' раза за год',
           'Последний раз ' || to_char(x.last_date, 'DD.MM.YYYY') || '. Лечение не даёт стойкого результата.',
           'Сменить схему лечения или обсудить выбраковку', x.last_date
      from dis x join a on a.id = x.animal_id
    union all
    select 'alarm', 'positive_test', array['vet','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Положительный результат: ' || lower(x.proc),
           'Исследование ' || to_char(x.event_date, 'DD.MM.YYYY') || ', корова по-прежнему в стаде.',
           'Изолировать и решить вопрос о выбраковке', x.event_date
      from pos x join a on a.id = x.animal_id where x.res = 'positive'
    -- ===== осеменатор и зоотехник =====
    union all
    select 'warn', 'to_inseminate', array['ins','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Пора осеменять',
           'После отёла ' || to_char(c.event_date, 'DD.MM') || ' прошло ' || (d - c.event_date) || ' дн., осеменений не было.',
           'Проверить охоту и осеменить', c.event_date + (s->>'vwp_days')::int
      from last_calv c join a on a.id = c.animal_id
     where d - c.event_date >= (s->>'vwp_days')::int
       and not exists (select 1 from ins_cur i where i.animal_id = c.animal_id)
       and coalesce(a.gkind, '') not in ('dry','maternity')
    union all
    select 'info', 'to_inseminate', array['ins','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Повторить осеменение',
           'УЗИ после осеменения ' || to_char(l.ins_date, 'DD.MM') || ': яловая. Это ' || l.n_ins || '-е осеменение в цикле.',
           'Проверить охоту и осеменить повторно', l.ins_date + (s->>'repeat_heat_days')::int
      from li l join a on a.id = l.animal_id
     where l.res = 'open' and d - l.ins_date >= (s->>'repeat_heat_days')::int
    union all
    select 'info', 'to_inseminate', array['ins','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Тёлка готова к осеменению',
           'Возраст ' || (extract(year from age(d, a.birth_date)) * 12 + extract(month from age(d, a.birth_date)))::int
             || ' мес., осеменений ещё не было.',
           'Проверить охоту и осеменить', null::date
      from a
     where a.sex = 'F' and a.birth_date <= d - make_interval(months => (s->>'heifer_breeding_months')::int)
       and a.gkind in ('breeding','heifers')
       and not exists (select 1 from last_calv c where c.animal_id = a.id)
       and not exists (select 1 from ins_cur i where i.animal_id = a.id)
    union all
    select case when d - l.ins_date > (s->>'preg_check_late')::int then 'warn' else 'info' end,
           'preg_check', array['ins','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Проверить стельность',
           'Осеменена ' || to_char(l.ins_date, 'DD.MM') || ', прошло ' || (d - l.ins_date) || ' дн., результата УЗИ нет.',
           'Сделать УЗИ и записать результат', l.ins_date + (s->>'preg_check_from')::int
      from li l join a on a.id = l.animal_id
     where l.res is null and d - l.ins_date between (s->>'preg_check_from')::int and 150
    -- ===== оператор родилки и зоотехник =====
    union all
    select case when d > p.expected + (s->>'calving_overdue_days')::int then 'alarm' else 'warn' end,
           case when d > p.expected + (s->>'calving_overdue_days')::int then 'calving_overdue' else 'calving_soon' end,
           array['opr','zoo'], a.id, a.inv_no, a.name, a.gname,
           case when d > p.expected + (s->>'calving_overdue_days')::int
                then 'Отёл просрочен на ' || (d - p.expected) || ' дн.'
                else 'Скоро отёл: ' || to_char(p.expected, 'DD.MM') end,
           'Осеменена ' || to_char(p.ins_date, 'DD.MM.YYYY') || ', УЗИ: стельная. Ожидаемый отёл '
             || to_char(p.expected, 'DD.MM.YYYY') || '.',
           case when d > p.expected + (s->>'calving_overdue_days')::int
                then 'Осмотреть корову; если отёл был — записать его'
                else 'Подготовить место в родильном' end,
           p.expected
      from preg p join a on a.id = p.animal_id
     where d between p.expected - (s->>'calving_soon_days')::int and p.expected + (s->>'calving_overdue_max')::int
    -- ===== бригадир =====
    union all
    select 'warn', 'dry_off', array['brg','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Пора в сухостой',
           'Ожидаемый отёл ' || to_char(p.expected, 'DD.MM.YYYY') || ', до него ' || (p.expected - d) || ' дн. Сейчас в группе «'
             || coalesce(a.gname, 'без группы') || '».',
           'Перевести в «Сухостой»', p.expected - (s->>'dry_off_days')::int
      from preg p join a on a.id = p.animal_id
     where p.expected - d between 0 and (s->>'dry_off_days')::int
       and coalesce(a.gkind, '') not in ('dry','maternity','hospital')
    union all
    select 'info', 'low_yield_high', array['brg','zoo'], a.id, a.inv_no, a.name, a.gname,
           'Низкий удой в «' || a.gname || '»',
           'Контроль ' || to_char(v.record_date, 'DD.MM') || ': ' || replace(v.yield_kg::text, '.', ',') || ' кг при пороге ' || (s->>'high_group_low_kg') || ' кг.',
           'Перевести в группу «Дойное»', v.record_date
      from mlast v join a on a.id = v.animal_id
     where a.gkind = 'high' and v.yield_kg < (s->>'high_group_low_kg')::numeric
    -- ===== бухгалтерия =====
    union all
    select 'alarm', 'sale_ban', array['buh'], a.id, a.inv_no, a.name, a.gname,
           'Продавать на мясо нельзя до ' || to_char(b.sale_ban, 'DD.MM.YYYY'),
           'Лечение «' || coalesce(b.drug, '—') || '» ' || to_char(b.event_date, 'DD.MM')
             || case when b.meat_ban_until is null then '. Срок по мясу не заполнен — взят срок по молоку.' else '.' end,
           'Не оформлять продажу и выбраковку до этой даты', b.sale_ban
      from ban b join a on a.id = b.animal_id
    -- ===== кандидаты на выбраковку: зоотехник, бухгалтерия, руководитель =====
    union all
    select 'warn', 'cull_candidate', array['zoo','buh'], a.id, a.inv_no, a.name, a.gname,
           'Кандидат на выбраковку',
           concat_ws(' ',
             case when l.n_ins >= (s->>'cull_failed_ins')::int and coalesce(l.res, '') <> 'pregnant'
                  then l.n_ins || ' осеменений без стельности.' end,
             case when exists (select 1 from dis x where x.animal_id = a.id) then 'Повторные болезни.' end,
             case when exists (select 1 from pos x where x.animal_id = a.id and x.res = 'positive') then 'Положительный анализ.' end),
           'Обсудить с руководителем и ветврачом', null::date
      from a left join li l on l.animal_id = a.id
     where (l.n_ins >= (s->>'cull_failed_ins')::int and coalesce(l.res, '') <> 'pregnant')
        or exists (select 1 from dis x where x.animal_id = a.id)
        or exists (select 1 from pos x where x.animal_id = a.id and x.res = 'positive')
    -- ===== неполная история: зоотехник =====
    union all
    select 'info', 'incomplete', array['zoo'], a.id, a.inv_no, a.name, a.gname,
           'Неполная история',
           concat_ws(' ',
             case when a.inzh is null then 'Нет ИНЖ.' end,
             case when a.sex = 'F' and a.birth_date <= d - make_interval(months => (s->>'adult_months')::int)
                       and not exists (select 1 from last_calv c where c.animal_id = a.id)
                  then 'Возраст больше ' || (s->>'adult_months') || ' мес., а отёлов в журнале нет.' end),
           'Дополнить паспорт', null::date
      from a
     where a.inzh is null
        or (a.sex = 'F' and a.birth_date <= d - make_interval(months => (s->>'adult_months')::int)
            and not exists (select 1 from last_calv c where c.animal_id = a.id))
  )
  select * from t
   where 'ruk' = any(my) or t.roles && my
   order by case t.level when 'alarm' then 0 when 'warn' then 1 else 2 end, t.due nulls last;
end $$;

-- ---------------------------------------------------------------------
-- Сводка стада: головы по группам, индекс полноты, у кого неполная история,
-- полнота записей по сотрудникам. Для зоотехника и руководителя.
-- ---------------------------------------------------------------------
create or replace function herd.herd_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  d date := current_date;
  res jsonb;
begin
  if not staff.has_role('zoo') then return null; end if;

  with
  a as (
    select an.*, g.name as gname, g.kind as gkind, g.sort_order
      from herd.animals an left join herd.groups g on g.id = an.group_id
     where an.status = 'active'
  ),
  parts as (     -- обязательные части паспорта и что есть у животного
    select a.id, a.inv_no, a.name, a.gname,
      array_remove(array[
        case when a.inzh is null then 'ИНЖ' end,
        case when (a.origin = 'own' and a.mother_id is null)
               or (a.origin in ('import','purchase') and a.origin_doc_no is null) then 'происхождение' end,
        case when a.birth_date <= d - 90 and not exists (
               select 1 from herd.events e where e.animal_id = a.id and e.type in ('vaccination','vet_test')
                 and e.event_date >= d - 365) then 'ветмероприятия за год' end,
        case when a.sex = 'F' and a.birth_date <= d - interval '26 months' and not exists (
               select 1 from herd.events e where e.animal_id = a.id and e.type = 'insemination') then 'осеменения' end,
        case when a.sex = 'F' and a.birth_date <= d - interval '26 months' and not exists (
               select 1 from herd.events e where e.animal_id = a.id and e.type = 'calving') then 'отёлы' end,
        case when a.sex = 'F' and a.birth_date <= d - interval '26 months' and not exists (
               select 1 from herd.milk_records r where r.animal_id = a.id) then 'контрольные дойки' end
      ], null) as missing,
      case when a.sex = 'F' and a.birth_date <= d - interval '26 months' then 6 else 3 end as total
    from a
  ),
  ins_by as (    -- осеменаторы: у скольких осеменений записан результат УЗИ
    select coalesce(e.author_name, emp.full_name, 'не указан') as who, count(*) as n,
           count(*) filter (where exists (select 1 from herd.events pc where pc.type = 'pregnancy_check'
                                           and (pc.data->>'insemination_id')::uuid = e.id)) as ok
      from herd.events e left join staff.employees emp on emp.id = e.created_by
     where e.type = 'insemination' group by 1
  ),
  vet_by as (    -- ветврачи: сколько записей удалось привязать к корове
    select who, sum(n) as n, sum(ok) as ok from (
      select coalesce(e.author_name, emp.full_name, 'не указан') as who, count(*) as n, count(*) as ok
        from herd.events e left join staff.employees emp on emp.id = e.created_by
       where e.type = 'treatment' group by 1
      union all
      select i.raw->>'Ветврач', count(*), 0 from herd.import_issues i
       where i.sheet = 'Ветжурнал' and i.resolved_at is null group by 1
    ) x group by who
  )
  select jsonb_build_object(
    'in_herd', (select count(*) from a),
    'by_group', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(gname, 'Без группы'), 'kind', gkind, 'count', n)
                                  order by so nulls last), '[]'::jsonb)
                   from (select gname, gkind, min(sort_order) as so, count(*) as n from a group by gname, gkind) g),
    'by_sex', (select jsonb_object_agg(sex, n) from (select sex, count(*) as n from a group by sex) x),
    'completeness', jsonb_build_object(
        'index', (select round(100 * avg(1 - cardinality(missing)::numeric / total)) from parts),
        'full', (select count(*) from parts where cardinality(missing) = 0),
        'total', (select count(*) from parts),
        'missing', (select coalesce(jsonb_object_agg(m, n), '{}'::jsonb)
                      from (select m, count(*) as n from parts, unnest(missing) m group by m) x)),
    'incomplete', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'inv_no', inv_no, 'name', name, 'group', gname,
                                     'missing', missing) order by cardinality(missing) desc, inv_no), '[]'::jsonb)
                     from (select * from parts where cardinality(missing) > 0 order by cardinality(missing) desc limit 300) x),
    'incomplete_count', (select count(*) from parts where cardinality(missing) > 0),
    'staff', jsonb_build_object(
        'ins', (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n, 'ok', ok) order by who), '[]'::jsonb) from ins_by),
        'vet', (select coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n, 'ok', ok) order by who), '[]'::jsonb) from vet_by)),
    'import_issues_open', (select count(*) from herd.import_issues where resolved_at is null)
  ) into res;
  return res;
end $$;

grant execute on function herd.tips(jsonb), herd.herd_summary() to authenticated;

-- ---------------------------------------------------------------------
-- Проверка паспорта по QR-коду: открывается БЕЗ входа (ветинспектор, покупатель).
-- Отдаёт только то, что нужно для проверки: кто это, статус, последние прививки и
-- исследования, действующие запреты. Без сотрудников, без истории лечения, без удоев.
-- id животного — длинный случайный номер, подобрать его нельзя.
-- ---------------------------------------------------------------------
create or replace function herd.verify_passport(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'inv_no', a.inv_no, 'inzh', a.inzh, 'name', a.name, 'breed', a.breed, 'sex', a.sex,
    'birth_date', a.birth_date, 'status', a.status, 'disposal_date', a.disposal_date,
    'checked_at', now(),
    'procedures', (select coalesce(jsonb_agg(jsonb_build_object('name', x.proc, 'date', x.event_date, 'result', x.res) order by x.proc), '[]'::jsonb)
                     from (select distinct on (e.data->>'procedure') e.data->>'procedure' as proc, e.event_date, e.data->>'result' as res
                             from herd.events e
                            where e.animal_id = a.id and e.type in ('vaccination','vet_test')
                            order by e.data->>'procedure', e.event_date desc) x),
    'milk_ban_until', (select max(e.milk_ban_until) from herd.events e where e.animal_id = a.id and e.milk_ban_until >= current_date),
    'meat_ban_until', (select max(coalesce(e.meat_ban_until, e.milk_ban_until)) from herd.events e
                        where e.animal_id = a.id and e.type = 'treatment' and coalesce(e.meat_ban_until, e.milk_ban_until) >= current_date)
  )
  from herd.animals a where a.id = p_id
$$;
grant usage on schema herd to anon;
revoke all on all tables in schema herd from anon;   -- таблицы без входа по-прежнему закрыты
-- Функции базы по умолчанию может вызвать кто угодно — закрываем: без входа доступна только проверка паспорта
revoke execute on all functions in schema herd, staff from public, anon;
grant execute on all functions in schema herd, staff to authenticated, service_role;
grant execute on function herd.verify_passport(uuid) to anon;
