/**
 * 澄果團隊｜「美術館特區值不值得買」整篇數字重算
 * ------------------------------------------------
 * 為什麼要有這支：
 * 這篇的核心數字 13,131 筆在標題、摘要與內文出現 18 次，而網站自己的
 * 統計程式庫（scripts/lib/area-stats.js）算出來是 13,486 筆。
 * 生活圈頁用的是同一支程式庫，所以兩頁對同一件事給出不同數字。
 *
 * 根因是這篇的數字當初是手寫進去的。手寫就會過期，而且是整篇一起過期——
 * 逐年中位、屋齡分層、總價帶、房型、四區比較全部相關聯，改一個就要全部改。
 *
 * 所以這支不是「改幾個數字」，是把整篇的數字段落**由資料重新產生**。
 * 資料更新後重跑一次就會全部對齊，不會再有單點過期。
 *
 * 不動的部分：標題句型、段落語氣、結論表格的判斷文字——那是人寫的內容。
 * 只有數字與直接由數字推出的敘述（上漲幾成、佔比、誰比誰高）由程式算。
 *
 * 用法： node regen-artmuseum.mjs <網站根目錄> <輸出匯入檔>
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.argv[2], OUT = process.argv[3];
if (!ROOT || !OUT) { console.error("用法: node regen-artmuseum.mjs <網站根目錄> <輸出>"); process.exit(1); }

const { yearly, byRooms, priceBands, ageSplit } =
  await import(path.join(ROOT, "scripts/lib/area-stats.js"));

const AREA = { "01": "美術館特區", "02": "農十六特區", "03": "瑞豐・巨蛋", "04": "中都重劃區" };
const nf = n => Number(n).toLocaleString("en-US");
const pct = n => `${Math.round(n)}%`;

/* ---------- 取數 ---------- */
const Y = yearly("01");
const A = ageSplit("01");
const PB = priceBands("01");
const BR = byRooms("01");

const total = Y.sample;
const first = Y.first, last = Y.last, peak = Y.peak;
const upPct = Math.abs(Y.changePct);
const fromPeak = Math.abs(Y.fromPeakPct);

/* 屋齡分層表：取最近 5 個年度，且全部中位要有值 */
const ageRows = A.rows.slice(-5).map(r => {
  const all = Y.rows.find(x => x.year === r.year)?.unit;
  return { ...r, all };
}).filter(r => r.all !== null && r.all !== undefined);
const peakAge = ageRows.find(r => r.year === peak.year);
const lastAge = ageRows[ageRows.length - 1];

/* 總價帶表：沿用原本的呈現範圍——略過佔比過小的頭尾 */
const bands = PB.rows.filter(r => r.share >= 2);
const bandLabel = r => `${nf(r.from)}–${nf(r.to)}`;
/* 1,000–2,000 萬這一段 */
const mid = PB.rows.filter(r => r.from >= 1000 && r.to <= 2000);
const midShare = mid.reduce((s, r) => s + r.share, 0);
const midPings = mid.map(r => r.pings);

/* 房型 */
const ROOM = { 1: "一房", 2: "二房", 3: "三房", 4: "四房", 5: "五房以上" };
const three = BR.rows.find(r => r.rooms === 3);
const topRoom = [...BR.rows].sort((a, b) => b.share - a.share)[0];
const dearest = [...BR.rows].sort((a, b) => b.unit - a.unit)[0];

/* 四區比較 */
const areas = Object.keys(AREA).map(c => {
  const y = yearly(c), a = ageSplit(c);
  const lastYear = last.year;
  const row = y.rows.find(r => r.year === lastYear);
  const ar = a.rows.find(r => r.year === lastYear);
  return { code: c, name: AREA[c], sample: y.sample,
           all: row?.unit ?? null, old: ar?.oldMed ?? null, newShare: ar?.newShare ?? null };
});
const byAll = areas.filter(a => a.all !== null).sort((x, y2) => y2.all - x.all);
const byOld = areas.filter(a => a.old !== null).sort((x, y2) => y2.old - x.old);
const noOld = areas.filter(a => a.old === null).map(a => a.name);
const me = areas.find(a => a.code === "01");
const second = areas.filter(a => a.code !== "01").sort((x, y2) => y2.sample - x.sample)[0];
const ratio = (me.sample / second.sample).toFixed(1);
const newHeavy = areas.filter(a => a.newShare !== null).sort((x, y2) => y2.newShare - x.newShare)[0];
const newZero = areas.filter(a => a.newShare === 0).map(a => a.name);

/* ---------- 組文章 ---------- */
const all = JSON.parse(readFileSync(path.join(ROOT, "data/articles.json"), "utf-8")).articles;
const orig = all.find(a => a.slug === "art-museum-worth-buying");
if (!orig) throw new Error("找不到 art-museum-worth-buying");
const art = structuredClone(orig);

