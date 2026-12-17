/**
 * 澄果團隊｜常見問題彙整頁 /faq/
 * ------------------------------------------------
 * 把 24 篇文章裡的 133 題 FAQ 集中成一頁，依主題分組。
 *
 * 設計取捨：
 *   這一頁只放「問題 + 一句話直答 + 連到完整說明」，不整段複製文章的答案。
 *   理由有兩個——完整複製會和文章頁形成大量重複內容；而 AI 搜尋引擎要的是
 *   一個能直接引用的短答，長篇論證它自己會去文章頁取。
 *   直答取自該題答案的第一句（文章的 FAQ 都是先給結論再解釋），
 *   太短時補第二句，確保能獨立成立。
 *
 * 社區頁的 1,000 多題 FAQ 刻意不收：它們是同型模板題（每個社區 4–5 題），
 * 放上來只會稀釋這一頁，對搜尋與 AI 都沒有幫助。
 *
 * ⚠️ 產生出來的 HTML 不要直接編輯，會被覆蓋。
 */

import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE, BRAND, esc, head, header, footer, orgRef } from "./lib/layout.js";
import { webSlug, fillStats } from "./build-articles.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

/* markdown 連結與粗體在這一頁不需要，轉成純文字 */
const plain = t => String(t || "")
  .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  .replace(/\*\*/g, "")
  .trim();

/* 取前幾句當直答。
 *
 * 2026/12 改寫。舊版是 `t.match(/^(.{8,90}?[。！？])/)`，第一句若不在 8～90 字之間
 * 就退回 `t.slice(0, 80)` 硬切——切在句子中間，甚至切在數字中間：
 *   「…調整為 2.125%、2.5%、4」「…新北市 7,000 萬元以上（原 6,00」
 * 「有。重貼現率…」這種開頭最容易中招：「有。」只有 2 字不到下限，
 * 下一個句號又遠超過 90 字，兩邊都不符合就掉進硬切。
 *
 * 新作法：先切成句子，一句一句加到夠長為止；真的遇到超長的單句，
 * 才在標點處軟切並補上刪節號，而且絕不切在數字、百分比或括號中間。
 */
const MIN = 22;   // 太短看不出在回答什麼
const MAX = 120;  // 再長就該點進文章看全文

/* 依句末標點切句，標點留在句尾。
   引號與括號裡面的句號不算句子結束——法條引文常常是
   「土地因與公路無適宜之聯絡…得通行周圍地以至公路。」
   在裡面斷開就會切出沒有關閉的半截引文。 */
