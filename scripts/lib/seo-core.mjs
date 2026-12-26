/**
 * 澄果團隊｜核心頁面 SEO／GEO 必要檢查（2026/12/26b 新增）
 * ------------------------------------------------
 * 全站的 SEO 細節（scripts/test-site.mjs 的 SITE-h1／title／canonical…）原本只記警告。這裡把「核心頁面」
 * （首頁、文章列表、FAQ 專區、工具總覽、4 個工具頁、全部已發布文章，與成品指紋同一份清單）的關鍵項目列為必要關卡：
 *   META      Title、Meta Description 存在；H1 恰好 1 個；og:title、twitter:card 存在
 *   CANONICAL canonical 指向這一頁自己的正式網址（k7.com.tw），og:url 與 canonical 相同
 *   INDEX     所有爬蟲、Googlebot、Bingbot 都沒有 noindex／none（meta robots、指定爬蟲 meta、HTTP X-Robots-Tag；2026/12/26c）
 *   ROBOTS    robots.txt 存在、宣告 sitemap；CRAWLERS 列出的搜尋與 AI 搜尋爬蟲依各自適用的群組判定，都沒有被封鎖核心頁面
 *             （支援 *、$、最長規則優先、同長度 Allow 優先；2026/12/26c）
 *   SITEMAP   每個核心頁面的正式網址都在 sitemap.xml
 *   LD        至少一段 JSON-LD，而且每段都能解析
 * getText(file) 讓正式檢查（讀檔）與自我驗證（記憶體裡改壞）共用同一份規則。只讀不寫。
 */
const SITE = "https://k7.com.tw/";
export const urlOf = f => SITE + (f === "index.html" ? "" : f.endsWith("/index.html") ? f.slice(0, -"index.html".length) : f);

/* ── robots.txt（2026/12/26c 依 Google robots.txt 規範重寫）──────────────────────────
   https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec
   ・群組：連續的 User-agent 行共用下面的規則；爬蟲只套用「名稱相符」的群組（大小寫不分），全部相符群組的規則合併；
     沒有相符群組才套用 *。不同群組不混用（例如 OAI-SearchBot 有自己的群組時，就不看 * 群組）。
   ・路徑：* 代表任意字元、結尾 $ 代表到此結束；規則一律從路徑開頭比對。
   ・優先順序：路徑規則最長（最具體）的那條勝出；同樣長度時 Allow 勝出（限制最少）。空白的 Disallow 不算規則。 */
export const CRAWLERS = [
  { token: "Googlebot", purpose: "Google 搜尋", gate: true },
  { token: "Bingbot", purpose: "Bing 搜尋（也供 Copilot 等引用）", gate: true },
  { token: "OAI-SearchBot", purpose: "ChatGPT 搜尋", gate: true },
  { token: "ChatGPT-User", purpose: "ChatGPT 使用者即時讀取", gate: true },
  { token: "Claude-SearchBot", purpose: "Claude 搜尋", gate: true },
  { token: "Claude-User", purpose: "Claude 使用者即時讀取", gate: true },
  { token: "PerplexityBot", purpose: "Perplexity 搜尋", gate: true },
  { token: "Perplexity-User", purpose: "Perplexity 使用者即時讀取", gate: true },
];
/* 不列入必要關卡的代號（訓練用途或不是爬蟲的控制代號）：Google-Extended、Applebot-Extended、GPTBot、ClaudeBot、meta-externalagent、Amazonbot。
   封鎖它們不影響搜尋收錄，所以不擋；robots.txt 對它們的設定照原樣保留。 */

export function parseRobots(txt) {
  const groups = []; let cur = null, lastAgent = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") { if (!cur || !lastAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastAgent = true; continue; }
    lastAgent = false;
    if (cur && (k === "allow" || k === "disallow")) { if (v) cur.rules.push({ type: k, path: v }); }
  }
  return groups;
}
export function ruleMatches(pattern, urlPath) {
  /* 只有最後一個 $ 是結尾符號，其他 $ 當一般字元 */
  const anchored = pattern.endsWith("$"); const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp("^" + body.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(urlPath);
}
export function groupsFor(groups, token) {
  const t = token.toLowerCase();
  const own = groups.filter(g => g.agents.includes(t));
  return own.length ? { matched: token, groups: own } : { matched: "*", groups: groups.filter(g => g.agents.includes("*")) };
}
/* 回傳 { allowed, rule, group }：rule 是勝出的那條（沒有命中任何規則＝允許） */
export function robotsDecision(groups, token, urlPath) {
  const g = groupsFor(groups, token);
  let best = null;
  for (const r of g.groups.flatMap(x => x.rules)) {
    if (!ruleMatches(r.path, urlPath)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.type === "allow" && best.type === "disallow")) best = r;
  }
  return { allowed: !best || best.type === "allow", rule: best, group: g.matched };
}
/* 舊介面相容：回傳封鎖這個路徑的爬蟲與規則 */
export function robotsBlocks(robots, urlPath, crawlers = CRAWLERS) {
  const groups = parseRobots(robots);
  return crawlers.filter(c => c.gate).map(c => [c, robotsDecision(groups, c.token, urlPath)]).filter(([, d]) => !d.allowed)
    .map(([c, d]) => `${c.token}（${c.purpose}；套用群組 ${d.group}）：${d.rule.type === "disallow" ? "Disallow" : "Allow"} ${d.rule.path}`);
}

