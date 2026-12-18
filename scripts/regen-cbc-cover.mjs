/**
 * 澄果團隊｜重畫「央行第二戶房貸」那篇的封面圖
 *
 * 2026/12/18 起央行刪除自然人第 2 戶購屋貸款的成數上限，同日升息半碼。
 * 封面因此改掉主視覺：原本是「6 成 → 7 成」，現在是「7 成 → 不設上限」，
 * 並把同日升息放在旁邊，因為這兩件事分開看會得出相反的結論。
 *
 * 下半部四個生活圈那一段，數字一律由 data/market-data.json 的電梯住宅總價中位產生，
 * 市場資料更新後重跑一次即可，不要手動改 SVG。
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

const BAR_X = 560, BAR_MAX = 340;
const max = Math.max(...rows.map(r => r.median));
const OPACITY = [0.85, 0.7, 0.55, 0.4];
const Y0 = 472, STEP = 60;

let g = "";
rows.forEach((r, i) => {
  const y = Y0 + i * STEP;
  const w = Math.round(BAR_MAX * r.median / max);
  /* 每多貸一成，自備款少準備多少。算法與內文那組變數一致：
     先各自四捨五入成可貸金額再相減，不要寫成「總價的一成」，
     否則瑞豐會差 1 萬，稽核就把它當成「封面有、內文沒有的數字」。 */
  /* 2026/12/18：原本是「七成可貸四捨五入 − 六成可貸四捨五入」，瑞豐 1,434 萬會算成 144（實際一成是 143.4）。
     改成總價中位數 × 10%，只在最後進位一次（保留一位小數，整數不顯示小數點）；
     文章表格（build-articles.js 的 {{X成數差額}}）用同一條算式。 */
  const gap = Math.round(r.median * 0.1 * 10) / 10;
  g += `    <text x="120" y="${y}" font-size="27" fill="${INK}">${r.name}</text>\n`;
  g += `    <text x="520" y="${y}" font-size="22" font-family="${MONO}" fill="${SOFT}" text-anchor="end">${fmt(r.median)} 萬</text>\n`;
  g += `    <rect x="${BAR_X}" y="${y - 22}" width="${w}" height="30" fill="${OR}" fill-opacity="${OPACITY[i] ?? 0.4}"/>\n`;
  g += `    <text x="${BAR_X + w + 20}" y="${y + 1}" font-size="26" font-weight="700" font-family="${MONO}" fill="${ACC}">${fmt(gap)} 萬</text>\n`;
  if (i < rows.length - 1) g += "\n";
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <rect width="1200" height="800" fill="${BG}"/>

  <text x="120" y="112" font-family="${MONO}" font-size="23" fill="${SOFT}">央行　自然人第 2 戶購屋貸款　2026/12/18 起</text>

  <!-- 成數對照 -->
  <g>
    <rect x="120" y="186" width="236" height="128" fill="${INK}" fill-opacity="0.08" stroke="${INK}" stroke-width="2"/>
    <text x="238" y="252" font-family="${SANS}" font-size="56" font-weight="700" fill="${INK}">7 成</text>
    <text x="238" y="292" font-family="${MONO}" font-size="20" fill="${SOFT}" text-anchor="middle">12/18 之前</text>

    <g stroke="${OR}" stroke-width="5" fill="none" stroke-linecap="round">
      <path d="M388 250 H452"/>
      <path d="M428 228 L452 250 L428 272"/>
    </g>

    <rect x="484" y="186" width="268" height="128" fill="${OR}" fill-opacity="0.85"/>
    <text x="618" y="248" font-family="${SANS}" font-size="44" font-weight="700" fill="#FFFFFF" text-anchor="middle">不設上限</text>
    <text x="618" y="292" font-family="${MONO}" font-size="20" fill="#FFFFFF" text-anchor="middle">12/18 起</text>

    <rect x="800" y="186" width="280" height="128" fill="none" stroke="#C9C6C0" stroke-width="2" stroke-dasharray="10 8"/>
    <text x="940" y="232" font-family="${SANS}" font-size="25" font-weight="700" fill="${ACC}" text-anchor="middle">同日升息半碼</text>
    <text x="940" y="266" font-family="${MONO}" font-size="18" fill="${SOFT}" text-anchor="middle">重貼現率 2% → 2.125%</text>
    <text x="940" y="294" font-family="${MONO}" font-size="18" fill="${SOFT}" text-anchor="middle">第 2 戶仍無寬限期</text>
  </g>

  <!-- 四生活圈：每多貸一成少準備多少 -->
  <text x="120" y="392" font-family="${MONO}" font-size="22" fill="${SOFT}">高雄四個生活圈　每多貸一成，自備款少準備（電梯住宅總價中位）</text>
  <path d="M120 416 H1080" stroke="#DEDCD7" stroke-width="2"/>

  <g font-family="${SANS}">
${g}  </g>

  <path d="M120 702 H1080" stroke="#DEDCD7" stroke-width="2"/>
  <text x="120" y="752" font-family="${SANS}" font-size="27" font-weight="700" fill="${INK}">央行的天花板拿掉了，銀行的標準沒有</text>
</svg>
`;

/* 防呆：舊版主視覺的字樣若還在，表示這支沒改到，直接中止。 */
for (const stale of ["6 成", "9/18"]) {
  if (svg.includes(stale)) { console.error(`❌ 輸出裡還留著舊版的「${stale}」，不寫檔。`); process.exit(1); }
}

writeFileSync(OUT, svg, "utf-8");
console.log("封面已重畫：", rows.map(r =>
  `${r.name} ${fmt(r.median)}萬／多貸一成少備 ${fmt(Math.round(r.median * 0.1 * 10) / 10)}萬`
).join("　"));
