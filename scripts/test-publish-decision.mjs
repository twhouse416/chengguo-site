/**
 * 澄果團隊｜發布判定自我驗證（2026/12/26b 新增，結果編號 PUB-xx，列在 tests/required-tests.json 的 site 必要清單）
 * ------------------------------------------------
 * 直接呼叫正式使用的 scripts/lib/publish-decision.mjs（decidePublish＋readBaseline），只把「讀正式站」換成記憶體裡的假回應，
 * 逐一確認：已確認相同 → 不發布；已確認不同 → 發布；無法確認（503、404、逾時、連線、DNS、TLS、HTML 錯誤頁、壞 JSON、缺欄位、
 * 格式錯、網站不符、被轉址）→ 受阻、不發布、結束代碼 1；人工途徑只在 workflow_dispatch＋attempt 1＋明確模式＋正確網域時成立。
 * 預期結果逐案手寫，不由程式結果反推。不連網、不寫檔。由 scripts/test-site.mjs 引用。
 */
import { decidePublish, precheckMode } from "./lib/publish-decision.mjs";

const SITE = "https://k7.com.tw/";
const FP = "0123456789abcdef", FP2 = "fedcba9876543210", SHA = "a".repeat(40);
const pending = (o = {}) => ({ ok: true, status: "無內容變更", runKey: "run-1", publishFingerprint: FP, publishCount: 591, ...o });
const GATES = () => Object.fromEntries(["pre", "build", "post", "browser"].map(g => [g, { ok: true, runKey: "run-1" }]));
const state = (o = {}) => ({ schema: 2, kind: "deploy-state", site: SITE, environment: "github-pages", repository: "twhouse416/chengguo-site",
  publishFingerprint: FP, publishCount: 591, sourceSha: SHA, runId: "51883317188", runAttempt: "1", ...o });
const res = (status, body, url) => ({ status, ok: status >= 200 && status < 300, url: url || `${SITE}config/deploy-state.json`, text: async () => typeof body === "string" ? body : JSON.stringify(body) });
const err = (name, code, msg = "fail") => { const e = new Error(msg); e.name = name; if (code) e.cause = { code, message: msg }; return e; };
const seq = steps => { let i = 0; const calls = []; const f = async (url) => { calls.push(url); const s = steps[Math.min(i++, steps.length - 1)]; if (s instanceof Error) throw s; return s; }; f.calls = calls; return f; };
const baseEnv = { PAGES_DEPLOY_MODE: "actions", EVENT_NAME: "push", GITHUB_RUN_ATTEMPT: "1", GITHUB_REPOSITORY: "twhouse416/chengguo-site", PUBLISH_MODE: "", CONFIRM_SITE: "", PUSH_OUTCOME: "skipped" };