const p = t => ({ type: "p", text: t });
const h = t => ({ type: "h", text: t });
const nt = t => ({ type: "note", text: t });
const tb = (head, rows) => ({ type: "table", head, rows });

art.title = `高雄美術館特區值不值得買？${nf(total)} 筆成交怎麼說`;
art.summary = `美術館特區的房價這幾年怎麼走、現在在什麼位置？本文用內政部實價登錄在這一區的 `
  + `${nf(total)} 筆電梯住宅成屋成交（${first.year}–${last.year}）回答。`
  + `重點不是「漲了多少」，而是 ${peak.year} 年的高點要怎麼讀——`
  + `變的是成交組成，不是同一間房子的價格。`;

art.blocks = [
  p(`美術館特區位於高雄市鼓山區，以內惟埤文化園區與高雄市立美術館為核心。`
    + `這篇不談印象，直接用內政部實價登錄在這一區的 **${nf(total)} 筆**電梯住宅成屋成交紀錄`
    + `（${first.year}–${last.year}）來看它的價格走勢、產品結構，以及跟隔壁三區的相對位置。`),
  orig.blocks[1],
  orig.blocks[2],

  h("一、十四年的長期走勢"),
  p(`單價中位數從 ${first.year} 年的 ${first.unit} 萬元／坪，到 ${last.year} 年的 ${last.unit} 萬元／坪，`
    + `累計上漲約 ${upPct}%。這段期間的高點在 **${peak.year} 年的 ${peak.unit} 萬元／坪**，`
    + `${last.year} 年比高點低約 ${fromPeak}%。`),
  p(`但「比高點低 ${fromPeak}%」這句話，單獨拿出來會讓人判斷錯誤。下一段是這篇最重要的部分。`),

  h(`二、${peak.year} 年的高點要怎麼讀：變的是成交組成，不是房子`),
  orig.blocks[7],
  tb(["年度", "全部單價中位", `屋齡 ${A.oldMin} 年以上中位`, `屋齡 ${A.newMax} 年內中位`, `屋齡 ${A.newMax} 年內佔比`],
    ageRows.map(r => [String(r.year), String(r.all), r.oldMed === null ? "樣本不足" : String(r.oldMed),
                      r.newMed === null ? "樣本不足" : String(r.newMed), pct(r.newShare)])),
  p(`「全部中位」從 ${peak.unit} 掉到 ${last.unit}，看起來像跌了 ${fromPeak}%。但同一段期間，`
    + `**屋齡 ${A.oldMin} 年以上的中位只從 ${peakAge.oldMed} 變成 ${lastAge.oldMed} 萬元／坪，幾乎沒有動**。`
    + `真正改變的是成交組成：屋齡 ${A.newMax} 年內的新成屋佔比從 ${pct(peakAge.newShare)} 降到 ${pct(lastAge.newShare)}。`),
  orig.blocks[10],
  nt(`${last.year} 年這一區屋齡 ${A.newMax} 年內的成交單價中位仍有 **${lastAge.newMed} 萬元／坪**。`
    + `所以拿 ${last.unit} 萬去看一間剛交屋的新成屋會嚴重低估，`
    + `拿 ${peak.unit} 萬去看一間二十年的中古屋則會嚴重高估。看這一區的價格，先問屋齡。`),

  h("三、你的預算買得到什麼"),
  p(`以近 ${PB.years} 年（${PB.since} 年起）的 ${nf(PB.sample)} 筆成交來看，總價帶的分布是這樣：`),
  tb(["總價帶（萬元）", "佔成交比例", "權狀中位（坪）", "該帶單價中位（萬／坪）"],
    bands.map(r => [bandLabel(r), `${r.share}%`, String(r.pings), String(r.unit)])),
  p(`最密集的是 **1,000–2,000 萬**這一段，合計約 ${Math.round(midShare)}% 的成交落在這裡，`
    + `對應的權狀中位是 ${midPings.join(" 坪與 ")} 坪。`),
  nt(`這裡要講明白，免得抓錯預算：1,000–2,000 萬在這一區買到的是**兩房或偏小的三房**。`
    + `要買到中位規格的三房（權狀中位 ${three.pings} 坪、總價中位 ${nf(three.total)} 萬元），`
    + `預算要抓到 ${nf(Math.round(three.total / 100) * 100)} 萬上下。`),
  orig.blocks[17],

  h(`四、房型：${ROOM[topRoom.rooms]}是主流，${dearest.rooms === topRoom.rooms ? "單價也最貴" : `但 ${ROOM[dearest.rooms]} 單價最貴`}`),
  tb(["房型", "單價中位（萬／坪）", "總價中位（萬元）", "權狀中位（坪）", "佔成交比例", "筆數"],
    BR.rows.map(r => [ROOM[r.rooms] || `${r.rooms} 房`, String(r.unit), nf(r.total),
                      String(r.pings), `${r.share}%`, nf(r.n)])),
  orig.blocks[20],

  h("五、跟隔壁三區比，它在什麼位置"),
  p(`${last.year} 年四個生活圈的全部單價中位：`
    + byAll.map(a => `${a.name} ${a.all}`).join(" ＞ ") + `（萬元／坪）。`),
  nt(`**但這四個數字不能直接比。**${newHeavy.name}有 ${pct(newHeavy.newShare)} 的成交是屋齡 ${A.newMax} 年內的新成屋，`
    + (newZero.length ? `${newZero.join("、")}近年的新成屋掛零` : "各區的新屋佔比差距很大")
    + `——拿它們的「全部中位」互比，比的是產品組合不是價格水準。`),
  p(`比較對等的比法是只看屋齡 ${A.oldMin} 年以上的中古屋：`
    + byOld.map(a => `${a.name} ${a.old}`).join(" ＞ ")
    + `（萬元／坪${noOld.length ? `；${noOld.join("、")}該屋齡層的樣本不足，不列入` : ""}）。`),
  p(`也就是說，美術館特區不是四區裡單價最高的。它真正的優勢是**樣本厚**——`
    + `${nf(total)} 筆成交是第二名${second.name}（${nf(second.sample)} 筆）的 ${ratio} 倍，`
    + `這代表不論你要出價還是訂價，可比的成交案例都多得多。`),

  orig.blocks[26],
  orig.blocks[27],
  ...orig.blocks.slice(28),
];

