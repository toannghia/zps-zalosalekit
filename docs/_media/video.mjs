// Dựng video giới thiệu: quay màn hình thật (Playwright + Chrome), lồng tiếng bằng ZPS Voice TTS
// (giọng AI, có ghi nhãn), phụ đề theo mốc câu do TTS trả về, ghép bằng ffmpeg.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { iconSvg } from "../../web/src/components/iconPaths.ts";
import { BASE, ENV, FONT, HERE, PROJECT, ZPS, api, brandAsset, brandFontCss, login, sleep } from "./lib.mjs";

const OUT = path.join(HERE, "video-build");
const SEED = JSON.parse(fs.readFileSync(path.join(HERE, "seed.out.json"), "utf8"));
const FINAL = path.join(PROJECT, "docs/video/gioi-thieu-zps-salekit.mp4");
fs.rmSync(OUT, { recursive: true, force: true });
for (const d of ["aud", "rec", "png", "seg"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });
fs.mkdirSync(path.dirname(FINAL), { recursive: true });

const W = 1600, H = 900; // khung quay; xuất 1920x1080
const LEAD = 0.4, TAIL = 0.7;
const TTS_URL = process.env.TTS_URL || "http://127.0.0.1:8001";
const TTS_VOICE = process.env.TTS_VOICE || "Ngọc Huyền";
const TTS_SPEED = Number(process.env.TTS_SPEED || 1.0);
const AI_LABEL = "Giọng đọc được tạo bằng AI (ZPS Voice TTS)";
const CACHE = path.join(HERE, "tts-cache");
fs.mkdirSync(CACHE, { recursive: true });
// Chữ hiển thị → cách đọc gửi cho TTS (phụ đề vẫn hiện chữ gốc).
const SAY = [["ZPS SaleKit", "Dét Pê Ét Seo Kít"]];
const toSpoken = (t) => SAY.reduce((a, [d, sp]) => a.split(d).join(sp), t);
const toDisplay = (t) => SAY.reduce((a, [d, sp]) => a.split(sp).join(d), t.replace(/\s+/g, " ").trim());
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
const dur = (f) => Number(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));

