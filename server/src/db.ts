import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import pg from "pg";
import { MIGRATIONS } from "./schema.ts";

/**
 * Lớp truy cập dữ liệu PostgreSQL (bất đồng bộ).
 *
 * Nhiều đơn vị (multi-tenant): mọi bảng nghiệp vụ có cột unit_id và được bảo vệ bằng Row-Level Security.
 * Mỗi câu lệnh chạy trong một "phạm vi" lấy từ AsyncLocalStorage:
 *   - unit   : chỉ thấy / ghi được dữ liệu của một đơn vị (yêu cầu của người dùng đơn vị, việc nền theo từng đơn vị)
 *   - system : thấy mọi đơn vị (quản trị hệ thống, đăng nhập, khởi động, công cụ chuyển dữ liệu)
 *   - none   : không thấy gì (yêu cầu chưa đăng nhập)
 * Không có phạm vi nào (mã chạy ngoài yêu cầu HTTP, ví dụ lúc khởi động) = system.
 *
 * Cú pháp SQL trong mã vẫn dùng tham số `?` / `:ten` như trước; lớp này đổi sang `$1, $2…` của PostgreSQL,
 * đặt alias dạng camelCase trong ngoặc kép, đổi LIKE → ILIKE và INSERT OR IGNORE → ON CONFLICT DO NOTHING.
 */

// BIGINT (int8) và NUMERIC (SUM/AVG) trả về số JS thay vì chuỗi. Mốc thời gian ms và số tiền VND đều < 2^53.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

export type Scope = { kind: "unit"; unitId: number } | { kind: "system" } | { kind: "none" };
type TxHolder = { client: pg.PoolClient; done: boolean };
type Store = { scope: Scope; tx?: TxHolder };

const als = new AsyncLocalStorage<Store>();
const SYSTEM: Scope = { kind: "system" };
let defaultScope: Scope = SYSTEM;

export function currentScope(): Scope {
  return als.getStore()?.scope ?? defaultScope;
}
/** Đơn vị của phạm vi hiện tại (null nếu là system/none). */
export function currentUnitId(): number | null {
  const s = currentScope();
  return s.kind === "unit" ? s.unitId : null;
}
export function runInUnit<T>(unitId: number, fn: () => T): T {
  return als.run({ scope: { kind: "unit", unitId } }, fn);
}
export function runAsSystem<T>(fn: () => T): T {
  return als.run({ scope: SYSTEM }, fn);
}
/**
 * Phạm vi dùng khi mã chạy ngoài mọi phạm vi (mặc định: system). Chỉ test đặt lại thành một đơn vị;
 * ứng dụng thật không gọi hàm này.
 */
export function setDefaultScope(scope: Scope) {
  defaultScope = scope;
}

/** Store phạm vi cho một yêu cầu HTTP (đổi được sau khi xác thực). */
export function requestScope(): { store: Store; enter: <T>(fn: () => T) => T } {
  const store: Store = { scope: { kind: "none" } };
  let res: AsyncResource | undefined;
  return {
    store,
    enter: (fn) => {
      if (!res) return als.run(store, () => {
        res = new AsyncResource("salekit-request");
        return fn();
      });
      return res.runInAsyncScope(fn);
    },
  };
}
export function isCurrentStore(store: object): boolean {
  return als.getStore() === store;
}
export function setRequestScope(store: { scope: Scope }, scope: Scope) {
  store.scope = scope;
}

// ---------------------------------------------------------------- Dịch SQL

type Compiled = { text: string; names: string[] | null; positional: number; isInsert: boolean; hasReturning: boolean };
const cache = new Map<string, Compiled>();

