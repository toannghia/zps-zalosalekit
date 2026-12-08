import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now } from "../db.ts";
import { bad, body, forbidden, intParam, me, notFound, str } from "../http.ts";

/**
 * Tin nhắn nhanh (như Zalo): gõ "/" trong ô soạn tin để chèn câu trả lời mẫu.
 *  - Tin dùng chung (owner_id NULL): cả đội thấy, chỉ admin thêm/sửa/xoá.
 *  - Tin riêng: chỉ người tạo thấy và quản lý.
 */
type Row = { id: number; shortcut: string; text: string; owner_id: number | null; updated_at: number };
const view = (r: Row) => ({ id: r.id, shortcut: r.shortcut, text: r.text, shared: r.owner_id === null, updatedAt: r.updated_at });

export async function quickReplyRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  const input = (b: Record<string, unknown>) => {
    const shortcut = str(b, "shortcut", { max: 30 })
      .trim()
      .replace(/^\/+/, "")
      .toLowerCase()
      .replace(/\s+/g, "-");
    if (!/^[\p{L}\p{N}_-]{1,30}$/u.test(shortcut)) throw bad("Phím tắt chỉ gồm chữ, số, gạch ngang (VD bang-gia)");
    const text = str(b, "text", { max: 4000 }).trim();
    if (!text) throw bad("Nội dung không được trống");
    return { shortcut, text };
  };

  const own = async (req: Parameters<typeof me>[0], id: number) => {
    const u = me(req);
    const r = (await db.prepare("SELECT * FROM quick_replies WHERE id = ?").get(id)) as Row | undefined;
    if (!r || (r.owner_id !== null && r.owner_id !== u.id)) throw notFound("Không tìm thấy tin nhắn nhanh");
    if (r.owner_id === null && u.role !== "admin") throw forbidden("Chỉ quản trị viên sửa được tin nhắn nhanh dùng chung");
    return { u, r };
  };

  app.get("/quick-replies", async (req) => {
    const u = me(req);
    return ((await db.prepare("SELECT * FROM quick_replies WHERE owner_id IS NULL OR owner_id = ? ORDER BY shortcut").all(u.id)) as Row[]).map(view);
  });

  app.post("/quick-replies", async (req) => {
    const u = me(req);
    const b = body(req);
    const { shortcut, text } = input(b);
    const shared = b.shared === true;
    if (shared && u.role !== "admin") throw forbidden("Chỉ quản trị viên tạo được tin nhắn nhanh dùng chung");
    const owner = shared ? null : u.id;
    if (await db.prepare("SELECT 1 FROM quick_replies WHERE shortcut = ? AND owner_id IS NOT DISTINCT FROM ?::bigint").get(shortcut, owner)) throw bad(`Phím tắt /${shortcut} đã có`);
    const t = now();
    return view(
      (await db
        .prepare("INSERT INTO quick_replies (shortcut, text, owner_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *")
        .get(shortcut, text, owner, u.id, t, t)) as Row,
    );
  });

  app.put("/quick-replies/:id", async (req) => {
    const { r } = await own(req, intParam((req.params as { id: string }).id));
    const { shortcut, text } = input(body(req));
    if (await db.prepare("SELECT 1 FROM quick_replies WHERE shortcut = ? AND owner_id IS NOT DISTINCT FROM ?::bigint AND id <> ?").get(shortcut, r.owner_id, r.id))
      throw bad(`Phím tắt /${shortcut} đã có`);
    return view((await db.prepare("UPDATE quick_replies SET shortcut = ?, text = ?, updated_at = ? WHERE id = ? RETURNING *").get(shortcut, text, now(), r.id)) as Row);
  });

  app.delete("/quick-replies/:id", async (req) => {
    const { r } = await own(req, intParam((req.params as { id: string }).id));
    await db.prepare("DELETE FROM quick_replies WHERE id = ?").run(r.id);
    return { ok: true };
  });
}
