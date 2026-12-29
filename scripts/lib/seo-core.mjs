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

/* 2026/12/26d：群組與欄位依 Google robots.txt 規範＋RFC 9309（Robots Exclusion Protocol）處理：
   ・群組＝一個或多個 user-agent 行，接著它們的 allow／disallow 規則。只有「規則之後再出現 user-agent」才開新群組；
     sitemap、crawl-delay、未知欄位、註解、空白行都不屬於群組，不會切開或結束群組（回報案例：Sitemap 夾在兩個 user-agent 中間）。
   ・欄位名稱大小寫不分；依 Google 開源解析器（github.com/google/robotstxt）也接受常見拼錯（dissallow 等）與「缺冒號、以空白分隔」的寫法。
     這些是 Google 的行為，其他爬蟲不一定接受；檢查時一律當成有效規則（寧可抓到，不放過）。
   ・user-agent 只取開頭的產品代號（英文字母、底線、連字號），大小寫不分：Googlebot*、googlebot/1.2 都等於 googlebot；
     Googlebot-News 是另一個代號，不會套到 Googlebot。單獨的 * 是全域群組。 */
const KEYS = { "user-agent": "ua", useragent: "ua", "user agent": "ua", allow: "allow", disallow: "disallow",
  dissallow: "disallow", dissalow: "disallow", disalow: "disallow", diasllow: "disallow", disallaw: "disallow" };
