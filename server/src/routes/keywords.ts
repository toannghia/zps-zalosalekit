import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { DB } from "../db.ts";
import { now } from "../db.ts";
import { bad, body, intParam, requirePerm, str } from "../http.ts";

/** Chuẩn hoá để so khớp: thường hoá, bỏ dấu, gộp khoảng trắng. "Chuyển Khoản" ~ "chuyen  khoan". */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

/** Trả về từ khoá cấm đầu tiên xuất hiện trong tin nhắn (áp cho số Zalo này hoặc mọi số), hoặc null. */
export async function findBannedKeyword(db: DB, zaloAccountId: number, text: string): Promise<string | null> {
  const rows = (await db
    .prepare("SELECT pattern FROM banned_keywords WHERE zalo_account_id IS NULL OR zalo_account_id = ?")
    .all(zaloAccountId)) as { pattern: string }[];
  const t = normalize(text);
  for (const r of rows) {
    const p = normalize(r.pattern);
    if (p && t.includes(p)) return r.pattern;
  }
  return null;
}

export async function keywordRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  app.get("/keywords", async (req) => {
    const u = requirePerm(req, "KEYWORD_MANAGE");
    return (
      (await db
        .prepare(
          `SELECT k.id, k.pattern, k.zalo_account_id, z.display_name AS account_name, k.created_at
           FROM banned_keywords k LEFT JOIN zalo_accounts z ON z.id = k.zalo_account_id WHERE k.unit_id = ? ORDER BY k.created_at DESC`,
        )
        .all(u.unitId)) as { id: number; pattern: string; zalo_account_id: number | null; account_name: string | null; created_at: number }[]
    ).map((k) => ({ id: k.id, pattern: k.pattern, zaloAccountId: k.zalo_account_id, accountName: k.account_name, createdAt: k.created_at }));
  });

  /** Thêm nhiều từ khoá cùng lúc: mỗi dòng một từ. */
  app.post("/keywords", async (req) => {
    const u = requirePerm(req, "KEYWORD_MANAGE");
    const b = body(req);
    const lines = str(b, "patterns", { max: 10_000 })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!lines.length) throw bad("Chưa nhập từ khoá nào");
    const acc = b.zaloAccountId === undefined || b.zaloAccountId === null ? null : intParam(b.zaloAccountId, "zaloAccountId");
    if (acc !== null && !(await db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(acc, u.unitId))) throw bad("Không có số Zalo này");
    const ins = db.prepare("INSERT INTO banned_keywords (pattern, zalo_account_id, created_by, created_at) VALUES (?, ?, ?, ?)");
    for (const p of lines) await ins.run(p.slice(0, 200), acc, u.id, now());
    return { added: lines.length };
  });

  app.delete("/keywords/:id", async (req) => {
    const u = requirePerm(req, "KEYWORD_MANAGE");
    await db.prepare("DELETE FROM banned_keywords WHERE id = ? AND unit_id = ?").run(intParam((req.params as { id: string }).id), u.unitId);
    return { ok: true };
  });

  app.get("/keywords/violations", async (req) => {
    const u = requirePerm(req, "KEYWORD_MANAGE");
    return await db
      .prepare(
        `SELECT b.id, b.keyword, b.text, b.at, COALESCE(u.display_name, 'Người đã chuyển cơ sở') AS user_name, c.name AS conversation_name, b.conversation_id AS conversation_id
         FROM blocked_send_log b LEFT JOIN users u ON u.id = b.user_id JOIN conversations c ON c.id = b.conversation_id
         WHERE b.unit_id = ? ORDER BY b.at DESC LIMIT 200`,
      )
      .all(u.unitId);

  });
}
