/**
 * 澄果團隊｜正式站上線後複驗（唯讀）
 * ------------------------------------------------
 * 2026/12/22 新增（使用者 12/22 指令第八項）。在 GitHub Pages 發布之後，到正式網域實際檢查：
 *   1. 版本：逐檔下載核心頁面（加上查詢參數避開 CDN 舊快取），算 SHA-256，跟版本庫裡「這次發布的 commit」同一路徑的檔案比對。
 *      Pages 還沒換好就等一下再試（有上限）；如果正式站已經是更新的 main（別的流程同時部署），記為「已被較新版本取代」。
 *      重試用完仍對不上 → 「正式站仍為舊版或只更新一部分」，失敗並告警。
 *   2. 版本確認後：核心入口 HTTP 200、頁面特徵（title 與版本庫一致、H1 恰好 1 個、工具頁內嵌計算程式）、
 *      新青安 FAQ 答案（CT14 政策條件表，畫面與 JSON-LD 分開）、JSON-LD 可解析、robots／sitemap／llms.txt，
 *      以及瀏覽器必要互動（只輸入數字、不送出任何表單）。
 *   3. 不帶查詢參數再抓一次，看一般訪客拿到的 CDN 快取是否也已更新（只記警告：Pages 快取最多約 10 分鐘）。
 * 這支程式只讀不寫：不推送、不回滾、不修改版本庫。失敗時保存證據並（在 Actions 裡）開或更新 issue，附上回復步驟。
 * 它無法「阻擋已經發生的發布」——發布前的阻擋由 scripts/ci-gate.mjs 負責。
 *
 * 用法：DEPLOY_SHA=<commit> node scripts/verify-live.mjs [--base https://k7.com.tw/] [--attempts 10] [--wait 30] [--no-browser]
 *   結束代碼：0 通過／已被較新版本取代；1 失敗或版本待確認。
 */
import { writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256, coreFiles } from "./lib/fingerprint.mjs";
import { checkPolicy, loadPolicy } from "./lib/policy-check.mjs";
import { loadRequired, checkRequired } from "./lib/required-tests.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = (arg("--base", process.env.LIVE_BASE_URL || "https://k7.com.tw/")).replace(/\/?$/, "/");
const ATTEMPTS = Number(arg("--attempts", process.env.LIVE_ATTEMPTS || 10));
const WAIT = Number(arg("--wait", process.env.LIVE_WAIT_SECONDS || 30));
const OUT = path.join(ROOT, "reports", "live"); mkdirSync(OUT, { recursive: true });
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00";
const sleep = s => new Promise(r => setTimeout(r, s * 1000));
const git = (...a) => execFileSync("git", a, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });

let SHA = process.env.DEPLOY_SHA || "";
try { SHA = git("rev-parse", SHA || "HEAD").toString().trim(); } catch { SHA = ""; }
let MAIN = "";
try { git("fetch", "--quiet", "origin", "main"); MAIN = git("rev-parse", "FETCH_HEAD").toString().trim(); } catch { /* 取不到就只比對 DEPLOY_SHA */ }

const results = [];
const add = (id, group, page, expected, actual, pass, severity = "critical") => results.push({ id, group, page, expected, actual: String(actual), status: pass ? "PASS" : "FAIL", severity, time: stamp() });

/* 核心檔案與對應網址 */
const { webSlug } = await import(new URL("./build-articles.js", import.meta.url).href);
function listAt(sha) {
  const { files } = coreFiles(ROOT);
  const arts = JSON.parse(git("show", `${sha}:data/articles.json`).toString()).articles || [];
  return [...files, ...arts.filter(a => !a.draft).map(a => `notes/${webSlug(a.slug)}.html`)];
}
const urlOf = f => BASE + f.replace(/(^|\/)index\.html$/, "$1");
const expectedAt = (sha, files) => Object.fromEntries(files.map(f => { try { return [f, sha256(git("show", `${sha}:${f}`))]; } catch { return [f, "NOT_IN_COMMIT"]; } }));

