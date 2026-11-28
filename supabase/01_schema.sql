-- =====================================================================
-- BoviID — база в Supabase
-- Две отдельные части (схемы):
--   herd  — реестр животных (коровы, события, удои, быки, группы, справочники)
--   staff — сотрудники (логины, ФИО, должности, доступ)
-- Пароли хранятся НЕ в таблицах, а в Supabase Auth (только в зашифрованном виде).
--
-- Как запустить: Supabase → SQL Editor → вставить весь файл → Run.
-- Потом: Project Settings → API (Data API) → Exposed schemas → добавить herd и staff.
--
-- Что добавлено после разбора Excel заказчика (docs/data-report.md, docs/schema.md):
--   • инв. номер уникален только среди животных в стаде (ошейник переходит к новой корове);
--   • ИНЖ проверяется по формату KZT + 9 цифр;
--   • происхождение, дата поступления, номер страны происхождения у животного;
--   • справочники: препараты (сроки запрета молока и мяса), диагнозы (шаблон лечения),
--     ветмероприятия (срок повтора), у групп — тип (для советов системы);
--   • событие «исследование» (туберкулинизация, бруцеллёз, лейкоз) с результатом;
--   • загрузки файлов контрольных доек и отчёт импорта (нестыковки из Excel);
--   • несколько должностей у одного сотрудника; удалённый сотрудник остаётся в истории;
--   • видимость событий по должности (как в демо), отмена события возвращает всё как было.
-- =====================================================================

create extension if not exists pgcrypto;

create schema if not exists staff;
create schema if not exists herd;

-- ---------------------------------------------------------------------
-- 1. СОТРУДНИКИ (staff)
-- ---------------------------------------------------------------------
-- Должности. Логин = первые три буквы должности + точка + фамилия латиницей.
--   ruk — руководитель (он же администратор: сотрудники, справочники, полные права)
--   vet — ветврач
--   zoo — зоотехник
--   ins — осеменатор (inseminator)
--   opr — оператор родильного отделения
--   brg — бригадир
--   buh — бухгалтерия
do $$ begin
  create type staff.role as enum ('ruk','vet','zoo','ins','opr','brg','buh');
exception when duplicate_object then null; end $$;

create table if not exists staff.employees (
  -- id = id учётной записи в Supabase Auth. Связь без «каскада»: если учётную запись
  -- удалить, строка сотрудника остаётся, и в истории коровы видно, кто делал запись.
  id                   uuid primary key,
  login                text not null unique
                       check (login ~ '^(ruk|vet|zoo|ins|opr|brg|buh)\.[a-z][a-z-]*[0-9]*$'),
  full_name            text not null,
  role                 staff.role not null,                    -- основная должность (по ней логин)
  extra_roles          staff.role[] not null default '{}',     -- ещё должности, если человек совмещает
  active               boolean not null default true,
  must_change_password boolean not null default true,
  deleted_at           timestamptz,                            -- удалён: войти нельзя, имя остаётся в истории
  created_at           timestamptz not null default now(),
  -- первые три буквы логина обязаны совпадать с должностью
  constraint login_matches_role check (split_part(login, '.', 1) = role::text)
);

-- Работающий сотрудник: доступ включён, не удалён и уже сменил временный пароль.
-- Пока пароль не сменён, база не отдаёт ему никаких данных.
create or replace function staff.my_roles() returns staff.role[]
language sql stable security definer set search_path = '' as $$
  select array_prepend(e.role, e.extra_roles) from staff.employees e
   where e.id = auth.uid() and e.active and e.deleted_at is null and not e.must_change_password
$$;

create or replace function staff.my_role() returns staff.role
language sql stable security definer set search_path = '' as $$
  select e.role from staff.employees e
   where e.id = auth.uid() and e.active and e.deleted_at is null and not e.must_change_password
$$;

create or replace function staff.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select staff.my_roles() is not null
$$;

create or replace function staff.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce('ruk'::staff.role = any(staff.my_roles()), false)
$$;

