import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, runAsSystem } from "../db.ts";
import { bad, body, me, requirePerm, str } from "../http.ts";

/**
 * Thông tin đơn vị: quản trị viên đơn vị tự cập nhật tên hiển thị và thông tin liên hệ.
 * Mã đơn vị (dùng trong link đăng nhập) và trạng thái khoá do Quản trị hệ thống quản lý.
 */

type UnitInfoRow = {
  id: number;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  description: string | null;
  logo: string | null;
  created_at: number;
  updated_at: number | null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Logo: ảnh PNG/JPEG/WebP dạng data URL, tối đa ~300 KB (trình duyệt đã thu nhỏ trước khi gửi). */
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const LOGO_MAX = 300_000;
const PHONE_RE = /^[0-9+().\s-]{6,20}$/;

export async function unitSettingsRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  const load = async (unitId: number) => {
    const u = (await db
      .prepare("SELECT id, code, name, phone, email, address, website, description, logo, created_at, updated_at FROM units WHERE id = ?")
      .get(unitId)) as UnitInfoRow;
    const c = (await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM users WHERE unit_id = :id AND active = 1) AS users,
                (SELECT COUNT(*) FROM users WHERE unit_id = :id AND active = 1 AND role = 'admin') AS admins,
                (SELECT COUNT(*) FROM departments WHERE unit_id = :id) AS departments,
                (SELECT COUNT(*) FROM zalo_accounts WHERE unit_id = :id) AS accounts,
                (SELECT COUNT(*) FROM zalo_accounts WHERE unit_id = :id AND status = 'connected') AS connected`,
      )
      .get({ id: unitId })) as { users: number; admins: number; departments: number; accounts: number; connected: number };
    return {
      id: u.id,
      code: u.code,
      name: u.name,
      phone: u.phone,
      email: u.email,
      address: u.address,
      website: u.website,
      description: u.description,
      logo: u.logo,
      createdAt: u.created_at,
      updatedAt: u.updated_at,
      stats: {
        users: Number(c.users),
        admins: Number(c.admins),
        departments: Number(c.departments),
        zaloAccounts: Number(c.accounts),
        connected: Number(c.connected),
      },
    };
  };

  app.get("/unit", async (req) => {
    const u = me(req);
    return load(u.unitId);
  });

  app.patch("/unit", async (req) => {
    const u = requirePerm(req, "UNIT_MANAGE");
    const b = body(req);
    const sets: string[] = [];
    const vals: Record<string, unknown> = { id: u.unitId, t: now() };
    const opt = (key: string, max: number, check?: (v: string) => string | null) => {
      if (b[key] === undefined) return;
      const v = str(b, key, { optional: true, max }).trim();
      if (v && check) {
        const err = check(v);
        if (err) throw bad(err);
      }
      sets.push(`${key} = :${key}`);
      vals[key] = v || null;
    };
    if (b.name !== undefined) {
      sets.push("name = :name");
      vals.name = str(b, "name", { min: 1, max: 200 }).trim();
      if (!vals.name) throw bad("Tên đơn vị không được để trống");
    }
    opt("phone", 20, (v) => (PHONE_RE.test(v) ? null : "Số điện thoại không hợp lệ"));
    opt("email", 200, (v) => (EMAIL_RE.test(v) ? null : "Email không hợp lệ"));
    opt("address", 300);
    opt("website", 200, (v) => {
      try {
        const url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
        return url.hostname.includes(".") ? null : "Website không hợp lệ";
      } catch {
        return "Website không hợp lệ";
      }
    });
    opt("description", 1000);
    if (b.logo !== undefined) {
      const v = b.logo === null || b.logo === "" ? null : typeof b.logo === "string" ? b.logo : "";
      if (v !== null && (v.length > LOGO_MAX || !LOGO_RE.test(v))) throw bad("Logo phải là ảnh PNG, JPG hoặc WebP, dung lượng nhỏ (tối đa ~300 KB)");
      sets.push("logo = :logo");
      vals.logo = v;
    }
    if (!sets.length) throw bad("Không có thông tin nào để cập nhật");
    // Bảng units chỉ phạm vi hệ thống được ghi (RLS): ghi đúng một dòng của đơn vị người đang đăng nhập.
    await runAsSystem(() => db.prepare(`UPDATE units SET ${sets.join(", ")}, updated_at = :t WHERE id = :id`).run(vals));
    return load(u.unitId);
  });
}
