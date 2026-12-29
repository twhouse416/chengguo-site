/**
 * 澄果團隊｜建置後全站健檢（靜態檢查，不需要瀏覽器）
 * ------------------------------------------------
 * 用法：先 node scripts/build-site.js，再 node scripts/test-site.mjs [--json 輸出檔]
 *   有任何 FAIL → 結束代碼 1。WARN 不影響結束代碼。
 *
 * 檢查項目：H1、Title／Description、Canonical（含重複）、OG／Twitter、未預期的 noindex、
 * JSON-LD 解析、FAQPage 與可見內容一致、Article 日期與作者／發布者 ID、BreadcrumbList 順序、
 * 工具總覽 CollectionPage、WebApplication、sitemap 網址存在、llms.txt 連結存在、站內連結與圖片存在、
 * CSS／JS 引用存在、Markdown 未轉換，以及舊錯誤反向搜尋（含上下文白名單）。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPolicy, loadPolicy } from "./lib/policy-check.mjs";
import { resolveHref, targetStatus, pageLinks, checkRequiredLinks } from "./lib/links.mjs";
import { runCheckerMutations } from "./test-checker-mutations.mjs";
import { checkCoreSeo, SEO_LABELS } from "./lib/seo-core.mjs";
import { runPublishDecisionTests, runPublishMatrixSummary, runModePrecheckTests } from "./test-publish-decision.mjs";
import { runSeoRuleTests } from "./test-seo-rules.mjs";
import { indexDirectives } from "./lib/seo-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://k7.com.tw/";
const ORG_ID = "https://k7.com.tw/#organization";
/* 刻意不收錄的頁面（noindex 是預期的） */
/* CGSYS／listing 是同仁專用的人工維護頁；舊網址轉址頁（meta refresh）本來就該 noindex */
const NOINDEX_OK = [/^admin\//, /^404\.html$/, /^notes\/article\.html$/, /^buyer-intake\//, /^CGSYS\//, /^listing\//];
const SKIP_DIRS = /^(node_modules|\.git|\.github|admin|assets|data|scripts|config|src|lib|reports)$/;

/* 嚴重度（2026/12/18 建置防護）：
   critical ＝ 會讓使用者看到錯的政策或計算、或主要頁面消失 → 擋下部署
   warning  ＝ SEO 細節、格式、非必要項目 → 只記錄，不擋部署 */
const CRITICAL_IDS = new Set(["SITE-ld", "SITE-faq", "SITE-assets", "SITE-keypages", "SITE-calcembed", "SITE-toolshub", "SITE-webapp",
  ...Array.from({ length: 17 }, (_, i) => `OLD${String(i + 1).padStart(2, "0")}`)]);
/* 2026/12/22：新青安政策答案（CT14-xx）與核心入口必要連結（LINK-CORE-xx）一律是重大錯誤 */
const CRITICAL = { has: id => CRITICAL_IDS.has(id) || /^CT14-\d+-(VIS|LD)$/.test(id) || /^LINK-(CORE|FAQ)-/.test(id) || /^(CT14|LINK)-MUT-/.test(id) || /^CT14-(NEG|SC|FIX|LOC|INT|OWN)-/.test(id) || /^(SEO-CORE|SEO-MUT|SEO-EQ|PUB|MODE)-/.test(id) };

export async function runSiteChecksAsync() {
  const out = runSiteChecks();
  /* 主要頁面不能因為建置錯誤而消失：每篇已發布文章、FAQ 專區、首頁、文章列表、4 個工具頁 */
  const { webSlug } = await import(new URL("./build-articles.js", import.meta.url).href);
  const { articles = [] } = JSON.parse(readFileSync(path.join(ROOT, "data/articles.json"), "utf-8"));
  const need = ["index.html", "notes/index.html", "faq/index.html", "tools/index.html",
    ...["mortgage", "qingan", "property-tax", "school-zone"].map(s => `tools/${s}/index.html`),
    ...articles.filter(a => !a.draft).map(a => `notes/${webSlug(a.slug)}.html`)];
  const miss = need.filter(f => !existsSync(path.join(ROOT, f)));
  const faqHtml = existsSync(path.join(ROOT, "faq/index.html")) ? readFileSync(path.join(ROOT, "faq/index.html"), "utf-8") : "";
  const faqN = (faqHtml.match(/"@type":"Question"/g) || []).length;
  out.results.push(mk("SITE-keypages", "建置後健檢", "全站", `${need.length} 個主要頁面都存在、FAQ 專區有問答`,
    miss.length ? `缺 ${miss.length} 頁：${miss.slice(0, 5).join("、")}` : `全部存在；FAQ 專區 ${faqN} 題`, !miss.length && faqN > 0));
  /* 工具頁裡要真的有這次的計算程式（建置時預編譯後內嵌），否則代表建置沒有吃到最新的計算檔 */
  const emb = [["qingan", "evaluateQingan"], ["property-tax", "computeTax"], ["mortgage", "validateMortgage"]]
    .map(([t, fn]) => [t, existsSync(path.join(ROOT, `tools/${t}/index.html`)) && readFileSync(path.join(ROOT, `tools/${t}/index.html`), "utf-8").includes(fn)]);
  out.results.push(mk("SITE-calcembed", "建置後健檢", "tools/*/", "三個試算工具頁都內嵌了最新的計算程式",
    emb.map(([t, ok]) => `${t}${ok ? "✓" : "✗"}`).join(" "), emb.every(([, ok]) => ok)));

  /* CT14（2026/12/22）：依「網址＋題目」鎖定答案，畫面與 JSON-LD 分開用政策條件表核對 */
  const pol = await checkPolicy(loadPolicy(ROOT), pg => existsSync(path.join(ROOT, pg)) ? readFileSync(path.join(ROOT, pg), "utf-8") : null);
  for (const r of pol) out.results.push({ ...mk(r.id, "文章及FAQ", r.page, `「${r.question}」${r.kind}符合政策條件表`, r.detail, r.pass), input: `${r.page}｜${r.question}｜${r.kind}`, ...(r.category ? { category: r.category } : {}) });

  out.results.push(...coreLinkChecks());
  /* 檢查程式自我驗證（2026/12/25）：在記憶體裡把頁面改錯，確認上面兩種檢查真的會擋 */
  out.results.push(...(await runCheckerMutations(ROOT)));

  /* 2026/12/26b：核心頁面 SEO／GEO 必要檢查（SEO-CORE-xx，重大錯誤）與它的自我驗證（SEO-MUT-xx，在記憶體裡改壞） */
  { const { coreFiles } = await import(new URL("./lib/fingerprint.mjs", import.meta.url).href);
    const { files: cf, notes } = coreFiles(ROOT);
    const core = [...cf, ...notes.map(s => `notes/${webSlug(s)}.html`)].filter(f => !f.endsWith(".css"));
    const rd = f => existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), "utf-8") : null;
    const iss = checkCoreSeo(core, rd);
    const ids = { META: "SEO-CORE-01", CANONICAL: "SEO-CORE-02", INDEX: "SEO-CORE-03", ROBOTS: "SEO-CORE-04", SITEMAP: "SEO-CORE-05", LD: "SEO-CORE-06" };
    for (const [k, id] of Object.entries(ids))
      out.results.push({ ...mk(id, "核心頁面SEO", `${core.length} 個核心頁面＋robots.txt＋sitemap.xml`, SEO_LABELS[k], iss[k].length ? `${iss[k].length} 項：${iss[k].slice(0, 5).join("；")}` : "0 項", !iss[k].length), input: `${core.length} 個核心頁面` });
    const FAQ = "faq/index.html", ART = "notes/qingan-3-0-thresholds.html", TOOL = "tools/qingan/index.html";
    const MUT = [
      ["SEO-MUT-01", "FAQ 專區被加上 noindex", "INDEX", { [FAQ]: h => h.replace("</head>", '<meta name="robots" content="noindex"></head>') }],
      ["SEO-MUT-02", "新青安文章 canonical 指到別頁", "CANONICAL", { [ART]: h => h.replace(/(<link rel="canonical" href=")[^"]*"/, '$1https://k7.com.tw/notes/"') }],
      ["SEO-MUT-03", "新青安文章 canonical 指到其他網站", "CANONICAL", { [ART]: h => h.replace(/(<link rel="canonical" href=")[^"]*"/, '$1https://twhouse416.github.io/chengguo-site/notes/qingan-3-0-thresholds.html"') }],
      ["SEO-MUT-04", "og:url 與 canonical 不同", "CANONICAL", { [TOOL]: h => h.replace(/(property="og:url" content=")[^"]*"/, '$1https://k7.com.tw/tools/"') }],
      ["SEO-MUT-05", "robots.txt 封鎖 /notes/", "ROBOTS", { "robots.txt": t => t.replace("Disallow: /admin/", "Disallow: /admin/\nDisallow: /notes/") }],
      ["SEO-MUT-06", "robots.txt 全站封鎖（Allow 改成 Disallow: /）", "ROBOTS", { "robots.txt": t => t.replace("Allow: /", "Disallow: /") }],
      ["SEO-MUT-07", "AI 搜尋引擎群組（OAI-SearchBot）封鎖 /faq/", "ROBOTS", { "robots.txt": t => t.replace("User-agent: OAI-SearchBot\nAllow: /", "User-agent: OAI-SearchBot\nAllow: /\nDisallow: /faq/") }],
      ["SEO-MUT-08", "robots.txt 少了 Sitemap 宣告", "ROBOTS", { "robots.txt": t => t.replace(/^Sitemap:.*$/m, "") }],
      ["SEO-MUT-09", "sitemap.xml 少了 FAQ 專區", "SITEMAP", { "sitemap.xml": t => t.replace(/<url>\s*<loc>https:\/\/k7\.com\.tw\/faq\/<\/loc>[\s\S]*?<\/url>/, "") }],
      ["SEO-MUT-10", "工具頁沒有 Title", "META", { [TOOL]: h => h.replace(/<title>[^<]*<\/title>/, "<title></title>") }],
      ["SEO-MUT-11", "文章多一個 H1", "META", { [ART]: h => h.replace("</h1>", "</h1><h1>重複</h1>") }],
      ["SEO-MUT-12", "文章 JSON-LD 壞掉", "LD", { [ART]: h => h.replace('<script type="application/ld+json">{', '<script type="application/ld+json">{,') }],
      ["SEO-MUT-13", "首頁沒有 Meta Description", "META", { "index.html": h => h.replace(/<meta name="description" content="[^"]*"[^>]*>/, "") }],
      /* 2026/12/26c：回報的兩個漏判與等效寫法，用實際頁面在記憶體裡改 */
      ["SEO-MUT-14", "robots.txt 改成 Disallow: /*（萬用封鎖）", "ROBOTS", { "robots.txt": t => t.replace("Allow: /", "Disallow: /*") }],
      ["SEO-MUT-15", "FAQ 專區加上 Googlebot 專用 noindex", "INDEX", { [FAQ]: h => h.replace("</head>", '<meta name="googlebot" content="noindex"></head>') }],
      ["SEO-MUT-16", "新青安文章加上屬性對調、單引號、大寫的 noindex", "INDEX", { [ART]: h => h.replace("</head>", "<META CONTENT='NONE' NAME='Robots'></head>") }],
      ["SEO-MUT-17", "robots.txt 封鎖 /notes/*.html$", "ROBOTS", { "robots.txt": t => t.replace("Disallow: /admin/", "Disallow: /admin/\nDisallow: /notes/*.html$") }],
      /* 2026/12/26d：回報的四個案例，用實際頁面副本在記憶體裡改 */
      ["SEO-MUT-19", "robots.txt 末尾加上 Googlebot＋Sitemap＋GPTBot＋Disallow: /（Sitemap 夾在 user-agent 之間）", "ROBOTS", { "robots.txt": t => t + "\nUser-agent: Googlebot\nSitemap: https://k7.com.tw/sitemap.xml\nUser-agent: GPTBot\nDisallow: /\n" }],
      ["SEO-MUT-20", "robots.txt 末尾加上 User-agent: Googlebot*＋Disallow: /", "ROBOTS", { "robots.txt": t => t + "\nUser-agent: Googlebot*\nDisallow: /\nSitemap: https://k7.com.tw/sitemap.xml\n" }],
      ["SEO-MUT-21", "FAQ 專區 body 裡加上 Googlebot noindex", "INDEX", { [FAQ]: h => h.replace("</body>", '<meta name="googlebot" content="noindex"></body>') }],
      ["SEO-MUT-22", "FAQ 專區註解裡有 noindex、body 裡也有真正的 robots noindex", "INDEX", { [FAQ]: h => h.replace("</head>", '<!-- <meta name="robots" content="noindex"> --></head>').replace("</body>", '<meta name="robots" content="noindex"></body>') }],
      /* 2026/12/26e：回報的三項與其相鄰情境（有效的限制要抓到） */
      ["SEO-MUT-26", "FAQ 專區 body：<!-- harmless --!> 之後放有效 Googlebot noindex", "INDEX", { [FAQ]: h => h.replace("</body>", '<!-- harmless --!><meta name="googlebot" content="noindex"></body>') }],
      ["SEO-MUT-27", "FAQ 專區 body：script 裡有 </scripture>，script 結束後放有效 noindex", "INDEX", { [FAQ]: h => h.replace("</body>", '<script>var s="</scripture>";</script><meta name="robots" content="noindex"></body>') }],
      ["SEO-MUT-28", "FAQ 專區 body：template 內註解有 </template>，template 結束後放有效 noindex", "INDEX", { [FAQ]: h => h.replace("</body>", '<template><!-- </template> --><p>x</p></template><meta name="robots" content="noindex"></body>') }],
    ];
    for (const [id, desc, key, mods] of MUT) {
      let actual, ok;
      try {
        const changed = {}; for (const [f, fn] of Object.entries(mods)) { const before = rd(f); const after = fn(before); if (after === before) throw new Error(`無法在 ${f} 製造這個情境`); changed[f] = after; }
        const r = checkCoreSeo(core, f => f in changed ? changed[f] : rd(f));
        const others = Object.keys(r).filter(k => k !== key && r[k].length);
        ok = r[key].length > 0 && !others.length;
        actual = r[key].length ? `${SEO_LABELS[key]}：${r[key].slice(0, 2).join("；")}${others.length ? `（另外也報 ${others.join("、")}）` : ""}` : "沒有報錯（放過了錯誤）";
      } catch (e) { ok = false; actual = `案例無法建立（不算驗證成功）：${e.message}`; }
      out.results.push({ ...mk(id, "檢查程式自我驗證", "記憶體內修改", `只有「${SEO_LABELS[key]}」報錯`, actual, ok), input: desc });
    }
  }
  { /* SEO-MUT-18：HTTP X-Robots-Tag（模擬正式站回應標頭；靜態建置本身沒有標頭） */
    const { coreFiles } = await import(new URL("./lib/fingerprint.mjs", import.meta.url).href);
    const { files: cf, notes } = coreFiles(ROOT);
    const core = [...cf, ...notes.map(s => `notes/${webSlug(s)}.html`)].filter(f => !f.endsWith(".css"));
    const rd = f => existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), "utf-8") : null;
    const r = checkCoreSeo(core, rd, f => f === "faq/index.html" ? { "X-Robots-Tag": "googlebot: noindex" } : {});
    const c = checkCoreSeo(core, rd, () => ({ "X-Robots-Tag": "max-snippet:-1" }));
    const ok = r.INDEX.length === 1 && /faq\/index\.html：Googlebot noindex/.test(r.INDEX[0]) && !c.INDEX.length;
    out.results.push({ ...mk("SEO-MUT-18", "檢查程式自我驗證", "模擬回應標頭", "FAQ 專區 X-Robots-Tag: googlebot: noindex 被抓到；控制組（max-snippet）不誤報", `${r.INDEX.join("；") || "沒有報錯"}｜控制組：${c.INDEX.length ? c.INDEX.join("；") : "0 項"}`, ok), input: "X-Robots-Tag" });
  }
  { /* SEO-MUT-23～25、29～31（控制組，不得誤擋）：註解、script 字串、跳脫範例裡的 noindex 都不是有效指令 */
    const { coreFiles } = await import(new URL("./lib/fingerprint.mjs", import.meta.url).href);
    const { files: cf, notes } = coreFiles(ROOT);
    const core = [...cf, ...notes.map(s => `notes/${webSlug(s)}.html`)].filter(f => !f.endsWith(".css"));
    const rd = f => existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), "utf-8") : null;
    const FAQP = "faq/index.html";
    for (const [id, desc, mut] of [
      ["SEO-MUT-23", "FAQ 專區 head 加上註解 <!-- <meta name=\"googlebot\" content=\"noindex\"> -->（回報的誤擋）", h => h.replace("</head>", '<!-- <meta name="googlebot" content="noindex"> --></head>')],
      ["SEO-MUT-24", "FAQ 專區 body 加上 script 字串 '<meta name=\"robots\" content=\"noindex\">'", h => h.replace("</body>", `<script>var x='<meta name="robots" content="noindex">';</script></body>`)],
      ["SEO-MUT-25", "FAQ 專區 body 加上跳脫顯示的範例 &lt;meta name=\"robots\" content=\"noindex\"&gt;", h => h.replace("</body>", '<pre>&lt;meta name="robots" content="noindex"&gt;</pre></body>')],
      /* 2026/12/26e：回報的三項誤擋情境（不生效的文字不得誤擋） */
      ["SEO-MUT-29", "FAQ 專區 body：<!-- <meta …noindex> --!>（註解以 --!> 結束）", h => h.replace("</body>", '<!-- <meta name="googlebot" content="noindex"> --!></body>')],
      ["SEO-MUT-30", "FAQ 專區 body：script 字串裡 </scripture> 之後的假 meta", h => h.replace("</body>", `<script>var s="</scripture><meta name='robots' content='noindex'>";</script></body>`)],
      ["SEO-MUT-31", "FAQ 專區 body：template 內註解有 </template>，假 meta 仍在 template 內", h => h.replace("</body>", '<template><!-- </template> --><meta name="robots" content="noindex"></template></body>')],
    ]) {
      let actual, ok;
      try { const before = rd(FAQP), after = mut(before); if (after === before) throw new Error("無法製造這個情境");
        const r = checkCoreSeo(core, f => f === FAQP ? after : rd(f)); const bad = Object.entries(r).filter(([k, v]) => k !== "notes" && v.length);
        ok = !bad.length; actual = bad.length ? `誤擋：${bad.map(([k, v]) => `${k} ${v[0]}`).join("；")}` : "沒有報錯（正確：這些不是有效的 meta 元素）"; }
      catch (e) { ok = false; actual = `案例無法建立（不算驗證成功）：${e.message}`; }
      out.results.push({ ...mk(id, "檢查程式自我驗證", "記憶體內修改", "核心 SEO 檢查全部通過（不得誤擋）", actual, ok), input: desc });
    }
  }
  /* 2026/12/26b：發布判定（PUB-xx）——比對失敗即停止、人工途徑只認明確的手動執行 */
  for (const r of await runPublishDecisionTests()) out.results.push({ ...r, severity: "critical" });
  /* 2026/12/26c：發布判定交叉矩陣（PUB-MATRIX-A～D）、推送前人工參數檢查（MODE-xx）、SEO 等效寫法（SEO-EQ-xx） */
  { const { results } = await runPublishMatrixSummary(); out.results.push(...results); }
  out.results.push(...(await runModePrecheckTests()));
  out.results.push(...runSeoRuleTests(ROOT));
  return out;
}

/* 核心入口必要連結（2026/12/22）：tests/required-links.json 列出的連結必須存在、指向正確、目的檔與錨點存在 → 重大錯誤。
   同一批核心頁面上的其他站內連結（含 https://k7.com.tw/ 開頭的絕對網址）失效 → 警告。 */
export function coreLinkChecks(root = ROOT) {
  const cfg = JSON.parse(readFileSync(path.join(root, "tests/required-links.json"), "utf-8"));
  const res = [];
  let n = 0;
  for (const page of Object.keys(cfg.pages)) {
    n++;
    const id = `LINK-CORE-${String(n).padStart(2, "0")}`;
    if (!existsSync(path.join(root, page))) { res.push(mk(id, "核心連結", page, `${page} 存在並含必要連結`, "頁面不存在", false)); continue; }
    const html = readFileSync(path.join(root, page), "utf-8");
    const r = checkRequiredLinks(root, page, html).find(x => x.kind === "required");
    res.push({ ...mk(id, "核心連結", page, `必要連結 ${r.count} 個都存在、目的檔與錨點正確`, r.problems.length ? r.problems.join("；") : `${r.count} 個全部正確`, !r.problems.length), input: page });
    const links = pageLinks(html).map(h => ({ h, t: resolveHref(page, h) })).filter(x => x.t);
    const broken = [...new Set(links.filter(x => targetStatus(root, x.t) !== "ok").map(x => `${x.h}（${targetStatus(root, x.t)}）`))];
    res.push(mk(`LINK-PAGE-${String(n).padStart(2, "0")}`, "核心連結", page, "核心頁面上其他站內連結有效（延伸閱讀，失效只記警告）", broken.length ? broken.slice(0, 5).join("；") : "0 項", !broken.length));
  }
  /* FAQ 專區入口（2026/12/25）：桌面導覽、行動選單分別檢查 */
  let k = 0;
  for (const [page, regions] of Object.entries(cfg.faqHub?.pages || {})) {
    k++;
    const id = `LINK-FAQ-${String(k).padStart(2, "0")}`;
    const html = existsSync(path.join(root, page)) ? readFileSync(path.join(root, page), "utf-8") : null;
    const r = html ? checkRequiredLinks(root, page, html).find(x => x.kind === "faqHub") : { problems: ["頁面不存在"] };
    res.push({ ...mk(id, "核心連結", page, `FAQ 專區入口（${regions.map(x => cfg.faqHub.regions[x].label).join("、")}）都存在且指向 /faq/`,
      r.problems.length ? r.problems.join("；") : "全部正確", !r.problems.length), input: page });
  }
  return res;
}
const mk = (id, group, page, expected, actual, pass) =>
  ({ id, group, page, expected, actual: String(actual), status: pass ? "PASS" : "FAIL", severity: CRITICAL.has(id) ? "critical" : "warning" });

export function runSiteChecks() {
  const results = [];
  const add = (id, group, page, expected, actual, status, note = "") =>
    results.push({ id, group, page, expected, actual: String(actual), status, note, severity: CRITICAL.has(id) ? "critical" : "warning" });
  const files = [];
  const walk = d => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) { if (!SKIP_DIRS.test(f)) walk(p); } else if (f.endsWith(".html") && !/^google[0-9a-f]+\.html$/.test(f)) files.push(p); } };
  walk(ROOT);
  const rel = f => path.relative(ROOT, f).replace(/\\/g, "/");
  const urlOf = f => SITE + rel(f).replace(/index\.html$/, "");
  const strip = s => s.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ");
  const norm = s => s.replace(/\s+/g, "").replace(/[「」『』（）()，,。.、：:；;！!？?—–\-·・"'*]/g, "");
  const localExists = href => {
    let p = href.split("#")[0].split("?")[0];
    if (!p) return true;
    if (p.endsWith("/")) p += "index.html";
    return existsSync(p);
  };

  const issues = { h1: [], title: [], desc: [], canonical: [], og: [], noindex: [], ld: [], faq: [], article: [], crumb: [], links: [], images: [], assets: [], md: [] };
  const canonMap = new Map();
  let faqQ = 0, pages = 0;
  for (const f of files) {
    const h = readFileSync(f, "utf-8"); const r = rel(f); const u = urlOf(f); pages++;
    const noindex = indexDirectives(h).blocking.length > 0;   // 2026/12/26c：與核心檢查同一套解析（含 googlebot、bingbot、none、屬性順序與引號變化）
    const isRedirect = /http-equiv="refresh"/.test(h);
    if (noindex && !isRedirect && !NOINDEX_OK.some(re => re.test(r))) issues.noindex.push(`${u}：未預期的 noindex`);
    if (noindex) continue;
    const h1 = (h.match(/<h1[\s>]/g) || []).length; if (h1 !== 1) issues.h1.push(`${u}：H1 ${h1} 個`);
    if (!/<title>[^<]+<\/title>/.test(h)) issues.title.push(`${u}：缺 title`);
    if (!/<meta name="description" content="[^"]+"/.test(h)) issues.desc.push(`${u}：缺 meta description`);
    const can = (h.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
    if (!can) issues.canonical.push(`${u}：缺 canonical`);
    else { if (!can.startsWith(SITE)) issues.canonical.push(`${u}：canonical 不是 k7.com.tw（${can}）`);
      if (canonMap.has(can)) issues.canonical.push(`${u}：canonical 與 ${canonMap.get(can)} 重複`); else canonMap.set(can, u); }
    for (const k of ["og:title", "og:description", "og:image", "og:url"]) if (!new RegExp(`property="${k}" content="[^"]+"`).test(h)) issues.og.push(`${u}：缺 ${k}`);
    for (const k of ["twitter:card", "twitter:title", "twitter:image"]) if (!new RegExp(`name="${k}" content="[^"]+"`).test(h)) issues.og.push(`${u}：缺 ${k}`);
    const og = (h.match(/property="og:image" content="([^"]*)"/) || [])[1];
    if (og && og.startsWith(SITE) && !existsSync(path.join(ROOT, decodeURIComponent(og.slice(SITE.length))))) issues.og.push(`${u}：og:image 檔案不存在 ${og}`);
    const vis = strip(h.replace(/<head>[\s\S]*?<\/head>/, ""));
    const md = vis.match(/\*\*[^*\s][^*]{0,40}\*\*|\[[^\]]{1,40}\]\((https?:|\.{0,2}\/|[\w-]+\.html)[^)]*\)/);
    if (md) issues.md.push(`${u}：未轉換的 Markdown「${md[0]}」`);
    /* JSON-LD */
    for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      let j; try { j = JSON.parse(m[1]); } catch (e) { issues.ld.push(`${u}：JSON-LD 無法解析（${e.message}）`); continue; }
      for (const n of (Array.isArray(j) ? j : j["@graph"] || [j])) {
        const t = [].concat(n["@type"]);
        if (t.includes("FAQPage")) {
          const nv = norm(vis);
          for (const q of n.mainEntity || []) {
            faqQ++;
            const at = norm(q.acceptedAnswer?.text || "");
            if (!nv.includes(norm(q.name))) issues.faq.push(`${u}：結構化資料的問題不在畫面上「${q.name}」`);
            else if (!nv.includes(at.slice(0, 60)) || !nv.includes(at.slice(-40))) issues.faq.push(`${u}：結構化資料的答案與畫面不一致「${q.name}」`);
          }
          const names = (n.mainEntity || []).map(q => q.name); const dup = names.filter((x, i) => names.indexOf(x) !== i);
          if (dup.length) issues.faq.push(`${u}：同頁 FAQ 重複「${dup[0]}」`);
        }
        if (t.includes("Article")) {
          const dp = n.datePublished, dm = n.dateModified;
          if (!/^\d{4}-\d{2}-\d{2}/.test(dp || "") || !/^\d{4}-\d{2}-\d{2}/.test(dm || "")) issues.article.push(`${u}：Article 日期格式異常`);
          else if (dm < dp) issues.article.push(`${u}：dateModified 早於 datePublished`);
          else if (dm > new Date().toISOString().slice(0, 10)) issues.article.push(`${u}：dateModified 是未來日期`);
          const ids = JSON.stringify([n.author, n.publisher]);
          if (!ids.includes(ORG_ID)) issues.article.push(`${u}：Article 的作者／發布者沒有指向 ${ORG_ID}`);
        }
        if (t.includes("BreadcrumbList")) (n.itemListElement || []).forEach((it, i) => { if (it.position !== i + 1) issues.crumb.push(`${u}：麵包屑 position 不連續`); });
      }
    }
    /* 站內連結、圖片、CSS／JS */
    const dir = path.dirname(f);
    for (const m of h.matchAll(/<a\s[^>]*href="([^"]+)"/g)) {
      const href = m[1];
      /* 2026/12/22：同網域絕對網址（https://k7.com.tw/…）也要檢查，不再整批略過；錨點另外確認 */
      const t = resolveHref(r, href);
      if (!t) continue;
      const st = targetStatus(ROOT, t);
      if (st !== "ok") issues.links.push(`${u}：站內連結失效 ${href}（${st}）`);
    }
    for (const m of h.matchAll(/<img\s[^>]*src="([^"]+)"/g)) {
      const s = m[1]; if (/^(https?:|data:)/.test(s)) continue;
      if (!localExists(path.join(dir, s))) issues.images.push(`${u}：圖片不存在 ${s}`);
    }
    for (const m of h.matchAll(/<(?:link[^>]+href|script[^>]+src)="([^"]+\.(?:css|js))"/g)) {
      const s = m[1]; if (/^https?:/.test(s)) continue;
      if (!localExists(path.join(dir, s))) issues.assets.push(`${u}：CSS／JS 檔案不存在 ${s}`);
    }
  }
  const labels = { h1: "每頁 H1 恰好 1 個", title: "Title 存在", desc: "Meta Description 存在", canonical: "Canonical 正確且不重複",
    og: "OG／Twitter 完整、og:image 檔案存在", noindex: "沒有未預期的 noindex", ld: "JSON-LD 可解析", faq: "FAQPage 與可見內容一致、無重複",
    article: "Article 日期合理、作者與發布者為 #organization", crumb: "BreadcrumbList 順序連續", links: "站內連結存在",
    images: "圖片檔案存在", assets: "CSS／JS 引用存在", md: "沒有未轉換的 Markdown" };
  for (const [k, l] of Object.entries(labels))
    add(`SITE-${k}`, "建置後健檢", `${pages} 頁`, l, issues[k].length ? `${issues[k].length} 項：${issues[k].slice(0, 5).join("；")}` : "0 項", issues[k].length ? "FAIL" : "PASS");
  add("SITE-faqcount", "建置後健檢", "全站", "FAQPage 問答數（統計用）", faqQ, "PASS");

  /* sitemap 與 llms.txt 的站內網址都要對得到檔案 */
  const toFile = u => { let p = u.slice(SITE.length).split("#")[0]; if (!p || p.endsWith("/")) p += "index.html"; return path.join(ROOT, decodeURIComponent(p)); };
  for (const [name, file, re] of [["sitemap", "sitemap.xml", /<loc>([^<]+)<\/loc>/g], ["llms", "llms.txt", /https:\/\/k7\.com\.tw\/[^\s)）]*/g]]) {
    const t = existsSync(path.join(ROOT, file)) ? readFileSync(path.join(ROOT, file), "utf-8") : "";
    const urls = [...t.matchAll(re)].map(m => m[1] || m[0]).filter(x => !/<slug|\{/.test(x));
    const miss = urls.filter(x => x.startsWith(SITE) && !existsSync(toFile(x)));
    add(`SITE-${name}`, "建置後健檢", file, "所有站內網址都有對應檔案", miss.length ? `${miss.length} 個找不到：${miss.slice(0, 5).join("、")}` : `${urls.length} 個網址全部存在`, miss.length || !urls.length ? "FAIL" : "PASS");
  }
  /* 工具總覽與 WebApplication */
  {
    const t = readFileSync(path.join(ROOT, "tools/index.html"), "utf-8");
    const ok = /"@type":"CollectionPage"/.test(t) && ["學區", "房貸", "新青安", "房地合一稅"].every(k => t.includes(k)) && !/持有稅|房屋稅與地價稅試算/.test(t);
    add("SITE-toolshub", "建置後健檢", "tools/index.html", "CollectionPage 存在、四個工具名稱正確", ok ? "正確" : "有誤", ok ? "PASS" : "FAIL");
    const apps = ["mortgage", "qingan", "property-tax", "school-zone"].map(s => {
      const h = readFileSync(path.join(ROOT, `tools/${s}/index.html`), "utf-8");
      return /"@type":"WebApplication"/.test(h) && h.includes(`"url":"${SITE}tools/${s}/"`);
    });
    add("SITE-webapp", "建置後健檢", "tools/*/", "4 個工具頁都有 WebApplication、網址正確", apps.map(x => x ? "✓" : "✗").join(""), apps.every(Boolean) ? "PASS" : "FAIL");
  }
  /* 舊錯誤反向搜尋：命中後看上下文，符合白名單（否定、歷史、對照）才放行 */
  const OLD = [
    ["OLD01", "瑞豐多貸一成 144 萬", /144 萬/, /(瑞豐|成數差額)/, null],
    ["OLD02", "美術館月付增加 7,388 元", /7,388/, null, null],
    ["OLD03", "第二戶目前一律最高 7 成", /第\s*2\s*戶[^。]{0,12}最高\s*7\s*成|第二戶[^。]{0,8}最高\s*7\s*成/, null, /之前|原本|過去|舊|→|調整前|9\/18|曾/],
    ["OLD04", "18 個月切結已全面廢止", /(切結|協處措施)[^。]{0,12}(已|正式)(全面)?廢止/, null, /未|尚未|沒有|不宜|不要|不得/],
    ["OLD05", "所有換屋者一律適用 18 個月", /所有(換屋|先買後賣)[^。]{0,12}18\s*個月/, null, /並非|不是|不一定/],
    ["OLD06", "新青安可以貸款 100%", /新青安[^。]{0,6}(可以|能)貸(款)?\s*100%/, null, /嗎|不可以|不能/],
    ["OLD07", "新青安不需要自備款", /新青安[^。]{0,12}(不需要|不用|免)(準備)?(自備款|頭期款)/, null, /嗎|不可以|不能/],
    ["OLD08", "只有家庭額度、未受 8 成限制", /新青安[^。]{0,20}(可貸|貸到)\s*1,?500\s*萬[^。]{0,6}(全額|100%)/, null, null],
    ["OLD09", "曾申請青安但未核貸就一定不得再申請", /未曾申請過青安|一生(僅能|只能)申請一次|一生限貸一次/, null, null],
    ["OLD10", "忽略農安核貸紀錄", /曾經?獲貸青安(?![^。]{0,30}農安)/, null, null],
    ["OLD11", "一般受贈可以直接合併父母持有期間", /(繼承或受贈|繼承及受贈)[^。]{0,12}(可|可以|得)\s*(併計|合併)/, null, null],
    ["OLD12", "持有滿 6 年就一定符合自住優惠", /(持有|設籍)滿\s*6\s*年就(一定|可以|能)(免稅|符合|適用)/, null, null],
    ["OLD13", "土增稅額直接等同可減除土地漲價總數額", /土地增值稅單上的金額/, null, null],
    ["OLD14", "房地合一稅工具誤稱持有稅", /持有稅試算|房屋稅與地價稅試算|房地合一稅與土地增值稅概算/, null, null],
    ["OLD15", "成數、利率、寬限期都可以談", /寬限期都可以談/, null, null],
    ["OLD16", "NaN／Infinity／undefined 外露", /\bNaN\b|\bInfinity\b|\bundefined\b/, null, null],
    ["OLD17", "異常負零", /[−-]0(?![\d.,])\s*(元|萬)/, null, null],
    ["OLD18", "未轉換的 Markdown 粗體", /\*\*[^*\s][^*]{0,40}\*\*/, null, null],
  ];
  const targets = files.filter(f => !/^(communities|developers|schools)\//.test(rel(f)));
  const texts = targets.map(f => [rel(f), strip(readFileSync(f, "utf-8").replace(/<head>[\s\S]*?<\/head>/, ""))]);
  const llms = existsSync(path.join(ROOT, "llms.txt")) ? readFileSync(path.join(ROOT, "llms.txt"), "utf-8") : "";
  texts.push(["llms.txt", llms]);
  for (const [id, label, re, needCtx, allowCtx] of OLD) {
    const bad = [], allowed = [];
    for (const [r, t] of texts) {
      const g = new RegExp(re.source, "g"); let m;
      while ((m = g.exec(t))) {
        const ctx = t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
        if (needCtx && !needCtx.test(ctx)) continue;
        (allowCtx && allowCtx.test(ctx) ? allowed : bad).push(`${r}「…${ctx.trim()}…」`);
      }
    }
    add(id, "舊錯誤反向搜尋", "建置後頁面＋llms.txt", `${label}：0 筆`,
      `${bad.length} 筆${bad.length ? "：" + bad.slice(0, 3).join("；") : ""}${allowed.length ? `（另有 ${allowed.length} 筆屬否定、歷史或對照說明，已放行）` : ""}`,
      bad.length ? "FAIL" : "PASS", allowed.slice(0, 3).join("；"));
  }
  return { results, pages, faqQ };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.chdir(ROOT);
  const { results } = await runSiteChecksAsync();
  for (const r of results) console.log(`${r.status === "PASS" ? "✓" : r.severity === "critical" ? "✗" : "!"} ${r.id}　${r.expected}　→ ${r.actual}`);
  const crit = results.filter(r => r.status === "FAIL" && r.severity === "critical");
  const warn = results.filter(r => r.status === "FAIL" && r.severity !== "critical");
  console.log(`\n建置後健檢：${results.length} 項，通過 ${results.length - crit.length - warn.length}，重大錯誤 ${crit.length}，警告 ${warn.length}`);
  const j = process.argv.indexOf("--json");
  if (j > 0 && process.argv[j + 1]) writeFileSync(process.argv[j + 1], JSON.stringify(results, null, 2));
  /* 預設只有重大錯誤才回傳失敗；--strict 時警告也算失敗 */
  process.exit(crit.length || (process.argv.includes("--strict") && warn.length) ? 1 : 0);
}
