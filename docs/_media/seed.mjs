// Nạp dữ liệu mẫu cho ảnh chụp và video (Zalo giả lập, tên khách hàng hư cấu).
import { ENV, PRESET, STAFF, api, convByName, incoming, linkAccount, login, sleep, vnDate } from "./lib.mjs";

const admin = await login("admin", ENV.ADMIN_PASSWORD);
const ids = {};
for (const s of STAFF) {
  const r = await api(admin, "POST", "/staff", { ...s, password: ENV.STAFF_PASSWORD });
  ids[s.username] = r.id;
}

const acc1 = await linkAccount(admin); // Zalo CSKH – Chi nhánh 1
const acc2 = await linkAccount(admin); // Zalo Sale – Chi nhánh 2
await sleep(300);

const access = (user, list) => api(admin, "PUT", `/staff/${ids[user]}/access`, { accounts: list });
await access("hoa.letan", [
  { zaloAccountId: acc1, ...PRESET.letan },
  { zaloAccountId: acc2, ...PRESET.letan },
]);
await access("lan.sale", [{ zaloAccountId: acc1, ...PRESET.sale }]);
await access("mai.ktv", [{ zaloAccountId: acc1, ...PRESET.sale }]);
await access("tuan.sale", [{ zaloAccountId: acc2, ...PRESET.sale }]);

await api(admin, "POST", "/keywords", { patterns: "chuyển khoản riêng\nzalo riêng\nsố tài khoản cá nhân" });

// Khách nhắn tới
const C = [
  [acc1, "c-thao", "Nguyễn Phương Thảo", "Chào shop, em muốn hỏi liệu trình trị mụn bên mình ạ", "0912 345 678"],
  [acc1, "c-minh", "Trần Quốc Minh", "Cho anh đặt lịch chiều thứ 7 nhé", "0987 111 222"],
  [acc1, "c-ha", "Lê Thu Hà", "Hôm qua em làm xong về hơi đỏ, có sao không chị?", "0903 456 789"],
  [acc1, "c-khanh", "Phạm Gia Khánh", "Shop còn ưu đãi tháng 12 không ạ?", "0934 222 333"],
  [acc2, "c-dung", "Võ Mỹ Dung", "Mình ở Thủ Đức, có chi nhánh gần không shop?", "0976 333 444"],
  [acc2, "c-son", "Đặng Hải Sơn", "Gửi anh bảng giá combo với", "0868 555 666"],
  [acc1, "c-yen", "Bùi Hoàng Yến", "Em đặt cọc rồi nha, sđt em 0909 888 777", "0909 888 777"],
];
for (const [acc, uid, name, text, phone] of C) await incoming(admin, acc, uid, name, text, phone);
await sleep(500);

const hoa = await login("hoa.letan", ENV.STAFF_PASSWORD);
const assign = async (who, name, userId) => {
  const c = await convByName(who, name);
  await api(who, "PUT", `/conversations/${c.id}/assignees/${userId}`);
  return c;
};
// Lễ tân chia khách
await assign(hoa, "Nguyễn Phương Thảo", ids["lan.sale"]);
await assign(hoa, "Lê Thu Hà", ids["mai.ktv"]);
await assign(hoa, "Bùi Hoàng Yến", ids["lan.sale"]);
await assign(hoa, "Đặng Hải Sơn", ids["tuan.sale"]);

const lan = await login("lan.sale", ENV.STAFF_PASSWORD);
const mai = await login("mai.ktv", ENV.STAFF_PASSWORD);
const tuan = await login("tuan.sale", ENV.STAFF_PASSWORD);
const send = async (who, name, text) => {
  const c = await convByName(who, name);
  await api(who, "POST", `/conversations/${c.id}/messages`, { text });
  await sleep(150);
};

