/**
 * 澄果團隊｜核心頁面 SEO／GEO 必要檢查（2026/12/26b 新增）
 * ------------------------------------------------
 * 全站的 SEO 細節（scripts/test-site.mjs 的 SITE-h1／title／canonical…）原本只記警告。這裡把「核心頁面」
 * （首頁、文章列表、FAQ 專區、工具總覽、4 個工具頁、全部已發布文章，與成品指紋同一份清單）的關鍵項目列為必要關卡：
 *   META      Title、Meta Description 存在；H1 恰好 1 個；og:title、twitter:card 存在
 *   CANONICAL canonical 指向這一頁自己的正式網址（k7.com.tw），og:url 與 canonical 相同
 *   INDEX     沒有 noindex
 *   ROBOTS    robots.txt 存在、宣告 sitemap、任何 User-agent 群組都沒有封鎖核心頁面（Disallow: / 或命中路徑）
 *   SITEMAP   每個核心頁面的正式網址都在 sitemap.xml
 *   LD        至少一段 JSON-LD，而且每段都能解析
 * getText(file) 讓正式檢查（讀檔）與自我驗證（記憶體裡改壞）共用同一份規則。只讀不寫。
 */
const SITE = "https://k7.com.tw/";
export const urlOf = f => SITE + (f === "index.html" ? "" : f.endsWith("/index.html") ? f.slice(0, -"index.html".length) : f);

export function robotsBlocks(robots, urlPath) {
  /* 回傳封鎖這個路徑的群組與規則；Allow 比 Disallow 更長（更具體）時放行，與主要搜尋引擎的判斷方式相同 */
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") { if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === "allow" || k === "disallow")) cur.rules.push({ k, v });
  }
  const hits = [];
  for (const g of groups) {
    const match = rs => rs.filter(r => r.v && urlPath.startsWith(r.v)).sort((a, b) => b.v.length - a.v.length)[0];
    const best = match(g.rules);
    if (best && best.k === "disallow") hits.push(`${g.agents.join(",")}：Disallow ${best.v}`);
  }
  return hits;
}

export function checkCoreSeo(files, getText) {
  const issues = { META: [], CANONICAL: [], INDEX: [], ROBOTS: [], SITEMAP: [], LD: [] };
  const robots = getText("robots.txt"), sitemap = getText("sitemap.xml");
  if (robots == null) issues.ROBOTS.push("robots.txt 不存在");
  else if (!/^\s*Sitemap:\s*https:\/\/k7\.com\.tw\/sitemap\.xml\s*$/mi.test(robots)) issues.ROBOTS.push("robots.txt 沒有宣告 Sitemap: https://k7.com.tw/sitemap.xml");
  const locs = new Set(sitemap == null ? [] : [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()));
  if (sitemap == null) issues.SITEMAP.push("sitemap.xml 不存在");
  for (const f of files) {
    if (f.endsWith(".css")) continue;
    const h = getText(f), u = urlOf(f);
    if (h == null) { issues.META.push(`${f}：檔案不存在`); continue; }
    const head = h.slice(0, h.indexOf("</head>") >= 0 ? h.indexOf("</head>") : h.length);
    const title = (head.match(/<title>([^<]*)<\/title>/) || [])[1];
    if (!title || !title.trim()) issues.META.push(`${f}：缺 Title`);
    if (!/<meta name="description" content="[^"]+"/.test(head)) issues.META.push(`${f}：缺 Meta Description`);
    const h1 = (h.match(/<h1[\s>]/g) || []).length; if (h1 !== 1) issues.META.push(`${f}：H1 有 ${h1} 個`);
    if (!/property="og:title" content="[^"]+"/.test(head)) issues.META.push(`${f}：缺 og:title`);
    if (!/name="twitter:card" content="[^"]+"/.test(head)) issues.META.push(`${f}：缺 twitter:card`);
    const can = (head.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
    if (!can) issues.CANONICAL.push(`${f}：缺 canonical`);
    else if (can !== u) issues.CANONICAL.push(`${f}：canonical 指向 ${can}（應為 ${u}）`);
    const ogu = (head.match(/property="og:url" content="([^"]*)"/) || [])[1];
    if (ogu !== (can || u)) issues.CANONICAL.push(`${f}：og:url（${ogu ?? "缺少"}）與 canonical 不同`);
    if (/<meta name="robots" content="[^"]*noindex/i.test(head)) issues.INDEX.push(`${f}：有 noindex`);
    if (robots != null) { const b = robotsBlocks(robots, new URL(u).pathname); if (b.length) issues.ROBOTS.push(`${f}：被 robots.txt 封鎖（${b.join("；")}）`); }
    if (sitemap != null && !locs.has(u)) issues.SITEMAP.push(`${f}：${u} 不在 sitemap.xml`);
    const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (!lds.length) issues.LD.push(`${f}：沒有 JSON-LD`);
    lds.forEach((m, i) => { try { JSON.parse(m[1]); } catch (e) { issues.LD.push(`${f}：第 ${i + 1} 段 JSON-LD 無法解析（${e.message}）`); } });
  }
  return issues;
}

export const SEO_LABELS = { META: "核心頁面 Title／Description／H1／og:title／twitter:card 完整", CANONICAL: "核心頁面 canonical 指向自己、og:url 一致",
  INDEX: "核心頁面沒有 noindex", ROBOTS: "robots.txt 宣告 sitemap、沒有封鎖核心頁面", SITEMAP: "核心頁面都在 sitemap.xml", LD: "核心頁面 JSON-LD 存在且可解析" };