/* ---------- FAQ 也要重算：它是結構化資料，Google 與 AI 直接取用 ---------- */
const two = BR.rows.find(r => r.rooms === 2);
const four = BR.rows.find(r => r.rooms === 4);
const rank = byAll.findIndex(a => a.code === "01") + 1;
art.faq = [
  { q: "高雄美術館特區的房價現在多少？",
    a: `${last.year} 年美術館特區（高雄市鼓山區）電梯住宅的成交單價中位數是 ${last.unit} 萬元／坪。`
      + `但這個數字混了兩種產品：同年屋齡 ${A.oldMin} 年以上的中位是 ${lastAge.oldMed} 萬元／坪，`
      + `屋齡 ${A.newMax} 年內的新成屋中位是 ${lastAge.newMed} 萬元／坪。`
      + `抓參考價要用與你物件屋齡相近的那一層，不要用全部中位。`
      + `資料來源為內政部實價登錄，${first.year}–${last.year} 共 ${nf(total)} 筆成交。` },
  { q: "美術館特區的房價從高點跌下來了嗎？",
    a: `全部中位從 ${peak.year} 年的 ${peak.unit} 萬元／坪變成 ${last.year} 年的 ${last.unit} 萬元／坪，`
      + `看起來像跌了 ${fromPeak}%，但同一段期間屋齡 ${A.oldMin} 年以上的中位只從 ${peakAge.oldMed} `
      + `變成 ${lastAge.oldMed} 萬元／坪，幾乎沒有動。真正改變的是成交組成：`
      + `屋齡 ${A.newMax} 年內的新成屋佔比從 ${pct(peakAge.newShare)} 回到 ${pct(lastAge.newShare)}，`
      + `是交屋潮來了又過去，不是同一批房子跌價。`
      + `${last.year} 年該區屋齡 ${A.newMax} 年內的成交中位仍有 ${lastAge.newMed} 萬元／坪。` },
  { q: "在美術館特區買三房要準備多少錢？",
    a: `以近 ${BR.years} 年（${BR.since} 年起）的實價登錄成交計算，美術館特區的三房權狀中位 ${three.pings} 坪、`
      + `總價中位 ${nf(three.total)} 萬元、單價中位 ${three.unit} 萬元／坪，`
      + `三房佔該區成交的 ${three.share}%（${nf(three.n)} 筆）。`
      + `預算 1,000–2,000 萬是這一區成交最密集的一段，但那個預算對應的權狀中位是 `
      + `${midPings.join(" 到 ")} 坪，買到的多半是兩房或偏小的三房。` },
  { q: "美術館特區是高雄四大生活圈裡最貴的嗎？",
    a: `${rank === 1 ? "是" : "不是"}。${last.year} 年的全部單價中位排序是 `
      + byAll.map(a => `${a.name} ${a.all}`).join("、") + `（萬元／坪），美術館特區排第 ${rank}。`
      + `不過這四個數字不宜直接比，因為各區的新成屋佔比差很多。`
      + `只看屋齡 ${A.oldMin} 年以上的中古屋，排序是 `
      + byOld.map(a => `${a.name} ${a.old}`).join("、") + `（萬元／坪）。` },
  { q: "為什麼四房的單價比三房低，總價卻比較高？",
    a: `因為大坪數產品的單價通常不會等比往上走。以美術館特區近 ${BR.years} 年的成交看，`
      + `三房單價中位 ${three.unit} 萬元／坪、總價中位 ${nf(three.total)} 萬元；`
      + `四房單價中位 ${four.unit} 萬元／坪、總價中位 ${nf(four.total)} 萬元。`
      + `所以用單價去挑房型，會得到和實際預算相反的結論，要看總價。` },
  { q: "美術館特區的行情為什麼比其他區好抓？",
    a: `因為成交樣本最多。本站收錄的四個生活圈中，美術館特區在 ${first.year}–${last.year} `
      + `共有 ${nf(total)} 筆電梯住宅成交，是第二名${second.name}（${nf(second.sample)} 筆）的 ${ratio} 倍。`
      + `樣本多代表可比的參考案例多，不論買方估價或賣方訂價都比較有依據，`
      + `單一筆特殊交易也不容易扭曲整體的中位數。` },
  orig.faq[orig.faq.length - 1],
];

