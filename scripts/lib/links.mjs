/**
 * 澄果團隊｜站內連結解析（2026/12/22 新增）
 * 相對路徑、根目錄路徑（/x）、同網域絕對網址（https://k7.com.tw/x、//k7.com.tw/x）都換算成站內檔案；
 * 查詢參數（?x=）去掉、片段（#x）保留下來另外檢查錨點。外部網址、mailto、tel 回傳 null。
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const HOSTS = /^(?:https?:)?\/\/(?:www\.)?k7\.com\.tw(?=\/|$)/i;

export function resolveHref(pageRel, href) {
  let h = href.trim().replace(/&amp;/g, "&");
  if (/^(mailto:|tel:|javascript:|data:)/i.test(h)) return null;
  let base = path.posix.dirname(pageRel);
  if (HOSTS.test(h)) { h = h.replace(HOSTS, "") || "/"; }
  else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(h)) return null;      // 其他網域
  const hashAt = h.indexOf("#");
  /* 瀏覽器找錨點時先比對原始（百分比編碼）字串，再比對解碼後的字串，兩者任一相符即可（HTML 規範的作法） */
  const rawAnchor = hashAt >= 0 ? h.slice(hashAt + 1) : "";
  let anchor = rawAnchor; try { anchor = decodeURIComponent(rawAnchor); } catch { /* 保留原字串 */ }
  let p = (hashAt >= 0 ? h.slice(0, hashAt) : h).split("?")[0];
  if (p === "") p = path.posix.basename(pageRel);                  // 只有 #錨點 或 ?參數：同一頁
  let file = p.startsWith("/") ? p.slice(1) : path.posix.normalize(path.posix.join(base, p));
  if (file === "." || file === "") file = "index.html";
  if (file.endsWith("/")) file += "index.html";
  else if (!path.posix.extname(file)) file += "/index.html";          // /tools/qingan → tools/qingan/index.html
  return { file: decodeURIComponent(file).replace(/^\.\//, ""), anchor, rawAnchor };
}

const idCache = new Map();
export function anchorExists(root, file, anchor, rawAnchor = anchor) {
  if (!anchor && !rawAnchor) return true;
  const key = path.join(root, file);   // 以完整路徑當快取鍵：同一個程式裡檢查不同資料夾（自我驗證的暫存副本）不會互相干擾
  if (!idCache.has(key)) {
    const html = readFileSync(key, "utf-8");
    idCache.set(key, new Set([...html.matchAll(/\s(?:id|name)="([^"]+)"/g)].map(m => m[1])));
  }
  return idCache.get(key).has(rawAnchor) || idCache.get(key).has(anchor);
}

export function targetStatus(root, t) {
  const f = path.join(root, t.file);
  if (!existsSync(f) || statSync(f).isDirectory()) return "目的檔不存在";
  if (!anchorExists(root, t.file, t.anchor, t.rawAnchor)) return `錨點 #${t.anchor} 不存在`;
  return "ok";
}

export function pageLinks(html) {
  return [...html.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map(m => m[1]);
}

/* 必要連結：required 寫成站內檔案（"tools/qingan/"、"index.html#faq"），比對頁面上的連結換算後是否相同 */
export function normalizeRequired(r) {
  const t = resolveHref("index.html", r);
  return t;
}

/* ── 2026/12/25：依頁面「區塊」找連結（桌面導覽、行動選單分開看） ──
   marker 是開頭標籤裡的一段文字（例如 id="mobileMenu"）；往前找到這個標籤的開頭，再依同名標籤的開合配對找到結尾。 */
export function extractRegion(html, marker) {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const start = html.lastIndexOf("<", at);
  const tag = (html.slice(start + 1).match(/^([a-zA-Z0-9]+)/) || [])[1];
  if (!tag) return null;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  re.lastIndex = start;
  let depth = 0, m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return null;
}

/* 一頁的必要連結檢查（一般必要連結＋FAQ 專區入口），html 可以傳入記憶體中的版本（自我驗證用） */
export function checkRequiredLinks(root, page, html) {
  const cfg = JSON.parse(readFileSync(path.join(root, "tests/required-links.json"), "utf-8"));
  const out = [];
  const reqs = cfg.pages[page];
  if (reqs) {
    const links = pageLinks(html).map(h => ({ h, t: resolveHref(page, h) })).filter(x => x.t);
    const problems = [];
    for (const r of reqs) {
      const want = normalizeRequired(r);
      const hit = links.filter(x => x.t.file === want.file && x.t.anchor === want.anchor);
      if (!hit.length) { problems.push(`缺少連到 ${r} 的連結`); continue; }
      const st = targetStatus(root, want);
      if (st !== "ok") problems.push(`${r}：${st}`);
    }
    out.push({ kind: "required", count: reqs.length, problems });
  }
  const fq = cfg.faqHub;
  if (fq && fq.pages[page]) {
    const want = normalizeRequired(fq.target);
    const problems = [];
    for (const key of fq.pages[page]) {
      const reg = fq.regions[key];
      const part = extractRegion(html, reg.marker);
      if (!part) { problems.push(`FAQ 專區入口：找不到${reg.label}區塊`); continue; }
      const hits = pageLinks(part).map(h => ({ h, t: resolveHref(page, h) })).filter(x => x.t && x.t.file === want.file && !x.t.anchor);
      if (!hits.length) { problems.push(`FAQ 專區入口：${reg.label}缺少連到 /${fq.target} 的連結（首頁 #faq 或其他頁面不算）`); continue; }
      const st = targetStatus(root, want);
      if (st !== "ok") problems.push(`FAQ 專區入口（${reg.label}）：${st}`);
    }
    out.push({ kind: "faqHub", count: fq.pages[page].length, problems });
  }
  return out;
}