-- Есть ли у меня одна из должностей. Руководитель может всё, что могут остальные.
create or replace function staff.has_role(variadic roles staff.role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce('ruk'::staff.role = any(staff.my_roles()) or staff.my_roles() && roles, false)
$$;

-- Сотрудник отмечает, что сменил временный пароль
create or replace function staff.password_changed() returns void
language sql security definer set search_path = '' as $$
  update staff.employees set must_change_password = false where id = auth.uid()
$$;

-- Имена сотрудников для подписи «кто записал» (без логинов и прочих данных)
create or replace function staff.employee_names()
returns table (id uuid, full_name text, role staff.role)
language sql stable security definer set search_path = '' as $$
  select e.id, e.full_name, e.role from staff.employees e where staff.is_active()
$$;

-- ---------------------------------------------------------------------
-- 2. СПРАВОЧНИКИ (herd)
-- ---------------------------------------------------------------------
-- Группы. kind — тип группы, по нему работают советы системы
-- («пора в сухостой», «перевод из раздоя при низком удое»).
create table if not exists herd.groups (
  id         serial primary key,
  name       text not null unique,
  kind       text not null default 'other' check (kind in (
               'newborn','calves','heifers','breeding','springers','fresh','high',
               'milking','dry','maternity','hospital','quarantine','other')),
  sort_order int not null default 100
);

create table if not exists herd.bulls (
  id       serial primary key,
  code     text not null unique,          -- номер быка
  name     text not null,
  breed    text,
  supplier text,
  country  text,
  active   boolean not null default true
);

-- Препараты: шаблон лечения и сроки запрета молока и мяса
create table if not exists herd.drugs (
  id                   serial primary key,
  name                 text not null unique,
  dose                 text,
  route                text,                 -- способ введения
  course_days          int  not null default 1  check (course_days >= 1),
  milk_withdrawal_days int  not null default 0  check (milk_withdrawal_days >= 0),
  meat_withdrawal_days int  check (meat_withdrawal_days >= 0),  -- пусто = уточнить у ветврача
  active               boolean not null default true
);

-- Диагнозы: при выборе диагноза подставляется препарат по умолчанию (шаблон лечения)
create table if not exists herd.diagnoses (
  id              serial primary key,
  name            text not null unique,
  category        text not null default 'other'
                  check (category in ('udder','reproduction','metabolic','hoof','other')),
  default_drug_id int references herd.drugs(id) on delete set null,
  active          boolean not null default true
);

-- Плановые ветмероприятия: прививки и исследования, срок повтора — для совета «ревакцинация»
create table if not exists herd.procedures (
  id          serial primary key,
  name        text not null unique,
  kind        text not null check (kind in ('vaccination','test')),
  product     text,                 -- вакцина или метод исследования
  repeat_days int,                  -- через сколько дней повторить
  active      boolean not null default true
);

-- ---------------------------------------------------------------------
-- 3. РЕЕСТР ЖИВОТНЫХ (herd)
-- ---------------------------------------------------------------------
create table if not exists herd.animals (
  id            uuid primary key default gen_random_uuid(),
  inv_no        text,                     -- номер на ошейнике и в доильной системе (уникален среди животных в стаде)
  inzh          text unique               -- ИНЖ (ушная бирка), формат РК: KZT + 9 цифр
                check (inzh ~ '^KZT[0-9]{9}$'),
  name          text,
  breed         text,
  sex           char(1) not null default 'F' check (sex in ('F','M')),
  birth_date    date,
  mother_id     uuid references herd.animals(id) on delete set null,
  father_id     int  references herd.bulls(id)   on delete set null,
  group_id      int  references herd.groups(id)  on delete set null,
  origin        text check (origin in ('own','import','purchase')),  -- своё / импорт / покупка в РК
  origin_country text,                    -- страна, откуда привезли
  origin_doc_no  text,                    -- номер животного в стране происхождения
  arrival_date  date,                     -- дата поступления (для покупных)
  status        text not null default 'active'
                check (status in ('active','sold','culled','dead')),
  disposal_date date,                     -- ставится автоматически по событию «выбытие»
  notes         text,
  source        text not null default 'app' check (source in ('app','import')),
  source_ref    text unique,              -- откуда загружено: «Реестр:стр.2» (повторный импорт без дублей)
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()  -- для офлайна: видно, что запись успели изменить
);
-- Ошейник переходит к новой корове после выбытия старой, поэтому номер
-- обязан быть уникальным только среди животных, которые сейчас в стаде.
create unique index if not exists animals_inv_active_uq on herd.animals (inv_no) where status = 'active';
create index if not exists animals_inv_idx    on herd.animals (inv_no);
create index if not exists animals_mother_idx on herd.animals (mother_id);

-- Все события в жизни коровы. id создаёт телефон — так при офлайн-отправке не будет дублей.
-- Что лежит в data по типам — см. docs/schema.md.
create table if not exists herd.events (
  id              uuid primary key default gen_random_uuid(),
  animal_id       uuid not null references herd.animals(id) on delete cascade,
  type            text not null check (type in (
                    'insemination','pregnancy_check','calving',
                    'disease','treatment','vaccination','vet_test',
                    'movement','disposal','note')),
  event_date      date not null default current_date,
  data            jsonb not null default '{}'::jsonb,  -- бык, диагноз, препарат, группа и т. д.
  milk_ban_until  date,                                -- молоко не сдавать до этой даты
  meat_ban_until  date,                                -- на мясо не продавать до этой даты
  author_name     text,                                -- кто записал на бумаге (для данных из Excel)
  source          text not null default 'app' check (source in ('app','import')),
  source_ref      text unique,                         -- «Ветжурнал:стр.5» — повторный импорт без дублей
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint author_known check (created_by is not null or source = 'import')
);
create index if not exists events_animal_idx on herd.events (animal_id, event_date desc);
create index if not exists events_type_idx   on herd.events (type, event_date desc);

-- Загрузки файла контрольных доек: кто, когда, сколько строк принято и отброшено
create table if not exists herd.milk_uploads (
  id            bigserial primary key,
  file_name     text not null,
  rows_total    int not null default 0,
  rows_loaded   int not null default 0,
  rows_skipped  int not null default 0,
  report        jsonb not null default '[]'::jsonb,   -- отброшенные строки и причины
  uploaded_by   uuid default auth.uid(),
  uploaded_at   timestamptz not null default now()
);

-- Контрольные дойки (загружаются файлом, вручную не вводятся)
create table if not exists herd.milk_records (
  id          bigserial primary key,
  animal_id   uuid not null references herd.animals(id) on delete cascade,
  record_date date not null,
  yield_kg    numeric(5,1) check (yield_kg > 0 and yield_kg < 90),  -- суточный удой, кг
  fat_pct     numeric(4,2),
  protein_pct numeric(4,2),
  scc         int,                      -- соматические клетки, тыс/мл
  dim         int,                      -- день лактации
  upload_id   bigint references herd.milk_uploads(id) on delete set null,
  unique (animal_id, record_date)
);

-- Отчёт импорта из Excel: строки, которые не удалось загрузить или пришлось исправить.
-- Например, запись ветжурнала, где корова указана только кличкой, — её привяжет ветврач.
create table if not exists herd.import_issues (
  id          bigserial primary key,
  sheet       text not null,
  row_no      int  not null,
  problem     text not null,
  raw         jsonb not null default '{}'::jsonb,   -- строка Excel как есть
  animal_id   uuid references herd.animals(id) on delete set null,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at  timestamptz not null default now(),
  unique (sheet, row_no, problem)
);

-- Журнал изменений: кто, что и когда менял (для доверия к данным и ветконтроля)
create table if not exists herd.audit_log (
  id         bigserial primary key,
  table_name text not null,
  row_id     text,
  action     text not null,
  old_row    jsonb,
  new_row    jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);

-- Кто какие события может вносить
create or replace function herd.can_write_event(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case t
    when 'insemination'    then staff.has_role('ins','zoo')
    when 'pregnancy_check' then staff.has_role('ins','zoo')
    when 'calving'         then staff.has_role('opr','zoo')
    when 'disease'         then staff.has_role('vet')
    when 'treatment'       then staff.has_role('vet')
    when 'vaccination'     then staff.has_role('vet')
    when 'vet_test'        then staff.has_role('vet')
    when 'movement'        then staff.has_role('brg','zoo')
    when 'disposal'        then staff.has_role('buh')
    when 'note'            then staff.is_active()
    else false
  end
$$;

-- Кто какие события видит (как в демо): ветврач — здоровье; осеменатор и оператор — воспроизводство;
-- бригадир — перемещения; бухгалтерия — выбытие и здоровье (сроки запрета); зоотехник и руководитель — всё.
create or replace function herd.can_see_event(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when t in ('disease','treatment','vaccination','vet_test')  then staff.has_role('vet','buh','zoo')
    when t in ('insemination','pregnancy_check','calving')      then staff.has_role('ins','opr','zoo')
    when t = 'movement'                                         then staff.has_role('brg','zoo')
    when t = 'disposal'                                         then staff.has_role('buh','zoo')
    when t = 'note'                                             then staff.is_active()
    else false
  end
$$;

-- Список видимых мне типов событий. Правило доступа сравнивает тип строки с этим списком —
-- список считается один раз на запрос, а не для каждой из десятков тысяч строк.
create or replace function herd.visible_event_types() returns text[]
language sql stable security definer set search_path = '' as $$
  select array(select t from unnest(array['insemination','pregnancy_check','calving','disease','treatment',
                 'vaccination','vet_test','movement','disposal','note']) as t
               where herd.can_see_event(t))
$$;

-- ---------------------------------------------------------------------
-- 4. АВТОМАТИКА
-- ---------------------------------------------------------------------
-- Перед записью события:
--   отёл → каждый живой телёнок из data.calves становится новым животным с матерью и отцом
--          (отец — бык последнего осеменения за 300 дней), id телёнка дописывается в событие;
--   перемещение → запоминаем, из какой группы перевели (чтобы отмена вернула обратно).
create or replace function herd.before_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  father     int;
  calf_group int;
  calf       jsonb;
  calves     jsonb := '[]'::jsonb;
  new_id     uuid;
begin
  if new.type = 'movement' and not new.data ? 'from_group_id' then
    new.data := new.data || jsonb_build_object(
      'from_group_id', (select a.group_id from herd.animals a where a.id = new.animal_id));
  end if;

  if new.type <> 'calving' then return new; end if;

  select (e.data->>'bull_id')::int into father
    from herd.events e
   where e.animal_id = new.animal_id and e.type = 'insemination'
     and e.event_date between new.event_date - 300 and new.event_date
   order by e.event_date desc limit 1;
  select g.id into calf_group from herd.groups g where g.kind = 'newborn' order by g.sort_order limit 1;

  for calf in select * from jsonb_array_elements(coalesce(new.data->'calves', '[]'::jsonb)) loop
    -- телёнок уже есть в реестре (импорт) или не выжил — животное не создаём
    if calf ? 'animal_id' or coalesce((calf->>'alive')::boolean, true) = false then
      calves := calves || jsonb_build_array(calf);
      continue;
    end if;
    insert into herd.animals (name, sex, birth_date, mother_id, father_id, group_id,
                              inv_no, inzh, origin, breed, created_by)
    values (nullif(calf->>'name', ''), coalesce(calf->>'sex', 'F'), new.event_date, new.animal_id,
            coalesce((calf->>'bull_id')::int, father), calf_group,
            nullif(calf->>'inv_no', ''), nullif(calf->>'inzh', ''), 'own',
            (select a.breed from herd.animals a where a.id = new.animal_id), new.created_by)
    returning id into new_id;
    calves := calves || jsonb_build_array(calf || jsonb_build_object('animal_id', new_id));
  end loop;
  new.data := jsonb_set(new.data, '{calves}', calves);
  return new;
end $$;

drop trigger if exists trg_calving on herd.events;
drop trigger if exists trg_before_event on herd.events;
create trigger trg_before_event before insert on herd.events
for each row execute function herd.before_event();

-- После записи события (только записи из приложения; импорт сам ставит итоговое состояние):
--   перемещение → меняется группа; выбытие → меняется статус и дата выбытия.
-- Отмена (удаление) или исправление события возвращает всё как было.
create or replace function herd.on_event_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.source = 'app' then
    if old.type = 'movement' then
      update herd.animals set group_id = (old.data->>'from_group_id')::int
       where id = old.animal_id and group_id is not distinct from (old.data->>'group_id')::int;
    elsif old.type = 'disposal' then
      update herd.animals set status = 'active', disposal_date = null where id = old.animal_id;
    elsif old.type = 'calving' and tg_op = 'DELETE' then
      -- удаляем телят, созданных этим отёлом, если у них ещё нет своих записей
      delete from herd.animals a
       using jsonb_array_elements(coalesce(old.data->'calves', '[]'::jsonb)) c
       where a.id = (c->>'animal_id')::uuid and a.created_at >= old.created_at
         and not exists (select 1 from herd.events e where e.animal_id = a.id);
    end if;
  end if;

  if tg_op in ('INSERT','UPDATE') and new.source = 'app' then
    if new.type = 'movement' and new.data ? 'group_id' then
      update herd.animals set group_id = (new.data->>'group_id')::int where id = new.animal_id;
    elsif new.type = 'disposal' and new.data->>'reason' in ('sold','culled','dead') then
      update herd.animals set status = new.data->>'reason', disposal_date = new.event_date
       where id = new.animal_id;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists trg_event_apply on herd.events;
create trigger trg_event_apply after insert or update or delete on herd.events
for each row execute function herd.on_event_apply();

-- Время последнего изменения животного (для офлайна: конфликт виден, а не затирается)
create or replace function herd.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_touch on herd.animals;
create trigger trg_touch before update on herd.animals
for each row execute function herd.touch_updated_at();

-- Журнал изменений для всех важных таблиц
create or replace function herd.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into herd.audit_log (table_name, row_id, action, old_row, new_row)
  values (tg_table_schema || '.' || tg_table_name,
          coalesce((to_jsonb(new)->>'id'), (to_jsonb(old)->>'id')),
          tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['herd.animals','herd.events','herd.bulls','herd.groups',
                           'herd.drugs','herd.diagnoses','herd.procedures',
                           'herd.milk_uploads','herd.import_issues','staff.employees'] loop
    execute format('drop trigger if exists trg_audit on %s', t);
    execute format('create trigger trg_audit after insert or update or delete on %s
                    for each row execute function herd.audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5. ПРАВА ДОСТУПА (RLS) — проверяет сама база, обойти через сайт нельзя
-- ---------------------------------------------------------------------
alter table staff.employees    enable row level security;
alter table herd.groups        enable row level security;
alter table herd.bulls         enable row level security;
alter table herd.drugs         enable row level security;
alter table herd.diagnoses     enable row level security;
alter table herd.procedures    enable row level security;
alter table herd.animals       enable row level security;
alter table herd.events        enable row level security;
alter table herd.milk_uploads  enable row level security;
alter table herd.milk_records  enable row level security;
alter table herd.import_issues enable row level security;
alter table herd.audit_log     enable row level security;

-- Сотрудники: каждый видит себя, руководитель — всех и может менять.
-- Создание учётных записей и пароли — только через серверную функцию admin-users.
drop policy if exists emp_select on staff.employees;
create policy emp_select on staff.employees for select to authenticated
  using (id = (select auth.uid()) or (select staff.is_manager()));
drop policy if exists emp_update on staff.employees;
create policy emp_update on staff.employees for update to authenticated
  using ((select staff.is_manager())) with check ((select staff.is_manager()));
drop policy if exists emp_delete on staff.employees;
create policy emp_delete on staff.employees for delete to authenticated
  using ((select staff.is_manager()) and id <> (select auth.uid()));

-- Функции прав обёрнуты в (select …): база вычисляет их один раз на запрос, а не на каждую строку.
-- Справочники: видят все; группы, препараты, диагнозы, мероприятия ведёт руководитель
do $$ declare t text; begin
  foreach t in array array['groups','drugs','diagnoses','procedures'] loop
    execute format('drop policy if exists %1$s_select on herd.%1$s', t);
    execute format('create policy %1$s_select on herd.%1$s for select to authenticated
                    using ((select staff.is_active()))', t);
    execute format('drop policy if exists %1$s_write on herd.%1$s', t);
    execute format('create policy %1$s_write on herd.%1$s for all to authenticated
                    using ((select staff.is_manager())) with check ((select staff.is_manager()))', t);
  end loop;
end $$;

-- Быки: видят все, ведёт зоотехник (и руководитель)
drop policy if exists bull_select on herd.bulls;
create policy bull_select on herd.bulls for select to authenticated using ((select staff.is_active()));
drop policy if exists bull_write on herd.bulls;
create policy bull_write on herd.bulls for all to authenticated
  using ((select staff.has_role('zoo'))) with check ((select staff.has_role('zoo')));

-- Животные: видят все сотрудники; добавляет и правит зоотехник; удаляет только руководитель
drop policy if exists ani_select on herd.animals;
create policy ani_select on herd.animals for select to authenticated using ((select staff.is_active()));
drop policy if exists ani_insert on herd.animals;
create policy ani_insert on herd.animals for insert to authenticated with check ((select staff.has_role('zoo')));
drop policy if exists ani_update on herd.animals;
create policy ani_update on herd.animals for update to authenticated
  using ((select staff.has_role('zoo'))) with check ((select staff.has_role('zoo')));
drop policy if exists ani_delete on herd.animals;
create policy ani_delete on herd.animals for delete to authenticated using ((select staff.is_manager()));

-- События: каждый видит события своей части работы; вносит только своя должность;
-- автор может отменить свою запись в течение 10 минут; руководитель — любую
drop policy if exists ev_select on herd.events;
create policy ev_select on herd.events for select to authenticated using (type = any ((select herd.visible_event_types())::text[]));
drop policy if exists ev_insert on herd.events;
create policy ev_insert on herd.events for insert to authenticated
  with check (herd.can_write_event(type) and created_by = (select auth.uid()) and source = 'app');
drop policy if exists ev_update on herd.events;
create policy ev_update on herd.events for update to authenticated
  using ((select staff.is_manager())) with check ((select staff.is_manager()));
drop policy if exists ev_delete on herd.events;
create policy ev_delete on herd.events for delete to authenticated
  using ((select staff.is_manager())
         or (created_by = (select auth.uid()) and created_at > now() - interval '10 minutes'));

-- Удои и их загрузки: видят все; загружает зоотехник
drop policy if exists milk_select on herd.milk_records;
create policy milk_select on herd.milk_records for select to authenticated using ((select staff.is_active()));
drop policy if exists milk_write on herd.milk_records;
create policy milk_write on herd.milk_records for all to authenticated
  using ((select staff.has_role('zoo'))) with check ((select staff.has_role('zoo')));
drop policy if exists upl_select on herd.milk_uploads;
create policy upl_select on herd.milk_uploads for select to authenticated using ((select staff.is_active()));
drop policy if exists upl_write on herd.milk_uploads;
create policy upl_write on herd.milk_uploads for all to authenticated
  using ((select staff.has_role('zoo'))) with check ((select staff.has_role('zoo')));

-- Отчёт импорта: видят и закрывают зоотехник и ветврач (и руководитель)
drop policy if exists iss_select on herd.import_issues;
create policy iss_select on herd.import_issues for select to authenticated using ((select staff.has_role('zoo','vet')));
drop policy if exists iss_update on herd.import_issues;
create policy iss_update on herd.import_issues for update to authenticated
  using ((select staff.has_role('zoo','vet'))) with check ((select staff.has_role('zoo','vet')));

-- Журнал изменений: читает только руководитель, писать вручную нельзя никому
drop policy if exists audit_select on herd.audit_log;
create policy audit_select on herd.audit_log for select to authenticated using ((select staff.is_manager()));

-- ---------------------------------------------------------------------
-- 6. ДОСТУП ДЛЯ САЙТА (права всё равно ограничены правилами RLS выше)
-- ---------------------------------------------------------------------
grant usage on schema herd, staff to authenticated;
grant select, insert, update, delete on all tables in schema herd  to authenticated;
grant select, update, delete         on all tables in schema staff to authenticated;
grant usage, select on all sequences in schema herd to authenticated;
grant execute on all functions in schema staff, herd to authenticated;
revoke all on schema herd, staff from anon;
-- Серверные функции (admin-users, импорт) работают с секретным ключом
grant usage on schema herd, staff to service_role;
grant all on all tables in schema herd, staff to service_role;
grant all on all sequences in schema herd to service_role;
grant execute on all functions in schema staff, herd to service_role;

-- ---------------------------------------------------------------------
-- 7. СТАРТОВЫЕ СПРАВОЧНИКИ (взяты из Excel заказчика)
-- ---------------------------------------------------------------------
-- Группы фермы: в Excel 17–19 написаний, на самом деле 14 групп
insert into herd.groups (name, kind, sort_order) values
  ('Профилакторий',           'newborn',    10),
  ('Телята до 3 мес',         'calves',     20),
  ('Тёлки 3–6 мес',           'heifers',    30),
  ('Тёлки 6–12 мес',          'heifers',    40),
  ('Тёлки случного возраста', 'breeding',   50),
  ('Нетели',                  'springers',  60),
  ('Родильное',               'maternity',  70),
  ('Новотельные',             'fresh',      80),
  ('Раздой',                  'high',       90),
  ('Дойное 1',                'milking',   100),
  ('Дойное 2',                'milking',   110),
  ('Сухостой',                'dry',       120),
  ('Госпиталь',               'hospital',  130),
  ('Карантин',                'quarantine',140)
on conflict (name) do nothing;

-- Препараты: доза, курс и срок запрета молока — как в ветжурнале.
-- Для обработок копыт в журнале срок запрета 0, 2 или 7 дней (зависит от схемы) —
-- по умолчанию берём самый осторожный, ветврач может изменить при вводе.
-- Срок запрета мяса в Excel не ведётся — заполнит ветврач в справочнике.
insert into herd.drugs (name, dose, route, course_days, milk_withdrawal_days) values
  ('Мастиет форте',                '1 шприц в поражённую четверть', 'интрацистернально', 4, 5),
  ('Кобактан 2,5%',                '40 мл',      'в/м',         3, 1),
  ('Окситоцин',                    '40 ЕД',      'в/м',         1, 0),
  ('Метромакс',                    '1 палочка',  'местно',      3, 0),
  ('Пропиленгликоль',              '300 мл',     'перорально',  5, 0),
  ('Кальция борглюконат 20%',      '400 мл',     'в/в',         1, 0),
  ('Флунекс + расчистка',          'по схеме',   'местно, в/м', 3, 7),
  ('Расчистка копыт + Нитокс 200', 'по схеме',   'местно, в/м', 3, 7),
  ('Обработка копыта, повязка',    'по схеме',   'местно, в/м', 3, 7)
on conflict (name) do nothing;

-- Диагнозы: в Excel 19 написаний, на самом деле 12. Препарат по умолчанию — самый частый в журнале.
insert into herd.diagnoses (name, category, default_drug_id)
select d.name, d.category, (select id from herd.drugs where name = d.drug)
from (values
  ('Мастит клинический',            'udder',        'Мастиет форте'),
  ('Эндометрит',                    'reproduction', 'Метромакс'),
  ('Задержание последа',            'reproduction', 'Окситоцин'),
  ('Прерывание стельности (аборт)', 'reproduction', 'Окситоцин'),
  ('Кетоз',                         'metabolic',    'Пропиленгликоль'),
  ('Гипокальциемия',                'metabolic',    'Кальция борглюконат 20%'),
  ('Родильный парез',               'metabolic',    'Кальция борглюконат 20%'),
  ('Пододерматит',                  'hoof',         'Флунекс + расчистка'),
  ('Ламинит',                       'hoof',         'Флунекс + расчистка'),
  ('Болезнь Мортелларо',            'hoof',         'Расчистка копыт + Нитокс 200'),
  ('Язва подошвы',                  'hoof',         'Расчистка копыт + Нитокс 200'),
  ('Хромота',                       'hoof',         'Расчистка копыт + Нитокс 200')
) as d(name, category, drug)
on conflict (name) do nothing;

-- Плановые ветмероприятия. Срок повтора — как фактически делали в 2022–2026 (медиана по Excel).
insert into herd.procedures (name, kind, product, repeat_days) values
  ('Вакцинация против ящура',          'vaccination', 'Вакцина против ящура инактив. (О, А, Азия-1)', 180),
  ('Вакцинация против сибирской язвы', 'vaccination', 'Вакцина из штамма 55-ВНИИВВиМ',               365),
  ('Вакцинация против ИРТ, ВД, ПГ-3',  'vaccination', 'Комбовак',                                    365),
  ('Туберкулинизация',                 'test',        'ППД-туберкулин для млекопитающих',            180),
  ('Исследование на бруцеллёз',        'test',        'РБП, РА, РСК (кровь)',                        180),
  ('Исследование на лейкоз',           'test',        'РИД',                                         365)
on conflict (name) do nothing;
