import { zaloEmoji } from "./zalo/emoticons.ts";
import type { DB } from "./db.ts";
import { conversationPerms, maskPhone, maskPhones, type ConversationPerms, type Viewer } from "./permissions.ts";

export type ConversationRow = {
  id: number;
  zalo_account_id: number;
  thread_id: string;
  thread_type: number;
  name: string;
  avatar: string | null;
  nickname: string | null;
  phone: string | null;
  note: string | null;
  last_message_at: number | null;
  last_message_preview: string | null;
  last_message_dir: "in" | "out" | null;
  unread_count: number;
  birth_date?: string | null;
  care_opt_out_at?: number | null;
  waiting_since?: number | null;
  label?: string | null;
  ai_mode?: "off" | "on";
  ai_changed_at?: number | null;
  ai_handoff_reason?: string | null;
  account_name?: string;
};

export type MessageRow = {
  id: number;
  conversation_id: number;
  zalo_msg_id: string | null;
  direction: "in" | "out";
  sender_uid: string | null;
  sender_name: string | null;
  sent_by_user_id: number | null;
  sent_by_name?: string | null;
  via: "app" | "native";
  msg_type: string;
  text: string | null;
  attachment_json: string | null;
  ts: number;
  care_send_id?: number | null;
  sent_by_ai?: number;
  /** Cảm xúc đã thả vào tin (từ REACTIONS_SUBSELECT). */
  reactions?: ReactionRow[] | null;
};

export type ReactionRow = { icon: string; count: number; name: string | null; self: number; ts: number };

/** Cảm xúc của một tin: mỗi người thả, mỗi loại một dòng; `self` = chính số Zalo của shop thả. */
export function reactionsView(rows: ReactionRow[] | null | undefined, canSeePhone: boolean) {
  return (rows ?? []).map((r) => ({
    icon: r.icon,
    count: Number(r.count),
    name: r.name && (canSeePhone ? r.name : maskPhones(r.name)),
    self: !!r.self,
  }));
}

const REACTIONS_SUBSELECT = `(SELECT json_agg(json_build_object('icon', r.icon, 'count', r.count, 'name', r.reactor_name, 'self', r.is_self, 'ts', r.ts) ORDER BY r.ts)
  FROM message_reactions r WHERE r.message_id = m.id) AS reactions`;

/** Cảm xúc của một tin, đọc riêng (để đẩy realtime khi có người thả). */
export async function loadReactions(db: DB, messageId: number) {
  const r = (await db.prepare(`SELECT ${REACTIONS_SUBSELECT} FROM messages m WHERE m.id = ?`).get(messageId)) as { reactions: ReactionRow[] | null } | undefined;
  return r?.reactions ?? [];
}

export async function assigneesOf(db: DB, conversationId: number) {
  return (await db
    .prepare(
      `SELECT u.id, u.display_name AS name FROM conversation_assignees a JOIN users u ON u.id = a.user_id
       WHERE a.conversation_id = ? ORDER BY a.assigned_at`,
    )
    .all(conversationId)) as { id: number; name: string }[];
}

export async function conversationView(db: DB, row: ConversationRow, perms: ConversationPerms) {
  const seePhone = perms.canSeePhone;
  const accountName =
    row.account_name ??
    (((await db.prepare("SELECT display_name FROM zalo_accounts WHERE id = ?").get(row.zalo_account_id)) as { display_name: string } | undefined)
      ?.display_name ?? "");
  return {
    id: row.id,
    zaloAccountId: row.zalo_account_id,
    accountName,
    threadType: row.thread_type === 1 ? "group" : "user",
    name: seePhone ? row.name : maskPhones(row.name),
    nickname: row.nickname && (seePhone ? row.nickname : maskPhones(row.nickname)),
    avatar: row.avatar,
    phone: seePhone ? row.phone : maskPhone(row.phone),
    note: row.note && (seePhone ? row.note : maskPhones(row.note)),
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview && zaloEmoji(seePhone ? row.last_message_preview : maskPhones(row.last_message_preview)),
    lastMessageDir: row.last_message_dir,
    unreadCount: row.unread_count,
    birthDate: row.birth_date ?? null,
    careOptOut: !!row.care_opt_out_at,
    waitingSince: row.waiting_since ?? null,
    label: row.label ?? null,
    /** Trợ lý AI đang giữ hội thoại (tự trả lời khách) hay nhân viên giữ; lý do AI trả quyền lần gần nhất. */
    ai: { mode: row.ai_mode ?? "off", changedAt: row.ai_changed_at ?? null, handoffReason: row.ai_handoff_reason ?? null },
    assignees: await assigneesOf(db, row.id),
    perms: { canSend: perms.canSend, canAssign: perms.canAssign, canSeePhone: perms.canSeePhone, canManageGroup: perms.canManageGroup, isAssignee: perms.isAssignee },
  };
}

export function messageView(row: MessageRow, canSeePhone: boolean) {
  let attachment: unknown = null;
  if (row.attachment_json) {
    try {
      attachment = JSON.parse(row.attachment_json);
    } catch {
      attachment = null;
    }
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    direction: row.direction,
    senderName: row.sender_name,
    // Tin của số Zalo chuyển từ đơn vị khác: người gửi không còn trong đơn vị, vẫn hiện tên đã lưu.
    sentBy: row.sent_by_user_id
      ? { id: row.sent_by_user_id, name: row.sent_by_name ?? null }
      : row.via === "app" && row.direction === "out" && row.sender_name
        ? { id: 0, name: row.sender_name }
        : null,
    via: row.via,
    auto: !!row.care_send_id,
    /** Tin do trợ lý AI trả lời khách */
    ai: !!row.sent_by_ai,
    msgType: row.msg_type,
    text: row.text && (canSeePhone ? row.text : maskPhones(row.text)),
    attachment,
    ts: row.ts,
    reactions: reactionsView(row.reactions, canSeePhone),
  };
}

export const MESSAGE_SELECT = `SELECT m.*, u.display_name AS sent_by_name, ${REACTIONS_SUBSELECT} FROM messages m LEFT JOIN users u ON u.id = m.sent_by_user_id`;

export async function loadConversationFor(db: DB, viewer: Viewer, conversationId: number) {
  const perms = await conversationPerms(db, viewer, conversationId);
  if (!perms.visible) return null;
  const row = (await db
    .prepare(
      `SELECT c.*, z.display_name AS account_name FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id WHERE c.id = ? AND c.unit_id = ?`,
    )
    .get(conversationId, viewer.unitId)) as ConversationRow | undefined;
  if (!row) return null;
  return { row, perms, view: await conversationView(db, row, perms) };
}
