import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config, ROOT_DIR } from "../config.ts";
import { now, openDb, runAsSystem } from "../db.ts";
import { MIGRATIONS } from "../schema.ts";

/**
 * Chuyển dữ liệu từ bản SalesKit cũ (SQLite, một cửa hàng) sang PostgreSQL thành MỘT đơn vị.
 *
 * Dùng:
 *   pnpm migrate-sqlite <đường dẫn salekit.db> [--code don-vi-1] [--name "Đơn vị #1"]
 *
 * - PostgreSQL đích lấy từ DATABASE_URL, phải CHƯA có đơn vị nào (database mới tạo).
 * - Giữ nguyên id của mọi bảng (token đăng nhập cũ vẫn hết hạn bình thường, đường link nội bộ không đổi).
 * - Tài khoản quản trị viên cũ thành quản trị viên của đơn vị mới; nhân viên giữ nguyên.
 * - File SQLite chỉ được đọc, không bị sửa.
 * - Chạy trong một giao dịch: lỗi giữa chừng thì không ghi gì.
 */

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v ?? fallback;
};
const code = opt("--code", "don-vi-1").trim().toLowerCase();
const unitName = opt("--name", "Đơn vị #1").trim();
// Chạy qua `pnpm migrate-sqlite` ở thư mục gốc: đường dẫn tính theo thư mục người dùng đang đứng (INIT_CWD)
const file = args[0] ? path.resolve(process.env.INIT_CWD || process.cwd(), args[0]) : path.join(config.dataDir, "salekit.db");

if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(code)) {
  console.error("Mã đơn vị chỉ gồm chữ thường không dấu, số và gạch ngang (2–32 ký tự)");
  process.exit(1);
}
if (!existsSync(file)) {
  console.error(`Không thấy file SQLite: ${path.relative(ROOT_DIR, file) || file}`);
  console.error('Dùng: pnpm migrate-sqlite <đường dẫn salekit.db> [--code don-vi-1] [--name "Đơn vị #1"]');
  process.exit(1);
}

/** Thứ tự bảng theo lược đồ PostgreSQL (bảng cha trước bảng con). */
/** Bảng chỉ có ở bản PostgreSQL (không có trong SQLite cũ). */
const PG_ONLY = new Set(["departments", "department_members", "department_zalo_access", "staff_direct_access"]);
const TABLES = [...MIGRATIONS.join("\n").matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]!).filter((t) => t !== "units");
const BATCH = 500;

const lite = new DatabaseSync(file, { readOnly: true });
const liteTables = new Set((lite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));

