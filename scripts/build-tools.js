/**
 * 澄果團隊｜試算工具頁產生器
 * ------------------------------------------------
 * 每個工具的文字內容（說明、Notes、FAQ、CTA）都定義在這裡，
 * 建置時寫成靜態 HTML；計算器本身仍由 React 掛載到 #calc。
 *
 * 要改工具頁的文案，改這個檔案。
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildTool } from "./lib/tool-shell.js";
import { schoolZoneRelated } from "./lib/related.js";
import { esc, unitStr } from "./lib/layout.js";
import { AREAS } from "./build-areas.js";
import { CURRENT as CBC } from "./lib/cbc-policy.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

/* 計算器原始碼是 JSX，瀏覽器看不懂。
 * 以前的做法是把 @babel/standalone 一起載進頁面、在瀏覽器裡即時編譯，
 * 代價是使用者要等一個很大的腳本下載完、編譯完，計算器才會出現。
 * 改成建置時就編譯好、直接內嵌編譯後的 JS，頁面就不必再載 Babel。
 *
 * @babel/core 找不到時不讓整個建置掛掉（例如有人在沒跑 npm ci 的環境下手動建置），
 * 改成原樣輸出並回報，頁面會退回舊的瀏覽器端編譯模式。
 */
let babel = null;
try {
  babel = (await import("@babel/core")).default;
} catch {
  console.warn("[警告] 找不到 @babel/core，工具頁改用瀏覽器端編譯（請先跑 npm ci）");
}

function calc(slug) {
  const src = readFileSync(path.join(__dirname, `tools/${slug}.calc.js`), "utf-8");
  if (!babel) return { code: src, precompiled: false };
  const { code } = babel.transformSync(src, {
    presets: [["@babel/preset-react", { runtime: "classic" }]],
    filename: `${slug}.calc.js`,
    compact: false,
    comments: false,
    babelrc: false,
    configFile: false,
  });
  return { code, precompiled: true };
}

/* 學區工具的標題與說明要帶實際數字（幾個里、幾所學校），
   但數字不能寫死——官方每學年會調整 data/school-zones.json。
   所以在這裡從同一份資料算一次，標題與 description 都用這組數字。

   為什麼值得這樣做：Search Console 實測，/tools/school-zone/ 是全站
   曝光最高的一頁（1,892 次、平均排名 8.1），點閱率卻只有 0.58%。
   同期間排名相近的文章頁是 3.94%。差別在標題——文章是問句開頭、
   數字在前三十個字元內，工具頁原本的標題只是在描述這一頁是什麼。 */
const ZONE = (() => {
  try {
    const d = JSON.parse(readFileSync(path.join(ROOT, "data/school-zones.json"), "utf-8"));
    const e = d.entries || [];
    const es = new Set(e.filter(x => x.stage === "國民小學").map(x => x.school));
    const js = new Set(e.filter(x => x.stage === "國民中學").map(x => x.school));
    const li = new Set();
    e.forEach(x => String(x.zone || "").split(/[、。；]/).forEach(z => {
      const m = z.match(/([一-龥]{1,6}里)/);
      if (m) li.add(x.zoneDistrict + m[1]);
    }));
    const districts = [...new Set(e.map(x => x.zoneDistrict))];
    return { es: es.size, js: js.size, all: es.size + js.size, li: li.size,
             districts, year: d.schoolYear || "" };
  } catch {
    return { es: 0, js: 0, all: 0, li: 0, districts: [], year: "" };
  }
})();