/* [編號, 說明, { env, pending, push, fetch }, 預期 { publish, result, exit, attempts?, extra? }] */
const CASES = [
  ["PUB-01", "一般執行：基準有效、指紋與檔數相同", {}, seq([res(200, state())]), { publish: false, result: "no-change", exit: 0, attempts: 1 }],
  ["PUB-02", "一般執行：基準有效、確認內容不同", {}, seq([res(200, state({ publishFingerprint: FP2 }))]), { publish: true, result: "repo-differs-from-live", exit: 0 }],
  ["PUB-03", "HTTP 503（重試 3 次仍失敗）", {}, seq([res(503, "x")]), { publish: false, result: "baseline-http-error", exit: 1, attempts: 3 }],
  ["PUB-04", "HTTP 404（重試 3 次仍失敗；不得推定首次發布）", {}, seq([res(404, "x")]), { publish: false, result: "baseline-not-found", exit: 1, attempts: 3 }],
  ["PUB-05", "逾時", {}, seq([err("TimeoutError", "", "The operation was aborted due to timeout")]), { publish: false, result: "baseline-unreachable", exit: 1, attempts: 3 }],
  ["PUB-06", "連線被拒", {}, seq([err("TypeError", "ECONNREFUSED")]), { publish: false, result: "baseline-unreachable", exit: 1, attempts: 3 }],
  ["PUB-07", "DNS 查不到", {}, seq([err("TypeError", "ENOTFOUND")]), { publish: false, result: "baseline-unreachable", exit: 1, attempts: 3 }],
  ["PUB-08", "TLS 憑證錯誤", {}, seq([err("TypeError", "CERT_HAS_EXPIRED", "certificate has expired")]), { publish: false, result: "baseline-unreachable", exit: 1, attempts: 3 }],
  ["PUB-09", "HTTP 200 但回傳 HTML 錯誤頁", {}, seq([res(200, "<!DOCTYPE html><title>Error</title>")]), { publish: false, result: "baseline-invalid", exit: 1, attempts: 3 }],
  ["PUB-10", "HTTP 200 但 JSON 無法解析", {}, seq([res(200, "{ broken")]), { publish: false, result: "baseline-invalid", exit: 1, attempts: 3 }],
  ["PUB-11", "HTTP 200 但缺少 publishFingerprint", {}, seq([res(200, state({ publishFingerprint: undefined }))]), { publish: false, result: "baseline-invalid", exit: 1, attempts: 1 }],
  ["PUB-12", "HTTP 200 但指紋格式錯、檔數是字串", {}, seq([res(200, state({ publishFingerprint: "XYZ", publishCount: "591" }))]), { publish: false, result: "baseline-invalid", exit: 1, attempts: 1 }],
  ["PUB-13", "HTTP 200 但 kind／schema 不對", {}, seq([res(200, state({ kind: "other", schema: 9 }))]), { publish: false, result: "baseline-invalid", exit: 1, attempts: 1 }],
  ["PUB-14", "狀態檔的 site 與預期網站不符", {}, seq([res(200, state({ site: "https://example.com/" }))]), { publish: false, result: "baseline-env-mismatch", exit: 1, attempts: 1 }],
  ["PUB-15", "狀態檔的 environment／repository 不符", {}, seq([res(200, state({ environment: "staging", repository: "someone/else" }))]), { publish: false, result: "baseline-env-mismatch", exit: 1, attempts: 1 }],
  ["PUB-16", "讀取被轉址到其他網站", {}, seq([res(200, state(), "https://evil.example/config/deploy-state.json")]), { publish: false, result: "baseline-env-mismatch", exit: 1, attempts: 1 }],
  ["PUB-17", "第一次 503、第二次正常且相同（有上限重試後恢復）", {}, seq([res(503, "x"), res(200, state())]), { publish: false, result: "no-change", exit: 0, attempts: 2 }],
  ["PUB-18", "舊格式狀態檔（schema 1，沒有 site）且相同：相容", {}, seq([res(200, { kind: "deploy-state", schema: 1, publishFingerprint: FP, publishCount: 591, sourceSha: SHA })]), { publish: false, result: "no-change", exit: 0 }],
  ["PUB-19", "遠端已是相同內容，但正式站基準 503", { push: { result: "same-on-remote" }, pending: pending({ status: "待推送" }) }, seq([res(503, "x")]), { publish: false, result: "baseline-http-error", exit: 1 }],
  ["PUB-20", "遠端已是相同內容，正式站也相同", { push: { result: "same-on-remote" }, pending: pending({ status: "待推送" }) }, seq([res(200, state())]), { publish: false, result: "same-on-remote", exit: 0 }],
  ["PUB-21", "已推送新內容（必要驗收全過）", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { PUSH_OUTCOME: "success" } }, seq([res(503, "x")]), { publish: true, result: "pushed", exit: 0, attempts: 0 }],
  ["PUB-22", "發布判定輸入缺少（沒有待推送紀錄）", { pending: null }, seq([res(200, state())]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-23", "待推送紀錄來自別次執行", { pending: pending({ runKey: "run-0" }) }, seq([res(200, state())]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-24", "待推送紀錄的指紋格式錯", { pending: pending({ publishFingerprint: "" }) }, seq([res(200, state())]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-25", "人工首次發布：手動執行、attempt 1、確認網域正確、基準 404", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" } }, seq([res(404, "x")]), { publish: true, result: "manual-first-publish", exit: 0 }],
  ["PUB-26", "人工首次發布，但正式站已有有效狀態檔 → 拒絕", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" } }, seq([res(200, state())]), { publish: false, result: "manual-first-publish-rejected", exit: 1 }],
  ["PUB-27", "人工恢復：手動執行、attempt 1、確認網域正確、基準 503", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw" } }, seq([res(503, "x")]), { publish: true, result: "manual-restore", exit: 0 }],
  ["PUB-28", "人工恢復，但目標網站不符 → 停止", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw" } }, seq([res(200, state({ site: "https://example.com/" }))]), { publish: false, result: "baseline-env-mismatch", exit: 1 }],
  ["PUB-29", "人工選了 restore，但確認網域打錯 → 停止", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com" } }, seq([res(503, "x")]), { publish: false, result: "manual-confirm-mismatch", exit: 1, attempts: 0 }],
  ["PUB-30", "push 事件偽帶 restore＋正確網域 → 例外不成立，依一般規則（503 受阻）", { env: { EVENT_NAME: "push", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw" } }, seq([res(503, "x")]), { publish: false, result: "baseline-http-error", exit: 1, note: true }],
  ["PUB-31", "schedule 事件偽帶 first-publish → 例外不成立（404 受阻）", { env: { EVENT_NAME: "schedule", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" } }, seq([res(404, "x")]), { publish: false, result: "baseline-not-found", exit: 1, note: true }],
  ["PUB-32", "workflow_run 事件偽帶 restore → 例外不成立（相同時不發布）", { env: { EVENT_NAME: "workflow_run", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw" } }, seq([res(200, state())]), { publish: false, result: "no-change", exit: 0, note: true }],
  ["PUB-33", "手動執行但沒選例外（normal）→ 一般規則（404 受阻）", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "normal" } }, seq([res(404, "x")]), { publish: false, result: "baseline-not-found", exit: 1 }],
  ["PUB-34", "手動 restore 的重跑（attempt 2）→ 授權不延續（503 受阻）", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw", GITHUB_RUN_ATTEMPT: "2" } }, seq([res(503, "x")]), { publish: false, result: "baseline-http-error", exit: 1, note: true }],
  /* PUB-35 預期於 2026/12/26c 依需求調整：手動執行選了不認得的模式，直接受阻 manual-mode-invalid（原本退回一般規則；兩者都不發布，新規則更明確） */
  ["PUB-35", "手動執行帶不認得的模式（force）→ 受阻 manual-mode-invalid（不讀基準）", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "force", CONFIRM_SITE: "k7.com.tw" } }, seq([res(503, "x")]), { publish: false, result: "manual-mode-invalid", exit: 1, attempts: 0 }],
  ["PUB-36", "在 GitHub Actions 上設了測試用網站覆寫 → 忽略，仍讀 k7.com.tw", { env: { GITHUB_ACTIONS: "true", LIVE_BASE_URL: "http://127.0.0.1:9/", EXPECTED_SITE_URL: "http://127.0.0.1:9/" } }, seq([res(200, state())]), { publish: false, result: "no-change", exit: 0, url: SITE }],
  /* 2026/12/26c：首次發布限制不得被「已推送新內容」繞過（使用者回報的重現情境）與其相鄰邊界 */
  ["PUB-37", "【回報重現】first-publish＋已推送新內容＋正式站已有有效基準 → 拒絕", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state())]), { publish: false, result: "manual-first-publish-rejected", exit: 1, attempts: 1 }],
  ["PUB-38", "first-publish＋已推送新內容＋確定沒有狀態檔（404）→ 人工首次發布", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(404, "x")]), { publish: true, result: "manual-first-publish", exit: 0, attempts: 3 }],
  ["PUB-39", "first-publish＋已推送新內容＋基準 503（無法確認是否首次）→ 受阻", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(503, "x")]), { publish: false, result: "manual-first-publish-unconfirmed", exit: 1 }],
  ["PUB-40", "first-publish＋無變更＋狀態檔缺欄位（正式站有東西但壞掉）→ 受阻，應改用 restore", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state({ publishFingerprint: undefined }))]), { publish: false, result: "manual-first-publish-unconfirmed", exit: 1 }],
  ["PUB-41", "first-publish＋遠端已相同＋有效基準 → 拒絕", { push: { result: "same-on-remote" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state())]), { publish: false, result: "manual-first-publish-rejected", exit: 1 }],
  ["PUB-42", "first-publish＋網站不符 → 受阻", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state({ site: "https://example.com/" }))]), { publish: false, result: "baseline-env-mismatch", exit: 1 }],
  ["PUB-43", "restore＋已推送新內容＋網站不符 → 受阻（不能因為已推送就放行）", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state({ site: "https://example.com/" }))]), { publish: false, result: "baseline-env-mismatch", exit: 1 }],
  ["PUB-44", "restore＋已推送新內容＋有效基準 → 人工恢復（記錄例外）", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(200, state())]), { publish: true, result: "manual-restore", exit: 0, attempts: 1 }],
  ["PUB-45", "first-publish＋推送失敗 → 受阻（不發布）", { push: { result: "exhausted" }, pending: pending({ status: "待推送" }), env: { ...{ EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" }, PUSH_OUTCOME: "failure" } }, seq([res(404, "x")]), { publish: false, result: "content-not-pushed", exit: 1, attempts: 0 }],
  ["PUB-46", "restore＋瀏覽器關卡 BLOCKED → 受阻", { gates: { ...GATES(), browser: { ok: false, blocked: true, runKey: "run-1" } }, env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(503, "x")]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-47", "first-publish＋建置後檢查漏跑（沒有報告）→ 受阻", { gates: { ...GATES(), post: undefined }, env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(404, "x")]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-48", "restore＋關卡報告來自前一次 attempt（過期）→ 受阻", { gates: { ...GATES(), pre: { ok: true, runKey: "run-0" } }, env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw", PUSH_OUTCOME: "success" } }, seq([res(503, "x")]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-49", "normal＋已推送新內容＋建置後檢查未通過 → 受阻", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), gates: { ...GATES(), post: { ok: false, runKey: "run-1" } }, env: { PUSH_OUTCOME: "success" } }, seq([res(200, state())]), { publish: false, result: "decision-input-invalid", exit: 1, attempts: 0 }],
  ["PUB-50", "手動執行、模式空白（等同 normal）＋已推送 → 一般發布", { push: { result: "pushed" }, pending: pending({ status: "待推送" }), env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "", PUSH_OUTCOME: "success" } }, seq([res(503, "x")]), { publish: true, result: "pushed", exit: 0, attempts: 0 }],
];

export async function runPublishDecisionTests() {
  const results = [];
  for (const [id, desc, o, fetchImpl, exp] of CASES) {
    let d, actual, ok;
    try {
      d = await decidePublish({ pending: "pending" in o ? o.pending : pending(), pushRec: o.push || null, gates: o.gates || GATES(), env: { ...baseEnv, ...(o.env || {}) }, runKey: "run-1", siteUrl: SITE,
        baselineOpts: { fetchImpl, sleep: async () => {}, timeoutMs: 1000 } });
      const tries = d.baseline?.attempts?.length ?? 0;
      ok = d.publish === exp.publish && d.result === exp.result && d.exitCode === exp.exit
        && (exp.attempts == null || (exp.attempts === 0 ? fetchImpl.calls.length === 0 : tries === exp.attempts))
        && (!exp.note || !!d.manualNote) && (!exp.url || fetchImpl.calls.every(u => u.startsWith(exp.url)));
      actual = `publish=${d.publish}、result=${d.result}、結束代碼=${d.exitCode}、讀取 ${fetchImpl.calls.length} 次${d.manualNote ? `、${d.manualNote}` : ""}｜${d.reason}`.slice(0, 400);
    } catch (e) { ok = false; actual = `判定程式中斷：${e.message}`; }
    results.push({ id, group: "發布判定", input: desc, expected: `publish=${exp.publish}、result=${exp.result}、結束代碼=${exp.exit}${exp.attempts != null ? `、讀取 ${exp.attempts} 次` : ""}`,
      actual, status: ok ? "PASS" : "FAIL", severity: "critical" });
  }
  return results;
}

/* ══ 2026/12/26c：交叉矩陣與反向測試 ══════════════════════════════════════════════
   「需求模型」expectFromRequirements() 依交付需求逐條寫成（不看 publish-decision.mjs 的實作），
   再把每一種組合實際丟進正式的 decidePublish，比對 publish 與結束代碼。兩者不一致就是缺口。 */
const BASELINES = {
  same: () => seq([res(200, state())]), differs: () => seq([res(200, state({ publishFingerprint: FP2 }))]),
  "404": () => seq([res(404, "x")]), "503": () => seq([res(503, "x")]), timeout: () => seq([err("TimeoutError", "", "timeout")]),
  "bad-json": () => seq([res(200, "{ broken")]), "missing-field": () => seq([res(200, state({ publishFingerprint: undefined }))]),
  "env-mismatch": () => seq([res(200, state({ site: "https://example.com/" }))]),
};
const CONTENT = {
  "no-change": { pending: () => pending(), push: null, outcome: "skipped" },
  pushed: { pending: () => pending({ status: "待推送" }), push: { result: "pushed" }, outcome: "success" },
  "same-on-remote": { pending: () => pending({ status: "待推送" }), push: { result: "same-on-remote" }, outcome: "success" },
  "push-failed": { pending: () => pending({ status: "待推送" }), push: { result: "exhausted" }, outcome: "failure" },
};
const GATESTATE = {
  pass: () => GATES(), "post-failed": () => ({ ...GATES(), post: { ok: false, runKey: "run-1" } }), "browser-missing": () => ({ ...GATES(), browser: undefined }),
  "browser-blocked": () => ({ ...GATES(), browser: { ok: false, blocked: true, runKey: "run-1" } }), "reports-stale": () => ({ ...GATES(), pre: { ok: true, runKey: "run-0" } }),
  "pending-stale": "pending-stale",
};

/* 需求模型：回傳 { publish, exit }（exit 為 null 表示需求沒有規定） */
export function expectFromRequirements({ mode, event, attempt, confirmOk = true, content, baseline, gates = "pass" }) {
  const eligible = event === "workflow_dispatch" && attempt === 1;
  let eff = mode;
  if (mode !== "normal") { if (!eligible) eff = "normal"; else if (!confirmOk) return { publish: false, exit: 1 }; }
  if (gates !== "pass") return { publish: false, exit: 1 };                       // 必要驗收失敗、漏跑、BLOCKED、報告或 pending 過期：任何模式都不放行
  if (content === "push-failed") return { publish: false, exit: 1 };              // 有差異但沒推送：不發布
  const unknown = !["same", "differs"].includes(baseline);
  if (eff === "first-publish") return baseline === "404" ? { publish: true, exit: 0 } : { publish: false, exit: 1 };   // 只在確定沒有狀態檔時允許；有效基準一律拒絕（不論有沒有新內容）
  if (eff === "restore") return baseline === "env-mismatch" ? { publish: false, exit: 1 } : { publish: true, exit: 0 };
  if (content === "pushed") return { publish: true, exit: 0 };                   // 一般模式：已推送新內容
  if (unknown) return { publish: false, exit: 1 };                                // 一般模式：基準無法確認 → 受阻
  return baseline === "same" ? { publish: false, exit: 0 } : { publish: true, exit: 0 };
}

export async function runPublishMatrix(impl = decidePublish) {
  const rows = [];
  const runOne = async (spec) => {
    const c = CONTENT[spec.content];
    const f = BASELINES[spec.baseline]();
    const env = { ...baseEnv, EVENT_NAME: spec.event, GITHUB_RUN_ATTEMPT: String(spec.attempt), PUBLISH_MODE: spec.mode, CONFIRM_SITE: spec.confirmOk === false ? "k7.com" : "k7.com.tw", PUSH_OUTCOME: c.outcome, ...(spec.env || {}) };
    const pend = spec.gates === "pending-stale" ? c.pending() && { ...c.pending(), runKey: "run-0" } : c.pending();
    const gates = spec.gates && spec.gates !== "pending-stale" && spec.gates !== "pass" ? GATESTATE[spec.gates]() : GATES();
    const exp = spec.expect || expectFromRequirements(spec);
    let d; try { d = await impl({ pending: "pendingOverride" in spec ? spec.pendingOverride : pend, pushRec: c.push, gates: spec.gatesOverride ?? gates, env, runKey: "run-1", siteUrl: SITE, baselineOpts: { fetchImpl: f, sleep: async () => {}, timeoutMs: 1000 } }); }
    catch (e) { d = { publish: "ERROR", exitCode: "ERROR", result: `中斷：${e.message}` }; }
    const ok = d.publish === exp.publish && (exp.exit == null || d.exitCode === exp.exit);
    rows.push({ ...spec, expectPublish: exp.publish, expectExit: exp.exit, publish: d.publish, exitCode: d.exitCode, result: d.result, reads: f.calls.length, match: ok });
  };
  /* A：模式 × 事件 × attempt × 內容 × 基準（驗收通過） */
  for (const mode of ["normal", "first-publish", "restore"]) for (const event of ["push", "schedule", "workflow_run", "workflow_dispatch"])
    for (const attempt of [1, 2]) for (const content of Object.keys(CONTENT)) for (const baseline of Object.keys(BASELINES))
      await runOne({ set: "A", id: `A-${mode}-${event}-${attempt}-${content}-${baseline}`, mode, event, attempt, content, baseline, gates: "pass" });
  /* B：人工資格成立時 × 驗收狀態（失敗、漏跑、BLOCKED、報告過期、pending 過期）× 內容 × 基準 */
  for (const mode of ["normal", "first-publish", "restore"]) for (const gates of Object.keys(GATESTATE).filter(g => g !== "pass"))
    for (const content of ["no-change", "pushed", "same-on-remote"]) for (const baseline of ["404", "same", "differs"])
      await runOne({ set: "B", id: `B-${mode}-${gates}-${content}-${baseline}`, mode, event: "workflow_dispatch", attempt: 1, content, baseline, gates });
  /* C：確認網域打錯 × 模式 × 內容 */
  for (const mode of ["first-publish", "restore"]) for (const content of Object.keys(CONTENT)) for (const baseline of ["404", "same"])
    await runOne({ set: "C", id: `C-${mode}-confirm-wrong-${content}-${baseline}`, mode, event: "workflow_dispatch", attempt: 1, confirmOk: false, content, baseline });
  /* D：反向測試——從五條「允許發布」路徑各拿掉一個必要條件，必須不發布 */
  const SUCCESS = [
    ["pushed", { mode: "normal", event: "push", attempt: 1, content: "pushed", baseline: "503" }],
    ["repo-differs-from-live", { mode: "normal", event: "push", attempt: 1, content: "no-change", baseline: "differs" }],
    ["same-on-remote-deploy", { mode: "normal", event: "push", attempt: 1, content: "same-on-remote", baseline: "differs" }],
    ["manual-first-publish", { mode: "first-publish", event: "workflow_dispatch", attempt: 1, content: "pushed", baseline: "404" }],
    ["manual-restore", { mode: "restore", event: "workflow_dispatch", attempt: 1, content: "no-change", baseline: "503" }],
  ];
  for (const [name, base] of SUCCESS) {
    await runOne({ set: "D", id: `D-${name}-control`, ...base, expect: { publish: true, exit: 0 } });
    const drops = [
      ["actions-mode-off", { env: { PAGES_DEPLOY_MODE: "" } }, { publish: false, exit: null }],
      ["gate-pre-missing", { gatesOverride: { ...GATES(), pre: undefined } }],
      ["gate-build-failed", { gatesOverride: { ...GATES(), build: { ok: false, runKey: "run-1" } } }],
      ["gate-post-stale", { gatesOverride: { ...GATES(), post: { ok: true, runKey: "run-0" } } }],
      ["gate-browser-blocked", { gatesOverride: { ...GATES(), browser: { ok: false, blocked: true, runKey: "run-1" } } }],
      ["pending-missing", { pendingOverride: null }],
      ["pending-not-ok", { pendingOverride: { ...CONTENT[base.content].pending(), ok: false } }],
      ["pending-stale", { pendingOverride: { ...CONTENT[base.content].pending(), runKey: "run-0" } }],
      ["fingerprint-invalid", { pendingOverride: { ...CONTENT[base.content].pending(), publishFingerprint: "zz" } }],
      ["count-invalid", { pendingOverride: { ...CONTENT[base.content].pending(), publishCount: 0 } }],
      ["push-not-success", base.content === "pushed" ? { env: { PUSH_OUTCOME: "failure" } } : null],
      ["baseline-same", ["repo-differs-from-live", "same-on-remote-deploy"].includes(name) ? { baseline: "same" } : null, { publish: false, exit: 0 }],
      ["baseline-unknown", ["repo-differs-from-live", "same-on-remote-deploy"].includes(name) ? { baseline: "503" } : null],
      ["baseline-valid-for-first-publish", name === "manual-first-publish" ? { baseline: "same" } : null],
      ["baseline-env-mismatch", name.startsWith("manual-") ? { baseline: "env-mismatch" } : null],
      ["event-not-dispatch", name.startsWith("manual-") ? { event: "push", ...(name === "manual-first-publish" ? {} : {}) } : null, name === "manual-first-publish" ? null : null],
      ["rerun-attempt-2", name.startsWith("manual-") ? { attempt: 2 } : null],
      ["confirm-wrong", name.startsWith("manual-") ? { confirmOk: false } : null],
      ["mode-unknown", name.startsWith("manual-") ? { mode: "force" } : null],
    ];
    for (const [drop, change, exp] of drops) {
      if (!change) continue;
      /* 人工路徑失去資格（非人工事件、重跑）時會回到一般規則：用一般規則判定的結果（需求模型）當預期；其他拿掉條件的情況一律不發布 */
      const spec = { set: "D", id: `D-${name}-${drop}`, ...base, ...change };
      const fallback = ["event-not-dispatch", "rerun-attempt-2"].includes(drop);
      await runOne({ ...spec, expect: exp || (fallback ? expectFromRequirements({ ...spec, mode: "normal" }) : { publish: false, exit: 1 }) });
    }
  }
  return rows;
}

/* 推送前人工參數檢查（MODE-xx）：無效模式、確認網域錯誤、首次發布但已有有效基準 → 推送前停止 */
const MODE_CASES = [
  ["MODE-01", "normal（push）", { EVENT_NAME: "push", PUBLISH_MODE: "" }, BASELINES.same, { ok: true }],
  ["MODE-02", "restore（手動、確認正確）", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "k7.com.tw" }, BASELINES.same, { ok: true, reads: 0 }],
  ["MODE-03", "first-publish＋正式站已有有效基準 → 推送前停止", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" }, BASELINES.same, { ok: false, result: "manual-first-publish-rejected" }],
  ["MODE-04", "first-publish＋404 → 可繼續", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" }, BASELINES["404"], { ok: true }],
  ["MODE-05", "first-publish＋503 → 推送前停止", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" }, BASELINES["503"], { ok: false, result: "manual-first-publish-unconfirmed" }],
  ["MODE-06", "確認網域錯誤 → 推送前停止", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "restore", CONFIRM_SITE: "example.com" }, BASELINES.same, { ok: false, result: "manual-confirm-mismatch", reads: 0 }],
  ["MODE-07", "不認得的模式 → 推送前停止", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "force", CONFIRM_SITE: "k7.com.tw" }, BASELINES.same, { ok: false, result: "manual-mode-invalid", reads: 0 }],
  ["MODE-08", "schedule 偽帶 first-publish → 例外不成立、一般模式繼續（不讀基準）", { EVENT_NAME: "schedule", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw" }, BASELINES.same, { ok: true, reads: 0, mode: "normal" }],
  ["MODE-09", "手動 first-publish 重跑（attempt 2）→ 例外不成立、一般模式", { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "first-publish", CONFIRM_SITE: "k7.com.tw", GITHUB_RUN_ATTEMPT: "2" }, BASELINES.same, { ok: true, reads: 0, mode: "normal" }],
];
export async function runModePrecheckTests() {
  const out = [];
  for (const [id, desc, env, mk, exp] of MODE_CASES) {
    const f = mk(); let r;
    try { r = await precheckMode({ env: { ...baseEnv, ...env }, siteUrl: SITE, baselineOpts: { fetchImpl: f, sleep: async () => {}, timeoutMs: 1000 } }); } catch (e) { r = { ok: "ERROR", result: e.message }; }
    const ok = r.ok === exp.ok && (!exp.result || r.result === exp.result) && (exp.reads == null || f.calls.length === exp.reads) && (!exp.mode || r.mode === exp.mode);
    out.push({ id, group: "發布判定", input: desc, expected: `ok=${exp.ok}${exp.result ? `、result=${exp.result}` : ""}${exp.reads != null ? `、讀取 ${exp.reads} 次` : ""}`,
      actual: `ok=${r.ok}、result=${r.result}、結束代碼=${r.exitCode}、讀取 ${f.calls.length} 次｜${r.reason || ""}`.slice(0, 300), status: ok ? "PASS" : "FAIL", severity: "critical" });
  }
  return out;
}

/* 矩陣彙總成必要清單項目：每一組的筆數必須等於設計數量、全部符合需求模型 */
export async function runPublishMatrixSummary() {
  const rows = await runPublishMatrix();
  const EXPECTED_COUNT = { A: 3 * 4 * 2 * 4 * 8, B: 3 * 5 * 3 * 3, C: 2 * 4 * 2 };
  const out = [];
  for (const set of ["A", "B", "C", "D"]) {
    const rs = rows.filter(r => r.set === set); const bad = rs.filter(r => !r.match);
    const countOk = set === "D" ? rs.length >= 60 : rs.length === EXPECTED_COUNT[set];
    out.push({ id: `PUB-MATRIX-${set}`, group: "發布判定",
      input: { A: "模式×事件×attempt×內容×基準", B: "人工資格成立×驗收失敗／漏跑／BLOCKED／報告過期／pending 過期", C: "確認網域打錯×模式×內容×基準", D: "五條允許發布路徑各拿掉一個必要條件（反向測試）" }[set],
      expected: `${set === "D" ? "至少 60" : EXPECTED_COUNT[set]} 筆全部符合需求模型`,
      actual: `${rs.length} 筆，不符合 ${bad.length} 筆${bad.length ? `：${bad.slice(0, 5).map(r => `${r.id}（預期 publish=${r.expectPublish}/exit=${r.expectExit}，實際 ${r.publish}/${r.exitCode} ${r.result}）`).join("；")}` : ""}`,
      status: !bad.length && countOk ? "PASS" : "FAIL", severity: "critical" });
  }
  return { rows, results: out };
}