function compile(sql: string): Compiled {
  const hit = cache.get(sql);
  if (hit) return hit;
  let src = sql.trim().replace(/;$/, "");
  let ignore = false;
  if (/^INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(src)) {
    ignore = true;
    src = src.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\b/i, "INSERT INTO");
  }
  let out = "";
  let code = ""; // đoạn mã ngoài chuỗi đang gom, xử lý regex trước khi nối
  const names: string[] = [];
  let positional = 0;
  const flush = () => {
    out += code
      .replace(/\bAS\s+([a-z][A-Za-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/g, 'AS "$1"')
      .replace(/\bLIKE\b/g, "ILIKE");
    code = "";
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "'" || ch === '"') {
      flush();
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === ch) {
          if (src[j + 1] === ch) j += 2;
          else break;
        } else j++;
      }
      out += src.slice(i, j + 1);
      i = j;
    } else if (ch === "-" && src[i + 1] === "-") {
      const j = src.indexOf("\n", i);
      i = j < 0 ? src.length : j - 1;
    } else if (ch === "?") {
      code += `$${++positional}`;
    } else if (ch === ":" && src[i + 1] === ":") {
      code += "::";
      i++;
    } else if (ch === ":" && /[A-Za-z_]/.test(src[i + 1] ?? "")) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j]!)) j++;
      const name = src.slice(i + 1, j);
      let idx = names.indexOf(name);
      if (idx < 0) idx = names.push(name) - 1;
      code += `$${idx + 1}`;
      i = j - 1;
    } else code += ch;
  }
  flush();
  if (positional && names.length) throw new Error("Không trộn tham số ? và :ten trong một câu lệnh");
  const hasReturning = /\bRETURNING\b/i.test(out);
  if (ignore) {
    const m = /\sRETURNING\s/i.exec(out);
    out = m ? `${out.slice(0, m.index)} ON CONFLICT DO NOTHING${out.slice(m.index)}` : `${out} ON CONFLICT DO NOTHING`;
  }
  const c: Compiled = { text: out, names: names.length ? names : null, positional, isInsert: /^INSERT\b/i.test(out), hasReturning };
  cache.set(sql, c);
  return c;
}

function bindParams(c: Compiled, args: unknown[]): unknown[] {
  const norm = (v: unknown) => (v === undefined ? null : v);
  if (c.names) {
    const obj = (args[0] ?? {}) as Record<string, unknown>;
    return c.names.map((n) => {
      if (!(n in obj)) throw new Error(`Thiếu tham số :${n}`);
      return norm(obj[n]);
    });
  }
  return args.map(norm);
}

// ---------------------------------------------------------------- Kết nối

