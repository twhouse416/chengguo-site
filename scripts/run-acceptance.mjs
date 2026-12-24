/**
 * 澄果團隊｜整體驗收（一次跑完全部測試並留下紀錄）
 * ------------------------------------------------
 * 用法（在網站根目錄）：
 *   node scripts/build-site.js && npm run css     ← 先建置
 *   node scripts/run-acceptance.mjs [--out 報告資料夾] [--env 測試環境說明] [--no-browser]
 *
 * 會依序執行：
 *   1. scripts/test-calculators.mjs   計算公式單元測試（新青安、房地合一稅、一般房貸、金額格式、央行文章）
 *   2. scripts/test-site.mjs          建置後全站健檢＋舊錯誤反向搜尋
 *   3. scripts/test-browser.mjs       瀏覽器互動驗收（需要 Playwright；沒有就記為 BLOCKED，不會假裝通過）
 *   4. scripts/audit-content.mjs      既有內容稽核（--built --strict）
 * 輸出：acceptance.json（機器可讀）、acceptance.csv（Excel 可開）、acceptance.md（人看的報告）
 * 有任何 FAIL → 結束代碼 1；只有 BLOCKED／SKIP → 結束代碼 0 但報告會標明。
 */
import { writeFileSync, mkdirSync, readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { execSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadRequired, checkRequired } from "./lib/required-tests.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const now = new Date();
const stamp = now.toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00";
const OUT = arg("--out") || path.join(ROOT, "reports", "acceptance-" + stamp.slice(0, 16).replace(/[:T]/g, ""));
mkdirSync(OUT, { recursive: true });
const ENV = arg("--env") || "本機建置（node scripts/build-site.js 產出的檔案，以本機伺服器開啟）";

/* 測試版本：一律記錄 scripts/、data/articles.json 的內容指紋（同樣的程式與文章 → 同樣的指紋）；
   有 git 時另外記 commit，工作目錄有未提交的變更也會註明，避免把「改到一半」誤認成某個 commit。 */
function version() {
  const h = createHash("sha256");
  const walk = d => readdirSync(d).sort().forEach(f => { const p = path.join(d, f); statSync(p).isDirectory() ? walk(p) : h.update(readFileSync(p)); });
  walk(path.join(ROOT, "scripts")); h.update(readFileSync(path.join(ROOT, "data/articles.json")));
  let v = "內容指紋 " + h.digest("hex").slice(0, 12);
  try {
    const head = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    const dirty = execSync("git status --porcelain scripts data", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    v += `（git ${head}${dirty ? "＋未提交的變更" : ""}）`;
  } catch { /* 沒有 git 就只用內容指紋 */ }
  return v;
}
const VERSION = version();

const all = [];
const push = (source, list) => list.forEach(r => all.push({ ...r, source, datetime: stamp, version: VERSION, env: ENV }));

/* 1. 單元測試 */
const { runCalculatorTests } = await import(new URL("./test-calculators.mjs", import.meta.url).href);
const unitResults = await runCalculatorTests();
push("單元測試（正式程式的純計算函式）", unitResults);

/* 2. 建置後健檢 */
const { runSiteChecksAsync } = await import(new URL("./test-site.mjs", import.meta.url).href);
const site = await runSiteChecksAsync();
push("建置後健檢（靜態）", site.results);
let browserResults = null;

/* 3. 瀏覽器互動 */
let browserBlocked = null;
if (process.argv.includes("--no-browser")) browserBlocked = "以 --no-browser 略過";
else {
  const { runBrowserTests } = await import(new URL("./test-browser.mjs", import.meta.url).href);
  const shots = path.join(OUT, "screenshots"); mkdirSync(shots, { recursive: true });
  const b = await runBrowserTests({ shotsDir: shots });
  if (b.blocked) browserBlocked = b.blocked; else { browserResults = b.results; push("瀏覽器互動（本機伺服器＋Chromium）", b.results); }
}

/* 4. 既有稽核 */
const au = spawnSync(process.execPath, ["scripts/audit-content.mjs", ".", "--built", "--strict"], { encoding: "utf-8" });
const auSummary = (au.stdout.match(/稽核結束：(\d+) 項錯誤、(\d+) 項提醒/) || []);
all.push({ id: "AUDIT", group: "內容稽核", source: "scripts/audit-content.mjs --built --strict", input: "全站", expected: "0 項錯誤",
  actual: auSummary[0] || "無法取得結果", status: au.status === 0 ? "PASS" : "FAIL", note: `提醒 ${auSummary[2] ?? "?"} 項（提醒不影響結果）`,
  datetime: stamp, version: VERSION, env: ENV });
writeFileSync(path.join(OUT, "audit-output.txt"), au.stdout + au.stderr);

/* 指定驗收情境（108 項）：同一編號可能同時有單元測試與瀏覽器測試，兩者都通過才算通過 */
const DESIGNATED = [["新青安", "QA", 30], ["房地合一稅", "TAX", 34], ["一般房貸", "MT", 26], ["文章及FAQ", "CT", 18]];
const summary = DESIGNATED.map(([name, pre, n]) => {
  let pass = 0, fail = 0, blocked = 0; const failed = [];
  for (let i = 1; i <= n; i++) {
    const id = `${pre}${String(i).padStart(2, "0")}`;
    const rs = all.filter(r => new RegExp(`^${id}(\\b|-|[a-z])`).test(r.id));
    if (!rs.length) { blocked++; continue; }
    if (rs.every(r => r.status === "PASS")) pass++; else { fail++; failed.push(id); }
  }
  return { name, total: n, run: pass + fail, pass, fail, notRun: blocked, failed };
});
const totals = summary.reduce((a, s) => ({ total: a.total + s.total, run: a.run + s.run, pass: a.pass + s.pass, fail: a.fail + s.fail, notRun: a.notRun + s.notRun }), { total: 0, run: 0, pass: 0, fail: 0, notRun: 0 });
const allFail = all.filter(r => r.status === "FAIL");

/* 必要測試清單核對（tests/required-tests.json，與建置防護同一套規則） */
const REQ = loadRequired(ROOT);
const reqCheck = {
  unit: checkRequired(REQ.phases.unit, unitResults),
  site: checkRequired(REQ.phases.site, site.results),
  browser: browserResults ? checkRequired(REQ.phases.browser, browserResults) : { ok: false, required: REQ.phases.browser.length, missing: ["（瀏覽器測試未執行）"], duplicate: [], wrongGroup: [], notPass: [] },
};

/* 輸出 */
writeFileSync(path.join(OUT, "acceptance.json"), JSON.stringify({ datetime: stamp, version: VERSION, env: ENV, browserBlocked, summary, totals, requiredCheck: reqCheck,
  executed: all.length, failed: allFail.length, results: all }, null, 2));
const csvEsc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
const cols = ["id", "group", "source", "datetime", "version", "env", "page", "input", "expected", "actual", "status", "note"];
writeFileSync(path.join(OUT, "acceptance.csv"), "\uFEFF" + [
  ["測試編號", "分類", "測試來源", "測試日期時間", "測試版本", "測試環境", "測試頁面", "輸入條件", "預期結果", "實際結果", "驗收狀態", "備註／差異"].map(csvEsc).join(","),
  ...all.map(r => cols.map(c => csvEsc(r[c])).join(",")),
].join("\r\n"));
const md = [
  `# 整體驗收報告`, ``, `- 測試時間：${stamp}（台北時間）`, `- 測試版本：${VERSION}`, `- 測試環境：${ENV}`,
  `- 瀏覽器測試：${browserBlocked ? "BLOCKED／SKIP（" + browserBlocked + "）" : "已執行"}`, ``,
  `## 指定驗收情境（108 項）`, ``, `| 類別 | 指定數 | 實際執行 | 通過 | 失敗 | 未執行 |`, `|---|---:|---:|---:|---:|---:|`,
  ...summary.map(s => `| ${s.name} | ${s.total} | ${s.run} | ${s.pass} | ${s.fail} | ${s.notRun} |`),
  `| 合計 | ${totals.total} | ${totals.run} | ${totals.pass} | ${totals.fail} | ${totals.notRun} |`, ``,
  `## 必要測試清單核對（tests/required-tests.json）`, ``, `| 階段 | 必要項目 | 結果 | 缺少 | 重複 | 分類不符 | 未通過 |`, `|---|---:|---|---:|---:|---:|---:|`,
  ...Object.entries(reqCheck).map(([k, c]) => `| ${k} | ${c.required} | ${c.ok ? "通過" : "未通過"} | ${c.missing.length} | ${c.duplicate.length} | ${c.wrongGroup.length} | ${c.notPass.length} |`), ``,
  `## 全部測試（含單元、健檢、跨裝置、回歸）`, ``, `實際執行 ${all.length} 項，通過 ${all.length - allFail.length}，失敗 ${allFail.length}。`, ``,
  ...(allFail.length ? ["### 失敗項目", "", ...allFail.map(r => `- ${r.id}（${r.source}）${r.input}：預期 ${r.expected}，實際 ${r.actual}`), ""] : []),
  `## 逐項結果`, ``, `| 編號 | 來源 | 輸入 | 預期 | 實際 | 狀態 |`, `|---|---|---|---|---|---|`,
  ...all.map(r => `| ${r.id} | ${r.source} | ${String(r.input).replace(/\|/g, "／")} | ${String(r.expected).replace(/\|/g, "／")} | ${String(r.actual).replace(/\|/g, "／").slice(0, 200)} | ${r.status} |`),
].join("\n");
writeFileSync(path.join(OUT, "acceptance.md"), md);
console.log(`指定驗收 ${totals.total} 項：執行 ${totals.run}、通過 ${totals.pass}、失敗 ${totals.fail}、未執行 ${totals.notRun}`);
console.log(`全部測試 ${all.length} 項：失敗 ${allFail.length}${browserBlocked ? `；瀏覽器測試 BLOCKED（${browserBlocked}）` : ""}`);
console.log(`報告：${OUT}`);
console.log(`必要清單：${Object.entries(reqCheck).map(([k, c]) => `${k} ${c.ok ? "通過" : "未通過"}（${c.required} 項）`).join("、")}`);
process.exit(allFail.length || Object.values(reqCheck).some(c => !c.ok) ? 1 : 0);
