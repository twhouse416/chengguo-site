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
  if (!idCache.has(file)) {
    const html = readFileSync(path.join(root, file), "utf-8");
    idCache.set(file, new Set([...html.matchAll(/\s(?:id|name)="([^"]+)"/g)].map(m => m[1])));
  }
  return idCache.get(file).has(rawAnchor) || idCache.get(file).has(anchor);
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
