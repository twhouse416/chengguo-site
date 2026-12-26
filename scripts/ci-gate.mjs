/**
 * 澄果團隊｜建置防護關卡（GitHub Actions 用，本機也能跑）
 * ------------------------------------------------
 * 2026/12/18 經使用者同意加入：核心計算測試或建置後重大檢查失敗，就停止建置、不推送、不上線。
 * 2026/12/22 加強（使用者 12/22 指令第三、五、六、九項）：
 *   ・必要測試改成逐一核對 tests/required-tests.json 的編號（缺少、重複、FAIL、SKIP、BLOCKED、無狀態都擋），
 *     數量下限與分類只當輔助，不能用多跑無關案例抵銷漏跑。
 *   ・新增 browser 關卡：用這次建置出來的檔案啟動本機靜態站，以 Chromium 跑必要互動案例。
 *     Playwright 找不到、瀏覽器起不來、測試程式出錯、必要案例缺少，一律算失敗。
 *   ・部署紀錄分階段：推送前只寫「待推送」，推送成功／失敗、取消、無內容變更另外記在執行摘要與附件，
 *     不再於推送前寫「通過檢查並推送」；也不會為了寫狀態再推送一次。
 *   ・每一關記下 run ID／attempt、原始碼指紋、成品指紋；待推送時三者必須跟這一次執行一致，舊報告不算數。
 *
 * 為什麼「失敗就不上線」等於「正式網站維持原樣」：
 *   網站是 GitHub Pages 直接發布 main 分支上已經建好的 HTML。
 *   建置流程最後一步才把新的 HTML 推回 main；這支程式在推送之前回傳失敗，
 *   GitHub Actions 就不會執行後面的推送，線上仍是上一個通過檢查的版本，不會被覆蓋或清空。
 *   （直接上傳 HTML 到 main、只改 workflow 等不經過建置的路徑不在這個保護範圍內，見交付說明。）
 *
 * 用法：
 *   node scripts/ci-gate.mjs pre                 建置前：計算公式單元測試
 *   node scripts/ci-gate.mjs build               建置完成：記下成品指紋
 *   node scripts/ci-gate.mjs post                建置後：靜態檢查（重大錯誤擋下、警告只記錄）
 *   node scripts/ci-gate.mjs browser             建置後：瀏覽器必要互動案例
 *   node scripts/ci-gate.mjs record pending -- 路徑...   推送前：確認四關都是這一次、同一份成品；有內容變更才寫「待推送」
 *   node scripts/ci-gate.mjs decide-publish      推送之後：決定這次要不要準備發布成品、部署（2026/12/25e）
 *   node scripts/ci-gate.mjs record final        結束時（不論成敗）：記錄最終狀態到執行摘要與附件
 *
 * 2026/12/25e「無內容變更」也留完整紀錄，但不為紀錄推送、不空提交、不重新部署：
 *   ・內容差異：建置後工作目錄的發布路徑 vs 版本庫 HEAD（git status，不含部署紀錄檔）。沒有差異 → 不提交、不推送。
 *   ・發布差異：版本庫 HEAD 全部發布檔案的指紋 vs 正式站 config/deploy-state.json（上次部署時隨成品一起發布的狀態檔）。
 *     確認相同 → 不準備發布成品、不部署；確認不同（例如直接上傳到 main 的檔案）→ 發布；讀不到或不可信 → 受阻（2026/12/26b）。
 *   ・人工途徑：只有手動執行（workflow_dispatch）、第一次執行、選擇 publish_mode 並輸入正確網域才成立（詳見 lib/publish-decision.mjs）。
 *   ・結果分開記：no-change／repo-differs-from-live／pushed／same-on-remote／same-on-remote-deploy／superseded／push-failed／
 *     gate-failed／compare-failed／precheck-failed／cancelled。
 *   2026/12/26b：讀不到或讀到不可信的正式站基準一律「受阻、不發布」（baseline-unreachable／http-error／not-found／invalid／
 *     env-mismatch），不再推定有差異而自動部署。首次發布、恢復只能由人工手動執行並明確選擇（manual-first-publish／manual-restore）。
 *   紀錄寫在執行摘要與 ci-reports-<run>-<attempt> 附件（final.json／final.md／stages.jsonl），不寫進版本庫。
 * 每一關都會把結果寫到 reports/ci/<關卡>.json 與 .md；在 GitHub Actions 裡也會顯示在執行摘要。
 */
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadRequired, checkRequired, describeRequired } from "./lib/required-tests.mjs";
import { buildFingerprint, sourceFingerprint, committedPublishFingerprint, inputFingerprint } from "./lib/fingerprint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const PHASE = process.argv[2];
const SUB = process.argv[3];
const OUT = path.join(ROOT, "reports", "ci");
mkdirSync(OUT, { recursive: true });
const now = new Date();
const stamp = now.toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00";
const E = process.env;
const RUN = {
  workflow: E.GITHUB_WORKFLOW || "本機執行",
  runId: E.GITHUB_RUN_ID || "",
  runAttempt: E.GITHUB_RUN_ATTEMPT || "",
  run: E.GITHUB_RUN_ID ? `${E.GITHUB_SERVER_URL}/${E.GITHUB_REPOSITORY}/actions/runs/${E.GITHUB_RUN_ID}/attempts/${E.GITHUB_RUN_ATTEMPT || 1}` : "",
  sourceSha: E.GITHUB_SHA || "",
  /* 同一次執行的識別：run ID＋attempt。本機可用 CI_GATE_RUN_KEY 指定，否則一律 "local" */
  runKey: E.GITHUB_RUN_ID ? `${E.GITHUB_RUN_ID}-${E.GITHUB_RUN_ATTEMPT || 1}` : (E.CI_GATE_RUN_KEY || "local"),
};

