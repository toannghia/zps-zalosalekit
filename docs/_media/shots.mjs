// Chụp ảnh màn hình cho tài liệu hướng dẫn (Chrome thật qua Playwright, giao diện sáng, độ nét x2).
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { BASE, ENV, HERE, PROJECT, login, sleep } from "./lib.mjs";

const OUT = path.join(PROJECT, "docs/huong-dan-su-dung/images");
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });

async function pageAs(username, password) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2, colorScheme: "light", locale: "vi-VN" });
  if (username) {
    const token = await login(username, password);
    await ctx.addInitScript((t) => localStorage.setItem("zps.token", t), token);
  }
  const page = await ctx.newPage();
  return page;
}
const shot = async (page, name, opts = {}) => {
  await sleep(350);
  await page.screenshot({ path: path.join(OUT, name), ...opts });
  console.log("✓", name);
};
const openConv = async (page, name) => {
  await page.locator(".conv", { hasText: name }).first().click();
  await sleep(500);
};

// 1. Đăng nhập
{
  const p = await pageAs(null);
  await p.goto(BASE);
  await p.getByRole("textbox").first().fill("lan.sale");
  await shot(p, "01-dang-nhap.png");
  await p.context().close();
}

const admin = await pageAs("admin", ENV.ADMIN_PASSWORD);

// 2–3. Số Zalo + hộp thoại QR
await admin.goto(BASE + "/#/accounts");
await admin.waitForSelector("table");
await shot(admin, "02-so-zalo.png");
await admin.getByRole("button", { name: "+ Liên kết số Zalo" }).click();
await admin.waitForSelector("img.qr");
await shot(admin, "03-lien-ket-qr.png");
await admin.keyboard.press("Escape"); // đóng = huỷ phiên liên kết
await sleep(300);

// 4–6. Nhân viên, thêm nhân viên, phân quyền
await admin.goto(BASE + "/#/staff");
await admin.waitForSelector("table");
await shot(admin, "04-nhan-vien.png");
await admin.getByRole("button", { name: "+ Thêm nhân viên" }).click();
await admin.getByPlaceholder("VD: Lan – Sale chi nhánh 1").fill("Ngọc – Sale");
await admin.getByPlaceholder("lan.sale").fill("ngoc.sale");
await shot(admin, "05-them-nhan-vien.png");
await admin.getByRole("button", { name: "Huỷ" }).click();
await admin.locator("tr", { hasText: "Lan – Sale" }).getByRole("button", { name: "Phân quyền" }).click();
await admin.waitForSelector(".access-grid");
await shot(admin, "06-phan-quyen.png");
await admin.keyboard.press("Escape");

// 7–9. Hộp thư chung, giao khách, thông tin khách
await admin.goto(BASE + "/#/chat");
await admin.waitForSelector(".conv");
await openConv(admin, "Chị Thảo");
await shot(admin, "07-hop-thu.png");
await openConv(admin, "Trần Quốc Minh");
await admin.getByRole("button", { name: "+ Giao cho…" }).click();
await sleep(400);
await shot(admin, "08-giao-khach.png");
await admin.getByRole("button", { name: "+ Giao cho…" }).click();
await openConv(admin, "Chị Thảo");
await admin.getByTitle("Thông tin khách hàng").click();
await shot(admin, "09-thong-tin-khach.png");

// 10. Lọc "Chưa phân công" (góc nhìn lễ tân)
{
  const hoa = await pageAs("hoa.letan", ENV.STAFF_PASSWORD);
  await hoa.goto(BASE + "/#/chat");
  await hoa.waitForSelector(".conv");
  await hoa.getByRole("button", { name: "Chưa phân công", exact: true }).click();
  await sleep(400);
  await openConv(hoa, "Phạm Gia Khánh");
  await shot(hoa, "10-le-tan-nhan-khach.png");
  await hoa.context().close();
}

// 11–12. Góc nhìn nhân viên sale: chỉ khách của mình, SĐT bị che; bị chặn từ khoá cấm
{
  const lan = await pageAs("lan.sale", ENV.STAFF_PASSWORD);
  await lan.goto(BASE + "/#/chat");
  await lan.waitForSelector(".conv");
  await openConv(lan, "Bùi Hoàng Yến");
  await shot(lan, "11-nhan-vien-chi-thay-khach-minh.png");
  await lan.locator(".composer textarea").fill("Chị chuyển khoản riêng vào số tài khoản cá nhân của em nhé");
  await lan.keyboard.press("Enter");
  await lan.waitForSelector(".toast-err");
  await shot(lan, "12-chan-tu-khoa.png");
  await lan.context().close();
}

// 13. Từ khoá cấm (admin)
await admin.goto(BASE + "/#/keywords");
await admin.waitForSelector(".kw-list");
await sleep(400);
await shot(admin, "13-tu-khoa-cam.png");

