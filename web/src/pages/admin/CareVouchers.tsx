import { useCallback, useEffect, useState } from "react";
import { api, fmtDate, fmtDateTime, fmtVnd } from "../../api.ts";
import { errText, Modal, useToast } from "../../components/ui.tsx";

export type VoucherSpec = { kind: "percent" | "amount"; value: number; validDays: number; minSpendVnd: number };
export type Voucher = {
  code: string;
  conversationId: number;
  customerName: string;
  kind: "percent" | "amount";
  value: number;
  offer: string;
  source: string;
  ruleName: string | null;
  note: string | null;
  issuedAt: number;
  expiresAt: number;
  status: "issued" | "redeemed" | "expired" | "void";
  redeemedAt: number | null;
  redeemedBy: string | null;
  billVnd: number | null;
  discountVnd: number | null;
  voidReason: string | null;
  minSpendVnd: number;
  redeemNote: string | null;
  redeemSource: "salekit" | "pos" | null;
  issuedBy: string | null;
  /** Nguồn: tên kịch bản, quà giới thiệu, cấp tay… */
  origin: string;
};
export type VoucherEvent = { action: "issued" | "redeemed" | "unredeemed" | "extended" | "void"; detail: Record<string, unknown> | null; createdAt: number; actorName: string | null };
/** Kết quả tra một mã: kèm lịch sử và quyền của người xem. */
export type VoucherDetail = Voucher & { events: VoucherEvent[]; canRedeem: boolean; chatId: number | null };

export const VOUCHER_STATUS: Record<Voucher["status"], string> = { issued: "Còn hiệu lực", redeemed: "Đã dùng", expired: "Hết hạn", void: "Đã huỷ" };
const statusClass = (s: Voucher["status"]) => (s === "issued" ? "tag-me" : s === "redeemed" ? "tag-acc" : "tag-warn");

export function VoucherStatus({ v }: { v: Voucher }) {
  return <span className={`tag ${statusClass(v.status)}`}>{VOUCHER_STATUS[v.status]}</span>;
}

/** Ô nhập: loại ưu đãi, giá trị, hạn dùng, đơn tối thiểu. */
export function VoucherFields({ value, onChange }: { value: VoucherSpec; onChange: (v: VoucherSpec) => void }) {
  const set = (p: Partial<VoucherSpec>) => onChange({ ...value, ...p });
  return (
    <div className="row gap wrap">
      <label>
        Loại
        <select value={value.kind} onChange={(e) => set({ kind: e.target.value as VoucherSpec["kind"], value: e.target.value === "percent" ? 10 : 50000 })}>
          <option value="percent">Giảm %</option>
          <option value="amount">Giảm tiền</option>
        </select>
      </label>
      <label>
        {value.kind === "percent" ? "Giảm (%)" : "Giảm (₫)"}
        <input type="number" value={value.value} min={1} max={value.kind === "percent" ? 50 : undefined} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 110 }} />
      </label>
      <label>
        Hạn dùng (ngày)
        <input type="number" value={value.validDays} min={1} max={365} onChange={(e) => set({ validDays: Number(e.target.value) })} style={{ width: 90 }} />
      </label>
      <label>
        Hoá đơn tối thiểu (₫)
        <input type="number" value={value.minSpendVnd} min={0} onChange={(e) => set({ minSpendVnd: Number(e.target.value) })} style={{ width: 120 }} />
      </label>
    </div>
  );
}

/** Hộp nhập số tiền hoá đơn để dùng mã. */
export function RedeemModal({ v, onClose, onDone }: { v: Voucher; onClose: () => void; onDone: (v: Voucher) => void }) {
  const toast = useToast();
  const [bill, setBill] = useState("");
  const [note, setNote] = useState("");
  const billVnd = Number(bill.replace(/\D/g, "")) || 0;
  const discount = v.kind === "percent" ? Math.floor((billVnd * v.value) / 100) : Math.min(v.value, billVnd);
  const submit = async () => {
    try {
      const r = await api<Voucher>("POST", `/vouchers/${v.code}/redeem`, { billVnd, note: note.trim() || undefined });
      toast(`Đã dùng mã ${v.code}: giảm ${fmtVnd(r.discountVnd)}`);
      onDone(r);
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <Modal title={`Dùng mã ${v.code}`} onClose={onClose} width={420}>
      <div className="form">
        <div>
          <b>{v.customerName}</b> · {v.offer}
          <div className="muted small">Hạn đến {fmtDate(v.expiresAt)}</div>
        </div>
        <label>
          Tổng hoá đơn (₫)
          <input autoFocus inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value)} placeholder="VD: 500000" />
        </label>
        <label>
          Ghi chú (số hoá đơn, dịch vụ…)
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="VD: HĐ 0012 – gội dưỡng sinh" />
        </label>
        {billVnd > 0 && billVnd < v.minSpendVnd && <div className="err-line small">Hoá đơn chưa đạt tối thiểu {fmtVnd(v.minSpendVnd)}</div>}
        {billVnd > 0 && (
          <div>
            Giảm <b>{fmtVnd(discount)}</b> · Khách trả <b>{fmtVnd(billVnd - discount)}</b>
          </div>
        )}
        <span className="muted small">Hệ thống tự ghi nhận một lần mua cho khách (để đo khách quay lại).</span>
        <div className="form-actions">
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={billVnd <= 0 || billVnd < v.minSpendVnd} onClick={submit}>
            Xác nhận dùng mã
          </button>
        </div>
      </div>
    </Modal>
  );
}