/* 數量下限與分類：只當輔助檢查；主要判斷是 tests/required-tests.json 的逐項核對 */
const MIN_UNIT_TESTS = 110;
const REQUIRED_GROUPS = ["新青安", "房地合一稅", "一般房貸", "金額格式", "數學驗證", "央行文章"];
const WHERE = {
  "新青安": "scripts/tools/qingan.calc.js（evaluateQingan、simulate、describePeriods）",
  "房地合一稅": "scripts/tools/property-tax.calc.js（computeTax、validateTax）",
  "金額格式": "scripts/tools/property-tax.calc.js（fmtMoney）",
  "一般房貸": "scripts/tools/mortgage.calc.js（calc、validateMortgage）",
  "數學驗證": "scripts/tools/mortgage.calc.js（calc）",
  "央行文章": "scripts/build-articles.js（{{X成數差額}}、{{X月付差額}}）",
  "建置後健檢": "建置產出（scripts/build-*.js 與 data/articles.json）",
  "舊錯誤反向搜尋": "命中的文章或工具頁文字（data/articles.json 或 scripts/build-tools.js）",
  "文章及FAQ": "新青安 FAQ 答案（data/articles.json 的 faq[].a／short、scripts/build-tools.js 的工具 FAQ），條件表在 tests/policy-conditions.json",
  "核心連結": "核心頁面的連結（scripts/build-*.js），必要清單在 tests/required-links.json",
  "原生欄位": "試算工具輸入欄位的 step／min（scripts/tools/*.calc.js 的 NumInput）",
};
const TITLE = { pre: "建置前計算測試", build: "建置完成", post: "建置後檢查", browser: "瀏覽器必要互動驗收", pending: "待推送紀錄", final: "本次執行最終狀態" };

const readJson = f => { try { return JSON.parse(readFileSync(path.join(OUT, f), "utf-8")); } catch { return null; } };

function finish(phase, ok, lines, data, { exit = true } = {}) {
  const md = [`## 建置防護：${TITLE[phase] || phase}　${ok ? "✅ 通過" : "❌ 失敗，已停止部署"}`, "",
    `- 時間：${stamp}（Asia/Taipei）`, RUN.run ? `- 執行紀錄：${RUN.run}` : "- 本機執行",
    RUN.sourceSha ? `- 來源 commit：${RUN.sourceSha}` : "", data?.buildFingerprint ? `- 成品指紋：${data.buildFingerprint}` : "",
    "", ...lines].filter(x => x !== "").join("\n");
  writeFileSync(path.join(OUT, `${phase}.md`), md + "\n");
  writeFileSync(path.join(OUT, `${phase}.json`), JSON.stringify({ phase, ok, time: stamp, tz: "Asia/Taipei", ...RUN, ...data }, null, 2));
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, md + "\n\n");
  console.log(md);
  if (!ok) for (const l of lines.filter(x => x.startsWith("- ❌"))) console.log(`::error title=建置防護 ${TITLE[phase] || phase}::${l.replace(/^- ❌ /, "")}`);
  if (exit) process.exit(ok ? 0 : 1);
}
const failLines = rs => rs.map(r => `- ❌ ${r.id}（${r.group}）${r.input ?? ""}：預期 ${r.expected}，實際 ${String(r.actual).slice(0, 300)}。請檢查 ${WHERE[r.group] || "對應的檔案"}`);

let REQ;
try { REQ = loadRequired(ROOT); }
catch (e) { if (["pre", "post", "browser"].includes(PHASE)) finish(PHASE, false, [`- ❌ 必要測試清單 tests/required-tests.json 無法讀取：${e.message}`], { error: e.message }); }

