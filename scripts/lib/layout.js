/**
 * 澄果團隊｜全站共用樣板
 * ------------------------------------------------
 * head、header、footer 等各頁共用的結構集中在這裡，
 * 改一次全站生效。
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* 網站設定：由 data/site-config.json 提供。
   這個檔案由使用者維護，不會被更新覆蓋，所以金鑰與網址設定一次就好。 */
const __layoutDir = path.dirname(fileURLToPath(import.meta.url));
let CONFIG = {};
try {
  CONFIG = JSON.parse(
    readFileSync(path.resolve(__layoutDir, "../../data/site-config.json"), "utf-8")
  );
} catch {
  console.warn("[提示] 讀不到 data/site-config.json，使用預設值");
}

export const SITE = (CONFIG.siteUrl || "https://twhouse416.github.io/chengguo-site").replace(/\/$/, "");

export const BRAND = {
  teamName: "台灣房屋 澄果團隊",
  legalName: "澄果資產有限公司",
  /* 法人與加盟身分：不動產是特許行業，統一編號與加盟店全名是可被查證的實體錨點，
     Google 與 AI 引擎用它們確認「這是真實存在、可追溯的公司」。 */
  taxId: "91072050",
  franchiseName: "台灣房屋美術青海特許加盟店",
  franchiseBrand: "台灣房屋",
  franchiseBrandUrl: "https://www.twhg.com.tw/",
  foundingYear: "2009",
  teamSize: 13,
  address: "804 高雄市鼓山區青海路416號",
  addressShort: "鼓山區青海路416號",
  phone: "07-9766977",
  phoneHref: "tel:079766977",
  officialSite: "https://store.twhg.com.tw/TE80",
  facebook: "https://www.facebook.com/TWhouseo8",
  instagram: "https://www.instagram.com/twhouse_o8",
  /* Google 商家檔案的分享連結（使用者 2026/11/17 提供）。
     放進 sameAs 與 hasMap，讓搜尋引擎與 AI 把地圖上的店和本站認成同一個實體。 */
  googleProfile: "https://maps.app.goo.gl/PXYrpUnyNcRFhpgR7",
  /* R.TUBE 頻道首頁（使用者 2026/11/17 提供，去掉分頁與排序參數） */
  rtube: "https://www.rtube.com.tw/@twhouse416",
  youtube: "https://www.youtube.com/@%E5%8F%B0%E7%81%A3%E6%88%BF%E5%B1%8B%E6%BE%84%E6%9E%9C%E5%9C%98%E9%9A%8A",
  /* 以下兩項讀自 data/site-config.json，那個檔案不會被更新覆蓋 */
  formKey: CONFIG.formKey || "",
  lineUrl: CONFIG.lineUrl || "",
};

/* ───────────────────────────────────────────────────────────
   實體識別碼（@id）
   ───────────────────────────────────────────────────────────
   原本每一頁都各自宣告一個 RealEstateAgent／Organization，而且都沒有 @id。
   對搜尋引擎與 AI 引擎來說，沒有 @id 的節點是「這一頁上的某個同名組織」，
   所以 300 多頁等於 300 多個不同的「澄果團隊」，首頁那份寫得最完整的
   （統編、座標、營業時間、sameAs、獎項）無法被其他頁共享。

   作法：首頁那一份掛上 ORG_ID 當權威定義，其他頁面一律用 orgRef() 參照，
   讓全站的組織節點收斂成同一個實體。2026-10 補上。 */
/* 搜尋結果的標題寬度：中日韓字元佔兩個半形寬，Google 行動版大約
   在 60 個半形寬度處截斷。各 builder 組標題時用它控預算。 */
/* 生活圈單價一律顯示一位小數。
   market-data.json 存的是數字，中都剛好算出 39 就會印成「39」，
   和同一列的 36.4、34.8、32.5 並排看起來像兩種精度。
   這個函式是全站顯示 avgPricePerPing 的唯一入口。 */
/* 生活圈行情卡片的最低樣本數。近一年成交不到 3 筆時，
   「常見單價 50–50 萬」「常見總價 8,200 萬」這種數字只是單一案件，
   不是行情——不給數字，也不放進首頁四區共用刻度（否則一筆特例會把刻度撐開）。 */
export const MIN_PRICE_SAMPLE = 3;
export const tooThin = (t) => (t?.sampleSize ?? 0) > 0 && t.sampleSize < MIN_PRICE_SAMPLE;

export function unitStr(v) {
  return v === null || v === undefined || v === "" ? "" : Number(v).toFixed(1);
}

export function dispWidth(str) {
  let n = 0;
  for (const ch of String(str || "")) n += ch.codePointAt(0) > 0x2e80 ? 2 : 1;
  return n;
}

export const ORG_ID = `${SITE}/#organization`;

/* 參照首頁的組織實體。name／url 留著是為了讓單頁獨立看也讀得懂
   （schema.org 允許 @id 參照節點同時帶少量重複欄位），
   但權威資料一律以首頁那份為準。 */
export function orgRef(extra = {}) {
  return { "@id": ORG_ID, "@type": "RealEstateAgent", name: BRAND.teamName, url: `${SITE}/`, ...extra };
}

/* 圖片尺寸表：建置時由 scripts/optimize-images.js 產生。
   把 width/height 寫進 <img>，瀏覽器在圖片載入前就知道要留多少空間，
   版面不會在載入過程往下跳（Core Web Vitals 的 CLS）。
   有些圖片是用 Tailwind 的 aspect-[3/2] 保留空間，那類不需要再加。 */
const IMG_SIZES = (() => {
  try {
    return JSON.parse(readFileSync(path.resolve(__layoutDir, "../../data/image-sizes.json"), "utf-8"));
  } catch { return {}; }
})();

/* 傳入以站根目錄為基準的路徑（例如 assets/team-office.jpg），
   回傳可直接放進 <img> 的 width/height 屬性字串；查不到就回空字串。 */
