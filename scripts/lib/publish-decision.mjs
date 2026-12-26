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
  "decision-input-invalid", "content-not-pushed", "manual-mode-invalid", "manual-confirm-mismatch", "manual-first-publish-rejected", "manual-first-publish-unconfirmed"];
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

/* 網站設定：測試覆寫（EXPECTED_SITE_URL、LIVE_BASE_URL）只在隔離環境有效；GitHub Actions 上一律忽略 */
export function siteContext(env, siteUrl) {
  const IS_CI = env.GITHUB_ACTIONS === "true";
  const expectedSite = ((!IS_CI && env.EXPECTED_SITE_URL) || siteUrl || "https://k7.com.tw/").replace(/\/?$/, "/");
  const liveBase = ((!IS_CI && env.LIVE_BASE_URL) || expectedSite).replace(/\/?$/, "/");
  return { expectedSite, expectedHost: new URL(expectedSite).host, stateUrl: new URL("config/deploy-state.json", liveBase).href,
    testOverride: !IS_CI && !!(env.EXPECTED_SITE_URL || env.LIVE_BASE_URL) };
}

/* 2026/12/26c：人工模式資格「先」判定，與內容有沒有變更完全分開。
   回傳 { mode, note } 或 { blocked: { result, reason } }。
   ・normal（或沒填）→ normal
   ・非 workflow_dispatch、或重跑（attempt ≠ 1）→ 例外不成立，回到 normal 並記下原因（不受阻，因為這不是人選的）
   ・workflow_dispatch＋attempt 1：模式必須是 restore／first-publish（否則受阻 manual-mode-invalid），確認網域必須正確（否則 manual-confirm-mismatch） */
export function resolveMode(env, expectedHost) {
  const asked = String(env.PUBLISH_MODE ?? "").trim() || "normal";
  if (asked === "normal") return { mode: "normal", asked, note: "" };
  if (env.EVENT_NAME !== "workflow_dispatch") return { mode: "normal", asked, note: `非人工事件（${env.EVENT_NAME || "未知"}）帶了發布模式「${asked}」，例外不成立，依一般規則判定` };
  if (String(env.GITHUB_RUN_ATTEMPT || "1") !== "1") return { mode: "normal", asked, note: `這是重跑（attempt ${env.GITHUB_RUN_ATTEMPT}），人工例外授權不延續，依一般規則判定；需要時請重新手動執行` };
  if (!["restore", "first-publish"].includes(asked)) return { asked, blocked: { result: "manual-mode-invalid", reason: `手動執行選了不認得的發布模式「${asked}」（只接受 normal、restore、first-publish）` } };
  if (String(env.CONFIRM_SITE || "").trim().toLowerCase() !== expectedHost) return { asked, blocked: { result: "manual-confirm-mismatch", reason: `人工選擇「${asked}」，但確認網域「${env.CONFIRM_SITE || "（空白）"}」與目標網站 ${expectedHost} 不符` } };
  return { mode: asked, asked, note: "" };
}

/* 首次發布的資格：只有「確定沒有狀態檔」（重試後仍 404）才成立。讀到有效基準 → 拒絕（改用 restore）；
   網站不符 → 受阻；其他讀不到的情況（503、逾時、壞 JSON、缺欄位）無法確認是不是首次 → 受阻。 */
export function firstPublishVerdict(b) {
  if (b.ok) return { allowed: false, result: "manual-first-publish-rejected", reason: `正式站已有有效的發布狀態檔（${b.state.publishFingerprint}／${b.state.publishCount} 檔），這不是首次發布；要重新發布請改選 restore` };
  if (b.errorClass === "not-found") return { allowed: true, reason: `正式站沒有發布狀態檔（重試 ${b.log.length} 次都是 404）` };
  if (b.errorClass === "env-mismatch") return { allowed: false, result: "baseline-env-mismatch", reason: `目標網站不符：${b.detail}` };
  return { allowed: false, result: "manual-first-publish-unconfirmed", reason: `無法確認正式站是否真的沒有發布紀錄（${b.detail}）；首次發布只在確定沒有狀態檔（404）時才允許，正式站已有內容但狀態檔壞掉時請改選 restore` };
}