/* ── 建置前：單元測試 ── */
if (PHASE === "pre") {
  let results;
  try {
    const { runCalculatorTests } = await import(new URL("./test-calculators.mjs", import.meta.url).href);
    results = await runCalculatorTests();
  } catch (e) {
    finish("pre", false, [`- ❌ 測試程式本身無法執行：${e.message}`, "", "請先修正 scripts/test-calculators.mjs 或它讀取的計算檔，再重新建置。"], { error: e.message });
  }
  const req = checkRequired(REQ.phases.unit, results);
  const fail = results.filter(r => r.status !== "PASS");
  const groups = new Set(results.map(r => r.group));
  const missingGroups = REQUIRED_GROUPS.filter(g => !groups.has(g));
  const lines = [`單元測試 ${results.length} 項：通過 ${results.length - fail.length}、未通過 ${fail.length}`, ...describeRequired(req), ""];
  if (results.length < MIN_UNIT_TESTS) lines.push(`- ❌ 實際執行的測試只有 ${results.length} 項，少於輔助下限 ${MIN_UNIT_TESTS} 項`);
  missingGroups.forEach(g => lines.push(`- ❌ 沒有跑到「${g}」的測試`));
  lines.push(...failLines(fail));
  const ok = req.ok && !fail.length && results.length >= MIN_UNIT_TESTS && !missingGroups.length;
  finish("pre", ok, lines, { total: results.length, required: req, failed: fail.map(r => r.id), missingGroups, sourceFingerprint: sourceFingerprint(ROOT) });
}

/* ── 建置完成：記下成品指紋 ── */
if (PHASE === "build") {
  const fp = await buildFingerprint(ROOT);
  const missing = Object.entries(fp.files).filter(([, h]) => h === "MISSING").map(([f]) => f);
  const inp = inputFingerprint(ROOT);   // 2026/12/25b：建置輸入（含流程自動抓的資料）在建置當下的快照
  finish("build", !missing.length, missing.length ? [`- ❌ 建置後缺少核心檔案：${missing.join("、")}`] : [`核心檔案 ${Object.keys(fp.files).length} 個都已產生`, `建置輸入快照：${inp.fingerprint}（${inp.count} 個檔案）`],
    { buildFingerprint: fp.fingerprint, files: fp.files, sourceFingerprint: sourceFingerprint(ROOT), inputFingerprint: inp.fingerprint, inputCount: inp.count });
}

/* ── 建置後：靜態檢查 ── */
if (PHASE === "post") {
  let results;
  try {
    const { runSiteChecksAsync } = await import(new URL("./test-site.mjs", import.meta.url).href);
    ({ results } = await runSiteChecksAsync());
  } catch (e) {
    finish("post", false, [`- ❌ 建置後檢查程式本身無法執行：${e.message}`], { error: e.message });
  }
  const req = checkRequired(REQ.phases.site, results);
  const crit = results.filter(r => r.status !== "PASS" && r.severity === "critical");
  const warn = results.filter(r => r.status !== "PASS" && r.severity !== "critical");
  const lines = [`建置後檢查 ${results.length} 項：重大錯誤 ${crit.length}、警告 ${warn.length}`, ...describeRequired(req), "", ...failLines(crit)];
  if (warn.length) lines.push("", "以下是警告，只記錄、不擋部署：", ...warn.map(r => `- ⚠️ ${r.id} ${r.expected}：${String(r.actual).slice(0, 200)}`));
  if (results.length < 30) lines.push(`- ❌ 建置後檢查只跑了 ${results.length} 項，少於輔助下限 30 項`);
  const fp = await buildFingerprint(ROOT);
  finish("post", req.ok && !crit.length && results.length >= 30, lines,
    { total: results.length, required: req, critical: crit.map(r => r.id), warnings: warn.map(r => r.id), buildFingerprint: fp.fingerprint, sourceFingerprint: sourceFingerprint(ROOT) });
}