// ---------------------------------------------------------------- Kịch bản
const SCENES = [
  { id: "01", kind: "card", card: "title", text: "Giới thiệu ZPS SaleKit, giải pháp chat Zalo cá nhân cho cả đội, có phân quyền nhân viên." },
  {
    id: "02",
    kind: "card",
    card: "problem",
    text: "Nhiều cửa hàng chăm sóc khách qua Zalo cá nhân. Nhưng chuyền tay điện thoại, đưa mật khẩu cho nhân viên thì rất khó kiểm soát. Không biết ai đã trả lời khách nào, khách dễ bị bỏ sót, dữ liệu khách hàng có thể bị mang đi. Còn khách cũ thì không quay lại, vì chẳng ai nhớ để nhắc.",
  },
  {
    id: "03", kind: "screen", label: "① Liên kết số Zalo", user: "admin",
    text: "Với ZPS SaleKit, chủ shop chỉ cần liên kết số Zalo một lần, bằng cách quét mã trên màn hình bằng ứng dụng Zalo trên điện thoại. Bấm đăng nhập, và số Zalo đã sẵn sàng.",
    url: "/#/accounts",
    async run(p, h) {
      await p.waitForSelector("table");
      await h.pause(1.2);
      await h.click(p.getByRole("button", { name: "+ Liên kết số Zalo" }));
      await p.waitForSelector("img.qr");
      await h.pause(1);
      await h.move(p.locator("img.qr"));
      await p.waitForSelector(".result.ok", { timeout: 15000 });
      await h.pause(2.2);
      await h.click(p.getByRole("button", { name: "Đóng" }));
      await h.pause(0.6);
      await h.move(p.locator("tr", { hasText: "Zalo Hotline" }));
    },
  },
  {
    id: "04", kind: "screen", label: "② Phân quyền nhân viên", user: "admin",
    text: "Tiếp theo là phân quyền. Mỗi nhân viên có tài khoản riêng, được cấp từng số Zalo, với quyền gửi tin, xem số điện thoại hay nhận khách. Các mẫu quyền có sẵn giúp thiết lập chỉ trong vài giây.",
    url: "/#/staff",
    async run(p, h) {
      await p.waitForSelector("table");
      await h.pause(1.2);
      await h.click(p.locator("tr", { hasText: "Tuấn – Sale" }).getByRole("button", { name: "Phân quyền" }));
      await p.waitForSelector(".access-grid");
      await h.pause(1);
      await h.click(p.locator(".access-card", { hasText: "Zalo Hotline" }).locator(".access-head input"));
      await h.pause(1);
      const card = p.locator(".access-card", { hasText: "Zalo Hotline" });
      await h.move(card.locator(".perm", { hasText: "Gửi tin" }).first());
      await h.pause(0.8);
      await h.move(card.locator(".perm", { hasText: "Xem số điện thoại" }).first());
      await h.pause(0.8);
      await h.click(card.getByRole("button", { name: /Sale \/ KTV/ }));
      await h.pause(1);
      await h.click(p.getByRole("button", { name: "Lưu", exact: true }));
      await h.pause(1);
    },
  },
  {
    id: "05", kind: "screen", label: "③ Hộp thư chung, theo thời gian thực", user: "admin",
    text: "Tin nhắn từ mọi số Zalo đổ về một hộp thư chung, theo thời gian thực. Bộ lọc giúp tìm nhanh khách chưa đọc, chưa trả lời, hay chưa có người phụ trách.",
    url: "/#/chat",
    async run(p, h) {
      await p.waitForSelector(".conv");
      await h.pause(1.2);
      await h.incoming("c-anh", "Hồ Ngọc Ánh", "Chào shop, chị muốn đặt lịch chăm sóc da cuối tuần này", "0938 246 810");
      await h.pause(1.6);
      await h.click(p.locator(".conv", { hasText: "Hồ Ngọc Ánh" }));
      await h.pause(1.4);
      await h.click(p.getByRole("button", { name: "Chưa trả lời", exact: true }));
      await h.pause(1.2);
      await h.click(p.getByRole("button", { name: "Chưa phân công", exact: true }));
      await h.pause(1.2);
    },
  },
  {
    id: "06", kind: "screen", label: "④ Lễ tân trả lời và giao khách", user: "hoa.letan",
    text: "Lễ tân chào khách mới, rồi giao cho nhân viên sale phù hợp. Mỗi tin gửi đi đều ghi rõ ai đã gửi. Sau khi giao, khách chuyển sang danh sách của người phụ trách.",
    url: "/#/chat",
    async run(p, h) {
      await p.waitForSelector(".conv");
      await h.click(p.getByRole("button", { name: "Chưa phân công", exact: true }));
      await h.pause(0.6);
      await h.click(p.locator(".conv", { hasText: "Hồ Ngọc Ánh" }));
      await h.pause(0.8);
      await h.click(p.locator(".composer textarea"));
      await h.type(p, "Dạ em chào chị Ánh ạ! Em chuyển chị sang bạn Lan tư vấn lịch nhé 🌸");
      await p.keyboard.press("Enter");
      await h.pause(1.6);
      await h.move(p.locator(".msg.out .msg-meta").last());
      await h.pause(1);
      await h.click(p.getByRole("button", { name: "+ Giao cho…" }));
      await h.pause(0.8);
      await h.click(p.locator(".dropdown-menu button", { hasText: "Lan – Sale" }));
      await h.pause(2.2);
    },
  },
  {
    id: "07", kind: "screen", label: "⑤ Nhân viên chỉ thấy khách của mình", user: "lan.sale",
    text: "Nhân viên sale chỉ thấy đúng khách của mình. Số điện thoại của khách được che lại, kể cả khi khách gõ trong tin nhắn, giúp bảo vệ dữ liệu khách hàng.",
    url: "/#/chat",
    async run(p, h) {
      await p.waitForSelector(".conv");
      await h.pause(1);
      await h.click(p.locator(".conv", { hasText: "Hồ Ngọc Ánh" }));
      await h.pause(0.8);
      await h.move(p.locator(".pane-title"));
      await h.pause(0.8);
      await h.click(p.locator(".composer textarea"));
      await h.type(p, "Dạ chị Ánh ơi, thứ Bảy bên em còn khung 9h và 14h ạ.");
      await p.keyboard.press("Enter");
      await h.pause(1.2);
      await h.incoming("c-anh", "Hồ Ngọc Ánh", "9h nhé em. Có gì gọi chị số 0938 246 810", "0938 246 810");
      await h.pause(1);
      await h.move(p.locator(".msg.in").last());
      await h.pause(1.5);
    },
  },
  {
    id: "08", kind: "screen", label: "⑥ Chặn từ khoá cấm", user: "lan.sale",
    text: "Tin nhắn chứa từ khoá cấm, như mời khách chuyển khoản riêng, sẽ bị chặn trước khi tới khách, và được ghi lại để quản lý xem xét.",
    url: "/#/chat",
    async run(p, h) {
      await p.waitForSelector(".conv");
      await h.click(p.locator(".conv", { hasText: "Hồ Ngọc Ánh" }));
      await h.pause(0.6);
      await h.click(p.locator(".composer textarea"));
      await h.type(p, "Chị chuyển khoản riêng cho em để được giảm thêm nha");
      await p.keyboard.press("Enter");
      await p.waitForSelector(".toast-err");
      await h.pause(2.5);
    },
  },
  {
    id: "09", kind: "screen", label: "⑦ Bàn giao khi nhân viên nghỉ việc", user: "admin",
    text: "Khi nhân viên nghỉ việc, chỉ một thao tác là bàn giao toàn bộ khách sang người khác, có lưu lịch sử. Khoá tài khoản, nhân viên bị đăng xuất ngay lập tức.",
    url: "/#/staff",
    async run(p, h) {
      await p.waitForSelector("table");
      await h.pause(1);
      await h.click(p.locator("tr", { hasText: "Lan – Sale" }).getByRole("button", { name: "Bàn giao khách" }));
      await h.pause(1);
      await p.locator(".modal select").first().selectOption(String(SEED.ids["hoa.letan"]));
      await h.move(p.locator(".modal select").first());
      await h.pause(1);
      await h.click(p.locator(".modal").getByRole("button", { name: "Bàn giao" }));
      await h.pause(1.5);
      await h.move(p.locator("tr", { hasText: "Lan – Sale" }).getByRole("button", { name: "Khoá" }));
      await h.pause(1.2);
    },
  },
  {
    id: "10", kind: "screen", label: "⑧ Chăm sóc khách tự động", user: "admin",
    text: "Khách cũ được chăm sóc tự động. Hệ thống chúc mừng sinh nhật, hỏi thăm sau khi mua, và nhắc khách quay lại đúng chu kỳ dịch vụ, kèm mã ưu đãi riêng. Tin được gửi giãn nhịp an toàn, qua chính số Zalo đang chăm khách, và tự dừng khi khách trả lời.",
    url: "/#/care",
    async run(p, h) {
      await p.waitForSelector(".care-kpis");
      await h.pause(1.6);
      await h.click(p.getByRole("button", { name: "Kịch bản", exact: true }));
      await h.pause(1);
      await h.click(p.locator("tr", { hasText: "Chuỗi chăm sóc sau mua" }).getByRole("button", { name: "Sửa" }));
      await p.waitForSelector(".modal");
      await h.pause(1);
      const ta = p.locator(".modal textarea");
      for (const i of [0, 3, 6]) { await h.move(ta.nth(i)); await h.pause(0.6); }
      await p.keyboard.press("Escape");
      await h.pause(0.5);
      await h.click(p.getByRole("button", { name: "Hàng đợi & lịch sử", exact: true }));
      await h.pause(1.5);
      await h.click(p.getByRole("button", { name: "Cài đặt an toàn", exact: true }));
      await h.pause(1.5);
    },
  },
  {
    id: "11", kind: "screen", label: "⑨ Xác nhận mã ưu đãi tại quầy", user: "hoa.letan",
    text: "Khách đến shop và đưa mã ưu đãi. Thu ngân nhập mã, hệ thống kiểm tra đúng khách, còn hạn, đủ giá trị hoá đơn, rồi tự tính số tiền giảm. Bấm xác nhận là xong, lần mua được ghi lại để lần sau nhắc khách quay lại.",
    url: "/#/vouchers",
    async run(p, h) {
      await p.waitForSelector(".voucher-input");
      await h.pause(0.8);
      await h.click(p.locator(".voucher-input"));
      await h.type(p, SEED.vouchers.v1);
      await h.click(p.getByRole("button", { name: "Kiểm tra" }));
      await p.waitForSelector(".voucher-info");
      await h.pause(1.4);
      await h.click(p.locator(".care-form input").first());
      await h.type(p, "650000");
      await h.click(p.locator(".care-form input").nth(1));
      await h.type(p, "HĐ 0231");
      await h.pause(1);
      await h.click(p.getByRole("button", { name: "Xác nhận dùng mã" }));
      await h.pause(2.2);
    },
  },
  {
    id: "12", kind: "screen", label: "⑩ Quản lý nhóm Zalo", user: "admin",
    text: "Các nhóm Zalo của shop cũng được quản lý tập trung: xem thành viên, duyệt người xin vào nhóm, và gửi tin nhắn hay bình chọn vào nhiều nhóm cùng lúc.",
    url: "/#/groups",
    async run(p, h) {
      await p.waitForSelector(".table");
      await h.pause(1.4);
      await h.move(p.locator("tr", { hasText: "Khách VIP" }).first());
      await h.pause(0.8);
      await h.click(p.getByRole("button", { name: "📣 Gửi vào nhiều nhóm", exact: true }));
      await h.pause(0.8);
      await h.click(p.getByRole("button", { name: "📊 Bình chọn", exact: true }));
      const form = p.locator(".two-col .care-form");
      await h.click(form.locator("input").nth(1));
      await h.type(p, "Chị muốn shop tổ chức workshop vào ngày nào?");
      for (const l of await p.locator(".group-pick label", { hasText: "Khách VIP" }).all()) await h.click(l.locator("input"));
      await h.pause(1.5);
    },
  },
  {
    id: "13", kind: "card", card: "outro",
    text: "ZPS SaleKit. Một số Zalo, cả đội cùng chăm sóc khách. Khách cũ tự quay lại, mọi thứ đều trong tầm kiểm soát.",
  },
];

