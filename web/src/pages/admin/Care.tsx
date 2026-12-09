import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, fmtVnd, type ZaloAccount } from "../../api.ts";
import { ReferralTab, VoucherFields, type VoucherSpec } from "./CareVouchers.tsx";
import { errText, Modal, useToast } from "../../components/ui.tsx";

type Segment = { key: string; label: string; hint: string; mode?: "segment" | "journey" | "event"; count?: number; members?: { conversationId: number; name: string; reason: string }[] };
type Meta = { segments: Segment[]; reasons: Record<string, string>; vars: { key: string; label: string }[] };
type Rule = {
  id: number;
  name: string;
  kind: "auto" | "campaign";
  segment: string;
  segmentLabel: string;
  zaloAccountId: number | null;
  accountName: string | null;
  variants: string[];
  voucher: VoucherSpec | null;
  steps: Step[];
  stopOnReply: boolean;
  enabled: boolean;
  lastRunAt: number | null;
};
type Step = { day: number; variants: string[]; voucher: VoucherSpec | null };
type RuleStat = {
  ruleId: number;
  name: string;
  queued: number;
  sent: number;
  skipped: number;
  cancelled: number;
  failed: number;
  reasons: Record<string, number>;
  replied: number;
  replyRatePct: number;
  returned: number;
  returnRatePct: number;
  vouchersIssued: number;
  vouchersRedeemed: number;
  voucherRevenueVnd: number;
  steps: { day: number; sent: number; queued: number }[];
};
type Send = {
  id: number;
  ruleName: string;
  customerName: string;
  accountName: string;
  text: string;
  status: string;
  reason: string | null;
  scheduledAt: number;
  sentAt: number | null;
};
type Service = { id: number; name: string; recallDays: number | null; active: number };
type Settings = {
  enabled: boolean;
  quietStart: string;
  quietEnd: string;
  perCustomerPerWeek: number;
  minHoursBetween: number;
  accountDailyCap: number;
  minGapSec: number;
  maxGapSec: number;
  recentChatHours: number;
  maxQueueHours: number;
  cooldownDays: number;
  optOutKeywords: string[];
};
type Preview = {
  total: number;
  willSend: number;
  members: { conversationId: number; name: string; accountName: string; reason: string; text: string | null; blocked: string | null; step: number | null; linked: number }[];
};

type Tab = "overview" | "rules" | "queue" | "referral" | "services" | "settings";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Tổng quan" },
  { id: "rules", label: "Kịch bản" },
  { id: "queue", label: "Hàng đợi & lịch sử" },
  { id: "referral", label: "Giới thiệu bạn & POS" },
  { id: "services", label: "Dịch vụ & lần mua" },
  { id: "settings", label: "Cài đặt an toàn" },
];
const STATUS: Record<string, string> = { queued: "Chờ gửi", sent: "Đã gửi", skipped: "Bỏ qua", cancelled: "Đã huỷ", failed: "Lỗi" };

const VOUCHER_TAIL = " Shop tặng {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} ạ.";
const DEFAULT_STEPS: Step[] = [
  { day: 1, variants: ["Cảm ơn {ten} đã ghé shop dùng {dich_vu} ạ. {ten} thấy thế nào, có gì chưa hài lòng cứ nhắn shop nhé!", "{ten} ơi, sau {dich_vu} hôm qua {ten} thấy ổn không ạ?"], voucher: null },
  { day: 7, variants: ["{ten} ơi, shop hỏi thăm sau 1 tuần dùng {dich_vu} ạ. Có gì cần shop hỗ trợ {ten} cứ nhắn nhé.", "Dạ chào {ten}, {dich_vu} tuần trước giữ được tốt không ạ?"], voucher: null },
  { day: 30, variants: ["{ten} ơi, đã {so_ngay} ngày từ lần {dich_vu} rồi ạ." + VOUCHER_TAIL, "Chào {ten}, lâu rồi chưa gặp {ten}." + VOUCHER_TAIL], voucher: { kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 } },
];
const segMode = (meta: Meta, key?: string) => meta.segments.find((s) => s.key === key)?.mode ?? "segment";

