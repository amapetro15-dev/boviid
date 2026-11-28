-- =====================================================================
-- BoviID — база в Supabase
-- Две отдельные части (схемы):
--   herd  — реестр животных (коровы, события, удои, быки, группы)
--   staff — сотрудники (логины, ФИО, должности, доступ)
-- Пароли хранятся НЕ в таблицах, а в Supabase Auth (только в зашифрованном виде).
--
-- Как запустить: Supabase → SQL Editor → вставить весь файл → Run.
-- Потом: Project Settings → API (Data API) → Exposed schemas → добавить herd и staff.
-- =====================================================================

create extension if not exists pgcrypto;

create schema if not exists staff;
create schema if not exists herd;

-- ---------------------------------------------------------------------
-- 1. СОТРУДНИКИ (staff)
-- ---------------------------------------------------------------------
-- Должности. Логин = первые три буквы должности + точка + фамилия латиницей.
--   ruk — руководитель (полные права)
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
  id                   uuid primary key references auth.users(id) on delete cascade,
  login                text not null unique
                       check (login ~ '^(ruk|vet|zoo|ins|opr|brg|buh)\.[a-z][a-z-]*[0-9]*$'),
  full_name            text not null,
  role                 staff.role not null,
  active               boolean not null default true,
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now(),
  -- первые три буквы логина обязаны совпадать с должностью
  constraint login_matches_role check (split_part(login, '.', 1) = role::text)
);

-- Проверки прав (используются в правилах доступа ниже)
create or replace function staff.my_role() returns staff.role
language sql stable security definer set search_path = '' as $$
  select e.role from staff.employees e where e.id = auth.uid() and e.active
$$;

create or replace function staff.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from staff.employees e where e.id = auth.uid() and e.active)
$$;

create or replace function staff.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(staff.my_role() = 'ruk', false)
$$;

