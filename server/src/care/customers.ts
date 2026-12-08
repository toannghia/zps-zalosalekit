/**
 * Gộp khách theo SĐT: cùng một người có thể nhắn với nhiều số Zalo của shop, nên có nhiều hội thoại 1-1.
 * Các hội thoại cùng SĐT được coi là MỘT khách khi chăm sóc tự động:
 *  - lần mua, ngày sinh, từ chối nhận tin, mã ưu đãi, giới thiệu: tính chung;
 *  - tin tự động chỉ gửi MỘT lần, qua hội thoại "chính" (hội thoại khách nhắn gần nhất);
 *  - tần suất, cooldown, "khách vừa chat": xét trên cả nhóm.
 * Hội thoại chưa có SĐT là khách riêng lẻ.
 */
import type { DB } from "../db.ts";

export const normPhone = (p: string | null | undefined) => (p ? p.replace(/\D/g, "").replace(/^84/, "0") : "");

export type GroupConv = { id: number; phone: string | null; lastInboundAt: number | null; lastMessageAt: number | null };

export type CustomerGroups = {
  /** Mọi hội thoại cùng khách (gồm chính nó), tăng dần theo id. */
  groupOf(id: number): number[];
  /** Mốc cố định của khách (id nhỏ nhất): dùng cho khoá chống gửi trùng. */
  anchorOf(id: number): number;
  /** Hội thoại dùng để nhắn khách: khách nhắn gần nhất, rồi tới tin cuối, rồi id nhỏ nhất. */
  primaryOf(id: number): number;
  /** Danh sách nhóm (mỗi nhóm 1 khách). */
  groups(): number[][];
};

/** Hàm thuần: chia hội thoại thành nhóm khách theo SĐT đã chuẩn hoá. */
export function groupConversations(convs: GroupConv[]): CustomerGroups {
  const byKey = new Map<string, GroupConv[]>();
  for (const c of convs) {
    const p = normPhone(c.phone);
    const key = p.length >= 9 ? `p${p}` : `c${c.id}`;
    const list = byKey.get(key) ?? [];
    list.push(c);
    byKey.set(key, list);
  }
  const groupIds = new Map<number, number[]>();
  const primary = new Map<number, number>();
  const all: number[][] = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => a.id - b.id);
    const ids = list.map((c) => c.id);
    const best = [...list].sort((a, b) => (b.lastInboundAt ?? 0) - (a.lastInboundAt ?? 0) || (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0) || a.id - b.id)[0]!;
    for (const id of ids) {
      groupIds.set(id, ids);
      primary.set(id, best.id);
    }
    all.push(ids);
  }
  return {
    groupOf: (id) => groupIds.get(id) ?? [id],
    anchorOf: (id) => (groupIds.get(id) ?? [id])[0]!,
    primaryOf: (id) => primary.get(id) ?? id,
    groups: () => all,
  };
}

export async function loadGroups(db: DB): Promise<CustomerGroups> {
  const rows = (await db
    .prepare("SELECT id, phone, last_inbound_at, last_message_at FROM conversations WHERE thread_type = 0")
    .all()) as { id: number; phone: string | null; last_inbound_at: number | null; last_message_at: number | null }[];
  return groupConversations(rows.map((r) => ({ id: r.id, phone: r.phone, lastInboundAt: r.last_inbound_at, lastMessageAt: r.last_message_at })));
}

/** Các hội thoại cùng khách với `id` (gọi lẻ, không cần nạp cả bảng nếu hội thoại chưa có SĐT). */
export async function groupIdsOf(db: DB, id: number): Promise<number[]> {
  const row = (await db.prepare("SELECT phone, thread_type FROM conversations WHERE id = ?").get(id)) as { phone: string | null; thread_type: number } | undefined;
  if (!row || row.thread_type !== 0 || normPhone(row.phone).length < 9) return [id];
  return (await loadGroups(db)).groupOf(id);
}

/** "?, ?, ?" cho câu lệnh IN (...). */
export const inList = (ids: number[]) => ids.map(() => "?").join(", ");
