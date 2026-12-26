/**
 * 澄果團隊｜檢查程式自我驗證（2026/12/25 新增；2026/12/25e 改成「素材與正式文章解耦」）
 * ------------------------------------------------
 * 2026/12/25e 為什麼改：原本的故障案例是「到正式文章找某一句原文，再替換成錯誤寫法」。
 *   正式文章只要改寫那一句（即使改得正確），72 個案例就找不到原句、無法建立，整個建置被擋。
 * 現在分成三層，各自報告：
 *   1. 正式內容檢查（不在本檔）：scripts/test-site.mjs 依「網址＋題目」找出實際建置頁面的答案，畫面與 JSON-LD 分開，
 *      用 tests/policy-conditions.json 核對。正式文章怎麼改寫都一樣要通過這一關，沒有因解耦而略過。
 *   2. 檢查器自我驗證（CT14-MUT／NEG／SC／LOC）：案例文字寫死在 tests/policy-fixtures.json（版本控制）。
 *      每案把畫面答案、JSON-LD 答案填進固定的最小 HTML 範本，交給正式使用的 checkPolicy 判定，
 *      再和素材裡手寫的預期（哪幾項應失敗、錯誤分類、是否需人工確認）比對。不讀正式文章、不搜尋原句。
 *   3. 整合測試（CT14-INT、CT14-MUT-00、CT14-SC-P01）：用實際建置出來的頁面，依題目「整段替換」答案（不找原句），
 *      證明實際頁面定位、畫面／JSON-LD 擷取與判定仍然串在一起。
 * 不會隱藏損壞：素材檔讀不到或格式錯（CT14-FIX-00 失敗）、案例欄位錯誤、編號重複、整合案例找不到題目，一律記為失敗，
 * 而且必要清單（tests/required-tests.json）逐一核對編號，少跑、重複、SKIP 都會擋。
 * 錯誤分成三類分開寫在結果裡：【內容不符合政策】【頁面定位失敗】【測試素材損壞】。
 * 由 scripts/test-site.mjs 引用；不寫任何網站檔案、不碰正式站。
 */
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkPolicy, loadPolicy } from "./lib/policy-check.mjs";
import { checkRequiredLinks } from "./lib/links.mjs";

const CAT = { CONTENT: "內容不符合政策", LOCATE: "頁面定位失敗", FIXTURE: "測試素材損壞" };
const escHtml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ldScript = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;

/* ── 素材檢查：格式、欄位、編號、題目、預期編號都要合法；回傳問題清單 ── */
export function parseFixtures(text) {
  try { return { fx: JSON.parse(text) }; } catch (e) { return { error: `素材檔不是合法的 JSON：${e.message}` }; }
}
export function validateFixtures(fx, policy) {
  const problems = [];
  if (!fx || typeof fx !== "object" || !Array.isArray(fx.cases)) return { problems: ["素材檔缺少 cases 陣列"], cases: [] };
  if (typeof fx.version !== "string") problems.push("素材檔缺少 version");
  const T = Object.fromEntries(policy.targets.map(t => [t.id, t]));
  const seen = new Map(); const ok = [];
  fx.cases.forEach((c, i) => {
    const where = `第 ${i + 1} 案（${c?.id ?? "沒有編號"}）`; const bad = [];
    if (!c || typeof c !== "object") { problems.push(`${where}：不是物件`); return; }
    if (typeof c.id !== "string" || !/^CT14-[A-Z]+-[\w-]+$/.test(c.id)) bad.push("編號格式錯誤");
    else seen.set(c.id, (seen.get(c.id) || 0) + 1);
    const t = T[c.target];
    if (!t) bad.push(`target「${c.target}」不在政策條件表`);
    if (typeof c.visible !== "string") bad.push("缺少 visible（畫面答案文字）");
    if (t && t.section && c.jsonld != null) bad.push("正文段落題不應有 jsonld");
    if (t && !t.section && typeof c.jsonld !== "string") bad.push("缺少 jsonld（結構化資料答案文字）");
    const e = c.expect;
    if (!e || !Array.isArray(e.fail)) bad.push("缺少 expect.fail（預期判定未通過的編號）");
    else {
      const valid = t ? (t.section ? [`CT14-${t.id}-VIS`] : [`CT14-${t.id}-VIS`, `CT14-${t.id}-LD`]) : [];
      const wrong = e.fail.filter(x => !valid.includes(x));
      if (wrong.length) bad.push(`expect.fail 含不屬於這一題的編號：${wrong.join("、")}`);
      if (e.fail.length && !["CONTENT", "LOCATE"].includes(e.category)) bad.push("預期失敗時必須寫 expect.category（CONTENT 或 LOCATE）");
      if (!e.fail.length && e.category != null) bad.push("預期通過時 expect.category 必須是 null");
    }
    if (c.layout != null) for (const k of Object.keys(c.layout)) if (!["visibleCount", "ldCount"].includes(k) || !Number.isInteger(c.layout[k]) || c.layout[k] < 0 || c.layout[k] > 3) bad.push(`layout.${k} 不合法`);
    if (bad.length) problems.push(`${where}：${bad.join("；")}`); else ok.push(c);
  });
  for (const [id, n] of seen) if (n > 1) problems.push(`編號重複：${id}×${n}`);
  return { problems, cases: ok };
}

