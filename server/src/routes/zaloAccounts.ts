import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { HttpError, intParam, me, notFound, requirePerm } from "../http.ts";

type AccountRow = {
  id: number;
  zalo_uid: string;
  display_name: string;
  avatar: string | null;
  phone: string | null;
  status: string;
  enabled: number;
  last_error: string | null;
  credentials_enc: string | null;
  created_at: number;
  updated_at: number;
};

export async function zaloAccountRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;

  const adminView = async (a: AccountRow) => ({
    id: a.id,
    zaloUid: a.zalo_uid,
    displayName: a.display_name,
    avatar: a.avatar,
    phone: a.phone,
    status: a.status,
    enabled: !!a.enabled,
    hasSession: !!a.credentials_enc,
    lastError: a.last_error,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
    staffCount: ((await db.prepare("SELECT COUNT(*) AS n FROM staff_zalo_access WHERE zalo_account_id = ?").get(a.id)) as { n: number }).n,
    conversationCount: ((await db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE zalo_account_id = ?").get(a.id)) as { n: number }).n,
  });

  const getAccount = async (unitId: number, id: number) => {
    const a = (await db.prepare("SELECT * FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(id, unitId)) as AccountRow | undefined;
    if (!a) throw notFound("Không tìm thấy số Zalo");
    return a;
  };

  /** Admin: mọi số Zalo. Nhân viên: chỉ các số được cấp, kèm quyền của mình trên từng số. */
  app.get("/zalo-accounts", async (req) => {
    const u = me(req);
    if (u.role === "admin") {
      return Promise.all(((await db.prepare("SELECT * FROM zalo_accounts WHERE unit_id = ? ORDER BY display_name").all(u.unitId)) as AccountRow[]).map(adminView));
    }
    const rows = (await db
      .prepare(
        `SELECT z.id, z.display_name, z.avatar, z.status, s.can_view_unassigned, s.can_send, s.can_see_phone, s.can_assign, s.can_manage_groups, s.can_redeem_vouchers
         FROM staff_zalo_access s JOIN zalo_accounts z ON z.id = s.zalo_account_id WHERE s.user_id = ? ORDER BY z.display_name`,
      )
      .all(u.id)) as {
      id: number;
      display_name: string;
      avatar: string | null;
      status: string;
      can_view_unassigned: number;
      can_send: number;
      can_see_phone: number;
      can_assign: number;
      can_manage_groups: number;
      can_redeem_vouchers: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      avatar: r.avatar,
      status: r.status,
      access: {
        canViewUnassigned: !!r.can_view_unassigned,
        canSend: !!r.can_send,
        canSeePhone: !!r.can_see_phone,
        canAssign: !!r.can_assign,
        canManageGroups: !!r.can_manage_groups,
        canRedeemVouchers: !!r.can_redeem_vouchers,
      },
    }));
  });

  // ----- Liên kết bằng QR -----
  app.post("/zalo-accounts/link", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    return manager.startLink(u.id);
  });

  app.get("/zalo-accounts/link/:linkId", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    const v = manager.getLink((req.params as { linkId: string }).linkId, u.id);
    if (!v) throw notFound("Phiên liên kết không tồn tại hoặc đã hết hạn");
    return v;
  });

  app.delete("/zalo-accounts/link/:linkId", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    manager.cancelLink((req.params as { linkId: string }).linkId, u.id);
    return { ok: true };
  });

  // ----- Vòng đời -----
  app.post("/zalo-accounts/:id/reconnect", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    await getAccount(u.unitId, id);
    try {
      await manager.reconnect(id);
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : "Không kết nối lại được");
    }
    return adminView(await getAccount(u.unitId, id));
  });

  /** Đồng bộ tin bị lỡ: xin Zalo gửi lại tin tới trong lúc SaleKit không nghe được (tối đa 48 giờ). */
  app.post("/zalo-accounts/:id/sync-missed", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const acc = await getAccount(u.unitId, id);
    if (acc.status !== "connected" || !manager.syncMissed(id)) {
      throw new HttpError(409, "Số Zalo chưa kết nối. Hãy kết nối lại (hoặc liên kết lại bằng QR) trước: khi nối xong hệ thống tự lấy lại tin bị lỡ.");
    }
    return { ok: true };
  });

  app.post("/zalo-accounts/:id/disconnect", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    await getAccount(u.unitId, id);
    await manager.disconnect(id);
    return adminView(await getAccount(u.unitId, id));
  });

  /** Gỡ liên kết: xoá phiên đăng nhập Zalo khỏi máy chủ, giữ lại lịch sử hội thoại. */
  app.post("/zalo-accounts/:id/unlink", async (req) => {
    const u = requirePerm(req, "ZALO_ACCOUNT_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    await getAccount(u.unitId, id);
    await manager.unlink(id);
    return adminView(await getAccount(u.unitId, id));
  });

}
