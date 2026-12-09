import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { API, Credentials } from "zca-js";
import { ZcaSession } from "../src/zalo/zcaDriver.ts";
import type { IncomingMessage, SessionStatusEvent } from "../src/zalo/types.ts";

/** Listener giả của zca-js: đủ các trường ZcaSession dùng. */
class FakeListener extends EventEmitter {
  starts = 0;
  oldRequests: number[] = [];
  retryCount: Record<string, { count: number }> = { "1006": { count: 5 }, "1000": { count: 3 } };
  ws: (EventEmitter & { terminate: () => void }) | null = null;
  start() {
    if (this.ws) throw new Error("Already started");
    this.starts++;
    const ws = Object.assign(new EventEmitter(), {
      terminate: () => {
        this.ws = null;
        this.emit("disconnected", 1006, "");
        this.emit("closed", 1006, "");
      },
    });
    this.ws = ws;
  }
  stop() {
    this.ws = null;
  }
  oldLastIds: (string | null)[] = [];
  requestOldMessages(type: number, lastId: string | null = null) {
    this.oldRequests.push(type);
    this.oldLastIds.push(lastId);
  }
  /** Zalo đóng kết nối và thư viện đã hết lượt tự nối lại. */
  dropForGood(code = 1006) {
    this.ws = null;
    this.emit("disconnected", code, "");
    this.emit("closed", code, "");
  }
}

const userMsg = (id: string, ts: number, text: string) => ({
  type: 0,
  threadId: "u-khach",
  isSelf: false,
  data: { msgId: id, uidFrom: "u-khach", dName: "Khách", ts: String(ts), msgType: "webchat", content: text },
});

