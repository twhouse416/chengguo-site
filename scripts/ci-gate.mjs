/**
 * 澄果團隊｜建置防護關卡（GitHub Actions 用，本機也能跑）
 * ------------------------------------------------
 * 2026/12/18 經使用者同意加入：核心計算測試或建置後重大檢查失敗，就停止建置、不推送、不上線。
 *
 * 為什麼「失敗就不上線」等於「正式網站維持原樣」：
 *   網站是 GitHub Pages 直接發布 main 分支上已經建好的 HTML。
 *   建置流程最後一步才把新的 HTML 推回 main；這支程式在推送之前回傳失敗，
 *   GitHub Actions 就不會執行後面的推送，線上仍是上一個通過檢查的版本，不會被覆蓋或清空。
 *
 * 用法：
 *   node scripts/ci-gate.mjs pre      建置前：計算公式單元測試（全部通過、數量不得少於下限、各分類都要有跑到）
 *   node scripts/ci-gate.mjs post     建置後：檢查實際產出（重大錯誤擋下、警告只記錄）
 *   node scripts/ci-gate.mjs record   兩關都過、準備推送時：把版本、時間、測試結果寫進 config/deploy-history.jsonl
 * 每一關都會把結果寫到 reports/ci/<關卡>.json 與 .md；在 GitHub Actions 裡也會顯示在執行摘要。
 *
 * 不會因為測試程式壞掉而「當作通過」：測試程式本身出錯、跑出來的項目比下限少、少了某個分類，一律算失敗。
 */
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const PHASE = process.argv[2];
const OUT = path.join(ROOT, "reports", "ci");
mkdirSync(OUT, { recursive: true });
const now = new Date();
const stamp = now.toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00";
const RUN = process.env.GITHUB_RUN_ID
  ? { workflow: process.env.GITHUB_WORKFLOW, run: `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`, sha: process.env.GITHUB_SHA }
  : { workflow: "本機執行", run: "", sha: "" };

/* 單元測試的最低數量與必須出現的分類。新增測試時數量只會變多；
   如果哪天測試檔被改壞、整段沒跑到，數量或分類就會對不上而擋下來。 */
const MIN_UNIT_TESTS = 110;
const REQUIRED_GROUPS = ["新青安", "房地合一稅", "一般房貸", "金額格式", "數學驗證", "央行文章"];
/* 失敗時告訴你該去改哪個檔 */
const WHERE = {
  "新青安": "scripts/tools/qingan.calc.js（evaluateQingan、simulate）",
  "房地合一稅": "scripts/tools/property-tax.calc.js（computeTax、validateTax）",
  "金額格式": "scripts/tools/property-tax.calc.js（fmtMoney）",
  "一般房貸": "scripts/tools/mortgage.calc.js（calc、validateMortgage）",
  "數學驗證": "scripts/tools/mortgage.calc.js（calc）",
  "央行文章": "scripts/build-articles.js（{{X成數差額}}、{{X月付差額}}）",
  "建置後健檢": "建置產出（scripts/build-*.js 與 data/articles.json）",
  "舊錯誤反向搜尋": "命中的文章或工具頁文字（data/articles.json 或 scripts/build-tools.js）",
};

