import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppDeps } from "../app.ts";
import { GroupError, type BroadcastPayload, type GroupService } from "../groups/service.ts";
import { HttpError, bad, body, bool, forbidden, intParam, me, notFound, requirePerm, str } from "../http.ts";
import { visibilitySql } from "../permissions.ts";
import { loadConversationFor } from "../views.ts";

/**
 * Quản lý nhóm Zalo.
 *  - Xem nhóm: ai thấy hội thoại nhóm thì xem được thành viên.
 *  - Thao tác (thêm/xoá/duyệt thành viên, phó nhóm, cài đặt, link mời): admin, hoặc nhân viên có quyền
 *    "quản lý nhóm" trên số Zalo đó và đang thấy nhóm.
 *  - Đồng bộ danh sách nhóm, tạo nhóm, gửi vào nhiều nhóm, giới hạn, nhật ký toàn bộ: chỉ admin.
 */
export async function groupRoutes(app: FastifyInstance, deps: AppDeps & { groups: GroupService }) {
  const { db, groups } = deps;

  const wrap = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GroupError) throw new HttpError(e.status, e.message);
      throw e;
    }
  };

  const seeGroup = async (req: FastifyRequest) => {
    const id = intParam((req.params as { id: string }).id);
    const loaded = await loadConversationFor(db, me(req), id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    if (loaded.row.thread_type !== 1) throw bad("Hội thoại này không phải nhóm");
    return { id, ...loaded };
  };
  const manageGroup = async (req: FastifyRequest) => {
    const g = await seeGroup(req);
    if (!g.perms.canManageGroup) throw forbidden("Bạn chưa được cấp quyền quản lý nhóm trên số Zalo này");
    return { ...g, u: me(req) };
  };
  const uidParam = (req: FastifyRequest) => {
    const uid = (req.params as { uid: string }).uid;
    if (!uid || uid.length > 64) throw bad("Thành viên không hợp lệ");
    return uid;
  };

  // ----- Một nhóm -----
  app.get("/conversations/:id/group", async (req) => {
    const g = await seeGroup(req);
    const info = await wrap(() => groups.details(g.id, (req.query as { refresh?: string }).refresh === "1"));
    return { ...info, canManage: g.perms.canManageGroup };
  });

  app.post("/conversations/:id/group/members", async (req) => {
    const g = await manageGroup(req);
    const b = body(req);
    return wrap(() => groups.addMembers(g.id, g.u.id, { uids: b.uids, phones: b.phones, conversationIds: b.conversationIds }));
  });

  app.delete("/conversations/:id/group/members/:uid", async (req) => {
    const g = await manageGroup(req);
    return wrap(() => groups.removeMember(g.id, g.u.id, uidParam(req)));
  });

  app.post("/conversations/:id/group/members/:uid/block", async (req) => {
    const g = await manageGroup(req);
    await wrap(() => groups.blockMember(g.id, g.u.id, uidParam(req)));
    return { ok: true };
  });

  app.post("/conversations/:id/group/members/:uid/deputy", async (req) => {
    const g = await manageGroup(req);
    await wrap(() => groups.setDeputy(g.id, g.u.id, uidParam(req), bool(body(req), "on", true)));
    return { ok: true };
  });

  app.get("/conversations/:id/group/pending", async (req) => {
    const g = await manageGroup(req);
    return wrap(() => groups.pending(g.id));
  });

  app.post("/conversations/:id/group/pending", async (req) => {
    const g = await manageGroup(req);
    const b = body(req);
    const uids = Array.isArray(b.uids) ? b.uids.filter((x): x is string => typeof x === "string" && x.length <= 64) : [];
    return wrap(() => groups.review(g.id, g.u.id, uids, b.approve !== false));
  });

  app.put("/conversations/:id/group/name", async (req) => {
    const g = await manageGroup(req);
    await wrap(() => groups.rename(g.id, g.u.id, str(body(req), "name", { max: 100 })));
    return { ok: true };
  });

  app.put("/conversations/:id/group/settings", async (req) => {
    const g = await manageGroup(req);
    return wrap(() => groups.updateSettings(g.id, g.u.id, body(req)));
  });

  app.post("/conversations/:id/group/link", async (req) => {
    const g = await manageGroup(req);
    return wrap(() => groups.setInviteLink(g.id, g.u.id, bool(body(req), "enable", true)));
  });

  app.get("/conversations/:id/group/actions", async (req) => {
    const g = await seeGroup(req);
    return await groups.actions({ conversationId: g.id, limit: 50 });
  });

  // ----- Danh sách nhóm -----
  /** Các nhóm người xem thấy được (admin: tất cả). */
  app.get("/groups", async (req) => {
    const u = me(req);
    const q = req.query as { accountId?: string };
    const acc = q.accountId ? intParam(q.accountId, "accountId") : null;
    const ids = (
      (await db
        .prepare(
          `SELECT c.id FROM conversations c WHERE c.unit_id = :unit AND c.thread_type = 1 ${acc ? "AND c.zalo_account_id = :acc" : ""} AND ${visibilitySql(u)}`,
        )
        .all({ unit: u.unitId, uid: u.id, ...(acc ? { acc } : {}) })) as { id: number }[]
    ).map((r) => r.id);
    return await groups.list(ids);
  });

  app.post("/zalo-accounts/:id/groups/sync", async (req) => {
    const u = requirePerm(req, "GROUP_MANAGE");
    const accountId = intParam((req.params as { id: string }).id);
    if (!(await db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(accountId, u.unitId))) throw notFound("Không tìm thấy số Zalo");
    return wrap(() => groups.sync(accountId, u.id));
  });

  app.post("/groups", async (req) => {
    const u = requirePerm(req, "GROUP_MANAGE");
    const b = body(req);
    const accountId = intParam(b.zaloAccountId, "zaloAccountId");
    if (!(await db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(accountId, u.unitId))) throw bad("Số Zalo không tồn tại");
    const name = str(b, "name", { max: 100 });
    return wrap(() => groups.createGroup(accountId, u.id, name, { uids: b.uids, phones: b.phones, conversationIds: b.conversationIds }));
  });

  app.get("/groups/limits", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    return await groups.limits();
  });

  app.put("/groups/limits", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    return wrap(() => groups.saveLimits(body(req)));
  });

  app.get("/group-actions", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    const q = req.query as { accountId?: string };
    return await groups.actions({ accountId: q.accountId ? intParam(q.accountId, "accountId") : undefined, limit: 300 });
  });

  // ----- Gửi vào nhiều nhóm -----
  app.get("/group-broadcasts", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    return await groups.broadcasts();
  });

  app.get("/group-broadcasts/:id", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    const b = await groups.broadcast(intParam((req.params as { id: string }).id));
    if (!b) throw notFound();
    return b;
  });

  app.post("/group-broadcasts", async (req) => {
    const u = requirePerm(req, "GROUP_MANAGE");
    const b = body(req);
    const title = str(b, "title", { max: 200 });
    const payload = payloadFrom(b);
    const ids = Array.isArray(b.conversationIds) ? b.conversationIds.map((x) => intParam(x, "conversationIds")) : [];
    const scheduledAt = b.scheduledAt === undefined || b.scheduledAt === null || b.scheduledAt === "" ? null : Number(b.scheduledAt);
    if (scheduledAt !== null && !Number.isFinite(scheduledAt)) throw bad("Thời điểm gửi không hợp lệ");
    const r = await wrap(() => groups.createBroadcast(u.id, { title, payload, conversationIds: ids, scheduledAt }));
    void groups.drain().catch((e) => console.error("[groups]", e));
    return r;
  });

  app.post("/group-broadcasts/:id/cancel", async (req) => {
    requirePerm(req, "GROUP_MANAGE");
    return wrap(() => groups.cancelBroadcast(intParam((req.params as { id: string }).id)));
  });
}

function payloadFrom(b: Record<string, unknown>): BroadcastPayload {
  if (b.kind === "text") return { kind: "text", text: str(b, "text", { max: 2000 }) };
  if (b.kind === "note") return { kind: "note", title: str(b, "noteTitle", { max: 1000 }), pin: b.pin !== false };
  if (b.kind === "poll") {
    const question = str(b, "question", { max: 200 });
    const options = Array.isArray(b.options) ? b.options.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean) : [];
    if (options.length < 2 || options.length > 10) throw bad("Bình chọn cần 2–10 phương án");
    if (options.some((x) => x.length > 100)) throw bad("Mỗi phương án tối đa 100 ký tự");
    const expiresAt = b.expiresAt === undefined || b.expiresAt === null || b.expiresAt === "" ? null : Number(b.expiresAt);
    if (expiresAt !== null && !Number.isFinite(expiresAt)) throw bad("Hạn bình chọn không hợp lệ");
    return { kind: "poll", question, options, allowMultiChoices: b.allowMultiChoices === true, expiresAt };
  }
  throw bad('"kind" phải là text, poll hoặc note');
}