export function imgSize(src) {
  const raw = String(src || "").split("?")[0];
  const key = raw.replace(/^(\.\.\/)+/, "");
  const d = IMG_SIZES[key];
  if (d) return ` width="${d[0]}" height="${d[1]}"`;

  /* YouTube 縮圖的尺寸是固定的，不需要查表。
     沒有 width/height 的話，圖片載入前瀏覽器不知道要留多少空間，
     版面會往下跳（Core Web Vitals 的 CLS）。 */
  if (/i\d?\.ytimg\.com/.test(raw) || /ytimg\.com/.test(raw)) {
    if (/maxresdefault/.test(raw)) return ` width="1280" height="720"`;
    if (/hqdefault/.test(raw)) return ` width="480" height="360"`;
    if (/mqdefault/.test(raw)) return ` width="320" height="180"`;
    if (/sddefault/.test(raw)) return ` width="640" height="480"`;
  }

  /* SVG 的尺寸就寫在檔案裡，建置時讀一次就好（結果會快取）。
     文章封面有幾張是手繪的 SVG，不會被 optimize-images.js 掃到。 */
  if (key.endsWith(".svg")) {
    if (SVG_SIZES[key] !== undefined) return SVG_SIZES[key];
    let out = "";
    try {
      const txt = readFileSync(path.resolve(__layoutDir, "../../", key), "utf-8").slice(0, 600);
      const w = txt.match(/\swidth="(\d+)"/), h = txt.match(/\sheight="(\d+)"/);
      if (w && h) out = ` width="${w[1]}" height="${h[1]}"`;
      else {
        const vb = txt.match(/viewBox="[\d.]+ [\d.]+ ([\d.]+) ([\d.]+)"/);
        if (vb) out = ` width="${Math.round(+vb[1])}" height="${Math.round(+vb[2])}"`;
      }
    } catch { out = ""; }
    SVG_SIZES[key] = out;
    return out;
  }
  /* 最後一道：直接從檔案頭讀 JPEG／PNG 的尺寸。
     image-sizes.json 是 scripts/optimize-images.js 產生的，
     新上傳的圖片如果還沒跑過那支腳本就會查不到——
     與其等人記得去跑，不如建置時自己讀一次（結果會快取）。 */
  if (/\.(jpe?g|png)$/i.test(key)) {
    if (RASTER_SIZES[key] !== undefined) return RASTER_SIZES[key];
    let out = "";
    try {
      const buf = readFileSync(path.resolve(__layoutDir, "../../", key));
      const d = readRasterSize(buf);
      if (d) out = ` width="${d[0]}" height="${d[1]}"`;
    } catch { out = ""; }
    RASTER_SIZES[key] = out;
    return out;
  }
  return "";
}
const SVG_SIZES = {};
const RASTER_SIZES = {};

/* 只讀檔頭就好，不需要圖片處理套件。
   PNG：IHDR 固定在第 16 位元組起，寬高各 4 bytes big-endian。
   JPEG：逐段掃到 SOF0～SOF3（0xC0–0xC3）或 SOF5～SOF15，高寬在該段的第 5 位元組起。 */
function readRasterSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  }
  if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xFF) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      const isSOF = (marker >= 0xC0 && marker <= 0xCF)
        && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
      if (isSOF) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  }
  return null;
}

/* 列表用的縮圖：封面圖在首頁與列表頁只顯示成小方塊，
   載入 900px 的原圖是浪費。optimize-images.js 會為每張封面另外產一張
   640×427 的 -thumb.jpg。查不到縮圖時自動退回原圖，不會破圖。 */
export function thumbOf(src) {
  const s = String(src || "");
  if (!/\.(jpe?g|png)$/i.test(s)) return s;          // svg 之類的維持原樣
  const t = s.replace(/\.(jpe?g|png)$/i, "-thumb.jpg");
  const key = t.replace(/^(\.\.\/)+/, "");
  return IMG_SIZES[key] ? t : s;
}

export const esc = s => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/* 文章內文的輕量標記
 * ------------------------------------------------
 *   **粗體**        → <strong>
 *   [文字](網址)    → <a>
 *
 * 加連結支援的原因：文章要引用官方公告（學校、區公所、捷運、內政部）
 * 才站得住腳，也要連到站內的學區查詢、生活圈行情與社區頁。
 * 沒有連結語法的話，這些只能寫成一串裸網址，讀者不會點，
 * 爬蟲也抓不到「這一頁連去哪裡」的關係。
 *
 * 先 esc 再處理標記，所以內文裡的 < > & 不會變成 HTML。
 * 網址只允許 http(s)、站內相對路徑與錨點，避免 javascript: 之類的寫法。
 * 站外連結補 target 與 rel="noopener"，站內連結不加（同分頁開啟才順）。
 */
/* 另外放行同資料夾的純檔名（文章互連常寫成 other-post.html 或 other-post.html#faq-1）。
   原本只認 ./ 開頭，於是這類連結被當成「不認得的協定」原樣輸出，線上直接露出 [文字](檔名) 的原始碼。 */
const SAFE_HREF = /^(https?:\/\/|\/|\.{1,2}\/|#|[\w-]+\.html(#[\w-]+)?$)/;
/* 結構化資料只放純文字：FAQ 答案常寫成 Markdown（[文字](連結)、**粗體**），
   頁面上由 rich() 轉成 HTML，但寫進 JSON-LD 時要拿掉語法，否則 Google 與 AI 讀到的是原始碼。 */
export const ldPlain = (k, v) => typeof v === "string"
  ? v.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1")
  : v;
export const rich = s => esc(s)
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, text, href) => {
    /* esc 把 & 變成 &amp;，在 href 屬性裡本來就該是這樣，不用還原 */
    const raw = href.replace(/&amp;/g, "&");
    if (!SAFE_HREF.test(raw)) return whole;         /* 不認得的協定：原樣保留，方便發現寫錯 */
    const external = /^https?:\/\//.test(raw) && !raw.startsWith(SITE);
    return `<a href="${href}" class="text-orangeDeep underline underline-offset-2 hover:no-underline"`
      + (external ? ` target="_blank" rel="noopener noreferrer"` : "")
      + `>${text}</a>`;
  })
  .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-bold text-ink">$1</strong>');

export const fmtDate = d => String(d || "").replaceAll("-", ".");

export const today = () => new Date().toISOString().slice(0, 10);

/* 依 showFrom / showUntil 判斷建置當下要不要輸出 */
export function visible(b) {
  const t = today();
  if (b.showFrom && t < b.showFrom) return false;
  if (b.showUntil && t >= b.showUntil) return false;
  return true;
}

export const AUTO_NOTE = `<!--
  ⚠️ 這個檔案由 scripts/build-site.js 自動產生，請勿直接編輯。
  要修改內容請改 scripts/ 底下的樣板，或在後台編輯 data/ 裡的資料。
  直接改這個檔案，下次自動建置時會被覆蓋。
-->`;

/* ---------- head ---------- */
/* 搜尋結果的中文摘要大約顯示 80 字就被截斷，寫再長也只是被切掉，
   而且切在哪裡由 Google 決定，不如自己收尾。
   這裡在句號／頓號等自然停頓處收尾，找不到停頓點才硬切並加刪節號。
   注意：只影響 <meta description>，頁面上看得到的文案不受影響。 */
const DESC_MAX = 100;   // 上限
const DESC_MIN = 60;    // 收尾點不能早於這裡，否則摘要太短沒資訊量
export function clampDesc(s) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  if ([...t].length <= DESC_MAX) return t;
  const cut = [...t].slice(0, DESC_MAX).join("");
  const stop = Math.max(
    cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"),
    cut.lastIndexOf("；"), cut.lastIndexOf("，"), cut.lastIndexOf("、"),
  );
  if (stop >= DESC_MIN) return cut.slice(0, stop + 1).replace(/[，、；]$/, "。");
  return cut.replace(/[，、；。]$/, "") + "⋯";
}

