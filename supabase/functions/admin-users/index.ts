// Серверная функция управления сотрудниками (Supabase Edge Function).
// Только руководитель (ruk) может: создать сотрудника, сбросить пароль, отключить/включить доступ,
// изменить должность, удалить. Себя отключить или удалить нельзя.
// Пароли видит только сам сотрудник; руководитель получает временный пароль один раз при создании/сбросе.
// Удалённый сотрудник войти не может, но его имя остаётся в истории записей.
//
// Развернуть: supabase functions deploy admin-users
// Вызов с сайта: supabase.functions.invoke('admin-users', { body: { action: 'create', ... } })

import { createClient } from "npm:@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; // секретный ключ — есть только на сервере
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const DOMAIN = "boviid.local"; // логин vet.saparova → внутренний адрес vet.saparova@boviid.local

const ROLES = ["ruk", "vet", "zoo", "ins", "opr", "brg", "buh"] as const;
type Role = typeof ROLES[number];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Фамилия кириллицей → латиница для логина
const MAP: Record<string, string> = {
  а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",
  р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya",
  ә:"a",ғ:"g",қ:"k",ң:"n",ө:"o",ұ:"u",ү:"u",һ:"h",і:"i",
};
export const translit = (s: string) =>
  s.toLowerCase().split("").map((c) => MAP[c] ?? c).join("").replace(/[^a-z-]/g, "");

// Временный пароль: 10 символов, без похожих букв (0/O, 1/l)
const tempPassword = () => {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply("ok");

  // 1. Кто вызывает? Проверяем, что это активный руководитель.
  const asCaller = createClient(URL, ANON, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    db: { schema: "staff" },
  });
  const { data: role } = await asCaller.rpc("my_role");
  if (role !== "ruk") return reply({ error: "Только руководитель может управлять сотрудниками." }, 403);
  const { data: me } = await asCaller.auth.getUser();

  const admin = createClient(URL, SERVICE, { db: { schema: "staff" } });
  const body = await req.json().catch(() => ({}));

  // Дополнительные должности (если человек совмещает): только известные, без основной
  const extraRoles = (main: string) =>
    Array.isArray(body.extra_roles)
      ? [...new Set(body.extra_roles.filter((x: string) => ROLES.includes(x as Role) && x !== main))]
      : undefined;

  // Действия над другим сотрудником: он должен существовать и не быть удалённым
  if (["reset_password", "set_active", "update", "delete"].includes(body.action)) {
    const { data: target } = await admin.from("employees").select("id, deleted_at").eq("id", body.id ?? "").maybeSingle();
    if (!target || target.deleted_at) return reply({ error: "Сотрудник не найден." }, 404);
    if (["set_active", "delete"].includes(body.action) && body.id === me.user?.id && body.active !== true)
      return reply({ error: "Нельзя отключить или удалить самого себя." }, 400);
  }

  try {
    switch (body.action) {
      // Создать сотрудника: ФИО + должность → логин и временный пароль
      case "create": {
        const fullName = String(body.full_name ?? "").trim();
        const r = String(body.role ?? "") as Role;
        if (!fullName || !ROLES.includes(r)) return reply({ error: "Укажите ФИО и должность." }, 400);

        const surname = translit(fullName.split(/\s+/).pop()!);
        if (!surname) return reply({ error: "Не удалось составить логин из фамилии." }, 400);
        let login = `${r}.${surname}`;
        for (let n = 2; ; n++) {           // однофамильцы: vet.ivanov, vet.ivanov2 …
          const { data } = await admin.from("employees").select("id").eq("login", login).maybeSingle();
          if (!data) break;
          login = `${r}.${surname}${n}`;
        }

        const password = tempPassword();
        const { data: u, error } = await admin.auth.admin.createUser({
          email: `${login}@${DOMAIN}`, password, email_confirm: true,
        });
        if (error) throw error;
        const { error: e2 } = await admin.from("employees").insert({
          id: u.user.id, login, full_name: fullName, role: r, extra_roles: extraRoles(r) ?? [],
          must_change_password: true,
        });
        if (e2) { await admin.auth.admin.deleteUser(u.user.id); throw e2; }
        return reply({ login, temp_password: password });
      }

      // Сбросить пароль: новый временный, сотрудник сменит при входе
      case "reset_password": {
        const password = tempPassword();
        const { error } = await admin.auth.admin.updateUserById(body.id, { password });
        if (error) throw error;
        await admin.from("employees").update({ must_change_password: true }).eq("id", body.id);
        return reply({ temp_password: password });
      }

      // Отключить / включить доступ (записи сотрудника остаются в истории)
      case "set_active": {
        const active = Boolean(body.active);
        const { error } = await admin.auth.admin.updateUserById(body.id, {
          ban_duration: active ? "none" : "876000h",
        });
        if (error) throw error;
        await admin.from("employees").update({ active }).eq("id", body.id);
        return reply({ ok: true });
      }

      // Изменить ФИО, должность или доп. должности (логин меняется под новую основную должность)
      case "update": {
        const patch: Record<string, unknown> = {};
        const { data: cur } = await admin.from("employees").select("login, role").eq("id", body.id).single();
        if (body.full_name) patch.full_name = String(body.full_name).trim();
        if (body.role && ROLES.includes(body.role) && body.role !== cur!.role) {
          let login = `${body.role}.${cur!.login.split(".")[1]}`;
          const { data: taken } = await admin.from("employees").select("id").eq("login", login).maybeSingle();
          if (taken) return reply({ error: `Логин ${login} уже занят.` }, 409);
          patch.role = body.role; patch.login = login;
          const { error } = await admin.auth.admin.updateUserById(body.id, { email: `${login}@${DOMAIN}` });
          if (error) throw error;
        }
        const extra = extraRoles(String(patch.role ?? cur!.role));
        if (extra) patch.extra_roles = extra;
        const { error } = await admin.from("employees").update(patch).eq("id", body.id);
        if (error) throw error;
        return reply({ ok: true, login: patch.login ?? cur!.login });
      }

      // Удалить: учётная запись для входа удаляется, имя остаётся в истории записей
      case "delete": {
        const { error } = await admin.auth.admin.deleteUser(body.id);
        if (error) throw error;
        await admin.from("employees").update({ active: false, deleted_at: new Date().toISOString() }).eq("id", body.id);
        return reply({ ok: true });
      }

      default:
        return reply({ error: "Неизвестное действие." }, 400);
    }
  } catch (e) {
    return reply({ error: (e as Error).message }, 500);
  }
});
