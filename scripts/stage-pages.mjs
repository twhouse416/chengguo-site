/**
 * 澄果團隊｜準備 GitHub Pages 發布成品（2026/12/25 新增，使用者 12/25 指令第二項）
 * ------------------------------------------------
 * 只有在 Pages 發布來源改成「GitHub Actions」之後才會用到（repo 變數 PAGES_DEPLOY_MODE=actions）。
 * 把「這次通過全部建置防護」的工作目錄複製到 _site/，再交給 actions/upload-pages-artifact 與 deploy-pages 發布。
 * 這樣正式站只會發布通過驗收的成品；任何一關失敗，後面的發布工作根本不會執行。
 *
 * 複製規則比照現在 GitHub Pages（從 main 分支發布、經過 Jekyll）會公開的檔案：
 *   排除 .git、node_modules、reports、_site 本身，以及名稱以「.」「_」「#」開頭或「~」結尾的檔案與資料夾（Jekyll 預設不發布）。
 * 複製完會重算核心頁面的成品指紋，必須等於本次「待推送」核對過的指紋，不同就失敗、不發布。
 * 用法：node scripts/stage-pages.mjs [輸出資料夾，預設 _site]
 */
import { readdirSync, statSync, mkdirSync, copyFileSync, rmSync, readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFingerprint } from "./lib/fingerprint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const OUTDIR = path.resolve(ROOT, process.argv[2] || "_site");
const SKIP_TOP = new Set(["node_modules", "reports", path.basename(OUTDIR)]);
const hidden = n => /^[._#]/.test(n) || n.endsWith("~");

rmSync(OUTDIR, { recursive: true, force: true });
let files = 0, bytes = 0;
const walk = (rel = "") => {
  for (const n of readdirSync(path.join(ROOT, rel))) {
    if (hidden(n) || (!rel && SKIP_TOP.has(n))) continue;
    const r = rel ? `${rel}/${n}` : n, src = path.join(ROOT, r), st = statSync(src);
    if (st.isDirectory()) walk(r);
    else { mkdirSync(path.dirname(path.join(OUTDIR, r)), { recursive: true }); copyFileSync(src, path.join(OUTDIR, r)); files++; bytes += st.size; }
  }
};
walk();

/* 核對：發布成品的核心頁面指紋 ＝ 這次驗收過的指紋 */
const pending = existsSync("reports/ci/pending.json") ? JSON.parse(readFileSync("reports/ci/pending.json", "utf-8")) : null;
const staged = await buildFingerprint(OUTDIR);
const ok = !!pending?.ok && pending.buildFingerprint === staged.fingerprint;
const rec = { time: new Date().toISOString(), outDir: path.relative(ROOT, OUTDIR), files, bytes, stagedFingerprint: staged.fingerprint,
  verifiedFingerprint: pending?.buildFingerprint || null, ok };
mkdirSync("reports/ci", { recursive: true });
writeFileSync("reports/ci/stage-pages.json", JSON.stringify(rec, null, 2));
const msg = ok ? `發布成品已準備：${files} 個檔案，核心頁面指紋 ${staged.fingerprint} 與驗收版本相同`
  : `發布成品的核心頁面指紋 ${staged.fingerprint} 與驗收版本 ${pending?.buildFingerprint || "（沒有通過的待推送紀錄）"} 不同，停止發布`;
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 發布成品\n\n${ok ? "✅" : "❌"} ${msg}\n\n`);
console.log(msg);
if (!ok) { console.log(`::error title=發布成品::${msg}`); process.exit(1); }