/* ───────────────────────────────────────────────────────────
   標題的品牌後綴
   ───────────────────────────────────────────────────────────
   原本各頁都寫「…｜台灣房屋 澄果團隊」。中文在搜尋結果裡算全形寬度，
   Google 行動版約在 60 個半形寬度處截斷，而這個後綴本身就佔 19——
   實測 341 個可索引頁裡有 107 頁會被截掉結尾（文章 33、社區 32、
   建商 19、學區 12、生活圈 5）。被截時先消失的正好是後綴，
   等於品牌沒露出、關鍵字也被壓縮，兩頭落空。

   改用短後綴「｜澄果團隊」（寬度 10），超寬頁數降到 33。
   「台灣房屋」這個加盟品牌仍然出現在頁首、頁尾、關於頁，
   以及結構化資料的 brand / parentOrganization / alternateName 裡，
   搜尋引擎與 AI 判斷實體時讀得到，不依賴標題這一處。

   做法是在 head() 統一改寫，不去動十五個呼叫端——
   呼叫端照舊傳「…｜${BRAND.teamName}」，這裡換掉即可，
   日後新增頁面也不會漏。 */
const TITLE_SUFFIX_LONG = `｜${BRAND.teamName}`;
const TITLE_SUFFIX_SHORT = "｜澄果團隊";
export function titleWithBrand(title) {
  const t = String(title || "");
  return t.endsWith(TITLE_SUFFIX_LONG)
    ? t.slice(0, -TITLE_SUFFIX_LONG.length) + TITLE_SUFFIX_SHORT
    : t;
}

/* 依顯示寬度組標題。
   parts 由重要到次要排列，塞不下就從尾端丟，第一段一定保留。
   預算用的是 head() 實際會輸出的短後綴「｜澄果團隊」——
   各 builder 傳進來的是 BRAND.teamName（寬 19），但 head() 會把它換成
   寬 10 的短版，拿長版去算預算會少算九個寬度而白白丟掉資訊。 */
export function fitTitle(parts, limit = 60) {
  const list = parts.filter(Boolean);
  if (!list.length) return "";
  const suffix = dispWidth(TITLE_SUFFIX_SHORT);
  for (let keep = list.length; keep >= 1; keep--) {
    const t = list.slice(0, keep).join("");
    if (dispWidth(t) + suffix <= limit || keep === 1) return t;
  }
  return list[0];
}

export function head({ title, description, keywords, canonical, ogImage, ogType = "website", depth = 0, extra = "", jsonLd = [], noindex = false }) {
  const up = "../".repeat(depth);
  description = clampDesc(description);
  title = titleWithBrand(title);
  return `${AUTO_NOTE}
<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<link rel="icon" type="image/png" href="${up}assets/logo-icon-v2.png" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
${keywords ? `<meta name="keywords" content="${esc(keywords)}" />` : ""}
<link rel="canonical" href="${canonical}" />
${/* 404 之類的工具頁不需要被索引，但還是要讓爬蟲跟著頁內連結走，所以是 noindex,follow */""}
${noindex ? `<meta name="robots" content="noindex,follow" />` : ""}
<meta property="og:type" content="${ogType}" />
<meta property="og:site_name" content="${BRAND.teamName}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${canonical}" />
<meta property="og:image" content="${ogImage || `${SITE}/assets/logo-full.png`}" />
<meta property="og:locale" content="zh_TW" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${ogImage || `${SITE}/assets/logo-full.png`}" />
${extra}
${jsonLd.map(o => `<script type="application/ld+json">${JSON.stringify(o, ldPlain)}</script>`).join("\n")}

<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700;900&amp;family=IBM+Plex+Mono:wght@400;500;600&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="${up}assets/tailwind.css" />
<style>
  html { scroll-behavior: smooth; }
  /* 錨點跳轉時預留 sticky header 的高度，避免標題被蓋住 */
  section[id], article[id] { scroll-margin-top: 84px; }
  body { background:#F4F4F2; -webkit-font-smoothing:antialiased; }
  ::selection { background:#FD7305; color:#fff; }
  .display { font-weight:900; letter-spacing:-0.02em; line-height:1.25; }
  :focus-visible { outline:2px solid #FD7305; outline-offset:2px; }
  /* hidden 屬性預設是 display:none，但會被 Tailwind 的 flex/grid 等 display 類別蓋過。
     加上這條確保 hidden 一定生效。 */
  [hidden] { display: none !important; }
  details > summary { list-style: none; cursor: pointer; }
  details > summary::-webkit-details-marker { display: none; }
  details[open] .faq-plus { transform: rotate(45deg); }
  @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } * { transition: none !important; } }
</style>
</head>
<body class="font-sans text-ink">
<a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-3 focus:left-3 focus:bg-ink focus:text-white focus:px-4 focus:py-2 focus:rounded-sm">跳到主要內容</a>`;
}

/* ---------- 社群 icon ---------- */
export function socialLinks(variant = "light", size = "md") {
  const box = size === "sm" ? "w-9 h-9" : "w-10 h-10";
  const ic = size === "sm" ? "w-[17px] h-[17px]" : "w-[19px] h-[19px]";
  const st = variant === "dark"
    ? "border-white/25 text-white/70 hover:text-white hover:border-white hover:bg-white/10"
    : "border-line text-inkSoft hover:text-orangeDeep hover:border-orange";
  const cls = `${box} flex items-center justify-center border rounded-sm transition ${st}`;
  return `<div class="flex items-center gap-2">
    <a href="${BRAND.facebook}" target="_blank" rel="noopener noreferrer" aria-label="澄果團隊 Facebook" title="Facebook" class="${cls}">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="${ic}"><path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.85c0-2.52 1.5-3.91 3.77-3.91 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.78-1.63 1.57v1.89h2.78l-.44 2.91h-2.34V22c4.78-.76 8.44-4.92 8.44-9.94z"/></svg>
    </a>
    <a href="${BRAND.instagram}" target="_blank" rel="noopener noreferrer" aria-label="澄果團隊 Instagram" title="Instagram" class="${cls}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${ic}">
        <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.6" cy="6.4" r="1.1" fill="currentColor" stroke="none" /></svg>
    </a>
  </div>`;
}

