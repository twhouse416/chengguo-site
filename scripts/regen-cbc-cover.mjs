/**
 * 澄果團隊｜重畫「央行第二戶房貸放寬到 7 成」的封面圖
 *
 * 這張封面原本把四個生活圈的總價中位數直接寫死在 SVG 裡（1,700／1,650／1,442／1,258），
 * 市場資料一更新就對不上，稽核的「封面有、內文沒有的數字」會報警。
 * 現在改成由 data/market-data.json 的電梯住宅總價中位數產生，
 * 跟文章內文用的是同一組來源，每次市場資料更新後重跑一次即可。
 *
 * 用法：node scripts/regen-cbc-cover.mjs <網站根目錄> <輸出 svg>
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.argv[2], OUT = process.argv[3];
if (!ROOT || !OUT) {
  console.error("用法: node regen-cbc-cover.mjs <網站根目錄> <輸出 svg>");
  process.exit(1);
}

const market = JSON.parse(readFileSync(path.join(ROOT, "data/market-data.json"), "utf-8"));

// 四個生活圈，依總價中位數由高到低排。名稱以 market-data 的寫法為準。
const rows = (market.areas || [])
  .map(a => {
    const t = (a.types || []).find(x => x.key === "elevator");
    return t && t.medianTotalPrice != null
      ? { name: String(a.name), median: Math.round(t.medianTotalPrice) }
      : null;
  })
  .filter(Boolean)
  .sort((a, b) => b.median - a.median);

if (rows.length < 4) {
  console.error(`❌ 只抓到 ${rows.length} 個生活圈的電梯住宅總價中位，封面不重畫。`);
  process.exit(1);
}

const BG = "#F4F4F2", INK = "#16191D", SOFT = "#737A83", ACC = "#B85400", OR = "#FD7305";
const MONO = "'IBM Plex Mono',monospace", SANS = "'Noto Sans TC',sans-serif";
const fmt = n => n.toLocaleString("en-US");

// 條狀圖：最高的那個生活圈給 340px，其餘等比例。
const BAR_X = 560, BAR_MAX = 340;
const max = Math.max(...rows.map(r => r.median));
const OPACITY = [0.85, 0.7, 0.55, 0.4];
const Y0 = 472, STEP = 60;

let g = "";
rows.forEach((r, i) => {
  const y = Y0 + i * STEP;
  const w = Math.round(BAR_MAX * r.median / max);
  /* 7 成與 6 成的自備款差額。算法必須跟文章內文那組變數完全一樣
     （先各自四捨五入成可貸金額再相減），不能寫成「總價的一成」——
     瑞豐 1,434 萬用一成算是 143，用文章的算法是 144，
     只差 1 萬，稽核就會把它當成「封面有、內文沒有的數字」。 */
  const gap = Math.round(r.median * 0.7) - Math.round(r.median * 0.6);
  g += `    <text x="120" y="${y}" font-size="27" fill="${INK}">${r.name}</text>\n`;
  g += `    <text x="520" y="${y}" font-size="22" font-family="${MONO}" fill="${SOFT}" text-anchor="end">${fmt(r.median)} 萬</text>\n`;
  g += `    <rect x="${BAR_X}" y="${y - 22}" width="${w}" height="30" fill="${OR}" fill-opacity="${OPACITY[i] ?? 0.4}"/>\n`;
  g += `    <text x="${BAR_X + w + 20}" y="${y + 1}" font-size="26" font-weight="700" font-family="${MONO}" fill="${ACC}">${fmt(gap)} 萬</text>\n`;
  if (i < rows.length - 1) g += "\n";
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <rect width="1200" height="800" fill="${BG}"/>

  <text x="120" y="112" font-family="${MONO}" font-size="23" fill="${SOFT}">央行　自然人第 2 戶購屋貸款　2026/9/18 起</text>

  <!-- 成數對照 -->
  <g>
    <rect x="120" y="186" width="252" height="128" fill="${INK}" fill-opacity="0.08" stroke="${INK}" stroke-width="2"/>
    <text x="246" y="252" font-family="${SANS}" font-size="56" font-weight="700" fill="${INK}" text-anchor="middle">6 成</text>
    <text x="246" y="292" font-family="${MONO}" font-size="20" fill="${SOFT}" text-anchor="middle">9/18 之前</text>

    <g stroke="${OR}" stroke-width="5" fill="none" stroke-linecap="round">
      <path d="M404 250 H468"/>
      <path d="M444 228 L468 250 L444 272"/>
    </g>

    <rect x="500" y="186" width="252" height="128" fill="${OR}" fill-opacity="0.85"/>
    <text x="626" y="252" font-family="${SANS}" font-size="56" font-weight="700" fill="#FFFFFF" text-anchor="middle">7 成</text>
    <text x="626" y="292" font-family="${MONO}" font-size="20" fill="#FFFFFF" text-anchor="middle">9/18 起</text>

    <rect x="800" y="186" width="280" height="128" fill="none" stroke="#C9C6C0" stroke-width="2" stroke-dasharray="10 8"/>
    <text x="940" y="238" font-family="${SANS}" font-size="27" font-weight="700" fill="${ACC}" text-anchor="middle">仍無寬限期</text>
    <text x="940" y="280" font-family="${MONO}" font-size="19" fill="${SOFT}" text-anchor="middle">本金第一期就要還</text>
  </g>

  <!-- 四生活圈自備款少準備 -->
  <text x="120" y="392" font-family="${MONO}" font-size="22" fill="${SOFT}">高雄四個生活圈　自備款少準備（電梯住宅總價中位）</text>
  <path d="M120 416 H1080" stroke="#DEDCD7" stroke-width="2"/>

  <g font-family="${SANS}">
${g}  </g>

  <path d="M120 702 H1080" stroke="#DEDCD7" stroke-width="2"/>
  <text x="120" y="752" font-family="${SANS}" font-size="27" font-weight="700" fill="${INK}">自備款少準備，但月付金變高</text>
</svg>
`;

// 防呆：舊的寫死數字若還留在輸出裡，表示這支沒接上資料，直接中止。
for (const stale of ["1,700", "1,650", "1,442", "1,258"]) {
  if (!rows.some(r => fmt(r.median) === stale) && svg.includes(stale)) {
    console.error(`❌ 輸出裡還留著舊數字 ${stale}，不寫檔。`);
    process.exit(1);
  }
}

writeFileSync(OUT, svg, "utf-8");
console.log("封面已重畫：", rows.map(r =>
  `${r.name} ${fmt(r.median)}萬／少備 ${fmt(Math.round(r.median * 0.7) - Math.round(r.median * 0.6))}萬`
).join("　"));
