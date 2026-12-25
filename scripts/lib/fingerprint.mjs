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
import { execFileSync } from "node:child_process";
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

/* ── 2026/12/25b：完整發布指紋與建置輸入指紋 ──
   publishFingerprint：會發布到 Pages 的「全部」檔案（規則與 stage-pages.mjs 相同：排除 .git、node_modules、reports、_site，
     以及名稱以 . _ # 開頭或 ~ 結尾者），不只核心頁面。待推送紀錄與 Pages 發布成品都要對上這個值。
   inputFingerprint：會影響建置結果的輸入——data/（含流程自動抓的行情、影片、社區成交）、src/、config/（不含建置產生的
     page-state.json 與部署紀錄）、package.json、package-lock.json、tailwind.config.js。建置完成時記一次，推送前再算一次，必須相同。 */
const PUBLISH_SKIP_TOP = new Set(["node_modules", "reports", "_site"]);
const hiddenName = n => /^[._#]/.test(n) || n.endsWith("~");
export function listPublishFiles(root, skipTop = PUBLISH_SKIP_TOP) {
  const out = [];
  const walk = (rel = "") => {
    for (const n of readdirSync(path.join(root, rel)).sort()) {
      if (hiddenName(n) || (!rel && skipTop.has(n))) continue;
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(path.join(root, r)).isDirectory()) walk(r); else out.push(r);
    }
  };
  walk();
  return out;
}
export function publishFingerprint(root, skipTop) {
  /* 部署紀錄檔本身不列入：它是在指紋算好之後才寫入「待推送」這一行，列入會變成循環 */
  const files = listPublishFiles(root, skipTop).filter(f => f !== "config/deploy-history.jsonl");
  const h = createHash("sha256");
  for (const f of files) h.update(f + "\0" + sha256(readFileSync(path.join(root, f))) + "\n");
  return { fingerprint: h.digest("hex").slice(0, 16), count: files.length };
}
const INPUT_ROOTS = ["data", "src", "config", "package.json", "package-lock.json", "tailwind.config.js"];
const INPUT_EXCLUDE = new Set(["config/page-state.json", "config/deploy-history.jsonl"]);
export function inputFingerprint(root) {
  const h = createHash("sha256"); let count = 0;
  const add = r => { if (INPUT_EXCLUDE.has(r)) return; h.update(r + "\0" + sha256(readFileSync(path.join(root, r))) + "\n"); count++; };
  const walk = r => { const p = path.join(root, r); if (!existsSync(p)) return; if (statSync(p).isDirectory()) readdirSync(p).sort().forEach(n => walk(`${r}/${n}`)); else add(r); };
  INPUT_ROOTS.forEach(walk);
  return { fingerprint: h.digest("hex").slice(0, 16), count };
}

/* ── 2026/12/25b（隔離模擬 D06 發現）：以「推送後 main 上會有的內容」為準算發布指紋 ──
   建置會順手改到不在提交清單裡的手工頁面（例如 CGSYS、listing 加上 id="main"），這些改動不會被提交，
   所以發布成品也不能用工作目錄，要用提交後的版本庫內容。這裡模擬「只提交 publishPaths 之後的版本」：
     ・在 publishPaths 底下的檔案 → 用工作目錄的內容（會被提交）
     ・其他被改過的已追蹤檔案 → 用 HEAD 的內容（不會被提交）
     ・其他未追蹤的檔案 → 不列入（不會被提交）
   stage-pages.mjs 從 git archive HEAD 取出發布成品，兩邊對得上才發布。 */
export function committedPublishFingerprint(root, publishPaths) {
  const under = f => publishPaths.some(p => { p = p.replace(/\/$/, ""); return f === p || f.startsWith(p + "/"); });
  const git = (...a) => execFileSync("git", ["-c", "core.quotepath=false", ...a], { cwd: root, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const status = git("status", "--porcelain", "-z", "--untracked-files=all").toString("utf-8").split("\0").filter(Boolean);
  const changed = new Map();   // 路徑 → 狀態碼
  for (let i = 0; i < status.length; i++) { const code = status[i].slice(0, 2), f = status[i].slice(3); changed.set(f, code); if (/^R/.test(code)) i++; }
  const tracked = new Set(git("ls-tree", "-r", "--name-only", "-z", "HEAD").toString("utf-8").split("\0").filter(Boolean));
  const files = new Map();
  for (const f of tracked) files.set(f, "head");
  for (const [f, code] of changed) {
    if (under(f)) { if (code.includes("D")) files.delete(f); else files.set(f, "work"); }
    else if (!tracked.has(f)) files.delete(f);
  }
  const keep = [...files.keys()].filter(f => f !== "config/deploy-history.jsonl" && !f.split("/").some(seg => /^[._#]/.test(seg) || seg.endsWith("~"))
    && !["node_modules", "reports", "_site"].includes(f.split("/")[0])).sort();
  const h = createHash("sha256");
  for (const f of keep) {
    const buf = files.get(f) === "work" || !changed.has(f) ? readFileSync(path.join(root, f)) : git("show", `HEAD:${f}`);
    h.update(f + "\0" + sha256(buf) + "\n");
  }
  return { fingerprint: h.digest("hex").slice(0, 16), count: keep.length };
}