export const TOOLS = [
  /* ---------- 01 學區查詢 ---------- */
  {
    slug: "school-zone",
    code: "Tool 01",
    title: "澄果團隊高雄學區查詢",
    pageTitle: ZONE.li
      ? `高雄學區查詢｜${ZONE.li} 個里對照 ${ZONE.all} 所國小國中`
      : "高雄學區查詢｜選行政區與里別，查國小與國中學區",
    description: ZONE.li
      ? `澄果團隊高雄學區查詢：選行政區與里別，一次查出對應的國小與國中。收錄${ZONE.districts.join("、")}共 ${ZONE.li} 個里、`
        + `${ZONE.es} 所國小與 ${ZONE.js} 所國中，逐字轉錄自高雄市${ZONE.year}學年度學區劃分一覽表，並標示總量管制與自由學區。`
      : "澄果團隊高雄學區查詢：查詢高雄市鼓山區、左營區、三民區各里對應的國小與國中學區，資料依高雄市學區劃分一覽表逐字轉錄，並標示總量管制與自由學區。",
    keywords: "高雄學區查詢,高雄國中學區,美術館特區學區,農十六學區,鼓山區國小學區,鼓山區國中學區,左營區學區,三民區學區,高雄總量管制學校",
    intro: "台灣房屋澄果團隊製作的高雄學區查詢工具。選擇行政區與里別，一次查出對應的國小與國中學區。目前收錄澄果團隊主力生活圈所在的鼓山區、左營區、三民區。",
    notes: [
      "資料依據高雄市115學年度國民小學、國民中學學區劃分一覽表，逐字轉錄，未經改寫。國中表格同一格內原本分行條列，本站以分號銜接，文字未改寫。",
      "學區以「里」與「鄰」劃分，同一個里可能分屬不同學校。本工具只能查到里，鄰別請自行對照原文。",
      "「自由學區」表示該範圍可在兩所學校之間選擇。",
      "「總量管制學校」名額有限，即使設籍在學區內仍可能需要抽籤或改分發，務必先向學校確認。國小的總量管制註記寫在學區欄位裡，國中則列在國民中學學區劃分一覽表最後一頁的名單（115學年度共 15 所），本頁兩者都會標示。",
      "目前收錄國民小學與國民中學，涵蓋鼓山區、左營區、三民區。校址在其他行政區、但學區跨到這三區的學校也會出現在結果中，並標示校址所在地。",
      "學區每學年可能調整，本頁資料僅供參考，正式依據請以教育局及各校公告為準。",
    ],
    sourceName: "國民小學學區劃分一覽表（官方 PDF）",
    sourceUrl: "https://orgws.kcg.gov.tw/001/KcgOrgUploadFiles/225/relfile/0/10486/82b13979-92d5-4bb2-ad6d-9746c86ac3e0.pdf",
    sources: [["國民中學學區劃分一覽表（官方 PDF）", "https://orgws.kcg.gov.tw/001/KcgOrgUploadFiles/326/RelFile/70194/510988/563dec37-81f8-493e-a45f-90003afa40e1.pdf"]],
    faq: [
      ["高雄的國小、國中學區怎麼查？",
       "高雄市的國小與國中學區都以「里」甚至「鄰」劃分，同一個里可能分屬不同學校。可以在本頁選擇行政區與里別，一次查出對應的國小與國中，並對照官方原文確認自己所在的鄰別。不確定時建議直接向學校或區公所確認。"],
      ["什麼是總量管制學校？對買房有什麼影響？",
       "總量管制學校因為容量已接近上限，名額有限。即使戶籍設在學區內，仍可能需要抽籤或改分發到鄰近學校。高雄市115學年度的名單中，本站收錄的鼓山區、左營區、三民區範圍內共有 3 所國小（中山、龍華、河堤）與 7 所國中（七賢、明華、左營、龍華、福山、陽明、五福）。要注意這份名單講的是新生分發的總量管制，跟在校生各年級當下還收不收得了轉入是兩回事，轉學請直接向預計轉入的學校確認該年級的實際情形。"],
      ["自由學區是什麼意思？",
       "自由學區指的是某個里或某幾個鄰被劃分為可在兩所學校之間自行選擇。官方原文會標示「與○○國小自由學區」，本頁保留原文供對照。"],
      ["美術館特區和農十六的學區一樣嗎？",
       "不一樣，而且兩區內部也不是單一學區。兩區都在鼓山區，但依所在的里與鄰分屬不同學校。建議直接用本頁查詢你要看的物件所在里別。"],
      ["國小和國中學區會一樣嗎？",
       "不一定。國小與國中是兩套獨立的學區劃分，同一個里的國小學區與國中學區可能分屬不同學校，也可能其中一個是自由學區、另一個不是。買房如果同時考慮兩個階段，兩邊都要各自確認。"],
      ["設籍多久才能入學？",
       "各校與各學年度的規定可能不同，部分熱門學校會要求一定的設籍期間。這部分不在本工具的資料範圍內，請直接向該校查詢。"],
    ],
    ctaTitle: "想知道某個社區實際讀哪間學校？",
    ctaBody: "學區牽涉到鄰別與設籍時間，社區跨鄰的狀況也不少。把你在看的物件地址給我們，澄果團隊直接幫你查清楚。",
  },

  /* ---------- 02 房貸試算 ---------- */
  {
    slug: "mortgage",
    code: "Tool 02",
    title: "澄果團隊房貸試算",
    pageTitle: "房貸月付金怎麼算？總價、成數、年限一次試算",
    description: "輸入房屋總價、貸款成數、年限與利率，立刻算出每月應繳金額、利息總額與本息比例，並可加入寬限期與家庭月收入評估負擔比。",
    keywords: "房貸試算,月付金試算,房貸利率,寬限期,房貸負擔比,高雄買房,自備款",
    intro: "把總價、成數、年限與利率填進去，立刻看到每月要繳多少、一共付出多少利息。數字會即時跟著變，可以直接拉來比較不同方案。",
    notes: [
      "採本息平均攤還法計算，假設利率固定不變。實際多為機動利率；央行升降息不代表每一筆房貸都同步調整相同幅度，何時調、調多少依銀行指標利率與契約約定。",
      "試算結果不含開辦費、鑑價費、契稅、印花稅、代書費、火險地震險與後續的房屋稅、地價稅、管理費。",
      "實際可貸成數與利率由銀行依物件條件與個人信用評估，與試算值可能有落差。央行取消第 2 戶成數上限，不代表銀行一定核貸較高成數。",
      "本工具不會蒐集或傳送你輸入的任何資料，全部在瀏覽器本機計算。",
    ],
    faq: [
      ["房貸月付金該控制在收入的多少比例？",
       "一般建議控制在家庭月收入的三成到四成之間。超過四成，遇到升息、換工作或臨時支出時會相當吃緊。除了月付金，也要把管理費、房屋稅、地價稅與修繕費一起算進生活開支。"],
      ["寬限期真的划算嗎？",
       "寬限期讓前期壓力變小，但本金沒有減少，寬限期結束後月付會跳升，而且整段期間付出的利息會比不用寬限期更多。以貸款960萬、30年、2.3%計算，加3年寬限期後總利息會多出約26萬元。使用前先確認寬限期滿後的月付負擔得起。"],
      ["高雄的房貸成數大概可以貸到幾成？",
       "名下無房屋且無房貸的一般首購族，央行沒有另訂一般成數上限，實際核貸成數由銀行依個人及物件條件審核，常見試算以七到八成估算，但不是保證。名下已有房貸者受央行規定約束，自 2026 年 12 月 18 日起大幅放寬：一般自然人第 2 戶購屋貸款（名下已有 1 戶房貸）的央行成數上限已刪除，但仍不得有寬限期；名下有房屋但已無房貸者，在未涉及高價住宅或其他特殊管制規定的前提下，申辦第 1 戶購屋貸款同樣未設一般成數上限，但不得有寬限期；已有 2 戶以上房貸者由 3 成調升為 4 成；自然人購置高價住宅也由 3 成調升為 4 成（高雄的認定門檻由 4,000 萬提高為 5,000 萬元以上）。高價住宅的認定是看鑑價或買賣金額任一達到門檻，額度才是取兩者較低者乘上 4 成，這兩件事不要混在一起。要注意戶數分級看的是名下有幾戶房貸、不是幾間房子——依擔保品數量認定、1 筆擔保品算 1 戶，因繼承而承受的房貸不計入。央行同日也升息半碼（政策利率，個人房貸何時調、調多少依銀行指標利率與契約約定）。換屋自住者原有 18 個月切結的協處措施，依 115 年 12 月 18 日生效的新版問與答全文已未再列出，新申請案件請向承貸銀行確認；已簽切結者應向原承貸銀行確認履約義務。上述是上限不是保證，實際成數仍由銀行依物件的屋齡、地段、坪數條件，以及個人收入與信用狀況綜合評估，同一間房子在不同銀行也可能拿到不同條件。"],
      ["除了頭期款，還要準備哪些錢？",
       "仲介服務費（買方為成交價的2%）、代書費、規費、契稅、印花稅、火險與地震險，以及裝潢與家電。中古屋整理一般抓總價的5%–10%，若重視高級裝潢可能需要到20%。建議在頭期款之外，額外預留至少半年的生活準備金。"],
    ],
    related: [
      ["買房要付哪些錢？頭期款之外還要準備多少", "../../notes/home-buying-costs-taiwan.html"],
      ["高雄買房自備款要準備多少？四區實算", "../../notes/down-payment-four-districts.html"],
      ["什麼情況會勸客戶不要用寬限期？", "../../notes/mortgage-grace-period-when-not-to-use.html"],
      ["央行取消第二戶房貸成數上限，同時升息半碼", "../../notes/cbc-second-home-loan-70.html"],
    ],
    /* 2026/12/18：原文「成數、利率、寬限期都可以談」與央行「多數購屋貸款不得有寬限期」的提醒互相矛盾，改寫。 */
    ctaTitle: "試算結果和預期有落差？先確認適合自己的購屋預算",
    ctaBody: "不同銀行的核貸成數、利率及授信條件可能有所差異。準備買房或換屋前，建議先確認適用的房貸限制，再評估每月還款負擔、自備款與交屋所需資金。台灣房屋澄果團隊可以協助您從購屋總價、區域行情及買賣時程評估適合的購屋方向。實際貸款條件仍由承貸銀行依個人及物件條件審核。",
    ctaPhoneLabel: "請澄果團隊協助評估購屋預算",
  },

  /* ---------- 03 新青安 3.0 ---------- */
  {
    slug: "qingan",
    code: "Tool 03",
    title: "澄果團隊新青安 3.0 試算",
    pageTitle: "新青安能貸多少？資格三道門檻與月付金試算",
    description: "新青安3.0資格檢核與可貸金額試算。年齡、所得、房屋總價（含鑑價）、住宅持有與獲貸紀錄逐項確認，依最高8成與家庭額度估算可貸金額與自備款，並算出利息補貼「3+3」退場後的月付金。",
    keywords: "新青安3.0,青安貸款,首購貸款,新青安資格,新青安額度,新青安利率,高雄首購",
    intro: "新制自 2026 年 8 月 1 日起實施，新增年齡、所得與房屋總價三道門檻，並針對婚育家庭加碼額度，但最高貸款成數仍是 8 成。先確認資格過不過，再看可貸金額、自備款與補貼退場後的月付金。",
    warn: "本頁依財政部公布的方案內容整理。新制剛拍板，細部作業規定與各承貸銀行實務可能仍有調整，正式申辦請以財政部及承貸銀行公告為準。",
    notes: [
      "新青安 3.0 自 2026/8/1 起實施，辦理期間至 2029/7/31。貸款年限最長 40 年（含寬限期最長 5 年）。",
      "額度上限：一般家庭 1,000 萬、申請日前 2 年內完成結婚登記 1,200 萬、育有未成年子女（含本人或配偶孕有胎兒）1,500 萬。離婚或單親者，子女須與借款人同戶籍且借款人具有監護權。",
      "房屋總價上限採三級制：臺北市 3,500 萬、新北市與新竹縣市 2,500 萬、其他縣市（含高雄）2,000 萬。",
      "利息補貼「3＋3」：前 3 年補貼 2 碼（最低約 1.775%），滿 3 年之次日起每年減少半碼，第 7 年起回復原貸款利率。",
      "3.0 僅保留一段式機動利率，且經選擇後不得變更。機動利率會隨央行政策調整，本頁以固定基準推估，實際會有變動。",
      "最高貸款成數 8 成，與家庭額度同時適用：可貸金額是「家庭額度」與「8 成」兩者的較低者。工具在尚未取得鑑價時以買賣總價估算；填了鑑價則以兩者較低者保守估算（試算假設，不是法定核貸公式）。",
      "房屋總價門檻以銀行鑑價與買賣總價「較高者」判斷（國庫署青安3.0問答第 10 題），和上面估算可貸金額用「較低者」是兩件事。",
      "額度是上限，不等於一定貸得到。實際成數與利率由銀行依物件與信用狀況核定。",
      "新青安資格與央行一般房貸規定分開看：依央行購置住宅貸款問答第 4 題，青年安心成家購屋優惠貸款不受央行規定中自然人第 1 戶、第 2 戶購屋貸款的限制，其餘規定仍適用。新青安本身要求本人、配偶及未成年子女名下無自有住宅，央行取消第 2 戶成數上限，不會放寬新青安資格。",
      "新青安申貸時簽的是自住切結（確認購屋自住），和換屋族與銀行簽的換屋切結是兩回事，不要混用。",
      "央行升息半碼是政策利率，不代表每位申請人的房貸利率都同步加 0.125 個百分點；新青安一段式機動利率以中華郵政二年期定儲機動利率為基準，實際調整以公告為準。",
      "本工具不會蒐集或傳送你輸入的任何資料，全部在瀏覽器本機計算。",
    ],
    sourceName: "財政部國庫署｜青安3.0問答集",
    sourceUrl: "https://www.nta.gov.tw/singlehtml/109",
    faq: [
      ["新青安 3.0 的申請資格有哪些？",
       "申貸時須為成年人且未滿 50 歲，申貸年齡加核貸年限不得超過 80，借款人本人年所得總額不得超過 200 萬元。一般申請人本人、配偶及未成年子女目前須均無自有住宅。離婚者須確認本人及戶籍內具有監護權的未成年子女均無自有住宅。自 2023 年 8 月 1 日起，曾經銀行核貸青安貸款或經農業金融機構核貸農安貸款者，不得再申辦。僅申請但未核貸者，不因此排除。房屋總價以買賣總價與銀行鑑價較高者判斷，高雄市不得超過 2,000 萬元。若另申請育兒家庭加碼，離婚或單親者的未成年子女須與借款人同戶籍，且借款人須有監護權。實際資格由承貸銀行審認。"],
      ["新青安 3.0 最高可以貸多少？",
       "新青安3.0一般家庭最高貸款額度為1,000萬元，申請日前2年內完成結婚登記的新婚家庭最高1,200萬元，育有未成年子女的家庭最高1,500萬元，包含本人或配偶孕有胎兒者。離婚或單親者，未成年子女須與借款人同戶籍，且借款人須具有監護權。各類家庭最高貸款成數均為8成。例如購買總價900萬元的住宅，假設銀行鑑價與成交總價相同，以8成估算最多約可貸720萬元，仍須準備至少約180萬元自備款及其他交易費用。實際貸款金額以承貸銀行核定為準。"],
      ["所得限制是看夫妻合計還是個人？",
       "看借款人本人的年所得總額，不是夫妻或家庭合計。財政部原本評估過家戶所得，但考量會造成結婚反而不符資格的懲罰效果，最後改採個人所得計算。"],
      ["利息補貼為什麼會愈來愈少？",
       "新青安採「3＋3」的六年補貼架構：前3年補貼2碼，滿3年之次日起每年減少半碼，第7年起回復原貸款利率。以貸款900萬、30年期試算，月付金會從約32,262元逐年升到約34,204元，六年下來增加約2,000元。買房前把這個階梯納入計算會比較踏實。"],
      ["新青安資格不符合，還可以申請一般房貸嗎？",
       "新青安屬於政策性優惠購屋貸款，未符合新青安申貸資格者，仍可向銀行詢問其他一般房屋貸款方案。銀行將依適用的中央銀行信用管制規定、房屋鑑價、個人收入、負債、信用狀況及授信政策評估貸款條件。建議先使用一般房貸試算工具，評估不同利率、貸款成數及年限下的每月還款負擔。"],
      ["高雄買房適用新青安 3.0 的總價上限是多少？",
       "高雄屬於第三級，房屋總價上限為2,000萬元。以高雄四大生活圈的行情來看，這個天花板對絕大多數首購與換屋家庭都不構成限制，真正要留意的反而是年齡與所得這兩項。"],
    ],
    related: [
      ["2026 新青安 3.0，澄果說明讓你一次看懂", "../../notes/qingan-3-0-thresholds.html"],
      ["買房要付哪些錢？頭期款之外還要準備多少", "../../notes/home-buying-costs-taiwan.html"],
      ["高雄買房自備款要準備多少？四區實算", "../../notes/down-payment-four-districts.html"],
    ],
    ctaTitle: "不確定自己過不過得了門檻？",
    ctaBody: "所得認定、婚育條件、名下房產的判定，實務上常有模糊地帶。把你的狀況說給我們聽，澄果團隊幫你確認資格，也一起看在高雄四大生活圈裡，這個額度能買到什麼。",
  },

  /* ---------- 04 房地合一稅 ---------- */
  {
    slug: "property-tax",
    code: "Tool 04",
    title: "澄果團隊房地合一稅試算",
    pageTitle: "房地合一稅要繳多少？稅率級距與自住優惠試算",
    description: "房地合一稅2.0試算。輸入買賣價格與持有期間算出應納稅額，並可試算自住400萬免稅額與換屋重購退稅，附不同持有期間的稅負比較。",
    keywords: "房地合一稅,房地合一稅試算,自住優惠400萬,重購退稅,土地漲價總數額,賣房稅費,高雄賣房",
    intro: "賣房前先抓出稅負。輸入買價、賣價、必要費用與持有年數，工具會自動判斷落在哪個稅率級距，並把四個級距與自住優惠的稅額一次並列比較；離級距邊界不遠時也會提醒再持有幾個月可以少繳多少。",
    warn: "本工具僅供初步估算。實際稅額涉及取得方式、土地漲價總數額、費用認列與各項優惠的適用認定，個案差異大，請以國稅局核定為準，或洽專業地政士、會計師。",
    notes: [
      "適用範圍：105 年 1 月 1 日以後取得的房地，於 110 年 7 月 1 日以後交易者，適用房地合一稅 2.0。",
      "稅率級距（境內居住者個人）：持有 2 年以內 45%、超過 2 年未逾 5 年 35%、超過 5 年未逾 10 年 20%、超過 10 年 15%。",
      "自住優惠須同時符合：本人、配偶或未成年子女設有戶籍、持有並居住連續滿 6 年；交易前 6 年內無出租或供營業使用；且前 6 年內未曾適用過本優惠。",
      "因調職、非自願離職等財政部公告的非自願性因素而在 5 年內交易者，可維持 20% 稅率，本工具未納入此情形。",
      "繼承取得的房地，成本以房屋評定現值與土地公告現值認定，通常遠低於市價，帳面獲利會被放大，實際稅負可能遠高於預期。",
      "無論賺賠，都須於所有權移轉登記日次日起 30 日內申報。預售屋則自簽約日次日起算。",
      "本工具以新臺幣元進行金額試算，部分結果以萬元顯示。為避免小額稅款因顯示位數而被忽略，未滿1萬元的試算稅額將以新臺幣元呈現。",
      "本試算結果僅供出售房屋前評估使用。實際取得成本、必要費用、土地漲價總數額、持有期間及租稅優惠資格，仍須依個案資料及國稅局核定結果確認。",
      "適用範圍：本工具只計算境內居住者個人的房地合一稅 2.0。非居住者（持有 2 年以內 45%、超過 2 年 35%，沒有自住優惠）、營利事業，以及合建、都更、危老等特殊取得情形不適用本工具。",
      "課稅所得不是售價：交易所得＝成交價 − 取得成本 − 必要費用，再減除土地漲價總數額才是課稅所得。勾選自住優惠但持有年數未滿 6 年時，試算會改用一般稅率。",
      "持有年數以「2 年以內」含滿 2 年的方式判斷級距，超過才落到下一級；級距最終以實際取得及交易日期認定。",
      "不同取得方式可能影響持有期間與取得成本。一般父母贈與子女的房地，不可直接合併父母的持有期間，原則上自受贈移轉登記日起算；繼承、配偶贈與及其他特殊案件，請依國稅局認定的適用條件試算。",
      "試算的結果完全取決於你填的賣出價。不確定行情的話，建議先看同社區的逐筆成交紀錄再回來試算。",
      "本工具不會蒐集或傳送你輸入的任何資料，全部在瀏覽器本機計算。",
    ],
    sourceName: "財政部稅務入口網",
    sourceUrl: "https://www.etax.nat.gov.tw/",
    sources: [["財政部南區國稅局｜輕鬆看懂房地合一稅 2.0（個人篇）", "https://www.ntbsa.gov.tw/singlehtml/cb4bed2c1b084c06a6a24c62cb25aa9e?cntId=5c153f94b1a74e3ba025d23833a8fa4e"]],
    faq: [
      ["房地合一稅怎麼算？",
       "課稅所得 =（成交價 − 取得成本 − 必要費用 − 土地漲價總數額），再依持有期間套用稅率：2年以內45%、超過2年未逾5年35%、超過5年未逾10年20%、超過10年15%。符合自住條件者，課稅所得400萬元以下免稅、超過部分課10%。"],
      ["自住優惠的條件是什麼？",
       "須同時符合三項：本人、配偶或未成年子女設有戶籍、持有並居住連續滿6年；交易前6年內沒有出租或供營業使用；本人與配偶及未成年子女在交易前6年內未曾用過這項優惠。要注意如果房子只有未成年子女設籍，但出售時子女已滿18歲，就不符合自住條件。"],
      ["賠錢賣房還要申報嗎？",
       "要。無論賺賠，都必須在所有權移轉登記日次日起30日內完成申報，未申報會被處3,000元至3萬元罰鍰。預售屋則自簽約日次日起算。"],
      ["繼承的房子賣掉稅會很重嗎？",
       "可能會。繼承取得的房地，成本以房屋評定現值與土地公告現值認定，通常遠低於市價，帳面獲利因此被放大，實際稅負常常高於屋主預期。不過繼承在符合規定下可以合併被繼承人的持有期間，這一點和一般受贈不同。建議出售前先做完整試算。"],
      ["什麼是重購退稅？",
       "賣掉舊屋繳了房地合一稅之後，在期限內買了新屋自住，可以按比例把稅退回來。新舊屋移轉登記日間隔須在2年以內，先買後賣或先賣後買都適用。新屋價格大於或等於舊屋售價可全額退還，較低則按比例退還。要注意退稅後新屋有5年閉鎖期，不得出租、營業或再移轉。"],
      ["持有多久賣比較划算？",
       "單就稅率來看，持有愈久稅率愈低。以境內居住者、課稅所得 420 萬元（不是售價）的假設試算：持有 2 年以內 189 萬元、超過 2 年未逾 5 年 147 萬元、超過 5 年未逾 10 年 84 萬元、超過 10 年 63 萬元；符合全部自住優惠條件（含持有並居住連續滿 6 年）為 2 萬元。189 萬與 2 萬屬於不同持有條件，不能直接相減當成可省下的稅；比較貼近的對照是同樣持有超過 5 年未逾 10 年，有無自住優惠為 84 萬與 2 萬，相差 82 萬元。實際稅額依個人成本、費用與優惠適用條件計算，決策時也要考慮市場行情與資金規劃，不能只看稅。"],
    ],
    related: [
      ["房地合一稅 2.0 完整試算：持有幾年、稅率多少、怎麼報？", "../../notes/property-tax-2-0-complete-guide.html"],
      ["重購退稅怎麼申請？換屋順序與期限", "../../notes/repurchase-tax-refund-order.html"],
      ["賣房要付哪些錢？淨到手怎麼算", "../../notes/home-selling-costs-taiwan.html"],
    ],
    ctaTitle: "賣之前，先把稅算進去",
    ctaBody: "差幾個月成交，稅率可能就跨一個級距；換屋的順序也會影響能不能退稅。把你的持有時間與換屋計畫告訴我們，澄果團隊幫你把時程和數字一起排出來。",
  },
];