async function fetchAll(files, bust) {
  const got = {};
  await Promise.all(files.map(async f => {
    const u = urlOf(f) + (bust ? `?verify=${bust}` : "");
    try {
      const r = await fetch(u, { headers: { "cache-control": "no-cache" }, redirect: "follow" });
      const buf = Buffer.from(await r.arrayBuffer());
      got[f] = { status: r.status, hash: sha256(buf), body: buf.toString("utf-8"), headers: { "x-robots-tag": r.headers.get("x-robots-tag") ?? undefined } };
    } catch (e) { got[f] = { status: 0, hash: "", body: "", error: e.message }; }
  }));
  return got;
}

const report = { time: stamp(), tz: "Asia/Taipei", base: BASE, deploySha: SHA, mainSha: MAIN, run: process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT || 1}` : "本機執行",
  event: process.env.GITHUB_EVENT_NAME || "", attempts: [] };

let status = "待確認", live = null, files = [];
if (!SHA) status = "待確認：取不到要比對的 commit";
else {
  files = listAt(SHA);
  const exp = expectedAt(SHA, files);
  const expMain = MAIN && MAIN !== SHA ? expectedAt(MAIN, listAt(MAIN)) : null;
  for (let i = 1; i <= ATTEMPTS; i++) {
    live = await fetchAll(files, `${SHA.slice(0, 8)}-${Date.now()}`);
    const same = files.filter(f => live[f].hash === exp[f]).length;
    const sameMain = expMain ? files.filter(f => expMain[f] && live[f].hash === expMain[f]).length : 0;
    report.attempts.push({ attempt: i, time: stamp(), matched: same, total: files.length, matchedNewerMain: sameMain });
    console.log(`第 ${i} 次：${same}/${files.length} 個核心檔案與 ${SHA.slice(0, 7)} 相同${expMain ? `；與較新的 main ${MAIN.slice(0, 7)} 相同 ${sameMain}` : ""}`);
    if (same === files.length) { status = "版本已確認"; break; }
    if (expMain && sameMain === files.length) { status = "已被較新版本取代"; break; }
    if (i < ATTEMPTS) await sleep(WAIT);
  }
  if (status === "待確認" && files.every(f => live[f].status === 0)) {
    status = "待確認：無法連線正式網域（網路或 DNS 問題，不能判斷是哪一版）";
    report.connectError = live[files[0]].error || "";
  } else if (status === "待確認") {
    const diff = files.filter(f => live[f].hash !== exp[f]);
    status = "正式站仍為舊版或只更新一部分";
    report.notUpdated = diff.slice(0, 20);
  }
}
add("LIVE-VERSION", "正式站複驗", BASE, `核心檔案 ${files.length} 個與發布的 commit ${SHA.slice(0, 7)} 逐檔相同`, `${status}${report.attempts.length ? `（重試 ${report.attempts.length} 次，最後 ${report.attempts.at(-1).matched}/${files.length}）` : ""}`,
  status === "版本已確認" || status === "已被較新版本取代");

if (status === "版本已確認") {
  /* 核心入口 HTTP、頁面特徵 */
  const bad = files.filter(f => live[f].status !== 200);
  add("LIVE-HTTP", "正式站複驗", BASE, "核心入口全部 HTTP 200", bad.length ? bad.map(f => `${f}=${live[f].status}`).join("、") : `${files.length} 個全部 200`, !bad.length);
  const feat = [];
  for (const f of files.filter(x => x.endsWith(".html"))) {
    const h = live[f].body;
    const t = (h.match(/<title>([^<]+)<\/title>/) || [])[1];
    const h1 = (h.match(/<h1[\s>]/g) || []).length;
    if (!t) feat.push(`${f} 沒有 title`);
    if (h1 !== 1) feat.push(`${f} 的 H1 有 ${h1} 個`);
  }
  for (const [t, fn] of [["qingan", "evaluateQingan"], ["property-tax", "computeTax"], ["mortgage", "validateMortgage"]])
    if (!live[`tools/${t}/index.html`]?.body.includes(fn)) feat.push(`tools/${t}/ 沒有內嵌 ${fn}`);
  add("LIVE-FEATURE", "正式站複驗", BASE, "頁面特徵：title、H1 恰好 1 個、工具頁內嵌計算程式（不只看 200）", feat.length ? feat.slice(0, 8).join("；") : "全部正確", !feat.length);
  const ldBad = [];
  for (const f of files.filter(x => x.endsWith(".html"))) for (const m of live[f].body.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]); } catch { ldBad.push(f); } }
  add("LIVE-LD", "正式站複驗", BASE, "核心頁面 JSON-LD 全部可解析", ldBad.length ? [...new Set(ldBad)].join("、") : "全部可解析", !ldBad.length);
  for (const r of await checkPolicy(loadPolicy(ROOT), pg => live[pg]?.body ?? null))
    add(`LIVE-${r.id}`, "正式站複驗", r.page, `「${r.question}」${r.kind}符合政策條件表`, r.detail, r.pass);
  const aux = await fetchAll(["robots.txt", "sitemap.xml", "llms.txt"], `${SHA.slice(0, 8)}-aux`);
  add("LIVE-AUX", "正式站複驗", BASE, "robots.txt、sitemap.xml、llms.txt 皆 200 且非空", Object.entries(aux).map(([f, r]) => `${f}=${r.status}`).join("、"),
    Object.values(aux).every(r => r.status === 200 && r.body.length > 20));

  /* 2026/12/26c：正式站核心頁面 SEO／GEO（與建置時同一套規則：canonical、noindex〔meta 與 HTTP X-Robots-Tag〕、robots.txt 各爬蟲群組、sitemap、JSON-LD） */
  { const { checkCoreSeo, SEO_LABELS } = await import(new URL("./lib/seo-core.mjs", import.meta.url).href);
    const html = files.filter(x => x.endsWith(".html"));
    const iss = checkCoreSeo(html, f => f === "robots.txt" ? aux["robots.txt"]?.body ?? null : f === "sitemap.xml" ? aux["sitemap.xml"]?.body ?? null : live[f]?.body ?? null,
      f => { const v = live[f]?.headers?.["x-robots-tag"]; return v ? { "X-Robots-Tag": v } : {}; });   // 2026/12/26d：合併後的標頭交給 seo-core 的 parseXRobotsTag 解析（與建置檢查同一套）
    for (const [k, id] of [["INDEX", "LIVE-SEO-INDEX"], ["ROBOTS", "LIVE-SEO-ROBOTS"], ["CANONICAL", "LIVE-SEO-CANONICAL"], ["SITEMAP", "LIVE-SEO-SITEMAP"]])
      add(id, "正式站複驗", BASE, SEO_LABELS[k], iss[k].length ? iss[k].slice(0, 6).join("；") : "0 項", !iss[k].length);
    if (iss.notes?.length) add("LIVE-SEO-NOTES", "正式站複驗", BASE, "只影響特定產品的索引指令（提醒）", iss.notes.slice(0, 6).join("；"), false, "warning");
  }

  /* 一般訪客看到的版本（不加查詢參數）：CDN 快取可能晚幾分鐘，只記警告 */
  const plain = await fetchAll(["tools/qingan/index.html", "faq/index.html"], null);
  const stale = Object.entries(plain).filter(([f, r]) => r.hash !== live[f].hash).map(([f]) => f);
  add("LIVE-CDN", "正式站複驗", BASE, "不帶查詢參數時也已是新版（CDN 快取）", stale.length ? `仍為舊快取：${stale.join("、")}（Pages 快取最多約 10 分鐘，稍後會自動更新）` : "已更新", !stale.length, "warning");

  /* 瀏覽器必要互動（唯讀：只在試算欄位輸入數字，不送出任何表單） */
  if (process.argv.includes("--no-browser")) add("LIVE-BROWSER", "正式站複驗", BASE, "瀏覽器必要互動", "以 --no-browser 略過（SKIP，不算通過）", false);
  else {
    const { runBrowserTests } = await import(new URL("./test-browser.mjs", import.meta.url).href);
    const shots = path.join(OUT, "screenshots"); mkdirSync(shots, { recursive: true });
    const b = await runBrowserTests({ baseUrl: BASE, shotsDir: shots });
    if (b.blocked) add("LIVE-BROWSER", "正式站複驗", BASE, "瀏覽器必要互動", `BLOCKED：${b.blocked}`, false);
    else {
      writeFileSync(path.join(OUT, "browser-results.json"), JSON.stringify(b.results, null, 2));
      const req = checkRequired(loadRequired(ROOT).phases.browser, b.results);
      add("LIVE-BROWSER", "正式站複驗", BASE, `瀏覽器必要案例 ${req.required} 項全部通過`,
        req.ok ? "全部通過" : [req.missing.length ? `缺少 ${req.missing.slice(0, 10).join("、")}` : "", req.notPass.length ? `未通過 ${req.notPass.slice(0, 10).join("、")}` : ""].filter(Boolean).join("；"), req.ok);
    }
  }
}

const crit = results.filter(r => r.status !== "PASS" && r.severity === "critical");
const ok = !crit.length && (status === "版本已確認" || status === "已被較新版本取代");
/* 2026/12/24：版本對得上但內容檢查沒過時，標題直接寫出是哪幾項，不再只顯示「版本已確認」 */
report.status = ok ? (status === "已被較新版本取代" ? "通過（已被較新版本取代，由較新的發布另行複驗）" : "正式站複驗通過")
  : status === "版本已確認" ? `正式站複驗失敗：版本已確認，但內容檢查未通過（${crit.map(r => r.id).slice(0, 8).join("、")}${crit.length > 8 ? "…" : ""}）`
  : `正式站複驗失敗：${status}`;
report.results = results;
const ROLLBACK = [
  "回復步驟（需要人工確認後執行，這支程式不會自動回滾）：",
  `1. 到 GitHub 的 commit 頁面找到造成問題的那一筆（本次發布為 ${SHA || "（未知）"}），按「Revert」建立回復，或在本機執行 git revert <commit> 後推送。`,
  "2. 回復推送後，全站建置會重新跑建置防護；通過後 Pages 會自動發布上一個正常版本。",
  "3. 回復後到 Actions 的「正式站上線後複驗」看結果是否轉為通過。",
  "4. 若問題來自直接上傳的 HTML（沒有經過建置），請改回原檔或重新上傳正確檔案。",
];
const md = [`## 正式站上線後複驗　${ok ? "✅" : "❌"} ${report.status}`, "", `- 時間：${report.time}（Asia/Taipei）`, `- 正式網域：${BASE}`,
  `- 發布的 commit：${SHA || "（未知）"}${MAIN && MAIN !== SHA ? `；目前 main：${MAIN}` : ""}`, `- 執行紀錄：${report.run}`, "",
  "| 編號 | 預期 | 實際 | 狀態 |", "|---|---|---|---|",
  ...results.map(r => `| ${r.id} | ${r.expected} | ${r.actual.replace(/\|/g, "／").slice(0, 200)} | ${r.status}${r.severity === "warning" && r.status !== "PASS" ? "（警告）" : ""} |`),
  "", ...(ok ? [] : ROLLBACK)].join("\n");
