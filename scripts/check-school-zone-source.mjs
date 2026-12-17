/**
 * 澄果團隊｜學區資料 vs 官方原始公文 對帳
 * ------------------------------------------------
 * 為什麼要有這支（2026/12 的教訓）：
 * data/school-zones.json 是從教育局的學區劃分一覽表逐字轉錄的，
 * 但當初只抄了「各校的學區欄位」。國中的總量管制名單集中列在公文
 * 最後一頁，不在那個欄位裡，於是整份資料少了那一半，站上錯了約五個月。
 *
 * 錯誤之所以沒被發現，是因為現有的檢查都是「拿網站跟它自己比」：
 * 來源一漏，底下所有頁面會一致地錯，而一致正是那些檢查在測的東西。
 * 所以需要一支會回去讀原始公文、拿它跟我們的資料對帳的檢查。
 *
 * 它做三件事：
 *   一、下載兩份官方 PDF，轉成文字，整份寫進 .github/source-extracts/
 *       （開發端 clone 就讀得到，可以自己核對有沒有漏抄）
 *   二、從 PDF 文字裡抓出學校名、里名、總量管制名單，
 *       跟 data/school-zones.json 對帳，列出兩邊對不上的地方
 *   三、檢查 PDF 的內容指紋與學年度有沒有變
 *       （教育局換新學年度版本時，就算網址沒變也看得出來）
 *
 * 做不到的事，先說清楚：
 *   如果教育局把新學年度放在「新的網址」而舊網址原封不動，
 *   這支看不出來。所以每年一月請人工到教育局網站確認一次新版網址，
 *   報告最後會提醒。第三步另外會把教育局站上含「學區」的連結列出來輔助。
 *
 * 用法： node scripts/check-school-zone-source.mjs
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";

const ROOT = process.cwd();
const OUT = path.join(ROOT, ".github/source-extracts");
fs.mkdirSync(OUT, { recursive: true });

const ZONES = JSON.parse(fs.readFileSync(path.join(ROOT, "data/school-zones.json"), "utf-8"));
const YEAR = String(ZONES.schoolYear || "115");

const SOURCES = [
  { stage: "國民小學", file: "school-zone-es.txt",
    url: ZONES.sourceUrl },
  { stage: "國民中學", file: "school-zone-js.txt",
    url: ZONES.sourceJuniorUrl },
  /* 總量管制名單所在的那一份（國中表完整版，第 14 頁第一點） */
  { stage: "國民中學", file: "school-zone-js-full.txt", capList: true,
    url: "https://orgws.kcg.gov.tw/001/KcgOrgUploadFiles/10/RelFile/7330/514384/00ef66e4-072e-452b-8fc8-c40e4b365425.pdf" },
];

const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    + "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "accept": "application/pdf,text/html,*/*",
  "accept-language": "zh-TW,zh;q=0.9",
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function grab(url, binary = true) {
  for (let i = 1; i <= 3; i++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 45000);
    try {
      const res = await fetch(url, { headers: UA, redirect: "follow", signal: ac.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
    } catch (e) {
      clearTimeout(t);
      if (i === 3) throw e;
      await sleep(4000);
    }
  }
}

const report = [];
const say = s => { console.log(s); report.push(s); };
let problems = 0;
const bad = s => { problems++; say(`❌ ${s}`); };
const good = s => say(`✅ ${s}`);

/* ---------- 一、下載並轉文字 ---------- */
const texts = {};
for (const S of SOURCES) {
  if (!S.url) { bad(`${S.file}：school-zones.json 裡沒有這份的網址`); continue; }
  try {
    const buf = await grab(S.url);
    const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
    fs.writeFileSync("/tmp/z.pdf", buf);
    let txt = execSync("pdftotext -layout -enc UTF-8 /tmp/z.pdf -", { maxBuffer: 80e6 }).toString();
    /* 有些公文是掃描檔，沒有文字層：檔案一兩百 KB 以上卻只抽得出幾個字。
       2026/12 第一次跑就遇到——國中完整版 1135 KB 只抽出 14 個字，
       所以總量管制名單怎麼比都比不到。這種情況改用 OCR。 */
    if (txt.replace(/\s+/g, "").length < 300 && buf.length > 100 * 1024) {
      say(`  （${S.file} 看起來是掃描檔，沒有文字層，改用 OCR 辨識）`);
      try {
        execSync("rm -rf /tmp/ocr && mkdir -p /tmp/ocr && pdftoppm -r 200 -png /tmp/z.pdf /tmp/ocr/p");
        const pages = execSync("ls /tmp/ocr").toString().trim().split("\n").filter(Boolean);
        const parts = [];
        for (const pg of pages) {
          try {
            parts.push(execSync(`tesseract /tmp/ocr/${pg} - -l chi_tra 2>/dev/null`,
              { maxBuffer: 40e6 }).toString());
          } catch { /* 單頁辨識失敗就跳過，其他頁照常 */ }
        }
        txt = parts.join("\n");
        say(`  （OCR 完成：${pages.length} 頁 → ${txt.replace(/\s+/g, "").length} 字）`);
      } catch (e) {
        say(`  （OCR 失敗：${e.message}）`);
      }
    }
    /* PDF 轉文字會在名稱中間斷行（「立德國民中\n學」），直接比對一定失敗。
       所以另存一份把所有空白拿掉的版本，所有比對都用這一份。 */
    texts[S.file] = { txt, flat: txt.replace(/\s+/g, ""), hash, stage: S.stage, capList: S.capList, url: S.url };
    fs.writeFileSync(path.join(OUT, S.file),
      `# ${S.file.replace(/\.txt$/, "")}\n網址：${S.url}\n`
      + `內容指紋：${hash}\n大小：${(buf.length / 1024).toFixed(0)} KB\n`
      + `抓取時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n`
      + "=".repeat(60) + "\n\n" + txt, "utf-8");
    say(`[下載] ${S.file}　${(buf.length / 1024).toFixed(0)} KB → ${txt.length} 字　指紋 ${hash}`);
  } catch (e) {
    bad(`${S.file}：下載或轉文字失敗（${e.message}）`);
  }
  await sleep(2000);
}

