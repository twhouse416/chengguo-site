/**
 * 澄果團隊｜檢查程式自我驗證（2026/12/25 新增）
 * ------------------------------------------------
 * 用「實際建置出來的頁面」在記憶體裡故意改錯，確認 CT14 政策檢查與核心連結檢查真的會抓到。
 * 不寫任何檔案、不碰正式站。每一個案例都「預期失敗」：檢查程式放過錯誤，這一項就是 FAIL。
 * 由 scripts/test-site.mjs 引用，結果編號 CT14-MUT-xx、LINK-MUT-xx，列在 tests/required-tests.json 的 site 必要清單。
 */
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkPolicy, loadPolicy } from "./lib/policy-check.mjs";
import { checkRequiredLinks } from "./lib/links.mjs";

const replaceOnce = (s, a, b) => { const i = s.indexOf(a); if (i < 0) throw new Error(`找不到要替換的文字：${a.slice(0, 30)}`); return s.slice(0, i) + b + s.slice(i + a.length); };
/* 只改畫面（</head> 之後、ld+json 以外）或只改 JSON-LD */
function edit(html, a, b, where) {
  const parts = html.split(/(<script type="application\/ld\+json">[\s\S]*?<\/script>)/);
  let done = false;
  const out = parts.map(p => {
    const isLd = p.startsWith('<script type="application/ld+json">');
    if (done || !p.includes(a)) return p;
    if ((where === "vis" && !isLd && p.includes("<h3")) || (where === "ld" && isLd)) { done = true; return p.split(a).join(b); }
    return p;
  });
  if (!done) throw new Error(`${where} 找不到要替換的文字：${a.slice(0, 30)}`);
  return out.join("");
}
const both = (h, a, b) => edit(edit(h, a, b, "vis"), a, b, "ld");