art.statsBasis = `本文所有數字取自內政部不動產交易實價查詢服務網在美術館特區的逐筆成交紀錄，`
  + `統計對象為電梯住宅（住宅大樓與華廈）的成屋買賣，期間 ${first.year}–${last.year}、共 ${nf(total)} 筆。`
  + `已排除標示解約的紀錄、店面與非住宅用途、預售屋（預售的交易日是簽約日，交屋還要兩三年，混進逐年序列會讓年份失真），`
  + `以及單價超出 3–150 萬元／坪合理區間的資料異常。所有價格皆為中位數而非平均。`
  + `單一年度成交少於 30 筆者不列出；屋齡依實價登錄的「建築完成年月」計算，該欄位空白或格式異常者不列入屋齡分層，`
  + `各分層樣本不足 ${15} 筆不計算中位數。總價帶與房型為近 ${PB.years} 年（${PB.since} 年起）的成交。`
  + `${last.year} 年尚未結束，且實價登錄於每月 1、11、21 日批次公告、延遲一至兩個月，`
  + `當年度的成交筆數會持續補進來，不宜與完整年度比較成交量。`
  + `本文的數字由程式直接讀取本站的生活圈資料池計算，與生活圈頁、房價走勢頁同一套統計程式，`
  + `資料更新後會一併重算。統計基準日 ${new Date().toISOString().slice(0, 10)}。`;
art.updated = new Date().toISOString().slice(0, 10);

/* ---------- 防呆 ---------- */
for (const k of Object.keys(orig)) {
  if (["blocks", "summary", "title", "statsBasis", "updated", "faq"].includes(k)) continue;
  if (JSON.stringify(art[k]) !== JSON.stringify(orig[k])) throw new Error(`${k} 被改動了`);
}
const w = s => { let n = 0; for (const c of String(s)) n += c.codePointAt(0) > 0x2e80 ? 2 : 1; return n; };
if (w(art.title) + 10 > 60) throw new Error(`標題 ${w(art.title) + 10} 半形，超過 60`);
if (JSON.stringify(art).includes("13,131")) throw new Error("還有殘留的舊數字 13,131");

writeFileSync(OUT, JSON.stringify({ articles: [art] }, null, 2), "utf-8");
console.log(`重算完成：${orig.blocks.length} → ${art.blocks.length} 個區塊`);
console.log(`  標題　${art.title}（${w(art.title) + 10} 半形）`);
console.log(`  總筆數　${nf(orig.blocks[0].text.match(/\*\*([\d,]+) 筆\*\*/)?.[1] || "?")} → ${nf(total)}`);
console.log(`  ${last.year} 中位　${last.unit}　｜高點 ${peak.year} 年 ${peak.unit}　｜累計 +${upPct}%　｜比高點 -${fromPeak}%`);
console.log(`  屋齡${A.oldMin}+　${peakAge.oldMed} → ${lastAge.oldMed}　｜新屋佔比 ${pct(peakAge.newShare)} → ${pct(lastAge.newShare)}`);
console.log(`  近${PB.years}年樣本　總價帶 ${nf(PB.sample)}　房型 ${nf(BR.sample)}`);
console.log(`  四區全部中位　${byAll.map(a => a.name + " " + a.all).join(" ＞ ")}`);
console.log(`  四區屋齡${A.oldMin}+　${byOld.map(a => a.name + " " + a.old).join(" ＞ ")}`);
