/**
 * 澄果團隊｜瀏覽器互動驗收（實際開頁面、輸入、看畫面上的結果）
 * ------------------------------------------------
 * 需要 Playwright（只在本機或測試環境用，不影響網站建置）：
 *   npm i -D playwright && npx playwright install chromium
 * 用法（先 node scripts/build-site.js 與 npm run css）：
 *   node scripts/test-browser.mjs [--json 輸出檔] [--shots 截圖資料夾]
 * 選項（環境變數）：
 *   PLAYWRIGHT_MODULE  playwright 模組路徑（預設 "playwright"）
 *   CHROMIUM_PATH      指定瀏覽器執行檔
 *   REACT_UMD_DIR      若連不到 unpkg，可放 react.production.min.js 與 react-dom.production.min.js 在這個資料夾代替
 * 有任何 FAIL → 結束代碼 1；找不到 Playwright → 結束代碼 2（BLOCKED）。
 * 測試不送出任何表單、不使用真實客戶資料。
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { checkPolicy, loadPolicy } from "./lib/policy-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".webp": "image/webp" };
function serve() {
  return new Promise(res => {
    const srv = createServer((req, rsp) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { rsp.writeHead(404); rsp.end("404"); return; }
      rsp.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      rsp.end(readFileSync(f));
    }).listen(0, "127.0.0.1", () => res(srv));
  });
}

/* baseUrl：給正式站複驗用（例如 https://k7.com.tw/），不啟動本機伺服器、只讀不寫、不送出任何表單 */
export async function runBrowserTests({ shotsDir = null, baseUrl = null } = {}) {
  let pw;
  try {
    const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
    pw = mod.startsWith("/") ? createRequire(import.meta.url)(mod) : await import(mod);
  } catch (e) {
    return { blocked: `找不到 Playwright（${e.message.split("\n")[0]}）。請先執行：npm i -D playwright && npx playwright install chromium`, results: [] };
  }
  const chromium = pw.chromium || pw.default?.chromium;
  let browser;
  try { browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}); }
  catch (e) { return { blocked: `瀏覽器無法啟動（${e.message.split("\n")[0]}）`, results: [] }; }
  const srv = baseUrl ? null : await serve();
  const BASE = baseUrl || `http://127.0.0.1:${srv.address().port}/`;
  const UMD = process.env.REACT_UMD_DIR;
  const results = [];
  const consoleErrors = [];
  const add = (id, group, page, input, expected, actual, pass, note = "") =>
    results.push({ id, group, page, input, expected: String(expected), actual: String(actual), status: pass ? "PASS" : "FAIL", note });

  async function open(url, width = 1280, height = 900) {
    const p = await browser.newPage({ viewport: { width, height } });
    p.setDefaultTimeout(8000);   // 找不到元素時快速失敗，記為 FAIL 而不是卡住
    p.on("pageerror", e => consoleErrors.push(`${url}@${width}: ${e.message}`));
    p.on("console", m => { if (m.type() === "error" && !/Failed to load resource|fonts\.g|google/.test(m.text())) consoleErrors.push(`${url}@${width}: ${m.text()}`); });
    if (UMD) {
      await p.route(/unpkg\.com\/react@/, r => r.fulfill({ body: readFileSync(path.join(UMD, "react.production.min.js")), contentType: "application/javascript" }));
      await p.route(/unpkg\.com\/react-dom@/, r => r.fulfill({ body: readFileSync(path.join(UMD, "react-dom.production.min.js")), contentType: "application/javascript" }));
    }
    await p.route(/fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics|accounts\.google/, r => r.abort());
    /* 2026/12/25b：首頁有 YouTube 影片，測試用不到，一律擋掉，避免第三方播放器的訊息影響 Console 檢查 */
    await p.route(/youtube\.com|youtube-nocookie\.com|ytimg\.com|googlevideo\.com/, r => r.abort());
    await p.goto(BASE + url);
    if (/tools\/(qingan|mortgage|property-tax)/.test(url)) await p.waitForSelector("#calc input", { timeout: 15000 });
    return p;
  }
  const shot = async (p, name, sel = "#calc") => {
    if (!shotsDir) return;
    await p.addStyleTag({ content: "header{display:none!important}" });
    try { await p.locator(sel).first().screenshot({ path: path.join(shotsDir, name), timeout: 15000 }); }
    catch { await p.screenshot({ path: path.join(shotsDir, name), fullPage: true }); }
  };

  /* ═════════ 新青安 ═════════ */
  {
    const p = await open("tools/qingan/");
    const inp = i => p.locator("#calc input[type=number]").nth(i);
    const IDX = { age: 0, income: 1, price: 2, appraisal: 3, loan: 4, years: 5, grace: 6, rate: 7 };
    const set = async (k, v) => { await inp(IDX[k]).fill(String(v)); await p.waitForTimeout(40); };
    const FAM = { single: "一般家庭（最高1,000萬元）", newly: "申請日前2年內完成結婚登記（最高1,200萬元）", child: "育有未成年子女或符合孕有胎兒資格（最高1,500萬元）" };
    const sel = async (i, v) => {   // 0：縣市下拉選單；1：家庭狀況按鈕
      if (i === 0) return p.locator("#calc select").first().selectOption(v);
      await p.getByRole("button", { name: FAM[v], exact: true }).click(); await p.waitForTimeout(40);
    };
    const pick = async (label) => { await p.getByRole("button", { name: label, exact: true }).click(); await p.waitForTimeout(40); };
    const state = { noHouse: "", prior: "" };
    const choose = async (group, label) => {           // 三選一按鈕：再按一次會取消，所以先看目前狀態
      if (state[group] === label) return;
      await pick(label); state[group] = label;
    };
    const unchoose = async group => { if (state[group]) { await pick(state[group]); state[group] = ""; } };
    const T = () => p.locator("#calc").innerText();
    const reset = async () => {
      await sel(0, "高雄市"); await sel(1, "single");
      for (const [k, v] of Object.entries({ age: 35, income: 90, price: 1200, appraisal: "", loan: 900, years: 30, grace: 0, rate: 2.275 })) await set(k, v);
      await choose("noHouse", "都沒有"); await choose("prior", "未曾獲貸");
    };
    const amountsShown = t => /新青安預估貸款金額|新青安試算可貸上限|僅使用新青安時的預估購屋自備款|首期月付|開始還本金|月付變化/.test(t);
    const head = t => (t.match(/(輸入資料有誤|未符合新青安申貸資格|尚有申貸資格資料未完成|部分資格仍需向承貸銀行確認|依已填資料初步符合)/) || [])[1] || "（無）";
    const expectState = async (id, desc, setup, expHead, expAmounts) => {
      await reset(); await setup(); const t = await T();
      add(id, "新青安", "/tools/qingan/", desc, `${expHead}；${expAmounts ? "顯示" : "不顯示"}個人化金額`, `${head(t)}；${amountsShown(t) ? "顯示" : "不顯示"}個人化金額`,
        head(t) === expHead && amountsShown(t) === expAmounts);
      return t;
    };
    const val = (t, label) => (t.match(new RegExp(label + "[^\\d]*?([\\d,.]+) 萬元")) || [])[1];
    const expectAmt = async (id, desc, setup, loan, own, over) => {
      await reset(); await setup(); const t = await T();
      const got = `${val(t, "新青安預估貸款金額")}/${val(t, "預估購屋自備款")}/${over === "0" ? (t.includes("超出方案額度") ? "有" : "0") : val(t, "超出方案額度")}`;
      add(id, "新青安", "/tools/qingan/", desc, `${loan}/${own}/${over}（預估貸款/自備/超額）`, got, got === `${loan}/${own}/${over}`);
      return t;
    };
    /* QA01：重新載入看預設狀態 */
    await p.reload(); await p.waitForSelector("#calc input");
    { const t = await T(); add("QA01", "新青安", "/tools/qingan/", "初次進入", "尚有申貸資格資料未完成；不顯示個人化金額", `${head(t)}；${amountsShown(t) ? "顯示" : "不顯示"}`, head(t) === "尚有申貸資格資料未完成" && !amountsShown(t));
      await shot(p, "QA01-incomplete.png"); }
    await expectState("QA02", "曾經核貸青安", () => choose("prior", "曾經獲貸"), "未符合新青安申貸資格", false);
    { const t = await T(); add("QA02b", "新青安", "/tools/qingan/", "不符合時的說明", "列出原因＋改用一般房貸試算按鈕",
        `${t.includes("自2023年8月1日起，曾經銀行核貸青安貸款") ? "有原因" : "無原因"}／${t.includes("改用一般房貸試算") ? "有按鈕" : "無按鈕"}`,
        t.includes("自2023年8月1日起，曾經銀行核貸青安貸款") && t.includes("改用一般房貸試算"));
      const lk = p.getByRole("link", { name: "改用一般房貸試算" });
      const href = (await lk.count()) ? await lk.first().getAttribute("href") : "（沒有這個按鈕）";
      add("QA02c", "新青安", "/tools/qingan/", "按鈕連結", "../mortgage/（站內相對路徑）", href, href === "../mortgage/"); }
    await expectState("QA03", "曾經核貸農安（同一選項）", () => choose("prior", "曾經獲貸"), "未符合新青安申貸資格", false);
    await expectState("QA04", "只申請過、未核貸", () => choose("prior", "未曾獲貸"), "依已填資料初步符合", true);
    await expectState("QA05", "獲貸紀錄不確定", () => choose("prior", "不確定，需向銀行確認"), "部分資格仍需向承貸銀行確認", false);
    await expectState("QA06", "名下已有自有住宅", () => choose("noHouse", "有人名下有"), "未符合新青安申貸資格", false);
    await expectState("QA07", "49 歲、31 年", async () => { await set("age", 49); await set("years", 31); }, "依已填資料初步符合", true);
    await expectState("QA08", "49 歲、32 年", async () => { await set("age", 49); await set("years", 32); }, "未符合新青安申貸資格", false);
    await expectState("QA09", "50 歲", () => set("age", 50), "未符合新青安申貸資格", false);
    await expectState("QA10", "年所得 200 萬", () => set("income", 200), "依已填資料初步符合", true);
    await expectState("QA11", "年所得 201 萬", () => set("income", 201), "未符合新青安申貸資格", false);
    await expectState("QA12", "高雄買價 1,950、鑑價 2,050", async () => { await set("price", 1950); await set("appraisal", 2050); await set("loan", 600); }, "未符合新青安申貸資格", false);
    await shot(p, "QA12-appraisal-over-cap.png");
    await expectState("QA13", "高雄買價 2,050、鑑價 1,950", async () => { await set("price", 2050); await set("appraisal", 1950); await set("loan", 600); }, "未符合新青安申貸資格", false);
    await expectState("QA14", "高雄買價與鑑價均 2,000", async () => { await set("price", 2000); await set("appraisal", 2000); await set("loan", 600); }, "依已填資料初步符合", true);
    await expectState("QA15", "臺北買價 3,400、鑑價 3,600", async () => { await sel(0, "臺北市"); await set("price", 3400); await set("appraisal", 3600); await set("loan", 600); }, "未符合新青安申貸資格", false);
    await expectState("QA16", "新竹縣買價 2,500、鑑價 2,400", async () => { await sel(0, "新竹縣"); await set("price", 2500); await set("appraisal", 2400); await set("loan", 600); }, "依已填資料初步符合", true);
    await expectAmt("QA17", "總價 900、希望貸 900", async () => { await set("price", 900); await set("loan", 900); }, "720", "180", "180");
    await shot(p, "QA17-900-loan-900.png");
    await expectAmt("QA18", "總價 900、希望貸 600", async () => { await set("price", 900); await set("loan", 600); }, "600", "300", "0");
    await expectAmt("QA19", "總價 900、鑑價 800、希望貸 900", async () => { await set("price", 900); await set("appraisal", 800); await set("loan", 900); }, "640", "260", "260");
    await expectAmt("QA20", "總價 1,500、一般、希望貸 1,500", async () => { await set("price", 1500); await set("loan", 1500); }, "1,000", "500", "500");
    await expectAmt("QA21", "總價 1,500、新婚、希望貸 1,500", async () => { await sel(1, "newly"); await set("price", 1500); await set("loan", 1500); }, "1,200", "300", "300");
    await expectAmt("QA22", "總價 2,000、育兒、希望貸 1,800", async () => { await sel(1, "child"); await set("price", 2000); await set("loan", 1800); }, "1,500", "500", "300");
    await expectState("QA23", "30 歲、41 年", async () => { await set("age", 30); await set("years", 41); }, "輸入資料有誤", false);
    await expectState("QA24", "寬限期 6 年", () => set("grace", 6), "輸入資料有誤", false);
    await shot(p, "QA24-grace-6.png");
    await expectState("QA25", "5 年、寬限 5 年", async () => { await set("years", 5); await set("grace", 5); }, "輸入資料有誤", false);
    { await reset(); const a = await T(); await choose("prior", "曾經獲貸"); const b = await T(); await choose("prior", "未曾獲貸"); const c = await T();
      const ok = amountsShown(a) && !amountsShown(b) && amountsShown(c) && val(a, "新青安預估貸款金額") === val(c, "新青安預估貸款金額");
      add("QA26", "新青安", "/tools/qingan/", "符合 → 不符合 → 符合", "有金額 → 無任何金額 → 同樣金額", `${amountsShown(a)} → ${amountsShown(b)} → ${amountsShown(c)}`, ok); }
    await expectAmt("QA27", "總價 901、希望貸 900", async () => { await set("price", 901); await set("loan", 900); }, "720.8", "180.2", "179.2");
    await expectState("QA28", "年所得空白", () => set("income", ""), "尚有申貸資格資料未完成", false);
    { const t = await expectState("QA29", "鑑價留白", async () => { await set("price", 900); await set("loan", 900); }, "依已填資料初步符合", true);
      results[results.length - 1].note = t.includes("目前僅依買賣總價初步判斷") ? "有「僅依買賣總價初步判斷」提示" : "缺提示";
      if (!t.includes("目前僅依買賣總價初步判斷")) results[results.length - 1].status = "FAIL"; }
    { await reset(); await set("appraisal", 0); const a = head(await T()); await set("appraisal", -1); const b = head(await T());
      add("QA30", "新青安", "/tools/qingan/", "鑑價填 0／−1", "輸入資料有誤／輸入資料有誤", `${a}／${b}`, a === "輸入資料有誤" && b === "輸入資料有誤"); }
    { await reset(); await sel(0, "新竹縣"); await sel(1, "child"); await set("price", 1500); await set("loan", 1000); await choose("prior", "曾經獲貸");
      const t = await T();
      add("QA-REPRO", "新青安", "/tools/qingan/", "正式站重現案例（新竹縣 1,500 萬、育兒、曾經獲貸、希望貸 1,000）", "不顯示 1,200／1,000／500 等任何個人化金額",
        amountsShown(t) ? "仍顯示金額" : "不顯示", !amountsShown(t) && !/1,200 萬元|500 萬元/.test(t.split("Step 2")[1] || ""));
      await shot(p, "QA-REPRO-ineligible.png"); }

    /* ── 2026/12/22 新增：月付期別（QP-B）。固定測試參數：育兒、總價與鑑價 1,500 萬、希望貸 1,200 萬、補貼期滿利率 2.275% ── */
    const fixture = async (years, grace) => {
      await reset(); await sel(1, "child"); await set("price", 1500); await set("appraisal", 1500); await set("loan", 1200);
      await set("years", years); await set("grace", grace);
    };
    const card = async () => {
      const c = p.locator("[data-testid=qingan-first-payment]");
      return (await c.count()) ? (await c.innerText()).replace(/\s+/g, " ").trim() : "";
    };
    const rows = async () => {
      const r = p.locator("[data-testid=qingan-periods] tbody tr");
      const out = []; for (let i = 0; i < await r.count(); i++) out.push((await r.nth(i).innerText()).replace(/\s+/g, " ").trim());
      return out.join("｜");
    };
    const QPB = [
      ["QP-B01", 30, 0, "首期月付｜第 1–3 年・本息攤還 43,016", null, "第 1–3 年 本息攤還 1.775% 43,016｜第 4 年 本息攤還 1.900% 43,689｜第 5 年 本息攤還 2.025% 44,345｜第 6 年 本息攤還 2.150% 44,984｜第 7–30 年 本息攤還 2.275% 45,604"],
      ["QP-B02", 30, 1, "首期月付｜第 1 年・寬限期只繳息 17,750", "開始還本金｜第 2–3 年・本息攤還 44,141", "第 1 年 寬限期只繳息 1.775% 17,750｜第 2–3 年 本息攤還 1.775% 44,141｜第 4 年 本息攤還 1.900% 44,831｜第 5 年 本息攤還 2.025% 45,504｜第 6 年 本息攤還 2.150% 46,159｜第 7–30 年 本息攤還 2.275% 46,797"],
      ["QP-B03", 30, 2, "首期月付｜第 1–2 年・寬限期只繳息 17,750", "開始還本金｜第 3 年・本息攤還 45,347", "第 1–2 年 寬限期只繳息 1.775% 17,750｜第 3 年 本息攤還 1.775% 45,347｜第 4 年 本息攤還 1.900% 46,056｜第 5 年 本息攤還 2.025% 46,748｜第 6 年 本息攤還 2.150% 47,421｜第 7–30 年 本息攤還 2.275% 48,076"],
      ["QP-B04", 30, 3, "首期月付｜第 1–3 年・寬限期只繳息 17,750", "開始還本金｜第 4 年・本息攤還 47,374", "第 1–3 年 寬限期只繳息 1.775% 17,750｜第 4 年 本息攤還 1.900% 47,374｜第 5 年 本息攤還 2.025% 48,086｜第 6 年 本息攤還 2.150% 48,778｜第 7–30 年 本息攤還 2.275% 49,452"],
      ["QP-B05", 30, 5, "首期月付｜第 1–3 年・寬限期只繳息 17,750", "開始還本金｜第 6 年・本息攤還 51,743", "第 1–3 年 寬限期只繳息 1.775% 17,750｜第 4 年 寬限期只繳息 1.900% 19,000｜第 5 年 寬限期只繳息 2.025% 20,250｜第 6 年 本息攤還 2.150% 51,743｜第 7–30 年 本息攤還 2.275% 52,458"],
      ["QP-B06", 2, 1, "首期月付｜第 1 年・寬限期只繳息 17,750", "開始還本金｜第 2 年・本息攤還 1,009,641", "第 1 年 寬限期只繳息 1.775% 17,750｜第 2 年 本息攤還 1.775% 1,009,641"],
    ];
    for (const [id, y, g, expFirst, expAmort, expRows] of QPB) {
      await fixture(y, g);
      const c = await card(), r = await rows();
      /* 「首期月付｜第 1–2 年・寬限期只繳息 17,750」→ 標題「首期月付｜第 1–2 年・寬限期只繳息」緊接金額「17,750元 / 月」 */
      const has = e => { const k = e.lastIndexOf(" "); return c.includes(`${e.slice(0, k)} ${e.slice(k + 1)}元 / 月`); };
      const firstOk = has(expFirst);
      const amortOk = expAmort ? has(expAmort) : !c.includes("開始還本金");
      const graceTextOk = g > 0 || !c.includes("寬限");
      const noYear3 = y !== 2 || !/第 3 年/.test(c + r);
      add(id, "新青安", "/tools/qingan/", `貸 1,200 萬、${y} 年、寬限 ${g} 年`, `主卡「${expFirst}」${expAmort ? `＋「${expAmort}」` : "、無開始還本金段"}；明細 ${expRows}`,
        `主卡「${c}」；明細 ${r}`, firstOk && amortOk && graceTextOk && noYear3 && r.replace(/\s/g, "") === expRows.replace(/\s/g, "") && !c.includes("前 3 年"));
      if (id === "QP-B03" || id === "QP-B05") await shot(p, `${id}-grace-${g}.png`);
    }
    { await fixture(2, 2); const t = await T(); const c = await card();
      add("QP-B07", "新青安", "/tools/qingan/", "貸款年限 2 年＝寬限期 2 年", "輸入資料有誤；不顯示月付卡與明細", `${head(t)}；${c ? "仍有月付卡" : "無月付卡"}`, head(t) === "輸入資料有誤" && !c && !t.includes("月付變化")); }
    { await fixture(30, 2); const seq = [];
      for (const lbl of [null, "曾經獲貸", "不確定，需向銀行確認", "未曾獲貸"]) {
        if (lbl) await choose("prior", lbl);
        const t = await T(); const c = await card();
        seq.push(`${head(t)}:${c ? (c.match(/寬限期只繳息 ([\d,]+)/) || [])[1] : "無卡"}:${t.includes("月付變化") ? "有明細" : "無明細"}`);
      }
      const exp = "依已填資料初步符合:17,750:有明細 → 未符合新青安申貸資格:無卡:無明細 → 部分資格仍需向承貸銀行確認:無卡:無明細 → 依已填資料初步符合:17,750:有明細";
      add("QP-B08", "新青安", "/tools/qingan/", "符合 → 曾核貸 → 不確定 → 恢復", exp, seq.join(" → "), seq.join(" → ") === exp); }

    /* ── 原生欄位有效性（NATIVE）：輸入值不被改寫、stepMismatch=false、checkValidity()=true，畫面與明細一致 ── */
    const validity = async () => p.locator("#calc input[type=number]").evaluateAll(els => els.map(e => ({ v: e.value, sm: e.validity.stepMismatch, ok: e.checkValidity() })));
    { await reset(); await set("price", 901); await set("loan", 900); const v = await validity(); const t = await T();
      const vals = `${val(t, "新青安預估貸款金額")}/${val(t, "預估購屋自備款")}/${val(t, "超出方案額度")}`;
      const allOk = v.every(x => !x.sm && x.ok) && v[IDX.price].v === "901" && v[IDX.loan].v === "900";
      add("NATIVE-QA01", "原生欄位", "/tools/qingan/", "總價 901、未填鑑價、想貸 900", "720.8/180.2/179.2；所有欄位 stepMismatch=false、checkValidity()=true、值未改寫",
        `${vals}；${v.map(x => `${x.v || "空"}:${x.sm ? "stepMismatch" : "ok"}:${x.ok}`).join(" ")}`, allOk && vals === "720.8/180.2/179.2"); }
    { await reset(); await set("income", 93); await set("rate", 2.2751); const v = await validity();
      add("NATIVE-QA02", "原生欄位", "/tools/qingan/", "所得 93 萬、利率 2.2751%（舊步距 5 萬／0.005% 會判無效）", "全部欄位有效", v.map(x => `${x.v}:${x.ok}`).join(" "), v.every(x => !x.sm && x.ok)); }
    await p.close();
  }

  /* ═════════ 房地合一稅 ═════════ */
  {
    const p = await open("tools/property-tax/");
    const inp = i => p.locator("#calc input[type=number]").nth(i);
    const set = async (i, v) => { await inp(i).fill(String(v)); await p.waitForTimeout(40); };
    const cb = i => p.locator("#calc input[type=checkbox]").nth(i);
    const T = () => p.locator("#calc").innerText();
    const main = t => { const m = t.match(/(應納稅額|重購退稅後實際負擔)\s*\n?\s*([−\d,.]+)\s*\n?\s*(元|萬元)/); return m ? `${m[2]} ${m[3]}` : (t.includes("本次交易無應納稅額") ? "無應納稅額" : (t.includes("輸入資料有誤") ? "停止試算" : "（無）")); };
    const row = (t, label) => (t.match(new RegExp(label + "[^\\n]*\\n\\s*(?:[^\\n]*\\n\\s*)?([−\\d,.]+ (?:元|萬元))")) || [])[1];
    const setAll = async ([s, b, f, l, y]) => { await set(0, s); await set(1, b); await set(2, f); await set(3, l); await set(4, y); };
    const self = async on => { if ((await cb(0).isChecked()) !== on) await cb(0).click(); await p.waitForTimeout(40); };
    const rep = async on => { if ((await cb(1).isChecked()) !== on) await cb(1).click(); await p.waitForTimeout(40); };
    const caseTax = async (id, desc, vals, selfOn, exp, opts = {}) => {
      await rep(false); await self(selfOn); await setAll(vals); const t = await T();
      const m = main(t); const tr = row(t, "乘：適用稅率");
      const pass = m === exp && (opts.detail === false || tr === exp);
      add(id, "房地合一稅", "/tools/property-tax/", desc, `主要結果與計算明細皆為 ${exp}`, `主要結果 ${m}；明細 ${tr ?? "—"}`, pass);
      return t;
    };
    for (const [id, s, e] of [["TAX01", 1479, "0 元"], ["TAX02", 1480, "0 元"], ["TAX03", 1480.01, "10 元"], ["TAX04", 1480.04, "40 元"],
      ["TAX05", 1480.05, "50 元"], ["TAX06", 1480.1, "100 元"], ["TAX07", 1481, "1,000 元"], ["TAX08", 1490, "1 萬元"], ["TAX09", 1500, "2 萬元"]]) {
      const isZero = e === "0 元";
      await caseTax(id, `自住 6 年、成本 1,000、費用 50、土增 30，賣 ${s} 萬`, [s, 1000, 50, 30, 6], true, e, { detail: !isZero });
      if (id === "TAX03") await shot(p, "TAX03-10-yuan.png");
    }
    for (const [id, y, e] of [["TAX10", 1.9, "189 萬元"], ["TAX11", 2, "189 萬元"], ["TAX12", 2.1, "147 萬元"], ["TAX13", 5, "147 萬元"], ["TAX14", 5.1, "84 萬元"],
      ["TAX15", 5.9, "84 萬元"], ["TAX16", 6, "84 萬元"], ["TAX17", 10, "84 萬元"], ["TAX18", 10.1, "63 萬元"]]) {
      const t = await caseTax(id, `課稅所得 420 萬、持有 ${y} 年、未勾自住`, [1420, 1000, 0, 0, y], false, e);
      /* 比較表同一級距的數字要和主要結果一致 */
      if (id === "TAX10" || id === "TAX18") {
        const tbl = t.split("不同持有期間比較")[1] || "";
        const ok = tbl.includes(e.replace(" 萬元", " 萬元"));
        add(`${id}-table`, "房地合一稅", "/tools/property-tax/", "比較表", `比較表含 ${e}`, ok ? "有" : "無", ok);
      }
    }
    { const t = await caseTax("TAX19", "持有 5.9 年勾自住、所得 420 萬", [1420, 1000, 0, 0, 5.9], true, "84 萬元");
      const ok = t.includes("持有年數未滿 6 年"); results[results.length - 1].note = ok ? "有未滿 6 年提示" : "缺提示"; if (!ok) results[results.length - 1].status = "FAIL"; }
    await caseTax("TAX20", "持有 6 年符合自住、所得 420 萬", [1420, 1000, 0, 0, 6], true, "2 萬元");
    { await self(true); await setAll([1420, 1000, 0, 0, ""]); const t = await T();
      add("TAX21", "房地合一稅", "/tools/property-tax/", "持有年數空白（勾自住）", "停止試算、不顯示「未滿 6 年」", `${main(t)}；${t.includes("持有年數未滿 6 年") ? "有未滿6年" : "無未滿6年"}`, main(t) === "停止試算" && !t.includes("持有年數未滿 6 年"));
      await shot(p, "TAX21-blank-years.png"); }
    const stop = async (id, desc, vals) => { await self(false); await setAll(vals); const t = await T(); add(id, "房地合一稅", "/tools/property-tax/", desc, "停止試算", main(t), main(t) === "停止試算"); };
    await stop("TAX22", "持有年數 −1", [1500, 1000, 50, 30, -1]);
    for (const [s, k] of [["", "空白"], [0, "0"], [-1, "−1"]]) await stop(`TAX23-${k}`, `賣出價 ${k}`, [s, 1000, 50, 30, 3]);
    for (const [b, k] of [["", "空白"], [-1, "−1"]]) await stop(`TAX24-${k}`, `取得成本 ${k}`, [1500, b, 50, 30, 3]);
    for (const [f, k] of [["", "空白"], [-50, "−50"]]) await stop(`TAX25-${k}`, `必要費用 ${k}`, [1500, 1000, f, 30, 3]);
    await caseTax("TAX26", "必要費用 0", [1500, 1000, 0, 30, 3], false, "164.5 萬元");
    for (const [l, k] of [["", "空白"], [-1, "−1"]]) await stop(`TAX27-${k}`, `土增 ${k}`, [1500, 1000, 50, l, 3]);
    { await self(false); await setAll([1080, 1000, 50, 30, 3]); const t = await T();
      add("TAX28", "房地合一稅", "/tools/property-tax/", "課稅所得 0", "無應納稅額", main(t), main(t) === "無應納稅額" && t.includes("課稅所得為 0")); }
    { await self(false); await setAll([900, 1000, 50, 30, 3]); const t = await T();
      add("TAX29", "房地合一稅", "/tools/property-tax/", "課稅所得負數", "顯示交易損失 180 萬元", (t.match(/交易損失[^（]*/) || ["無"])[0], t.includes("交易損失 180 萬元")); }
    const repCase = async (id, desc, np, expMain, extra) => {
      await self(true); await setAll([1500, 1000, 0, 30, 6]); await rep(true);
      await p.locator("#calc input[type=number]").nth(5).fill(String(np)); await p.waitForTimeout(60);
      const t = await T(); const m = main(t); const pass = m === expMain && (!extra || extra(t));
      add(id, "房地合一稅", "/tools/property-tax/", desc, expMain, `${m}${t.includes("尚未計入退稅") ? "（尚未計入退稅）" : ""}`, pass);
    };
    await repCase("TAX30", "勾重購、新屋價留白（原稅額 7 萬）", "", "7 萬元", t => t.includes("尚未計入退稅"));
    await repCase("TAX31", "原售 1,500、原稅 7 萬、重購 900", 900, "2.8 萬元", t => /減：重購退稅[\s\S]*?4\.2 萬元/.test(t));
    await repCase("TAX32", "重購價 = 原售價", 1500, "0 元", t => /減：重購退稅[\s\S]*?7 萬元/.test(t));
    await repCase("TAX33", "重購價 > 原售價", 2000, "0 元", t => /減：重購退稅[\s\S]*?7 萬元/.test(t) && !/減：重購退稅[\s\S]*?(9\.3|10) 萬元/.test(t));
    { await self(true); await setAll([1480.04, 1000, 50, 30, 6]); await rep(true); await p.locator("#calc input[type=number]").nth(5).fill("1480.04"); await p.waitForTimeout(60);
      const t = await T(); add("TAX34", "房地合一稅", "/tools/property-tax/", "原稅額 40 元、全額重購", "退稅 40 元、實際負擔 0 元", `${main(t)}；${/減：重購退稅[\s\S]*?40 元/.test(t) ? "退稅 40 元" : "退稅不符"}`, main(t) === "0 元" && /減：重購退稅[\s\S]*?40 元/.test(t)); }
    /* ── 原生欄位有效性（2026/12/22） ── */
    const validity = async () => p.locator("#calc input[type=number]").evaluateAll(els => els.filter(e => e.offsetParent !== null).map(e => ({ v: e.value, sm: e.validity.stepMismatch, ok: e.checkValidity() })));
    for (const [id, vals, selfOn, exp, extra] of [
      ["NATIVE-TAX01", [1480.04, 1000, 50, 30, 6], true, "40 元", null],
      ["NATIVE-TAX02", [1480.01, 1000, 50, 30, 6], true, "10 元", null],
      ["NATIVE-TAX03", [1500, 1000, 50, 30, 5.9], true, "84 萬元", t => t.includes("持有年數未滿 6 年")],
    ]) {
      await rep(false); await self(selfOn); await setAll(vals); const t = await T(); const v = await validity();
      const m = main(t); const tr = row(t, "乘：適用稅率");
      const pass = m === exp && tr === exp && v.every(x => !x.sm && x.ok) && v[0].v === String(vals[0]) && v[4].v === String(vals[4]) && (!extra || extra(t));
      add(id, "原生欄位", "/tools/property-tax/", `售價 ${vals[0]}、成本 1,000、費用 50、土增 30、持有 ${vals[4]} 年、${selfOn ? "勾自住" : "未勾自住"}`,
        `主要結果與明細皆為 ${exp}${extra ? "、提示未滿 6 年" : ""}；欄位全部有效、值未改寫`, `主要 ${m}；明細 ${tr ?? "—"}；${v.map(x => `${x.v}:${x.ok}`).join(" ")}`, pass);
      if (id === "NATIVE-TAX01") await shot(p, "NATIVE-TAX01-40-yuan.png");
    }
    { await rep(false); await self(true); await setAll([1500, 1000, 50, 30, ""]); const t = await T();
      add("NATIVE-TAX04", "原生欄位", "/tools/property-tax/", "清空持有年數（勾自住）", "停止試算、不誤判未滿 6 年", `${main(t)}；${t.includes("持有年數未滿 6 年") ? "誤判" : "未誤判"}`, main(t) === "停止試算" && !t.includes("持有年數未滿 6 年")); }
    await p.close();
  }

  /* ═════════ 一般房貸 ═════════ */
  {
    const p = await open("tools/mortgage/");
    const inp = i => p.locator("#calc input[type=number]").nth(i);   // 0 總價 1 年限 2 利率 3 寬限 4 收入
    const set = async (i, v) => { await inp(i).fill(String(v)); await p.waitForTimeout(40); };
    const T = () => p.locator("#calc").innerText();
    const reset = async () => { await p.locator("#calc input[type=range]").fill("80"); for (const [i, v] of [[0, 1200], [1, 30], [2, 2.3], [3, 0], [4, ""]]) await set(i, v); };
    const num = (t, re) => (t.match(re) || [])[1];
    const stopped = t => t.includes("還不能試算") && !/每月應繳|寬限期後月付/.test(t);
    const chk = async (id, desc, setup, exp, getter, expectVal) => { await reset(); await setup(); const t = await T(); const v = getter(t); add(id, "一般房貸", "/tools/mortgage/", desc, exp, v ?? "—", v === expectVal); return t; };
    await chk("MT01", "無寬限", async () => {}, "每月 36,941", t => num(t, /每月應繳\s*([\d,]+)/), "36,941");
    await shot(p, "MT01-grace-0.png");
    await chk("MT02", "無寬限", async () => {}, "利息 3,698,733", t => num(t, /利息總額\s*([\d,]+)/), "3,698,733");
    await chk("MT03", "無寬限", async () => {}, "本息 13,298,733", t => num(t, /本息合計\s*([\d,]+)/), "13,298,733");
    await chk("MT04", "寬限 1 年", () => set(3, 1), "18,400／37,827", t => `${num(t, /寬限期月付[^\n]*\n\s*([\d,]+)/)}／${num(t, /寬限期後月付[^\n]*\n\s*([\d,]+)/)}`, "18,400／37,827");
    await chk("MT05", "寬限 3 年", () => set(3, 3), "18,400／39,803", t => `${num(t, /寬限期月付[^\n]*\n\s*([\d,]+)/)}／${num(t, /寬限期後月付[^\n]*\n\s*([\d,]+)/)}`, "18,400／39,803");
    await shot(p, "MT05-grace-3.png");
    await chk("MT06", "寬限 3 年", () => set(3, 3), "利息 3,958,655", t => num(t, /利息總額\s*([\d,]+)/), "3,958,655");
    await chk("MT07", "寬限 3 年", () => set(3, 3), "本息 13,558,655", t => num(t, /本息合計\s*([\d,]+)/), "13,558,655");
    { await reset(); const seq = []; for (const g of [0, 1, 3, 0]) { await set(3, g); seq.push(num(await T(), /(?:每月應繳|寬限期後月付[^\n]*)\s*\n?\s*([\d,]+)/)); }
      add("MT08", "一般房貸", "/tools/mortgage/", "寬限 0→1→3→0", "36,941→37,827→39,803→36,941", seq.join("→"), seq.join("→") === "36,941→37,827→39,803→36,941"); }
    await chk("MT09", "利率 0%", () => set(2, 0), "26,667／0", t => `${num(t, /每月應繳\s*([\d,]+)/)}／${num(t, /利息總額\s*([\d,]+)/)}`, "26,667／0");
    await chk("MT10", "家庭月收入 10 萬", () => set(4, 10), "36.9%", t => num(t, /佔家庭月收入\s*([\d.]+%)/), "36.9%");
    const stopCase = async (id, desc, setup) => { await reset(); await setup(); const t = await T(); add(id, "一般房貸", "/tools/mortgage/", desc, "停止試算、無月付數字", stopped(t) ? "已停止" : "仍有結果", stopped(t)); return t; };
    { const t = await stopCase("MT11", "年限 0.01", () => set(1, 0.01)); await shot(p, "MT11-years-0.01.png");
      const ok = t.includes("貸款年限請填寫大於0的整數年"); results[results.length - 1].note = ok ? "有正確錯誤訊息" : "缺訊息"; if (!ok) results[results.length - 1].status = "FAIL"; }
    await stopCase("MT12", "年限 0.1", () => set(1, 0.1));
    await stopCase("MT13", "年限 3.01、寬限 3", async () => { await set(1, 3.01); await set(3, 3); });
    await stopCase("MT14", "年限 30.01", () => set(1, 30.01));
    await stopCase("MT15", "年限 30.5", () => set(1, 30.5));
    await stopCase("MT16", "年限 0", () => set(1, 0));
    await stopCase("MT17", "年限留白", () => set(1, ""));
    await stopCase("MT18", "寬限 = 年限", async () => { await set(1, 30); await set(3, 30); });
    await stopCase("MT19", "寬限 > 年限", async () => { await set(1, 30); await set(3, 31); });
    await stopCase("MT20", "寬限 1.5", () => set(3, 1.5));
    { const t = await stopCase("MT21", "利率 −1", () => set(2, -1)); const ok = t.includes("年利率不得為負數"); if (!ok) results[results.length - 1].status = "FAIL"; }
    { await reset(); await set(0, 0); const a = stopped(await T()); await set(0, ""); const b = stopped(await T());
      add("MT22", "一般房貸", "/tools/mortgage/", "總價 0／留白", "皆停止", `${a}/${b}`, a && b); }
    { await reset(); await set(4, -1); const t = await T();
      add("MT23", "一般房貸", "/tools/mortgage/", "家庭月收入 −1", "月付照算、顯示錯誤、不算負擔比",
        `${num(t, /每月應繳\s*([\d,]+)/) || "無月付"}；${t.includes("家庭月收入請填寫大於0的金額") ? "有錯誤" : "無錯誤"}；${t.includes("佔家庭月收入") ? "有負擔比" : "無負擔比"}`,
        num(t, /每月應繳\s*([\d,]+)/) === "36,941" && t.includes("家庭月收入請填寫大於0的金額") && !t.includes("佔家庭月收入")); }
    { await reset(); const t = await T(); add("MT24", "一般房貸", "/tools/mortgage/", "家庭月收入留白", "月付照算、無負擔比", `${num(t, /每月應繳\s*([\d,]+)/)}；${t.includes("佔家庭月收入") ? "有負擔比" : "無負擔比"}`, num(t, /每月應繳\s*([\d,]+)/) === "36,941" && !t.includes("佔家庭月收入")); }
    { await reset(); await set(1, 1); const t = await T(); const pay = Number(num(t, /每月應繳\s*([\d,]+)/)?.replace(/,/g, "")); const tot = Number(num(t, /本息合計\s*([\d,]+)/)?.replace(/,/g, ""));
      add("MT25", "一般房貸", "/tools/mortgage/", "1 年、無寬限", "12 期：月付 × 12 ≈ 本息合計", `${pay} × 12 = ${pay * 12}，本息 ${tot}`, Math.abs(pay * 12 - tot) <= 12); }
    { await reset(); const a = num(await T(), /每月應繳\s*([\d,]+)/); await set(1, 0.01); const b = stopped(await T()); await set(1, 30); const c = num(await T(), /每月應繳\s*([\d,]+)/);
      add("MT26", "一般房貸", "/tools/mortgage/", "有效 → 無效 → 有效", "36,941 → 停止 → 36,941", `${a} → ${b ? "停止" : "未停止"} → ${c}`, a === "36,941" && b && c === "36,941"); }
    { await reset(); await set(3, 3); const t = await T(); add("MT-POLICY", "一般房貸", "/tools/mortgage/", "既有政策提醒保留", "寬限期資格提醒、成數非保證、換屋與第2戶提醒都在",
        ["寬限期申貸資格提醒", "非保證核貸成數", "換屋與第 2 戶貸款提醒", "已簽署換屋切結書者"].map(k => t.includes(k) ? "✓" : "✗").join(""),
        ["寬限期申貸資格提醒", "非保證核貸成數", "換屋與第 2 戶貸款提醒", "已簽署換屋切結書者"].every(k => t.includes(k))); }
    /* ── 原生欄位（2026/12/22）：年限、寬限期仍是整數；利率、金額不再被步距誤判 ── */
    const validity = async () => p.locator("#calc input[type=number]").evaluateAll(els => els.map(e => ({ v: e.value, sm: e.validity.stepMismatch, ok: e.checkValidity() })));
    for (const [id, i, v, desc] of [["NATIVE-MT01", 1, 0.01, "年限 0.01"], ["NATIVE-MT02", 1, 30.5, "年限 30.5"], ["NATIVE-MT03", 3, 1.5, "寬限 1.5"]]) {
      await reset(); await set(i, v); const t = await T(); const va = await validity();
      add(id, "原生欄位", "/tools/mortgage/", desc, "停止試算；該欄原生 stepMismatch=true（整數年）", `${stopped(t) ? "已停止" : "未停止"}；stepMismatch=${va[i].sm}`, stopped(t) && va[i].sm === true);
    }
    { await reset(); await set(2, 2.275); await set(0, 1234.5678); await set(4, 12.3456); const t = await T(); const va = await validity();
      add("NATIVE-MT04", "原生欄位", "/tools/mortgage/", "利率 2.275%、總價 1,234.5678 萬、月收入 12.3456 萬", "照常試算；全部欄位有效、值未改寫",
        `${stopped(t) ? "停止" : "照算"}；${va.map(x => `${x.v}:${x.ok}`).join(" ")}`, !stopped(t) && va.every(x => !x.sm && x.ok) && va[2].v === "2.275" && va[0].v === "1234.5678"); }
    await p.close();
  }

  /* ═════════ 文章與 FAQ ═════════ */
  {
    const pages = {};
    for (const u of ["notes/qingan-3-0-thresholds.html", "faq/", "tools/qingan/"]) {
      const p = await open(u); pages[u] = await p.locator("main").innerText(); pages[u + "#html"] = await p.content(); await p.close();
    }
    const A = pages["notes/qingan-3-0-thresholds.html"], F = pages["faq/"], Q = pages["tools/qingan/"];
    const ct = (id, desc, where, cond, exp) => add(id, "文章及FAQ", where, desc, exp, cond ? "符合" : "不符", !!cond);
    ct("CT01", "一般家庭額度", "文章", /一般家庭[^。\n]{0,20}1,000\s*萬元/.test(A), "1,000 萬元");
    ct("CT02", "新婚家庭額度", "文章", /新婚家庭[^。\n]{0,40}1,200\s*萬元/.test(A), "1,200 萬元");
    ct("CT03", "新婚年限", "文章＋FAQ 專區", A.includes("申請日前2年內完成結婚登記") && F.includes("申請日前2年內完成結婚登記"), "申請日前2年內完成結婚登記");
    ct("CT04", "育兒家庭額度", "文章", /育兒家庭[^。\n]{0,60}1,500\s*萬元/.test(A), "1,500 萬元");
    ct("CT05", "本人孕有胎兒", "文章", /本人或配偶孕有胎兒/.test(A), "有說明");
    ct("CT06", "配偶孕有胎兒", "文章＋工具", /本人或配偶孕有胎兒/.test(A) && /配偶孕有胎兒/.test(Q), "有說明");
    ct("CT07", "單親或離婚：同戶籍＋監護權", "文章＋FAQ 專區＋工具", [A, F].every(x => /同一?戶籍[^。]{0,20}監護權/.test(x)) && /同戶籍[^。]{0,20}監護權/.test(Q), "完整");
    ct("CT08", "離婚者住宅持有查核", "文章", A.includes("離婚者須確認本人及戶籍內具有監護權的未成年子女均查無自有住宅"), "與國庫署問答一致");
    ct("CT09", "最高成數", "文章＋工具", /最高貸款成數[^。]{0,4}8\s*成/.test(A) && /最高\s*8\s*成/.test(Q), "8 成");
    ct("CT10", "過去紀錄以核貸判斷", "文章＋工具", /核貸青安貸款[^。]{0,30}農安/.test(A) && /核貸/.test(Q), "以核貸紀錄判斷");
    ct("CT11", "只申請未核貸不直接排除", "文章＋FAQ 專區", /僅曾提出申請但未獲核貸者，不宜直接認定為不符合資格/.test(A + F), "不直接排除");
    ct("CT12", "正文既有 Q&A 已補", "文章", A.includes("包含本人或配偶孕有胎兒者") && A.includes("才能依規定適用育兒家庭加碼額度") && !A.includes("實際可貸金額以兩者較低者為限"), "已更新");
    ct("CT13", "文末 FAQ 與正文無矛盾", "文章", !/一般最高1,000萬元；新婚家庭最高1,200萬元；育有未成年子女家庭最高1,500萬元/.test(A) && A.includes("懷孕還沒生小孩"), "無矛盾");
    /* CT14（2026/12/22 改）：不再只看題名。依「網址＋題目」鎖定渲染後頁面上的答案，畫面與 JSON-LD 分開用政策條件表核對 */
    { const rendered = {};
      for (const u of ["faq/index.html", "tools/qingan/index.html", "notes/qingan-3-0-thresholds.html"]) {
        const pg = await open(u.replace(/index\.html$/, "")); rendered[u] = await pg.content(); await pg.close(); }
      for (const r of await checkPolicy(loadPolicy(ROOT), pg => rendered[pg] ?? null))
        add(r.id, "文章及FAQ", r.page, `${r.question}｜${r.kind}`, "符合政策條件表", r.detail, r.pass); }
    ct("CT15", "工具家庭狀況選項", "工具", Q.includes("一般家庭（最高1,000萬元）") && Q.includes("申請日前2年內完成結婚登記（最高1,200萬元）") && Q.includes("育有未成年子女或符合孕有胎兒資格（最高1,500萬元）"), "與規定一致");
    ct("CT16", "1,500 萬元住宅試算", "文章", /1,500萬元的住宅[^。]*1,200萬元[^。]*300萬元/.test(A), "8 成 1,200 萬、自備 300 萬");
    const html = pages["notes/qingan-3-0-thresholds.html#html"];
    ct("CT17", "政府資料來源", "文章", html.includes("https://www.nta.gov.tw/singlehtml/109"), "國庫署青安3.0問答（連結存在；能否開啟另見官方查證紀錄）");
    { const hrefs = [...html.matchAll(/href="(\.\.\/[^"#]+|\.\/[^"#]+|[\w-]+\.html)(#[^"]*)?"/g)].map(m => m[1]);
      const bad = [];
      for (const h of new Set(hrefs)) { let f = path.join(ROOT, "notes", h); if (f.endsWith("/")) f += "index.html"; if (!existsSync(f)) bad.push(h); }
      add("CT18", "文章及FAQ", "文章", "文章內部連結", "相對網址、全部存在", bad.length ? `失效：${bad.join("、")}` : `${new Set(hrefs).size} 個連結全部存在`, bad.length === 0); }
  }

  /* ═════════ FAQ 展開與核心導覽（2026/12/22 新增） ═════════ */
  {
    const p = await open("tools/qingan/");
    const d = p.locator("details", { has: p.locator("h3", { hasText: "新青安 3.0 的申請資格有哪些？" }) });
    let ok = false, txt = "";
    if (await d.count() === 1) { await d.locator("summary").click(); txt = (await d.innerText()).replace(/\s+/g, " "); ok = await d.evaluate(e => e.open) && /同戶籍，且借款人須有監護權/.test(txt); }
    add("FAQ-B01", "FAQ", "/tools/qingan/", "展開「新青安 3.0 的申請資格有哪些？」", "可展開、答案含育兒加碼同戶籍且監護權條件", ok ? "正確" : `異常：${txt.slice(0, 80)}`, ok);
    await p.close();
  }
  {
    const p = await open("faq/");
    const h = p.locator("h3", { hasText: "以前買過房子，現在沒有房子，可以申請新青安嗎？" });
    const n = await h.count(); const ans = n === 1 ? (await h.locator("xpath=following-sibling::p[1]").innerText()) : "";
    add("FAQ-B02", "FAQ", "/faq/", "FAQ 專區「以前買過房子…」", "恰好 1 題、答案含離婚者查核範圍與育兒加碼條件", `${n} 題；${ans.slice(0, 60)}…`,
      n === 1 && ans.includes("戶籍內具有監護權的未成年子女均無自有住宅") && ans.includes("且借款人須有監護權"));
    await p.close();
  }
  {
    /* 核心導覽：實際點擊，確認落在正確頁面且頁面正常載入（不送出任何表單） */
    const nav = async (id, from, linkName, expectPath, ready) => {
      const p = await open(from);
      let got = "（找不到連結）", ok = false;
      const lk = (linkName.startsWith("a[") ? p.locator(linkName) : p.getByRole("link", { name: linkName, exact: true })).first();
      if (await lk.count()) {
        await Promise.all([p.waitForLoadState("load"), lk.click()]);
        /* 2026/12/24 修正：GitHub 上 React 從 unpkg 載入比本機慢，點完立刻數 #calc input 會是 0。
           改成最多等 15 秒讓試算器出現（與其他工具頁測試相同），等不到才算失敗。 */
        if (ready) await p.waitForSelector(ready, { timeout: 15000 }).catch(() => {});
        got = new URL(p.url()).pathname;
        ok = got.endsWith(expectPath) && (!ready || await p.locator(ready).count() > 0);
      }
      add(id, "核心連結", from, `點「${linkName}」`, `前往 ${expectPath} 並正常載入`, got, ok);
      await p.close();
    };
    await nav("NAV-B01", "tools/", 'a[href="qingan/"]', "/tools/qingan/", "#calc input");
    await nav("NAV-B02", "notes/qingan-3-0-thresholds.html", "新青安 3.0 試算工具", "/tools/qingan/", "#calc input");
    {
      const p = await open("tools/qingan/");
      await p.getByRole("button", { name: "都沒有", exact: true }).click();
      await p.getByRole("button", { name: "曾經獲貸", exact: true }).click();
      const lk = p.getByRole("link", { name: "改用一般房貸試算", exact: true });
      let got = "（找不到按鈕）", ok = false;
      if (await lk.count()) { await Promise.all([p.waitForLoadState("load"), lk.click()]); await p.waitForSelector("#calc input", { timeout: 15000 }).catch(() => {}); got = new URL(p.url()).pathname; ok = got.endsWith("/tools/mortgage/") && await p.locator("#calc input").count() > 0; }
      add("NAV-B03", "核心連結", "tools/qingan/", "資格不符時點「改用一般房貸試算」", "前往 /tools/mortgage/ 並載入試算", got, ok);
      await p.close();
    }
  }

  /* ═════════ 首頁主導覽改連 FAQ 專區（2026/12/25b） ═════════ */
  {
    const p = await open("", 1440, 900);
    const lk = p.locator("header nav a", { hasText: "常見問題" }).first();
    let got = "（找不到連結）";
    if (await lk.count()) { await Promise.all([p.waitForLoadState("load"), lk.click()]); got = new URL(p.url()).pathname; }
    add("NAV-B04", "核心連結", "/", "桌面寬 1440：點主導覽「常見問題」", "前往 /faq/ 並看到 FAQ 專區標題", got, got.endsWith("/faq/") && await p.locator("h1").count() === 1);
    await p.close();
  }
  {
    const p = await open("", 390, 844);
    let got = "（找不到選單）";
    if (await p.locator("#menuBtn").count()) {
      await p.locator("#menuBtn").click(); await p.waitForTimeout(150);
      const lk = p.locator("#mobileMenu a", { hasText: "常見問題" }).first();
      if (await lk.count() && await lk.isVisible()) { await Promise.all([p.waitForLoadState("load"), lk.click()]); got = new URL(p.url()).pathname; } else got = "（行動選單裡找不到或看不到「常見問題」）";
    }
    add("NAV-B05", "核心連結", "/", "手機寬 390：打開選單點「常見問題」", "前往 /faq/", got, got.endsWith("/faq/"));
    await p.close();
  }
  {
    const p = await open("", 1280, 900);
    const sec = p.locator("#faq"); const has = await sec.count() === 1;
    let toggled = false;
    if (has) { const d = sec.locator("details").first(); if (await d.count()) { await d.locator("summary").click(); const o1 = await d.evaluate(e => e.open); await d.locator("summary").click(); const o2 = await d.evaluate(e => e.open); toggled = o1 && !o2; } }
    const foot = p.locator('footer a[href="#faq"]'); let jumped = false;
    if (await foot.count()) { await foot.first().click(); await p.waitForTimeout(300); jumped = new URL(p.url()).hash === "#faq" && await p.evaluate(() => { const r = document.getElementById("faq").getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }); }
    add("FAQ-B03", "FAQ", "/", "首頁原 FAQ 區塊", "區塊存在、可展開收合、頁尾「常見問題」可跳到 #faq", `區塊${has ? "存在" : "不存在"}、展開收合${toggled ? "正常" : "異常"}、錨點跳轉${jumped ? "正常" : "異常"}`, has && toggled && jumped);
    await p.close();
  }

  /* ═════════ 跨寬度（模擬視窗，不是實體裝置） ═════════ */
  for (const w of [360, 390, 768, 1280, 1440]) {
    for (const u of ["tools/qingan/", "tools/property-tax/", "tools/mortgage/", "notes/qingan-3-0-thresholds.html", "faq/"]) {
      const p = await open(u, w, 900);
      const over = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      let faqOk = true;
      const d = p.locator("details").first();
      if (await d.count()) { await d.locator("summary").click(); const o1 = await d.evaluate(e => e.open); await d.locator("summary").click(); const o2 = await d.evaluate(e => e.open); faqOk = o1 && !o2; }
      add(`VP-${w}-${u.replace(/[\/.]/g, "_")}`, "跨裝置（模擬視窗）", u, `寬 ${w}px`, "無橫向溢出、FAQ 可展開收合", `${over ? "有溢出" : "無溢出"}、FAQ ${faqOk ? "正常" : "異常"}`, !over && faqOk);
      if (shotsDir && w === 390 && /qingan|property-tax/.test(u)) await shot(p, `mobile-390-${u.split("/")[1]}.png`);
      await p.close();
    }
  }
  add("CONSOLE", "瀏覽器", "全部", "整個測試過程", "沒有 JavaScript 錯誤", consoleErrors.length ? consoleErrors.slice(0, 3).join("；") : "0 個", consoleErrors.length === 0);

  await browser.close(); if (srv) srv.close();
  return { results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const shotsDir = arg("--shots"); if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const { blocked, results } = await runBrowserTests({ shotsDir });
  if (blocked) { console.error("BLOCKED：" + blocked); process.exit(2); }
  for (const r of results) console.log(`${r.status === "PASS" ? "✓" : "✗"} ${r.id}　${r.input}　預期：${r.expected}　實際：${r.actual}${r.note ? "　（" + r.note + "）" : ""}`);
  const fail = results.filter(r => r.status !== "PASS");
  console.log(`\n瀏覽器測試：${results.length} 項，通過 ${results.length - fail.length}，失敗 ${fail.length}`);
  const j = arg("--json"); if (j) writeFileSync(j, JSON.stringify(results, null, 2));
  process.exit(fail.length ? 1 : 0);
}
