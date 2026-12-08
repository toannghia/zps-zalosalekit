import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type DB = DatabaseSync;

// Mỗi phần tử là một migration; chỉ được THÊM vào cuối, không sửa migration cũ.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('admin','staff')),
    active        INTEGER NOT NULL DEFAULT 1,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at    INTEGER NOT NULL
  );

  -- Một tài khoản Zalo cá nhân đã liên kết vào hệ thống.
  CREATE TABLE zalo_accounts (
    id              INTEGER PRIMARY KEY,
    zalo_uid        TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    avatar          TEXT,
    phone           TEXT,
    credentials_enc TEXT,                  -- phiên Zalo, mã hoá AES-GCM
    status          TEXT NOT NULL DEFAULT 'disconnected'
                    CHECK (status IN ('connecting','connected','disconnected','expired')),
    enabled         INTEGER NOT NULL DEFAULT 1, -- 0 = admin tạm ngắt, không tự kết nối lại
    last_error      TEXT,
    linked_by       INTEGER REFERENCES users(id),
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );

  -- Lớp 1 + lớp 3 của phân quyền: nhân viên được dùng số Zalo nào, và làm gì trên số đó.
  CREATE TABLE staff_zalo_access (
    user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    zalo_account_id     INTEGER NOT NULL REFERENCES zalo_accounts(id) ON DELETE CASCADE,
    can_view_unassigned INTEGER NOT NULL DEFAULT 0, -- thấy hội thoại chưa có người phụ trách
    can_send            INTEGER NOT NULL DEFAULT 1,
    can_see_phone       INTEGER NOT NULL DEFAULT 0,
    can_assign          INTEGER NOT NULL DEFAULT 0, -- tự nhận khách / giao khách cho người khác
    PRIMARY KEY (user_id, zalo_account_id)
  );

  CREATE TABLE conversations (
    id                   INTEGER PRIMARY KEY,
    zalo_account_id      INTEGER NOT NULL REFERENCES zalo_accounts(id) ON DELETE CASCADE,
    thread_id            TEXT NOT NULL,
    thread_type          INTEGER NOT NULL CHECK (thread_type IN (0,1)), -- 0 = cá nhân, 1 = nhóm
    name                 TEXT NOT NULL,
    avatar               TEXT,
    nickname             TEXT,
    phone                TEXT,
    note                 TEXT,
    last_message_at      INTEGER,
    last_message_preview TEXT,
    last_message_dir     TEXT CHECK (last_message_dir IN ('in','out')),
    unread_count         INTEGER NOT NULL DEFAULT 0,
    created_at           INTEGER NOT NULL,
    UNIQUE (zalo_account_id, thread_id, thread_type)
  );
  CREATE INDEX idx_conv_account_last ON conversations(zalo_account_id, last_message_at DESC);

  -- Lớp 2 của phân quyền: người phụ trách hội thoại (tách riêng khỏi nhãn phân loại).
  CREATE TABLE conversation_assignees (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assigned_by     INTEGER REFERENCES users(id),
    assigned_at     INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, user_id)
  );
  CREATE INDEX idx_assignee_user ON conversation_assignees(user_id);

  CREATE TABLE assignment_log (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action          TEXT NOT NULL CHECK (action IN ('assign','unassign')),
    actor_id        INTEGER REFERENCES users(id),
    reason          TEXT,
    at              INTEGER NOT NULL
  );

  CREATE TABLE messages (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    zalo_msg_id     TEXT,
    direction       TEXT NOT NULL CHECK (direction IN ('in','out')),
    sender_uid      TEXT,
    sender_name     TEXT,
    sent_by_user_id INTEGER REFERENCES users(id), -- nhân viên đã gửi (audit trail)
    via             TEXT NOT NULL CHECK (via IN ('app','native')), -- gửi qua hệ thống hay từ app Zalo gốc
    msg_type        TEXT NOT NULL,
    text            TEXT,
    attachment_json TEXT,
    ts              INTEGER NOT NULL,
    UNIQUE (conversation_id, zalo_msg_id)
  );
  CREATE INDEX idx_msg_conv_ts ON messages(conversation_id, ts);

  CREATE TABLE banned_keywords (
    id              INTEGER PRIMARY KEY,
    pattern         TEXT NOT NULL,
    zalo_account_id INTEGER REFERENCES zalo_accounts(id) ON DELETE CASCADE, -- NULL = áp cho mọi số
    created_by      INTEGER REFERENCES users(id),
    created_at      INTEGER NOT NULL
  );

  CREATE TABLE blocked_send_log (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    keyword         TEXT NOT NULL,
    text            TEXT NOT NULL,
    at              INTEGER NOT NULL
  );
  `,
  // 2. Chăm sóc khách tự động (khách quay lại) — xem docs/phuong-an-cham-soc-tu-dong.md
  `
  CREATE TABLE services (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    recall_days INTEGER,                 -- NULL = không nhắc theo chu kỳ
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  INTEGER NOT NULL
  );

  -- Lần mua / làm dịch vụ của khách (gắn với hội thoại 1-1)
  CREATE TABLE purchases (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    service_id      INTEGER REFERENCES services(id) ON DELETE SET NULL,
    amount_vnd      INTEGER,
    performed_at    INTEGER NOT NULL,
    note            TEXT,
    source          TEXT NOT NULL CHECK (source IN ('manual','import','pos')),
    external_ref    TEXT,
    created_by      INTEGER REFERENCES users(id),
    created_at      INTEGER NOT NULL,
    UNIQUE (source, external_ref)
  );
  CREATE INDEX idx_purchase_conv ON purchases(conversation_id, performed_at DESC);

  ALTER TABLE conversations ADD COLUMN birth_date TEXT;          -- 'YYYY-MM-DD'
  ALTER TABLE conversations ADD COLUMN care_opt_out_at INTEGER;  -- khách từ chối nhận tin tự động
  ALTER TABLE conversations ADD COLUMN last_inbound_at INTEGER;  -- tin cuối do KHÁCH gửi
  UPDATE conversations SET last_inbound_at = (SELECT MAX(ts) FROM messages m WHERE m.conversation_id = conversations.id AND m.direction = 'in');

  CREATE TABLE care_rules (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('auto','campaign')),
    segment         TEXT NOT NULL,
    zalo_account_id INTEGER REFERENCES zalo_accounts(id) ON DELETE CASCADE, -- NULL = mọi số
    variants_json   TEXT NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 0,
    last_run_at     INTEGER,
    created_by      INTEGER REFERENCES users(id),
    created_at      INTEGER NOT NULL
  );

  CREATE TABLE care_sends (
    id              INTEGER PRIMARY KEY,
    rule_id         INTEGER NOT NULL REFERENCES care_rules(id) ON DELETE CASCADE,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL UNIQUE,
    segment         TEXT NOT NULL,
    text            TEXT NOT NULL,
    scheduled_at    INTEGER NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('queued','sent','skipped','failed','cancelled')),
    reason          TEXT,
    message_id      INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    sent_at         INTEGER,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );
  CREATE INDEX idx_care_due ON care_sends(status, scheduled_at);
  CREATE INDEX idx_care_conv ON care_sends(conversation_id, status);

  ALTER TABLE messages ADD COLUMN care_send_id INTEGER REFERENCES care_sends(id) ON DELETE SET NULL;

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // 3. Voucher (mã ưu đãi riêng cho từng khách)
  `
  CREATE TABLE vouchers (
    id              INTEGER PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('percent','amount')),
    value           INTEGER NOT NULL,
    min_spend_vnd   INTEGER NOT NULL DEFAULT 0,
    source          TEXT NOT NULL CHECK (source IN ('care','manual')),
    rule_id         INTEGER REFERENCES care_rules(id) ON DELETE SET NULL,
    care_send_id    INTEGER REFERENCES care_sends(id) ON DELETE SET NULL,
    note            TEXT,
    issued_by       INTEGER REFERENCES users(id),
    issued_at       INTEGER NOT NULL,
    expires_at      INTEGER NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('issued','redeemed','expired','void')),
    redeemed_at     INTEGER,
    redeemed_by     INTEGER REFERENCES users(id),
    bill_vnd        INTEGER,
    discount_vnd    INTEGER,
    void_reason     TEXT
  );
  CREATE INDEX idx_voucher_conv ON vouchers(conversation_id, status);
  CREATE INDEX idx_voucher_rule ON vouchers(rule_id, status);

  ALTER TABLE care_rules ADD COLUMN voucher_json TEXT;   -- {kind, value, validDays, minSpendVnd} hoặc NULL
  ALTER TABLE care_sends ADD COLUMN voucher_code TEXT;
  `,
  // 4. Giới thiệu bạn bè
  `
  ALTER TABLE conversations ADD COLUMN referral_code TEXT;
  CREATE UNIQUE INDEX idx_conv_referral_code ON conversations(referral_code) WHERE referral_code IS NOT NULL;

  CREATE TABLE referrals (
    id                       INTEGER PRIMARY KEY,
    referrer_conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    referred_conversation_id INTEGER NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
    code                     TEXT NOT NULL,
    status                   TEXT NOT NULL CHECK (status IN ('pending','rewarded')),
    welcome_voucher_code     TEXT,
    reward_voucher_code      TEXT,
    created_by               INTEGER REFERENCES users(id),
    created_at               INTEGER NOT NULL,
    rewarded_at              INTEGER
  );
  CREATE INDEX idx_referrals_referrer ON referrals(referrer_conversation_id, created_at);
  `,
  // 5. Chuỗi tin nhiều bước + gộp khách theo SĐT
  `
  ALTER TABLE care_rules ADD COLUMN steps_json TEXT;                       -- chuỗi: [{day, variants, voucher}] hoặc NULL
  ALTER TABLE care_rules ADD COLUMN stop_on_reply INTEGER NOT NULL DEFAULT 0; -- chuỗi: khách đã trả lời thì dừng các bước sau
  ALTER TABLE care_sends ADD COLUMN step INTEGER;                          -- bước thứ mấy của chuỗi (0-based)
  CREATE INDEX idx_conv_phone ON conversations(phone) WHERE phone IS NOT NULL;
  `,
  // 6. Quản lý nhóm Zalo
  `
  ALTER TABLE staff_zalo_access ADD COLUMN can_manage_groups INTEGER NOT NULL DEFAULT 0; -- thêm/xoá thành viên, cài đặt nhóm

  -- Bản lưu tạm thông tin nhóm (thành viên, cài đặt) để không gọi Zalo mỗi lần mở
  CREATE TABLE group_cache (
    conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    data_json       TEXT NOT NULL,
    invite_link     TEXT,
    fetched_at      INTEGER NOT NULL
  );

  -- Nhật ký thao tác nhóm (ai làm gì, kết quả)
  CREATE TABLE group_actions (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    zalo_account_id INTEGER NOT NULL REFERENCES zalo_accounts(id) ON DELETE CASCADE,
    actor_id        INTEGER REFERENCES users(id),
    action          TEXT NOT NULL,
    detail          TEXT,
    ok              INTEGER NOT NULL,
    error           TEXT,
    created_at      INTEGER NOT NULL
  );
  CREATE INDEX idx_group_actions_acc ON group_actions(zalo_account_id, created_at);
  CREATE INDEX idx_group_actions_conv ON group_actions(conversation_id, created_at);

  -- Gửi một tin / bình chọn / ghi chú vào nhiều nhóm
  CREATE TABLE group_broadcasts (
    id           INTEGER PRIMARY KEY,
    title        TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('text','poll','note')),
    payload_json TEXT NOT NULL,
    scheduled_at INTEGER NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('scheduled','sending','done','cancelled')),
    created_by   INTEGER NOT NULL REFERENCES users(id),
    created_at   INTEGER NOT NULL
  );
  CREATE TABLE group_broadcast_targets (
    id              INTEGER PRIMARY KEY,
    broadcast_id    INTEGER NOT NULL REFERENCES group_broadcasts(id) ON DELETE CASCADE,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    status          TEXT NOT NULL CHECK (status IN ('queued','sent','failed','cancelled')),
    error           TEXT,
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_at         INTEGER NOT NULL,
    sent_at         INTEGER,
    message_id      INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    UNIQUE (broadcast_id, conversation_id)
  );
  CREATE INDEX idx_gbt_due ON group_broadcast_targets(status, next_at);
  `,
  // 7. Quản lý & xác nhận mã ưu đãi
  `
  ALTER TABLE staff_zalo_access ADD COLUMN can_redeem_vouchers INTEGER NOT NULL DEFAULT 0; -- tra & xác nhận mã của mọi khách trên số Zalo này
  ALTER TABLE vouchers ADD COLUMN purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL; -- lần mua tạo ra khi xác nhận
  ALTER TABLE vouchers ADD COLUMN redeem_note TEXT;
  ALTER TABLE vouchers ADD COLUMN redeem_source TEXT;                       -- salekit | pos

  -- Lịch sử từng mã: cấp, xác nhận, hoàn tác, gia hạn, huỷ
  CREATE TABLE voucher_events (
    id          INTEGER PRIMARY KEY,
    voucher_id  INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
    action      TEXT NOT NULL,
    actor_id    INTEGER REFERENCES users(id),
    detail      TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_voucher_events ON voucher_events(voucher_id, id);
  CREATE INDEX idx_voucher_redeemed ON vouchers(redeemed_at) WHERE redeemed_at IS NOT NULL;
  `,
  // 8. Thời gian phản hồi khách & nhắc nhở nhân viên
  `
  ALTER TABLE conversations ADD COLUMN waiting_since INTEGER; -- khách đang chờ trả lời từ lúc nào (NULL = không chờ)

  -- Mỗi "lượt chờ": từ tin khách đầu tiên chưa được trả lời đến tin trả lời đầu tiên của shop
  CREATE TABLE reply_waits (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    zalo_account_id INTEGER NOT NULL REFERENCES zalo_accounts(id) ON DELETE CASCADE,
    started_at      INTEGER NOT NULL,
    last_in_at      INTEGER NOT NULL,
    in_count        INTEGER NOT NULL DEFAULT 1,
    status          TEXT NOT NULL CHECK (status IN ('open','answered','dismissed')),
    level           INTEGER NOT NULL DEFAULT 0,          -- 0 chưa nhắc, 1 đã nhắc người phụ trách, 2 đã báo quản lý, 9 tạo lúc khởi động (không nhắc)
    answered_at     INTEGER,
    answered_by     INTEGER REFERENCES users(id),        -- NULL + via 'native' = trả lời từ app Zalo trên điện thoại
    answered_via    TEXT,
    business_ms     INTEGER,                             -- thời gian chờ tính trong giờ làm việc
    owner_ids       TEXT,                                -- người phụ trách lúc trả lời/đóng (vd "3,5")
    dismissed_by    INTEGER REFERENCES users(id)
  );
  CREATE INDEX idx_wait_open ON reply_waits(status, conversation_id);
  CREATE INDEX idx_wait_started ON reply_waits(started_at);

  -- Nhắc nhở gửi tới từng nhân viên
  CREATE TABLE staff_alerts (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    wait_id         INTEGER REFERENCES reply_waits(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('warn','escalate')),
    created_at      INTEGER NOT NULL,
    read_at         INTEGER,
    resolved_at     INTEGER                              -- khách đã được trả lời
  );
  CREATE INDEX idx_alert_user ON staff_alerts(user_id, id);
  CREATE INDEX idx_alert_wait ON staff_alerts(wait_id);
  `,
  // 9: chương trình khuyến mãi – MÃ CHUNG (VD TET2027) dùng cho nhiều khách, có thời gian & giới hạn lượt
  `
  CREATE TABLE promotions (
    id               INTEGER PRIMARY KEY,
    name             TEXT NOT NULL,
    code             TEXT NOT NULL UNIQUE,
    kind             TEXT NOT NULL CHECK (kind IN ('percent','amount')),
    value            INTEGER NOT NULL,
    max_discount_vnd INTEGER,                            -- trần số tiền giảm (ưu đãi %)
    min_spend_vnd    INTEGER NOT NULL DEFAULT 0,
    starts_at        INTEGER NOT NULL,
    ends_at          INTEGER NOT NULL,
    max_uses         INTEGER,                            -- NULL = không giới hạn
    per_customer     INTEGER,                            -- NULL = không giới hạn
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
    note             TEXT,
    created_by       INTEGER REFERENCES users(id),
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );

  CREATE TABLE promotion_uses (
    id              INTEGER PRIMARY KEY,
    promotion_id    INTEGER NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    bill_vnd        INTEGER NOT NULL,
    discount_vnd    INTEGER NOT NULL,
    purchase_id     INTEGER REFERENCES purchases(id) ON DELETE SET NULL,
    note            TEXT,
    source          TEXT NOT NULL CHECK (source IN ('salekit','pos')),
    external_ref    TEXT,
    used_by         INTEGER REFERENCES users(id),
    used_at         INTEGER NOT NULL,
    reverted_at     INTEGER,
    reverted_by     INTEGER REFERENCES users(id),
    revert_reason   TEXT
  );
  CREATE INDEX idx_promo_use ON promotion_uses(promotion_id, used_at);
  CREATE INDEX idx_promo_use_conv ON promotion_uses(conversation_id);
  `,
  // 10: tin nhắn nhanh (gõ "/" như Zalo) và ghim hội thoại theo từng người
  `
  CREATE TABLE quick_replies (
    id          INTEGER PRIMARY KEY,
    shortcut    TEXT NOT NULL,                                     -- gõ /shortcut để chèn
    text        TEXT NOT NULL,
    owner_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,    -- NULL = dùng chung cả đội (admin quản lý)
    created_by  INTEGER REFERENCES users(id),
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_qr_owner ON quick_replies(owner_id);

  CREATE TABLE conversation_pins (
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    pinned_at       INTEGER NOT NULL,
    PRIMARY KEY (user_id, conversation_id)
  );
  `,
];

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

function migrate(db: DB) {
  const current = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Date.now();