/* 判定輸入：四道關卡報告與待推送紀錄都必須是這一次執行、而且通過 */
export function inputProblems({ pending, gates, runKey }) {
  const p = [];
  for (const g of ["pre", "build", "post", "browser"]) {
    const r = gates?.[g];
    if (!r) p.push(`沒有「${g}」關卡報告（漏跑或中斷）`);
    else { if (!r.ok) p.push(`「${g}」關卡未通過`); if (r.runKey !== runKey) p.push(`「${g}」關卡報告來自別次執行（${r.runKey}）`); if (r.blocked) p.push(`「${g}」關卡 BLOCKED`); }
  }
  if (!pending) p.push("沒有待推送紀錄");
  else {
    if (!pending.ok) p.push("待推送紀錄未通過");
    if (pending.runKey !== runKey) p.push(`待推送紀錄來自別次執行（${pending.runKey}／這次 ${runKey}）`);
    if (!HEX16.test(String(pending.publishFingerprint || ""))) p.push(`本次發布指紋格式錯誤（${pending.publishFingerprint}）`);
    if (!Number.isInteger(pending.publishCount) || pending.publishCount < 1) p.push(`本次發布檔數不合法（${pending.publishCount}）`);
  }
  return p;
}

/**
 * 主判定（2026/12/26c 重寫順序）：
 *   1. 人工模式資格（與內容無關）→ 2. 發布來源 → 3. 判定輸入（關卡與待推送都是這一次、都通過）→ 4. 內容狀態
 *   → 5. 依模式決定是否要讀正式站基準、能不能發布。每一條「發布」路徑都經過 1～3，而且都依所選模式判斷。
 * 允許發布的路徑只有五條：pushed（normal＋已推送）、repo-differs-from-live／same-on-remote-deploy（normal＋已確認不同）、
 * manual-first-publish（first-publish＋確定沒有狀態檔）、manual-restore（restore＋網站相符）。
 */
export async function decidePublish({ pending, pushRec, gates, env, runKey, siteUrl, readBaselineImpl = readBaseline, baselineOpts = {} }) {
  const ctx = siteContext(env, siteUrl);
  const out = { expectedSite: ctx.expectedSite, environment: "github-pages", stateUrl: ctx.stateUrl, testOverride: ctx.testOverride,
    eventName: env.EVENT_NAME || "", runAttempt: env.GITHUB_RUN_ATTEMPT || "1", deployMode: env.PAGES_DEPLOY_MODE || "" };
  const done = o => ({ ...out, ...o, exitCode: o.blocked ? 1 : 0, ok: !o.blocked });

  /* 1. 人工模式 */
  const m = resolveMode(env, ctx.expectedHost);
  out.requestedMode = m.asked; out.mode = m.mode || m.asked; out.manual = !!m.mode && m.mode !== "normal"; out.manualNote = m.note || "";
  if (m.blocked) return done({ publish: false, blocked: true, ...m.blocked, status: "受阻：人工發布參數不合法，未部署" });

  /* 2. 發布來源 */
  if (env.PAGES_DEPLOY_MODE !== "actions") return done({ publish: false, blocked: false, result: "not-actions-mode", reason: "Pages 發布來源不是 GitHub Actions（由 GitHub 直接從 main 發布），本流程不部署", status: "本流程不部署（發布來源不是 GitHub Actions）" });

  /* 3. 判定輸入 */
  const probs = inputProblems({ pending, gates, runKey });
  if (probs.length) return done({ publish: false, blocked: true, result: "decision-input-invalid", reason: probs.join("；"), status: "受阻：必要關卡或待推送紀錄不完整、未通過或不是這一次執行，未部署" });
  const cur = { fingerprint: pending.publishFingerprint, count: pending.publishCount };
  out.current = cur;
  out.basis = `版本庫 HEAD 的全部發布檔案指紋（${cur.fingerprint}，${cur.count} 檔）與 ${ctx.stateUrl} 記錄的上次發布指紋比對`;

  /* 4. 內容狀態 */
  const content = pushRec?.result === "pushed" && env.PUSH_OUTCOME === "success" ? "pushed"
    : pending.status === "無內容變更" ? "no-change" : pushRec?.result === "same-on-remote" ? "same-on-remote" : "not-pushed";
  out.content = content;
  if (content === "not-pushed") return done({ publish: false, blocked: true, result: "content-not-pushed", reason: `有內容差異但沒有推送成功（${pushRec?.result || env.PUSH_OUTCOME || "沒有推送紀錄"}）`, status: "受阻：內容未推送，未部署" });
  const prefix = { pushed: "已推送新內容", "no-change": "無內容變更（未推送）", "same-on-remote": "遠端已是相同內容（未推送、無空提交）" }[content];

  /* 5. 依模式判定。normal＋已推送不需要讀基準；其他一律讀 */
  if (m.mode === "normal" && content === "pushed") return done({ publish: true, blocked: false, result: "pushed", reason: "已推送新內容（必要驗收全部通過）", status: "已推送新內容，準備發布" });
  const b = await readBaselineImpl({ stateUrl: ctx.stateUrl, expectedSite: ctx.expectedSite, repository: env.GITHUB_REPOSITORY || "", ...baselineOpts });
  const baseline = b.ok ? { url: ctx.stateUrl, confirmed: true, attempts: b.log, ...b.state } : { url: ctx.stateUrl, confirmed: false, errorClass: b.errorClass, error: b.detail, attempts: b.log };

  if (m.mode === "first-publish") {
    const v = firstPublishVerdict(b);
    if (!v.allowed) return done({ publish: false, blocked: true, result: v.result, baseline, reason: v.reason, status: `${prefix}；受阻：人工首次發布不成立，未部署` });
    return done({ publish: true, blocked: false, result: "manual-first-publish", baseline, reason: `人工首次發布（手動執行、attempt 1、選擇 first-publish、確認網域 ${ctx.expectedHost}）；${v.reason}，未完成正式站基準比對`, status: `${prefix}；人工首次發布：部署通過全部必要驗收的內容（未完成正式站基準比對）` });
  }
  if (m.mode === "restore") {
    if (!b.ok && b.errorClass === "env-mismatch") return done({ publish: false, blocked: true, result: "baseline-env-mismatch", baseline, reason: `目標網站不符：${b.detail}`, status: `${prefix}；受阻：目標網站不符，未部署` });
    return done({ publish: true, blocked: false, result: "manual-restore", baseline, reason: `人工恢復／重新發布（手動執行、attempt 1、選擇 restore、確認網域 ${ctx.expectedHost}）；正式站基準${b.ok ? `已讀到（${b.state.publishFingerprint}／${b.state.publishCount} 檔）` : `未確認（${b.detail}）`}`, status: `${prefix}；人工恢復／重新發布：部署通過全部必要驗收的內容` });
  }
  if (!b.ok) {
    const code = BLOCK_OF[b.errorClass] || "baseline-unreachable";
    return done({ publish: false, blocked: true, result: code, baseline, reason: `無法確認正式站上次發布的內容（${b.detail}，共讀 ${b.log.length} 次）；不推定有差異，停止自動發布`, status: `${prefix}；受阻：正式站基準無法確認，未部署（不是「無內容變更驗收成功」）` });
  }
  const same = content === "same-on-remote";
  if (b.state.publishFingerprint === cur.fingerprint && b.state.publishCount === cur.count)
    return done({ publish: false, blocked: false, result: same ? "same-on-remote" : "no-change", baseline, reason: `正式站已是同一份內容（上次發布 ${b.state.runId || "?"}／${String(b.state.sourceSha).slice(0, 12)}）`, status: `${prefix}：正式站已是同一份內容，未上傳發布成品、未部署` });
  return done({ publish: true, blocked: false, result: same ? "same-on-remote-deploy" : "repo-differs-from-live", baseline,
    reason: `已確認版本庫內容與正式站上次發布不同（正式站 ${b.state.publishFingerprint}／${b.state.publishCount} 檔，版本庫 ${cur.fingerprint}／${cur.count} 檔）`, status: `${prefix}；已確認版本庫與正式站不同：部署（不需要提交）` });
}