/* ── 建置後：瀏覽器必要互動 ── */
if (PHASE === "browser") {
  const shots = path.join(OUT, "screenshots"); mkdirSync(shots, { recursive: true });
  let b;
  try {
    const { runBrowserTests } = await import(new URL("./test-browser.mjs", import.meta.url).href);
    b = await runBrowserTests({ shotsDir: shots });
  } catch (e) {
    finish("browser", false, [`- ❌ 瀏覽器測試程式執行中斷：${e.message.split("\n")[0]}`], { error: e.message });
  }
  if (b.blocked) finish("browser", false, [`- ❌ 瀏覽器測試無法執行（BLOCKED）：${b.blocked}`, "BLOCKED 不視為通過。"], { blocked: b.blocked });
  writeFileSync(path.join(OUT, "browser-results.json"), JSON.stringify(b.results, null, 2));
  const req = checkRequired(REQ.phases.browser, b.results);
  const reqIds = new Set(REQ.phases.browser.map(x => x.id));
  const fail = b.results.filter(r => r.status !== "PASS");
  const warn = fail.filter(r => !reqIds.has(r.id));
  const lines = [`瀏覽器測試 ${b.results.length} 項：未通過 ${fail.length}（其中必要項目 ${fail.length - warn.length}）`, ...describeRequired(req), "",
    ...failLines(fail.filter(r => reqIds.has(r.id)))];
  if (warn.length) lines.push("", "以下非必要項目（跨寬度等）只記警告：", ...warn.map(r => `- ⚠️ ${r.id} ${r.expected}：${String(r.actual).slice(0, 200)}`));
  const fp = await buildFingerprint(ROOT);
  finish("browser", req.ok, lines, { total: b.results.length, required: req, failed: fail.map(r => r.id), warnings: warn.map(r => r.id),
    buildFingerprint: fp.fingerprint, sourceFingerprint: sourceFingerprint(ROOT) });
}

/* ── 推送重試時的成品核對（2026/12/25）：git-push-retry.sh 以遠端為底重組後呼叫。
   核心頁面的成品指紋必須等於「待推送」時驗收過的指紋，否則代表推上去的不是驗收過的那一份。 ── */
if (PHASE === "verify-tree") {
  const pending = readJson("pending.json");
  const fp = await buildFingerprint(ROOT);
  const ok = !!pending?.ok && pending.buildFingerprint === fp.fingerprint;
  console.log(ok ? `成品指紋相符：${fp.fingerprint}` : `成品指紋不符：驗收時 ${pending?.buildFingerprint || "（沒有待推送紀錄）"}／現在 ${fp.fingerprint}`);
  process.exit(ok ? 0 : 1);
}

