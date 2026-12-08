import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BASE = "http://127.0.0.1:4100";
export const PROJECT = path.resolve(HERE, "../.."); // gốc dự án

export const ENV = Object.fromEntries(
  fs
    .readFileSync(path.join(HERE, "media.env"), "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function api(token, method, url, body) {
  const res = await fetch(BASE + "/api" + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

export async function login(username, password) {
  return (await api(null, "POST", "/auth/login", { username, password })).token;
}

export async function linkAccount(token) {
  const s = await api(token, "POST", "/zalo-accounts/link");
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const st = await api(token, "GET", `/zalo-accounts/link/${s.id}`);
    if (st.status === "success") return st.accountId;
    if (["failed", "expired", "cancelled"].includes(st.status)) throw new Error("link failed " + st.status);
  }
  throw new Error("link timeout");
}

export const STAFF = [
  { username: "hoa.letan", displayName: "Hoa – Lễ tân" },
  { username: "lan.sale", displayName: "Lan – Sale" },
  { username: "mai.ktv", displayName: "Mai – Kỹ thuật viên" },
  { username: "tuan.sale", displayName: "Tuấn – Sale" },
];

export const PRESET = {
  sale: { canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign: false, canManageGroups: false, canRedeemVouchers: false },
  letan: { canViewUnassigned: true, canSend: true, canSeePhone: true, canAssign: true, canManageGroups: true, canRedeemVouchers: true },
};

export async function incoming(token, accountId, threadId, name, text, phone) {
  await api(token, "POST", "/dev/mock-incoming", { zaloAccountId: accountId, threadId, name, text, phone });
  await sleep(120);
}

export async function convByName(token, name) {
  const list = await api(token, "GET", "/conversations?limit=200");
  return list.find((c) => c.name === name);
}

/** Ngày theo giờ VN, lệch `days` ngày so với hôm nay, dạng YYYY-MM-DD. */
export const vnDate = (days = 0) => new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- Nhận diện ZPS (Brand Book v1.2)
// Màu, font, logo dùng chung cho PDF và video. Logo lấy từ web/public/brand (cắt từ file logo chính thức).
export const ZPS = {
  navy: "#0d1b3d", navyDeep: "#081230", teal: "#16b1b5", tealInk: "#0d7c80", green: "#5dbb46",
  ink: "#1e293b", slate: "#64748b", mist: "#94a3b8", cloud: "#f6f8fb", line: "#e2e8f0",
};
const WEB = path.join(PROJECT, "web");
const dataUrl = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
export const brandAsset = (name) => dataUrl(path.join(WEB, "public/brand", name), "image/png");
/** @font-face Montserrat + JetBrains Mono (nhúng base64, không cần mạng hay cài font). */
export function brandFontCss() {
  return ["montserrat", "jetbrains-mono"]
    .map((pkg) => {
      const dir = path.join(WEB, "node_modules/@fontsource-variable", pkg);
      return fs.readFileSync(path.join(dir, "index.css"), "utf8").replace(/url\(\.\/files\/([^)]+)\)/g, (_, f) => `url(${dataUrl(path.join(dir, "files", f), "font/woff2")})`);
    })
    .join("\n");
}
export const FONT = `"Montserrat Variable", Montserrat, Arial, sans-serif`;
export const MONO = `"JetBrains Mono Variable", "JetBrains Mono", Menlo, monospace`;
