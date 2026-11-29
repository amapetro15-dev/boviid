// Работа с базой Supabase. Права проверяет база (RLS) — здесь только запросы.
// Без сети: чтение — из сохранённого на телефоне, записи — в очередь (см. offline.js).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { EVENT_TYPES, LOGIN_DOMAIN, TIP_THRESHOLDS } from './settings.js';
import { kvGet, kvSet, isOnline, isNetworkError, enqueue, dequeue, queueList, setSyncDeps, sync } from './offline.js';
import { humanError } from './ui.js';

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'boviid-auth' },
});
const herd = () => sb.schema('herd');
const staff = () => sb.schema('staff');
const ok = ({ data, error }) => { if (error) throw error; return data; };

// Данных нет ни в сети, ни на телефоне
export class NotSaved extends Error {
  constructor() { super('Эти данные не сохранены на телефоне. Откройте их, когда появится сеть.'); this.notSaved = true; }
}
// Чтение с запасным вариантом: сеть → сохранить на телефоне; нет сети → взять сохранённое
async function cached(key, fetcher) {
  if (isOnline()) {
    try { const data = await fetcher(); kvSet(key, data).catch(() => {}); return data; }
    catch (err) { if (!isNetworkError(err)) throw err; }
  }
  const saved = await kvGet(key).catch(() => undefined);
  if (saved === undefined) throw new NotSaved();
  return saved;
}
// PostgREST отдаёт не больше 1000 строк за раз — забираем частями
async function fetchAll(build, size = 1000) {
  const out = [];
  for (let from = 0; ; from += size) {
    const rows = ok(await build().range(from, from + size - 1));
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

// ---------- Вход и текущий сотрудник ----------
export const loginToEmail = login => `${login.trim().toLowerCase()}@${LOGIN_DOMAIN}`;
export const signIn = (login, password) => sb.auth.signInWithPassword({ email: loginToEmail(login), password });
export const signOut = () => sb.auth.signOut();
export const getSession = async () => (await sb.auth.getSession()).data.session;

export let me = null;   // { id, login, full_name, role, extra_roles, roles, must_change_password }
export async function loadMe() {
  const s = await getSession();
  if (!s) return (me = null);
  const row = await cached(`me:${s.user.id}`, async () =>
    ok(await staff().from('employees').select('id, login, full_name, role, extra_roles, must_change_password, active').eq('id', s.user.id).maybeSingle()))
    .catch(err => { if (err.notSaved) return null; throw err; });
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

// ---------- Справочники (на время работы — в памяти, без сети — с телефона) ----------
const mem = {};
export async function dict(name) {
  if (mem[name]) return mem[name];
  const q = {
    groups: () => herd().from('groups').select('id, name, kind, sort_order').order('sort_order'),
    bulls: () => herd().from('bulls').select('id, code, name, breed, active').order('name'),
    drugs: () => herd().from('drugs').select('*').order('name'),
    diagnoses: () => herd().from('diagnoses').select('*').order('name'),
    procedures: () => herd().from('procedures').select('*').order('name'),
    names: () => staff().rpc('employee_names'),
  }[name];
  mem[name] = await cached(`dict:${name}`, async () => ok(await q()));
  return mem[name];
}
export const dropDict = name => { delete mem[name]; };

// ---------- Животные ----------
const ANIMAL_COLS = 'id, inv_no, inzh, name, breed, sex, birth_date, status, disposal_date, group_id, mother_id, father_id, origin, origin_country, origin_doc_no, arrival_date, notes, updated_at';
const INDEX_COLS = 'id, inv_no, inzh, name, sex, birth_date, status, group_id';

// Список всего стада на телефоне — для поиска без сети. Обновляется при входе.
export const refreshIndex = () => cached('index', () => fetchAll(() => herd().from('animals').select(INDEX_COLS).order('inv_no')));

export async function searchAnimals(q, { limit = 30 } = {}) {
  q = q.trim();
  if (!q) return [];
  const digits = q.replace(/\D/g, '');
  const sortRows = rows => rows.sort((a, b) => (b.status === 'active') - (a.status === 'active') || (b.inv_no === q) - (a.inv_no === q));
  if (!isOnline()) {   // без сети ищем по сохранённому списку стада
    const all = (await kvGet('index').catch(() => null)) ?? [];
    const low = q.toLowerCase();
    const hit = a => /^\d+$/.test(q) ? a.inv_no === q || (a.inzh ?? '').includes(digits)
      : /^kzt?\s*\d/i.test(q) ? (a.inzh ?? '').includes(digits) : (a.name ?? '').toLowerCase().includes(low);
    return sortRows(all.filter(hit).slice(0, limit));
  }
  let query = herd().from('animals').select(ANIMAL_COLS).limit(limit);
  if (/^\d+$/.test(q)) query = query.or(`inv_no.eq.${q},inzh.ilike.%${digits}%`);
  else if (/^kzt?\s*\d/i.test(q)) query = query.ilike('inzh', `%${digits}%`);
  else query = query.ilike('name', `%${q.replace(/[%,()]/g, '')}%`);
  return sortRows(ok(await query));
}
export const getAnimal = id => cached(`animal:${id}`, async () => ok(await herd().from('animals').select(ANIMAL_COLS).eq('id', id).maybeSingle()));
export const getAnimalsByIds = async ids => ids.length === 1 ? [await getAnimal(ids[0]).catch(() => null)].filter(Boolean)
  : ids.length ? ok(await herd().from('animals').select(ANIMAL_COLS).in('id', ids)) : [];
export const getCalves = id => cached(`calves:${id}`, async () =>
  ok(await herd().from('animals').select('id, inv_no, name, sex, birth_date, status').eq('mother_id', id).order('birth_date', { ascending: false })));
export const listAnimals = ({ groupId, status = 'active' } = {}) => cached(`list:${groupId}:${status}`, async () => {
  let query = herd().from('animals').select(ANIMAL_COLS).eq('status', status).order('inv_no').limit(1000);
  if (groupId) query = query.eq('group_id', groupId);
  return ok(await query);
});
export const saveAnimal = async row => row.id
  ? ok(await herd().from('animals').update(row).eq('id', row.id).select(ANIMAL_COLS).single())
  : ok(await herd().from('animals').insert(row).select(ANIMAL_COLS).single());
export const deleteAnimal = async id => ok(await herd().from('animals').delete().eq('id', id));

// ---------- События ----------
// Лента коровы: из базы (или с телефона) + записи из очереди, которые ещё не ушли
export async function animalEvents(id) {
  const saved = await cached(`events:${id}`, async () =>
    ok(await herd().from('events').select('id, type, event_date, data, milk_ban_until, meat_ban_until, author_name, created_by, created_at, source')
      .eq('animal_id', id).order('event_date', { ascending: false }).order('created_at', { ascending: false })));
  const queued = (await queueList()).filter(i => i.row.animal_id === id && !saved.some(e => e.id === i.id))
    .map(i => ({ ...i.row, created_by: me?.id, created_at: new Date(i.created).toISOString(), source: 'app', queued: i.status, queueError: i.error }));
  return [...queued, ...saved].sort((a, b) => b.event_date.localeCompare(a.event_date) || (b.created_at ?? '').localeCompare(a.created_at ?? ''));
}

// Случайный id записи. crypto.randomUUID есть только на https и localhost — иначе собираем сами.
const uuid = () => crypto.randomUUID?.() ?? ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g,
  c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

// Сохранить события. id создаёт браузер: повторная отправка той же записи не создаст дубль.
// Нет сети — запись ложится в очередь и уйдёт сама. Возвращает { rows, queued }.
export async function addEvents(rows, label) {
  const withIds = rows.map(r => ({ id: uuid(), source: 'app', ...r }));
  if (isOnline()) {
    try { return { rows: ok(await herd().from('events').insert(withIds).select('id, type, data')), queued: false }; }
    catch (err) { if (!isNetworkError(err)) throw err; }
  }
  await enqueue(withIds.map(r => ({ ...r, created_by: me?.id })), label);
  return { rows: withIds, queued: true };
}
// Отменить: из очереди — просто убрать; из базы — удалить (база разрешает автору 10 минут)
export async function deleteEvents(ids) {
  const inQueue = new Set((await queueList()).map(i => i.id));
  const local = ids.filter(id => inQueue.has(id)), remote = ids.filter(id => !inQueue.has(id));
  if (local.length) await dequeue(local);
  if (remote.length) ok(await herd().from('events').delete().in('id', remote));
}
export const milkRecords = id => cached(`milk:${id}`, async () =>
  ok(await herd().from('milk_records').select('record_date, yield_kg, fat_pct, protein_pct, scc, dim').eq('animal_id', id).order('record_date')));

// ---------- Советы и сводка ----------
export const tips = () => cached(`tips:${me?.id}`, async () => ok(await herd().rpc('tips', { p: TIP_THRESHOLDS })));
export const herdSummary = () => cached('summary', async () => ok(await herd().rpc('herd_summary')));
export const groupCounts = () => cached('group-counts', async () => {
  const rows = await fetchAll(() => herd().from('animals').select('group_id').eq('status', 'active'));
  return rows.reduce((m, r) => (m[r.group_id] = (m[r.group_id] ?? 0) + 1, m), {});
});

// ---------- Загрузка контрольных доек (зоотехник) ----------
// Сначала строка о загрузке (кто, когда, сколько принято и отброшено), затем удои частями.
// Повторная загрузка того же контроля заменяет значения, а не создаёт дубли (одна корова — одна дата).
export async function saveMilkUpload(meta, records) {
  const upload = ok(await herd().from('milk_uploads').insert(meta).select('id').single());
  for (let i = 0; i < records.length; i += 500) {
    const part = records.slice(i, i + 500).map(r => ({ ...r, upload_id: upload.id }));
    ok(await herd().from('milk_records').upsert(part, { onConflict: 'animal_id,record_date' }));
  }
  return upload.id;
}
export const milkUploads = async () => ok(await herd().from('milk_uploads')
  .select('id, file_name, rows_total, rows_loaded, rows_skipped, uploaded_at').order('uploaded_at', { ascending: false }).limit(20));

// ---------- Проверка паспорта по QR (без входа) ----------
export const verifyPassport = async id => ok(await herd().rpc('verify_passport', { p_id: id }));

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

// Очередь отправляет записи через этот же клиент; названия групп — для понятного текста конфликта
setSyncDeps({ sb, humanError, groupName: async id => (await dict('groups').catch(() => [])).find(g => g.id === id)?.name ?? 'другую группу' });
export { sync };