// ---------------------------------------------------------------- Lồng tiếng (ZPS Voice TTS)
// Máy chủ xử lý một yêu cầu một lúc → gọi tuần tự. Kết quả lưu cache theo (giọng, tốc độ, nội dung).
try {
  const hz = await (await fetch(TTS_URL + "/health")).json();
  console.log(`🔊 ZPS Voice TTS: ${hz.engine} · giọng ${TTS_VOICE}`);
} catch {
  throw new Error(`Không kết nối được ZPS Voice TTS tại ${TTS_URL} (đặt TTS_URL nếu chạy ở máy khác).`);
}
for (const s of SCENES) {
  const spoken = toSpoken(s.text);
  const key = createHash("sha1").update(JSON.stringify([TTS_VOICE, TTS_SPEED, spoken])).digest("hex").slice(0, 16);
  const cacheJson = path.join(CACHE, `${key}.json`);
  let r;
  if (fs.existsSync(cacheJson)) r = JSON.parse(fs.readFileSync(cacheJson, "utf8"));
  else {
    const res = await fetch(TTS_URL + "/api/tts/generate-with-subtitles", {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.TTS_API_KEY ? { "x-api-key": process.env.TTS_API_KEY } : {}) },
      body: JSON.stringify({ text: spoken, voice_id: TTS_VOICE, speed: TTS_SPEED, format: "wav" }),
    });
    if (!res.ok) throw new Error(`TTS lỗi ${res.status} ở cảnh ${s.id}: ${await res.text()}`);
    r = await res.json();
    fs.writeFileSync(cacheJson, JSON.stringify(r));
  }
  const raw = path.join(OUT, "aud", `${s.id}.tts.wav`);
  fs.writeFileSync(raw, Buffer.from(r.audio_base64, "base64")); // file gốc giữ thẻ AI-generated
  s.wav = path.join(OUT, "aud", `${s.id}.wav`);
  sh("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-ar", "48000", "-ac", "2", s.wav]);
  s.audio = dur(s.wav);
  s.cues = r.cues.map((c) => ({ start: c.start, end: c.end, text: toDisplay(c.text) }));
  console.log(`🎙  ${s.id} ${s.audio.toFixed(1)}s, ${s.cues.length} câu`);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });

// ---------------------------------------------------------------- Thẻ tiêu đề & phụ đề (Chrome vẽ thành PNG)
const MARK_WHITE = brandAsset("zps-mark-white.png");
const HEX_BG = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="156" height="270" viewBox="0 0 104 180"><g fill="none" stroke="white" stroke-opacity=".05" stroke-width="1.2"><path d="M52 0 104 30v60L52 120 0 90V30z"/><path d="M0 90v60l52 30M104 90v60l-52 30"/></g></svg>')`;
const IC = (name, size = 56) => iconSvg(name, size, { glyph: "#ffffff", hex: ZPS.teal, stroke: 2 });
const CARDS = {
  title: `<div class="wrap c"><img class="mark" src="${MARK_WHITE}"><p class="eyebrow">Zero Point Systems</p><h1>ZPS SaleKit</h1><p class="lead">Chat Zalo cá nhân cho cả đội<br>— phân quyền nhân viên · chăm sóc khách tự động —</p><p class="ai">${AI_LABEL}</p></div>`,
  problem: `<div class="wrap"><h2>Chăm sóc khách qua Zalo cá nhân…</h2>
    <ul><li><b>${IC("accounts", 88)}</b>Chuyền tay điện thoại, đưa mật khẩu Zalo cho nhân viên</li>
    <li><b>${IC("question", 88)}</b>Không biết ai đã trả lời khách nào</li>
    <li><b>${IC("hourglass", 88)}</b>Khách bị bỏ sót, không rõ ai phụ trách</li>
    <li><b>${IC("unlock", 88)}</b>Nhân viên nghỉ việc có thể mang theo dữ liệu khách</li>
    <li><b>${IC("moon", 88)}</b>Khách cũ không quay lại vì không ai nhắc</li></ul></div>`,
  outro: `<div class="wrap c"><img class="mark sm" src="${MARK_WHITE}"><h1>ZPS SaleKit</h1>
    <div class="grid"><span>${IC("link", 46)}Liên kết Zalo bằng QR</span><span>${IC("staff", 46)}Phân quyền từng nhân viên</span><span>${IC("user", 46)}Ghi rõ ai gửi tin</span>
    <span>${IC("eyeOff", 46)}Che số điện thoại</span><span>${IC("keywords", 46)}Chặn từ khoá cấm</span><span>${IC("handover", 46)}Bàn giao khách 1 chạm</span>
    <span>${IC("care", 46)}Chăm sóc khách tự động</span><span>${IC("vouchers", 46)}Mã ưu đãi tại quầy</span><span>${IC("groups", 46)}Quản lý nhóm Zalo</span></div>
    <p class="lead small">Một số Zalo · cả đội cùng chăm sóc · khách cũ tự quay lại</p><p class="tagline">From Zero To Possibilities.</p><p class="ai">${AI_LABEL}</p></div>`,
};
const CARD_CSS = `${brandFontCss()}
  html,body{margin:0;width:1920px;height:1080px;font-family:${FONT};color:#fff;background:${HEX_BG} center/156px,${ZPS.navy};}
  .wrap{position:absolute;inset:0;padding:0 200px;display:flex;flex-direction:column;justify-content:center}
  .c{align-items:center;text-align:center}
  .mark{height:150px;display:block}.mark.sm{height:104px}
  .eyebrow{font-size:24px;font-weight:700;letter-spacing:.3em;text-transform:uppercase;color:${ZPS.teal};margin:34px 0 0}
  h1{font-size:96px;font-weight:700;margin:14px 0 10px;letter-spacing:-1px} h2{font-size:64px;font-weight:700;margin:0 0 50px}
  .lead{font-size:40px;font-weight:400;opacity:.9;line-height:1.4;margin:10px 0}.small{font-size:32px;margin-top:40px}
  .tagline{font-size:26px;font-weight:600;color:${ZPS.teal};margin:14px 0 0}
  .ai{position:absolute;top:40px;left:0;right:0;text-align:center;font-size:24px;color:${ZPS.mist};margin:0}
  ul{list-style:none;padding:0;margin:0;font-size:42px;line-height:1.3} li{margin:20px 0;display:flex;gap:30px;align-items:center}
  li b{display:grid;place-items:center;flex:none}
  .grid{display:grid;grid-template-columns:repeat(3,auto);gap:20px 26px;margin-top:40px;font-size:32px}
  .grid span{display:flex;align-items:center;gap:14px;text-align:left;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:12px 22px}`;