/* ── 固定的最小頁面範本：只放這一題（或這一段），不含任何正式文章內容 ── */
export function fixturePage(t, c) {
  const L = c.layout || {}; const nv = L.visibleCount ?? 1, nl = L.ldCount ?? 1;
  if (t.section) return `<!DOCTYPE html><html><head><title>fixture</title></head><body><article>${`<h2>${escHtml(t.section)}</h2><p>${escHtml(c.visible)}</p>`.repeat(nv)}</article></body></html>`;
  const ld = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: Array.from({ length: nl }, () => ({ "@type": "Question", name: t.question, acceptedAnswer: { "@type": "Answer", text: c.jsonld } })) };
  return `<!DOCTYPE html><html><head><title>fixture</title>${ldScript(ld)}</head><body><article>${`<h3>${escHtml(t.question)}</h3><p>${escHtml(c.visible)}</p>`.repeat(nv)}</article></body></html>`;
}

/* ── 整合測試用：在實際頁面上依題目「整段替換」答案，不搜尋原句；找不到題目或題目重複就丟錯（案例失敗，不會當成通過） ── */
export function replaceVisibleAnswer(html, question, text) {
  const head = html.indexOf("</head>") >= 0 ? html.indexOf("</head>") : 0;
  const re = new RegExp(`<h3[^>]*>\\s*${escRe(question)}\\s*</h3>`, "g");
  const hits = [...html.slice(head).matchAll(re)];
  if (hits.length !== 1) throw new Error(`頁面定位失敗：畫面上這一題出現 ${hits.length} 次`);
  const at = head + hits[0].index + hits[0][0].length;
  const m = html.slice(at).match(/<p([^>]*)>([\s\S]*?)<\/p>/);
  if (!m) throw new Error("頁面定位失敗：題目後面找不到答案段落");
  const s = at + m.index;
  return html.slice(0, s) + `<p${m[1]}>${escHtml(text)}</p>` + html.slice(s + m[0].length);
}
export function replaceLdAnswer(html, question, text) {
  let hits = 0;
  const out = html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (all, body) => {
    let j; try { j = JSON.parse(body); } catch { return all; }
    let touched = false;
    for (const n of (Array.isArray(j) ? j : j["@graph"] || [j])) {
      if (![].concat(n["@type"]).includes("FAQPage")) continue;
      for (const q of n.mainEntity || []) if (q.name === question) { hits++; touched = true; q.acceptedAnswer = { ...(q.acceptedAnswer || {}), text }; }
    }
    return touched ? ldScript(j) : all;
  });
  if (hits !== 1) throw new Error(`頁面定位失敗：結構化資料這一題出現 ${hits} 次`);
  return out;
}
export function replaceSection(html, heading, text) {
  const re = new RegExp(`<h2[^>]*>\\s*${escRe(heading)}\\s*</h2>`, "g");
  const hits = [...html.matchAll(re)];
  if (hits.length !== 1) throw new Error(`頁面定位失敗：正文這個標題出現 ${hits.length} 次`);
  const at = hits[0].index + hits[0][0].length; const rest = html.slice(at);
  const end = rest.search(/<h2[\s>]|<\/article>/);
  return html.slice(0, at) + `<p>${escHtml(text)}</p>` + (end >= 0 ? rest.slice(end) : "");
}

