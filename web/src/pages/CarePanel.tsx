import { useCallback, useEffect, useState } from "react";
import { api, fmtDate, fmtDateTime, fmtVnd, type User, can } from "../api.ts";
import { errText, Modal, useToast } from "../components/ui.tsx";
import { RedeemModal, VoucherFields, VoucherStatus, type Voucher, type VoucherSpec } from "./admin/CareVouchers.tsx";

type Service = { id: number; name: string; recallDays: number | null; active: number };
type CareInfo = {
  birthDate: string | null;
  optOut: boolean;
  optOutAt: number | null;
  linked: { id: number; accountName: string; lastMessageAt: number | null }[];
  purchases: { id: number; serviceName: string | null; amountVnd: number | null; performedAt: number; note: string | null; source: string; createdBy: string | null }[];
  sends: { id: number; status: string; reason: string | null; text: string; scheduledAt: number; sentAt: number | null; ruleName: string }[];
  vouchers: Voucher[];
};
type ReferralInfo = {
  enabled: boolean;
  code: string;
  referredBy: { referrerName: string; createdAt: number; welcomeVoucher: string | null } | null;
  referred: { id: number; name: string; status: "pending" | "rewarded"; rewardVoucher: string | null }[];
};

const STATUS: Record<string, string> = { queued: "⏳ Chờ gửi", sent: "✅ Đã gửi", skipped: "⏭ Bỏ qua", cancelled: "✕ Đã huỷ", failed: "⚠️ Lỗi" };
const today = () => new Date().toLocaleDateString("sv-SE");