type ReferralSettings = { enabled: boolean; maxPerMonth: number; welcome: VoucherSpec; reward: VoucherSpec };
type ReferralRow = {
  id: number;
  code: string;
  status: "pending" | "rewarded";
  createdAt: number;
  rewardedAt: number | null;
  referrerName: string;
  referredName: string;
  welcomeVoucher: string | null;
  rewardVoucher: string | null;
};

export function ReferralTab({ canPos = true }: { canPos?: boolean }) {
  const toast = useToast();
  const [s, setS] = useState<ReferralSettings | null>(null);
  const [stats, setStats] = useState<{ total: number; rewarded: number; last30Days: number } | null>(null);
  const [rows, setRows] = useState<ReferralRow[]>([]);
  const [integ, setInteg] = useState<{ enabled: boolean; last4?: string; createdAt?: number } | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [thanks, setThanks] = useState<{ id: number; name: string; enabled: boolean }[]>([]);
  const load = useCallback(() => {
    api<{ id: number; name: string; segment: string; enabled: boolean }[]>("GET", "/care/rules")
      .then((rs) => setThanks(rs.filter((r) => r.segment === "referral_thanks")))
      .catch(() => {});
    api<{ settings: ReferralSettings; stats: typeof stats }>("GET", "/care/referral/settings")
      .then((r) => {
        setS(r.settings);
        setStats(r.stats);
      })
      .catch((e) => toast(errText(e), "err"));
    api<ReferralRow[]>("GET", "/care/referrals").then(setRows).catch(() => {});
    if (canPos) api<typeof integ>("GET", "/care/integration").then(setInteg).catch(() => {});
  }, [toast, canPos]);
  useEffect(load, [load]);
  if (!s) return null;
  const save = async (next: ReferralSettings) => {
    try {
      const r = await api<{ settings: ReferralSettings }>("PUT", "/care/referral/settings", next);
      setS(r.settings);
      toast("Đã lưu");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const createThanks = async () => {
    try {
      await api("POST", "/care/rules", {
        name: "Cảm ơn người giới thiệu",
        kind: "auto",
        segment: "referral_thanks",
        enabled: true,
        variants: [
          "Cảm ơn {ten} đã giới thiệu {ban} đến shop ạ! Shop gửi {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} nhé.",
          "{ten} ơi, {ban} vừa ghé shop nhờ {ten} giới thiệu đó ạ. Shop cảm ơn {ten} bằng mã {voucher} ({uu_dai}), hạn {han_dung} ạ.",
        ],
      });
      toast("Đã bật tin cảm ơn người giới thiệu");
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const activeThanks = thanks.find((t) => t.enabled);
  const genToken = async () => {
    if (integ?.enabled && !confirm("Tạo khoá mới thì khoá cũ hết hiệu lực ngay. Tiếp tục?")) return;
    try {
      const r = await api<{ token: string }>("POST", "/care/integration/token");
      setNewToken(r.token);
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const revoke = async () => {
    if (!confirm("Thu hồi khoá? Phần mềm POS sẽ không gửi dữ liệu được nữa.")) return;
    await api("DELETE", "/care/integration/token").catch((e) => toast(errText(e), "err"));
    setNewToken(null);
    load();
  };
  return (
    <>
      <div className="two-col">
        <div className="card pad form">
          <h4>Giới thiệu bạn bè</h4>
          <p className="muted small">
            Mỗi khách có một mã giới thiệu (xem trong khung chat, hoặc chèn vào tin bằng biến {"{ma_gioi_thieu}"}). Bạn mới báo mã → nhận <b>quà chào mừng</b> ngay. Khi bạn mới <b>mua lần đầu</b> → người
            giới thiệu nhận <b>quà cảm ơn</b>. Chặn tự giới thiệu và người đã từng mua.
          </p>
          <label className="check care-switch">
            <input type="checkbox" checked={s.enabled} onChange={(e) => save({ ...s, enabled: e.target.checked })} />
            <b>{s.enabled ? "Đang bật" : "Đang tắt — duyệt thể lệ trước khi bật"}</b>
          </label>
          <b className="small">Quà chào mừng cho bạn mới</b>
          <VoucherFields value={s.welcome} onChange={(welcome) => setS({ ...s, welcome })} />
          <b className="small">Quà cảm ơn cho người giới thiệu</b>
          <VoucherFields value={s.reward} onChange={(reward) => setS({ ...s, reward })} />
          <label>
            Mỗi khách giới thiệu tối đa / tháng
            <input type="number" min={1} max={100} value={s.maxPerMonth} onChange={(e) => setS({ ...s, maxPerMonth: Number(e.target.value) })} style={{ width: 100 }} />
          </label>
          <button className="btn btn-primary" onClick={() => save(s)}>
            Lưu
          </button>
          <div className="care-form">
            <b className="small">💬 Tự nhắn cảm ơn người giới thiệu</b>
            {activeThanks ? (
              <span className="small">
                ✅ Đang bật: kịch bản “{activeThanks.name}”. Khi bạn được giới thiệu mua lần đầu, hệ thống nhắn người giới thiệu kèm mã quà cảm ơn (theo nhịp an toàn). Sửa nội dung ở tab “Kịch bản”.
              </span>
            ) : (
              <>
                <span className="muted small">
                  {thanks.length ? "Kịch bản cảm ơn đang tắt (bật lại ở tab “Kịch bản”)." : "Chưa bật: người giới thiệu chỉ nhận mã, nhân viên tự báo."} Bật để hệ thống tự nhắn kèm mã quà.
                </span>
                {!thanks.length && (
                  <button className="btn btn-sm" onClick={createThanks}>
                    Bật tin cảm ơn (nội dung mẫu)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="card pad">
          <h4>
            Lượt giới thiệu {stats && <span className="muted small">· {stats.total} lượt, {stats.rewarded} đã thành khách, {stats.last30Days} trong 30 ngày</span>}
          </h4>
          <table className="table">
            <thead>
              <tr>
                <th>Người giới thiệu</th>
                <th>Bạn mới</th>
                <th>Trạng thái</th>
                <th>Ngày</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.referrerName}
                    {r.rewardVoucher && <div className="muted small">Quà: {r.rewardVoucher}</div>}
                  </td>
                  <td>
                    {r.referredName}
                    {r.welcomeVoucher && <div className="muted small">Quà: {r.welcomeVoucher}</div>}
                  </td>
                  <td>
                    <span className={`tag ${r.status === "rewarded" ? "tag-me" : ""}`}>{r.status === "rewarded" ? "Đã mua – đã thưởng" : "Chờ mua lần đầu"}</span>
                  </td>
                  <td className="muted small">{fmtDate(r.createdAt)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted small">
                    Chưa có lượt giới thiệu.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {canPos && (
      <div className="card pad form" style={{ marginTop: 16 }}>
        <h4>Kết nối phần mềm bán hàng (POS, VD ZENPOS)</h4>
        <p className="muted small">
          Phần mềm POS gửi mỗi hoá đơn về <code>POST /api/integrations/purchases</code> kèm header <code>x-api-key</code>. Hệ thống khớp khách theo SĐT, ghi nhận lần mua (để nhắc quay lại đúng chu kỳ) và
          đánh dấu mã ưu đãi đã dùng. Tài liệu cho bên kỹ thuật: <code>docs/tich-hop-pos.md</code>.
        </p>
        <div className="row gap wrap">
          {integ?.enabled ? (
            <span>
              Đang có khoá kết thúc bằng <code>…{integ.last4}</code>, tạo lúc {integ.createdAt ? fmtDateTime(integ.createdAt) : ""}
            </span>
          ) : (
            <span className="muted">Chưa có khoá.</span>
          )}
          <button className="btn btn-sm" onClick={genToken}>
            {integ?.enabled ? "Tạo khoá mới" : "Tạo khoá"}
          </button>
          {integ?.enabled && (
            <button className="btn btn-sm btn-danger" onClick={revoke}>
              Thu hồi
            </button>
          )}
        </div>
        {newToken && (
          <div className="banner banner-info">
            Khoá mới (chỉ hiện <b>một lần</b>, hãy sao chép và lưu ở nơi an toàn):
            <div className="row gap">
              <code className="care-token">{newToken}</code>
              <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(newToken).then(() => toast("Đã sao chép"))}>
                Sao chép
              </button>
            </div>
          </div>
        )}
      </div>
      )}
    </>
  );
}
