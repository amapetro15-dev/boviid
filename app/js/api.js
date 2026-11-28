// Работа с базой Supabase. Права проверяет база (RLS) — здесь только запросы.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { EVENT_TYPES, LOGIN_DOMAIN, TIP_THRESHOLDS } from './settings.js';

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'boviid-auth' },
});
const herd = () => sb.schema('herd');
const staff = () => sb.schema('staff');
const ok = ({ data, error }) => { if (error) throw error; return data; };

// ---------- Вход и текущий сотрудник ----------
export const loginToEmail = login => `${login.trim().toLowerCase()}@${LOGIN_DOMAIN}`;
export const signIn = (login, password) => sb.auth.signInWithPassword({ email: loginToEmail(login), password });
export const signOut = () => sb.auth.signOut();
export const getSession = async () => (await sb.auth.getSession()).data.session;

export let me = null;   // { id, login, full_name, role, extra_roles, roles, must_change_password }
export async function loadMe() {
  const s = await getSession();
  if (!s) return (me = null);
  const row = ok(await staff().from('employees').select('id, login, full_name, role, extra_roles, must_change_password, active').eq('id', s.user.id).maybeSingle());
  if (!row || !row.active) return (me = null);
  me = { ...row, roles: [row.role, ...(row.extra_roles ?? [])] };
  return me;
}
export const isManager = () => me?.roles.includes('ruk');
export const hasRole = (...roles) => isManager() || roles.some(r => me?.roles.includes(r));
export const canWrite = type => { const w = EVENT_TYPES[type]?.write ?? []; return w.includes('*') ? !!me : hasRole(...w); };
export const canSee = type => { const s = EVENT_TYPES[type]?.see ?? []; return s.includes('*') ? !!me : hasRole(...s); };

// Смена пароля. «same_password» значит, что этот пароль уже стоит (прошлая попытка сменила его,
// но отметку не поставила) — тогда просто ставим отметку. Пароль, с которым вошли, не принимаем.
export async function changePassword(newPassword, loginPassword) {
  if (loginPassword && newPassword === loginPassword) throw new Error('Новый пароль должен отличаться от пароля, с которым вы вошли.');
  const { error } = await sb.auth.updateUser({ password: newPassword });
  if (error && error.code !== 'same_password') throw error;
  ok(await staff().rpc('password_changed'));
  if (me) me.must_change_password = false;
}

// ---------- Справочники (кэш на время работы) ----------
const cache = {};
export async function dict(name) {
  if (cache[name]) return cache[name];
  const q = {
    groups: () => herd().from('groups').select('id, name, kind, sort_order').order('sort_order'),
    bulls: () => herd().from('bulls').select('id, code, name, breed, active').order('name'),
    drugs: () => herd().from('drugs').select('*').order('name'),
    diagnoses: () => herd().from('diagnoses').select('*').order('name'),
    procedures: () => herd().from('procedures').select('*').order('name'),
    names: () => staff().rpc('employee_names'),
  }[name];
  cache[name] = ok(await q());
  return cache[name];
}
export const dropDict = name => { delete cache[name]; };

// ---------- Животные ----------
const ANIMAL_COLS = 'id, inv_no, inzh, name, breed, sex, birth_date, status, disposal_date, group_id, mother_id, father_id, origin, origin_country, origin_doc_no, arrival_date, notes, updated_at';

export async function searchAnimals(q, { limit = 30 } = {}) {
  q = q.trim();
  if (!q) return [];
  const digits = q.replace(/\D/g, '');
  let query = herd().from('animals').select(ANIMAL_COLS).limit(limit);
  if (/^\d+$/.test(q)) query = query.or(`inv_no.eq.${q},inzh.ilike.%${digits}%`);
  else if (/^kzt?\s*\d/i.test(q)) query = query.ilike('inzh', `%${digits}%`);
  else query = query.ilike('name', `%${q.replace(/[%,()]/g, '')}%`);
  const rows = ok(await query);
  // сначала коровы в стаде и точное совпадение номера
  return rows.sort((a, b) => (b.status === 'active') - (a.status === 'active') || (b.inv_no === q) - (a.inv_no === q));
}
export const getAnimal = async id => ok(await herd().from('animals').select(ANIMAL_COLS).eq('id', id).maybeSingle());
export const getAnimalsByIds = async ids => ids.length ? ok(await herd().from('animals').select(ANIMAL_COLS).in('id', ids)) : [];
export const getCalves = async id => ok(await herd().from('animals').select('id, inv_no, name, sex, birth_date, status').eq('mother_id', id).order('birth_date', { ascending: false }));
export async function listAnimals({ groupId, status = 'active', q } = {}) {
  let query = herd().from('animals').select(ANIMAL_COLS).eq('status', status).order('inv_no').limit(1000);
  if (groupId) query = query.eq('group_id', groupId);
  if (q) query = query.or(`inv_no.ilike.${q}%,name.ilike.%${q}%`);
  return ok(await query);
}
export const saveAnimal = async row => row.id
  ? ok(await herd().from('animals').update(row).eq('id', row.id).select(ANIMAL_COLS).single())
  : ok(await herd().from('animals').insert(row).select(ANIMAL_COLS).single());
export const deleteAnimal = async id => ok(await herd().from('animals').delete().eq('id', id));

// ---------- События ----------
export const animalEvents = async id =>
  ok(await herd().from('events').select('id, type, event_date, data, milk_ban_until, meat_ban_until, author_name, created_by, created_at, source')
    .eq('animal_id', id).order('event_date', { ascending: false }).order('created_at', { ascending: false }));
export async function addEvents(rows) {
  // id создаёт браузер: повторная отправка той же записи не создаст дубль
  const withIds = rows.map(r => ({ id: crypto.randomUUID(), ...r }));   // дату всегда передаёт экран ввода
  return ok(await herd().from('events').insert(withIds).select('id, type, data'));
}
export const deleteEvents = async ids => ok(await herd().from('events').delete().in('id', ids));
export const milkRecords = async id => ok(await herd().from('milk_records').select('record_date, yield_kg, fat_pct, protein_pct, scc, dim').eq('animal_id', id).order('record_date'));

// ---------- Советы и сводка ----------
export const tips = async () => ok(await herd().rpc('tips', { p: TIP_THRESHOLDS }));
export const herdSummary = async () => ok(await herd().rpc('herd_summary'));
export async function groupCounts() {
  const rows = ok(await herd().from('animals').select('group_id').eq('status', 'active'));
  return rows.reduce((m, r) => (m[r.group_id] = (m[r.group_id] ?? 0) + 1, m), {});
}

// ---------- Управление ----------
export const employees = async () => ok(await staff().from('employees').select('id, login, full_name, role, extra_roles, active, must_change_password, deleted_at, created_at').is('deleted_at', null).order('role').order('full_name'));
export async function adminUsers(body) {
  const { data, error } = await sb.functions.invoke('admin-users', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* ответ не JSON */ }
    throw new Error(msg);
  }
  return data;
}
export const saveDictRow = async (table, row) => {
  dropDict(table);
  return row.id
    ? ok(await herd().from(table).update(row).eq('id', row.id).select().single())
    : ok(await herd().from(table).insert(row).select().single());
};