/* ---------- 四個生活圈的實際總價與自備款 ----------
 * 工具頁原本純粹是計算器，文字量是全站最低的（房貸試算 981 字）。
 * 搜尋引擎不容易判斷這一頁在回答什麼問題，AI 引擎也抓不到可引用的事實。
 *
 * 補的內容不是我寫的通論，而是 data/market-data.json 裡已經有的
 * 四個生活圈實際成交數字——常見總價、常見單價區間、樣本筆數，
 * 再用貸款八成推出自備款。全部可回溯到內政部實價登錄，不需要新增任何人工資料。
 * 同時把工具頁接到四個生活圈頁，原本工具頁完全沒有指向社區內容的連結。
 */
function areaBudgetBlock(market, dataNote) {
  const rows = (market?.areas || []).map(a => {
    const e = (a.types || []).find(t => t.key === "elevator") || a;
    const slug = AREAS.find(x => x.code === a.code)?.slug || "";
    return { name: a.name, slug, ...e };
  }).filter(r => r.medianTotalPrice || r.avgPricePerPing);
  if (!rows.length) return "";
  return `<section class="mt-16">
    <h2 class="display text-[23px] mb-4">四個生活圈的常見總價與自備款</h2>
    <p class="text-[16px] text-inkSoft leading-[1.9] mb-6 max-w-2xl">
      下表是澄果團隊主力的四個生活圈，近一年電梯住宅的實際成交數字。
      自備款欄以貸款八成、自備兩成推算，只是抓一個量級——實際成數由銀行依物件與個人條件核定。
    </p>
    <div class="overflow-x-auto border border-line rounded-sm bg-surface">
      <table class="w-full text-[15px] min-w-[600px]">
        <caption class="sr-only">高雄四個生活圈近一年電梯住宅的單價中位數、常見單價區間、常見總價與自備款推算</caption>
        <thead>
          <tr class="border-b border-line bg-paper font-mono text-[12px] tracking-wider text-inkFaint">
            <th scope="col" class="text-left font-normal py-3 px-4">生活圈</th>
            <th scope="col" class="text-right font-normal py-3 px-4">單價中位</th>
            <th scope="col" class="text-right font-normal py-3 px-4">常見單價區間</th>
            <th scope="col" class="text-right font-normal py-3 px-4">常見總價</th>
            <th scope="col" class="text-right font-normal py-3 px-4">自備兩成約</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `<tr class="border-b border-line last:border-0">
            <th scope="row" class="py-3.5 px-4 text-left font-normal">
              ${r.slug ? `<a href="../../areas/${r.slug}/index.html" class="text-ink hover:text-orangeDeep font-medium">${esc(r.name)}</a>`
                       : `<span class="font-medium">${esc(r.name)}</span>`}
            </th>
            <td class="py-3.5 px-4 text-right font-mono text-[14px] text-ink">${r.avgPricePerPing ? `${unitStr(r.avgPricePerPing)} 萬` : "—"}</td>
            <td class="py-3.5 px-4 text-right font-mono text-[14px] text-inkSoft">${r.bandLow ? `${r.bandLow}–${r.bandHigh} 萬` : "—"}</td>
            <td class="py-3.5 px-4 text-right font-mono text-[14px] text-ink">${r.medianTotalPrice ? `${Number(r.medianTotalPrice).toLocaleString("en-US")} 萬` : "—"}</td>
            <td class="py-3.5 px-4 text-right font-mono text-[14px] font-semibold text-orangeDeep">${r.medianTotalPrice ? `${Math.round(r.medianTotalPrice * 0.2).toLocaleString("en-US")} 萬` : "—"}</td>
          </tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p class="text-[14px] text-inkFaint leading-[1.9] mt-4">
      單價單位為萬元／坪，總價與自備款單位為萬元。數字為近四季（約一年）成屋成交，
      已剔除頭尾各一成極端值；「常見單價區間」為去掉最高與最低各四分之一後的範圍，
      「常見總價」取排序後正中間那一筆。電梯住宅與透天分開統計，此表為電梯住宅。
      ${dataNote}資料來源：內政部不動產交易實價查詢服務網。
      除了自備款，還要準備仲介費、代書費、規費、契稅與裝潢費。
    </p>
    <p class="mt-5 font-mono text-[13px]">
      ${rows.filter(r => r.slug).map(r => `<a href="../../areas/${r.slug}/index.html" class="text-orangeDeep hover:underline mr-4">${esc(r.name)}行情與社區 →</a>`).join("")}
    </p>
  </section>`;
}

/* 央行不動產抵押貸款業務規定摘要（2026/12/18 起）
   放在房貸與新青安兩個工具頁。成數是銀行核貸的硬天花板，
   試算完月付金卻不知道自己能貸幾成，等於白算一次。
   所有數值集中在 scripts/lib/cbc-policy.js，下次央行調整只改那一個檔案，
   稽核會用它掃出全站還寫著舊值的位置。這裡不要再寫死任何數字。 */
const CBC_EFFECTIVE = CBC.effective;
const CBC_SOURCE = CBC.sources.decision.url;
const CBC_REG = CBC.sources.regulation.url;
const CBC_QA = CBC.sources.qaPdf.url;
/* 高價住宅的「認定門檻」與「額度計算基礎」是兩件事，不要混寫（見 lib/cbc-policy.js 的註解）。 */
const CBC_HIGH = CBC.highValue.thresholdLabel;
const CBC_ROWS = CBC.rows;

function cbcRulesBlock() {
  return `<section class="mt-16">
    <h2 class="display text-[23px] mb-4">央行成數上限（2026 年 12 月 18 日起適用）</h2>
    <p class="text-[16px] text-inkSoft leading-[1.9] mb-6 max-w-2xl">
      自然人第 2 戶購屋貸款的成數上限，自 <time datetime="${CBC_EFFECTIVE}">2026 年 12 月 18 日</time> 起<strong class="font-bold text-ink">刪除</strong>，但仍不得有寬限期；
      第 3 戶以上、公司法人、高價住宅與餘屋貸款則由 3 成調升為 4 成。
      <strong class="font-bold text-ink">央行刪掉的是央行訂的上限，不是銀行的授信標準</strong>——實際成數仍由銀行依物件與個人條件核定，不要假設一定貸得到八成。
      央行同日也升息半碼，重貼現率由年息 2% 調為 2.125%。
    </p>
    <div class="overflow-x-auto border border-line rounded-sm bg-surface">
      <table class="w-full text-[15px] min-w-[520px]">
        <caption class="sr-only">中央銀行對金融機構辦理不動產抵押貸款業務規定的各類成數上限與寬限期</caption>
        <thead>
          <tr class="border-b border-line bg-paper font-mono text-[12px] tracking-wider text-inkFaint">
            <th scope="col" class="text-left font-normal py-3 px-4">貸款類型</th>
            <th scope="col" class="text-right font-normal py-3 px-4">成數上限</th>
            <th scope="col" class="text-right font-normal py-3 px-4">寬限期</th>
          </tr>
        </thead>
        <tbody>
          ${CBC_ROWS.map(([a, b, c]) => `<tr class="border-b border-line last:border-0">
            <th scope="row" class="py-3.5 px-4 text-left font-normal text-ink">${esc(a)}</th>
            <td class="py-3.5 px-4 text-right font-mono text-[14px] ${a.includes("已有 1 戶房貸") ? "font-semibold text-orangeDeep" : "text-ink"}">${esc(b)}</td>
            <td class="py-3.5 px-4 text-right text-[14px] text-inkSoft">${esc(c)}</td>
          </tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p class="text-[14px] text-inkFaint leading-[1.9] mt-4">
      分級依據是「名下有幾戶房貸」，不是「名下有幾間房子」。依央行問答，銀行向聯徵中心辦理歸戶查詢，
      確認名下以房屋為抵押（包括建物權狀未含「住」字樣者）、資金用途代號為「1」（購置不動產），
      或經金融機構確認實際用途屬購置不動產的擔保放款；戶數依擔保品數量認定，1 筆擔保品算 1 戶，
      因繼承而承受的房貸不計入。所以在未涉及高價住宅或其他特殊管制規定的前提下，名下有房屋但已無房貸者，申辦第 1 戶購屋貸款未設一般成數上限，但<strong class="font-bold text-ink">仍不得有寬限期</strong>；
      名下無房屋且無房貸的一般首購族，實際核貸成數仍由銀行依個人及物件條件審核。
      <strong class="font-bold text-ink">「高價住宅」的認定與額度計算是兩件事，不要混在一起看。</strong>
      認定：依央行規定，符合建物用途條件的住宅，其<strong class="font-bold text-ink">鑑價或買賣金額任一達到</strong>所在地區門檻（${CBC_HIGH}），即適用高價住宅的貸款限制。
      額度：確認屬於高價住宅之後，最高貸款額度不得超過住宅（含基地）<strong class="font-bold text-ink">鑑價或買賣金額較低者</strong>的 ${CBC.highValue.maxLtvLabel}，且不得有寬限期。
      所以總價接近門檻的物件，除了成交金額，也要先向承貸銀行確認鑑價結果。
      央行過去針對實質換屋自住需求訂有協處措施（與承貸金融機構切結、於約定期限內完成原住宅出售、產權移轉、
      原房貸清償與抵押權塗銷）。依<a href="${CBC_QA}" target="_blank" rel="noopener noreferrer" class="text-orangeDeep hover:underline">115 年 12 月 18 日生效的新版問與答全文</a>，
      購置住宅貸款部分共 18 題，已未再列出該項協處措施的問答。新申請案件請直接向承貸銀行確認最新適用條件；
      已簽訂切結的借款人，仍應向原承貸銀行確認切結內容與履約期限，不宜自行認定已經解除。
      另外，修正生效前已錄案尚未撥款的案件適用錄案時的規定，但新規定對借款人有利者適用新規定（規定第十點）。
      資料來源：<a href="${CBC_SOURCE}" target="_blank" rel="noopener noreferrer" class="text-orangeDeep hover:underline">中央銀行 2026 年 12 月 17 日理監事聯席會議決議新聞稿</a>。
    </p>
    <p class="mt-5 font-mono text-[13px]">
      <a href="../../notes/cbc-second-home-loan-70.html" class="text-orangeDeep hover:underline mr-4">央行取消第二戶成數上限，高雄實際差多少 →</a>
      <a href="../../notes/mortgage-grace-period-when-not-to-use.html" class="text-orangeDeep hover:underline">什麼情況不要用寬限期 →</a>
    </p>
  </section>`;
}

/* 工具頁延伸閱讀：把工具接到對應的文章。
   工具頁只有計算器與 Notes，讀者算完之後沒有下一步；
   文章把制度講完整，兩邊互相指才形成完整的主題群組。 */
function articleLinksBlock(related) {
  if (!related?.length) return "";
  return `<section class="mt-16">
    <h2 class="display text-[23px] mb-4">延伸閱讀</h2>
    <div class="grid sm:grid-cols-2 gap-4">
      ${related.map(([t, u]) => `<a href="${u}" class="border border-line rounded-sm bg-surface px-5 py-4 hover:border-orange hover:bg-tint transition">
        <span class="text-[16px] font-bold tracking-tight leading-snug block">${esc(t)}</span>
        <span class="block font-mono text-[12px] text-orangeDeep mt-2">閱讀文章 →</span></a>`).join("\n      ")}
    </div>
  </section>`;
}

export function buildTools(hasBuyers, market = null) {
  const d = market?.updatedAt ? String(market.updatedAt).slice(0, 10) : "";
  const note = d ? `資料更新於 <time datetime="${d}">${d}</time>。` : "";
  const budget = areaBudgetBlock(market, note);
  TOOLS.forEach(t => {
    const dir = path.join(ROOT, "tools", t.slug);
    mkdirSync(dir, { recursive: true });
    /* 學區工具是全站點擊最多的頁面，但原本不連任何社區頁；
       把查完學區的人接到社區行情，同時讓社區頁拿到內部連結。 */
    /* 四個工具頁都接上生活圈的實際行情與自備款；學區工具另外接社區清單。 */
    const needsCbc = t.slug === "mortgage" || t.slug === "qingan";
    const relatedHtml = (t.slug === "school-zone" ? schoolZoneRelated("../../") : "")
      + (needsCbc ? cbcRulesBlock() : "") + budget + articleLinksBlock(t.related);
    const html = buildTool({ ...t, relatedHtml, calcScript: calc(t.slug) }, hasBuyers);
    writeFileSync(path.join(dir, "index.html"), html, "utf-8");
    console.log("[產生]", `tools/${t.slug}/index.html`);
  });
  console.log(`[完成] 共產生 ${TOOLS.length} 個工具頁`);
}