/* 比對一次判定結果與預期：失敗的編號完全相同、分類相同、需人工確認相同 */
function judge(results, expect) {
  const failed = results.filter(x => !x.pass); const ids = failed.map(x => x.id);
  let ok = expect.fail.every(x => ids.includes(x)) && ids.every(x => expect.fail.includes(x));
  if (ok && expect.fail.length) ok = failed.every(x => x.category === expect.category);
  if (ok && expect.needsReview) ok = failed.every(x => x.needsReview);
  const refuted = results.find(x => x.pass && /反駁/.test(x.detail || ""));
  const actual = failed.length ? `判定未通過：${ids.join("、")}｜${failed.map(x => x.detail).join("｜").slice(0, 400)}`
    : `全部通過（${results.length} 項）${refuted ? `｜${refuted.detail.slice(0, 160)}` : ""}`;
  return { ok, actual };
}
const expectText = e => e.fail.length ? `只有 ${e.fail.join("、")} 未通過（${CAT[e.category]}）${e.needsReview ? "，且標示需人工確認" : ""}` : "全部通過（不得誤擋）";

export async function runCheckerMutations(root) {
  const results = [];
  const add = (id, group, input, expected, actual, pass, extra = {}) => results.push({ id, group, input, expected, actual: String(actual), status: pass ? "PASS" : "FAIL", severity: "critical", ...extra });
  const read = f => existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), "utf-8") : null;
  const policy = loadPolicy(root);
  const T = Object.fromEntries(policy.targets.map(t => [t.id, t]));
  const G = "檢查程式自我驗證";

  /* ── 1. 素材（tests/policy-fixtures.json） ── */
  const FXFILE = "tests/policy-fixtures.json";
  const raw = read(FXFILE);
  const parsed = raw == null ? { error: `找不到 ${FXFILE}` } : parseFixtures(raw);
  const v = parsed.error ? { problems: [parsed.error], cases: [] } : validateFixtures(parsed.fx, policy);
  add("CT14-FIX-00", G, `${FXFILE}｜素材格式、欄位、編號、題目與預期編號`, "素材完整、沒有問題",
    v.problems.length ? `【${CAT.FIXTURE}】${v.problems.join("；").slice(0, 600)}` : `素材 ${v.cases.length} 案，格式正確（版本 ${parsed.fx.version}）`, !v.problems.length,
    v.problems.length ? { category: "FIXTURE" } : {});
  const byId = Object.fromEntries(v.cases.map(c => [c.id, c]));
  for (const c of v.cases) {
    const t = T[c.target];
    let r;
    try { r = judge(await checkPolicy({ ...policy, targets: [{ ...t }] }, pg => pg === t.page ? fixturePage(t, c) : null), c.expect); }
    catch (e) { r = { ok: false, actual: `【${CAT.FIXTURE}】案例無法執行（不算驗證成功）：${e.message}` }; }
    add(c.id, G, `素材｜${t.page}｜「${t.question || t.section}」｜${c.change || ""}｜${c.purpose}｜畫面：「${c.visible.slice(0, 120)}」${c.jsonld != null && c.jsonld !== c.visible ? `｜JSON-LD：「${c.jsonld.slice(0, 120)}」` : ""}`,
      expectText(c.expect), r.actual, r.ok);
  }

  /* ── 2. 素材檢查本身會不會抓到損壞（在記憶體裡造壞素材，不改檔案） ── */
  const good = v.cases[0] || { id: "CT14-X-01", target: "03", visible: "x", jsonld: "x", expect: { fail: [], category: null } };
  const FIXBAD = [
    ["CT14-FIX-01", "素材檔不是合法 JSON", () => parseFixtures("{ \"cases\": [ ").error ? ["不是合法的 JSON"] : [], "不是合法的 JSON"],
    ["CT14-FIX-02", "案例少了畫面答案 visible", () => validateFixtures({ version: "t", cases: [{ ...good, visible: undefined }] }, policy).problems, "缺少 visible"],
    ["CT14-FIX-03", "兩案用同一個編號", () => validateFixtures({ version: "t", cases: [good, good] }, policy).problems, "編號重複"],
    ["CT14-FIX-04", "target 不在政策條件表", () => validateFixtures({ version: "t", cases: [{ ...good, target: "99" }] }, policy).problems, "不在政策條件表"],
    ["CT14-FIX-05", "預期失敗編號不屬於這一題", () => validateFixtures({ version: "t", cases: [{ ...good, target: "03", expect: { fail: ["CT14-01-VIS"], category: "CONTENT" } }] }, policy).problems, "不屬於這一題"],
    ["CT14-FIX-06", "正文段落題卻寫了 JSON-LD", () => validateFixtures({ version: "t", cases: [{ ...good, target: "13", jsonld: "x", expect: { fail: [], category: null } }] }, policy).problems, "不應有 jsonld"],
    ["CT14-FIX-07", "預期失敗卻沒寫錯誤分類", () => validateFixtures({ version: "t", cases: [{ ...good, target: "03", expect: { fail: ["CT14-03-VIS"] } }] }, policy).problems, "expect.category"],
  ];
  for (const [id, desc, fn, kw] of FIXBAD) {
    let probs; try { probs = fn(); } catch (e) { probs = [`檢查程式中斷：${e.message}`]; }
    const ok = probs.some(p => p.includes(kw));
    add(id, G, `素材檢查｜${desc}（記憶體內的壞素材）`, `報告【${CAT.FIXTURE}】，含「${kw}」`, probs.length ? probs.join("；").slice(0, 300) : "沒有報錯（放過了壞素材）", ok);
  }

  /* ── 3. 整合：實際建置頁面（不找原句，依題目整段替換） ── */
  { const r = await checkPolicy(policy, read); const bad = r.filter(x => !x.pass).map(x => x.id);
    const n = policy.targets.reduce((k, t) => k + (t.section ? 1 : 2), 0);
    add("CT14-MUT-00", G, "實際建置頁面｜現行答案（未修改）", `${n} 項全部通過`, bad.length ? `失敗：${bad.join("、")}` : `${r.length} 項全部通過`, !bad.length && r.length === n);
    add("CT14-SC-P01", G, "實際建置頁面｜現行正確答案（未修改）", "全部通過", bad.length ? `失敗：${bad.join("、")}` : `${r.length} 項全部通過`, !bad.length); }
  const txt = (id, k = "visible") => { const c = byId[id]; if (!c) throw new Error(`【${CAT.FIXTURE}】整合案例需要的素材 ${id} 不存在`); return c[k]; };
  const INT = [
    ["CT14-INT-01", "03", "B", () => txt("CT14-SC-P02-B"), [], "文章 Q1 整段換成誤判一的正確改寫"],
    ["CT14-INT-02", "03", "B", () => txt("CT14-SC-P07-B"), [], "文章 Q1 整段換成另一種正確改寫"],
    ["CT14-INT-03", "03", "V", () => txt("CT14-SC-F07-V"), ["CT14-03-VIS"], "文章 Q1 只有畫面換成錯誤答案（這並非必要條件）"],
    ["CT14-INT-04", "03", "L", () => txt("CT14-SC-F07-L", "jsonld"), ["CT14-03-LD"], "文章 Q1 只有 JSON-LD 換成錯誤答案"],
    ["CT14-INT-05", "03", "B", () => txt("CT14-MUT-16"), ["CT14-03-VIS", "CT14-03-LD"], "文章 Q1 兩邊都換成「正確句＋相反敘述」"],
    ["CT14-INT-06", "01", "B", () => txt("CT14-MUT-06"), ["CT14-01-VIS", "CT14-01-LD"], "FAQ 專區 Q1 換成刪掉監護權的答案"],
    ["CT14-INT-07", "02", "B", () => txt("CT14-MUT-22"), ["CT14-02-VIS", "CT14-02-LD"], "工具 FAQ 換成未核貸也不得申辦"],
    ["CT14-INT-08", "13", "V", () => txt("CT14-MUT-20"), ["CT14-13-VIS"], "文章正文段落換成只寫住宅持有情況"],
  ];
  for (const [id, tid, w, getText, expectFail, desc] of INT) {
    const t = T[tid]; let r;
    try {
      const text = getText(); let h = read(t.page);
      if (h == null) throw new Error(`頁面定位失敗：${t.page} 不存在`);
      if (t.section) h = replaceSection(h, t.section, text);
      else { if (w !== "L") h = replaceVisibleAnswer(h, t.question, text); if (w !== "V") h = replaceLdAnswer(h, t.question, text); }
      r = judge(await checkPolicy(policy, pg => pg === t.page ? h : read(pg)), { fail: expectFail, category: expectFail.length ? "CONTENT" : null });
    } catch (e) { r = { ok: false, actual: `案例無法建立（不算驗證成功）：${e.message}` }; }
    add(id, G, `實際建置頁面｜${t.page}｜「${t.question || t.section}」｜${desc}`, expectFail.length ? `只有 ${expectFail.join("、")} 未通過（${CAT.CONTENT}）` : "全部通過", r.actual, r.ok);
  }
  { /* 實際頁面的題目被改掉／重複：必須報【頁面定位失敗】 */
    const t = T["03"]; const h0 = read(t.page);
    const LOCI = [
      ["CT14-INT-09", "畫面上的題目被改寫（JSON-LD 不變）", h => h.replace(new RegExp(`(<h3[^>]*>\\s*)${escRe(t.question)}`), "$1（改寫後的題目）"), ["CT14-03-VIS"]],
      ["CT14-INT-10", "JSON-LD 同一題被重複放兩次", h => h.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (all, body) => {
          let j; try { j = JSON.parse(body); } catch { return all; } let hit = false;
          for (const n of (Array.isArray(j) ? j : j["@graph"] || [j])) if ([].concat(n["@type"]).includes("FAQPage")) { const q = (n.mainEntity || []).find(x => x.name === t.question); if (q) { n.mainEntity.push(JSON.parse(JSON.stringify(q))); hit = true; } }
          return hit ? ldScript(j) : all; }), ["CT14-03-LD"]],
    ];
    for (const [id, desc, mut, expectFail] of LOCI) {
      let r;
      try { if (h0 == null) throw new Error(`頁面定位失敗：${t.page} 不存在`); const h = mut(h0); if (h === h0) throw new Error("無法在頁面上製造這個情境");
        r = judge(await checkPolicy(policy, pg => pg === t.page ? h : read(pg)), { fail: expectFail, category: "LOCATE" }); }
      catch (e) { r = { ok: false, actual: `案例無法建立（不算驗證成功）：${e.message}` }; }
      add(id, G, `實際建置頁面｜${t.page}｜${desc}`, `只有 ${expectFail.join("、")} 未通過（${CAT.LOCATE}）`, r.actual, r.ok);
    }
  }

  /* ── 核心連結：FAQ 專區入口（這部分比對的是頁面連結標記，不是文章文字，維持原樣） ── */
  const FAQ = read("faq/index.html");
  const NOTES = read("notes/index.html");
  const linkCase = (id, desc, page, mut, expectText) => {
    let actual, ok;
    try {
      const html = mut(read(page));
      const res = checkRequiredLinks(root, page, html);
      const probs = res.flatMap(r => r.problems);
      ok = probs.length > 0 && (!expectText || probs.some(p => p.includes(expectText)));
      actual = probs.length ? probs.join("；").slice(0, 300) : "沒有報錯（檢查放過了錯誤）";
    } catch (e) { ok = false; actual = `案例無法建立：${e.message}`; }
    add(id, "檢查程式自我驗證", `${page}｜${desc}`, `必要連結報錯${expectText ? `（含「${expectText}」）` : ""}`, actual, ok);
  };
  linkCase("LINK-MUT-01", "刪除桌面與行動導覽的 FAQ 專區入口", "notes/index.html", h => h.split('href="../faq/"').join('href="../videos/"'), "FAQ 專區入口");
  linkCase("LINK-MUT-02", "只刪桌面導覽的 FAQ 專區入口", "notes/index.html", h => h.replace('<a href="../faq/" class="hover:text-ink transition">常見問題</a>', ""), "桌面導覽");
  linkCase("LINK-MUT-03", "只刪行動選單的 FAQ 專區入口", "notes/index.html", h => h.replace('<a href="../faq/" class="menu-link', '<a href="../videos/" class="menu-link'), "行動選單");
  linkCase("LINK-MUT-04", "FAQ 入口改指首頁 #faq", "notes/index.html", h => h.split('href="../faq/"').join('href="../#faq"'), "FAQ 專區入口");
  linkCase("LINK-MUT-05", "FAQ 入口改指錯頁（/notes/）", "notes/index.html", h => h.split('href="../faq/"').join('href="../notes/"'), "FAQ 專區入口");
  linkCase("LINK-MUT-06", "FAQ 專區指向新青安文章的錨點不存在", "faq/index.html", h => h.split('qingan-3-0-thresholds.html#faq-3').join('qingan-3-0-thresholds.html#faq-99'), "");
  /* 首頁主導覽（2026/12/25b 改連 /faq/） */
  linkCase("LINK-MUT-10", "首頁：只刪桌面導覽的 FAQ 專區入口", "index.html", h => h.replace('<a href="faq/" class="hover:text-ink transition">常見問題</a>', ""), "桌面導覽");
  linkCase("LINK-MUT-11", "首頁：只刪行動選單的 FAQ 專區入口", "index.html", h => h.replace('<a href="faq/" class="menu-link', '<a href="videos/" class="menu-link'), "行動選單");
  linkCase("LINK-MUT-12", "首頁：主導覽改回首頁 #faq", "index.html", h => h.split('<a href="faq/" ').join('<a href="#faq" '), "FAQ 專區入口");
  linkCase("LINK-MUT-13", "首頁：主導覽改指錯頁（notes/）", "index.html", h => h.split('<a href="faq/" ').join('<a href="notes/" '), "FAQ 專區入口");
  { /* 各種網址寫法都要能正確解析成 faq/index.html */
    const forms = ["../faq/", "/faq/", "https://k7.com.tw/faq/", "//k7.com.tw/faq/", "../faq/index.html", "../faq/?utm=x", "https://k7.com.tw/faq/?a=1#top"];
    const bad = forms.filter(f => {
      const html = NOTES.split('href="../faq/"').join(`href="${f.replace("#top", "")}"`);
      return checkRequiredLinks(root, "notes/index.html", html).some(r => r.problems.length);
    });
    add("LINK-MUT-07", "檢查程式自我驗證", "notes/index.html｜FAQ 入口用 7 種寫法（相對、根目錄、同網域絕對、// 開頭、index.html、查詢參數、查詢＋片段）",
      "全部判定為正確入口", bad.length ? `誤判：${bad.join("、")}` : "7 種全部正確", !bad.length);
  }
  { /* 目的檔或錨點不存在：在暫存資料夾放最少的檔案（不動網站資料夾），檢查完就刪除 */
    const tmp = mkdtempSync(path.join(os.tmpdir(), "linkmut-"));
    try {
      mkdirSync(path.join(tmp, "tests"), { recursive: true }); copyFileSync(path.join(root, "tests/required-links.json"), path.join(tmp, "tests/required-links.json"));
      for (const f of ["notes/index.html", "notes/qingan-3-0-thresholds.html", "faq/index.html", "index.html"]) { mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true }); copyFileSync(path.join(root, f), path.join(tmp, f)); }
      rmSync(path.join(tmp, "faq/index.html"));
      const p1 = checkRequiredLinks(tmp, "notes/index.html", NOTES).flatMap(r => r.problems);
      add("LINK-MUT-08", "檢查程式自我驗證", "notes/index.html｜FAQ 專區目的檔不存在（暫存副本）", "報錯「目的檔不存在」", p1.join("；") || "沒有報錯", p1.some(x => x.includes("目的檔不存在")));
      copyFileSync(path.join(root, "faq/index.html"), path.join(tmp, "faq/index.html"));
      writeFileSync(path.join(tmp, "notes/qingan-3-0-thresholds.html"), read("notes/qingan-3-0-thresholds.html").replace('id="faq-3"', 'id="faq-x"'));
      const p2 = checkRequiredLinks(tmp, "faq/index.html", FAQ).flatMap(r => r.problems);
      /* 首頁原 FAQ 區塊錨點被刪掉（頁尾仍連 #faq）：錨點是從目的檔讀的，所以要寫進暫存副本 */
      const homeMut = read("index.html").replace(/\sid="faq"/, "");
      writeFileSync(path.join(tmp, "index.html"), homeMut);
      for (const f of ["tools/index.html", "tools/qingan/index.html", "tools/mortgage/index.html", "tools/property-tax/index.html", "tools/school-zone/index.html"]) { mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true }); copyFileSync(path.join(root, f), path.join(tmp, f)); }
      const p3 = checkRequiredLinks(tmp, "index.html", homeMut).flatMap(r => r.problems);
      add("LINK-MUT-14", "檢查程式自我驗證", "index.html｜首頁原 FAQ 區塊錨點 #faq 被刪除（暫存副本）", "報錯「錨點 #faq 不存在」", p3.join("；") || "沒有報錯", p3.some(x => x.includes("錨點 #faq 不存在")));
      add("LINK-MUT-09", "檢查程式自我驗證", "faq/index.html｜連到文章 #faq-3，但文章裡的錨點不存在（暫存副本）", "報錯「錨點 #faq-3 不存在」", p2.join("；") || "沒有報錯", p2.some(x => x.includes("錨點 #faq-3 不存在")));
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  { const res = checkRequiredLinks(root, "notes/index.html", NOTES); const probs = res.flatMap(r => r.problems);
    add("LINK-MUT-00", "檢查程式自我驗證", "notes/index.html 現行頁面", "必要連結（含 FAQ 專區入口）全部通過", probs.length ? probs.join("；") : "全部通過", !probs.length); }
  return results;
}