const PAIRS = { "「": "」", "『": "』", "（": "）", "(": ")", "《": "》", "〈": "〉" };
const CLOSERS = new Set(Object.values(PAIRS));
function sentences(t) {
  const out = [];
  const stack = [];
  let buf = "";
  for (const ch of t) {
    buf += ch;
    if (PAIRS[ch]) stack.push(PAIRS[ch]);
    else if (CLOSERS.has(ch) && stack[stack.length - 1] === ch) stack.pop();
    else if (!stack.length && /[。！？]/.test(ch)) { out.push(buf.trim()); buf = ""; }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

/* 收尾檢查：萬一來源本身的括號就不成對，把沒關的那一個連同後面一起去掉 */
function balance(s) {
  for (const [open, close] of Object.entries(PAIRS)) {
    let o = s.lastIndexOf(open);
    while (o >= 0 && s.indexOf(close, o) < 0) {
      s = s.slice(0, o).replace(/[，、；：\s]+$/u, "");
      o = s.lastIndexOf(open);
    }
  }
  return s;
}

/* 超長單句的軟切：在標點處斷開，補刪節號，不切壞數字與括號 */
function softCut(s, max) {
  if (s.length <= max) return s;
  let cut = -1;
  // 在上限內找最後一個可以斷開的標點
  for (const m of s.slice(0, max).matchAll(/[，、；：]/g)) cut = m.index;
  // 找不到標點，或斷點太靠前（會變成沒資訊的殘句），就退回上限位置
  if (cut < max * 0.5) cut = max;

  let out = s.slice(0, cut);

  /* 括號若只開沒關，整段切到那個開括號之前，
     免得出現「（原 6,00」這種半截括號。 */
  for (const [open, close] of [["（", "）"], ["(", ")"], ["「", "」"], ["《", "》"]]) {
    const o = out.lastIndexOf(open);
    if (o >= 0 && out.indexOf(close, o) < 0) out = out.slice(0, o);
  }

  /* 數字、百分比、金額不可以切一半：
     若結尾落在數字串（含千分位、小數點）或其後綴上，往前退到該數字之前。 */
  out = out.replace(/[\d][\d,.]*\s*(%|％|萬元?|億元?|成|個百分點)?$/u, "");

  out = out.replace(/[，、；：\s]+$/u, "");
  return out ? out + "…" : s.slice(0, max) + "…";
}

/* export 是給稽核用的：稽核會拿 articles.json 重算一次摘要，
   跟建置出來的 faq/index.html 比對，藉此抓出「產出比資料舊」的情況
   （2026/12/17 發生過：兩個建置同時在跑，舊資料那個比較晚推，把新的蓋掉）。 */
export function shortAnswer(text) {
  const t = plain(text);
  if (!t) return "";
  const parts = sentences(t);
  if (!parts.length) return softCut(t, MAX);

  let s = parts[0];
  /* 第一句太短（例如只有「有。」「不可以。」）就把下一句接上來，
     接到夠長、或接下去會超過上限為止。 */
  for (let i = 1; i < parts.length && s.length < MIN; i++) {
    if (s.length + parts[i].length > MAX) break;
    s += parts[i];
  }
  /* 單一長句本身就超過上限時才軟切。 */
  return balance(s.length > MAX ? softCut(s, MAX) : s);
}

/* 文章分類 → 這一頁的分組（順序就是頁面上的順序） */
const GROUPS = [
  ["買房入門", ["首購"]],
  ["選屋與行情", ["選屋", "生活圈"]],
  ["貸款", ["貸款"]],
  ["賣房", ["賣房"]],
  ["稅務與換屋", ["稅務", "換屋"]],
];

export function buildFaq({ articles = [], hasBuyers = false, dataUpdated = "" } = {}) {
  /* 收集：每題記下來源文章與錨點 */
  const items = [];
  articles.filter(a => !a.draft).forEach(a => {
    (a.faq || []).forEach((f, i) => {
      items.push({
        q: plain(fillStats(f.q)),
        /* 摘要的優先順序：
             1. 文章自己寫的 faq[].short —— 需要獨立成立、又不能漏掉限制條件的題目用這個
             2. 沒寫才從答案自動擷取前幾句
           自動擷取碰到「法規有變、第一句只講結論、限制條件在第二三句」的題目時，
           摘要會失去必要的前提（例如「新版問與答已未再列出」）。
           那種題目就在資料裡直接寫 short，不要再去遷就擷取規則。 */
        short: plain(fillStats(f.short || "")) || shortAnswer(fillStats(f.a)),
        tag: a.tag || "其他",
        source: a.title,
        href: `../notes/${webSlug(a.slug)}.html#faq-${i + 1}`,
        url: `${SITE}/notes/${webSlug(a.slug)}.html#faq-${i + 1}`,
      });
    });
  });

  /* 同一個問題在不同篇出現過就只留第一個 */
  const seen = new Set();
  const uniq = items.filter(x => (seen.has(x.q) ? false : (seen.add(x.q), true)));

  const grouped = GROUPS.map(([name, tags]) => [name, uniq.filter(x => tags.includes(x.tag))])
    .filter(([, list]) => list.length);
  const rest = uniq.filter(x => !GROUPS.some(([, tags]) => tags.includes(x.tag)));
  if (rest.length) grouped.push(["其他", rest]);

  const total = uniq.length;
  const url = `${SITE}/faq/`;
  const lead = `買房、賣房、換屋最常被問到的 ${total} 個問題，每一題先給一句話的答案，`
    + `要看完整說明與數據依據再點進對應的文章。行情類的答案都算自本站收錄社區的內政部實價登錄成交紀錄，`
    + `每篇文章都標示統計方法與基準日。`;

  const nav = grouped.map(([name, list]) =>
    `<a href="#${encodeURIComponent(name)}" class="font-mono text-[13px] px-3 py-1.5 border border-line rounded-sm hover:border-orange transition">${esc(name)}（${list.length}）</a>`
  ).join("\n      ");

  const body = grouped.map(([name, list]) => `<section class="mt-14" id="${encodeURIComponent(name)}">
    <div class="flex items-baseline justify-between gap-4 border-b-2 border-ink pb-3 mb-6">
      <h2 class="display text-[23px]">${esc(name)}</h2>
      <span class="font-mono text-[12px] text-inkFaint shrink-0">${list.length} 題</span>
    </div>
    <div class="space-y-7">
      ${list.map(x => `<div class="border-l-2 border-line pl-6">
        <h3 class="text-[17px] font-bold text-ink leading-snug">${esc(x.q)}</h3>
        <p class="mt-2.5 text-[16px] text-inkSoft leading-[1.95]">${esc(x.short)}</p>
        <a href="${x.href}" class="inline-block mt-2 py-1.5 font-mono text-[12px] text-orangeDeep hover:underline">完整說明：${esc(x.source)} →</a>
      </div>`).join("\n      ")}
    </div>
  </section>`).join("\n  ");

  const jsonLd = [
    { "@context": "https://schema.org", "@type": "FAQPage",
      name: "常見問題", url, inLanguage: "zh-TW",
      ...(dataUpdated ? { dateModified: dataUpdated } : {}),
      publisher: orgRef(),
      mainEntity: uniq.map(x => ({
        "@type": "Question", name: x.q,
        acceptedAnswer: { "@type": "Answer", text: x.short, url: x.url },
      })) },
    { "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "首頁", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: "常見問題", item: url },
      ] },
  ];

  const html = [
    head({
      title: `高雄買房賣房常見問題｜${total} 題一次看｜${BRAND.teamName}`,
      description: `高雄買房、賣房、換屋的 ${total} 個常見問題與直接回答：自備款、貸款成數、公設比、屋齡、學區、開價、稅費與委託簽約，數據取自本站整理的內政部實價登錄成交紀錄。`,
      keywords: "高雄買房常見問題,高雄賣房問題,自備款要多少,貸款成數,公設比,學區查詢,房地合一稅,仲介服務費",
      canonical: url, ogImage: `${SITE}/assets/logo-full.png`, depth: 1, jsonLd,
    }),
    header({ depth: 1, hasBuyers }),
    `<main class="max-w-5xl mx-auto px-6 py-14">
  <nav aria-label="麵包屑" class="font-mono text-[12px] text-inkFaint mb-6">
    <a href="../index.html" class="hover:text-orangeDeep">首頁</a><span class="mx-2">/</span><span>常見問題</span>
  </nav>

  <div class="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-3">FAQ</div>
  <h1 class="display text-[30px] md:text-[38px]">常見問題</h1>
  <p class="mt-5 text-[17px] text-inkSoft leading-[1.95] max-w-3xl">${esc(lead)}</p>

  <div class="flex flex-wrap gap-2 mt-7">
      ${nav}
  </div>

  ${body}

  <section class="mt-16 pt-10 border-t-2 border-ink">
    <p class="text-[16px] text-inkSoft leading-[1.95] max-w-3xl">
      找不到你的問題？歡迎直接來電，我們會用實際成交資料回答，而不是憑印象。
    </p>
    <a href="${BRAND.phoneHref}" class="inline-flex items-center mt-5 px-7 py-3.5 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition">來電諮詢 ${BRAND.phone}</a>
  </section>
</main>`,
    footer({ depth: 1, hasBuyers }),
  ].join("\n");

  mkdirSync(path.join(ROOT, "faq"), { recursive: true });
  writeFileSync(path.join(ROOT, "faq", "index.html"), html, "utf-8");
  console.log("[產生]", `faq/index.html（${total} 題，${grouped.length} 個分類）`);
  return { count: total };
}
