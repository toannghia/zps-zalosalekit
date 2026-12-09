import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { CareEngine, RuleRow } from "../care/engine.ts";
import { ReferralError, type ReferralService } from "../care/referral.ts";
import { parseSteps, parseVariants, parseVoucher, type JourneyStep } from "../care/engine.ts";
import { groupIdsOf, inList, loadGroups } from "../care/customers.ts";
import { checkRedeem, describeOffer, displayPending, normalizeCode, validateSpec, VoucherError, type VoucherSpec, type VoucherState } from "../care/voucher.ts";
import { HttpError } from "../http.ts";
import { tx } from "../db.ts";
import { DEFAULT_SETTINGS, REASON_LABEL, type CareSettings } from "../care/guard.ts";
import { SEGMENTS, isSegment, type SegmentKey } from "../care/segments.ts";
import { now } from "../db.ts";
import { bad, body, forbidden, intParam, me, notFound, requirePerm, str } from "../http.ts";
import { maskPhones } from "../permissions.ts";
import { loadConversationFor } from "../views.ts";

/** "2026-12-02" hoặc "02/12/2026" → mốc 12:00 giờ VN của ngày đó. */
export function parseDate(s: string): number | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
    if (!m) return null;
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d, 12 - 7);
  const check = new Date(t + 7 * 3_600_000);
  return check.getUTCDate() === d ? t : null;
}

const toIsoDate = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
const normPhone = (p: string) => p.replace(/\D/g, "").replace(/^84/, "0");

function variantsFrom(b: Record<string, unknown>): string[] {
  const v = b.variants;
  if (!Array.isArray(v)) throw bad('"variants" phải là danh sách nội dung');
  const list = v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);
  if (!list.length) throw bad("Cần ít nhất 1 nội dung tin nhắn");
  if (list.some((x) => x.length > 1000)) throw bad("Mỗi nội dung tối đa 1000 ký tự");
  return list.slice(0, 10);
}

