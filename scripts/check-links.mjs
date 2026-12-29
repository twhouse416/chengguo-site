/**
 * 澄果團隊｜文章外部連結健檢
 * ------------------------------------------------
 * 為什麼要有這支：
 * 文章裡引用的官方出處（財政部、央行、內政部、區公所……）會搬家或下架，
 * 而政府網站改版特別頻繁。連結掛掉的文章對讀者是死路，對 Google 的
 * E-E-A-T 也是扣分，但沒有人會定期去點。
 *
 * 另一個用途（2026/11）：開發時的沙箱連不到 .gov.tw，無法親自確認
 * 候選網址指到哪一頁。這支會把每個網址的「最終網址」與「頁面標題」抓回來，
 * 所以指錯地方也看得出來——不是只看通不通。
 *
 * 用法：
 *   node scripts/check-links.mjs            檢查文章裡的所有外部連結
 *   node scripts/check-links.mjs --candidates  連同下方 CANDIDATES 一起檢查
 *
 * 刻意不讓它失敗阻斷建置：連結掛掉是內容問題，由人判斷要換成什麼。
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const WITH_CANDIDATES = process.argv.includes("--candidates");

/* 一次性的候選清單：要補進文章 sources 欄位之前先驗一遍。
   驗完、網址確定之後，這個陣列就可以清空（留著也只是多檢查幾條）。 */
const CANDIDATES = [
  /* 第三輪（2026/11/20）。前兩輪已把 31 篇文章要用的網址全部驗完，
     只剩一個缺口：「看屋時就該查的六件事」（謄本篇）的主管機關是地政單位，
     而內政部地政司 www.land.moi.gov.tw 三種寫法在第二輪全部連不到
     （整站層級擋掉，不是網址打錯），所以改驗高雄市地政局與電子謄本系統。
     驗出哪一個可用，就補進那一篇的資料來源。 */
  "https://landp.kcg.gov.tw/",        // 應為 高雄市政府地政局
  "https://land.kcg.gov.tw/",         // 備援寫法
  "https://ep.land.nat.gov.tw/",      // 應為 全國地政電子謄本系統
];

/* 判定規則（正常／內容失效／被防護擋下／失效）放在 lib/link-classify.mjs，
   有獨立的測試 scripts/test-link-check.mjs，素材在 tests/link-check-fixtures.json。 */
import { classify } from "./lib/link-classify.mjs";

/* ---------- 收集文章裡的外部連結 ---------- */
function collect() {
  const p = path.join(ROOT, "data/articles.json");
  const arts = JSON.parse(fs.readFileSync(p, "utf-8")).articles.filter(a => !a.draft);
  const map = new Map();   // url → [{slug, where}]
  const add = (url, slug, where) => {
    const u = url.replace(/[.,。、）)]+$/, "");
    if (!/^https?:\/\//.test(u)) return;
    if (!map.has(u)) map.set(u, []);
    map.get(u).push({ slug, where });
  };
  for (const a of arts) {
    (a.sources || []).forEach(s => s?.url && add(s.url, a.slug, "資料來源欄位"));
    /* 內文的 markdown 連結與裸網址都要抓 */
    const text = JSON.stringify(a);
    for (const m of text.matchAll(/https?:\/\/[^"\\\s)）]+/g)) {
      add(m[0], a.slug, "內文");
    }
  }
  return map;
}

/* ---------- 抓一頁 ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function probe(url) {
  /* 政府網站多半擋沒有 UA 的請求，也常對 HEAD 回 405，所以一律用 GET。 */
  const headers = {
    "user-agent": "Mozilla/5.0 (compatible; k7-link-check/1.0; +https://k7.com.tw/)",
    "accept": "text/html,application/xhtml+xml,*/*",
    "accept-language": "zh-TW,zh;q=0.9",
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 20000);
    try {
      const res = await fetch(url, { headers, redirect: "follow", signal: ac.signal });
      clearTimeout(timer);
      let title = "";
      let body = "";
      const ct = res.headers.get("content-type") || "";
      if (/html/i.test(ct)) {
        body = (await res.text()).slice(0, 200000);
        const m = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (m) title = m[1].replace(/\s+/g, " ").trim().slice(0, 70);
      } else {
        title = `（${ct.split(";")[0] || "非 HTML"}）`;
      }
      const c = classify({ status: res.status, headers: res.headers, contentType: ct, body });
      return { ok: c.kind === "ok", kind: c.kind, status: res.status,
               soft404: c.kind === "soft404" ? c.reason : "",
               blocked: c.kind === "blocked" ? c.reason : "",
               finalUrl: res.url !== url ? res.url : "",
               title: c.kind === "soft404" ? `${c.reason}（HTTP ${res.status}）` : title };
    } catch (e) {
      clearTimeout(timer);
      if (attempt === 2) {
        return { ok: false, kind: "dead", status: 0, finalUrl: "",
                 title: String(e.message || e).slice(0, 60) };
      }
      await sleep(2000);
    }
  }
}

/* ---------- 主流程 ---------- */
const map = collect();
if (WITH_CANDIDATES) {
  CANDIDATES.forEach(u => { if (!map.has(u)) map.set(u, [{ slug: "（候選，尚未使用）", where: "候選清單" }]); });
}
const urls = [...map.keys()].sort();
console.log(`要檢查 ${urls.length} 條外部連結${WITH_CANDIDATES ? "（含候選清單）" : ""}\n`);

