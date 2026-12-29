/**
 * 外部連結健檢的判定規則（2026/12/29 從 check-links.mjs 抽出來，方便單獨測試）
 * ------------------------------------------------
 * 每條連結只會落在四種結果之一：
 *   ok        正常（2xx／3xx，且正文不是「查無內容」）
 *   soft404   內容失效（HTTP 正常，但正文是「本網頁內容不存在」之類）
 *   blocked   被網站的機器人防護擋下，無法自動確認（不算失效）
 *   dead      失效（4xx／5xx、連不上、逾時）
 *
 * 為什麼要有 blocked：
 * 2026/12 的 issue #4 每週都報「經濟部商工登記查詢」與「樂居社區頁」失效，
 * 實際上兩者都是 Cloudflare 的機器人驗證頁（HTTP 403，標題
 * 「Attention Required! | Cloudflare」「Just a moment...」）。人用瀏覽器打開是正常的，
 * 程式只是被擋在門外，看不到頁面內容，所以既不能說它壞了，也不能說它好。
 *
 * 判定刻意保守，只認「明確是驗證頁」的訊號，避免把真的失效藏起來：
 *   - 回應標頭 cf-mitigated: challenge（Cloudflare 自己標明這是驗證頁）
 *   - 403／429／503 且頁面標題是 Cloudflare 驗證頁的固定標題
 *   - 403／429／503 且正文含驗證頁專用的設定變數 _cf_chl_opt
 *   - 429（請求太頻繁）：對方要我們慢一點，不代表頁面不存在
 * 不算 blocked、照舊判失效的：
 *   - 一般 403（沒有上述訊號，例如機關整站擋海外連線、真的禁止存取）
 *   - 404／410 等，就算是經過 Cloudflare 也一樣
 *   - 一般頁面常見的 /cdn-cgi/challenge-platform/ 腳本：Cloudflare 會把它插進
 *     正常的 200 頁面做機器人偵測，出現它不代表被擋
 */

/* 回 200 卻是錯誤頁的偵測（俗稱 soft 404）。
   2026/12 踩到：央行把舊的問與答單題頁撤掉之後，網址還在、HTTP 也回 200，
   但正文是「對不起，本網頁內容不存在，無法顯示網頁。」
   只看狀態碼會以為連結正常，我們就這樣引用了一個已經失效的法規依據。
   所以除了狀態碼，再看正文有沒有這類「查無內容」的字樣。
   比對的是去掉標籤與 script 之後的純文字，而且只看前段，避免頁尾常見字詞誤判。 */
export const SOFT_404 = [
  /本網頁內容不存在/, /網頁內容不存在/, /查無此頁/, /查無資料，請重新查詢/,
  /頁面不存在/, /該頁面不存在/,
  /抱歉[，,][^。]{0,12}不存在/, /對不起[，,][^。]{0,12}不存在/,
  /Page\s+not\s+found/i, /The\s+page\s+you\s+requested\s+(was\s+)?not\s+found/i,
  /404\s*[-–—:：]?\s*(Not\s+Found|找不到)/i,
];

export function detectSoft404(body) {
  const text = String(body)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .slice(0, 4000);
  for (const re of SOFT_404) {
    const m = text.match(re);
    if (m) return m[0].trim().slice(0, 30);
  }
  return "";
}

/* Cloudflare 驗證頁的固定標題（整個標題完全相符，不做部分比對） */
const CHALLENGE_TITLES = [
  /^just a moment\.{0,3}$/i,
  /^attention required!? \| cloudflare$/i,
  /^請稍候\.{0,3}$/,
];
const BLOCK_STATUS = new Set([403, 429, 503]);

export function pageTitle(body) {
  const m = String(body || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim() : "";
}

/**
 * 判斷是不是被機器人防護擋下。回傳理由字串；不是就回空字串。
 * headers 可以是 Headers 物件或一般物件（測試用）。
 */
export function detectBotBlock(status, headers, body) {
  const h = name => {
    if (!headers) return "";
    if (typeof headers.get === "function") return headers.get(name) || "";
    const k = Object.keys(headers).find(x => x.toLowerCase() === name);
    return k ? String(headers[k]) : "";
  };
  if (/\bchallenge\b/i.test(h("cf-mitigated"))) return "Cloudflare 驗證頁（cf-mitigated）";
  if (status === 429) return "對方要求放慢請求（HTTP 429）";
  if (!BLOCK_STATUS.has(status)) return "";
  const title = pageTitle(body);
  if (CHALLENGE_TITLES.some(re => re.test(title))) return `機器人驗證頁「${title}」`;
  if (/_cf_chl_opt\b/.test(String(body || "").slice(0, 200000))) return "Cloudflare 驗證頁（_cf_chl_opt）";
  return "";
}

/**
 * 依 HTTP 結果判定。輸入：{ status, headers, contentType, body, error }
 * 回傳：{ kind: "ok"|"soft404"|"blocked"|"dead", reason }
 */
export function classify({ status = 0, headers = null, contentType = "", body = "", error = "" } = {}) {
  if (error || !status) return { kind: "dead", reason: error ? String(error).slice(0, 60) : "沒有回應" };
  const isHtml = /html/i.test(contentType);
  const block = detectBotBlock(status, headers, isHtml ? body : "");
  if (block) return { kind: "blocked", reason: block };
  const httpOk = status >= 200 && status < 400;
  if (!httpOk) return { kind: "dead", reason: `HTTP ${status}` };
  const soft = isHtml ? detectSoft404(body) : "";
  if (soft) return { kind: "soft404", reason: soft };
  return { kind: "ok", reason: "" };
}