/** Thông tin chăm sóc khách trong khung chat: ngày sinh, lần mua, từ chối nhận tin, tin tự động. */
export function CarePanel({ convId, readOnly }: { convId: number; readOnly: boolean }) {
  const toast = useToast();
  const [info, setInfo] = useState<CareInfo | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ serviceId: "", date: today(), amountVnd: "", note: "" });
  const [birth, setBirth] = useState("");
  const [ref, setRef] = useState<ReferralInfo | null>(null);
  const [refCode, setRefCode] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [redeem, setRedeem] = useState<Voucher | null>(null);
  const [issuing, setIssuing] = useState<VoucherSpec | null>(null);

  const load = useCallback(() => {
    api<CareInfo>("GET", `/conversations/${convId}/care`)
      .then((i) => {
        setInfo(i);
        setBirth(i.birthDate ?? "");
      })
      .catch(() => setInfo(null));
    api<ReferralInfo>("GET", `/conversations/${convId}/referral`)
      .then(setRef)
      .catch(() => setRef(null));
  }, [convId]);
  useEffect(() => {
    load();
    api<Service[]>("GET", "/care/services").then(setServices).catch(() => {});
    api<User>("GET", "/me")
      .then((u) => setIsAdmin(can(u, "VOUCHER_MANAGE")))
      .catch(() => {});
  }, [load]);

  const applyReferral = async () => {
    try {
      setRef(await api<ReferralInfo>("POST", `/conversations/${convId}/referral`, { code: refCode }));
      setRefCode("");
      load();
      toast("Đã ghi nhận giới thiệu, khách nhận quà chào mừng");
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const issue = async () => {
    if (!issuing) return;
    try {
      const v = await api<Voucher>("POST", `/conversations/${convId}/vouchers`, issuing);
      setIssuing(null);
      load();
      toast(`Đã cấp mã ${v.code}`);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const patch = async (b: object) => {
    try {
      setInfo(await api<CareInfo>("PATCH", `/conversations/${convId}/care`, b));
      toast("Đã lưu");
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const addPurchase = async () => {
    try {
      setInfo(
        await api<CareInfo>("POST", `/conversations/${convId}/purchases`, {
          serviceId: form.serviceId ? Number(form.serviceId) : null,
          date: form.date,
          amountVnd: form.amountVnd ? Number(form.amountVnd.replace(/\D/g, "")) : null,
          note: form.note,
        }),
      );
      setAdding(false);
      setForm({ serviceId: "", date: today(), amountVnd: "", note: "" });
      toast("Đã ghi nhận lần mua");
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const removePurchase = async (pid: number) => {
    if (!confirm("Xoá lần mua này?")) return;
    try {
      setInfo(await api<CareInfo>("DELETE", `/conversations/${convId}/purchases/${pid}`));
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  if (!info) return null;
  const pending = info.sends.filter((s) => s.status === "queued");

  return (
    <div className="care-panel">
      <h4>🤖 Chăm sóc khách</h4>
      {info.linked.length > 0 && (
        <div className="care-linked small" title="Các hội thoại có cùng SĐT được coi là một khách: lần mua, mã ưu đãi, ngày sinh, từ chối nhận tin dùng chung; tin tự động chỉ gửi một lần qua số khách nhắn gần nhất.">
          🔗 Cùng khách (trùng SĐT) với hội thoại trên số {info.linked.map((l) => l.accountName).join(", ")}. Lần mua, mã ưu đãi, ngày sinh dùng chung.
        </div>
      )}
      <label>
        Ngày sinh
        <div className="row gap">
          <input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} disabled={readOnly} />
          {!readOnly && birth !== (info.birthDate ?? "") && (
            <button className="btn btn-sm" onClick={() => patch({ birthDate: birth })}>
              Lưu
            </button>
          )}
        </div>
      </label>
      <label className="check">
        <input type="checkbox" checked={info.optOut} disabled={readOnly} onChange={(e) => patch({ optOut: e.target.checked })} />
        Không nhận tin tự động
      </label>
      {info.optOut && info.optOutAt && <div className="muted small">Từ {fmtDateTime(info.optOutAt)}</div>}

      <div className="row between">
        <b className="small">Lần mua / dịch vụ ({info.purchases.length})</b>
        {!readOnly && !adding && (
          <button className="btn btn-sm" onClick={() => setAdding(true)}>
            + Ghi nhận
          </button>
        )}
      </div>
      {adding && (
        <div className="care-form">
          <select value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
            <option value="">— Dịch vụ / sản phẩm —</option>
            {services
              .filter((s) => s.active)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.recallDays ? ` (nhắc sau ${s.recallDays} ngày)` : ""}
                </option>
              ))}
          </select>
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          <input placeholder="Số tiền (đ)" inputMode="numeric" value={form.amountVnd} onChange={(e) => setForm({ ...form, amountVnd: e.target.value })} />
          <input placeholder="Ghi chú" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          <div className="row gap">
            <button className="btn btn-primary btn-sm" onClick={addPurchase} disabled={!form.date}>
              Lưu
            </button>
            <button className="btn btn-sm" onClick={() => setAdding(false)}>
              Huỷ
            </button>
          </div>
        </div>
      )}
      <ul className="log">
        {info.purchases.length === 0 && <li className="muted small">Chưa có lần mua nào. Ghi nhận để hệ thống biết khi nào nên nhắc khách quay lại.</li>}
        {info.purchases.map((p) => (
          <li key={p.id}>
            <b>{p.serviceName ?? "Mua hàng"}</b> {p.amountVnd != null && <span className="muted">· {fmtVnd(p.amountVnd)}</span>}
            {!readOnly && (
              <button className="tag-x" title="Xoá" onClick={() => removePurchase(p.id)}>
                ✕
              </button>
            )}
            <div className="muted small">
              {fmtDate(p.performedAt)}
              {p.source === "import" ? " · import" : p.createdBy ? ` · ${p.createdBy}` : ""}
              {p.note ? ` · ${p.note}` : ""}
            </div>
          </li>
        ))}
      </ul>

      <div className="row between">
        <b className="small">🎁 Mã ưu đãi ({info.vouchers.filter((v) => v.status === "issued").length} còn hiệu lực)</b>
        {isAdmin && !issuing && (
          <button className="btn btn-sm" onClick={() => setIssuing({ kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 })}>
            + Cấp mã
          </button>
        )}
      </div>
      <ul className="log">
        {info.vouchers.length === 0 && <li className="muted small">Chưa có mã nào.</li>}
        {info.vouchers.slice(0, 6).map((v) => (
          <li key={v.code}>
            <code>{v.code}</code> <VoucherStatus v={v} />
            {v.status === "issued" && !readOnly && (
              <button className="btn btn-sm" style={{ marginLeft: 6 }} onClick={() => setRedeem(v)}>
                Dùng
              </button>
            )}
            <div className="muted small">
              {v.offer} · hạn {fmtDate(v.expiresAt)}
              {v.status === "redeemed" && v.discountVnd != null && ` · đã giảm ${fmtVnd(v.discountVnd)}`}
            </div>
          </li>
        ))}
      </ul>

      {ref && (
        <>
          <b className="small">🤝 Giới thiệu bạn bè {!ref.enabled && <span className="muted">(đang tắt)</span>}</b>
          <div className="small">
            Mã của khách: <code>{ref.code}</code>
            {ref.referred.length > 0 && (
              <span className="muted">
                {" "}
                · đã giới thiệu {ref.referred.length} người ({ref.referred.filter((r) => r.status === "rewarded").length} đã mua)
              </span>
            )}
          </div>
          {ref.referredBy ? (
            <div className="muted small">Được giới thiệu bởi {ref.referredBy.referrerName}</div>
          ) : (
            ref.enabled &&
            !readOnly &&
            info.purchases.length === 0 && (
              <div className="row gap">
                <input placeholder="Khách mới báo mã giới thiệu" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase())} />
                <button className="btn btn-sm" disabled={refCode.trim().length < 3} onClick={applyReferral}>
                  Ghi nhận
                </button>
              </div>
            )
          )}
        </>
      )}

      {info.sends.length > 0 && (
        <>
          <b className="small">Tin tự động {pending.length ? `(${pending.length} đang chờ)` : ""}</b>
          <ul className="log">
            {info.sends.slice(0, 5).map((s) => (
              <li key={s.id}>
                <span className="small">{STATUS[s.status] ?? s.status}</span> <span className="muted small">· {s.ruleName}</span>
                <div className="small care-text">{s.text}</div>
                <div className="muted small">{fmtDateTime(s.sentAt ?? s.scheduledAt)}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {redeem && (
        <RedeemModal
          v={redeem}
          onClose={() => setRedeem(null)}
          onDone={() => {
            setRedeem(null);
            load();
          }}
        />
      )}
      {issuing && (
        <Modal title="Cấp mã ưu đãi cho khách" onClose={() => setIssuing(null)} width={560}>
          <div className="form">
            <VoucherFields value={issuing} onChange={setIssuing} />
            <span className="muted small">Mã được tạo ngay, hệ thống không tự nhắn. Bạn tự báo mã cho khách trong khung chat.</span>
            <div className="form-actions">
              <button className="btn" onClick={() => setIssuing(null)}>
                Huỷ
              </button>
              <button className="btn btn-primary" onClick={issue}>
                Cấp mã
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
