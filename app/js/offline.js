// Работа без сети: хранилище на телефоне (IndexedDB) и очередь записей.
// - Запись без сети кладётся в очередь со своим постоянным id и отправляется, когда сеть появится.
//   Повторная отправка той же записи не создаёт дубль: база отвечает «такой id уже есть» — значит, запись дошла.
// - Конфликт (пока вы были без сети, корову перевели или она выбыла; нет прав) не затирается:
//   запись остаётся в очереди с объяснением, сотрудник сам решает — отправить всё равно или удалить.
// - Справочники, недавние паспорта и список стада сохраняются, чтобы их можно было открыть без сети.

const DB_NAME = 'boviid', VERSION = 1;
let dbPromise = null;
function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function tx(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    // для запросов отдаём их результат (может быть undefined — «нет такой записи»), а не сам запрос
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

// ---------- Хранилище «ключ → значение» (кэш для чтения без сети) ----------
export const kvGet = key => tx('kv', 'readonly', s => s.get(key));
export const kvSet = (key, value) => tx('kv', 'readwrite', s => s.put(value, key));

// ---------- Есть ли сеть ----------
// «Режим без сети» (переключатель в профиле) — чтобы показать работу без сети на компьютере
export const forcedOffline = () => localStorage.getItem('boviid-offline') === '1';
export const isOnline = () => navigator.onLine && !forcedOffline();
export function setForcedOffline(on) {
  on ? localStorage.setItem('boviid-offline', '1') : localStorage.removeItem('boviid-offline');
  notify();
  if (!on) sync();
}
export const isNetworkError = err => err instanceof TypeError || /Failed to fetch|NetworkError|Load failed|fetch/i.test(String(err?.message ?? err));

// ---------- Очередь ----------
const listeners = new Set();
export const onQueueChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
let syncing = false;
async function notify() {
  const items = await queueList();
  const state = { pending: items.filter(i => i.status === 'pending').length, conflicts: items.filter(i => i.status === 'conflict').length, syncing, items };
  listeners.forEach(fn => fn(state));
}

export const queueList = () => tx('queue', 'readonly', s => s.getAll()).then(r => (r ?? []).sort((a, b) => a.created - b.created));
export async function enqueue(rows, label) {
  await tx('queue', 'readwrite', s => rows.forEach(row => s.put({ id: row.id, row, label, status: 'pending', error: null, created: Date.now() })));
  notify();
}
export async function dequeue(ids) {
  await tx('queue', 'readwrite', s => ids.forEach(id => s.delete(id)));
  notify();
}
const update = item => tx('queue', 'readwrite', s => s.put(item));

// Проверка конфликтов перед отправкой: состояние коровы могло измениться, пока не было сети
let deps = null;   // { sb, groupName } — передаёт api.js, чтобы не было циклических импортов
export const setSyncDeps = d => { deps = d; };
async function conflictOf(item) {
  const { row } = item;
  if (!['movement', 'disposal'].includes(row.type)) return null;
  const { data: a, error } = await deps.sb.schema('herd').from('animals').select('status, group_id').eq('id', row.animal_id).maybeSingle();
  if (error) throw error;
  if (!a) return 'Корову удалили из реестра, пока вы были без сети.';
  if (a.status !== 'active') return 'Корова уже выбыла: запись сделал кто-то другой, пока вы были без сети.';
  if (row.type === 'movement' && row.data.from_group_id != null && a.group_id !== row.data.from_group_id)
    return `Пока вы были без сети, корову уже перевели в «${await deps.groupName(a.group_id)}».`;
  return null;
}

// Отправить очередь. force — отправить запись с конфликтом всё равно (решение сотрудника).
export async function sync({ force = [] } = {}) {
  if (syncing || !isOnline() || !deps) return;
  syncing = true; notify();
  try {
    for (const item of await queueList()) {
      if (item.status === 'conflict' && !force.includes(item.id)) continue;
      try {
        if (!force.includes(item.id)) {
          const c = await conflictOf(item);
          if (c) { await update({ ...item, status: 'conflict', error: c }); continue; }
        }
        const { error } = await deps.sb.schema('herd').from('events').insert(item.row);
        if (error && error.code !== '23505') throw error;   // 23505: запись с этим id уже есть — она дошла раньше
        await tx('queue', 'readwrite', s => s.delete(item.id));
      } catch (err) {
        if (isNetworkError(err)) break;   // сеть пропала — попробуем позже
        await update({ ...item, status: 'conflict', error: deps.humanError(err) });
      }
    }
  } finally {
    syncing = false;
    notify();
  }
}

addEventListener('online', () => { notify(); sync(); });
addEventListener('offline', () => notify());
setInterval(() => sync(), 30000);
export { notify as refreshQueueState };
