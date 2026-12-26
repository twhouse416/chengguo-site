/**
 * 澄果團隊｜發布判定自我驗證（2026/12/26b 新增，結果編號 PUB-xx，列在 tests/required-tests.json 的 site 必要清單）
 * ------------------------------------------------
 * 直接呼叫正式使用的 scripts/lib/publish-decision.mjs（decidePublish＋readBaseline），只把「讀正式站」換成記憶體裡的假回應，
 * 逐一確認：已確認相同 → 不發布；已確認不同 → 發布；無法確認（503、404、逾時、連線、DNS、TLS、HTML 錯誤頁、壞 JSON、缺欄位、
 * 格式錯、網站不符、被轉址）→ 受阻、不發布、結束代碼 1；人工途徑只在 workflow_dispatch＋attempt 1＋明確模式＋正確網域時成立。
 * 預期結果逐案手寫，不由程式結果反推。不連網、不寫檔。由 scripts/test-site.mjs 引用。
 */
import { decidePublish } from "./lib/publish-decision.mjs";

const SITE = "https://k7.com.tw/";
const FP = "0123456789abcdef", FP2 = "fedcba9876543210", SHA = "a".repeat(40);
const pending = (o = {}) => ({ ok: true, status: "無內容變更", runKey: "run-1", publishFingerprint: FP, publishCount: 591, ...o });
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
  ["PUB-35", "手動執行帶不認得的模式（force）→ 一般規則（503 受阻）", { env: { EVENT_NAME: "workflow_dispatch", PUBLISH_MODE: "force", CONFIRM_SITE: "k7.com.tw" } }, seq([res(503, "x")]), { publish: false, result: "baseline-http-error", exit: 1, note: true }],
  ["PUB-36", "在 GitHub Actions 上設了測試用網站覆寫 → 忽略，仍讀 k7.com.tw", { env: { GITHUB_ACTIONS: "true", LIVE_BASE_URL: "http://127.0.0.1:9/", EXPECTED_SITE_URL: "http://127.0.0.1:9/" } }, seq([res(200, state())]), { publish: false, result: "no-change", exit: 0, url: SITE }],
];

export async function runPublishDecisionTests() {
  const results = [];
  for (const [id, desc, o, fetchImpl, exp] of CASES) {
    let d, actual, ok;
    try {
      d = await decidePublish({ pending: "pending" in o ? o.pending : pending(), pushRec: o.push || null, env: { ...baseEnv, ...(o.env || {}) }, runKey: "run-1", siteUrl: SITE,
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