const CAP_CSS = `${brandFontCss()}
  html,body{margin:0;width:1920px;height:1080px;background:transparent;font-family:${FONT}}
  .box{position:absolute;left:50%;bottom:0;height:150px;transform:translateX(-50%);width:1800px;display:flex;align-items:center;justify-content:center;gap:22px}
  .label{flex:none;background:${ZPS.teal};color:${ZPS.navyDeep};font-weight:700;font-size:26px;padding:10px 22px;border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.25);white-space:nowrap}
  .cap{color:#fff;font-size:34px;line-height:1.3;font-weight:600;text-align:center;text-shadow:0 2px 6px rgba(0,0,0,.5)}
  .card .box{bottom:40px;height:auto}
  .card .cap{background:rgba(8,18,48,.7);padding:14px 30px;border-radius:8px}`;

const renderPage = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
async function renderPng(html, css, file, transparent) {
  await renderPage.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${html}</body></html>`);
  await renderPage.screenshot({ path: file, omitBackground: !!transparent });
}

// ---------------------------------------------------------------- Quay màn hình
const CURSOR = () => {
  const c = document.createElement("div");
  c.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", transform: "translate(-3px,-2px)", transition: "none" });
  const ring = document.createElement("div");
  Object.assign(ring.style, { position: "fixed", width: "36px", height: "36px", borderRadius: "50%", border: "3px solid #16b1b5", zIndex: 2147483646, pointerEvents: "none", opacity: "0", transform: "translate(-50%,-50%) scale(.4)", transition: "opacity .35s, transform .35s" });
  const add = () => document.body && (document.body.append(ring, c), true);
  if (!add()) document.addEventListener("DOMContentLoaded", add);
  document.addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
  document.addEventListener("mousedown", (e) => {
    Object.assign(ring.style, { left: e.clientX + "px", top: e.clientY + "px", transition: "none", opacity: "1", transform: "translate(-50%,-50%) scale(.4)" });
    requestAnimationFrame(() => Object.assign(ring.style, { transition: "opacity .45s, transform .45s", opacity: "0", transform: "translate(-50%,-50%) scale(1.6)" }));
  }, true);
};

const adminToken = await login("admin", ENV.ADMIN_PASSWORD);
const tokens = {};
for (const u of ["admin", "hoa.letan", "lan.sale"]) tokens[u] = await login(u, u === "admin" ? ENV.ADMIN_PASSWORD : ENV.STAFF_PASSWORD);
const ACC1 = (await api(adminToken, "GET", "/zalo-accounts")).find((a) => a.displayName === "Zalo CSKH – Chi nhánh 1").id;

for (const s of SCENES.filter((x) => x.kind === "screen")) {
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, colorScheme: "light", locale: "vi-VN",
  });
  await ctx.addInitScript((t) => localStorage.setItem("zps.token", t), tokens[s.user]);
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE + s.url);
  await page.waitForLoadState("networkidle");
  await page.mouse.move(W * 0.62, H * 0.55);
  await sleep(300);

  // Quay bằng screencast của Chrome (CDP): lưu từng khung hình JPEG kèm mốc thời gian.
  const frameDir = path.join(OUT, "rec", s.id);
  fs.mkdirSync(frameDir, { recursive: true });
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = path.join(frameDir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, ts: metadata.timestamp });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  await sleep(150);
  const tReady = Date.now();

  let mx = W * 0.62, my = H * 0.55;
  const h = {
    pause: (sec) => sleep(sec * 1000),
    async move(loc) {
      await loc.scrollIntoViewIfNeeded();
      const b = await loc.boundingBox();
      if (!b) return;
      const x = b.x + Math.min(b.width / 2, 120), y = b.y + b.height / 2;
      const steps = Math.max(12, Math.round(Math.hypot(x - mx, y - my) / 22));
      await page.mouse.move(x, y, { steps });
      mx = x; my = y;
      await sleep(180);
    },
    async click(loc) {
      await h.move(loc);
      await page.mouse.down();
      await sleep(70);
      await page.mouse.up();
      await sleep(250);
    },
    async type(p, text) { await p.keyboard.type(text, { delay: 38 }); await sleep(250); },
    incoming: (uid, name, text, phone) => api(adminToken, "POST", "/dev/mock-incoming", { zaloAccountId: ACC1, threadId: uid, name, text, phone }),
  };

  await s.run(page, h);
  const need = LEAD + s.audio + TAIL;
  const spent = (Date.now() - tReady) / 1000;
  if (spent < need) await sleep((need - spent) * 1000);
  s.length = Math.max(need, (Date.now() - tReady) / 1000);
  const tEnd = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await ctx.close();
  // Danh sách khung hình cho ffmpeg concat: mỗi khung giữ tới khi có khung kế tiếp.
  const start = tReady / 1000;
  const usable = frames.filter((f, i) => i === frames.length - 1 || frames[i + 1].ts > start);
  const lines = ["ffconcat version 1.0"];
  usable.forEach((f, i) => {
    const from = Math.max(f.ts, start);
    const to = i < usable.length - 1 ? usable[i + 1].ts : tEnd;
    lines.push(`file '${f.file}'`, `duration ${Math.max(to - from, 0.001).toFixed(4)}`);
  });
  lines.push(`file '${usable[usable.length - 1].file}'`);
  s.rec = path.join(frameDir, "frames.txt");
  fs.writeFileSync(s.rec, lines.join("\n"));
  console.log(`🎬 ${s.id} quay ${s.length.toFixed(1)}s, ${frames.length} khung hình`);
}

// ---------------------------------------------------------------- Dựng từng đoạn
const BG = path.join(OUT, "png", "bg.png");
await renderPng(`<div style="position:absolute;left:160px;top:20px;width:1600px;height:900px;border-radius:14px;box-shadow:0 0 0 2px rgba(255,255,255,.12),0 24px 70px rgba(0,0,0,.55);background:#fff"></div>`, CARD_CSS, BG);
// (nền quanh khung quay: Navy ZPS + lưới hexagon mờ, theo CARD_CSS)
for (const s of SCENES) {
  if (s.kind === "card") {
    s.length = Math.max(LEAD + s.audio + TAIL, 3.5);
    s.png = path.join(OUT, "png", `card-${s.id}.png`);
    await renderPng(CARDS[s.card], CARD_CSS, s.png);
  }
  // phụ đề theo mốc câu TTS trả về; mỗi dòng hiện tới khi dòng sau bắt đầu
  s.caps = [];
  for (const [i, c] of s.cues.entries()) {
    const file = path.join(OUT, "png", `cap-${s.id}-${i}.png`);
    const label = s.label ? `<div class="label">${s.label}</div>` : "";
    await renderPng(`<div class="${s.kind}"><div class="box">${label}<div class="cap">${c.text}</div></div></div>`, CAP_CSS, file, true);
    const last = i === s.cues.length - 1;
    s.caps.push({ file, text: c.text, from: i === 0 ? 0 : LEAD + c.start, to: last ? s.length : LEAD + s.cues[i + 1].start, end: LEAD + c.end });
  }

  const L = s.length.toFixed(3);
  const args = ["-y", "-loglevel", "error"];
  if (s.kind === "card") args.push("-loop", "1", "-framerate", "30", "-t", L, "-i", s.png);
  else args.push("-loop", "1", "-framerate", "30", "-t", L, "-i", BG, "-f", "concat", "-safe", "0", "-i", s.rec);
  for (const c of s.caps) args.push("-loop", "1", "-framerate", "30", "-t", L, "-i", c.file);
  args.push("-i", s.wav);
  const base = s.kind === "card" ? 1 : 2; // chỉ số input của phụ đề đầu tiên
  const audioIdx = base + s.caps.length;
  let f =
    s.kind === "card"
      ? `[0:v]fps=30,scale=1920:1080,setsar=1,format=rgba[v0];`
      : `[1:v]fps=30,scale=1600:900:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=2,trim=0:${L},setpts=PTS-STARTPTS[app];` +
        `[0:v]fps=30,format=rgba[bg];[bg][app]overlay=160:20:shortest=1,format=rgba[v0];`;
  s.caps.forEach((c, i) => {
    f += `[v${i}][${base + i}:v]overlay=0:0:enable='between(t,${c.from.toFixed(2)},${c.to.toFixed(2)})'[v${i + 1}];`;
  });
  const fo = Math.max(s.length - 0.35, 0).toFixed(2);
  f += `[v${s.caps.length}]fade=t=in:st=0:d=0.35,fade=t=out:st=${fo}:d=0.35,format=yuv420p[vout];`;
  f += `[${audioIdx}:a]adelay=${LEAD * 1000}|${LEAD * 1000},apad,atrim=0:${L},afade=t=out:st=${fo}:d=0.35[aout]`;
  s.seg = path.join(OUT, "seg", `${s.id}.mp4`);
  args.push("-filter_complex", f, "-map", "[vout]", "-map", "[aout]", "-t", L,
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-r", "30", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", s.seg);
  sh("ffmpeg", args);
  console.log(`🧩 ${s.id} ${s.length.toFixed(1)}s`);
}
await browser.close();

// ---------------------------------------------------------------- Ghép
const list = path.join(OUT, "list.txt");
fs.writeFileSync(list, SCENES.map((s) => `file '${s.seg}'`).join("\n"));
sh("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy",
  "-metadata", "title=Giới thiệu ZPS SaleKit", "-metadata", `comment=${AI_LABEL}`, "-metadata", `description=${AI_LABEL}`,
  "-metadata", "AI-generated=true", "-movflags", "+faststart+use_metadata_tags", FINAL]);

fs.copyFileSync(SCENES[0].png, path.join(path.dirname(FINAL), "anh-bia.png")); // ảnh bìa = thẻ mở đầu

// Phụ đề rời (SRT) để đăng YouTube/Facebook
const srt = [];
let t0 = 0, n = 1;
const ts = (x) => new Date(x * 1000).toISOString().slice(11, 23).replace(".", ",");
for (const s of SCENES) {
  for (const c of s.caps) srt.push(`${n++}\n${ts(t0 + Math.max(c.from, LEAD))} --> ${ts(t0 + Math.min(c.end, s.length - 0.2))}\n${c.text}\n`);
  t0 += s.length;
}
fs.writeFileSync(FINAL.replace(/\.mp4$/, ".srt"), srt.join("\n"));
console.log(`\n✅ ${FINAL} – ${dur(FINAL).toFixed(1)}s`);