export function uaToken(v) {
  const t = String(v).trim();
  if (/^\*(\s|$)/.test(t)) return "*";
  const m = t.match(/^[A-Za-z_-]+/);
  return m ? m[0].toLowerCase() : t.toLowerCase();
}
function splitLine(raw) {
  const line = raw.replace(/#.*/, "").trim(); if (!line) return null;
  const c = line.indexOf(":");
  if (c > 0) return [line.slice(0, c).trim().toLowerCase(), line.slice(c + 1).trim()];
  const ws = line.split(/\s+/); if (ws.length === 2) return [ws[0].toLowerCase(), ws[1]];   // Google：缺冒號時以空白分隔
  return null;
}
export function parseRobots(txt) {
  const groups = []; let cur = null, sawRule = false;
  for (const raw of String(txt).replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const kv = splitLine(raw); if (!kv) continue;
    const key = KEYS[kv[0]]; if (!key) continue;                 // sitemap、crawl-delay、未知欄位：不屬於群組，忽略
    if (key === "ua") { if (!cur || sawRule) { cur = { agents: [], rules: [] }; groups.push(cur); sawRule = false; } cur.agents.push(uaToken(kv[1])); continue; }
    if (!cur) continue;                                           // 第一個 user-agent 之前的規則不屬於任何群組
    sawRule = true;
    if (kv[1]) cur.rules.push({ type: key, path: kv[1] });        // 空白的 Disallow／Allow 不是規則，但仍結束「user-agent 累積」
  }
  return groups;
}
/* 路徑比對前的正規化（RFC 9309 §2.2.2）：非 ASCII 字元以 UTF-8 百分比編碼，既有的 %xx 統一成大寫；
   編碼過的「非保留」ASCII 字元（英數字與 - . _ ~，例如 %41＝A）先解碼再比對；保留字元（例如 %2F）不解碼，不與 / 視為相同。大小寫有分。 */
export function normPath(s) {
  let out = "";
  for (const ch of String(s)) out += ch.charCodeAt(0) > 0x7e || ch === " " ? encodeURIComponent(ch) : ch;
  return out.replace(/%[0-9a-fA-F]{2}/g, m => { const c = String.fromCharCode(parseInt(m.slice(1), 16)); return /[A-Za-z0-9\-._~]/.test(c) ? c : m.toUpperCase(); });
}
export function ruleMatches(pattern, urlPath) {
  /* 只有最後一個 $ 是結尾符號，其他 $ 當一般字元；* 代表任意字元 */
  const p = normPath(pattern), u = normPath(urlPath);
  const anchored = p.endsWith("$"); const body = anchored ? p.slice(0, -1) : p;
  const re = new RegExp("^" + body.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(u);
}
export function groupsFor(groups, token) {
  const t = uaToken(token);
  const own = groups.filter(g => g.agents.includes(t));
  return own.length ? { matched: token, groups: own } : { matched: "*", groups: groups.filter(g => g.agents.includes("*")) };
}
/* 回傳 { allowed, rule, group }：rule 是勝出的那條（沒有命中任何規則＝允許） */
export function robotsDecision(groups, token, urlPath) {
  const g = groupsFor(groups, token);
  let best = null;
  for (const r of g.groups.flatMap(x => x.rules)) {
    if (!ruleMatches(r.path, urlPath)) continue;
    const L = normPath(r.path).length, BL = best ? normPath(best.path).length : -1;
    if (!best || L > BL || (L === BL && r.type === "allow" && best.type === "disallow")) best = r;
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
/* 2026/12/26d：用 HTML 結構掃描找出「真正的」<meta> 元素，不再用正規式搜尋文字：
   ・註解（<!-- -->）、CDATA、<script>／<style>／<textarea>／<title>／<xmp>／<iframe>／<noembed>／<noframes> 的內容是文字，不是元素；
     <template> 的內容不屬於文件（WHATWG HTML 規範），都不算。用 &lt;meta …&gt; 跳脫顯示的範例本來就不是標籤。
   ・head 與 body 裡的 meta 都算（Google 說明：robots meta 放在 body 也會遵循），報告會寫出位置。
   ・<noscript> 裡的 meta：瀏覽器在啟用 JavaScript 時當成文字，但無法確認每個搜尋引擎的處理方式 → 保守視為有效（寧可擋下再人工確認）。
   ・屬性：名稱大小寫不分、值可用雙引號／單引號／不加引號，重複屬性以第一個為準（HTML 規範），常見字元參照會解碼。 */
const RAW = new Set(["style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]);   // script 另外依跳脫狀態處理
const decodeEnt = v => v.replace(/&(#x[0-9a-f]+|#\d+|quot|amp|apos|lt|gt|nbsp);?/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === "#") { const n = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return { quot: '"', amp: "&", apos: "'", lt: "<", gt: ">", nbsp: " " }[k] ?? m; });
function readTag(html, i) {
  /* i 指向 '<'；回傳 { name, attrs, end }（end 是 '>' 之後的位置） */
  let j = i + 1; const nm = html.slice(j).match(/^[A-Za-z][^\s/>]*/); if (!nm) return null;
  const name = nm[0].toLowerCase(); j += nm[0].length; const attrs = {};
  while (j < html.length) {
    while (j < html.length && /[\s/]/.test(html[j])) j++;
    if (html[j] === ">") return { name, attrs, end: j + 1 };
    const an = html.slice(j).match(/^[^\s/>=][^\s/>=]*/); if (!an) { j++; continue; }
    const key = an[0].toLowerCase(); j += an[0].length;
    while (/\s/.test(html[j] || "")) j++;
    let val = "";
    if (html[j] === "=") {
      j++; while (/\s/.test(html[j] || "")) j++;
      const q = html[j];
      if (q === '"' || q === "'") { const e = html.indexOf(q, j + 1); val = html.slice(j + 1, e < 0 ? html.length : e); j = e < 0 ? html.length : e + 1; }
      else { const m = html.slice(j).match(/^[^\s>]*/); val = m[0]; j += val.length; }
    }
    if (!(key in attrs)) attrs[key] = decodeEnt(val);
  }
  return { name, attrs, end: html.length };
}
/* 2026/12/26e：依 WHATWG HTML 規範的分詞規則掃描（不是完整解析器，但下列結束條件都照規範）：
   ・註解：<!-- 之後立刻 > 或 -> 就結束（<!--> 與 <!--->）；否則找第一個 --> 或 --!>（--!> 也會結束註解）；沒有結束就到檔尾。
   ・script：只有「</script」後面接空白、/ 或 > 才結束；</scripture> 不算。另外照規範處理 <!-- 與 <script 造成的跳脫狀態
     （script data escaped／double escaped）：在 <!-- … <script …> … --> 之間出現的 </script> 不會結束 script。
   ・style、textarea、title、xmp、iframe、noembed、noframes：同樣只認「</名稱」接空白、/ 或 > 的結束標籤。
   ・template：內容照一般 HTML 分詞（所以 template 裡的註解、script 照常處理），只是其中的 meta 不屬於文件；
     只有真正的 </template> 結束標籤（不在註解或 script 裡）才會關閉，支援巢狀。沒有關閉就到檔尾都算 template 內容。 */
const endTagAt = (low, name, from) => {
  const re = new RegExp(`</${name}(?=[\\s/>]|$)`, "g"); re.lastIndex = from; const m = re.exec(low); return m ? m.index : -1;
};
function skipScript(low, from) {
  /* 回傳 script 內容結束的位置（指向 </script 的 <），沒有就回傳字串長度 */
  let i = from, state = "data";
  while (i < low.length) {
    if (state === "data") {
      const c = low.indexOf("<!--", i), e = endTagAt(low, "script", i);
      if (e >= 0 && (c < 0 || e < c)) return e;
      if (c < 0) return low.length;
      state = "escaped"; i = c + 4; continue;
    }
    const close = low.indexOf("-->", i);
    const endRe = /<\/script(?=[\s/>]|$)/g; endRe.lastIndex = i; const em = endRe.exec(low); const e = em ? em.index : -1;
    if (state === "escaped") {
      const openRe = /<script(?=[\s/>]|$)/g; openRe.lastIndex = i; const om = openRe.exec(low); const o = om ? om.index : -1;
      const cands = [[close, "close"], [e, "end"], [o, "open"]].filter(([x]) => x >= 0).sort((a, b) => a[0] - b[0]);
      if (!cands.length) return low.length;
      const [pos, kind] = cands[0];
      if (kind === "close") { state = "data"; i = pos + 3; } else if (kind === "end") return pos; else { state = "double"; i = pos + 7; }
      continue;
    }
    /* double escaped：--> 回到 data；</script> 只回到 escaped，不結束 script */
    const cands = [[close, "close"], [e, "end"]].filter(([x]) => x >= 0).sort((a, b) => a[0] - b[0]);
    if (!cands.length) return low.length;
    const [pos, kind] = cands[0];
    if (kind === "close") { state = "data"; i = pos + 3; } else { state = "escaped"; i = pos + 9; }
  }
  return low.length;
}
function commentEnd(H, lt) {
  /* lt 指向 <!--；回傳註解之後的位置 */
  const k = lt + 4;
  if (H.startsWith(">", k)) return k + 1;          // <!-->
  if (H.startsWith("->", k)) return k + 2;         // <!--->
  const a = H.indexOf("-->", k), b = H.indexOf("--!>", k);
  const cand = [a >= 0 ? a + 3 : -1, b >= 0 ? b + 4 : -1].filter(x => x >= 0);
  return cand.length ? Math.min(...cand) : H.length;
}
export function scanMetaElements(html) {
  const out = []; let i = 0, where = "head", noscript = 0, template = 0;
  const H = String(html), low = H.toLowerCase();
  while (i < H.length) {
    const lt = H.indexOf("<", i); if (lt < 0) break;
    if (H.startsWith("<!--", lt)) { i = commentEnd(H, lt); continue; }
    if (H.startsWith("<![CDATA[", lt)) { const e = H.indexOf("]]>", lt); i = e < 0 ? H.length : e + 3; continue; }
    if (H[lt + 1] === "!" || H[lt + 1] === "?") { const e = H.indexOf(">", lt); i = e < 0 ? H.length : e + 1; continue; }
    if (H[lt + 1] === "/") {
      const m = low.slice(lt + 2).match(/^[a-z][^\s/>]*/); const e = H.indexOf(">", lt); i = e < 0 ? H.length : e + 1;
      if (!m) continue;
      if (m[0] === "template" && template) template--;
      else if (!template) { if (m[0] === "head" && where === "head") where = "head 之後、body 之前"; if (m[0] === "noscript" && noscript) noscript--; }
      continue;
    }
    const t = readTag(H, lt); if (!t) { i = lt + 1; continue; }
    i = t.end;
    if (t.name === "template") { template++; continue; }
    if (!template) {
      if (t.name === "body") where = "body";
      if (t.name === "noscript") noscript++;
      if (t.name === "meta") out.push({ attrs: t.attrs, location: noscript ? `${where}（noscript 內，保守視為有效）` : where, offset: lt });
    }
    if (t.name === "script") { i = skipScript(low, i); continue; }
    if (RAW.has(t.name)) { const e = endTagAt(low, t.name, i); i = e < 0 ? H.length : e; continue; }
    if (t.name === "plaintext") break;
  }
  return out;
}
const tokens = v => String(v).split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
const NOINDEX = t => t === "noindex" || t === "none";
const AGENT_OF = { robots: "所有爬蟲", googlebot: "Googlebot", bingbot: "Bingbot", "googlebot-news": "Googlebot-News（只影響 Google 新聞）" };
const GATE_AGENTS = new Set(["所有爬蟲", "Googlebot", "Bingbot"]);
/* X-Robots-Tag（Google 規範）：以逗號分隔；「名稱:」若不是指令（unavailable_after、max-snippet 等本身帶冒號的指令）就是爬蟲名稱，
   之後的指令都屬於該爬蟲，直到下一個爬蟲名稱。多個標頭、或被合併成一行（以「, 」連接）都用同一套規則。 */
const COLON_DIRECTIVES = new Set(["unavailable_after", "max-snippet", "max-image-preview", "max-video-preview"]);
export function parseXRobotsTag(value) {
  const out = []; let agent = "所有爬蟲";
  for (const part of String(value).split(",")) {
    const t = part.trim(); if (!t) continue;
    const m = t.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (m && !COLON_DIRECTIVES.has(m[1].toLowerCase())) { agent = AGENT_OF[m[1].toLowerCase()] || m[1]; if (m[2].trim()) out.push({ agent, directive: m[2].trim().toLowerCase() }); }
    else out.push({ agent, directive: t.toLowerCase() });
  }
  return out;
}
export function indexDirectives(html, headers = null) {
  const found = [];   // { agent, source, location, directives }
  for (const m of scanMetaElements(html)) {
    const raw = m.attrs.name; if (raw == null) continue;
    const name = raw.trim().toLowerCase();
    if (!(name in AGENT_OF) && !/bot/.test(name)) continue;
    found.push({ agent: AGENT_OF[name] || name, source: `<meta name="${raw}">`, location: m.location, directives: tokens(m.attrs.content || "") });
  }
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() !== "x-robots-tag") continue;
    const byAgent = new Map();
    for (const val of [].concat(v)) for (const d of parseXRobotsTag(val)) { if (!byAgent.has(d.agent)) byAgent.set(d.agent, []); byAgent.get(d.agent).push(d.directive); }
    for (const [agent, ds] of byAgent) found.push({ agent, source: "HTTP X-Robots-Tag", location: "HTTP 標頭", directives: ds });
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
    for (const x of idx.blocking) issues.INDEX.push(`${f}：${x.agent} noindex（${x.source}，位置：${x.location}；${x.directives.join(", ")}）`);
    for (const x of idx.notes) notes.push(`${f}：${x.agent} noindex（${x.source}，位置：${x.location}）`);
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