const TEMPLATES: Record<string, string[]> = {
  referral_thanks: [
    "Cảm ơn {ten} đã giới thiệu {ban} đến shop ạ! Shop gửi {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} nhé.",
    "{ten} ơi, {ban} vừa ghé shop nhờ {ten} giới thiệu đó ạ. Shop cảm ơn {ten} bằng mã {voucher} ({uu_dai}), hạn {han_dung} ạ.",
  ],
  after_purchase: [
    "Cảm ơn {ten} đã ghé shop dùng {dich_vu} ạ. {ten} thấy thế nào, có gì chưa hài lòng cứ nhắn shop nhé!",
    "{ten} ơi, sau {dich_vu} hôm trước {ten} thấy ổn không ạ? Shop luôn sẵn sàng hỗ trợ {ten}.",
    "Dạ shop hỏi thăm {ten} sau lần {dich_vu} ạ. Cảm ơn {ten} đã tin tưởng shop!",
  ],
  birthday_today: ["Chúc mừng sinh nhật {ten}! 🎂 Chúc {ten} tuổi mới thật nhiều sức khoẻ và niềm vui ạ.", "Hôm nay là sinh nhật {ten} phải không ạ? Shop chúc {ten} một ngày thật vui nhé 🎉"],
  recall_due: [
    "Chào {ten}, đã {so_ngay} ngày từ lần {dich_vu} gần nhất rồi ạ. {ten} có muốn đặt lịch lại tuần này không ạ?",
    "{ten} ơi, đến hạn {dich_vu} rồi đó ạ. Shop giữ lịch cho {ten} nhé?",
    "Dạ chào {ten}, shop nhắc nhẹ: đã tới chu kỳ {dich_vu}. {ten} rảnh hôm nào để shop sắp xếp ạ?",
  ],
  no_reply_since: [
    "Chào {ten}, hôm trước {ten} có hỏi shop, không biết {ten} còn cần tư vấn thêm gì không ạ?",
    "{ten} ơi, shop hỏi thăm chút ạ: {ten} đã cân nhắc xong chưa, cần shop hỗ trợ gì thêm không ạ?",
    "Dạ {ten}, nếu còn băn khoăn gì {ten} cứ nhắn shop nhé, shop luôn sẵn sàng ạ.",
  ],
  never_returned: [
    "Chào {ten}, cảm ơn {ten} đã ghé shop lần trước. {ten} thấy {dich_vu} thế nào ạ?",
    "{ten} ơi, lâu rồi chưa gặp lại {ten}. Shop có nhiều điều mới, {ten} ghé chơi nhé ạ!",
    "Dạ chào {ten}, shop hỏi thăm sau lần {dich_vu} ạ. {ten} cần gì cứ nhắn shop nhé.",
  ],
  dormant_90: [
    "{ten} ơi, đã {so_ngay} ngày rồi chưa gặp {ten}. Shop nhớ {ten} lắm ạ!",
    "Chào {ten}, lâu rồi {ten} chưa ghé. Tuần này {ten} có rảnh qua shop không ạ?",
    "Dạ {ten}, shop hỏi thăm {ten} dạo này thế nào ạ? Có gì shop hỗ trợ {ten} cứ nhắn nhé.",
  ],
  dormant_180: [
    "Chào {ten}, lâu lắm rồi shop chưa gặp {ten}. Shop có ưu đãi riêng cho khách cũ, {ten} quan tâm không ạ?",
    "{ten} ơi, shop gửi lời hỏi thăm ạ. {ten} ghé lại shop nhé, shop có quà nhỏ cho {ten}.",
    "Dạ chào {ten}, đã hơn nửa năm rồi. Shop mong được phục vụ {ten} lần nữa ạ!",
  ],
};