/* 推送前的人工模式檢查（2026/12/26c）：已經能判定無效的人工參數，在推送前就停下，不產生外部變更。
   first-publish 也在這裡先讀正式站：已有有效基準、網站不符或無法確認 → 推送前停止。 */
export async function precheckMode({ env, siteUrl, readBaselineImpl = readBaseline, baselineOpts = {} }) {
  const ctx = siteContext(env, siteUrl);
  const m = resolveMode(env, ctx.expectedHost);
  const base = { expectedSite: ctx.expectedSite, requestedMode: m.asked, mode: m.mode || m.asked, note: m.note || "" };
  if (m.blocked) return { ...base, ok: false, exitCode: 1, ...m.blocked };
  if (m.mode !== "first-publish") return { ...base, ok: true, exitCode: 0, result: "mode-ok", reason: m.mode === "normal" ? `一般模式${m.note ? `（${m.note}）` : ""}` : "人工恢復：參數合法，推送與發布仍依後續關卡判定" };
  if (env.PAGES_DEPLOY_MODE !== "actions") return { ...base, ok: true, exitCode: 0, result: "mode-ok", reason: "發布來源不是 GitHub Actions，本流程不部署" };
  const b = await readBaselineImpl({ stateUrl: ctx.stateUrl, expectedSite: ctx.expectedSite, repository: env.GITHUB_REPOSITORY || "", ...baselineOpts });
  const v = firstPublishVerdict(b);
  const baseline = b.ok ? { confirmed: true, attempts: b.log, publishFingerprint: b.state.publishFingerprint } : { confirmed: false, errorClass: b.errorClass, error: b.detail, attempts: b.log };
  return v.allowed ? { ...base, ok: true, exitCode: 0, result: "mode-ok", reason: `人工首次發布資格成立：${v.reason}`, baseline }
    : { ...base, ok: false, exitCode: 1, result: v.result, reason: v.reason, baseline };
}
