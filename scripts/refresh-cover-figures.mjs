/**
 * 澄果團隊｜重算兩張封面圖上那一行統計數字
 *
 * 這幾張封面是手繪的版面，只有一行帶著會隨資料變動的統計數字：
 *   cover-buying-costs.svg   本站 N 筆住家成交的總價中位數為 X 萬，Y% 落在 1,500 萬以下
 *   cover-check-deed.svg     本站 N 筆成屋成交，備註提到增建或夾層 A 筆、陽台外推 B 筆、地上權 C 筆
 *   cover-building-age.svg   高雄四大生活圈　N 筆住家成交　單價中位數（萬／坪）
 *   cover-ratio-vs-price.svg N 筆住家成交
 *   cover-read-lvr.svg       整理 N 個社區、M 筆成交踩過的坑
 *
 * 整張重畫沒有必要，但那一行一定要跟資料走——這次就是因為它沒跟著改，
 * 封面寫 1,475 萬、280 筆，內文已經是 1,428 萬、279 筆。
 * 這支只動那一行，其餘版面原封不動，每次資料更新後重跑即可。
 * 圖上其他數字（長條的數值標籤）是圖表本身的內容，不在這支的管轄範圍。
 *
 * 用法：node scripts/refresh-cover-figures.mjs <網站根目錄>
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.argv[2] || ".";
const read = p => JSON.parse(readFileSync(path.join(ROOT, p), "utf-8"));
const communities = read("data/communities.json").communities.filter(c => !c.draft);
const dealsMap = read("data/community-deals.json").deals;
const live = new Set(communities.map(c => c.slug));

const all = Object.entries(dealsMap)
  .filter(([slug]) => live.has(slug))
  .flatMap(([, list]) => list);

/* 住家成交：2020 年起、排除店面、單價取合理區間（與站內其他統計同一套篩選） */
const homes = all.filter(d => d.use !== "店面" && String(d.date || "") >= "2020-01-01"
  && d.unitPrice >= 3 && d.unitPrice <= 150);
/* 成屋成交：再把預售交易排掉（kind 欄位來自實價登錄的交易標的，不要自己用完工日推） */
const resale = homes.filter(d => d.kind === "成屋");

const nf = n => Number(n).toLocaleString("en-US");
const totals = homes.map(d => d.totalPrice).filter(v => v > 0).sort((a, b) => a - b);
const med = totals.length % 2
  ? totals[(totals.length - 1) / 2]
  : (totals[totals.length / 2 - 1] + totals[totals.length / 2]) / 2;
const share = Math.round(totals.filter(v => v <= 1500).length / totals.length * 100);

const note = d => String(d.note || "");
const cnt = re => resale.filter(d => re.test(note(d))).length;
const addition = cnt(/增建|加建|夾層/);
const balcony = cnt(/陽台外推/);
const surface = cnt(/地上權/);

let fails = 0;
function patch(file, re, line) {
  const p = path.join(ROOT, file);
  const svg = readFileSync(p, "utf-8");
  if (!re.test(svg)) { console.error(`❌ ${file}：找不到要更新的那一行，沒有改動`); fails++; return; }
  const out = svg.replace(re, line);
  if (out === svg) { console.log(`－ ${file}：數字沒有變動`); return; }
  writeFileSync(p, out, "utf-8");
  console.log(`✓ ${file}　→　${line.replace(/<[^>]*>/g, "")}`);
}

patch("assets/articles/cover-buying-costs.svg",
  /本站 [\d,]+ 筆住家成交的總價中位數為 [\d,]+ 萬，\d+% 落在 1,500 萬以下/,
  `本站 ${nf(homes.length)} 筆住家成交的總價中位數為 ${nf(Math.round(med))} 萬，${share}% 落在 1,500 萬以下`);

patch("assets/articles/cover-check-deed.svg",
  /本站 [\d,]+ 筆成屋成交，備註提到增建或夾層 <tspan[^>]*>[\d,]+ 筆<\/tspan>、陽台外推 <tspan[^>]*>[\d,]+ 筆<\/tspan>、地上權 <tspan[^>]*>[\d,]+ 筆<\/tspan>/,
  `本站 ${nf(resale.length)} 筆成屋成交，備註提到增建或夾層 <tspan fill="#B85400" font-weight="700">${nf(addition)} 筆</tspan>、`
  + `陽台外推 <tspan fill="#B85400" font-weight="700">${nf(balcony)} 筆</tspan>、`
  + `地上權 <tspan fill="#B85400" font-weight="700">${nf(surface)} 筆</tspan>`);

/* ──────────────────────────────────────────────────────────────
   下面兩張的文章用的是「凍結在某個基準日的樣本」，不是當下的即時數字——
   因為分組中位數（21.0／36.0／47.5 萬那一組）跟那份樣本綁在一起，
   筆數自己往前走、中位數不動，反而是錯的。
   所以這兩張封面不抓即時資料，而是抓文章 statsBasis 裡寫的那個筆數，
   讓封面永遠等於文章自己宣告的樣本數。
   ────────────────────────────────────────────────────────────── */
const articles = read("data/articles.json").articles;
function basisCount(slug) {
  const a = articles.find(x => x.slug === slug);
  const m = String(a?.statsBasis || "").match(/([\d,]+)\s*筆住家成交/);
  if (!m) { console.error(`❌ ${slug}：statsBasis 裡找不到「N 筆住家成交」`); fails++; return null; }
  return m[1];
}

const ageN = basisCount("building-age-vs-price-kaohsiung");
if (ageN) patch("assets/articles/cover-building-age.svg",
  /高雄四大生活圈　[\d,]+ 筆住家成交　單價中位數（萬／坪）/,
  `高雄四大生活圈　${ageN} 筆住家成交　單價中位數（萬／坪）`);

const ratioN = basisCount("public-area-ratio-vs-price");
if (ratioN) patch("assets/articles/cover-ratio-vs-price.svg",
  /[\d,]+ 筆住家成交/,
  `${ratioN} 筆住家成交`);

/* 這一張講的是「本站整理過多少成交」，是對網站本身的描述，用即時數字才對。 */
patch("assets/articles/cover-read-lvr.svg",
  /整理 [\d,]+ 個社區、[\d,]+ 筆成交踩過的坑/,
  `整理 ${nf(communities.length)} 個社區、${nf(all.length)} 筆成交踩過的坑`);

process.exit(fails ? 1 : 0);