export function CarePage({ canCare = true, canPos = true }: { canCare?: boolean; canPos?: boolean }) {
  const [tab, setTab] = useState<Tab>(canCare ? "overview" : "services");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  useEffect(() => {
    api<Meta>("GET", "/care/meta").then(setMeta).catch(() => {});
    api<ZaloAccount[]>("GET", "/zalo-accounts").then(setAccounts).catch(() => {});
  }, []);
  if (!meta) return <div className="center muted">Đang tải…</div>;
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="care" />
            Chăm sóc khách tự động
          </h2>
          <p className="muted">
            Hệ thống tự chia khách theo nhóm (sinh nhật, đến hạn quay lại, lâu chưa quay lại…) rồi nhắn qua chính số Zalo đang chăm khách đó, <b>giãn nhịp an toàn</b>. Khách nhắn lại thì tin đang chờ bị huỷ để
            nhân viên tiếp. Khách nhắn “dừng” thì ngưng hẳn.
          </p>
        </div>
      </header>
      <div className="filters care-tabs">
        {TABS.filter((t) => canCare || t.id === "services").map((t) => (
          <button key={t.id} className={`chip ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "overview" && <Overview meta={meta} accounts={accounts} />}
      {tab === "rules" && <Rules meta={meta} accounts={accounts} />}
      {tab === "queue" && <Queue meta={meta} />}
      {tab === "referral" && <ReferralTab canPos={canPos} />}
      {tab === "services" && <Services canPos={canPos} canCare={canCare} />}
      {tab === "settings" && <SettingsTab accounts={accounts} />}
    </div>
  );
}

function reasonsText(meta: Meta, r: Record<string, number>) {
  return Object.entries(r)
    .map(([k, n]) => `${meta.reasons[k] ?? k}: ${n}`)
    .join(" · ");
}

function Overview({ meta, accounts }: { meta: Meta; accounts: ZaloAccount[] }) {
  const toast = useToast();
  const [accountId, setAccountId] = useState("");
  const [segs, setSegs] = useState<Segment[]>([]);
  const [open, setOpen] = useState<Segment | null>(null);
  const [stats, setStats] = useState<{
    totals: Record<string, number>;
    optOut: number;
    vouchers: { issued: number; redeemed: number; revenueVnd: number; discountVnd: number };
    rules: RuleStat[];
  } | null>(null);
  const load = useCallback(() => {
    api<Segment[]>("GET", `/care/segments${accountId ? `?accountId=${accountId}` : ""}`).then(setSegs).catch((e) => toast(errText(e), "err"));
    api<typeof stats>("GET", "/care/stats").then(setStats).catch(() => {});
  }, [accountId, toast]);
  useEffect(load, [load]);
  const t = stats?.totals ?? {};
  return (
    <>
      <div className="care-kpis">
        <Kpi label="Đã gửi" value={t.sent ?? 0} />
        <Kpi label="Đang chờ" value={t.queued ?? 0} />
        <Kpi label="Bỏ qua / huỷ" value={(t.skipped ?? 0) + (t.cancelled ?? 0)} />
        <Kpi label="Lỗi gửi" value={t.failed ?? 0} />
        <Kpi label="Khách từ chối nhận" value={stats?.optOut ?? 0} />
        <Kpi label="Mã ưu đãi đã dùng / phát" value={stats?.vouchers.redeemed ?? 0} suffix={` / ${stats?.vouchers.issued ?? 0}`} />
        <Kpi label="Doanh thu từ mã ưu đãi" value={stats?.vouchers.revenueVnd ?? 0} suffix="₫" />
      </div>
      <div className="card pad">
        <div className="row between">
          <h4>Nhóm khách hiện tại</h4>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} style={{ width: "auto" }}>
            <option value="">Mọi số Zalo</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="care-segs">
          {segs.map((s) => (
            <button key={s.key} className="care-seg" onClick={() => setOpen(s)} disabled={!s.count}>
              <span className="care-seg-n">{s.count}</span>
              <b>{s.label}</b>
              <span className="muted small">{s.hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="card pad">
        <h4>Hiệu quả theo kịch bản</h4>
        {!stats?.rules.length ? (
          <p className="muted small">Chưa có kịch bản nào. Tạo ở tab “Kịch bản”.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Kịch bản</th>
                <th>Đã gửi</th>
                <th>Chờ</th>
                <th>Khách phản hồi (7 ngày)</th>
                <th>Quay lại mua (90 ngày)</th>
                <th>Mã đã dùng</th>
                <th>Không gửi vì</th>
              </tr>
            </thead>
            <tbody>
              {stats.rules.map((r) => (
                <tr key={r.ruleId}>
                  <td>
                    {r.name}
                    {r.steps.length > 0 && <div className="muted small">{r.steps.map((x) => `D+${x.day}: ${x.sent}`).join(" · ")}</div>}
                  </td>
                  <td>{r.sent}</td>
                  <td>{r.queued}</td>
                  <td>
                    {r.replied} <span className="muted small">({r.replyRatePct}%)</span>
                  </td>
                  <td>
                    {r.returned} <span className="muted small">({r.returnRatePct}%)</span>
                  </td>
                  <td>
                    {r.vouchersIssued ? (
                      <>
                        {r.vouchersRedeemed}/{r.vouchersIssued} <div className="muted small">{fmtVnd(r.voucherRevenueVnd)}</div>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="small muted">{reasonsText(meta, r.reasons) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {open && (
        <Modal title={`${open.label} (${open.count})`} onClose={() => setOpen(null)} width={640}>
          <table className="table">
            <tbody>
              {open.members?.map((m) => (
                <tr key={m.conversationId}>
                  <td>{m.name}</td>
                  <td className="muted small">{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </>
  );
}

function Kpi({ label, value, suffix = "" }: { label: string; value: number; suffix?: string }) {
  return (
    <div className="card pad care-kpi">
      <span className="muted small">{label}</span>
      <b>
        {value.toLocaleString("vi-VN")}
        {suffix && <span className="muted small"> {suffix}</span>}
      </b>
    </div>
  );
}

function Rules({ meta, accounts }: { meta: Meta; accounts: ZaloAccount[] }) {
  const toast = useToast();
  const [rules, setRules] = useState<Rule[]>([]);
  const [edit, setEdit] = useState<Partial<Rule> | null>(null);
  const load = useCallback(() => {
    api<Rule[]>("GET", "/care/rules").then(setRules).catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(load, [load]);

  const save = async (r: Partial<Rule>) => {
    try {
      const payload = { ...r, zaloAccountId: r.zaloAccountId ?? null };
      if (r.id) await api("PUT", `/care/rules/${r.id}`, payload);
      else await api("POST", "/care/rules", payload);
      setEdit(null);
      toast("Đã lưu kịch bản");
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const run = async (r: Rule) => {
    if (!confirm(`Xếp tin cho nhóm “${r.segmentLabel}” ngay bây giờ? Tin sẽ được gửi dần theo nhịp an toàn.`)) return;
    try {
      const x = await api<{ queued: number }>("POST", `/care/rules/${r.id}/run`);
      toast(`Đã xếp ${x.queued} tin vào hàng đợi`);
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const remove = async (r: Rule) => {
    if (!confirm(`Xoá kịch bản “${r.name}” và lịch sử gửi của nó?`)) return;
    await api("DELETE", `/care/rules/${r.id}`).catch((e) => toast(errText(e), "err"));
    load();
  };

  return (
    <div className="card pad">
      <div className="row between">
        <h4>Kịch bản ({rules.length})</h4>
        <button className="btn btn-primary" onClick={() => setEdit({ kind: "auto", segment: "recall_due", variants: TEMPLATES.recall_due, name: "Nhắc quay lại theo chu kỳ", enabled: false })}>
          + Tạo kịch bản
        </button>
      </div>
      <div className="banner banner-warn small">
        ⚠️ Zalo cá nhân không phải kênh gửi hàng loạt chính thức. Hãy bắt đầu với 1 số phụ, ít khách, nội dung thân mật và có nhiều biến thể. Giới hạn gửi chỉnh ở tab “Cài đặt an toàn”.
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Tên</th>
            <th>Nhóm khách</th>
            <th>Số Zalo</th>
            <th>Kiểu</th>
            <th>Trạng thái</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td>
                <b>{r.name}</b>
                <div className="muted small">
                  {r.steps.length ? `Chuỗi ${r.steps.length} bước: ${r.steps.map((x) => `D+${x.day}${x.voucher ? " 🎁" : ""}`).join(" → ")}` : `${r.variants.length} biến thể nội dung`}
                  {r.voucher && ` · 🎁 ${r.voucher.kind === "percent" ? `${r.voucher.value}%` : fmtVnd(r.voucher.value)}, ${r.voucher.validDays} ngày`}
                </div>
              </td>
              <td>{r.segmentLabel}</td>
              <td>{r.accountName ?? "Mọi số"}</td>
              <td>{r.kind === "auto" ? "Tự động" : "Chiến dịch"}</td>
              <td>
                {r.kind === "auto" ? (
                  <label className="check">
                    <input type="checkbox" checked={r.enabled} onChange={(e) => save({ ...r, enabled: e.target.checked })} /> {r.enabled ? "Đang bật" : "Tắt"}
                  </label>
                ) : (
                  <span className="muted small">{r.lastRunAt ? `Chạy lúc ${fmtDateTime(r.lastRunAt)}` : "Chưa chạy"}</span>
                )}
              </td>
              <td className="actions">
                {segMode(meta, r.segment) !== "event" && (
                  <button className="btn btn-sm" onClick={() => run(r)}>
                    Chạy ngay
                  </button>
                )}
                <button className="btn btn-sm" onClick={() => setEdit(r)}>
                  Sửa
                </button>
                <button className="icon-btn" title="Xoá" onClick={() => remove(r)}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
          {rules.length === 0 && (
            <tr>
              <td colSpan={6} className="muted small">
                Chưa có kịch bản. Gợi ý: bắt đầu với “Sinh nhật” và “Đến hạn quay lại”.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {edit && <RuleEditor meta={meta} accounts={accounts} initial={edit} onClose={() => setEdit(null)} onSave={save} />}
    </div>
  );
}

function RuleEditor({
  meta,
  accounts,
  initial,
  onClose,
  onSave,
}: {
  meta: Meta;
  accounts: ZaloAccount[];
  initial: Partial<Rule>;
  onClose: () => void;
  onSave: (r: Partial<Rule>) => void;
}) {
  const toast = useToast();
  const [r, setR] = useState<Partial<Rule>>({ ...initial, variants: initial.variants?.length ? initial.variants : [""] });
  const [preview, setPreview] = useState<Preview | null>(null);
  const variants = r.variants ?? [];
  const setVariant = (i: number, v: string) => setR({ ...r, variants: variants.map((x, j) => (j === i ? v : x)) });
  const mode = segMode(meta, r.segment);
  const steps = r.steps ?? [];
  const cleanSteps = () => steps.map((st) => ({ ...st, variants: st.variants.filter((v) => v.trim()) }));

  const runPreview = async () => {
    try {
      setPreview(
        await api<Preview>("POST", "/care/preview", {
          segment: r.segment,
          zaloAccountId: r.zaloAccountId ?? null,
          variants,
          voucher: r.voucher ?? null,
          steps: mode === "journey" ? cleanSteps() : undefined,
          ruleId: r.id,
        }),
      );
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const canSave = !!r.name?.trim() && (mode === "journey" ? steps.length > 0 && steps.every((st) => st.variants.some((v) => v.trim())) : variants.some((v) => v.trim()));
  const save = () =>
    onSave(
      mode === "journey"
        ? { ...r, kind: "auto", variants: [], voucher: null, steps: cleanSteps() }
        : { ...r, kind: mode === "event" ? "auto" : r.kind, variants: variants.filter((v) => v.trim()), steps: [], voucher: mode === "event" ? null : r.voucher },
    );

  return (
    <Modal title={r.id ? "Sửa kịch bản" : "Tạo kịch bản"} onClose={onClose} width={760}>
      <div className="form">
        <label>
          Tên kịch bản
          <input value={r.name ?? ""} onChange={(e) => setR({ ...r, name: e.target.value })} />
        </label>
        <div className="row gap">
          <label style={{ flex: 1 }}>
            Nhóm khách
            <select
              value={r.segment}
              onChange={(e) => {
                const seg = e.target.value;
                const untouched = !variants.some((v) => v.trim()) || variants.join() === (TEMPLATES[r.segment ?? ""] ?? []).join();
                const m = segMode(meta, seg);
                setR({
                  ...r,
                  segment: seg,
                  variants: untouched ? (TEMPLATES[seg] ?? [""]) : variants,
                  steps: m === "journey" && !steps.length ? DEFAULT_STEPS : steps,
                  kind: m === "segment" ? r.kind : "auto",
                  voucher: m === "segment" ? r.voucher : null,
                });
                setPreview(null);
              }}
            >
              {meta.segments.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ flex: 1 }}>
            Gửi qua số Zalo
            <select value={r.zaloAccountId ?? ""} onChange={(e) => setR({ ...r, zaloAccountId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Mọi số (số nào đang chăm khách thì gửi bằng số đó)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName}
                </option>
              ))}
            </select>
          </label>
          <label style={{ flex: 1 }}>
            Kiểu
            <select value={mode === "segment" ? r.kind : "auto"} disabled={mode !== "segment"} onChange={(e) => setR({ ...r, kind: e.target.value as Rule["kind"] })}>
              <option value="auto">Tự động (quét định kỳ)</option>
              <option value="campaign">Chiến dịch (bấm chạy 1 lần)</option>
            </select>
          </label>
        </div>
        <div className="muted small">{meta.segments.find((s) => s.key === r.segment)?.hint}</div>
        {mode === "journey" ? (
          <StepsEditor meta={meta} steps={steps} onChange={(st) => setR({ ...r, steps: st })} />
        ) : (
          <>
        <b>Nội dung tin (mỗi khách nhận ngẫu nhiên 1 biến thể)</b>
        <div className="muted small">Biến: {meta.vars.map((v) => `{${v.key}} = ${v.label}`).join(" · ")}</div>
        {variants.map((v, i) => (
          <div key={i} className="row gap">
            <textarea rows={2} value={v} onChange={(e) => setVariant(i, e.target.value)} style={{ flex: 1 }} />
            {variants.length > 1 && (
              <button className="icon-btn" title="Xoá biến thể" onClick={() => setR({ ...r, variants: variants.filter((_, j) => j !== i) })}>
                ✕
              </button>
            )}
          </div>
        ))}
        <div className="row gap">
          <button className="btn btn-sm" onClick={() => setR({ ...r, variants: [...variants, ""] })} disabled={variants.length >= 10}>
            + Thêm biến thể
          </button>
          {variants.filter((v) => v.trim()).length < 3 && <span className="warn small">Nên có ≥ 3 biến thể để tin không bị rập khuôn</span>}
        </div>
        {mode === "segment" && (
        <label className="check">
          <input
            type="checkbox"
            checked={!!r.voucher}
            onChange={(e) => {
              const on = e.target.checked;
              const voucher: VoucherSpec | null = on ? { kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 } : null;
              const tail = VOUCHER_TAIL;
              const next = on
                ? variants.map((v) => (v.includes("{voucher}") || !v.trim() ? v : v.trim() + tail))
                : variants.map((v) => v.replace(tail, "").replace(/\s*\{(voucher|uu_dai|han_dung)\}/g, ""));
              setR({ ...r, voucher, variants: next });
              setPreview(null);
            }}
          />
          🎁 Kèm mã ưu đãi riêng cho từng khách
        </label>
        )}
        {r.voucher && (
          <div className="care-form">
            <VoucherFields value={r.voucher} onChange={(voucher) => setR({ ...r, voucher })} />
            <span className="muted small">Mã chỉ được tạo khi tin thật sự gửi đi; gửi lỗi thì mã bị huỷ. Mọi biến thể phải có {"{voucher}"}.</span>
            {variants.some((v) => v.trim() && !v.includes("{voucher}")) && <span className="warn small">Có biến thể chưa chứa {"{voucher}"}</span>}
          </div>
        )}
          </>
        )}
        {mode === "event" && (
          <div className="banner small">
            Tin này gửi tự động khi bạn được giới thiệu mua lần đầu, kèm mã quà cảm ơn theo thể lệ ở tab “Giới thiệu bạn & POS”. Dùng {"{voucher}"}, {"{uu_dai}"}, {"{han_dung}"} để
            báo mã và {"{ban}"} cho tên bạn được giới thiệu.
          </div>
        )}
        {mode === "journey" && (
          <label className="check">
            <input type="checkbox" checked={!!r.stopOnReply} onChange={(e) => setR({ ...r, stopOnReply: e.target.checked })} /> Khách đã trả lời ở bước trước thì dừng các bước sau
            (nhân viên tự tiếp)
          </label>
        )}
        {r.kind === "auto" && (
          <label className="check">
            <input type="checkbox" checked={!!r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} /> Bật ngay sau khi lưu
          </label>
        )}
        <div className="form-actions">
          {mode !== "event" && (
            <button className="btn" onClick={runPreview}>
              👁 Xem trước người nhận
            </button>
          )}
          <button className="btn btn-primary" onClick={save} disabled={!canSave}>
            Lưu
          </button>
        </div>
        {preview && (
          <div className="care-preview">
            <b>
              {preview.willSend}/{preview.total} khách sẽ nhận tin
            </b>{" "}
            {mode === "journey" && <span className="muted small">(khách đang đến hạn một bước hôm nay) </span>}
            <span className="muted small">(xem trước, chưa gửi gì)</span>
            <table className="table">
              <tbody>
                {preview.members.map((m) => (
                  <tr key={m.conversationId} className={m.blocked ? "muted" : ""}>
                    <td>
                      {m.name}
                      <div className="muted small">
                        {m.accountName} · {m.reason}
                        {m.linked > 1 && ` · gộp ${m.linked} hội thoại cùng SĐT`}
                      </div>
                    </td>
                    <td className="small">{m.blocked ? <span className="tag tag-warn">{meta.reasons[m.blocked] ?? m.blocked}</span> : m.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Soạn chuỗi tin nhiều bước: mỗi bước có mốc ngày sau lần mua, các biến thể nội dung và ưu đãi riêng (tuỳ chọn). */
function StepsEditor({ meta, steps, onChange }: { meta: Meta; steps: Step[]; onChange: (s: Step[]) => void }) {
  const set = (i: number, p: Partial<Step>) => onChange(steps.map((st, j) => (j === i ? { ...st, ...p } : st)));
  return (
    <div className="care-steps">
      <b>Các bước (tính từ lần mua gần nhất; khách mua lại thì chuỗi bắt đầu lại)</b>
      <div className="muted small">
        Biến:{" "}
        {meta.vars
          .filter((v) => v.key !== "ban" && v.key !== "voucher" && v.key !== "uu_dai" && v.key !== "han_dung")
          .map((v) => `{${v.key}} = ${v.label}`)
          .join(" · ")}
      </div>
      {steps.map((st, i) => (
        <div key={i} className="care-step">
          <div className="row between">
            <label className="row gap care-step-day">
              <b>Bước {i + 1}</b> · gửi vào ngày thứ
              <input type="number" min={1} max={365} value={st.day} onChange={(e) => set(i, { day: Number(e.target.value) })} />
              sau khi mua
            </label>
            {steps.length > 1 && (
              <button className="icon-btn" title="Xoá bước" onClick={() => onChange(steps.filter((_, j) => j !== i))}>
                ✕
              </button>
            )}
          </div>
          {st.variants.map((v, k) => (
            <div key={k} className="row gap">
              <textarea rows={2} value={v} onChange={(e) => set(i, { variants: st.variants.map((x, j) => (j === k ? e.target.value : x)) })} style={{ flex: 1 }} />
              {st.variants.length > 1 && (
                <button className="icon-btn" title="Xoá biến thể" onClick={() => set(i, { variants: st.variants.filter((_, j) => j !== k) })}>
                  ✕
                </button>
              )}
            </div>
          ))}
          <div className="row gap">
            <button className="btn btn-sm" onClick={() => set(i, { variants: [...st.variants, ""] })} disabled={st.variants.length >= 10}>
              + Biến thể
            </button>
            <label className="check">
              <input
                type="checkbox"
                checked={!!st.voucher}
                onChange={(e) => {
                  const on = e.target.checked;
                  set(i, {
                    voucher: on ? { kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 } : null,
                    variants: on
                      ? st.variants.map((v) => (v.includes("{voucher}") || !v.trim() ? v : v.trim() + VOUCHER_TAIL))
                      : st.variants.map((v) => v.replace(VOUCHER_TAIL, "").replace(/\s*\{(voucher|uu_dai|han_dung)\}/g, "")),
                  });
                }}
              />
              🎁 Kèm mã ưu đãi (mã chỉ tạo khi tin gửi đi)
            </label>
          </div>
          {st.voucher && (
            <div className="care-form">
              <VoucherFields value={st.voucher} onChange={(voucher) => set(i, { voucher })} />
              {st.variants.some((v) => v.trim() && !v.includes("{voucher}")) && <span className="warn small">Có biến thể chưa chứa {"{voucher}"}</span>}
            </div>
          )}
        </div>
      ))}
      <button className="btn btn-sm" disabled={steps.length >= 6} onClick={() => onChange([...steps, { day: (steps[steps.length - 1]?.day ?? 0) + 7, variants: [""], voucher: null }])}>
        + Thêm bước
      </button>
    </div>
  );
}

function Queue({ meta }: { meta: Meta }) {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<Send[]>([]);
  const load = useCallback(() => {
    api<Send[]>("GET", `/care/sends${status ? `?status=${status}` : ""}`).then(setItems).catch((e) => toast(errText(e), "err"));
  }, [status, toast]);
  useEffect(load, [load]);
  const cancel = async (id: number) => {
    await api("POST", `/care/sends/${id}/cancel`).catch((e) => toast(errText(e), "err"));
    load();
  };
  const tick = async () => {
    try {
      const r = await api<{ queued: number; sent: number }>("POST", "/care/tick");
      toast(`Quét xong: xếp thêm ${r.queued} tin, đã gửi ${r.sent} tin`);
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <div className="card pad">
      <div className="row between">
        <div className="filters">
          {["", "queued", "sent", "skipped", "cancelled", "failed"].map((s) => (
            <button key={s} className={`chip ${status === s ? "on" : ""}`} onClick={() => setStatus(s)}>
              {s ? STATUS[s] : "Tất cả"}
            </button>
          ))}
        </div>
        <button className="btn btn-sm" onClick={tick} title="Hệ thống tự quét mỗi 10 phút và gửi mỗi 15 giây; bấm để chạy ngay">
          ↻ Quét & gửi ngay
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Khách</th>
            <th>Kịch bản</th>
            <th>Nội dung</th>
            <th>Trạng thái</th>
            <th>Thời điểm</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr key={s.id}>
              <td>
                {s.customerName}
                <div className="muted small">{s.accountName}</div>
              </td>
              <td className="small">{s.ruleName}</td>
              <td className="small care-text">{s.text}</td>
              <td>
                <span className={`tag ${s.status === "sent" ? "tag-me" : s.status === "failed" ? "tag-warn" : ""}`}>{STATUS[s.status]}</span>
                {s.reason && <div className="muted small">{meta.reasons[s.reason] ?? s.reason}</div>}
              </td>
              <td className="muted small">{fmtDateTime(s.sentAt ?? s.scheduledAt)}</td>
              <td>
                {s.status === "queued" && (
                  <button className="btn btn-sm" onClick={() => cancel(s.id)}>
                    Huỷ
                  </button>
                )}
              </td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={6} className="muted small">
                Chưa có tin nào.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Services({ canPos, canCare }: { canPos: boolean; canCare: boolean }) {
  const toast = useToast();
  const [items, setItems] = useState<Service[]>([]);
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<{ imported: number; errorCount: number; errors: { line: number; error: string }[] } | null>(null);
  const load = useCallback(() => {
    api<Service[]>("GET", "/care/services").then(setItems).catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(load, [load]);
  const add = async () => {
    try {
      await api("POST", "/care/services", { name, recallDays: days ? Number(days) : null });
      setName("");
      setDays("");
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const update = async (s: Service, patch: Partial<Service>) => {
    try {
      await api("PUT", `/care/services/${s.id}`, { name: s.name, recallDays: s.recallDays, active: !!s.active, ...patch, ...(patch.active !== undefined ? { active: !!patch.active } : {}) });
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const doImport = async () => {
    try {
      setResult(await api("POST", "/care/purchases/import", { csv }));
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <div className="two-col">
      <div className="card pad">
        <h4>Dịch vụ / sản phẩm và chu kỳ nhắc</h4>
        <p className="muted small">Chu kỳ = sau bao nhiêu ngày thì nhắc khách quay lại (VD: gội đầu 30, cạo vôi 180). Để trống nếu không nhắc.</p>
        <div className="row gap">
          <input placeholder="Tên dịch vụ" value={name} onChange={(e) => setName(e.target.value)} />
          <input placeholder="Số ngày" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} style={{ width: 100 }} />
          <button className="btn btn-primary" onClick={add} disabled={!name.trim()}>
            Thêm
          </button>
        </div>
        <table className="table">
          <tbody>
            {items.map((s) => (
              <tr key={s.id} className={s.active ? "" : "muted"}>
                <td>{s.name}</td>
                <td>
                  <input
                    style={{ width: 90 }}
                    defaultValue={s.recallDays ?? ""}
                    placeholder="—"
                    onBlur={(e) => {
                      const v = e.target.value.trim() ? Number(e.target.value) : null;
                      if (v !== s.recallDays) void update(s, { recallDays: v });
                    }}
                  />{" "}
                  <span className="muted small">ngày</span>
                </td>
                <td>
                  <label className="check">
                    <input type="checkbox" checked={!!s.active} onChange={(e) => update(s, { active: e.target.checked ? 1 : 0 })} /> Dùng
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canPos && (
      <div className="card pad">
        <h4>Nhập lần mua từ file (CSV)</h4>
        <p className="muted small">
          Mỗi dòng: <code>số điện thoại, dịch vụ, ngày, số tiền</code>. Ngày dạng 2026-12-02 hoặc 02/12/2026. Khớp khách theo SĐT đã lưu trong hội thoại. Dịch vụ chưa có sẽ được tạo mới. Nhập lại cùng
          file không bị trùng.
        </p>
        <textarea rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"sdt,dich_vu,ngay,so_tien\n0901234567,Gội đầu dưỡng sinh,2026-10-01,250000"} />
        <button className="btn btn-primary" onClick={doImport} disabled={!csv.trim()}>
          Nhập
        </button>
        {result && (
          <div className="small">
            Đã nhập <b>{result.imported}</b> lần mua. {result.errorCount > 0 && <span className="warn">{result.errorCount} dòng lỗi:</span>}
            <ul>
              {result.errors.map((e) => (
                <li key={e.line}>
                  Dòng {e.line}: {e.error}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

function SettingsTab({ accounts }: { accounts: ZaloAccount[] }) {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [paused, setPaused] = useState<Record<string, { reason: string; at: number }>>({});
  const [kw, setKw] = useState("");
  const load = useCallback(() => {
    api<{ settings: Settings; paused: typeof paused }>("GET", "/care/settings")
      .then((r) => {
        setS(r.settings);
        setPaused(r.paused);
        setKw(r.settings.optOutKeywords.join("\n"));
      })
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(load, [load]);
  if (!s) return null;
  const save = async (next: Settings) => {
    try {
      const r = await api<{ settings: Settings }>("PUT", "/care/settings", next);
      setS(r.settings);
      toast("Đã lưu cài đặt");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const num = (k: keyof Settings, label: string, unit: string) => (
    <label>
      {label}
      <div className="row gap">
        <input type="number" value={s[k] as number} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} style={{ width: 110 }} />
        <span className="muted small">{unit}</span>
      </div>
    </label>
  );
  const resume = async (id: string) => {
    await api("POST", `/care/accounts/${id}/resume`).catch((e) => toast(errText(e), "err"));
    load();
  };
  return (
    <div className="two-col">
      <div className="card pad form">
        <label className="check care-switch">
          <input type="checkbox" checked={s.enabled} onChange={(e) => save({ ...s, enabled: e.target.checked })} />
          <b>{s.enabled ? "Đang BẬT gửi tin tự động" : "Đang TẮT gửi tin tự động (dừng khẩn toàn hệ thống)"}</b>
        </label>
        <div className="row gap">
          <label>
            Giờ yên lặng từ
            <input type="time" value={s.quietStart} onChange={(e) => setS({ ...s, quietStart: e.target.value })} />
          </label>
          <label>
            đến
            <input type="time" value={s.quietEnd} onChange={(e) => setS({ ...s, quietEnd: e.target.value })} />
          </label>
        </div>
        {num("accountDailyCap", "Tối đa mỗi số Zalo / ngày", "tin")}
        <div className="row gap">
          {num("minGapSec", "Giãn cách giữa 2 tin, từ", "giây")}
          {num("maxGapSec", "đến", "giây")}
        </div>
        {num("perCustomerPerWeek", "Tối đa mỗi khách / 7 ngày", "tin")}
        {num("cooldownDays", "Nghỉ giữa 2 kịch bản khác nhau cho cùng khách (trừ sinh nhật)", "ngày")}
        {num("recentChatHours", "Không chen vào khi khách/nhân viên vừa trò chuyện trong", "giờ")}
        {num("maxQueueHours", "Tin chờ quá lâu thì bỏ sau", "giờ")}
        <button className="btn btn-primary" onClick={() => save({ ...s, optOutKeywords: kw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) })}>
          Lưu cài đặt
        </button>
      </div>
      <div className="card pad form">
        <h4>Từ khoá từ chối nhận tin</h4>
        <p className="muted small">Khách nhắn đúng nguyên câu (không phân biệt dấu, hoa thường) thì ngưng gửi tin tự động cho khách đó. Mỗi dòng một câu.</p>
        <textarea rows={8} value={kw} onChange={(e) => setKw(e.target.value)} />
        <h4>Số Zalo bị tạm dừng</h4>
        <p className="muted small">Hệ thống tự dừng gửi trên số nào gặp lỗi 3 lần liên tiếp (có thể bị Zalo hạn chế). Kiểm tra số đó trên điện thoại trước khi bật lại.</p>
        {Object.keys(paused).length === 0 && <p className="muted small">Không có.</p>}
        {Object.entries(paused).map(([id, p]) => (
          <div key={id} className="row between">
            <span>
              <b>{accounts.find((a) => String(a.id) === id)?.displayName ?? `#${id}`}</b>
              <div className="muted small">
                {p.reason} · {fmtDateTime(p.at)}
              </div>
            </span>
            <button className="btn btn-sm" onClick={() => resume(id)}>
              Bật lại
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