export type RunResult = { changes: number; lastInsertRowid: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface Statement {
  get(...params: unknown[]): Promise<Row | undefined>;
  all(...params: unknown[]): Promise<Row[]>;
  run(...params: unknown[]): Promise<RunResult>;
}

const scopeKey = (s: Scope) => (s.kind === "unit" ? `u${s.unitId}` : s.kind);
const scopeValues = (s: Scope): [string, string] => [s.kind === "unit" ? String(s.unitId) : "", s.kind === "system" ? "on" : "off"];
const SET_SCOPE = "SELECT set_config('app.unit_id', $1, $3), set_config('app.system', $2, $3)";

export class Database {
  readonly pool: pg.Pool;
  /** Phạm vi đang đặt trên từng kết nối (tránh gọi set_config lại mỗi câu lệnh). */
  private clientScope = new WeakMap<pg.PoolClient, string>();

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  prepare(sql: string): Statement {
    return {
      get: async (...p) => (await this.query(sql, p)).rows[0],
      all: async (...p) => (await this.query(sql, p)).rows,
      run: async (...p) => {
        const r = await this.query(sql, p, true);
        const id = r.rows[0]?.id;
        return { changes: r.rowCount ?? 0, lastInsertRowid: typeof id === "number" ? id : 0 };
      },
    };
  }

  /** Chạy nhiều câu lệnh không tham số (DDL, script). */
  async exec(sql: string): Promise<void> {
    await this.withClient((c) => c.query(sql));
  }

  private async query(sql: string, args: unknown[], forRun = false): Promise<pg.QueryResult<Row>> {
    const c = compile(sql);
    const text = forRun && c.isInsert && !c.hasReturning ? `${c.text} RETURNING *` : c.text;
    const values = bindParams(c, args);
    return this.withClient((client) => client.query<Row>(text, values));
  }

  private async withClient<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const store = als.getStore();
    const tx = store?.tx;
    if (tx && !tx.done) return fn(tx.client);
    const scope = store?.scope ?? defaultScope;
    const client = await this.pool.connect();
    try {
      const key = scopeKey(scope);
      if (this.clientScope.get(client) !== key) {
        await client.query(SET_SCOPE, [...scopeValues(scope), false]);
        this.clientScope.set(client, key);
      }
      return await fn(client);
    } finally {
      client.release();
    }
  }

  /** Giao dịch: mọi câu lệnh (qua db này) bên trong fn chạy trên cùng một kết nối. Gọi lồng thì dùng chung giao dịch ngoài. */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    const store = als.getStore();
    if (store?.tx && !store.tx.done) return fn();
    const scope = store?.scope ?? defaultScope;
    const client = await this.pool.connect();
    const holder: TxHolder = { client, done: false };
    let broken = false;
    try {
      await client.query("BEGIN");
      await client.query(SET_SCOPE, [...scopeValues(scope), true]);
      const r = await als.run({ scope, tx: holder }, fn);
      await client.query("COMMIT");
      return r;
    } catch (e) {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true;
      }
      throw e;
    } finally {
      holder.done = true;
      client.release(broken);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export type DB = Database;

export function tx<T>(db: DB, fn: () => Promise<T>): Promise<T> {
  return db.tx(fn);
}

export const now = () => Date.now();

/**
 * Chạy việc nền cho từng đơn vị đang hoạt động, mỗi lần trong phạm vi của đơn vị đó (RLS + cài đặt riêng).
 * Nếu đang ở phạm vi một đơn vị thì chỉ chạy cho đơn vị đó.
 */
export async function eachUnit<T>(db: Database, fn: (unitId: number) => Promise<T>): Promise<T[]> {
  const cur = currentUnitId();
  if (cur !== null) return [await fn(cur)];
  const rows = (await runAsSystem(() => db.prepare("SELECT id FROM units WHERE active = 1 ORDER BY id").all())) as { id: number }[];
  const out: T[] = [];
  for (const r of rows) out.push(await runInUnit(r.id, () => fn(r.id)));
  return out;
}

// ---------------------------------------------------------------- Mở database + migration

export const RLS_ROLE = "salekit_rls";

export type OpenOptions = { max?: number; log?: (msg: string) => void };

/**
 * Kết nối, chạy migration (khoá advisory để nhiều tiến trình khởi động cùng lúc không đụng nhau)
 * và bật Row-Level Security. Nếu tài khoản kết nối là superuser / BYPASSRLS (VD tài khoản mặc định
 * của image postgres) thì mỗi kết nối tự `SET ROLE salekit_rls` để RLS vẫn có hiệu lực.
 */
export async function openDb(url: string, opts: OpenOptions = {}): Promise<Database> {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  let useRole = false;
  try {
    await migrate(admin);
    const me = (await admin.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows[0] as
      | { rolsuper: boolean; rolbypassrls: boolean }
      | undefined;
    if (me?.rolsuper || me?.rolbypassrls) {
      useRole = true;
      await ensureRlsRole(admin);
    }
  } finally {
    await admin.end();
  }
  const pool = new pg.Pool({ connectionString: url, max: opts.max ?? 10 });
  pool.on("connect", (c) => {
    if (useRole) void c.query(`SET ROLE ${RLS_ROLE}`).catch(() => {});
  });
  pool.on("error", (e) => console.error("[db] lỗi kết nối nền", e.message));
  return new Database(pool);
}

async function ensureRlsRole(c: pg.Client) {
  try {
    await c.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RLS_ROLE}') THEN CREATE ROLE ${RLS_ROLE} NOLOGIN; END IF;
    END $$`);
  } catch (e) {
    // Hai tiến trình tạo vai trò cùng lúc: bên chậm hơn gặp lỗi trùng, bỏ qua.
    if (!/already exists|duplicate key/.test((e as Error).message)) throw e;
  }
  await c.query(`GRANT USAGE ON SCHEMA public TO ${RLS_ROLE};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${RLS_ROLE};
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${RLS_ROLE};
    REVOKE ALL ON schema_migrations FROM ${RLS_ROLE};`);
}

async function migrate(c: pg.Client) {
  await c.query("SELECT pg_advisory_lock(727274)");
  try {
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    const done = new Set((await c.query("SELECT version FROM schema_migrations")).rows.map((r) => Number(r.version)));
    for (let i = 0; i < MIGRATIONS.length; i++) {
      if (done.has(i + 1)) continue;
      await c.query("BEGIN");
      try {
        await c.query(MIGRATIONS[i]!);
        await c.query("INSERT INTO schema_migrations (version) VALUES ($1)", [i + 1]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`Migration ${i + 1} lỗi: ${(e as Error).message}`);
      }
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock(727274)");
  }
}