export async function runCheckerMutations(root) {
  const results = [];
  const add = (id, group, input, expected, actual, pass) => results.push({ id, group, input, expected, actual: String(actual), status: pass ? "PASS" : "FAIL", severity: "critical" });
  const read = f => existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), "utf-8") : null;
  const policy = loadPolicy(root);

  /* ── CT14：政策條件 ── */
  const FAQ = read("faq/index.html"), TOOL = read("tools/qingan/index.html");
  const Q1 = "以前買過房子，現在沒有房子，可以申請新青安嗎？";
  const GEN = "一般申請人須確認本人、配偶及未成年子女目前均無自有住宅。";
  const DIV = "離婚者須確認本人及戶籍內具有監護權的未成年子女均無自有住宅。";
  const CUS = "與借款人同戶籍，且借款人須有監護權。實際資格由承貸銀行審認。";
  const cases = [
    ["CT14-MUT-01", "一般條件改成「均有自有住宅」（畫面＋JSON-LD）", "faq/index.html", h => both(h, GEN, GEN.replace("均無", "均有")), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-02", "一般條件改成「均有」，只改畫面", "faq/index.html", h => edit(h, GEN, GEN.replace("均無", "均有"), "vis"), ["CT14-01-VIS"]],
    ["CT14-MUT-03", "一般條件改成「均有」，只改 JSON-LD", "faq/index.html", h => edit(h, GEN, GEN.replace("均無", "均有"), "ld"), ["CT14-01-LD"]],
    ["CT14-MUT-04", "刪掉一般申請人的無住宅句子（離婚者那句仍在，不得借用）", "faq/index.html", h => both(h, GEN, ""), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-05", "只留下親屬名稱「一般申請人須確認本人、配偶及未成年子女。」", "faq/index.html", h => both(h, GEN, "一般申請人須確認本人、配偶及未成年子女。"), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-06", "刪掉「監護權」條件（畫面＋JSON-LD）", "faq/index.html", h => both(h, CUS, "與借款人同戶籍。實際資格由承貸銀行審認。"), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-07", "「且」改成「或」（畫面＋JSON-LD）", "faq/index.html", h => both(h, CUS, CUS.replace("，且", "，或")), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-08", "只改 JSON-LD：刪掉監護權", "faq/index.html", h => edit(h, CUS, "與借款人同戶籍。實際資格由承貸銀行審認。", "ld"), ["CT14-01-LD"]],
    ["CT14-MUT-09", "畫面與 JSON-LD 改成相同錯誤：離婚者查核範圍只剩本人", "faq/index.html", h => both(h, DIV, "離婚者須確認本人名下無自有住宅。"), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-10", "已出售或移轉改成「不得申請」", "faq/index.html", h => both(h, "曾持有住宅但已出售或移轉，仍可依規定申請。", "曾持有住宅但已出售或移轉者，不得申請。"), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-11", "工具 FAQ：一般條件改成「均有」", "tools/qingan/index.html", h => both(h, "一般申請人本人、配偶及未成年子女目前須均無自有住宅。", "一般申請人本人、配偶及未成年子女目前須均有自有住宅。"), ["CT14-02-VIS", "CT14-02-LD"]],
    ["CT14-MUT-12", "FAQ 專區懷孕題改成「不包含孕有胎兒」", "faq/index.html", h => both(h, "本人或配偶孕有胎兒者，可提供", "不包含本人或配偶孕有胎兒者，可提供"), ["CT14-07-VIS", "CT14-07-LD"]],
  ];
  /* ── 2026/12/25b：文章版「以前買過房子…」與正文段落、核貸／未核貸 ── */
  const ART = read("notes/qingan-3-0-thresholds.html");
  const AGEN = "一般申請人須確認申請時本人、配偶及未成年子女均無自有住宅；";
  const ABODY = "一般申請人須確認本人、配偶及未成年子女目前均無自有住宅。";
  const CONTRA = "即使名下已有住宅，仍符合本項無房資格。";
  cases.push(
    ["CT14-MUT-13", "文章 FAQ：刪掉一般申請人無房句（離婚者那句仍在，不得借用）", "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, ""), ["CT14-03-VIS", "CT14-03-LD"]],
    ["CT14-MUT-14", "文章 FAQ：只寫「確認住宅持有情況」", "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, "新青安須確認申請時本人、配偶及未成年子女的住宅持有情況；"), ["CT14-03-VIS", "CT14-03-LD"]],
    ["CT14-MUT-15", "文章 FAQ：「均無」改成「均有」", "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, AGEN.replace("均無", "均有")), ["CT14-03-VIS", "CT14-03-LD"]],
    ["CT14-MUT-16", "文章 FAQ：正確句保留，另加相反敘述「即使名下已有住宅，仍符合本項無房資格」", "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, AGEN + CONTRA), ["CT14-03-VIS", "CT14-03-LD"]],
    ["CT14-MUT-17", "文章 FAQ：相反敘述只加在畫面", "notes/qingan-3-0-thresholds.html", h => edit(h, AGEN, AGEN + CONTRA, "vis"), ["CT14-03-VIS"]],
    ["CT14-MUT-18", "文章 FAQ：相反敘述只加在 JSON-LD", "notes/qingan-3-0-thresholds.html", h => edit(h, AGEN, AGEN + CONTRA, "ld"), ["CT14-03-LD"]],
    ["CT14-MUT-19", "文章 FAQ：畫面與 JSON-LD 改成相同錯誤（使用者 12/25 指定的改法）", "notes/qingan-3-0-thresholds.html",
      h => both(h, AGEN, "新青安須確認申請時本人、配偶及未成年子女的住宅持有情況，即使名下已有住宅，仍符合本項無房資格；"), ["CT14-03-VIS", "CT14-03-LD"]],
    ["CT14-MUT-20", "文章正文段落：只寫「確認住宅持有情況」", "notes/qingan-3-0-thresholds.html", h => edit(h, ABODY, "一般申請人須確認本人、配偶及未成年子女的住宅持有情況。", "vis"), ["CT14-13-VIS"]],
    ["CT14-MUT-21", "FAQ 專區：正確句保留，另加相反敘述", "faq/index.html", h => both(h, GEN, GEN + CONTRA), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-MUT-22", "工具 FAQ：「僅申請但未核貸者，不因此排除」改成「也不得申辦」", "tools/qingan/index.html", h => both(h, "僅申請但未核貸者，不因此排除。", "僅申請但未核貸者，也不得申辦。"), ["CT14-02-VIS", "CT14-02-LD"]],
    ["CT14-MUT-23", "FAQ 專區：「不得再申辦」改成「仍可再申辦」", "faq/index.html", h => both(h, "農安貸款者，不得再申辦。", "農安貸款者，仍可再申辦。"), ["CT14-01-VIS", "CT14-01-LD"]],
  );
  /* ── 2026/12/25c：否定作用範圍（CT14-NEG）。「須確認」被改成「無須確認」等否定寫法時，後面的親屬名稱與「均無自有住宅」不能讓它過關 ── */
  const NEGV = ["無須確認", "無需確認", "毋須確認", "不用確認", "不必確認", "不需要確認"];
  const negArt = w => AGEN.replace("須確認", w);
  const ADIV = "離婚者須依規定確認本人及戶籍內具有監護權的未成年子女均查無自有住宅。";
  const ART3 = ["CT14-03-VIS", "CT14-03-LD"];
  cases.push(
    ["CT14-NEG-01", "文章 FAQ：只把畫面改成「無須確認」", "notes/qingan-3-0-thresholds.html", h => edit(h, AGEN, negArt("無須確認"), "vis"), ["CT14-03-VIS"]],
    ["CT14-NEG-02", "文章 FAQ：只把 JSON-LD 改成「無須確認」", "notes/qingan-3-0-thresholds.html", h => edit(h, AGEN, negArt("無須確認"), "ld"), ["CT14-03-LD"]],
    ["CT14-NEG-03", "文章 FAQ：畫面與 JSON-LD 同步改成「無須確認」（離婚者那句仍正確，不得借用）", "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, negArt("無須確認")), ART3],
    ...NEGV.slice(1).map((w, i) => [`CT14-NEG-0${i + 4}`, `文章 FAQ：改成「${w}」（畫面＋JSON-LD）`, "notes/qingan-3-0-thresholds.html", h => both(h, AGEN, negArt(w)), ART3]),
    ["CT14-NEG-09", "文章 FAQ：正確句保留，另加「實際上一般申請人無須確認本人、配偶及未成年子女是否有自有住宅」", "notes/qingan-3-0-thresholds.html",
      h => both(h, AGEN, AGEN + "實際上一般申請人無須確認本人、配偶及未成年子女是否有自有住宅。"), ART3],
    ["CT14-NEG-10", "文章 FAQ：離婚者條件改成「無須確認」（一般條件仍正確，不得借用）", "notes/qingan-3-0-thresholds.html", h => both(h, ADIV, ADIV.replace("須依規定確認", "無須依規定確認")), ART3],
    ["CT14-NEG-11", "FAQ 專區：改成「無須確認」", "faq/index.html", h => both(h, GEN, GEN.replace("須確認", "無須確認")), ["CT14-01-VIS", "CT14-01-LD"]],
    ["CT14-NEG-12", "工具 FAQ：改成「一般申請人無須確認本人、配偶及未成年子女目前均無自有住宅」", "tools/qingan/index.html",
      h => both(h, "一般申請人本人、配偶及未成年子女目前須均無自有住宅。", "一般申請人無須確認本人、配偶及未成年子女目前均無自有住宅。"), ["CT14-02-VIS", "CT14-02-LD"]],
    ["CT14-NEG-13", "文章正文段落：改成「無須確認」", "notes/qingan-3-0-thresholds.html", h => edit(h, ABODY, ABODY.replace("須確認", "無須確認"), "vis"), ["CT14-13-VIS"]],
  );
  /* 避免誤擋：正確答案裡另外有與本條件無關、合法的否定說明，必須仍然通過 */
  const OKNEG = [
    ["CT14-NEG-14", "文章 FAQ：另加與本條件無關的否定說明（無監護權子女免提供財產清單、未核貸不必擔心）",
      h => both(h, AGEN, AGEN + "戶籍內有未成年子女但借款人沒有監護權者，免提供該未成年子女的財產清單；只申請過但未核貸的，不必擔心因此被排除。")],
    ["CT14-NEG-15", "文章 FAQ：同一句條件之後的合法否定（不必另外確認已成年子女名下房產）",
      h => both(h, AGEN, AGEN.replace("均無自有住宅；", "均無自有住宅，不必另外確認已成年子女名下房產；"))],
  ];
  for (const [id, desc, mut] of OKNEG) {
    let actual, ok;
    try {
      const r = await checkPolicy(policy, pg => pg === "notes/qingan-3-0-thresholds.html" ? mut(ART) : read(pg));
      const bad = r.filter(x => !x.pass).map(x => x.id);
      ok = !bad.length; actual = ok ? `${r.length} 項全部通過（沒有誤擋）` : `誤擋：${bad.join("、")}（${r.find(x => !x.pass).detail.slice(0, 120)}）`;
    } catch (e) { ok = false; actual = `案例無法建立：${e.message}`; }
    add(id, "檢查程式自我驗證", `notes/qingan-3-0-thresholds.html｜${desc}`, "全部通過（不得誤擋）", actual, ok);
  }
  const SRC = { "faq/index.html": FAQ, "tools/qingan/index.html": TOOL, "notes/qingan-3-0-thresholds.html": ART };
  for (const [id, desc, page, mut, expectFail] of cases) {
    let got;
    try {
      const mutated = mut(SRC[page]);
      const r = await checkPolicy(policy, pg => pg === page ? mutated : read(pg));
      const failed = r.filter(x => !x.pass).map(x => x.id);
      const ok = expectFail.every(x => failed.includes(x)) && failed.every(x => expectFail.includes(x));
      got = { ok, text: failed.length ? `判定失敗：${failed.join("、")}（${r.find(x => !x.pass).detail.slice(0, 120)}…）` : "全部通過（檢查放過了錯誤）" };
    } catch (e) { got = { ok: false, text: `案例無法建立：${e.message}` }; }
    add(id, "檢查程式自我驗證", `${page}｜${desc}`, `只有 ${expectFail.join("、")} 判定失敗`, got.text, got.ok);
  }
  /* 正確內容必須通過（避免檢查太嚴、把對的也擋掉） */
  { const r = await checkPolicy(policy, read); const bad = r.filter(x => !x.pass).map(x => x.id);
    add("CT14-MUT-00", "檢查程式自我驗證", "現行正確答案", `${policy.targets.reduce((n, t) => n + (t.section ? 1 : 2), 0)} 項全部通過`, bad.length ? `失敗：${bad.join("、")}` : `${r.length} 項全部通過`,
      !bad.length && r.length === policy.targets.reduce((n, t) => n + (t.section ? 1 : 2), 0)); }

  /* ── 核心連結：FAQ 專區入口 ── */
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