// 14. Bàn giao
await admin.goto(BASE + "/#/staff");
await admin.waitForSelector("table");
await admin.locator("tr", { hasText: "Lan – Sale" }).getByRole("button", { name: "Bàn giao khách" }).click();
await sleep(300);
await shot(admin, "14-ban-giao.png");
await admin.keyboard.press("Escape");

// ---------------- Chăm sóc tự động ----------------
const tab = async (page, name) => {
  await page.getByRole("button", { name, exact: true }).click();
  await sleep(600);
};
await admin.goto(BASE + "/#/care");
await admin.waitForSelector(".care-kpis");
await sleep(600);
await shot(admin, "15-cham-soc-tong-quan.png");

await tab(admin, "Kịch bản");
await admin.locator("tr", { hasText: "Nhắc quay lại theo chu kỳ" }).getByRole("button", { name: "Sửa" }).click();
await admin.waitForSelector(".modal");
await sleep(400);
await shot(admin, "16-kich-ban.png");
await admin.keyboard.press("Escape");
await sleep(300);
await admin.locator("tr", { hasText: "Chuỗi chăm sóc sau mua" }).getByRole("button", { name: "Sửa" }).click();
await admin.waitForSelector(".modal");
await shot(admin, "17-chuoi-sau-mua.png");
await admin.keyboard.press("Escape");
await sleep(300);

await tab(admin, "Hàng đợi & lịch sử");
await shot(admin, "18-hang-doi.png");
await tab(admin, "Dịch vụ & lần mua");
await shot(admin, "19-dich-vu-lan-mua.png");
await tab(admin, "Cài đặt an toàn");
await shot(admin, "20-cai-dat-an-toan.png");
await tab(admin, "Giới thiệu bạn & POS");
await shot(admin, "21-gioi-thieu-pos.png");

// Panel chăm sóc trong khung chat
await admin.goto(BASE + "/#/chat");
await admin.waitForSelector(".conv");
await openConv(admin, "Lê Thu Hà");
await admin.getByTitle("Thông tin khách hàng").click();
await admin.locator(".care-panel").first().scrollIntoViewIfNeeded();
await shot(admin, "22-panel-cham-soc.png");

// ---------------- Mã ưu đãi ----------------
{
  const SEED = JSON.parse(fs.readFileSync(path.join(HERE, "seed.out.json"), "utf8"));
  const hoa = await pageAs("hoa.letan", ENV.STAFF_PASSWORD);
  await hoa.goto(BASE + `/#/vouchers?code=${SEED.vouchers.v1}`);
  await hoa.waitForSelector(".voucher-info");
  await hoa.locator(".care-form input").first().fill("650000");
  await hoa.locator(".care-form input").nth(1).fill("HĐ 0231 – trị mụn buổi 2");
  await shot(hoa, "23-xac-nhan-ma.png");
  await hoa.context().close();

  await admin.goto(BASE + "/#/vouchers");
  await admin.waitForSelector(".voucher-input");
  await tab(admin, "📋 Danh sách mã");
  await shot(admin, "24-danh-sach-ma.png");
  await admin.locator("tr", { hasText: SEED.vouchers.v4 }).getByRole("button", { name: "Chi tiết" }).click();
  await admin.waitForSelector(".modal .voucher-info");
  await admin.locator(".modal details summary").click();
  await shot(admin, "25-chi-tiet-ma.png");
  await admin.keyboard.press("Escape");
  await tab(admin, "📊 Báo cáo");
  await admin.getByRole("button", { name: "Toàn bộ" }).click();
  await sleep(600);
  await shot(admin, "26-bao-cao-ma.png");
}

// ---------------- Nhóm Zalo ----------------
await admin.goto(BASE + "/#/chat");
await admin.waitForSelector(".conv");
await openConv(admin, "Khách VIP của shop");
await admin.getByTitle("Thông tin khách hàng").click();
await admin.waitForSelector(".group-members li");
await admin.locator(".group-panel").scrollIntoViewIfNeeded();
await shot(admin, "27-nhom-trong-chat.png");
await admin.goto(BASE + "/#/groups");
await admin.waitForSelector(".table");
await sleep(500);
await shot(admin, "28-trang-nhom-zalo.png");
await tab(admin, "📣 Gửi vào nhiều nhóm");
await tab(admin, "📊 Bình chọn");
const pollForm = admin.locator(".two-col .care-form");
await pollForm.locator("input").first().fill("Bình chọn lịch workshop tháng 12");
await pollForm.locator("input").nth(1).fill("Chị muốn shop tổ chức workshop chăm sóc da vào ngày nào?");
await pollForm.locator("textarea").first().fill("Thứ Bảy 14/12\nChủ nhật 15/12\nThứ Bảy 21/12");
for (const l of await admin.locator(".group-pick label", { hasText: "Khách VIP" }).all()) await l.locator("input").check();
await shot(admin, "29-gui-nhieu-nhom.png");

await browser.close();