-- Руководитель может всё, что могут остальные
create or replace function staff.has_role(variadic roles staff.role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(staff.my_role() = 'ruk' or staff.my_role() = any(roles), false)
$$;

-- Сотрудник отмечает, что сменил временный пароль
create or replace function staff.password_changed() returns void
language sql security definer set search_path = '' as $$
  update staff.employees set must_change_password = false where id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- 2. РЕЕСТР ЖИВОТНЫХ (herd)
-- ---------------------------------------------------------------------
create table if not exists herd.groups (
  id    serial primary key,
  name  text not null unique
);

create table if not exists herd.bulls (
  id    serial primary key,
  code  text not null unique,          -- номер быка
  name  text not null,
  breed text
);

create table if not exists herd.animals (
  id          uuid primary key default gen_random_uuid(),
  inv_no      text unique,              -- номер на ошейнике и в доильной системе
  inzh        text unique,              -- ИНЖ (ушная бирка)
  name        text,
  breed       text,
  sex         char(1) not null default 'F' check (sex in ('F','M')),
  birth_date  date,
  mother_id   uuid references herd.animals(id) on delete set null,
  father_id   int  references herd.bulls(id)   on delete set null,
  group_id    int  references herd.groups(id)  on delete set null,
  status      text not null default 'active'
              check (status in ('active','sold','culled','dead')),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

-- Все события в жизни коровы. id создаёт телефон — так при офлайн-отправке не будет дублей.
create table if not exists herd.events (
  id              uuid primary key default gen_random_uuid(),
  animal_id       uuid not null references herd.animals(id) on delete cascade,
  type            text not null check (type in (
                    'insemination','pregnancy_check','calving',
                    'disease','treatment','vaccination',
                    'movement','disposal','note')),
  event_date      date not null default current_date,
  data            jsonb not null default '{}'::jsonb,  -- бык, диагноз, препарат, группа и т. д.
  milk_ban_until  date,                                -- молоко не сдавать до этой даты
  created_by      uuid not null default auth.uid(),
  created_at      timestamptz not null default now()
);
create index if not exists events_animal_idx on herd.events (animal_id, event_date desc);

-- Контрольные дойки (загружаются файлом, вручную не вводятся)
create table if not exists herd.milk_records (
  id          bigserial primary key,
  animal_id   uuid not null references herd.animals(id) on delete cascade,
  record_date date not null,
  yield_l     numeric(5,1),
  fat_pct     numeric(4,2),
  protein_pct numeric(4,2),
  scc         int,                      -- соматические клетки, тыс/мл
  unique (animal_id, record_date)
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
    when 'movement'        then staff.has_role('brg','zoo')
    when 'disposal'        then staff.has_role('buh')
    when 'note'            then staff.is_active()
    else false
  end
$$;

-- ---------------------------------------------------------------------
-- 3. АВТОМАТИКА
-- ---------------------------------------------------------------------
-- Отёл → телёнок автоматически становится новым животным с матерью и отцом
create or replace function herd.on_calving() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  last_bull int;
  sex_in    text;
begin
  if new.type <> 'calving' then return new; end if;
  select (e.data->>'bull_id')::int into last_bull
    from herd.events e
   where e.animal_id = new.animal_id and e.type = 'insemination' and e.event_date <= new.event_date
   order by e.event_date desc limit 1;
  sex_in := coalesce(new.data->>'calf_sex', 'F');
  if sex_in in ('F','M') then
    insert into herd.animals (name, sex, birth_date, mother_id, father_id, inv_no, inzh, created_by)
    values (new.data->>'calf_name', sex_in::char(1), new.event_date, new.animal_id, last_bull,
            new.data->>'calf_inv_no', new.data->>'calf_inzh', new.created_by);
  end if;
  return new;
end $$;

drop trigger if exists trg_calving on herd.events;
create trigger trg_calving after insert on herd.events
for each row execute function herd.on_calving();

-- Перемещение → меняется группа; выбытие → меняется статус
create or replace function herd.on_event_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type = 'movement' and new.data ? 'group_id' then
    update herd.animals set group_id = (new.data->>'group_id')::int where id = new.animal_id;
  elsif new.type = 'disposal' and new.data->>'reason' in ('sold','culled','dead') then
    update herd.animals set status = new.data->>'reason' where id = new.animal_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_event_apply on herd.events;
create trigger trg_event_apply after insert on herd.events
for each row execute function herd.on_event_apply();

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
  foreach t in array array['herd.animals','herd.events','herd.bulls','herd.groups','staff.employees'] loop
    execute format('drop trigger if exists trg_audit on %s', t);
    execute format('create trigger trg_audit after insert or update or delete on %s
                    for each row execute function herd.audit()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. ПРАВА ДОСТУПА (RLS) — проверяет сама база, обойти через сайт нельзя
-- ---------------------------------------------------------------------
alter table staff.employees  enable row level security;
alter table herd.groups      enable row level security;
alter table herd.bulls       enable row level security;
alter table herd.animals     enable row level security;
alter table herd.events      enable row level security;
alter table herd.milk_records enable row level security;
alter table herd.audit_log   enable row level security;

-- Сотрудники: каждый видит себя, руководитель — всех и может менять.
-- Создание учётных записей и пароли — только через серверную функцию admin-users.
drop policy if exists emp_select on staff.employees;
create policy emp_select on staff.employees for select to authenticated
  using (id = auth.uid() or staff.is_manager());
drop policy if exists emp_update on staff.employees;
create policy emp_update on staff.employees for update to authenticated
  using (staff.is_manager()) with check (staff.is_manager());
drop policy if exists emp_delete on staff.employees;
create policy emp_delete on staff.employees for delete to authenticated
  using (staff.is_manager() and id <> auth.uid());

-- Группы: видят все, меняет руководитель
drop policy if exists grp_select on herd.groups;
create policy grp_select on herd.groups for select to authenticated using (staff.is_active());
drop policy if exists grp_write on herd.groups;
create policy grp_write on herd.groups for all to authenticated
  using (staff.is_manager()) with check (staff.is_manager());

-- Быки: видят все, ведёт зоотехник (и руководитель)
drop policy if exists bull_select on herd.bulls;
create policy bull_select on herd.bulls for select to authenticated using (staff.is_active());
drop policy if exists bull_write on herd.bulls;
create policy bull_write on herd.bulls for all to authenticated
  using (staff.has_role('zoo')) with check (staff.has_role('zoo'));

-- Животные: видят все сотрудники; добавляет и правит зоотехник; удаляет только руководитель
drop policy if exists ani_select on herd.animals;
create policy ani_select on herd.animals for select to authenticated using (staff.is_active());
drop policy if exists ani_insert on herd.animals;
create policy ani_insert on herd.animals for insert to authenticated with check (staff.has_role('zoo'));
drop policy if exists ani_update on herd.animals;
create policy ani_update on herd.animals for update to authenticated
  using (staff.has_role('zoo')) with check (staff.has_role('zoo'));
drop policy if exists ani_delete on herd.animals;
create policy ani_delete on herd.animals for delete to authenticated using (staff.is_manager());

-- События: видят все; вносит только своя должность;
-- автор может отменить свою запись в течение 10 минут; руководитель — любую
drop policy if exists ev_select on herd.events;
create policy ev_select on herd.events for select to authenticated using (staff.is_active());
drop policy if exists ev_insert on herd.events;
create policy ev_insert on herd.events for insert to authenticated
  with check (herd.can_write_event(type) and created_by = auth.uid());
drop policy if exists ev_update on herd.events;
create policy ev_update on herd.events for update to authenticated
  using (staff.is_manager()) with check (staff.is_manager());
drop policy if exists ev_delete on herd.events;
create policy ev_delete on herd.events for delete to authenticated
  using (staff.is_manager()
         or (created_by = auth.uid() and created_at > now() - interval '10 minutes'));

-- Удои: видят все; загружает зоотехник
drop policy if exists milk_select on herd.milk_records;
create policy milk_select on herd.milk_records for select to authenticated using (staff.is_active());
drop policy if exists milk_write on herd.milk_records;
create policy milk_write on herd.milk_records for all to authenticated
  using (staff.has_role('zoo')) with check (staff.has_role('zoo'));

-- Журнал изменений: читает только руководитель, писать вручную нельзя никому
drop policy if exists audit_select on herd.audit_log;
create policy audit_select on herd.audit_log for select to authenticated using (staff.is_manager());

-- ---------------------------------------------------------------------
-- 5. ДОСТУП ДЛЯ САЙТА (права всё равно ограничены правилами RLS выше)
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

-- Стартовые группы
insert into herd.groups (name) values
  ('Группа 1 — раздой'), ('Группа 2 — середина лактации'), ('Группа 3 — конец лактации'),
  ('Сухостой'), ('Родильное'), ('Тёлки'), ('Телята')
on conflict (name) do nothing;