/* ---------- 二、對帳 ---------- */
say("\n── 學年度 ──");
for (const [f, d] of Object.entries(texts)) {
  const years = [...new Set([...d.txt.matchAll(/(\d{3})\s*學年度/g)].map(m => m[1]))];
  if (!years.length) { say(`  ${f}：文字裡找不到學年度`); continue; }
  if (years.includes(YEAR)) good(`${f}：含 ${YEAR} 學年度，與本站資料一致`
    + (years.length > 1 ? `（另出現 ${years.filter(y => y !== YEAR).join("、")}）` : ""));
  else bad(`${f}：文字裡的學年度是 ${years.join("、")}，但本站資料標的是 ${YEAR} 學年度`
    + " ——教育局可能已換版，請重新轉錄");
}

say("\n── 學校名稱 ──");
for (const [f, d] of Object.entries(texts)) {
  if (d.capList) continue;                       /* 完整版只用來對名單 */
  const mine = new Set(ZONES.entries.filter(e => e.stage === d.stage).map(e => e.school));
  const has = n => d.flat.includes(n) || d.flat.includes(n.replace("國民小學", "國小").replace("國民中學", "國中"));
  const missing = [...mine].filter(n => !has(n));
  if (missing.length) bad(`${f}：本站有這些學校，但 PDF 文字裡找不到 → ${missing.join("、")}`);
  else good(`${f}：本站收錄的 ${mine.size} 所學校，PDF 裡都找得到`);
}

say("\n── 總量管制名單 ──");
{
  const capEntry = Object.values(texts).find(d => d.capList) || Object.values(texts).find(d => d.stage === "國民中學");
  const listed = (ZONES.cappedSchools?.[YEAR]?.["國民中學"]?.schools) || [];
  if (!capEntry) bad("沒有可用的國中 PDF 文字，無法對帳");
  else if (!listed.length) bad(`school-zones.json 的 cappedSchools["${YEAR}"] 沒有國中名單`);
  else {
    const notFound = listed.filter(n => !capEntry.flat.includes(n) && !capEntry.flat.includes(n.replace("國中", "國民中學")));
    if (notFound.length) bad(`本站記的名單有這些，PDF 裡找不到 → ${notFound.join("、")}`);
    else good(`本站記的 ${listed.length} 所總量管制國中，PDF 裡都找得到`);

    /* 反方向：PDF 裡「總量管制」字樣附近的校名，有沒有我們沒記到的。
       去空白之後，前一個詞的尾字會黏在校名前面（「總量管制學校明華國中」→「校明華國中」），
       所以抓到候選之後要先去頭再比對，不然會自己製造出假的校名。 */
    const known = new Set([...listed,
      ...ZONES.entries.filter(e => e.stage === "國民中學")
        .map(e => e.school.replace("國民中學", "國中"))]);
    const near = new Set(), unknown = new Set();
    /* 公文同一頁第二點是「空間充裕學校」，就接在總量管制名單後面。
       窗口開太大會把壽山國中那一串也掃進來，誤判成漏記的總量管制學校。
       所以每個窗口在遇到「空間充裕」時就切斷。 */
    for (const m0 of capEntry.flat.matchAll(/總量管制[\s\S]{0,400}/g)) {
      const m = [m0[0].split("空間充裕")[0]];
      for (const raw of (m[0].match(/[\u4e00-\u9fa5]{2,4}(?:高中國中部|國民中學|國中)/g) || [])) {
        const c = raw.replace("國民中學", "國中");
        const hit = [c, c.slice(1), c.slice(2)].find(x => known.has(x));
        if (hit) near.add(hit); else unknown.add(c);
      }
    }
    if (unknown.size) say(`  （PDF 裡有看不懂的校名字串，多半是排版造成的：${[...unknown].join("、")}）`);
    const extra = [...near].filter(n => !listed.includes(n));
    if (extra.length) bad(`PDF 的總量管制段落附近出現、但不在本站名單裡的學校 → ${extra.join("、")}`
      + "（可能是誤抓的鄰近文字，也可能是真的漏了，請人工核對那一頁）");
    else good("PDF 總量管制段落裡沒有出現本站名單以外的學校");
  }
}