export async function careRoutes(app: FastifyInstance, deps: AppDeps & { care: CareEngine; referral: ReferralService }) {
  const { db, manager, care, referral } = deps;
  const refErr = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ReferralError) throw new HttpError(e.code === "NOT_FOUND" || e.code === "REFERRAL_CODE_INVALID" ? 404 : 409, e.message);
      throw e;
    }
  };

  const mustSee = async (req: Parameters<typeof me>[0], id: number) => {
    const u = me(req);
    const loaded = await loadConversationFor(db, u, id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    return { u, ...loaded };
  };

  app.get("/care/meta", async () => ({
    segments: Object.entries(SEGMENTS).map(([key, v]) => ({ key, ...v })),
    reasons: REASON_LABEL,
    vars: [
      { key: "ten", label: "Tên khách (chữ cuối của tên / biệt danh)" },
      { key: "dich_vu", label: "Dịch vụ mua gần nhất" },
      { key: "so_ngay", label: "Số ngày kể từ lần mua / tin cuối" },
      { key: "voucher", label: "Mã ưu đãi riêng (cần bật ưu đãi)" },
      { key: "uu_dai", label: "Mô tả ưu đãi, VD “giảm 20%”" },
      { key: "han_dung", label: "Hạn dùng mã" },
      { key: "ma_gioi_thieu", label: "Mã giới thiệu bạn bè của khách" },
      { key: "ban", label: "Tên bạn được giới thiệu (chỉ dùng cho tin cảm ơn người giới thiệu)" },
    ],
  }));

  // ----- Cài đặt -----
  app.get("/care/settings", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    return { settings: await care.settings(), paused: await care.pausedAccounts() };
  });

  app.put("/care/settings", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const b = body(req);
    const cur = await care.settings();
    const next: CareSettings = { ...cur };
    const num = (k: keyof CareSettings, min: number, max: number) => {
      if (b[k] === undefined) return;
      const n = Number(b[k]);
      if (!Number.isFinite(n) || n < min || n > max) throw bad(`"${k}" phải trong khoảng ${min}–${max}`);
      (next as Record<string, unknown>)[k] = n;
    };
    if (b.enabled !== undefined) next.enabled = b.enabled === true;
    for (const k of ["quietStart", "quietEnd"] as const) {
      if (b[k] === undefined) continue;
      const v = str(b, k);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`"${k}" phải có dạng HH:MM`);
      next[k] = v;
    }
    num("perCustomerPerWeek", 1, 7);
    num("minHoursBetween", 1, 24 * 14);
    num("accountDailyCap", 1, 500);
    num("minGapSec", 5, 3600);
    num("maxGapSec", 5, 3600);
    num("recentChatHours", 0, 24 * 7);
    num("maxQueueHours", 1, 24 * 14);
    num("cooldownDays", 0, 365);
    if (next.maxGapSec < next.minGapSec) throw bad("Khoảng cách tối đa phải ≥ tối thiểu");
    if (b.optOutKeywords !== undefined) {
      if (!Array.isArray(b.optOutKeywords)) throw bad('"optOutKeywords" phải là danh sách');
      next.optOutKeywords = b.optOutKeywords.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 50);
    }
    await care.saveSettings(next);
    return { settings: next, paused: await care.pausedAccounts() };
  });

  app.post("/care/settings/reset", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    await care.saveSettings(DEFAULT_SETTINGS);
    return { settings: DEFAULT_SETTINGS };
  });

  app.post("/care/accounts/:id/resume", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    await care.resumeAccount(intParam((req.params as { id: string }).id));
    return { ok: true, paused: await care.pausedAccounts() };
  });

  // ----- Dịch vụ -----
  app.get("/care/services", async (req) => {
    me(req);
    return await db.prepare("SELECT id, name, recall_days AS recallDays, active FROM services ORDER BY active DESC, name").all();
  });

  const serviceBody = (b: Record<string, unknown>) => {
    const name = str(b, "name", { max: 200 });
    const rd = b.recallDays;
    const recallDays = rd === undefined || rd === null || rd === "" ? null : Number(rd);
    if (recallDays !== null && (!Number.isInteger(recallDays) || recallDays < 1 || recallDays > 3650)) throw bad("Chu kỳ nhắc phải là số ngày 1–3650");
    return { name, recallDays };
  };

  app.post("/care/services", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const s = serviceBody(body(req));
    return await db.prepare("INSERT INTO services (name, recall_days, created_at) VALUES (?, ?, ?) RETURNING id, name, recall_days AS recallDays, active").get(s.name, s.recallDays, now());
  });

  app.put("/care/services/:id", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const b = body(req);
    const s = serviceBody(b);
    const r = await db
      .prepare("UPDATE services SET name = ?, recall_days = ?, active = ? WHERE id = ? RETURNING id, name, recall_days AS recallDays, active")
      .get(s.name, s.recallDays, b.active === false ? 0 : 1, id);
    if (!r) throw notFound();
    return r;
  });

  // ----- Thông tin chăm sóc của một khách -----
  /** Thông tin chăm sóc của KHÁCH: gộp mọi hội thoại 1-1 cùng SĐT (khách nhắn với nhiều số Zalo của shop). */
  const careInfo = async (id: number) => {
    const ids = await groupIdsOf(db, id);
    const IN = inList(ids);
    const c = (await db.prepare("SELECT birth_date, care_opt_out_at FROM conversations WHERE id = ?").get(id)) as { birth_date: string | null; care_opt_out_at: number | null };
    const others = (await db
      .prepare(`SELECT birth_date, care_opt_out_at FROM conversations WHERE id IN (${IN}) AND id <> ?`)
      .all(...ids, id)) as { birth_date: string | null; care_opt_out_at: number | null }[];
    const optOutAt = c.care_opt_out_at ?? others.find((o) => o.care_opt_out_at)?.care_opt_out_at ?? null;
    return {
      birthDate: c.birth_date ?? others.find((o) => o.birth_date)?.birth_date ?? null,
      optOut: !!optOutAt,
      optOutAt,
      /** Các hội thoại khác của cùng khách (cùng SĐT, khác số Zalo). */
      linked: await db
        .prepare(
          `SELECT c.id, z.display_name AS accountName, c.last_message_at AS lastMessageAt FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id
           WHERE c.id IN (${IN}) AND c.id <> ? ORDER BY c.last_message_at DESC`,
        )
        .all(...ids, id),
      purchases: await db
        .prepare(
          `SELECT p.id, p.service_id AS serviceId, s.name AS serviceName, p.amount_vnd AS amountVnd, p.performed_at AS performedAt, p.note, p.source,
                  u.display_name AS createdBy
           FROM purchases p LEFT JOIN services s ON s.id = p.service_id LEFT JOIN users u ON u.id = p.created_by
           WHERE p.conversation_id IN (${IN}) ORDER BY p.performed_at DESC LIMIT 100`,
        )
        .all(...ids),
      sends: (await db
        .prepare(
          `SELECT s.id, s.status, s.reason, s.text, s.scheduled_at AS scheduledAt, s.sent_at AS sentAt, r.name AS ruleName
           FROM care_sends s JOIN care_rules r ON r.id = s.rule_id WHERE s.conversation_id IN (${IN}) ORDER BY s.id DESC LIMIT 20`,
        )
        .all(...ids))
        .map((x) => ({ ...(x as { text: string }), text: displayPending((x as { text: string }).text) })),
      vouchers: ((await db.prepare(`${VOUCHER_SELECT} WHERE v.conversation_id IN (${IN}) ORDER BY v.id DESC LIMIT 50`).all(...ids)) as VoucherRow[]).map(voucherView),
    };
  };

  app.get("/conversations/:id/care", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    const info = await careInfo(id);
    if (!perms.canSeePhone) for (const s of info.sends as { text: string }[]) s.text = maskPhones(s.text);
    return info;
  });

  app.patch("/conversations/:id/care", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    const b = body(req);
    // Áp dụng cho mọi hội thoại cùng SĐT (cùng một khách)
    const ids = await groupIdsOf(db, id);
    const IN = inList(ids);
    if (b.birthDate !== undefined) {
      const v = str(b, "birthDate", { optional: true });
      if (v) {
        const t = parseDate(v);
        if (t === null) throw bad("Ngày sinh không hợp lệ (YYYY-MM-DD hoặc DD/MM/YYYY)");
        await db.prepare(`UPDATE conversations SET birth_date = ? WHERE id IN (${IN})`).run(toIsoDate(t), ...ids);
      } else await db.prepare(`UPDATE conversations SET birth_date = NULL WHERE id IN (${IN})`).run(...ids);
    }
    if (b.optOut !== undefined) {
      if (b.optOut === true) {
        await db.prepare(`UPDATE conversations SET care_opt_out_at = COALESCE(care_opt_out_at, ?) WHERE id IN (${IN})`).run(now(), ...ids);
        await db.prepare(`UPDATE care_sends SET status = 'cancelled', reason = 'OPT_OUT', updated_at = ? WHERE conversation_id IN (${IN}) AND status = 'queued'`).run(now(), ...ids);
      } else await db.prepare(`UPDATE conversations SET care_opt_out_at = NULL WHERE id IN (${IN})`).run(...ids);
    }
    return careInfo(id);
  });

  app.post("/conversations/:id/purchases", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u, perms, row } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    if (row.thread_type !== 0) throw bad("Chỉ ghi nhận mua cho hội thoại cá nhân");
    const b = body(req);
    const performedAt = parseDate(str(b, "date"));
    if (performedAt === null) throw bad("Ngày mua không hợp lệ");
    const serviceId = b.serviceId === undefined || b.serviceId === null || b.serviceId === "" ? null : intParam(b.serviceId, "serviceId");
    if (serviceId && !await db.prepare("SELECT 1 FROM services WHERE id = ?").get(serviceId)) throw bad("Dịch vụ không tồn tại");
    const amount = b.amountVnd === undefined || b.amountVnd === null || b.amountVnd === "" ? null : Number(b.amountVnd);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw bad("Số tiền không hợp lệ");
    await db.prepare(
      "INSERT INTO purchases (conversation_id, service_id, amount_vnd, performed_at, note, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'manual', ?, ?)",
    ).run(id, serviceId, amount, performedAt, str(b, "note", { optional: true, max: 500 }) || null, u.id, now());
    if (performedAt <= now()) await referral.onPurchase(id);
    return careInfo(id);
  });

  app.delete("/conversations/:id/purchases/:pid", async (req) => {
    const p = req.params as { id: string; pid: string };
    const id = intParam(p.id);
    const { perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden();
    const ids = await groupIdsOf(db, id);
    await db.prepare(`DELETE FROM purchases WHERE id = ? AND conversation_id IN (${inList(ids)})`).run(intParam(p.pid, "pid"), ...ids);
    return careInfo(id);
  });

  /** Import lần mua từ CSV: sđt,dịch vụ,ngày,số tiền — khớp hội thoại 1-1 theo SĐT. */
  app.post("/care/purchases/import", async (req) => {
    const u = requirePerm(req, "INTEGRATION_MANAGE");
    const lines = str(body(req), "csv", { max: 2_000_000 }).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const services = (await db.prepare("SELECT id, name FROM services").all()) as { id: number; name: string }[];
    const convs = (await db.prepare("SELECT id, phone FROM conversations WHERE thread_type = 0 AND phone IS NOT NULL").all()) as { id: number; phone: string }[];
    const groups = await loadGroups(db);
    // Mỗi SĐT là một khách: ghi lần mua MỘT lần, vào hội thoại chính (khách nhắn gần nhất)
    const byPhone = new Map<string, number>();
    for (const c of convs) if (normPhone(c.phone)) byPhone.set(normPhone(c.phone), groups.primaryOf(c.id));
    const ins = db.prepare(
      `INSERT OR IGNORE INTO purchases (conversation_id, service_id, amount_vnd, performed_at, source, external_ref, created_by, created_at)
       VALUES (?, ?, ?, ?, 'import', ?, ?, ?)`,
    );
    let imported = 0;
    const errors: { line: number; error: string }[] = [];
    for (const [i, line] of lines.entries()) {
      const cols = line.split(/[,;\t]/).map((x) => x.trim());
      if (i === 0 && !/\d/.test(cols[0] ?? "")) continue; // dòng tiêu đề
      const [phone = "", svcName = "", date = "", amount = ""] = cols;
      const cid = byPhone.get(normPhone(phone));
      if (!cid) {
        errors.push({ line: i + 1, error: `Không tìm thấy khách có SĐT ${phone}` });
        continue;
      }
      const t = parseDate(date);
      if (t === null) {
        errors.push({ line: i + 1, error: `Ngày không hợp lệ: ${date}` });
        continue;
      }
      let svc = services.find((s) => s.name.toLowerCase() === svcName.toLowerCase());
      if (!svc && svcName) {
        svc = (await db.prepare("INSERT INTO services (name, created_at) VALUES (?, ?) RETURNING id, name").get(svcName, now())) as { id: number; name: string };
        services.push(svc);
      }
      const amt = amount ? Number(amount.replace(/[^\d]/g, "")) : null;
      const ref = `${normPhone(phone)}|${svcName}|${toIsoDate(t)}`;
      const ids = groups.groupOf(cid);
      // Chống trùng cả với dữ liệu cũ (trước khi gộp khách, khoá có dạng ...|<id hội thoại>)
      const dup = await db
        .prepare(`SELECT 1 FROM purchases WHERE source = 'import' AND (external_ref = ? OR external_ref IN (${inList(ids)}))`)
        .get(`${ref}|g${groups.anchorOf(cid)}`, ...ids.map((i) => `${ref}|${i}`));
      const n = dup ? 0 : Number((await ins.run(cid, svc?.id ?? null, amt, t, `${ref}|g${groups.anchorOf(cid)}`, u.id, now())).changes);
      imported += n;
      if (n && t <= now()) await referral.onPurchase(cid);
    }
    return { imported, errors: errors.slice(0, 100), errorCount: errors.length };
  });

  // ----- Nhóm khách -----
  app.get("/care/segments", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const q = req.query as { accountId?: string };
    const seg = await care.segments(q.accountId ? intParam(q.accountId, "accountId") : null);
    return (Object.keys(SEGMENTS) as SegmentKey[])
      .filter((k) => SEGMENTS[k].mode === "segment")
      .map((k) => ({ key: k, ...SEGMENTS[k], count: seg[k].length, members: seg[k].slice(0, 200) }));
  });

  // ----- Kịch bản -----
  const ruleView = async (r: RuleRow) => {
    const acc = r.zalo_account_id
      ? ((await db.prepare("SELECT display_name FROM zalo_accounts WHERE id = ?").get(r.zalo_account_id)) as { display_name: string } | undefined)
      : undefined;
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      segment: r.segment,
      segmentLabel: SEGMENTS[r.segment]?.label ?? r.segment,
      zaloAccountId: r.zalo_account_id,
      accountName: acc?.display_name ?? null,
      variants: parseVariants(r.variants_json),
      voucher: parseVoucher(r.voucher_json),
      steps: parseSteps(r.steps_json),
      stopOnReply: !!r.stop_on_reply,
      enabled: !!r.enabled,
      lastRunAt: r.last_run_at,
      createdAt: r.created_at,
    };
  };

  const ruleBody = async (b: Record<string, unknown>) => {
    const name = str(b, "name", { max: 200 });
    const kind = b.kind === "campaign" ? "campaign" : "auto";
    if (!isSegment(b.segment)) throw bad("Nhóm khách không hợp lệ");
    const accountId = b.zaloAccountId === undefined || b.zaloAccountId === null || b.zaloAccountId === "" ? null : intParam(b.zaloAccountId, "zaloAccountId");
    if (accountId && !await db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ?").get(accountId)) throw bad("Số Zalo không tồn tại");
    const mode = SEGMENTS[b.segment].mode;
    if (mode !== "segment" && kind !== "auto") throw bad("Chuỗi tin và tin theo sự kiện chỉ chạy ở kiểu tự động");
    if (mode === "journey") {
      const steps = stepsFrom(b.steps);
      return { name, kind, segment: b.segment, accountId, variants: [] as string[], voucher: null, steps, stopOnReply: b.stopOnReply === true, enabled: b.enabled === true };
    }
    const variants = variantsFrom(b);
    let voucher: VoucherSpec | null;
    if (mode === "event") {
      // Tin cảm ơn người giới thiệu: mã quà lấy từ thể lệ giới thiệu (đã cấp lúc thưởng), không bật ưu đãi riêng
      if (b.voucher) throw bad("Tin cảm ơn người giới thiệu dùng mã quà của chương trình giới thiệu, không bật ưu đãi riêng");
      voucher = null;
    } else {
      voucher = voucherFrom(b.voucher);
      checkVoucherVariants(variants, voucher);
      if (variants.some((t) => t.includes("{ban}"))) throw bad("Biến {ban} chỉ dùng cho tin cảm ơn người giới thiệu");
    }
    return { name, kind, segment: b.segment, accountId, variants, voucher, steps: null as JourneyStep[] | null, stopOnReply: false, enabled: b.enabled === true };
  };

  app.get("/care/rules", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    return Promise.all(((await db.prepare("SELECT * FROM care_rules ORDER BY id DESC").all()) as RuleRow[]).map(ruleView));
  });

  app.post("/care/rules", async (req) => {
    const u = requirePerm(req, "CARE_MANAGE");
    const r = await ruleBody(body(req));
    const row = (await db
      .prepare(
        `INSERT INTO care_rules (name, kind, segment, zalo_account_id, variants_json, voucher_json, steps_json, stop_on_reply, enabled, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        r.name,
        r.kind,
        r.segment,
        r.accountId,
        JSON.stringify(r.variants),
        r.voucher ? JSON.stringify(r.voucher) : null,
        r.steps ? JSON.stringify(r.steps) : null,
        r.stopOnReply ? 1 : 0,
        r.enabled ? 1 : 0,
        u.id,
        now(),
      )) as RuleRow;
    return ruleView(row);
  });

  app.put("/care/rules/:id", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const r = await ruleBody(body(req));
    const row = (await db
      .prepare(
        "UPDATE care_rules SET name = ?, kind = ?, segment = ?, zalo_account_id = ?, variants_json = ?, voucher_json = ?, steps_json = ?, stop_on_reply = ?, enabled = ? WHERE id = ? RETURNING *",
      )
      .get(
        r.name,
        r.kind,
        r.segment,
        r.accountId,
        JSON.stringify(r.variants),
        r.voucher ? JSON.stringify(r.voucher) : null,
        r.steps ? JSON.stringify(r.steps) : null,
        r.stopOnReply ? 1 : 0,
        r.enabled ? 1 : 0,
        id,
      )) as RuleRow | undefined;
    if (!row) throw notFound();
    return ruleView(row);
  });

  app.delete("/care/rules/:id", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    await db.prepare("UPDATE messages SET care_send_id = NULL WHERE care_send_id IN (SELECT id FROM care_sends WHERE rule_id = ?)").run(id);
    await db.prepare("DELETE FROM care_rules WHERE id = ?").run(id);
    return { ok: true };
  });

  /** Xem trước kịch bản (đã lưu hoặc đang soạn) — không gửi gì. */
  app.post("/care/preview", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const b = body(req);
    if (!isSegment(b.segment)) throw bad("Nhóm khách không hợp lệ");
    const accountId = b.zaloAccountId === undefined || b.zaloAccountId === null || b.zaloAccountId === "" ? null : intParam(b.zaloAccountId, "zaloAccountId");
    const variants = Array.isArray(b.variants) ? b.variants.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
    const steps = SEGMENTS[b.segment].mode === "journey" ? stepsFrom(b.steps) : undefined;
    const ruleId = b.ruleId ? intParam(b.ruleId, "ruleId") : undefined;
    const list = await care.preview({ segment: b.segment, zaloAccountId: accountId, variants, voucher: voucherFrom(b.voucher), steps, ruleId });
    return { total: list.length, willSend: list.filter((x) => !x.blocked).length, members: list.slice(0, 200) };
  });

  app.post("/care/rules/:id/run", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const added = await care.runRule(id);
    if (added === null) throw notFound();
    void care.drain().catch((e) => console.error("[care]", e));
    return { queued: added };
  });

  // ----- Hàng đợi & lịch sử -----
  app.get("/care/sends", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const q = req.query as { status?: string; ruleId?: string };
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.status) {
      if (!["queued", "sent", "skipped", "failed", "cancelled"].includes(q.status)) throw bad("Trạng thái không hợp lệ");
      where.push("s.status = ?");
      params.push(q.status);
    }
    if (q.ruleId) {
      where.push("s.rule_id = ?");
      params.push(intParam(q.ruleId, "ruleId"));
    }
    return (await db
      .prepare(
        `SELECT s.id, s.rule_id AS ruleId, r.name AS ruleName, s.conversation_id AS conversationId, COALESCE(NULLIF(c.nickname,''), c.name) AS customerName,
                z.display_name AS accountName, s.segment, s.text, s.status, s.reason, s.scheduled_at AS scheduledAt, s.sent_at AS sentAt, s.attempts, s.created_at AS createdAt
         FROM care_sends s JOIN care_rules r ON r.id = s.rule_id JOIN conversations c ON c.id = s.conversation_id JOIN zalo_accounts z ON z.id = c.zalo_account_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.id DESC LIMIT 300`,
      )
      .all(...params))
      .map((x) => ({ ...(x as { text: string }), text: displayPending((x as { text: string }).text) }));
  });

  app.post("/care/sends/:id/cancel", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    if (!(await care.cancel(intParam((req.params as { id: string }).id)))) throw bad("Tin này không còn ở trạng thái chờ gửi");
    return { ok: true };
  });

  app.get("/care/stats", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const totals = (await db.prepare("SELECT status, COUNT(*) AS n FROM care_sends GROUP BY status").all()) as { status: string; n: number }[];
    const optOut = ((await db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE care_opt_out_at IS NOT NULL").get()) as { n: number }).n;
    const vouchers = await db
      .prepare(
        `SELECT COUNT(CASE WHEN status <> 'void' THEN 1 END) AS issued, COUNT(CASE WHEN status = 'redeemed' THEN 1 END) AS redeemed,
                COALESCE(SUM(CASE WHEN status = 'redeemed' THEN bill_vnd END), 0) AS revenueVnd, COALESCE(SUM(CASE WHEN status = 'redeemed' THEN discount_vnd END), 0) AS discountVnd
         FROM vouchers`,
      )
      .get();
    return { totals: Object.fromEntries(totals.map((t) => [t.status, t.n])), optOut, vouchers, rules: await care.stats() };
  });

  // ----- Voucher: xem routes/vouchers.ts (tra, xác nhận, hoàn tác, gia hạn, báo cáo) -----
  const findVoucher = async (code: string) => (await db.prepare(`${VOUCHER_SELECT} WHERE v.code = ?`).get(normalizeCode(code))) as VoucherRow | undefined;

  /** Cấp mã thủ công cho một khách (nhân viên tự báo khách). */
  app.post("/conversations/:id/vouchers", async (req) => {
    const u = requirePerm(req, "VOUCHER_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const { row } = await mustSee(req, id);
    if (row.thread_type !== 0) throw bad("Chỉ cấp mã cho hội thoại cá nhân");
    const b = body(req);
    const spec = voucherFrom(b);
    if (!spec) throw bad("Thiếu thông tin ưu đãi");
    const v = await care.issueVoucher(id, spec, { source: "manual", issuedBy: u.id, note: str(b, "note", { optional: true, max: 300 }) || undefined });
    return voucherView((await findVoucher(v.code))!);
  });

  // ----- Giới thiệu bạn bè -----
  app.get("/care/referral/settings", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    return { settings: await referral.settings(), stats: await referral.stats() };
  });

  app.put("/care/referral/settings", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    try {
      return { settings: await referral.saveSettings(body(req)), stats: await referral.stats() };
    } catch (e) {
      if (e instanceof VoucherError || e instanceof ReferralError) throw bad(e.message);
      throw e;
    }
  });

  app.get("/care/referrals", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    return await db
      .prepare(
        `SELECT r.id, r.code, r.status, r.created_at AS createdAt, r.rewarded_at AS rewardedAt, r.welcome_voucher_code AS welcomeVoucher, r.reward_voucher_code AS rewardVoucher,
                COALESCE(NULLIF(a.nickname,''), a.name) AS referrerName, COALESCE(NULLIF(b.nickname,''), b.name) AS referredName
         FROM referrals r JOIN conversations a ON a.id = r.referrer_conversation_id JOIN conversations b ON b.id = r.referred_conversation_id
         ORDER BY r.id DESC LIMIT 300`,
      )
      .all();
  });

  app.get("/conversations/:id/referral", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { row } = await mustSee(req, id);
    if (row.thread_type !== 0) throw bad("Chỉ áp dụng cho hội thoại cá nhân");
    return refErr(() => referral.info(id));
  });

  /** Khách mới (hội thoại này) báo mã giới thiệu của người quen. */
  app.post("/conversations/:id/referral", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u, perms, row } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    if (row.thread_type !== 0) throw bad("Chỉ áp dụng cho hội thoại cá nhân");
    const code = str(body(req), "code", { max: 20 });
    await refErr(() => referral.apply(id, code, u.id));
    return refErr(() => referral.info(id));
  });

  /** Chạy ngay một lượt quét + gửi (thay vì đợi lịch định kỳ). */
  app.post("/care/tick", async (req) => {
    requirePerm(req, "CARE_MANAGE");
    const queued = await care.enqueueAll();

    const { sent } = await care.drain();
    return { queued, sent, driver: manager.driverName };
  });
}

// ---------- Voucher helpers ----------
export type VoucherRow = {
  id: number;
  code: string;
  conversation_id: number;
  customer_name: string;
  kind: "percent" | "amount";
  value: number;
  min_spend_vnd: number;
  source: string;
  rule_name: string | null;
  note: string | null;
  issued_at: number;
  expires_at: number;
  status: "issued" | "redeemed" | "expired" | "void";
  redeemed_at: number | null;
  redeemed_by_name: string | null;
  redeemed_by: number | null;
  bill_vnd: number | null;
  discount_vnd: number | null;
  void_reason: string | null;
  purchase_id: number | null;
  redeem_note: string | null;
  redeem_source: string | null;
  issued_by_name: string | null;
};

export const VOUCHER_SELECT = `SELECT v.*, COALESCE(NULLIF(c.nickname, ''), c.name) AS customer_name, r.name AS rule_name, u.display_name AS redeemed_by_name, ib.display_name AS issued_by_name
  FROM vouchers v JOIN conversations c ON c.id = v.conversation_id LEFT JOIN care_rules r ON r.id = v.rule_id LEFT JOIN users u ON u.id = v.redeemed_by
  LEFT JOIN users ib ON ib.id = v.issued_by`;

export const stateOf = (v: VoucherRow): VoucherState => ({
  conversationId: v.conversation_id,
  kind: v.kind,
  value: v.value,
  minSpendVnd: v.min_spend_vnd,
  status: v.status,
  expiresAt: v.expires_at,
});

export function voucherView(v: VoucherRow) {
  return {
    code: v.code,
    conversationId: v.conversation_id,
    customerName: v.customer_name,
    kind: v.kind,
    value: v.value,
    minSpendVnd: v.min_spend_vnd,
    offer: describeOffer({ kind: v.kind, value: v.value, minSpendVnd: v.min_spend_vnd }),
    source: v.source,
    ruleName: v.rule_name,
    note: v.note,
    issuedAt: v.issued_at,
    expiresAt: v.expires_at,
    status: v.status,
    redeemedAt: v.redeemed_at,
    redeemedBy: v.redeemed_by_name,
    billVnd: v.bill_vnd,
    discountVnd: v.discount_vnd,
    voidReason: v.void_reason,
    redeemNote: v.redeem_note,
    redeemSource: v.redeem_source,
    issuedBy: v.issued_by_name,
    origin: voucherOrigin(v),
  };
}

function voucherFrom(v: unknown): VoucherSpec | null {
  if (v === undefined || v === null || v === false) return null;
  try {
    return validateSpec(v);
  } catch (e) {
    if (e instanceof VoucherError) throw bad(e.message);
    throw e;
  }
}

/** Có ưu đãi thì mọi biến thể phải chứa {voucher}; không có thì không được dùng biến ưu đãi. */
function checkVoucherVariants(variants: string[], voucher: VoucherSpec | null) {
  if (voucher && variants.some((t) => !t.includes("{voucher}"))) throw bad("Đã bật ưu đãi: mọi biến thể nội dung phải có {voucher} để khách nhận được mã");
  if (!voucher && variants.some((t) => /\{(voucher|uu_dai|han_dung)\}/.test(t))) throw bad("Nội dung dùng {voucher}/{uu_dai}/{han_dung} nhưng kịch bản chưa bật ưu đãi");
}

/** Các bước của chuỗi tin: 1–6 bước, ngày tăng dần 1–365, mỗi bước có nội dung (và ưu đãi riêng nếu muốn). */
function stepsFrom(v: unknown): JourneyStep[] {
  if (!Array.isArray(v) || !v.length) throw bad("Chuỗi tin cần ít nhất 1 bước");
  if (v.length > 6) throw bad("Chuỗi tin tối đa 6 bước");
  let prev = 0;
  return v.map((raw, i) => {
    const x = (raw ?? {}) as Record<string, unknown>;
    const day = Number(x.day);
    if (!Number.isInteger(day) || day < 1 || day > 365) throw bad(`Bước ${i + 1}: số ngày phải từ 1 đến 365`);
    if (day <= prev) throw bad(`Bước ${i + 1}: số ngày phải lớn hơn bước trước`);
    prev = day;
    let variants: string[];
    try {
      variants = variantsFrom(x);
    } catch (e) {
      throw e instanceof HttpError ? bad(`Bước ${i + 1}: ${e.message}`) : e;
    }
    const voucher = voucherFrom(x.voucher);
    try {
      checkVoucherVariants(variants, voucher);
    } catch (e) {
      throw e instanceof HttpError ? bad(`Bước ${i + 1}: ${e.message}`) : e;
    }
    if (variants.some((t) => t.includes("{ban}"))) throw bad("Biến {ban} chỉ dùng cho tin cảm ơn người giới thiệu");
    return { day, variants, voucher };
  });
}

/** Nguồn gốc mã để hiển thị/báo cáo: tên kịch bản, quà giới thiệu, hoặc cấp tay. */
export function voucherOrigin(v: { rule_name: string | null; source: string; note: string | null }): string {
  if (v.rule_name) return v.rule_name;
  if (v.note?.startsWith("Chào mừng")) return "Giới thiệu bạn – quà chào mừng";
  if (v.note?.startsWith("Cảm ơn đã giới thiệu")) return "Giới thiệu bạn – quà cảm ơn";
  return v.source === "manual" ? "Cấp tay" : "Kịch bản đã xoá";
}
