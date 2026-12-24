/**
 * 澄果團隊｜成品指紋（2026/12/22 新增）
 * ------------------------------------------------
 * 核心頁面（首頁、文章列表、FAQ 專區、工具總覽、4 個工具、全部已發布文章）＋ tailwind.css 逐檔算 SHA-256，
 * 再把「路徑＋雜湊」排序後合併成一個指紋。
 *   ・建置後檢查、瀏覽器驗收、待推送紀錄都記同一個指紋 → 確認推上去的就是檢查過的那一份
 *   ・正式站複驗逐檔下載核心頁面算雜湊，跟版本庫裡同一個 commit 的檔案比 → 確認正式站已經換成這一版
 * 時間性資料（社區頁、行情）不列入，避免每次建置都變。
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

export const sha256 = buf => createHash("sha256").update(buf).digest("hex");

export function coreFiles(root) {
  const { articles = [] } = JSON.parse(readFileSync(path.join(root, "data/articles.json"), "utf-8"));
  const notes = articles.filter(a => !a.draft).map(a => a.slug);
  const files = ["index.html", "notes/index.html", "faq/index.html", "tools/index.html",
    ...["mortgage", "qingan", "property-tax", "school-zone"].map(s => `tools/${s}/index.html`), "assets/tailwind.css"];
  return { files, notes };
}

export function fingerprintFiles(root, list) {
  const per = {};
  for (const f of [...list].sort()) per[f] = existsSync(path.join(root, f)) ? sha256(readFileSync(path.join(root, f))) : "MISSING";
  const all = sha256(Object.entries(per).map(([k, v]) => `${k}:${v}`).join("\n"));
  return { fingerprint: all.slice(0, 16), files: per };
}

export async function buildFingerprint(root) {
  const { files, notes } = coreFiles(root);
  const { webSlug } = await import(new URL("../build-articles.js", import.meta.url).href);
  return fingerprintFiles(root, [...files, ...notes.map(s => `notes/${webSlug(s)}.html`)]);
}

/* 原始碼指紋：scripts/、data/articles.json、tests/ —— 用來確認前測與後測針對的是同一份原始碼 */
export function sourceFingerprint(root) {
  const h = createHash("sha256");
  const walk = d => readdirSync(d).sort().forEach(f => { const p = path.join(d, f); statSync(p).isDirectory() ? walk(p) : h.update(f + "\0").update(readFileSync(p)); });
  for (const d of ["scripts", "tests"]) if (existsSync(path.join(root, d))) walk(path.join(root, d));
  h.update(readFileSync(path.join(root, "data/articles.json")));
  return h.digest("hex").slice(0, 16);
}