/* ── 紀錄 ── */
if (PHASE === "record") {
  const HISTORY = path.join(ROOT, "config", "deploy-history.jsonl");
  const stagesFile = path.join(OUT, "stages.jsonl");
  const gates = ["pre", "build", "post", "browser"];
  const reports = Object.fromEntries(gates.map(g => [g, readJson(`${g}.json`)]));
  const summaryOf = r => r ? { ok: r.ok, total: r.total ?? null, required: r.required ? { count: r.required.required, missing: r.required.missing.length, notPass: r.required.notPass.length, duplicate: r.required.duplicate.length } : null,
    failed: [...(r.failed || []), ...(r.critical || [])], runKey: r.runKey, time: r.time } : { ok: false, missingReport: true };
  const base = () => ({ schema: 2, time: stamp, tz: "Asia/Taipei", workflow: RUN.workflow, runId: RUN.runId, runAttempt: RUN.runAttempt, run: RUN.run,
    sourceSha: RUN.sourceSha, stages: Object.fromEntries(gates.map(g => [g, summaryOf(reports[g])])) });

  if (SUB === "pending") {
    /* 1. 四關都必須是「這一次執行」、針對「同一份原始碼與成品」的通過報告；舊報告、別次執行的報告不算數 */
    const problems = [];
    const src = sourceFingerprint(ROOT);
    const fp = await buildFingerprint(ROOT);
    for (const g of gates) {
      const r = reports[g];
      if (!r) { problems.push(`找不到「${TITLE[g]}」的報告（該關沒有執行或中途失敗）`); continue; }
      if (!r.ok) problems.push(`「${TITLE[g]}」未通過`);
      if (r.runKey !== RUN.runKey) problems.push(`「${TITLE[g]}」的報告來自別次執行（${r.runKey}），不是這一次（${RUN.runKey}）`);
      if (r.sourceFingerprint !== src) problems.push(`「${TITLE[g]}」檢查的原始碼與現在不同（報告 ${r.sourceFingerprint}／現在 ${src}）`);
      if (g !== "pre" && r.buildFingerprint !== fp.fingerprint) problems.push(`「${TITLE[g]}」檢查的成品與現在不同（報告 ${r.buildFingerprint}／現在 ${fp.fingerprint}）`);
    }
    const inp = inputFingerprint(ROOT);
    if (reports.build && reports.build.inputFingerprint !== inp.fingerprint) problems.push(`建置之後建置輸入被改動過（建置時 ${reports.build.inputFingerprint}／現在 ${inp.fingerprint}），這份產物與報告不能代表現在的輸入`);
    const sepAt = process.argv.indexOf("--");
    let pub;   // 推送後 main 上會有的全部發布檔案
    try { pub = committedPublishFingerprint(ROOT, sepAt > 0 ? process.argv.slice(sepAt + 1) : []); }
    catch (e) { finish("pending", false, [`- ❌ 無法比對內容變更（無法讀取版本庫）：${e.message.split("\n")[0]}`], { ...base(), buildFingerprint: fp.fingerprint, resultCode: "compare-failed", status: "失敗：無法完成內容比對", problems: [`無法讀取版本庫：${e.message.split("\n")[0]}`] }); }
    if (problems.length) finish("pending", false, problems.map(p => `- ❌ ${p}`), { ...base(), buildFingerprint: fp.fingerprint, resultCode: "precheck-failed", status: "失敗：推送前核對未通過", problems });

    /* 2. 有沒有實際內容變更（部署紀錄檔本身不算）：沒有就記「無內容變更」，不寫部署紀錄、不推送、不製造修訂日期 */
    const sep = process.argv.indexOf("--");
    const paths = sep > 0 ? process.argv.slice(sep + 1).filter(p => p !== "config/deploy-history.jsonl") : [];
    if (!paths.length) finish("pending", false, ["- ❌ 沒有指定要發布的路徑（用法：record pending -- 路徑...）"], { ...base() });
    let changed = [];
    try {
      const out = execFileSync("git", ["-c", "core.quotepath=false", "status", "--porcelain", "--", ...paths], { encoding: "utf-8" });
      changed = out.split("\n").filter(Boolean);
    } catch (e) { finish("pending", false, [`- ❌ 無法比對內容變更：${e.message.split("\n")[0]}`], { ...base(), resultCode: "compare-failed", status: "失敗：無法完成內容比對", problems: [`git status 失敗：${e.message.split("\n")[0]}`] }); }
    let headSha = ""; try { headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim(); } catch { /* 留空 */ }
    const basis = `建置後工作目錄的發布路徑（${paths.length} 個，不含 config/deploy-history.jsonl）與版本庫 HEAD ${headSha.slice(0, 12)} 比對（git status --porcelain）`;
    const setOut = (k, v) => { if (E.GITHUB_OUTPUT) appendFileSync(E.GITHUB_OUTPUT, `${k}=${v}\n`); };
    if (!changed.length) {
      const line = { ...base(), headSha, buildFingerprint: fp.fingerprint, coreCount: Object.keys(fp.files).length, publishFingerprint: pub.fingerprint, publishCount: pub.count, inputFingerprint: inp.fingerprint,
        status: "無內容變更", changedFiles: 0, comparisonBasis: basis };
      appendFileSync(stagesFile, JSON.stringify(line) + "\n");
      setOut("changed", "false");
      finish("pending", true, ["四關都通過，但這次建置的結果與版本庫相同：記為「無內容變更」，不寫部署紀錄、不提交、不推送。", `- 比對基準：${basis}`,
        `- 核心頁面指紋 ${fp.fingerprint}（${Object.keys(fp.files).length} 檔）；全部發布檔案指紋 ${pub.fingerprint}（${pub.count} 檔）`, "- 要不要部署由下一步「決定是否發布」依正式站上次發布的指紋判斷。"], line);
    }
    /* 3. 有變更：寫一筆「待推送」（跟著這次推送一起進版本庫）。推送是否成功、Pages、正式站複驗另外記在執行摘要與附件。 */
    const line = { ...base(), headSha, buildFingerprint: fp.fingerprint, coreCount: Object.keys(fp.files).length, publishFingerprint: pub.fingerprint, publishCount: pub.count, inputFingerprint: inp.fingerprint, changedFiles: changed.length, comparisonBasis: basis,
      status: "待推送（已通過建置前測試、建置、建置後檢查、瀏覽器驗收）",
      next: "推送結果見本次執行摘要與 ci-reports 附件；Pages 發布與正式站複驗見「正式站上線後複驗」流程" };
    const old = existsSync(HISTORY) ? readFileSync(HISTORY, "utf-8").split("\n").filter(Boolean) : [];
    writeFileSync(HISTORY, [...old, JSON.stringify(line)].slice(-300).join("\n") + "\n");   // 舊格式紀錄原樣保留，只留最近 300 筆
    appendFileSync(stagesFile, JSON.stringify(line) + "\n");
    setOut("changed", "true");
    finish("pending", true, [`有 ${changed.length} 個檔案變更，已寫入「待推送」紀錄。`], line);
  }

  if (SUB === "final") {
    /* 不論成敗都會執行（workflow 的 if: always()）。只寫執行摘要與附件，不寫進版本庫，不會再觸發發布。
       2026/12/25e：每一種結果用不同的代碼記錄（result），並明寫有沒有推送、有沒有部署；「無內容變更」只在必要驗收全部通過、
       內容比對完成、而且正式站已是同一份內容時才會出現。 */
    const job = E.JOB_STATUS || "";            // success / failure / cancelled
    const push = E.PUSH_OUTCOME || "";         // success / failure / cancelled / skipped / ""
    const pending = readJson("pending.json");
    const pushRec = readJson("push.json");     // git-push-retry.sh 寫的推送結果
    const pub = readJson("publish.json");      // decide-publish 寫的發布決定
    const modeRec = readJson("mode.json");     // 2026/12/26c：推送前人工參數檢查
    const firstBad = gates.find(g => !reports[g] || !reports[g].ok);
    let result, status, ok = true, publishing = false;
    if (job === "cancelled" || push === "cancelled") { result = "cancelled"; status = "取消：未完成，未推送、未部署"; ok = false; }
    else if (firstBad) { result = "gate-failed"; status = `失敗：${TITLE[firstBad]}${reports[firstBad] ? "未通過" : "沒有完成"}，未推送、未部署`; ok = false; }
    else if (modeRec && !modeRec.ok) { result = modeRec.result; status = `受阻（推送前）：人工發布參數不成立（${modeRec.reason}），未推送、未部署`; ok = false; }
    else if (!pending || !pending.ok) { result = pending?.resultCode || "precheck-failed"; status = `${pending?.status || "失敗：推送前核對沒有完成"}，未推送、未部署`; ok = false; }
    else if (pending.status === "無內容變更" || pushRec?.result === "same-on-remote") {
      if (!pub) { result = "decide-missing"; status = "失敗：沒有完成「決定是否發布」，未推送、未部署"; ok = false; }
      else { result = pub.result; publishing = pub.publish && job === "success"; status = pub.status; if (pub.blocked) ok = false; if (pub.publish && job !== "success") { status += "；但發布成品準備失敗或建置工作沒有成功結束：未部署"; ok = false; } }
    }
    else if (pushRec?.result === "superseded") { result = "superseded"; status = `有內容差異，但遠端已有較新來源：未推送、未部署，舊產物與報告作廢，需以最新來源重跑（${pushRec.note}）`; ok = false; }
    else if (pushRec?.result === "exhausted" || push === "failure") { result = "push-failed"; status = "有內容差異，但推送失敗：未推送、未部署（正式網站維持上一版）"; ok = false; }
    else if (push === "success") {
      /* 2026/12/26c：已推送時，結果代碼與狀態以「決定是否發布」的實際判定為準（例如 manual-first-publish、manual-restore、受阻），不一律寫成 pushed */
      if (!pub) { result = "decide-missing"; status = "已推送新內容；但沒有完成「決定是否發布」：未部署（正式站維持上一版）"; ok = false; }
      else {
        result = pub.result; publishing = !!pub.publish && job === "success";
        status = pub.blocked ? `已推送新內容；${pub.status}` : publishing ? `已推送新內容；已準備發布成品，交由 deploy 工作部署（${pub.result}）`
          : job !== "success" ? "已推送新內容；但發布成品準備失敗或建置工作沒有成功結束：未部署（正式站維持上一版）" : `已推送新內容；未部署（${pub.reason}）`;
        if (pub.blocked || job !== "success") ok = false;
      }
    }
    else { result = "unknown"; status = `未知（job=${job || "?"}、push=${push || "?"}），視為未推送、未部署`; ok = false; }
    let pushedSha = "", headSha = "";
    try { headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim(); } catch { /* 取不到就留空 */ }
    const didPush = push === "success" && pushRec?.result === "pushed";
    if (didPush) pushedSha = pushRec?.pushedSha || headSha;
    const failedIds = gates.flatMap(g => reports[g] ? [...(reports[g].failed || []), ...(reports[g].critical || [])] : []);
    const reqStat = Object.fromEntries(["pre", "post", "browser"].map(g => [g, reports[g]?.required ? { required: reports[g].required.required, missing: reports[g].required.missing, duplicate: reports[g].required.duplicate, notPass: reports[g].required.notPass } : null]));
    const artifact = RUN.runId ? `ci-reports-${RUN.runId}-${RUN.runAttempt || 1}` : "reports/ci/（本機）";
    const line = { ...base(), recordType: "run-result", result, status, ok, jobStatus: job, pushOutcome: push,
      pushed: didPush, pushedSha, headSha,
      artifactPrepared: E.STAGE_OUTCOME || "skipped", artifactUploaded: E.UPLOAD_OUTCOME || "skipped",
      manual: pub ? { triggered: !!pub.manual, mode: pub.mode || "normal", requestedMode: pub.requestedMode || "normal", note: pub.manualNote || "" } : null,
      target: pub ? { site: pub.expectedSite, environment: pub.environment, version: headSha } : null,
      deployDecision: publishing ? "部署（交給同一次執行的 deploy 工作）" : "不部署",
      deployed: publishing ? "尚未執行：交由同一次執行的 deploy 工作（實際結果見 deploy 工作的「部署結果」與 live-verify）" : "否：本次未上傳發布成品、未執行部署",
      publish: pub || null, push: pushRec || null,
      fingerprints: { core: { fingerprint: pending?.buildFingerprint || reports.post?.buildFingerprint || "", count: pending?.coreCount ?? null },
        publish: { fingerprint: pending?.publishFingerprint || "", count: pending?.publishCount ?? null }, input: pending?.inputFingerprint || reports.build?.inputFingerprint || "",
        contentBasis: pending?.comparisonBasis || "", publishBasis: pub?.basis || "" },
      pendingStage: pending ? { ok: pending.ok, status: pending.status, problems: pending.problems || [] } : null,
      required: reqStat, failedIds,
      noChangeReason: result === "no-change" ? `必要驗收全部通過；${pending.comparisonBasis}，沒有差異；${pub.reason}` : "",
      reports: { artifact, files: ["final.json", "final.md", "stages.jsonl", "pre／build／post／browser／pending／publish 的 .json 與 .md", "screenshots/"], summary: "本次執行的 Summary 頁" } };
    appendFileSync(stagesFile, JSON.stringify(line) + "\n");
    const L = [`最終結果：${status}`, `- 結果代碼：${result}`, `- 推送：${line.pushed ? `是（${pushedSha}）` : "否"}；部署：${line.deployed}`,
      RUN.runId ? `- run ${RUN.runId}／attempt ${RUN.runAttempt || 1}；來源 ${RUN.sourceSha}` : "",
      line.fingerprints.core.fingerprint ? `- 核心頁面指紋 ${line.fingerprints.core.fingerprint}（${line.fingerprints.core.count ?? "?"} 檔）；全部發布檔案指紋 ${line.fingerprints.publish.fingerprint || "（未算）"}（${line.fingerprints.publish.count ?? "?"} 檔）` : "",
      line.fingerprints.contentBasis ? `- 內容比對基準：${line.fingerprints.contentBasis}` : "",
      pub ? `- 發布判定：${pub.publish ? "發布" : pub.blocked ? "受阻、不發布" : "不發布"}（${pub.result}：${pub.reason}）` : "",
      pub?.baseline ? `- 正式站基準：${pub.baseline.confirmed ? "已確認" : `無法確認（${pub.baseline.errorClass}）`}，讀取 ${pub.baseline.attempts?.length ?? 0} 次` : "",
      pub ? `- 人工觸發：${pub.manual ? `是（${pub.mode}）` : "否"}${pub.manualNote ? `（${pub.manualNote}）` : ""}` : "",
      `- 發布成品：準備 ${E.STAGE_OUTCOME || "skipped"}、上傳 ${E.UPLOAD_OUTCOME || "skipped"}`,
      ...gates.map(g => `- ${TITLE[g]}：${reports[g] ? (reports[g].ok ? "通過" : "未通過") : "沒有報告"}${reports[g]?.required ? `（必要 ${reports[g].required.required} 項，缺 ${reports[g].required.missing.length}、重複 ${reports[g].required.duplicate.length}、未過 ${reports[g].required.notPass.length}）` : ""}`),
      failedIds.length ? `- 失敗編號：${failedIds.slice(0, 40).join("、")}` : "",
      line.noChangeReason ? `- 判定無內容變更的原因：${line.noChangeReason}` : "",
      `- 報告：${artifact}（附件）與本次執行摘要`].filter(Boolean);
    finish("final", ok, L, line, { exit: false });
    process.exit(0);   // 紀錄步驟本身不改變工作結果
  }
}