say("\n── 里名 ──");
for (const [f, d] of Object.entries(texts)) {
  if (d.capList) continue;
  const NOT = ["全里", "各里", "該里", "本里", "此里", "上里"];
  const mine = new Set();
  ZONES.entries.filter(e => e.stage === d.stage).forEach(e => {
    for (const m of String(e.zone).matchAll(/(^|[^\u4e00-\u9fff])([\u4e00-\u9fff]{2,3}里)/g)) {
      if (!NOT.includes(m[2])) mine.add(m[2]);
    }
  });
  /* PDF 轉文字偶爾會在字與字之間插入換行或缺字，所以找不到時再寬鬆試一次：
     允許每個字之間夾雜其他字元。還是找不到才算真的對不上。 */
  /* 表格會把學校名稱插在學區文字中間：
         …達明里、達勇里、達
     36  博愛國小  三民區  德里、德仁里…
     去掉空白也會變成「達36博愛國小三民區德里」，所以字與字之間要容許一段距離。
     這個寬鬆比對只用來把「排版造成」跟「真的對不上」分開，不會拿來當作相符的依據。 */
  const loose = v => new RegExp(v.split("").join("[^。、]{0,20}")).test(d.flat);
  const missing = [...mine].filter(v => !d.flat.includes(v) && !loose(v));
  const fuzzy = [...mine].filter(v => !d.flat.includes(v) && loose(v));
  if (fuzzy.length) say(`  （${f}：這些里要放寬比對才找得到，多半是 PDF 排版造成的：${fuzzy.join("、")}）`);
  if (missing.length) bad(`${f}：本站有這些里，PDF 文字裡找不到 → ${missing.join("、")}`);
  else good(`${f}：本站收錄的 ${mine.size} 個里，PDF 裡都找得到`);
}

/* ---------- 三、內容指紋 ---------- */
say("\n── 內容指紋（看公文有沒有被換掉）──");
{
  const f = path.join(ROOT, ".github/school-zone-fingerprints.json");
  const prev = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf-8")) : {};
  const now = {};
  for (const [name, d] of Object.entries(texts)) now[name] = d.hash;
  for (const [name, h] of Object.entries(now)) {
    if (!prev[name]) say(`  ${name}：第一次記錄（${h}）`);
    else if (prev[name] !== h) bad(`${name}：公文內容變了（${prev[name]} → ${h}）——請重新轉錄 school-zones.json`);
    else good(`${name}：與上次相同`);
  }
  fs.writeFileSync(f, JSON.stringify(now, null, 2), "utf-8");
}

/* ---------- 四、找有沒有新學年度的公告 ---------- */
say("\n── 教育局站上含「學區」的連結（人工核對用）──");
try {
  const html = await grab("https://www.kh.edu.tw/", false);
  const links = [];
  for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const t = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (!t || !/學區|學年度/.test(t)) continue;
    links.push(`  - ${t}\n    ${new URL(m[1], "https://www.kh.edu.tw/").href}`);
  }
  say([...new Set(links)].slice(0, 20).join("\n") || "  （首頁沒有找到相關連結）");
} catch (e) {
  say(`  （教育局首頁抓取失敗：${e.message}）`);
}

/* ---------- 收尾 ---------- */
const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
const head = problems
  ? `# 學區資料對帳：有 ${problems} 項要處理\n\n`
  : `# 學區資料對帳：全部相符\n\n`;
const tail = "\n\n---\n\n"
  + "**這支看不出來的事**：如果教育局把新學年度放在新的網址、舊網址原封不動，"
  + "內容指紋不會變，這支就不會示警。**每年一月請人工到教育局網站確認一次有沒有新學年度的版本**，"
  + "上面那份連結清單可以當起點。\n";
fs.writeFileSync(path.join(ROOT, ".github/school-zone-check.md"),
  head + `檢查時間：${stamp} UTC\n本站資料標示：${YEAR} 學年度\n\n` + "```\n" + report.join("\n") + "\n```" + tail, "utf-8");

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### 學區資料對帳\n\n${problems ? `**有 ${problems} 項要處理**` : "全部相符"}\n\n\`\`\`\n${report.join("\n")}\n\`\`\`\n`);
}
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT,
    `problems=${problems}\nhas_problems=${problems ? "true" : "false"}\n`);
}
console.log(`\n═══ 對帳結束：${problems} 項要處理 ═══`);
process.exit(0);
