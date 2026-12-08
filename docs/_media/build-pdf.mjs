// Markdown → HTML có định dạng → PDF (Chrome).
// node build-pdf.mjs                 → dựng cả hai tài liệu
// node build-pdf.mjs gioi-thieu      → chỉ tài liệu giới thiệu
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Marked } from "marked";
import { chromium } from "playwright-core";
import { PROJECT, ZPS, FONT, MONO, brandAsset, brandFontCss } from "./lib.mjs";

const DOCS = {
  "huong-dan-su-dung": {
    out: "huong-dan-su-dung.pdf",
    title: "Hướng dẫn sử dụng<br>ZPS SaleKit",
    sub: "Chat Zalo cá nhân cho cả đội, có phân quyền nhân viên, chăm sóc khách tự động",
    meta: "Phiên bản 2.0 · Dành cho quản trị viên và nhân viên",
    footer: "ZPS SaleKit – Hướng dẫn sử dụng",
  },
  "gioi-thieu": {
    out: "gioi-thieu-zps-salekit.pdf",
    title: "ZPS SaleKit",
    sub: "Một số Zalo, cả đội cùng chăm sóc khách. Khách cũ tự quay lại.",
    meta: "Tài liệu giới thiệu giải pháp · Phiên bản 2.0",
    footer: "ZPS SaleKit – Tài liệu giới thiệu",
  },
};
const which = process.argv[2] ? [process.argv[2]] : Object.keys(DOCS);
for (const name of which) {
const doc = DOCS[name];
if (!doc) throw new Error(`Không có tài liệu "${name}"`);
const DIR = path.join(PROJECT, "docs", name);
const md = fs.readFileSync(path.join(DIR, "README.md"), "utf8");

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

const marked = new Marked({
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${slug(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    image({ href, text }) {
      return `<figure><img src="${href}" alt="${text}"><figcaption>${text}</figcaption></figure>`;
    },
  },
});

// Bỏ tiêu đề + dòng phiên bản đầu file (đã có trên trang bìa).
const body = marked.parse(md.replace(/^# .*\n+\*.*\*\n/, ""));

const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<base href="${pathToFileURL(DIR + "/").href}">
<style>
  ${brandFontCss()}
  @page { size: A4; margin: 18mm 16mm 20mm; }
  * { box-sizing: border-box; }
  body { font-family: ${FONT}; color: ${ZPS.ink}; font-size: 10pt; line-height: 1.55; }
  .cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; page-break-after: always; position: relative; }
  .cover .logo { width: 150px; height: auto; display: block; }
  .cover .eyebrow { margin-top: 36px; font-size: 9pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: ${ZPS.tealInk}; }
  .cover h1 { font-size: 32pt; font-weight: 700; color: ${ZPS.navy}; margin: 8px 0 8px; line-height: 1.15; }
  .cover .sub { font-size: 13pt; color: ${ZPS.slate}; }
  .cover .meta { margin-top: 40px; color: ${ZPS.slate}; font-size: 9pt; border-top: 3px solid ${ZPS.navy}; padding-top: 12px; width: 60%; }
  .cover .tagline { position: absolute; bottom: 0; left: 0; font-size: 9pt; color: ${ZPS.mist}; letter-spacing: .04em; }
  h1, h2, h3, h4 { font-family: ${FONT}; color: ${ZPS.navy}; }
  h2 { font-size: 17pt; font-weight: 700; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 2px solid ${ZPS.line}; page-break-before: always; line-height: 1.2; }
  h2::before { content: ""; display: inline-block; width: 12px; height: 14px; margin-right: 10px; background: ${ZPS.teal}; clip-path: polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%); }
  h2#mục-lục { page-break-before: avoid; }
  h3 { font-size: 12.5pt; font-weight: 600; margin: 22px 0 8px; page-break-after: avoid; line-height: 1.25; }
  p, li { orphans: 3; widows: 3; }
  strong { color: ${ZPS.navy}; font-weight: 600; }
  a { color: ${ZPS.tealInk}; text-decoration: none; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 9pt; page-break-inside: avoid; }
  th, td { border: 1px solid ${ZPS.line}; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: ${ZPS.navy}; color: #fff; font-weight: 600; border-color: ${ZPS.navy}; }
  tr:nth-child(even) td { background: ${ZPS.cloud}; }
  blockquote { margin: 12px 0; padding: 8px 12px; background: ${ZPS.cloud}; border-left: 4px solid ${ZPS.teal}; border-radius: 4px; }
  blockquote p { margin: 0; }
  code { font-family: ${MONO}; background: ${ZPS.cloud}; color: ${ZPS.navy}; padding: 1px 4px; border-radius: 3px; font-size: 8.5pt; }
  figure { margin: 12px 0 18px; page-break-inside: avoid; text-align: center; }
  figure img { max-width: 100%; max-height: 120mm; border: 1px solid ${ZPS.line}; border-radius: 6px; }
  figcaption { font-size: 8.5pt; color: ${ZPS.slate}; margin-top: 4px; }
  hr { display: none; }
  ul ul { margin: 2px 0; }
</style></head><body>
<section class="cover">
  <img class="logo" src="${brandAsset("zps-mark.png")}" alt="ZPS">
  <div class="eyebrow">ZPS SaleKit</div>
  <h1>${doc.title}</h1>
  <div class="sub">${doc.sub}</div>
  <div class="meta">${doc.meta}<br>Ảnh minh hoạ dùng dữ liệu mẫu, tên và số điện thoại khách hàng là hư cấu.</div>
  <div class="tagline">Zero Point Systems · From Zero To Possibilities.</div>
</section>
${body}
</body></html>`;

fs.writeFileSync(path.join(DIR, "_build-pdf.html"), html);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(DIR, "_build-pdf.html")).href, { waitUntil: "networkidle" });
console.log(await page.evaluate(() => [...document.images].map(i => i.naturalWidth + " " + i.src.slice(-40)).join("\n")), await page.evaluate(() => document.querySelectorAll("h2").length));
await page.pdf({
  path: path.join(DIR, doc.out),
  format: "A4",
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: "<span></span>",
  footerTemplate:
    `<div style="width:100%;font-size:7.5pt;font-family:Montserrat,Arial,sans-serif;color:${ZPS.mist};padding:0 16mm;display:flex;justify-content:space-between"><span>${doc.footer}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  margin: { top: "18mm", bottom: "20mm", left: "16mm", right: "16mm" },
});
await browser.close();
fs.unlinkSync(path.join(DIR, "_build-pdf.html"));
console.log(`✓ ${doc.out}`);
}