/* ── 推送之前：人工發布參數檢查（2026/12/26c）。已能判定無效的人工參數在推送前就停下，不產生外部變更 ── */
if (PHASE === "check-mode") {
  const { precheckMode } = await import(new URL("./lib/publish-decision.mjs", import.meta.url).href);
  let siteUrl = ""; try { siteUrl = JSON.parse(readFileSync(path.join(ROOT, "data/site-config.json"), "utf-8")).siteUrl || ""; } catch { /* 預設 */ }
  const tmo = Math.min(30000, Math.max(1000, Number(E.BASELINE_TIMEOUT_MS) || 15000));
  let r;
  try { r = await precheckMode({ env: E, siteUrl, baselineOpts: { timeoutMs: tmo } }); }
  catch (e) { r = { ok: false, exitCode: 1, result: "decision-error", reason: `人工參數檢查程式中斷：${e.message}` }; }
  writeFileSync(path.join(OUT, "mode.json"), JSON.stringify({ phase: "mode", time: stamp, tz: "Asia/Taipei", ...RUN, ...r }, null, 2));
  const md = [`## 推送前人工發布參數檢查：${r.ok ? "✅ 可繼續" : "⛔ 停止（推送前）"}`, "", `- 要求的模式：${r.requestedMode || "normal"}；實際採用：${r.mode || "normal"}`, `- 結果：${r.result}`, `- 說明：${r.reason}`, r.note ? `- 備註：${r.note}` : "",
    r.baseline ? `- 正式站狀態檔：${r.baseline.confirmed ? `有效（${r.baseline.publishFingerprint}）` : `${r.baseline.errorClass}：${r.baseline.error}`}，讀取 ${r.baseline.attempts?.length ?? 0} 次` : ""].filter(Boolean).join("\n");
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, md + "\n\n");
  console.log(md);
  if (!r.ok) console.log(`::error title=人工發布參數::${r.reason}`);
  process.exit(r.exitCode ?? (r.ok ? 0 : 1));
}