/* ── 索引指令（2026/12/26c）：meta robots／指定爬蟲 meta、HTTP X-Robots-Tag ─────────────────
   https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag
   ・<meta> 的屬性順序、單雙引號或不加引號、大小寫、空白都可以；name="robots" 對所有爬蟲，name="googlebot"／"bingbot" 只對該爬蟲。
   ・content 以逗號分隔，大小寫不分；noindex 或 none 都代表不收錄。多個指令衝突時採限制較多的（有 noindex 就是 noindex）。
   ・X-Robots-Tag：可多個標頭、可加「爬蟲名稱:」前綴（例如 googlebot: noindex）。
   ・googlebot-news 只影響 Google 新聞，列為提醒、不擋（不能誤報成所有搜尋引擎都不收錄）。 */
const attrsOf = tag => { const a = {}; for (const m of tag.matchAll(/([a-zA-Z_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ""; return a; };
const tokens = v => String(v).split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
const NOINDEX = t => t === "noindex" || t === "none";
const AGENT_OF = { robots: "所有爬蟲", googlebot: "Googlebot", bingbot: "Bingbot", "googlebot-news": "Googlebot-News（只影響 Google 新聞）" };
const GATE_AGENTS = new Set(["所有爬蟲", "Googlebot", "Bingbot"]);
export function indexDirectives(html, headers = null) {
  const head = html.slice(0, (html.search(/<\/head>/i) + 1 || html.length + 1) - 1);
  const found = [];   // { agent, source, directives }
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]); const name = (a.name || "").toLowerCase();
    if (!(name in AGENT_OF) && !/bot/.test(name)) continue;
    found.push({ agent: AGENT_OF[name] || name, source: `<meta name="${a.name}">`, directives: tokens(a.content || "") });
  }
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() !== "x-robots-tag") continue;
    for (const val of [].concat(v)) {
      const mm = String(val).match(/^\s*([A-Za-z][\w-]*)\s*:\s*(.+)$/);
      const isAgent = mm && !["noindex", "none", "nofollow", "noarchive", "nosnippet", "unavailable_after", "max-snippet", "max-image-preview", "max-video-preview", "notranslate", "noimageindex", "indexifembedded", "all", "index", "follow"].includes(mm[1].toLowerCase());
      const agent = isAgent ? (AGENT_OF[mm[1].toLowerCase()] || mm[1]) : "所有爬蟲";
      found.push({ agent, source: "HTTP X-Robots-Tag", directives: tokens(isAgent ? mm[2] : val) });
    }
  }
  const noindex = found.filter(f => f.directives.some(NOINDEX));
  return { found, blocking: noindex.filter(f => GATE_AGENTS.has(f.agent)), notes: noindex.filter(f => !GATE_AGENTS.has(f.agent)) };
}

export function checkCoreSeo(files, getText, getHeaders = null) {
  const issues = { META: [], CANONICAL: [], INDEX: [], ROBOTS: [], SITEMAP: [], LD: [] }; const notes = [];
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
    const idx = indexDirectives(h, getHeaders ? getHeaders(f) : null);
    for (const x of idx.blocking) issues.INDEX.push(`${f}：${x.agent} noindex（${x.source}：${x.directives.join(", ")}）`);
    for (const x of idx.notes) notes.push(`${f}：${x.agent} noindex（${x.source}）`);
    if (robots != null) { const b = robotsBlocks(robots, new URL(u).pathname); if (b.length) issues.ROBOTS.push(`${f}：被 robots.txt 封鎖（${b.join("；")}）`); }
    if (sitemap != null && !locs.has(u)) issues.SITEMAP.push(`${f}：${u} 不在 sitemap.xml`);
    const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (!lds.length) issues.LD.push(`${f}：沒有 JSON-LD`);
    lds.forEach((m, i) => { try { JSON.parse(m[1]); } catch (e) { issues.LD.push(`${f}：第 ${i + 1} 段 JSON-LD 無法解析（${e.message}）`); } });
  }
  issues.notes = notes;
  return issues;
}

export const SEO_LABELS = { META: "核心頁面 Title／Description／H1／og:title／twitter:card 完整", CANONICAL: "核心頁面 canonical 指向自己、og:url 一致",
  INDEX: "核心頁面對所有爬蟲、Googlebot、Bingbot 都沒有 noindex（meta 與 X-Robots-Tag）", ROBOTS: "robots.txt 宣告 sitemap、搜尋與 AI 搜尋爬蟲都沒有被封鎖核心頁面", SITEMAP: "核心頁面都在 sitemap.xml", LD: "核心頁面 JSON-LD 存在且可解析" };
