/**
 * 澄果團隊｜重畫「美術館特區值不值得買」的封面圖
 * 封面上的數字跟文章是同一組，文章重算了封面也要跟著重畫，
 * 否則稽核的「封面有、內文沒有的數字」就會報警（這次就是它抓到的）。
 * 一樣由資料產生，以後重跑即可。
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
const ROOT = process.argv[2], OUT = process.argv[3];
if (!ROOT || !OUT) { console.error("用法: node regen-cover.mjs <網站根目錄> <輸出 svg>"); process.exit(1); }
const { yearly, ageSplit } = await import(path.join(ROOT, "scripts/lib/area-stats.js"));

const Y = yearly("01"), A = ageSplit("01");
const rows = A.rows.slice(-5).map(r => ({ ...r, all: Y.rows.find(x => x.year === r.year)?.unit }))
  .filter(r => r.all != null && r.oldMed != null);
const total = Y.sample, peak = Y.peak;

const BG="#F4F4F2", INK="#16191D", SOFT="#737A83", ACC="#B85400", OR="#FD7305";
const MONO="'IBM Plex Mono',monospace";
const BASE=560, TOP=228, MAXH=332;
const max=Math.max(...rows.flatMap(r=>[r.all,r.oldMed]));
const hOf=v=>Math.round(MAXH*v/max);
const slot=186, x0=170;

let g="";
rows.forEach((r,i)=>{
  const x=x0+i*slot;
  const hA=hOf(r.all), hO=hOf(r.oldMed);
  const isPeak=r.year===peak.year;
  g+=`    <rect x="${x}" y="${BASE-hA}" width="62" height="${hA}" fill="${OR}" fill-opacity="${isPeak?0.9:0.42}"/>\n`;
  g+=`    <rect x="${x+72}" y="${BASE-hO}" width="62" height="${hO}" fill="${INK}" fill-opacity="0.12" stroke="${INK}" stroke-width="2"/>\n`;
  g+=`    <text x="${x+31}" y="${BASE-hA-16}" font-family="${MONO}" font-size="${isPeak?27:21}"${isPeak?' font-weight="700"':''} text-anchor="middle" fill="${isPeak?ACC:INK}">${r.all}</text>\n`;
  g+=`    <text x="${x+103}" y="${BASE-hO-16}" font-family="${MONO}" font-size="21" text-anchor="middle" fill="${SOFT}">${r.oldMed}</text>\n`;
  g+=`    <text x="${x+67}" y="596" font-family="${MONO}" font-size="19" text-anchor="middle" fill="${SOFT}">${r.year}</text>\n`;
  g+=`    <text x="${x+67}" y="622" font-family="${MONO}" font-size="17" text-anchor="middle" fill="${SOFT}">新屋 ${Math.round(r.newShare)}%</text>\n`;
});
const first=rows[0], lastR=rows[rows.length-1];
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <rect width="1200" height="800" fill="${BG}"/>
  <text x="120" y="92" font-family="${MONO}" font-size="23" fill="${SOFT}">高雄美術館特區　${total.toLocaleString("en-US")} 筆成交　單價中位數（萬／坪）</text>

  <g>
    <rect x="120" y="128" width="26" height="26" fill="${OR}" fill-opacity="0.9"/>
    <text x="158" y="149" font-family="${MONO}" font-size="20" fill="${INK}">全部成交中位</text>
    <rect x="320" y="128" width="26" height="26" fill="${INK}" fill-opacity="0.12" stroke="${INK}" stroke-width="2"/>
    <text x="358" y="149" font-family="${MONO}" font-size="20" fill="${INK}">屋齡 ${A.oldMin} 年以上中位</text>
  </g>

${g}    <line x1="120" y1="${BASE}" x2="1080" y2="${BASE}" stroke="#C9C6C0" stroke-width="2"/>
  <text x="120" y="690" font-family="'Noto Sans TC',sans-serif" font-size="27" font-weight="700" fill="${INK}">全部中位從 ${peak.unit} 掉到 ${lastR.all}，但屋齡 ${A.oldMin} 年以上幾乎沒動</text>
  <text x="120" y="726" font-family="'Noto Sans TC',sans-serif" font-size="23" fill="${SOFT}">變的是成交組成——新屋佔比從 ${Math.round(rows.find(r=>r.year===peak.year)?.newShare ?? 0)}% 回到 ${Math.round(lastR.newShare)}%</text>
  <text x="120" y="770" font-family="${MONO}" font-size="19" fill="${SOFT}">資料：內政部實價登錄　電梯住宅成屋　${Y.first.year}–${Y.last.year}</text>
</svg>
`;
writeFileSync(OUT, svg, "utf-8");
console.log("封面已重畫：", rows.map(r=>`${r.year} ${r.all}/${r.oldMed}`).join("　"));