function finish(phase, ok, lines, data) {
  const md = [`## 建置防護：${phase === "pre" ? "建置前計算測試" : phase === "post" ? "建置後檢查" : "部署紀錄"}　${ok ? "✅ 通過" : "❌ 失敗，已停止部署"}`, "", `- 時間：${stamp}`,
    RUN.run ? `- 執行紀錄：${RUN.run}` : "- 本機執行", RUN.sha ? `- 版本：${RUN.sha}` : "", "", ...lines].filter(x => x !== "").join("\n");
  writeFileSync(path.join(OUT, `${phase}.md`), md + "\n");
  writeFileSync(path.join(OUT, `${phase}.json`), JSON.stringify({ phase, ok, time: stamp, ...RUN, ...data }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n\n");
  console.log(md);
  if (!ok) {
    /* GitHub Actions 的錯誤標註：會出現在執行頁面最上方 */
    for (const l of lines.filter(x => x.startsWith("- ❌"))) console.log(`::error title=建置防護 ${phase}::${l.replace(/^- ❌ /, "")}`);
  }
  process.exit(ok ? 0 : 1);
}

if (PHASE === "pre") {
  let results;
  try {
    const { runCalculatorTests } = await import(new URL("./test-calculators.mjs", import.meta.url).href);
    results = await runCalculatorTests();
  } catch (e) {
    finish("pre", false, [`- ❌ 測試程式本身無法執行：${e.message}`, "", "請先修正 scripts/test-calculators.mjs 或它讀取的計算檔，再重新建置。"], { error: e.message });
  }
  const fail = results.filter(r => r.status !== "PASS");
  const groups = new Set(results.map(r => r.group));
  const missingGroups = REQUIRED_GROUPS.filter(g => !groups.has(g));
  const lines = [`單元測試 ${results.length} 項：通過 ${results.length - fail.length}、失敗 ${fail.length}（下限 ${MIN_UNIT_TESTS} 項）`, ""];
  if (results.length < MIN_UNIT_TESTS) lines.push(`- ❌ 實際執行的測試只有 ${results.length} 項，少於下限 ${MIN_UNIT_TESTS} 項，可能有測試被跳過`);
  missingGroups.forEach(g => lines.push(`- ❌ 沒有跑到「${g}」的測試，可能被跳過`));
  fail.forEach(r => lines.push(`- ❌ ${r.id}（${r.group}）${r.input}：預期 ${r.expected}，實際 ${r.actual}。請檢查 ${WHERE[r.group] || "對應的計算檔"}`));
  const ok = !fail.length && results.length >= MIN_UNIT_TESTS && !missingGroups.length;
  finish("pre", ok, lines, { total: results.length, failed: fail.map(r => r.id), missingGroups });
}

if (PHASE === "post") {
  let results;
  try {
    const { runSiteChecksAsync } = await import(new URL("./test-site.mjs", import.meta.url).href);
    ({ results } = await runSiteChecksAsync());
  } catch (e) {
    finish("post", false, [`- ❌ 建置後檢查程式本身無法執行：${e.message}`], { error: e.message });
  }
  const crit = results.filter(r => r.status === "FAIL" && r.severity === "critical");
  const warn = results.filter(r => r.status === "FAIL" && r.severity !== "critical");
  const lines = [`建置後檢查 ${results.length} 項：重大錯誤 ${crit.length}、警告 ${warn.length}`, ""];
  crit.forEach(r => lines.push(`- ❌ ${r.id}（${r.group}）${r.expected}：${r.actual}。請檢查 ${WHERE[r.group] || "建置產出"}`));
  if (warn.length) lines.push("", "以下是警告，只記錄、不擋部署：", ...warn.map(r => `- ⚠️ ${r.id} ${r.expected}：${r.actual}`));
  if (results.length < 30) lines.push(`- ❌ 建置後檢查只跑了 ${results.length} 項，可能有檢查被跳過`);
  finish("post", !crit.length && results.length >= 30, lines, { total: results.length, critical: crit.map(r => r.id), warnings: warn.map(r => r.id) });
}

if (PHASE === "record") {
  /* 兩關都通過才會走到這一步。紀錄跟著這次的建置一起推送，所以只記「已部署」的版本；
     失敗的執行不會推送任何東西，紀錄在 GitHub Actions 的執行摘要與 ci-reports 附件裡（保留 90 天）。 */
  const read = f => existsSync(path.join(OUT, f)) ? JSON.parse(readFileSync(path.join(OUT, f), "utf-8")) : null;
  const pre = read("pre.json"), post = read("post.json");
  if (!pre?.ok || !post?.ok) finish("record", false, ["- ❌ 找不到兩關都通過的紀錄，不寫部署紀錄"], {});
  const line = { time: stamp, workflow: RUN.workflow, run: RUN.run, sourceCommit: RUN.sha,
    unitTests: pre.total, siteChecks: post.total, warnings: post.warnings, status: "通過檢查並推送" };
  const file = path.join(ROOT, "config", "deploy-history.jsonl");
  const old = existsSync(file) ? readFileSync(file, "utf-8").trim().split("\n").filter(Boolean) : [];
  writeFileSync(file, [...old, JSON.stringify(line)].slice(-300).join("\n") + "\n");   // 只留最近 300 筆
  finish("record", true, [`已寫入 config/deploy-history.jsonl（單元測試 ${pre.total} 項、建置後檢查 ${post.total} 項、警告 ${post.warnings.length} 項）`], line);
}

console.error("用法：node scripts/ci-gate.mjs pre|post|record");
process.exit(2);
