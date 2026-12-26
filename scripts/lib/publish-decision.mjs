/**
 * 澄果團隊｜發布判定（2026/12/26b 從 ci-gate.mjs 獨立出來，方便用同一份程式做記憶體測試與隔離模擬）
 * ------------------------------------------------
 * 只回答一件事：這一次執行要不要準備發布成品、部署。三種結果分得很清楚：
 *   1. 已確認相同 → 不發布（no-change／same-on-remote），結束代碼 0。
 *   2. 已確認不同 → 發布（repo-differs-from-live／same-on-remote-deploy／pushed），結束代碼 0。
 *   3. 無法確認   → 不發布、受阻（baseline-*），結束代碼 1，建置工作失敗，後面的成品準備、上傳、deploy 都不會執行。
 *      「讀不到正式站狀態」不再推定為「有差異」。404 也只代表這次讀不到，不代表首次發布。
 * 例外途徑只有人工（workflow_dispatch）、第一次執行（attempt 1）、明確選擇模式、並輸入正確網域時才成立：
 *   manual-first-publish：人工首次發布。正式站已有有效狀態檔時拒絕（請改用 restore）。
 *   manual-restore：人工恢復／重新發布。
 *   兩者都只在必要驗收全部通過之後才會走到這一步（本步驟排在所有關卡之後），不會略過任何檢查。
 * 不寫任何檔案、不呼叫 git；呼叫端（ci-gate.mjs decide-publish）負責寫紀錄與輸出。
 */

export const BLOCK_CODES = ["baseline-unreachable", "baseline-http-error", "baseline-not-found", "baseline-invalid", "baseline-env-mismatch",
  "decision-input-invalid", "manual-confirm-mismatch", "manual-first-publish-rejected"];
export const PUBLISH_CODES = ["pushed", "repo-differs-from-live", "same-on-remote-deploy", "manual-first-publish", "manual-restore"];
const HEX16 = /^[0-9a-f]{16}$/, HEX40 = /^[0-9a-f]{40}$/;
const TRANSIENT = new Set(["dns", "connection", "tls", "timeout", "network", "http", "not-found", "html", "bad-json"]);

/* 正式站狀態檔的欄位檢查：回傳問題清單（空陣列＝可信） */
export function validateState(j, { expectedSite, repository }) {
  const p = [];
  if (!j || typeof j !== "object" || Array.isArray(j)) return ["內容不是 JSON 物件"];
  if (j.kind !== "deploy-state") p.push("kind 不是 deploy-state");
  if (![1, 2].includes(j.schema)) p.push(`schema 不支援（${j.schema}）`);
  if (!HEX16.test(String(j.publishFingerprint || ""))) p.push(`publishFingerprint 缺少或格式錯誤（${j.publishFingerprint ?? "缺少"}）`);
  if (!Number.isInteger(j.publishCount) || j.publishCount < 1 || j.publishCount > 100000) p.push(`publishCount 缺少或不合法（${j.publishCount ?? "缺少"}）`);
  if (!HEX40.test(String(j.sourceSha || ""))) p.push(`sourceSha 缺少或格式錯誤（${j.sourceSha ?? "缺少"}）`);
  if (j.schema === 2) {
    if (j.site !== expectedSite) p.push(`site 與預期網站不符（${j.site ?? "缺少"}／預期 ${expectedSite}）`);
    if (j.environment !== "github-pages") p.push(`environment 不是 github-pages（${j.environment ?? "缺少"}）`);
    if (repository && j.repository !== repository) p.push(`repository 不符（${j.repository ?? "缺少"}／預期 ${repository}）`);
  }
  return p;
}

function classifyError(e) {
  const code = e?.cause?.code || e?.code || "";
  const name = e?.name || "";
  if (name === "TimeoutError" || name === "AbortError" || /TIMEOUT/i.test(code)) return "timeout";
  if (/ENOTFOUND|EAI_AGAIN|EAI_NONAME/.test(code)) return "dns";
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|UND_ERR_SOCKET|EPIPE/.test(code)) return "connection";
  if (/CERT|SSL|TLS|ERR_TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code) || /certificate|ssl|tls/i.test(e?.cause?.message || "")) return "tls";
  return "network";
}

