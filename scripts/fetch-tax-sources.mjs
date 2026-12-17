/**
 * 澄果團隊｜稅務與貸款條文擷取（給文章數字對照用）
 * ------------------------------------------------
 * 為什麼要有這支：
 * 站上有 18 篇文章的數字來自外部官方來源——房地合一稅率、土地增值稅率、
 * 遺贈稅、自用住宅優惠、央行成數與各種法定期限。這些數字寫錯的殺傷力
 * 比成交筆數大很多，但開發端的環境連不到 .gov.tw，無法自行核對。
 *
 * 作法跟學區對帳同一套：在 GitHub Actions 這邊抓，把原文寫進
 * .github/source-extracts/，提交回 repo 讓開發端讀。
 *
 * 檔名一律英文——2026/12 的教訓：中文檔名在推送重試時會被默默丟掉。
 *
 * 用法： node scripts/fetch-tax-sources.mjs
 */
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".github/source-extracts");
fs.mkdirSync(OUT, { recursive: true });

const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    + "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "accept": "text/html,*/*",
  "accept-language": "zh-TW,zh;q=0.9",
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function grab(url) {
  for (let i = 1; i <= 3; i++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 40000);
    try {
      const res = await fetch(url, { headers: UA, redirect: "follow", signal: ac.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      clearTimeout(t);
      if (i === 3) throw e;
      await sleep(3000);
    }
  }
}

/* 全國法規資料庫的條文頁轉純文字 */
function lawText(html) {
  let s = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  s = s.replace(/<div[^>]*class="[^"]*col-no[^"]*"[^>]*>/gi, "\n\n【條號】")
       .replace(/<div[^>]*class="[^"]*col-data[^"]*"[^>]*>/gi, "\n")
       .replace(/<br\s*\/?>/gi, "\n")
       .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
       .replace(/<[^>]+>/g, "");
  s = s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
       .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return s.split("\n").map(l => l.trim()).filter(Boolean).join("\n").replace(/\n{3,}/g, "\n\n");
}

const LAWS = [
  { file: "tax-income.txt",   name: "所得稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340003",
    why: "房地合一稅率（45/35/20/15%）、自住 400 萬免稅與 10% 稅率、持有期間級距" },
  { file: "tax-land.txt",     name: "土地稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340004",
    why: "土地增值稅率（20/30/40%）、自用住宅用地 10% 優惠與其條件、重購退稅" },
  { file: "tax-estate.txt",   name: "遺產及贈與稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340072",
    why: "贈與稅免稅額與級距、遺產稅、繼承取得的成本認定" },
  { file: "tax-house.txt",    name: "房屋稅條例",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340098",
    why: "房屋稅稅率級距（囤房稅 2.0）" },
  { file: "tax-deed.txt",     name: "契稅條例",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340021",
    why: "契稅稅率與申報期限" },
  { file: "law-civil-317.txt", name: "民法（買賣與消滅時效相關）",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
    why: "瑕疵擔保期間等，已抓過一次，這次留完整版供其他條文對照" },
];

/* 央行的規定沒有單一法條頁，抓現行規定與問答 */
const PAGES = [
  { file: "cbc-measures.txt", name: "中央銀行　健全房地產市場方案專區",
    url: "https://www.cbc.gov.tw/tw/lp-1113-1.html",
    why: "各戶數別的貸款成數上限、寬限期規定" },
];

const report = [];
const say = s => { console.log(s); report.push(s); };

for (const L of [...LAWS, ...PAGES]) {
  try {
    const html = await grab(L.url);
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim();
    const txt = lawText(html);
    fs.writeFileSync(path.join(OUT, L.file),
      `# ${L.name}\n網址：${L.url}\n頁面標題：${title}\n`
      + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n`
      + `要對照什麼：${L.why}\n\n${"=".repeat(60)}\n\n${txt.slice(0, 400000)}\n`, "utf-8");
    say(`[抓取] ${L.file.padEnd(20)} ${String(txt.length).padStart(7)} 字　標題：${title.slice(0, 40)}`);
  } catch (e) {
    say(`[失敗] ${L.file.padEnd(20)} ${e.message}`);
  }
  await sleep(1500);
}

fs.writeFileSync(path.join(OUT, "tax-sources-README.md"),
  `# 稅務與貸款條文擷取\n\n寫稿與查核時的對照材料，不會進網站。\n`
  + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n`
  + report.map(r => `- ${r}`).join("\n") + "\n", "utf-8");

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### 稅務與貸款條文擷取\n\n\`\`\`\n${report.join("\n")}\n\`\`\`\n`);
}
console.log("\n完成。檔案在 .github/source-extracts/");