await send(lan, "Nguyễn Phương Thảo", "Dạ em chào chị Thảo ạ. Liệu trình trị mụn bên em gồm 6 buổi, mỗi buổi 60 phút ạ.");
await incoming(admin, acc1, "c-thao", "Nguyễn Phương Thảo", "Giá trọn gói bao nhiêu em?", "0912 345 678");
await send(lan, "Nguyễn Phương Thảo", "Dạ trọn gói 6 buổi là 3.600.000đ, tháng này bên em tặng thêm 1 buổi chăm sóc da ạ 🌿");
await send(mai, "Lê Thu Hà", "Dạ chị Hà ơi, da hơi đỏ 1–2 ngày đầu là bình thường ạ. Chị nhớ thoa kem phục hồi và tránh nắng giúp em nhé.");
await send(tuan, "Đặng Hải Sơn", "Dạ em gửi anh bảng giá combo ạ: Combo A 1.200.000đ, Combo B 2.000.000đ.");
await send(hoa, "Trần Quốc Minh", "Dạ em ghi nhận lịch chiều thứ 7 lúc 15h cho anh Minh ạ.");

// Ghi chú + biệt danh cho một khách
const thao = await convByName(admin, "Nguyễn Phương Thảo");
await api(admin, "PATCH", `/conversations/${thao.id}`, {
  nickname: "Chị Thảo – trị mụn 6 buổi",
  note: "Quan tâm gói trị mụn 6 buổi. Da nhạy cảm, tránh peel mạnh. Hẹn tư vấn lại thứ 6.",
});
await incoming(admin, acc1, "c-thao", "Nguyễn Phương Thảo", "Ok em, để chị sắp xếp rồi báo lại nha", "0912 345 678");

// ---------- Chăm sóc tự động: dịch vụ, lần mua, ngày sinh, kịch bản ----------
const services = [
  ["Liệu trình trị mụn", 30],
  ["Chăm sóc da cơ bản", 30],
  ["Gội đầu dưỡng sinh", 21],
  ["Triệt lông", 45],
];
for (const [name, recallDays] of services) await api(admin, "POST", "/care/services", { name, recallDays });
const csv = [
  ["0912 345 678", "Liệu trình trị mụn", -2, 3600000],
  ["0903 456 789", "Chăm sóc da cơ bản", -1, 450000],
  ["0903 456 789", "Chăm sóc da cơ bản", -32, 450000],
  ["0934 222 333", "Gội đầu dưỡng sinh", -23, 250000],
  ["0976 333 444", "Triệt lông", -46, 900000],
  ["0868 555 666", "Gội đầu dưỡng sinh", -100, 250000],
  ["0987 111 222", "Chăm sóc da cơ bản", -60, 450000],
].map(([phone, svc, d, amount]) => `${phone.replace(/\s/g, "")},${svc},${vnDate(d)},${amount}`);
await api(admin, "POST", "/care/purchases/import", { csv: csv.join("\n") });
const ha = await convByName(admin, "Lê Thu Hà");
await api(admin, "PATCH", `/conversations/${ha.id}/care`, { birthDate: vnDate(0).replace(/^\d{4}/, "1995") });