describe("Zalo thật (zca): tự kết nối lại khi mất kết nối nhận tin, lấy lại tin bị lỡ", () => {
  let l: FakeListener;
  let s: ZcaSession;
  let statuses: string[];
  let msgs: IncomingMessage[];

  const make = (catchUp: boolean) => {
    l = new FakeListener();
    const api = { listener: l } as unknown as API;
    s = new ZcaSession(api, { cookie: [], imei: "x", userAgent: "x" } as unknown as Credentials, { uid: "me", name: "Shop", avatar: null, phone: null }, { catchUp });
    statuses = [];
    msgs = [];
    s.on("status", (e: SessionStatusEvent) => statuses.push(e.status));
    s.on("message", (m) => msgs.push(m));
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
  });
  afterEach(() => {
    s?.stop();
    mock.timers.reset();
  });

  it("thư viện bỏ cuộc → SaleKit tự nối lại (giãn dần), đặt lại bộ đếm, xin lại tin bị lỡ", () => {
    make(false);
    s.start();
    l.emit("connected");
    assert.deepEqual(statuses, ["connected"]);
    assert.deepEqual(l.oldRequests, [], "lần đầu của phiên mới liên kết: không xin tin cũ");

    l.dropForGood();
    assert.equal(statuses.at(-1), "disconnected");
    mock.timers.tick(2_999);
    assert.equal(l.starts, 1);
    mock.timers.tick(1);
    assert.equal(l.starts, 2, "nối lại sau 3 giây");

    // Lần nối lại này cũng hỏng → lần sau chờ lâu hơn (10 giây)
    l.dropForGood();
    mock.timers.tick(9_999);
    assert.equal(l.starts, 2);
    mock.timers.tick(1);
    assert.equal(l.starts, 3);

    l.emit("connected");
    assert.equal(statuses.at(-1), "connected");
    assert.ok(Object.values(l.retryCount).every((r) => r.count === 0), "bộ đếm tự nối lại của thư viện được đặt lại");
    assert.deepEqual(l.oldRequests, [0, 1], "xin lại tin cũ của cá nhân và nhóm");

    // Tin cũ: chỉ lấy trong 48 giờ, theo thứ tự thời gian
    const now = Date.now();
    l.emit("old_messages", [userMsg("m2", now - 60_000, "hai"), userMsg("m0", now - 3 * 24 * 3600_000, "quá cũ"), userMsg("m1", now - 120_000, "một")], 0);
    assert.deepEqual(
      msgs.map((m) => m.text),
      ["một", "hai"],
    );

    // Sau khi nối lại thành công, lần mất kết nối tiếp theo lại chờ từ 3 giây
    l.dropForGood();
    mock.timers.tick(3_000);
    assert.equal(l.starts, 4);
  });

  it("bị Zalo đá phiên (đăng nhập nơi khác) → báo hết hạn, không tự nối lại", () => {
    make(false);
    s.start();
    l.emit("connected");
    l.dropForGood(3000); // CloseReason.DuplicateConnection
    assert.equal(statuses.at(-1), "expired");
    mock.timers.tick(200_000);
    assert.equal(l.starts, 1);
  });

  it("phiên khôi phục sau khi máy chủ khởi động lại: xin lại tin bị lỡ ngay lần kết nối đầu", () => {
    make(true);
    s.start();
    l.emit("connected");
    assert.deepEqual(l.oldRequests, [0, 1]);
  });

  it("tin bị lỡ nhiều: xin tiếp nhiều đợt từ tin cũ nhất, dừng khi hết hoặc quá 48 giờ", () => {
    make(true);
    s.start();
    l.emit("connected");
    assert.deepEqual(l.oldLastIds, [null, null]);
    const now = Date.now();
    const page = (from: number) => Array.from({ length: 10 }, (_, i) => userMsg(`m${from + i}`, now - (from + i) * 60_000, `t${from + i}`));
    // Đợt đầy, tin cũ nhất (m9) vẫn trong 48 giờ → xin tiếp từ m9
    l.emit("old_messages", page(0), 0);
    assert.deepEqual(l.oldLastIds.slice(2), ["m9"]);
    // Zalo trả lại đúng đợt cũ (không phân trang) → không xin lặp
    l.emit("old_messages", page(0), 0);
    assert.equal(l.oldLastIds.length, 3);
    // Đợt thiếu (ít hơn 10 tin) → hết tin lỡ
    l.emit("old_messages", page(0).slice(0, 4), 1);
    assert.equal(l.oldLastIds.length, 3);
    // Nút "Đồng bộ tin bị lỡ" xin lại từ đầu
    s.requestMissed();
    assert.deepEqual(l.oldLastIds.slice(3), [null, null]);
    // Tối đa 6 đợt mỗi loại
    for (let i = 1; i <= 10; i++) l.emit("old_messages", page(i * 10), 0);
    assert.equal(l.oldLastIds.length, 5 + 5);
    // Tin cũ nhất đã quá 48 giờ → không xin tiếp
    s.requestMissed();
    const n = l.oldLastIds.length;
    l.emit("old_messages", [...page(0).slice(0, 9), userMsg("old", now - 3 * 24 * 3600_000, "cũ")], 0);
    assert.equal(l.oldLastIds.length, n);
  });

  it("kết nối treo (10 phút không nhận gói tin nào) → ngắt và nối lại", () => {
    make(false);
    s.start();
    l.emit("connected");
    // Có gói tin (VD trả lời ping) → vẫn sống
    mock.timers.tick(9 * 60_000);
    l.ws!.emit("message");
    mock.timers.tick(9 * 60_000);
    assert.equal(l.starts, 1);
    // Im lặng quá 10 phút → ngắt, rồi tự nối lại
    mock.timers.tick(2 * 60_000);
    assert.equal(statuses.at(-1), "disconnected");
    mock.timers.tick(3_000);
    assert.equal(l.starts, 2);
  });

  it("dừng phiên (tạm ngắt / gỡ liên kết) → không tự nối lại nữa", () => {
    make(false);
    s.start();
    l.emit("connected");
    l.dropForGood();
    s.stop();
    mock.timers.tick(200_000);
    assert.equal(l.starts, 1);
  });
});