const dead = [], moved = [], blocked = [], rows = [];
/* 狀態文字：四種結果各一種說法，CI 摘要、報告檔、終端機共用 */
const label = r => r.kind === "ok" ? (r.finalUrl ? "轉址" : "正常")
  : r.kind === "blocked" ? `被網站防護擋下，無法自動確認（HTTP ${r.status}）`
  : r.kind === "soft404" ? `內容失效（HTTP ${r.status}）` : `失效 ${r.status}`;
for (const u of urls) {
  const r = await probe(u);
  const users = map.get(u);
  const tag = r.ok ? (r.finalUrl ? "→轉址" : " 正常 ") : r.kind === "blocked" ? "被擋下" : (r.soft404 ? "內容失效" : " 失效 ");
  console.log(`[${tag}] ${String(r.status).padStart(3)}  ${u}`);
  if (r.title) console.log(`             ${r.title}`);
  if (r.blocked) console.log(`             ${r.blocked}`);
  if (r.finalUrl) console.log(`             轉到 ${r.finalUrl}`);
  rows.push({ url: u, ...r, users });
  if (r.kind === "blocked") blocked.push({ url: u, status: r.status, note: r.blocked, users });
  else if (!r.ok) dead.push({ url: u, status: r.status, note: r.title, users });
  else if (r.finalUrl) moved.push({ url: u, to: r.finalUrl, users });
  await sleep(800);          // 對政府網站客氣一點，不要連續猛打
}

const okCount = urls.length - dead.length - blocked.length;
console.log(`\n═══ 完成：${urls.length} 條，失效 ${dead.length} 條、被防護擋下 ${blocked.length} 條、轉址 ${moved.length} 條 ═══`);

/* ---------- 給 CI 用的輸出 ---------- */
if (process.env.GITHUB_STEP_SUMMARY) {
  const esc = s => String(s || "").replace(/\|/g, "\\|");
  let md = `### 文章外部連結健檢\n\n共 ${urls.length} 條：正常 ${okCount} 條、`
         + `失效 ${dead.length} 條、被防護擋下 ${blocked.length} 條、轉址 ${moved.length} 條\n\n`
         + `| 狀態 | 網址 | 實際頁面標題 | 用在哪 |\n|---|---|---|---|\n`;
  for (const r of rows) {
    const who = [...new Set(r.users.map(x => x.slug))].slice(0, 2).join("、")
      + (new Set(r.users.map(x => x.slug)).size > 2 ? " 等" : "");
    md += `| ${r.ok || r.kind === "blocked" ? label(r) : "**" + label(r) + "**"} `
        + `| ${esc(r.url)} | ${esc(r.title)}${r.finalUrl ? `<br>→ ${esc(r.finalUrl)}` : ""} | ${esc(who)} |\n`;
  }
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}
/* 把報告也寫成檔案提交回 repo，開發端就不必請使用者複製貼上。
   放在 .github/ 之下：GitHub Pages 不會發布以點開頭的目錄，
   所以這份報告進得了版本庫、但不會出現在網站上。 */
{
  const dir = path.join(ROOT, ".github");
  if (fs.existsSync(dir)) {
    const esc = s => String(s || "").replace(/\|/g, "\\|");
    let md = `# 文章外部連結健檢\n\n`
      + `檢查時間：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\n\n`
      + `共 ${urls.length} 條：正常 ${okCount} 條、失效 ${dead.length} 條、被防護擋下 ${blocked.length} 條、轉址 ${moved.length} 條\n\n`
      + `| 狀態 | 網址 | 實際頁面標題 | 用在哪 |\n|---|---|---|---|\n`;
    for (const r of rows) {
      const who = [...new Set(r.users.map(x => x.slug))].slice(0, 3).join("、");
      md += `| ${label(r)} `
          + `| ${esc(r.url)} | ${esc(r.title)}${r.finalUrl ? `<br>→ ${esc(r.finalUrl)}` : ""} | ${esc(who)} |\n`;
    }
    fs.writeFileSync(path.join(dir, "link-check-report.md"), md, "utf-8");
    console.log("\n[寫出] .github/link-check-report.md");
  }
}

if (process.env.GITHUB_OUTPUT) {
  let body = "";
  if (dead.length) {
    body += `## ${dead.length} 條外部連結失效\n\n`;
    for (const d of dead) {
      const who = [...new Set(d.users.map(x => `${x.slug}（${x.where}）`))].join("、");
      body += `- ${d.url}\n  狀態 ${d.status}${d.note ? `：${d.note}` : ""}\n  用在：${who}\n`;
    }
    body += `\n政府網站改版很常見，多半是搬家不是下架；`
         + `請到該機關網站找新的頁面，在後台把文章的「資料來源」換掉。\n`;
  }
  /* 被防護擋下的不算失效，但要讓人知道哪幾條是程式看不到的，有空用瀏覽器點一下 */
  let blockedBody = "";
  if (blocked.length) {
    blockedBody += `另有 ${blocked.length} 條被網站的機器人防護擋下，程式無法自動確認（不算失效，建議偶爾用瀏覽器點一下）：\n`;
    for (const d of blocked) {
      const who = [...new Set(d.users.map(x => x.slug))].join("、");
      blockedBody += `- ${d.url}（${d.note}；用在：${who}）\n`;
    }
  }
  if (dead.length && blockedBody) body += `\n${blockedBody}`;
  fs.appendFileSync(process.env.GITHUB_OUTPUT,
    [`dead_count=${dead.length}`, `moved_count=${moved.length}`, `blocked_count=${blocked.length}`,
     `has_dead=${dead.length ? "true" : "false"}`,
     `body<<LINK_EOF\n${body}\nLINK_EOF`,
     `blocked_body<<LINK_EOF\n${blockedBody}\nLINK_EOF`].join("\n") + "\n");
}
process.exit(0);