/* 讀正式站狀態檔：有上限的重試，每一次都留紀錄 */
export async function readBaseline({ stateUrl, expectedSite, repository, fetchImpl = fetch, attempts = 3, timeoutMs = 15000, backoffMs = 2000, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const log = [];
  const expectedOrigin = new URL(expectedSite).origin;
  for (let n = 1; n <= attempts; n++) {
    const t0 = Date.now(); let cls, detail, state = null, status = null;
    try {
      const r = await fetchImpl(`${stateUrl}?t=${t0}`, { signal: AbortSignal.timeout(timeoutMs), headers: { "cache-control": "no-cache" }, redirect: "follow" });
      status = r.status;
      const finalOrigin = (() => { try { return new URL(r.url || stateUrl).origin; } catch { return ""; } })();
      if (finalOrigin && finalOrigin !== expectedOrigin) { cls = "env-mismatch"; detail = `被轉到其他網站（${r.url}）`; }
      else if (r.status === 404) { cls = "not-found"; detail = "HTTP 404"; }
      else if (!r.ok) { cls = "http"; detail = `HTTP ${r.status}`; }
      else {
        const body = await r.text();
        if (/^\s*</.test(body)) { cls = "html"; detail = "HTTP 200 但回傳 HTML（可能是錯誤頁）"; }
        else {
          let j; try { j = JSON.parse(body); } catch (e) { cls = "bad-json"; detail = `JSON 無法解析：${e.message}`; }
          if (j !== undefined && !cls) {
            const probs = validateState(j, { expectedSite, repository });
            if (probs.length) { cls = probs.some(x => /^site|^environment|^repository/.test(x)) ? "env-mismatch" : "invalid"; detail = probs.join("；"); }
            else { cls = "ok"; state = j; detail = j.schema === 1 ? "舊格式（schema 1，沒有 site 欄位）：以讀取網址與最終網址核對網站" : "schema 2：site、environment、repository 都相符"; }
          }
        }
      }
    } catch (e) { cls = classifyError(e); detail = `${cls}：${e?.cause?.code || e?.name || ""} ${e?.message || ""}`.trim(); }
    log.push({ attempt: n, ms: Date.now() - t0, status, class: cls, detail });
    if (cls === "ok") return { ok: true, state, log };
    if (!TRANSIENT.has(cls) || n === attempts) return { ok: false, errorClass: cls, detail, log };
    await sleep(backoffMs * n);
  }
  return { ok: false, errorClass: "network", detail: "重試耗盡", log };
}

const BLOCK_OF = { dns: "baseline-unreachable", connection: "baseline-unreachable", tls: "baseline-unreachable", timeout: "baseline-unreachable", network: "baseline-unreachable",
  http: "baseline-http-error", "not-found": "baseline-not-found", html: "baseline-invalid", "bad-json": "baseline-invalid", invalid: "baseline-invalid", "env-mismatch": "baseline-env-mismatch" };

/**
 * 主判定。輸入都是已讀好的資料（pending、push 紀錄、環境），正式站狀態由 readBaselineImpl 取得（測試時可替換）。
 * 回傳 { publish, result, blocked, exitCode, reason, status, manual, baseline, ... }
 */
export async function decidePublish({ pending, pushRec, env, runKey, siteUrl, readBaselineImpl = readBaseline, baselineOpts = {} }) {
  const IS_CI = env.GITHUB_ACTIONS === "true";
  /* 測試覆寫（EXPECTED_SITE_URL、LIVE_BASE_URL）只在隔離環境有效；GitHub Actions 上一律忽略，避免被改去比對別的網站 */
  const expectedSite = ((!IS_CI && env.EXPECTED_SITE_URL) || siteUrl || "https://k7.com.tw/").replace(/\/?$/, "/");
  const liveBase = ((!IS_CI && env.LIVE_BASE_URL) || expectedSite).replace(/\/?$/, "/");
  const stateUrl = new URL("config/deploy-state.json", liveBase).href;
  const expectedHost = new URL(expectedSite).host;
  const out = { expectedSite, environment: "github-pages", stateUrl, testOverride: !IS_CI && !!(env.EXPECTED_SITE_URL || env.LIVE_BASE_URL),
    eventName: env.EVENT_NAME || "", runAttempt: env.GITHUB_RUN_ATTEMPT || "1", deployMode: env.PAGES_DEPLOY_MODE || "" };
  const done = (o) => ({ ...out, ...o, exitCode: o.blocked ? 1 : 0, ok: !o.blocked });
  const cur = { fingerprint: pending?.publishFingerprint, count: pending?.publishCount };
  out.current = cur;
  out.basis = `版本庫 HEAD 的全部發布檔案指紋（${cur.fingerprint}，${cur.count} 檔）與 ${stateUrl} 記錄的上次發布指紋比對`;

  /* 0. 人工模式：只認 workflow_dispatch＋attempt 1＋明確選擇模式；其他情況一律回到一般判定並記下原因 */
  const askedMode = String(env.PUBLISH_MODE || "normal").trim() || "normal";
  let mode = "normal", manualNote = "";
  if (askedMode !== "normal") {
    if (!["restore", "first-publish"].includes(askedMode)) manualNote = `不認得的發布模式「${askedMode}」，依一般規則判定`;
    else if (env.EVENT_NAME !== "workflow_dispatch") manualNote = `非人工事件（${env.EVENT_NAME || "未知"}）帶了發布模式「${askedMode}」，已忽略，依一般規則判定`;
    else if ((env.GITHUB_RUN_ATTEMPT || "1") !== "1") manualNote = `這是重跑（attempt ${env.GITHUB_RUN_ATTEMPT}），人工例外授權不延續，依一般規則判定；需要時請重新手動執行`;
    else if (String(env.CONFIRM_SITE || "").trim().toLowerCase() !== expectedHost) return done({ publish: false, blocked: true, result: "manual-confirm-mismatch", manual: true, mode: askedMode,
      reason: `人工選擇「${askedMode}」，但確認網域「${env.CONFIRM_SITE || "（空白）"}」與目標網站 ${expectedHost} 不符`, status: "受阻：人工發布的確認網域不符，未部署" });
    else mode = askedMode;
  }
  out.manual = mode !== "normal"; out.mode = mode; out.manualNote = manualNote; out.requestedMode = askedMode;

  if (env.PAGES_DEPLOY_MODE !== "actions") return done({ publish: false, blocked: false, result: pending?.status === "無內容變更" ? "no-change" : "pushed",
    reason: "Pages 發布來源不是 GitHub Actions（由 GitHub 直接從 main 發布），本流程不部署", status: "本流程不部署（發布來源不是 GitHub Actions）" });

  /* 1. 判定的輸入必須是這一次執行、格式正確的待推送紀錄 */
  const inputProblems = [];
  if (!pending) inputProblems.push("沒有待推送紀錄");
  else {
    if (!pending.ok) inputProblems.push("待推送紀錄未通過");
    if (pending.runKey !== runKey) inputProblems.push(`待推送紀錄來自別次執行（${pending.runKey}／這次 ${runKey}）`);
    if (!HEX16.test(String(cur.fingerprint || ""))) inputProblems.push(`本次發布指紋格式錯誤（${cur.fingerprint}）`);
    if (!Number.isInteger(cur.count) || cur.count < 1) inputProblems.push(`本次發布檔數不合法（${cur.count}）`);
  }
  if (inputProblems.length) return done({ publish: false, blocked: true, result: "decision-input-invalid", reason: inputProblems.join("；"), status: "受阻：發布判定的輸入不完整或不是這一次執行，未部署" });

  const noChange = pending.status === "無內容變更";
  const same = pushRec?.result === "same-on-remote";
  if (!noChange && !same) {
    if (pushRec?.result === "pushed" && env.PUSH_OUTCOME === "success") return done({ publish: true, blocked: false, result: "pushed", reason: "已推送新內容（必要驗收全部通過）", status: "已推送新內容，準備發布" });
    return done({ publish: false, blocked: false, result: pushRec?.result || "push-failed", reason: `未推送（${pushRec?.result || env.PUSH_OUTCOME || "沒有推送紀錄"}）`, status: "未推送、未部署" });
  }

  /* 2. 讀正式站基準 */
  const prefix = same ? "遠端已是相同內容（未推送、無空提交）" : "無內容變更（未推送）";
  const b = await readBaselineImpl({ stateUrl, expectedSite, repository: env.GITHUB_REPOSITORY || "", ...baselineOpts });
  const baseline = b.ok ? { url: stateUrl, confirmed: true, attempts: b.log, ...b.state } : { url: stateUrl, confirmed: false, errorClass: b.errorClass, error: b.detail, attempts: b.log };

  if (mode === "first-publish") {
    if (b.ok) return done({ publish: false, blocked: true, result: "manual-first-publish-rejected", baseline, reason: "正式站已有有效的發布狀態檔，這不是首次發布；要重新發布請改選 restore", status: "受阻：人工首次發布被拒（正式站已有發布基準），未部署" });
    if (b.errorClass === "env-mismatch") return done({ publish: false, blocked: true, result: "baseline-env-mismatch", baseline, reason: `目標網站不符：${b.detail}`, status: "受阻：目標網站不符，未部署" });
    return done({ publish: true, blocked: false, result: "manual-first-publish", baseline, reason: `人工首次發布（手動執行、選擇 first-publish、確認網域 ${expectedHost}）；正式站基準未確認（${b.detail}），不視為已完成比對`, status: `${prefix}；人工首次發布：部署目前 main 已通過全部必要驗收的內容（未完成正式站基準比對）` });
  }
  if (mode === "restore") {
    if (!b.ok && b.errorClass === "env-mismatch") return done({ publish: false, blocked: true, result: "baseline-env-mismatch", baseline, reason: `目標網站不符：${b.detail}`, status: "受阻：目標網站不符，未部署" });
    return done({ publish: true, blocked: false, result: "manual-restore", baseline, reason: `人工恢復／重新發布（手動執行、選擇 restore、確認網域 ${expectedHost}）；正式站基準${b.ok ? `已讀到（${b.state.publishFingerprint}／${b.state.publishCount} 檔）` : `未確認（${b.detail}）`}`, status: `${prefix}；人工恢復／重新發布：部署目前 main 已通過全部必要驗收的內容` });
  }
  if (!b.ok) {
    const code = BLOCK_OF[b.errorClass] || "baseline-unreachable";
    return done({ publish: false, blocked: true, result: code, baseline, reason: `無法確認正式站上次發布的內容（${b.detail}，共讀 ${b.log.length} 次）；不推定有差異，停止自動發布`, status: `${prefix}；受阻：正式站基準無法確認，未部署（不是「無內容變更驗收成功」）` });
  }
  if (b.state.publishFingerprint === cur.fingerprint && b.state.publishCount === cur.count)
    return done({ publish: false, blocked: false, result: same ? "same-on-remote" : "no-change", baseline, reason: `正式站已是同一份內容（上次發布 ${b.state.runId || "?"}／${String(b.state.sourceSha).slice(0, 12)}）`, status: `${prefix}：正式站已是同一份內容，未上傳發布成品、未部署` });
  return done({ publish: true, blocked: false, result: same ? "same-on-remote-deploy" : "repo-differs-from-live", baseline,
    reason: `已確認版本庫內容與正式站上次發布不同（正式站 ${b.state.publishFingerprint}／${b.state.publishCount} 檔，版本庫 ${cur.fingerprint}／${cur.count} 檔）`, status: `${prefix}；已確認版本庫與正式站不同：部署（不需要提交）` });
}