/* ── 推送之後：決定要不要準備發布成品、部署（2026/12/25e；2026/12/26b 改成「比對失敗即停止」，判定邏輯在 lib/publish-decision.mjs） ── */
if (PHASE === "decide-publish") {
  const { decidePublish } = await import(new URL("./lib/publish-decision.mjs", import.meta.url).href);
  const pending = readJson("pending.json"), pushRec = readJson("push.json");
  const setOut = (k, v) => { if (E.GITHUB_OUTPUT) appendFileSync(E.GITHUB_OUTPUT, `${k}=${v}\n`); };
  let siteUrl = ""; try { siteUrl = JSON.parse(readFileSync(path.join(ROOT, "data/site-config.json"), "utf-8")).siteUrl || ""; } catch { /* 沒有就用預設 */ }
  const tmo = Math.min(30000, Math.max(1000, Number(E.BASELINE_TIMEOUT_MS) || 15000));
  let d;
  const gates = Object.fromEntries(["pre", "build", "post", "browser"].map(g => [g, readJson(`${g}.json`)]));   // 2026/12/26c：判定也要求四道關卡都是這一次、都通過
  try { d = await decidePublish({ pending, pushRec, gates, env: E, runKey: RUN.runKey, siteUrl, baselineOpts: { timeoutMs: tmo } }); }
  catch (e) { d = { publish: false, blocked: true, exitCode: 1, ok: false, result: "decision-error", reason: `發布判定程式中斷：${e.message}`, status: "受阻：發布判定程式中斷，未部署" }; }
  let headSha = ""; try { headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim(); } catch { /* 留空 */ }
  const rec = { phase: "publish", schema: 2, time: stamp, tz: "Asia/Taipei", ...RUN, runKey: RUN.runKey, targetVersion: headSha, ...d };
  writeFileSync(path.join(OUT, "publish.json"), JSON.stringify(rec, null, 2));
  const bl = d.baseline;
  const md = [`## 決定是否發布：${d.publish ? "🚀 發布" : d.blocked ? "⛔ 受阻，不發布" : "⏸ 不發布"}`, "",
    `- 結果代碼：${d.result}`, `- 原因：${d.reason}`, `- 目標網站：${d.expectedSite || "?"}（${d.environment || "github-pages"}）；預期發布版本：${headSha || "?"}`,
    d.basis ? `- 比對基準：${d.basis}` : "",
    bl ? `- 正式站基準：${bl.confirmed ? `已確認 ${bl.publishFingerprint}（${bl.publishCount} 檔），來源 ${bl.sourceSha}，run ${bl.runId || "?"}/${bl.runAttempt || "?"}` : `無法確認（${bl.errorClass}：${bl.error}）`}；讀取 ${bl.attempts?.length ?? 0} 次：${(bl.attempts || []).map(a => `#${a.attempt} ${a.status ?? "-"} ${a.class}`).join("、")}` : "",
    `- 人工觸發：${d.manual ? `是（模式 ${d.mode}）` : "否"}${d.manualNote ? `；${d.manualNote}` : ""}`,
    d.testOverride ? "- ⚠️ 使用了隔離測試的網站覆寫（只在非 GitHub Actions 環境有效）" : ""].filter(Boolean).join("\n");
  writeFileSync(path.join(OUT, "publish.md"), md + "\n");
  if (E.GITHUB_STEP_SUMMARY) appendFileSync(E.GITHUB_STEP_SUMMARY, md + "\n\n");
  console.log(md);
  setOut("publish", d.publish ? "true" : "false"); setOut("result", d.result);
  if (d.blocked) console.log(`::error title=發布判定受阻::${d.reason}`);
  process.exit(d.exitCode ?? (d.blocked ? 1 : 0));
}

console.error("用法：node scripts/ci-gate.mjs pre|build|post|browser|verify-tree|record pending -- 路徑...|check-mode|decide-publish|record final");
process.exit(2);