/* ---------- Header ----------
   depth：0 = 根目錄，1 = notes/ videos/，2 = tools/xxx/
   hasBuyers：沒有買方需求時不顯示該項目
   isHome：這一頁「本身就是首頁」嗎。預設用 depth 推斷，但 404.html 也在根目錄
           卻不是首頁，若沿用推斷，#services 這類錨點會指向 404 自己而整組失效，
           所以 404 要明確傳 isHome: false。
*/
export function header({ depth = 0, hasBuyers = false, compact = false, isHome = depth === 0 } = {}) {
  const up = "../".repeat(depth);
  const home = isHome ? "" : `${up}index.html`;
  const nav = [
    [`${home}#services`, "服務項目"],
    [`${home}#areas`, "生活圈行情"],
    [`${up}communities/index.html`, "社區行情"],
    [`${home}#tools`, "試算工具"],
    ...(hasBuyers ? [[`${home}#buyers`, "買方需求"]] : []),
    /* 2026/12/25b 使用者指示：首頁主導覽（桌面與行動）也改連 FAQ 專區；首頁原 FAQ 區塊保留，頁尾的「常見問題」仍可跳到首頁區塊 */
    [`${up}faq/index.html`, "常見問題"],
    [`${up}notes/index.html`, "知識文章"],
    [`${up}videos/index.html`, "影片"],
  ];
  /* 看物件單獨拉出來，用外連樣式強調 */
  const listingLink = `<a href="${BRAND.officialSite}" target="_blank" rel="noopener noreferrer"
      class="inline-flex items-center gap-1.5 text-[15px] font-medium text-orangeDeep hover:text-orange whitespace-nowrap">
      看在售物件
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-3.5 h-3.5" aria-hidden="true">
        <path d="M7 17L17 7M17 7H9M17 7v8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </a>`;
  const width = compact ? "max-w-3xl" : "max-w-6xl";

  return `<header class="sticky top-0 z-50 bg-paper/95 backdrop-blur-sm border-b border-line">
  <div class="${width} mx-auto px-6 h-[68px] flex items-center justify-between">
    <a href="${isHome ? "#top" : up + "index.html"}" class="flex items-center gap-3 shrink-0 mr-6">
      <img src="${up}assets/logo-icon-v2.png" alt="" width="36" height="36" class="w-9 h-9 object-contain" />
      <span class="leading-tight">
        <span class="block font-mono text-[11px] tracking-[0.2em] text-inkFaint">TAIWAN REALTY</span>
        <span class="block text-[17px] font-bold tracking-tight text-ink">澄果團隊</span>
      </span>
    </a>
    ${compact ? "" : `<nav class="hidden xl:flex items-center gap-3 text-[15px] text-inkSoft whitespace-nowrap">
      ${nav.map(([h, l]) => `<a href="${h}" class="hover:text-ink transition">${l}</a>`).join("\n      ")}
      ${listingLink}
    </nav>`}
    ${/* 這一列的寬度預算：max-w-6xl 扣掉左右 px-6 之後，內容寬只有 1104px。
          原本 logo＋導覽列＋社群圖示＋LINE＋電話鈕要 1264px，超出 160px，
          在 1280–1400px 的螢幕會讓整頁橫向捲動、橘色電話鈕被切掉。
          解法：社群圖示移出 header（頁尾與手機選單仍然有），導覽列 gap-5→gap-3，
          兩顆按鈕 px-6/px-5→px-4，合計 1088px，留 16px 餘裕。
          之後要在這一列加東西，先確認加完不超過 1104px。 */""}
    <div class="hidden ${compact ? "sm" : "xl"}:flex items-center gap-4 shrink-0">
      ${BRAND.lineUrl ? `<a href="${BRAND.lineUrl}" target="_blank" rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 px-4 py-3 text-[15px] font-medium rounded-sm bg-[#06C755] text-white hover:opacity-90 transition whitespace-nowrap">
        ${LINE_ICON.replace("CLS", "w-5 h-5")}LINE 諮詢</a>` : ""}
      <a href="${BRAND.phoneHref}" class="inline-flex items-center px-4 py-3 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition whitespace-nowrap">來電諮詢 ${BRAND.phone}</a>
    </div>
    ${compact ? "" : `<button id="menuBtn" aria-label="開啟選單" aria-expanded="false"
      class="xl:hidden w-9 h-9 flex items-center justify-center border border-line rounded-sm">
      <span class="text-lg leading-none">☰</span>
    </button>`}
  </div>
  ${compact ? "" : `<div id="mobileMenu" hidden
    class="xl:hidden bg-surface border-t border-line overflow-y-auto overscroll-contain"
    style="max-height:calc(100vh - 68px)">
    <div class="px-6 py-4">
      <nav class="grid grid-cols-2 gap-x-4">
        ${[...nav, [`${home}#about`, "關於團隊"], [`${up}deals/index.html`, "近期成交"]]
          .map(([h, l]) => `<a href="${h}" class="menu-link text-[16px] text-inkSoft py-2.5 border-b border-line">${l}</a>`).join("\n        ")}
      </nav>
      <div class="py-3">${listingLink}</div>
      <a href="${BRAND.phoneHref}" class="flex items-center justify-center px-6 py-3 text-[15px] font-medium rounded-sm bg-orange text-white">來電諮詢 ${BRAND.phone}</a>
      ${BRAND.lineUrl ? `<a href="${BRAND.lineUrl}" target="_blank" rel="noopener noreferrer"
        class="flex items-center justify-center gap-1.5 mt-2 px-6 py-3 text-[15px] font-medium rounded-sm bg-[#06C755] text-white">
        ${LINE_ICON.replace("CLS", "w-5 h-5")}LINE 諮詢</a>` : ""}
      <div class="pt-4 pb-1">${socialLinks("light")}</div>
    </div>
  </div>`}
</header>`;
}

/* ---------- 聯絡表單 ----------
   靜態網站沒有後端，透過 Web3Forms 把內容寄到指定信箱。
   金鑰設定在 BRAND.formKey，留空時顯示提示而不渲染表單。

   個資法：蒐集姓名電話屬特定目的蒐集，必須有告知事項與同意勾選。
   下方的告知內容請由澄果團隊確認後再上線。
*/
const FIELD_CLS = "w-full bg-white/5 border border-white/20 rounded-sm px-4 py-2.5 " +
  "text-[15px] text-white placeholder-white/35 focus:border-orange focus:bg-white/10 outline-none transition";
const LABEL_CLS = "block font-mono text-[12px] tracking-wider text-white/50 mb-1.5";

export function contactForm() {
  if (!BRAND.formKey) {
    return `<div class="border border-white/15 rounded-sm p-7">
      <h3 class="text-[18px] font-bold text-white mb-3">留下聯絡方式</h3>
      <p class="text-[15px] leading-[1.9] text-white/60">
        線上表單準備中。想詢問任何問題，歡迎直接來電
        <a href="${BRAND.phoneHref}" class="text-orange hover:underline">${BRAND.phone}</a>，
        ${BRAND.lineUrl ? `或加 <a href="${BRAND.lineUrl}" target="_blank" rel="noopener noreferrer" class="text-orange hover:underline">LINE</a>，` : "或透過 "}
        <a href="${BRAND.facebook}" target="_blank" rel="noopener noreferrer" class="text-orange hover:underline">Facebook</a>
        與 <a href="${BRAND.instagram}" target="_blank" rel="noopener noreferrer" class="text-orange hover:underline">Instagram</a> 私訊我們。
      </p>
    </div>`;
  }

  return `<div id="estimate" class="border border-white/15 rounded-sm p-7 scroll-mt-24">
  <div class="font-mono text-[12px] tracking-[0.18em] text-orange uppercase mb-2">Free Valuation</div>
  <h3 class="text-[18px] font-bold text-white">免費估價，也可以只是先問</h3>
  <p class="text-[14px] leading-[1.85] text-white/55 mt-2">
    我們用你那一戶所在社區的逐筆實價登錄成交，挑樓層、坪數與車位條件相近的來比，抓出合理的價格區間，並說明判斷依據。
    <strong class="text-white/80">不收費，也不需要先簽委託。</strong>
  </p>
  <p class="text-[14px] leading-[1.85] text-white/55 mt-2">
    不方便講電話也沒關係，填一下需求，我們會挑你方便的時段聯絡。
  </p>

  <form id="contactForm" class="mt-6 space-y-4" novalidate>
    <input type="hidden" name="access_key" value="${BRAND.formKey}" />
    <input type="hidden" name="subject" value="澄果團隊官網｜客戶諮詢" />
    <input type="hidden" name="from_name" value="澄果團隊官網" />
    <!-- 蜜罐欄位：機器人會填，真人看不到，用來擋垃圾訊息 -->
    <input type="checkbox" name="botcheck" class="hidden" style="display:none" tabindex="-1" autocomplete="off" />

    <div class="grid sm:grid-cols-2 gap-4">
      <div>
        <label class="${LABEL_CLS}" for="cf-name">稱呼 <span class="text-orange">*</span></label>
        <input id="cf-name" name="稱呼" required maxlength="30" class="${FIELD_CLS}" placeholder="王先生 / 陳小姐" />
      </div>
      <div>
        <label class="${LABEL_CLS}" for="cf-phone">聯絡電話 <span class="text-orange">*</span></label>
        <input id="cf-phone" name="聯絡電話" required type="tel" inputmode="tel" maxlength="20"
          class="${FIELD_CLS}" placeholder="09xx-xxx-xxx" />
      </div>
    </div>

    <div class="grid sm:grid-cols-2 gap-4">
      <div>
        <label class="${LABEL_CLS}" for="cf-line">LINE ID（選填）</label>
        <input id="cf-line" name="LINE ID" maxlength="40" class="${FIELD_CLS}" placeholder="習慣用 LINE 聯絡再填" />
      </div>
      <div>
        <label class="${LABEL_CLS}" for="cf-email">Email（選填）</label>
        <input id="cf-email" name="Email" type="email" maxlength="80" class="${FIELD_CLS}" placeholder="要收書面資料再填" />
      </div>
    </div>

    <div class="grid sm:grid-cols-2 gap-4">
      <div>
        <label class="${LABEL_CLS}" for="cf-type">需求類型</label>
        <select id="cf-type" name="需求類型" class="${FIELD_CLS}">
          ${["我要賣房", "我要買房", "想先估價", "換屋規劃", "其他"]
            .map(o => `<option value="${o}" class="text-ink">${o}</option>`).join("")}
        </select>
      </div>
      <div>
        <label class="${LABEL_CLS}" for="cf-time">方便聯絡的時段</label>
        <select id="cf-time" name="方便聯絡時段" class="${FIELD_CLS}">
          ${["都可以", "上午 9-12 點", "下午 1-6 點", "晚上 6-9 點", "假日"]
            .map(o => `<option value="${o}" class="text-ink">${o}</option>`).join("")}
        </select>
      </div>
    </div>

    <!-- 需求類型選「想先估價」或「我要賣房」時才展開。
         估價要的是社區、樓層、坪數與車位，不先問，就得再來回一輪，
         每多一次來回就流失一批人。 -->
    <div id="cf-estimate-fields" hidden class="border-l-2 border-orange/60 pl-5 space-y-4 pt-1">
      <p class="text-[13px] leading-[1.8] text-white/50">
        下面四欄填了，我們回電時就能直接給你區間；不確定的可以留空。
      </p>
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="${LABEL_CLS}" for="cf-comm">社區名稱或地址</label>
          <input id="cf-comm" name="社區或地址" maxlength="60" class="${FIELD_CLS}" placeholder="例如：美術白天鵝 / 美術東四路690號" />
        </div>
        <div>
          <label class="${LABEL_CLS}" for="cf-floor">樓層／總樓層</label>
          <input id="cf-floor" name="樓層" maxlength="20" class="${FIELD_CLS}" placeholder="例如：12／24" />
        </div>
      </div>
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="${LABEL_CLS}" for="cf-ping">權狀坪數</label>
          <input id="cf-ping" name="權狀坪數" maxlength="20" class="${FIELD_CLS}" placeholder="例如：38.5 坪" />
        </div>
        <div>
          <label class="${LABEL_CLS}" for="cf-park">車位</label>
          <select id="cf-park" name="車位" class="${FIELD_CLS}">
            ${["未選擇", "有．平面", "有．機械", "沒有車位", "不確定"]
              .map(o => `<option value="${o}" class="text-ink">${o}</option>`).join("")}
          </select>
        </div>
      </div>
    </div>

    <div>
      <label class="${LABEL_CLS}" for="cf-msg">想詢問的內容</label>
      <textarea id="cf-msg" name="詢問內容" rows="3" maxlength="500" class="${FIELD_CLS}"
        placeholder="例如：想知道美術館特區三房的行情，預算 1,500 萬左右"></textarea>
    </div>

    <!-- 個資法第20條第2項：行銷須另行取得同意，預設不勾選 -->
    <label for="cf-marketing" class="flex items-start gap-2.5 cursor-pointer select-none">
      <input id="cf-marketing" name="行銷同意" type="checkbox" value="同意"
        class="mt-[3px] w-4 h-4 shrink-0 accent-[#FD7305] cursor-pointer" />
      <span class="text-[13px] leading-[1.75] text-white/50">
        我願意收到澄果團隊的房市行情、新案與活動資訊（不勾選不影響本次諮詢，日後也可隨時來電免費取消）
      </span>
    </label>

    <!-- 個資法第7條第4項：同意之舉證責任在蒐集者，隨表單一併送出同意時間 -->
    <input type="hidden" id="cf-consent-at" name="同意告知事項時間" value="" />

    <button type="submit" id="cf-submit"
      class="w-full inline-flex items-center justify-center px-7 py-3.5 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition disabled:opacity-50">
      送出
    </button>

    <p class="text-[13px] leading-[1.8] text-white/45">
      送出前會顯示
      <button type="button" id="cf-privacy-open" class="text-orange/80 hover:text-orange hover:underline">個資蒐集告知事項</button>
      ，同意後才會送出。
    </p>

    <p id="cf-status" class="text-[14px] leading-[1.8]" role="status" aria-live="polite"></p>
  </form>
</div>

<!-- 個資告知事項 -->
<div id="cf-privacy" hidden class="fixed inset-0 z-[110] bg-ink/90 flex items-center justify-center p-4 md:p-10">
  <div class="bg-surface text-ink rounded-sm max-w-2xl w-full max-h-[85vh] overflow-y-auto">
    <div class="p-8">
      <h3 class="display text-[20px] mb-5">個人資料蒐集、處理及利用告知事項</h3>
      <div class="space-y-4 text-[15px] leading-[1.9] text-inkSoft">
        <p>依《個人資料保護法》第 8 條規定，${BRAND.legalName}（以下稱本公司）於蒐集您的個人資料前，謹告知下列事項：</p>
        <div>
          <div class="font-bold text-ink mb-1">一、蒐集目的</div>
          <p>040 行銷、069 契約、類似契約或其他法律關係事務、090 消費者、客戶管理與服務、181 其他經營合於營業登記項目所定之業務。
             具體而言為不動產仲介服務、客戶管理與服務、行銷業務聯繫，以及回覆您的諮詢需求。</p>
        </div>
        <div>
          <div class="font-bold text-ink mb-1">二、蒐集的個人資料類別</div>
          <p>C001 辨識個人者（您主動提供的姓名或稱呼、聯絡電話、LINE ID、電子郵件位址）、
             C002 辨識財務者（您主動提供的預算等資訊），以及您於本表單填寫的需求內容。</p>
        </div>
        <div>
          <div class="font-bold text-ink mb-1">三、利用期間、地區、對象及方式</div>
          <p>期間：未成交之諮詢資料，保存至最後聯繫日起 2 年；已成交案件之相關資料，保存至契約成立日起 5 年。
             期限屆至後本公司將刪除或停止處理利用，法令另有規定者從其規定。<br />
             地區：中華民國境內；惟本公司使用之線上表單服務供應商（Web3Forms）之伺服器可能位於境外，您送出表單即同時同意此項傳輸。<br />
             對象：本公司及所屬經紀人員；前述線上表單服務供應商（僅作訊息轉寄，不作其他利用）；
             及您委託本公司進行不動產交易時，為完成該交易所必要之履約協力單位（地政士、金融機構、不動產估價師等）。
             除上述及法令規定外，非經您同意不會提供予其他第三人。<br />
             方式：以電話、簡訊、LINE、電子郵件或其他通訊軟體與您聯繫，並於前述蒐集目的範圍內使用。</p>
        </div>
        <div>
          <div class="font-bold text-ink mb-1">四、您得行使的權利</div>
          <p>依個資法第 3 條，您得向本公司請求查詢、閱覽、製給複製本、補充或更正、停止蒐集處理利用，或請求刪除您的個人資料；
             本項權利不得預先拋棄，亦不得以特約限制。查詢、閱覽或製給複製本，本公司得酌收必要成本費用。</p>
          <p class="mt-2">另依個資法第 20 條第 2 項，您得隨時免費表示拒絕接受行銷，本公司於接獲通知後將立即停止利用您的個人資料進行行銷。</p>
          <p class="mt-2">行使上述權利，請來電 <a href="${BRAND.phoneHref}" class="text-orangeDeep hover:underline">${BRAND.phone}</a> 或親洽本公司辦理。</p>
        </div>
        <div>
          <div class="font-bold text-ink mb-1">五、不提供個人資料的影響</div>
          <p>本表單為選擇性填寫。若不提供聯絡方式，本公司將無法與您聯繫或提供相關服務，但不影響您以電話等其他方式洽詢。</p>
        </div>
      </div>
      <div class="mt-7 flex flex-wrap gap-3">
        <button type="button" id="cf-privacy-agree"
          class="inline-flex items-center px-7 py-3 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition">
          我已閱讀並同意，送出
        </button>
        <button type="button" id="cf-privacy-close"
          class="inline-flex items-center px-7 py-3 text-[15px] font-medium rounded-sm border border-line text-ink hover:bg-paper transition">
          再想一下
        </button>
      </div>
    </div>
  </div>
</div>`;
}

/* ---------- Footer ---------- */
/* LINE 官方帳號的品牌圖示，導覽列與浮動按鈕共用 */
export const LINE_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="CLS"><path d="M12 2C6.48 2 2 5.73 2 10.32c0 4.11 3.55 7.55 8.35 8.2.32.07.77.22.88.5.1.25.07.65.03.9l-.14.85c-.4.25-.2.98.86.53 1.06-.44 5.72-3.37 7.8-5.77C21.4 13.7 22 12.06 22 10.32 22 5.73 17.52 2 12 2zM8.1 13.1H6.05c-.3 0-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54s.54.24.54.54v3.55H8.1c.3 0 .54.24.54.54s-.24.54-.54.54zm2.13-.54c0 .3-.24.54-.54.54s-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54s.54.24.54.54v4.09zm4.9 0c0 .23-.15.44-.37.51a.6.6 0 0 1-.17.03.53.53 0 0 1-.43-.22l-2.1-2.85v2.53c0 .3-.24.54-.54.54s-.54-.24-.54-.54V8.47c0-.23.15-.44.37-.51a.55.55 0 0 1 .6.19l2.1 2.86V8.47c0-.3.25-.54.55-.54s.53.24.53.54v4.09zm3.3-2.59c.3 0 .54.24.54.54s-.24.55-.54.55h-1.51v.96h1.51c.3 0 .54.24.54.54s-.24.54-.54.54h-2.05c-.3 0-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54h2.05c.3 0 .54.24.54.54s-.24.55-.54.55h-1.51v.95h1.51z"/></svg>`;

/* 手機版右下角的浮動 LINE 按鈕。
   ------------------------------------------------
   為什麼只給手機：手機點 LINE 會直接開 App，是轉換率最高的入口；
   桌機畫面寬，浮動元件反而擋內容，桌機的入口放在導覽列。
   捲到頁尾時自動淡出，否則會蓋住頁尾的聯絡按鈕與表單送出鈕。
   未設定 lineUrl 時整段不輸出。 */
function lineFab() {
  if (!BRAND.lineUrl) return "";
  return `<a id="lineFab" href="${BRAND.lineUrl}" target="_blank" rel="noopener noreferrer"
  aria-label="用 LINE 詢問"
  class="xl:hidden fixed right-4 bottom-4 z-40 w-14 h-14 flex items-center justify-center rounded-full bg-[#06C755] text-white shadow-lg transition-opacity duration-300">
  ${LINE_ICON.replace("CLS", "w-8 h-8")}
</a>
<script>
  /* 捲到頁尾就把浮動按鈕淡出，避免蓋住頁尾的按鈕 */
  (function () {
    var fab = document.getElementById("lineFab");
    var foot = document.querySelector("footer");
    if (!fab || !foot || !("IntersectionObserver" in window)) return;
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        fab.style.opacity = e.isIntersecting ? "0" : "1";
        fab.style.pointerEvents = e.isIntersecting ? "none" : "auto";
      });
    }, { rootMargin: "0px" }).observe(foot);
  })();