writeFileSync(path.join(OUT, "live.json"), JSON.stringify(report, null, 2));
writeFileSync(path.join(OUT, "live.md"), md + "\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
console.log(md);
if (!ok) console.log(`::error title=正式站上線後複驗::${report.status}`);

/* 失敗時開或更新 issue（只在 Actions 裡、有 token 時）。同一個標題已有未關閉的 issue 就留言，不重複開。 */
if (!ok && process.env.OPEN_ISSUE === "1" && process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY) {
  const api = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}`;
  const H = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json" };
  const title = "正式站上線後複驗失敗";
  try {
    const open = await (await fetch(`${api}/issues?state=open&per_page=50`, { headers: H })).json();
    const hit = Array.isArray(open) ? open.find(x => x.title === title && !x.pull_request) : null;
    const body = md + "\n\n完整證據（逐檔雜湊、重試紀錄、瀏覽器結果與截圖）在本次執行的 live-reports 附件，保存 90 天。";
    if (hit) await fetch(`${api}/issues/${hit.number}/comments`, { method: "POST", headers: H, body: JSON.stringify({ body }) });
    else await fetch(`${api}/issues`, { method: "POST", headers: H, body: JSON.stringify({ title, body }) });
  } catch (e) { console.log(`::warning::無法建立 issue：${e.message}`); }
}
process.exit(ok ? 0 : 1);
