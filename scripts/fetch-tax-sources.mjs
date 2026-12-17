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
  /* expect：抓回來的頁面標題必須包含這幾個字，否則就是抓錯法規。
     2026/12/17 第一輪有三個代號猜錯（土地稅法抓成所得稅法施行細則、
     房屋稅條例抓成土地稅減免規則、契稅條例抓成勘報災歉條例），
     而且都「成功抓到」、不檢查就看不出來。所以這一輪由程式自己比對標題。 */
  { file: "tax-income.txt",   name: "所得稅法", expect: "所得稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340003",
    why: "房地合一稅率（45/35/20/15%）、自住 400 萬免稅與 10% 稅率、持有期間級距" },
  { file: "tax-land.txt",     name: "土地稅法", expect: "土地稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340096",
    why: "土地增值稅率（20/30/40%）、自用住宅用地 10% 優惠與其條件、地價稅、重購退稅" },
  { file: "tax-estate.txt",   name: "遺產及贈與稅法", expect: "遺產及贈與稅法",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340072",
    why: "贈與稅免稅額與級距、遺產稅、繼承取得的成本認定" },
  { file: "tax-house.txt",    name: "房屋稅條例", expect: "房屋稅條例",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340102",
    why: "房屋稅稅率級距（囤房稅 2.0）" },
  { file: "tax-deed.txt",     name: "契稅條例", expect: "契稅條例",
    url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340105",
    why: "契稅稅率與申報期限" },
];

/* 央行的規定沒有單一法條頁，抓現行規定與問答 */
/* 央行的規定沒有單一法條頁，第一輪猜的網址抓到的是首頁。
   這一輪改成：先抓已知可用的兩頁問與答（連結健檢驗過），
   再去央行網站把含關鍵字的連結列出來，供下一步精準抓取。 */
const PAGES = [
  { file: "cbc-qa-1.txt", name: "央行　問與答：實質換屋自住需求", expect: "中央銀行",
    url: "https://www.cbc.gov.tw/tw/cp-6299-175308-af4be-1.html",
    why: "第二戶房貸、換屋切結的實際規定" },
  { file: "cbc-qa-2.txt", name: "央行　問與答：購置住宅貸款認定", expect: "中央銀行",
    url: "https://www.cbc.gov.tw/tw/cp-6299-175316-8fb49-1.html",
    why: "購置住宅貸款的認定與限制" },
  { file: "cbc-news.txt", name: "央行理監事聯席會議決議新聞稿", expect: "中央銀行",
    url: "https://www.cbc.gov.tw/tw/cp-357-192864-4319f-1.html",
    why: "最新一次的成數與管制調整" },
];

/* 探索：把央行站上含這些字的連結列出來，不用猜網址 */
const DISCOVER = [{ name: "中央銀行", url: "https://www.cbc.gov.tw/tw/mp-1.html" }];
const DISCOVER_KEYS = /房地產|信用管制|成數|房貸|不動產/;

const report = [];
const say = s => { console.log(s); report.push(s); };

let problems = 0;
for (const L of [...LAWS, ...PAGES]) {
  try {
    const html = await grab(L.url);
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim();
    const txt = lawText(html);
    fs.writeFileSync(path.join(OUT, L.file),
      `# ${L.name}\n網址：${L.url}\n頁面標題：${title}\n`
      + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n`
      + `要對照什麼：${L.why}\n\n${"=".repeat(60)}\n\n${txt.slice(0, 400000)}\n`, "utf-8");
    /* 標題必須包含預期的法規名稱，否則就是抓錯了 */
    if (L.expect && !title.includes(L.expect)) {
      problems++;
      say(`❌ ${L.file.padEnd(16)} 抓到的是「${title}」，但預期是「${L.expect}」——網址或法規代號錯了`);
    } else {
      say(`✅ ${L.file.padEnd(16)} ${String(txt.length).padStart(7)} 字　${title.slice(0, 40)}`);
    }
  } catch (e) {
    problems++;
    say(`❌ ${L.file.padEnd(16)} 抓取失敗：${e.message}`);
  }
  await sleep(1500);
}

/* 探索央行站上的相關連結 */
for (const D of DISCOVER) {
  try {
    const html = await grab(D.url);
    const links = [];
    for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!t || !DISCOVER_KEYS.test(t)) continue;
      links.push(`- ${t}\n  ${new URL(m[1], D.url).href}`);
    }
    const list = [...new Set(links)].slice(0, 25);
    fs.writeFileSync(path.join(OUT, "cbc-links.txt"),
      `# ${D.name} 站上與不動產信用管制有關的連結\n起點：${D.url}\n`
      + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n`
      + (list.join("\n") || "（沒有找到符合關鍵字的連結）") + "\n", "utf-8");
    say(`[探索] ${D.name} 找到 ${list.length} 條相關連結`);
  } catch (e) {
    say(`[探索] ${D.name} 失敗：${e.message}`);
  }
}

say(`\n═══ ${problems ? `有 ${problems} 項要處理` : "全部抓取正確"} ═══`);

fs.writeFileSync(path.join(OUT, "tax-sources-README.md"),
  `# 稅務與貸款條文擷取\n\n寫稿與查核時的對照材料，不會進網站。\n`
  + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n`
  + report.map(r => `- ${r}`).join("\n") + "\n", "utf-8");

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### 稅務與貸款條文擷取\n\n\`\`\`\n${report.join("\n")}\n\`\`\`\n`);
}
console.log("\n完成。檔案在 .github/source-extracts/");