const db = await openDb(config.databaseUrl);
try {
  await runAsSystem(async () => {
    const units = (await db.prepare("SELECT COUNT(*) AS n FROM units").get()) as { n: number };
    if (units.n > 0) {
      throw new Error(
        "PostgreSQL đích đã có đơn vị. Công cụ này chỉ chuyển vào database mới (chưa có dữ liệu) để giữ nguyên id. " +
          "Tạo database trống rồi chạy lại.",
      );
    }
    const pgCols = new Map<string, Map<string, { nullable: boolean; hasDefault: boolean }>>();
    for (const r of (await db
      .prepare(
        "SELECT table_name, column_name, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema = 'public'",
      )
      .all()) as { table_name: string; column_name: string; is_nullable: string; column_default: string | null; is_identity: string }[]) {
      if (!pgCols.has(r.table_name)) pgCols.set(r.table_name, new Map());
      pgCols.get(r.table_name)!.set(r.column_name, { nullable: r.is_nullable === "YES", hasDefault: r.column_default !== null || r.is_identity === "YES" });
    }

    // Khoá ngoại trỏ tới bảng chưa chuyển (vòng tham chiếu, VD messages ↔ care_sends): chèn NULL trước, cập nhật sau cùng
    const fks = (await db
      .prepare(
        `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confrelid::regclass::text AS ref
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
      )
      .all()) as { tbl: string; col: string; ref: string }[];
    const summary: [string, number][] = [];
    const warnings: string[] = [];
    await db.tx(async () => {
      const unit = (await db.prepare("INSERT INTO units (code, name, note, created_at) VALUES (?, ?, ?, ?) RETURNING id").get(
        code,
        unitName,
        `Chuyển từ SQLite (${path.basename(file)})`,
        now(),
      )) as { id: number };

      const done = new Set<string>(["units"]);
      const later: { table: string; col: string; pairs: [number, unknown][] }[] = [];
      for (const table of TABLES) {
        if (!liteTables.has(table)) {
          if (PG_ONLY.has(table)) continue;
          warnings.push(`Bảng ${table}: không có trong file SQLite (bản cũ hơn) — bỏ qua`);
          continue;
        }
        const target = pgCols.get(table)!;
        const liteCols = (lite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
        const cols = liteCols.filter((c) => target.has(c) && c !== "unit_id");
        for (const c of liteCols) if (!target.has(c)) warnings.push(`Bảng ${table}: bỏ cột cũ ${c}`);
        for (const [c, info] of target) {
          if (c !== "unit_id" && !info.nullable && !info.hasDefault && !cols.includes(c)) throw new Error(`Bảng ${table}: thiếu cột bắt buộc ${c} trong file SQLite`);
        }
        const insertCols = ["unit_id", ...cols];
        const deferred = new Set(fks.filter((f) => f.tbl === table && !done.has(f.ref) && cols.includes(f.col)).map((f) => f.col));
        for (const col of deferred) later.push({ table, col, pairs: [] });
        const rows = lite.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(", ")} FROM ${table}${cols.includes("id") ? " ORDER BY id" : ""}`).all() as Record<
          string,
          unknown
        >[];
        // Bảng cũ dùng khoá chính đơn (key) cho settings; bản mới khoá theo (unit_id, key) — vẫn chèn bình thường
        for (let i = 0; i < rows.length; i += BATCH) {
          const chunk = rows.slice(i, i + BATCH);
          const values: unknown[] = [];
          const tuples = chunk.map((row) => {
            values.push(unit.id);
            for (const c of cols) {
              const v = row[c] ?? null;
              if (deferred.has(c)) {
                if (v !== null) later.find((l) => l.table === table && l.col === c)!.pairs.push([Number(row.id), v]);
                values.push(null);
              } else values.push(v);
            }
            return `(${insertCols.map(() => "?").join(", ")})`;
          });
          await db.prepare(`INSERT INTO ${table} (${insertCols.map((c) => `"${c}"`).join(", ")}) VALUES ${tuples.join(", ")}`).all(...values);
        }
        if (cols.includes("id") && target.has("id")) {
          await db.prepare(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${table}), 1))`).all();
        }
        summary.push([table, rows.length]);
        done.add(table);
      }
      // Quyền theo số Zalo của bản cũ là quyền cấp riêng cho từng người
      await db
        .prepare(
          `INSERT INTO staff_direct_access (unit_id, user_id, zalo_account_id, can_view_unassigned, can_send, can_see_phone, can_assign, can_manage_groups, can_redeem_vouchers)
           SELECT unit_id, user_id, zalo_account_id, can_view_unassigned, can_send, can_see_phone, can_assign, can_manage_groups, can_redeem_vouchers
             FROM staff_zalo_access WHERE unit_id = ?`,
        )
        .all(unit.id);
      for (const l of later) {
        for (let i = 0; i < l.pairs.length; i += BATCH) {
          const chunk = l.pairs.slice(i, i + BATCH);
          await db
            .prepare(
              `UPDATE ${l.table} t SET "${l.col}" = v.val FROM (VALUES ${chunk.map(() => "(?::bigint, ?::bigint)").join(", ")}) AS v(id, val) WHERE t.id = v.id`,
            )
            .all(...chunk.flat());
        }
      }

    });

    console.log(`\nĐã chuyển "${path.basename(file)}" vào đơn vị "${unitName}" (mã ${code}):`);
    for (const [t, n] of summary) if (n) console.log(`  ${t.padEnd(26)} ${n}`);
    for (const w of warnings) console.log(`  ! ${w}`);
    const admins = (await db.prepare("SELECT username FROM users WHERE role = 'admin' AND active = 1 ORDER BY id").all()) as { username: string }[];
    console.log(`\nQuản trị viên đơn vị: ${admins.map((a) => a.username).join(", ") || "(chưa có)"}`);
    console.log(`Đăng nhập: mã đơn vị "${code}" + tên đăng nhập + mật khẩu cũ (chỉ có một đơn vị thì không cần nhập mã).`);
    console.log('Tạo tài khoản Quản trị hệ thống:  pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>"\n');
  });
} catch (e) {
  console.error(`\nLỗi: ${(e as Error).message}\nKhông có dữ liệu nào được ghi.`);
  process.exitCode = 1;
} finally {
  lite.close();
  await db.close();
}
