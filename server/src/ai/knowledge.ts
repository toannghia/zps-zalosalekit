/**
 * Kiến thức cho AI và nhận biết lúc phải trả cho người — chuyển từ ZPS Bot (src/agents/text.js, intent-router.js,
 * knowledge/index.js): tách từ tiếng Việt có/không dấu, tìm đoạn kiến thức liên quan bằng BM25, quy tắc chuyển nhân viên.
 */

const STOP = new Set(
  "a ah ak anh ban be bi bo cac cai can cho chi co cua da dang day de den di do duoc gi giup ha hay hoi khi khong la lam luc ma minh mot muon nay neu nha nhe nhieu nhu nhung o oi roi sao se shop the thi toi tu va vay ve voi vui xin em ad ok uh vang".split(
    " ",
  ),
);

/** Bỏ dấu, thường hoá: "Đổi trả" → "doi tra". */
export function strip(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

const words = (s: string) =>
  strip(s)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Từ đơn (bỏ từ dừng) + cặp từ liền nhau (giữ nghĩa tiếng Việt: "doi_tra", "giao_hang"). */
export function tokens(s: string): string[] {
  const w = words(s);
  const out = w.filter((x) => !STOP.has(x) && x.length > 1);
  for (let i = 0; i < w.length - 1; i++) out.push(`${w[i]}_${w[i + 1]}`);
  return out;
}

/** Chia tài liệu dài thành đoạn ~600 ký tự theo đoạn văn. */
export function chunk(text: string, size = 600): string[] {
  const paras = text
    .split(/\n\s*\n|\n(?=[-•*#\d]+[.)]?\s)/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const p of paras) {
    if (cur && (cur + "\n" + p).length > size) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur}\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

export type KnowledgeDoc = { id: number; title: string; content: string };
export type KnowledgeHit = { docId: number; title: string; content: string; score: number };

/** BM25 trên các đoạn của tài liệu kiến thức. Tài liệu ít (vài trăm) nên tính ngay, không cần chỉ mục. */
export function searchKnowledge(docs: KnowledgeDoc[], query: string, k = 4): KnowledgeHit[] {
  const q = [...new Set(tokens(query))];
  if (!q.length) return [];
  const parts = docs.flatMap((d) =>
    chunk(`${d.title}\n${d.content}`).map((c) => {
      const tf: Record<string, number> = {};
      for (const t of tokens(c)) tf[t] = (tf[t] ?? 0) + 1;
      return { doc: d, content: c, tf, len: Object.values(tf).reduce((a, b) => a + b, 0) };
    }),
  );
  if (!parts.length) return [];
  const avg = parts.reduce((a, p) => a + p.len, 0) / parts.length;
  const N = parts.length;
  const k1 = 1.4;
  const b = 0.75;
  const df: Record<string, number> = {};
  for (const t of q) df[t] = parts.filter((p) => p.tf[t]).length;
  return parts
    .map((p) => {
      let s = 0;
      for (const t of q) {
        const f = p.tf[t];
        if (!f) continue;
        const idf = Math.log(1 + (N - df[t]! + 0.5) / (df[t]! + 0.5));
        s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * p.len) / avg))) * (t.includes("_") ? 1.5 : 1);
      }
      return { docId: p.doc.id, title: p.doc.title, content: p.content, score: s };
    })
    .filter((x) => x.score > 0.8)
    .sort((x, y) => y.score - x.score)
    .slice(0, k);
}

// ---------------- Khi nào trả cho nhân viên ----------------

export type HandoffKind = "human_request" | "complaint" | "negotiation" | "unsure";

export const HANDOFF_LABEL: Record<HandoffKind, string> = {
  human_request: "Khách muốn gặp nhân viên",
  complaint: "Khách khiếu nại / bực tức",
  negotiation: "Khách mặc cả, xin giảm giá",
  unsure: "AI không chắc câu trả lời",
};

const RULES: [Exclude<HandoffKind, "unsure">, RegExp][] = [
  [
    "human_request",
    /talk to (a |an )?(human|person|staff|agent)|real person|(gap|noi chuyen|chat|ket noi|chuyen|goi).{0,12}(nhan vien|nguoi that|tu van vien|admin|quan ly|chu shop)|nhan vien.{0,10}(dau|oi|ho tro)|gap nguoi|nguoi that|khong (muon|can) (noi|chat) voi (may|bot|ai)|(may|bot|robot) tra loi/,
  ],
  [
    "complaint",
    /khieu nai|buc minh|buc qua|that vong|lua dao|te qua|qua te|hang loi|bi loi|hu hong|giao sai|thieu hang|khong hai long|phan nan|boc phot|hoan tien|tra lai tien|den bu|boi thuong|lam an kieu|chan qua|tuc qua|dien qua|vo trach nhiem|danh gia 1 sao/,
  ],
  [
    "negotiation",
    /(giam|bot|bon|bot cho|bot di) (gia|chut|xiu|it|them|duoc khong|nhe|di)|re hon|re (chut|xiu|nua)|chiet khau|mac ca|tra gia|gia (tot|mem|yeu) hon|gia (si|buon)|fix gia|lay re|bot (\d+|cho|duoc)|giam (them|\d+)|co (bot|giam) (khong|ko|k)|xin (gia|giam|bot|uu dai)|lay (\d+|nhieu).{0,15}(giam|bot)/,
  ],
];
for (const r of RULES) r[1] = new RegExp(`\\b(?:${r[1].source})\\b`);

/** Tin khách thuộc trường hợp phải trả cho người (theo các loại đang bật), hoặc null. */
export function detectHandoff(text: string, enabled: Record<HandoffKind, boolean>): Exclude<HandoffKind, "unsure"> | null {
  const s = strip(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (const [kind, re] of RULES) if (enabled[kind] && re.test(s)) return kind;
  return null;
}

/** AI tự báo cần chuyển nhân viên bằng dấu hiệu này (xem prompt.ts). */
export const HANDOFF_MARKER = "[[CHUYEN_NHAN_VIEN";

/** Tách câu trả lời của AI: có dấu hiệu chuyển nhân viên thì lấy lý do, phần còn lại là lời nhắn cho khách (nếu có). */
export function parseAiReply(raw: string): { text: string; handoff: { kind: HandoffKind; note: string } | null } {
  const i = raw.indexOf(HANDOFF_MARKER);
  if (i < 0) return { text: raw.trim(), handoff: null };
  const end = raw.indexOf("]]", i);
  const inner = raw.slice(i + HANDOFF_MARKER.length, end < 0 ? undefined : end).replace(/^[:\s]+/, "");
  const [code, ...rest] = inner.split(/[:|]/);
  const c = (code ?? "").trim().toLowerCase();
  const kind: HandoffKind = c === "human_request" || c === "complaint" || c === "negotiation" ? c : "unsure";
  const text = (raw.slice(0, i) + (end < 0 ? "" : raw.slice(end + 2))).trim();
  return { text, handoff: { kind, note: (kind === "unsure" && c && c !== "unsure" ? inner : rest.join(":")).trim().slice(0, 300) } };
}