</script>`;
}

export function footer({ depth = 0, hasBuyers = false, compact = false, isHome = depth === 0 } = {}) {
  const up = "../".repeat(depth);
  const home = isHome ? "" : `${up}index.html`;
  const width = compact ? "max-w-3xl" : "max-w-6xl";
  const links = [
    [`${home}#services`, "服務項目"],
    /* 首頁用錨點直接捲到該段；其他頁面指向彙整頁，順便給 /areas/ 與 /tools/ 內部連結 */
    [isHome ? "#areas" : `${up}areas/index.html`, "生活圈行情"], [`${up}about/index.html`, "關於團隊"],
    [isHome ? "#tools" : `${up}tools/index.html`, "試算工具"], [`${up}notes/index.html`, "知識文章"],
    [`${up}videos/index.html`, "影片"], [`${up}deals/index.html`, "近期成交"],
    [`${up}schools/index.html`, "學區總覽"], [`${up}developers/index.html`, "建商總覽"],
    ...(hasBuyers ? [[`${home}#buyers`, "買方需求"]] : []),
    [`${home}#faq`, "常見問題"],
  ];

  if (compact) {
    return `${lineFab()}
<footer class="border-t border-line">
  <div class="${width} mx-auto px-6 py-8 font-mono text-[12px] text-inkFaint flex flex-wrap gap-x-6 gap-y-2 justify-between">
    <span>© ${new Date().getFullYear()} ${BRAND.legalName}　統一編號 ${BRAND.taxId}</span>
    <span class="flex flex-wrap gap-x-6 gap-y-2">
      <a href="${BRAND.officialSite}" target="_blank" rel="noopener noreferrer" class="text-orangeDeep hover:text-orange">看在售物件 ↗</a>
      <a href="${up}index.html" class="hover:text-orangeDeep">回首頁</a>
    </span>
  </div>
</footer>
</body>
</html>`;
  }

  return `${lineFab()}
<footer id="contact" class="bg-ink text-white/75">
  <div class="max-w-6xl mx-auto px-6 py-16 grid md:grid-cols-12 gap-10">
    <div class="md:col-span-7">
      <h2 class="display text-2xl text-white">先聊聊，不用急著決定</h2>
      <p class="mt-5 text-[16px] leading-[2] max-w-md">
        不論是想知道自己的預算能買哪一區，或是手上房子現在值多少，都可以先問。我們會用實際成交資料回答你。
      </p>
      <div class="mt-8 flex flex-wrap gap-3">
        <a href="${BRAND.phoneHref}" class="inline-flex items-center px-7 py-3.5 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition">來電諮詢 ${BRAND.phone}</a>
        ${BRAND.lineUrl ? `<a href="${BRAND.lineUrl}" target="_blank" rel="noopener noreferrer"
          class="inline-flex items-center gap-2 px-7 py-3.5 text-[15px] font-medium rounded-sm bg-[#06C755] text-white hover:opacity-90 transition">
          <svg viewBox="0 0 24 24" fill="currentColor" class="w-5 h-5" aria-hidden="true"><path d="M12 2C6.48 2 2 5.73 2 10.32c0 4.11 3.55 7.55 8.35 8.2.32.07.77.22.88.5.1.25.07.65.03.9l-.14.85c-.4.25-.2.98.86.53 1.06-.44 5.72-3.37 7.8-5.77C21.4 13.7 22 12.06 22 10.32 22 5.73 17.52 2 12 2zM8.1 13.1H6.05c-.3 0-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54s.54.24.54.54v3.55H8.1c.3 0 .54.24.54.54s-.24.54-.54.54zm2.13-.54c0 .3-.24.54-.54.54s-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54s.54.24.54.54v4.09zm4.9 0c0 .23-.15.44-.37.51a.6.6 0 0 1-.17.03.53.53 0 0 1-.43-.22l-2.1-2.85v2.53c0 .3-.24.54-.54.54s-.54-.24-.54-.54V8.47c0-.23.15-.44.37-.51a.55.55 0 0 1 .6.19l2.1 2.86V8.47c0-.3.25-.54.55-.54s.53.24.53.54v4.09zm3.3-2.59c.3 0 .54.24.54.54s-.24.55-.54.55h-1.51v.96h1.51c.3 0 .54.24.54.54s-.24.54-.54.54h-2.05c-.3 0-.54-.24-.54-.54V8.47c0-.3.24-.54.54-.54h2.05c.3 0 .54.24.54.54s-.24.55-.54.55h-1.51v.95h1.51z"/></svg>
          LINE 諮詢
        </a>` : ""}
        <a href="${BRAND.officialSite}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center px-7 py-3.5 text-[15px] font-medium rounded-sm border border-white/30 text-white hover:bg-white hover:text-ink transition">看在售物件 ↗</a>
      </div>
      <nav aria-label="頁尾導覽" class="flex flex-wrap gap-x-6 gap-y-2 mt-8 text-[14px]">
        ${links.map(([h, l]) => `<a href="${h}" class="hover:text-orange transition">${l}</a>`).join("\n        ")}
      </nav>
      <div class="mt-8">${socialLinks("dark")}</div>
    </div>
    <div class="md:col-span-5">
      ${contactForm()}
    </div>
  </div>

  <div class="border-t border-white/10">
    <div class="max-w-6xl mx-auto px-6 py-6 font-mono text-[13px] text-white/55 flex flex-wrap gap-x-8 gap-y-1">
      <span class="text-white/80">${BRAND.teamName}</span>
      <span>${BRAND.legalName}</span>
      <span>${BRAND.address}</span>
      <span><a href="${BRAND.phoneHref}" class="hover:text-orange transition">${BRAND.phone}</a></span>
    </div>
  </div>

  <div class="border-t border-white/10">
    <div class="max-w-6xl mx-auto px-6 py-5 font-mono text-[12px] text-white/55 flex flex-wrap gap-x-6 gap-y-1 justify-between">
      <span>© ${new Date().getFullYear()} ${BRAND.legalName}　統一編號 ${BRAND.taxId}　${BRAND.franchiseName}</span>
      <span>行情資料來源：內政部不動產交易實價查詢服務網</span>
    </div>
  </div>
</footer>

<script>
  /* 聯絡表單：送到 Web3Forms，全程原生 JavaScript */
  (function () {
    var form = document.getElementById("contactForm");
    if (!form) return;

    var status = document.getElementById("cf-status");
    var submit = document.getElementById("cf-submit");

    /* 需求類型選到估價或賣房時，展開估價需要的欄位。
       先問社區、樓層、坪數與車位，回電時就能直接給區間，
       不用再來回一輪。帶 #estimate 進站的也直接幫他展開。 */
    (function () {
      var type = document.getElementById("cf-type");
      var extra = document.getElementById("cf-estimate-fields");
      if (!type || !extra) return;
      var fields = extra.querySelectorAll("input, select, textarea");
      function sync() {
        var v = type.value;
        var on = (v === "想先估價" || v === "我要賣房" || v === "換屋規劃");
        if (on) extra.removeAttribute("hidden");
        else extra.setAttribute("hidden", "");
        /* 收合時把欄位停用，買方的詢問信就不會多出四個空欄位 */
        for (var i = 0; i < fields.length; i++) fields[i].disabled = !on;
      }
      type.addEventListener("change", sync);
      /* 從文章或其他頁面連 #estimate 過來的，預設就是要估價 */
      if (location.hash === "#estimate") {
        type.value = "想先估價";
        var box = document.getElementById("estimate");
        if (box) setTimeout(function () { box.scrollIntoView({ block: "start" }); }, 60);
      }
      sync();
    })();
    var modal = document.getElementById("cf-privacy");
    var agreed = false;          // 這次工作階段是否已同意告知事項
    var pendingSubmit = false;   // 是否因為要看告知事項而暫停送出

    function openModal(pending) {
      pendingSubmit = !!pending;
      modal.removeAttribute("hidden");
      document.body.style.overflow = "hidden";
    }
    function closeModal() {
      modal.setAttribute("hidden", "");
      document.body.style.overflow = "";
    }

    /* 主動點連結查看：只是閱讀，不會觸發送出 */
    document.getElementById("cf-privacy-open").addEventListener("click", function () {
      openModal(false);
    });
    document.getElementById("cf-privacy-close").addEventListener("click", function () {
      closeModal();
      if (pendingSubmit) {
        pendingSubmit = false;
        say("需要同意告知事項才能送出。你也可以直接來電 ${BRAND.phone}。");
      }
    });
    document.getElementById("cf-privacy-agree").addEventListener("click", function () {
      agreed = true;
      /* 個資法第7條第4項：同意的舉證責任在蒐集者，把同意時間隨表單送出留存 */
      var stamp = document.getElementById("cf-consent-at");
      if (stamp) {
        var d = new Date();
        function p(n) { return (n < 10 ? "0" : "") + n; }
        stamp.value = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
          " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()) +
          "（本地時間，UTC" + (d.getTimezoneOffset() > 0 ? "-" : "+") +
          p(Math.abs(d.getTimezoneOffset()) / 60 | 0) + "）";
      }
      closeModal();
      if (pendingSubmit) { pendingSubmit = false; send(); }
    });
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !modal.hasAttribute("hidden")) closeModal();
    });

    function say(msg, ok) {
      status.textContent = msg;
      status.className = "text-[14px] leading-[1.8] " + (ok ? "text-orange" : "text-white/70");
    }

    function send() {
      submit.disabled = true;
      submit.textContent = "送出中…";
      say("");

      fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify((function () {
          var payload = Object.fromEntries(new FormData(form));
          /* 未勾選的 checkbox 不會進 FormData，明確寫成「不同意」才有紀錄可查 */
          var mk = document.getElementById("cf-marketing");
          payload["行銷同意"] = (mk && mk.checked) ? "同意" : "不同意";
          return payload;
        })()),
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.success) throw new Error(d.message || "送出失敗");
          form.reset();
          agreed = false;   /* 下一次送出仍需再次同意 */
          say("已收到你的訊息，我們會盡快與你聯絡。急件請直接來電 ${BRAND.phone}。", true);
          submit.textContent = "已送出";
        })
        .catch(function () {
          say("送出時發生問題，請稍後再試，或直接來電 ${BRAND.phone}。");
          submit.disabled = false;
          submit.textContent = "送出";
        });
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();

      var name = form.querySelector("#cf-name").value.trim();
      var phone = form.querySelector("#cf-phone").value.trim();

      if (!name) { say("請填寫稱呼"); form.querySelector("#cf-name").focus(); return; }
      if (!phone) { say("請填寫聯絡電話"); form.querySelector("#cf-phone").focus(); return; }
      /* 電話只做寬鬆檢查：市話、手機、含分機或連字號都放行 */
      if (phone.replace(/[^0-9]/g, "").length < 8) {
        say("電話號碼看起來不完整，請再確認一次"); form.querySelector("#cf-phone").focus(); return;
      }

      /* 資料填妥後才顯示告知事項，同意即接著送出 */
      if (!agreed) { openModal(true); return; }
      send();
    });
  })();

  /* 手機選單：純原生，不依賴框架 */
  (function () {
    var btn = document.getElementById("menuBtn");
    var menu = document.getElementById("mobileMenu");
    if (!btn || !menu) return;

    function setOpen(open) {
      if (open) {
        menu.removeAttribute("hidden");
        btn.setAttribute("aria-expanded", "true");
        btn.firstElementChild.textContent = "✕";
      } else {
        menu.setAttribute("hidden", "");
        btn.setAttribute("aria-expanded", "false");
        btn.firstElementChild.textContent = "☰";
      }
    }

    btn.addEventListener("click", function () { setOpen(menu.hasAttribute("hidden")); });

    /* 點選單項目後自動關閉，否則跳到區塊時畫面仍被選單蓋住 */
    menu.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function () { setOpen(false); });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !menu.hasAttribute("hidden")) setOpen(false);
    });

    /* 視窗放大到桌機寬度時，把選單收起來，避免殘留 */
    window.addEventListener("resize", function () {
      if (window.innerWidth >= 1280 && !menu.hasAttribute("hidden")) setOpen(false);
    });
  })();
</script>
</body>
</html>`;
}

/* ---------- 區塊標題 ---------- */
export function sectionHead(label, title, note) {
  return `<div class="mb-10">
    <div class="font-mono text-[11px] tracking-[0.18em] text-orangeDeep uppercase mb-3">${esc(label)}</div>
    <h2 class="display text-2xl md:text-[28px] text-ink">${esc(title)}</h2>
    ${note ? `<p class="mt-4 text-[16px] text-inkSoft leading-[1.9] max-w-3xl">${esc(note)}</p>` : ""}
    <div class="mt-6 h-px bg-line"></div>
  </div>`;
}