const rule = (r) => api(admin, "POST", "/care/rules", { enabled: true, kind: "auto", ...r });
await rule({
  name: "Chúc mừng sinh nhật",
  segment: "birthday_today",
  variants: [
    "Chúc mừng sinh nhật {ten} 🎂 Shop gửi tặng {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} ạ.",
    "{ten} ơi, sinh nhật vui vẻ nha 🎉 Quà của shop: mã {voucher} ({uu_dai}), hạn {han_dung}.",
    "Sinh nhật thật nhiều niềm vui nhé {ten}! Shop tặng mã {voucher} ({uu_dai}) dùng đến {han_dung} ạ 🌸",
  ],
  voucher: { kind: "percent", value: 15, validDays: 30, minSpendVnd: 0 },
});
await rule({
  name: "Nhắc quay lại theo chu kỳ",
  segment: "recall_due",
  variants: [
    "{ten} ơi, đã {so_ngay} ngày từ lần {dich_vu} rồi ạ. {ten} ghé shop làm lại cho đẹp nhé!",
    "Dạ chào {ten}, đến lịch {dich_vu} rồi ạ. {ten} muốn đặt khung giờ nào để shop giữ chỗ?",
    "{ten} ơi, {dich_vu} lần trước cách đây {so_ngay} ngày rồi, mình hẹn lịch tuần này nha ạ.",
  ],
});
await rule({
  name: "Chuỗi chăm sóc sau mua",
  segment: "purchase_journey",
  stopOnReply: true,
  steps: [
    { day: 1, variants: ["Cảm ơn {ten} đã ghé shop dùng {dich_vu} ạ. {ten} thấy thế nào, có gì chưa hài lòng cứ nhắn shop nhé!", "{ten} ơi, sau {dich_vu} hôm qua {ten} thấy ổn không ạ?", "Dạ shop hỏi thăm {ten} sau buổi {dich_vu} hôm qua ạ."], voucher: null },
    { day: 7, variants: ["{ten} ơi, shop hỏi thăm sau 1 tuần dùng {dich_vu} ạ.", "Dạ chào {ten}, {dich_vu} tuần trước giữ được tốt không ạ?", "{ten} ơi, một tuần rồi, {dich_vu} có ổn không ạ?"], voucher: null },
    {
      day: 30,
      variants: [
        "{ten} ơi, đã {so_ngay} ngày từ lần {dich_vu} rồi ạ. Shop tặng {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} ạ.",
        "Chào {ten}, lâu rồi chưa gặp {ten}. Shop tặng {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung} ạ.",
        "{ten} ơi, quay lại shop nhé, mã {voucher} ({uu_dai}) dùng đến {han_dung} ạ.",
      ],
      voucher: { kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 },
    },
  ],
});

// ---------- Mã ưu đãi ----------
const issue = async (name, spec, note) => {
  const c = await convByName(admin, name);
  return (await api(admin, "POST", `/conversations/${c.id}/vouchers`, { ...spec, note })).code;
};
const v1 = await issue("Nguyễn Phương Thảo", { kind: "amount", value: 100000, validDays: 30, minSpendVnd: 500000 }, "Khách quen – tri ân");
await issue("Trần Quốc Minh", { kind: "percent", value: 10, validDays: 14, minSpendVnd: 0 }, "Đặt lịch online");
await issue("Võ Mỹ Dung", { kind: "percent", value: 20, validDays: 30, minSpendVnd: 1000000 }, "Khách mới chi nhánh 2");
const v4 = await issue("Lê Thu Hà", { kind: "amount", value: 50000, validDays: 30, minSpendVnd: 300000 }, "Xin lỗi vì chờ lâu");
await api(hoa, "POST", `/vouchers/${v4}/redeem`, { billVnd: 450000, note: "HĐ 0105 – chăm sóc da" });

// ---------- Giới thiệu bạn bè ----------
await api(admin, "PUT", "/care/referral/settings", { enabled: true });
const thaoRef = await api(admin, "GET", `/conversations/${thao.id}/referral`);
await incoming(admin, acc1, "c-ngoc", "Trịnh Bảo Ngọc", "Chị Thảo giới thiệu em qua shop, em muốn làm da ạ", "0945 777 888");
await sleep(300);
const ngoc = await convByName(admin, "Trịnh Bảo Ngọc");
await api(hoa, "POST", `/conversations/${ngoc.id}/referral`, { code: thaoRef.code });

// ---------- Nhóm Zalo ----------
for (const a of [acc1, acc2]) await api(admin, "POST", `/zalo-accounts/${a}/groups/sync`);

// Quét chăm sóc một lượt để có hàng đợi/lịch sử
await api(admin, "POST", "/care/tick");

console.log(JSON.stringify({ acc1, acc2, ids, vouchers: { v1, v4 } }));
