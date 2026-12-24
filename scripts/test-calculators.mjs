/**
 * 澄果團隊｜試算工具與文章計算的單元測試
 * ------------------------------------------------
 * 用法：node scripts/test-calculators.mjs [--json 輸出檔]
 *   全部通過 → 結束代碼 0；有任何失敗 → 結束代碼 1。
 *
 * 測的是「正式程式」本身：從 scripts/tools/*.calc.js 取出 @pure-begin ～ @pure-end 之間的純計算函式直接執行，
 * 不另外抄一份公式。預期值全部寫死在下面（來自 2026/12/18 驗收指令與官方規定），
 * 不用待測函式重算答案——公式本身寫錯時，測試才會失敗。
 *
 * 也被 scripts/audit-content.mjs 引用（每週一自動巡檢），失敗會開 issue。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* 從 calc.js 取出純計算區並執行，回傳指定的函式 */
export function loadPure(file, names) {
  const src = readFileSync(path.join(ROOT, file), "utf-8");
  const a = src.indexOf("@pure-begin"), b = src.indexOf("@pure-end");
  if (a < 0 || b < 0) throw new Error(`${file} 找不到 @pure-begin／@pure-end 標記`);
  const body = src.slice(src.lastIndexOf("/*", a), src.lastIndexOf("/*", b));
  return new Function(`${body}\nreturn { ${names.join(", ")} };`)();
}

export async function runCalculatorTests() {
  const results = [];
  const add = (id, group, input, expected, actual, pass, note = "") =>
    results.push({ id, group, input, expected: String(expected), actual: String(actual), status: pass ? "PASS" : "FAIL", note });

  /* ═════════ 新青安 ═════════ */
  const Q = loadPure("scripts/tools/qingan.calc.js", ["evaluateQingan", "simulate", "rateForYear", "describePeriods"]);
  const base = { age: 35, income: 90, city: "高雄市", price: 1200, appraisal: "", family: "single",
    noHouse: "yes", priorLoan: "never", loan: 900, years: 30, graceYears: 0, baseRate: 2.275 };
  const ev = over => Q.evaluateQingan({ ...base, ...over });
  const qs = (id, desc, over, expOverall) => {
    const r = ev(over);
    const okAmounts = expOverall === "pass" ? r.amounts !== null : r.amounts === null;
    add(id, "新青安", desc, `${expOverall}${expOverall === "pass" ? "，有試算金額" : "，不產生個人化金額"}`,
      `${r.overall}${r.amounts ? "，有試算金額" : "，不產生個人化金額"}`, r.overall === expOverall && okAmounts);
  };
  const qa = (id, desc, over, loan, own, over2) => {
    const r = ev(over);
    const got = r.amounts ? `${r.amounts.policyLoan}/${r.amounts.ownFunds}/${r.amounts.overBy}` : "無";
    add(id, "新青安", desc, `${loan}/${own}/${over2}（預估貸款/自備/超額，萬元）`, got, got === `${loan}/${own}/${over2}`);
  };
  qs("QA01", "初次進入：無房與獲貸紀錄未選", { noHouse: "", priorLoan: "" }, "missing");
  qs("QA02", "曾經核貸青安", { priorLoan: "had" }, "fail");
  qs("QA03", "曾經核貸農安（與青安同一選項「曾經獲貸」）", { priorLoan: "had" }, "fail");
  qs("QA04", "只申請過、未核貸（選未曾獲貸）", { priorLoan: "never" }, "pass");
  qs("QA05", "獲貸紀錄不確定", { priorLoan: "unsure" }, "pending");
  qs("QA06", "名下已有自有住宅", { noHouse: "no" }, "fail");
  qs("QA07", "49 歲、貸款 31 年", { age: 49, years: 31 }, "pass");
  qs("QA08", "49 歲、貸款 32 年", { age: 49, years: 32 }, "fail");
  qs("QA09", "50 歲", { age: 50, years: 30 }, "fail");
  qs("QA10", "年所得 200 萬", { income: 200 }, "pass");
  qs("QA11", "年所得 201 萬", { income: 201 }, "fail");
  qs("QA12", "高雄買價 1,950、鑑價 2,050", { price: 1950, appraisal: 2050, loan: 600 }, "fail");
  qs("QA13", "高雄買價 2,050、鑑價 1,950", { price: 2050, appraisal: 1950, loan: 600 }, "fail");
  qs("QA14", "高雄買價、鑑價均 2,000", { price: 2000, appraisal: 2000, loan: 600 }, "pass");
  qs("QA15", "臺北買價 3,400、鑑價 3,600", { city: "臺北市", price: 3400, appraisal: 3600, loan: 600 }, "fail");
  qs("QA16", "新竹縣買價 2,500、鑑價 2,400", { city: "新竹縣", price: 2500, appraisal: 2400, loan: 600 }, "pass");
  qa("QA17", "總價 900、希望貸 900", { price: 900, loan: 900 }, 720, 180, 180);
  qa("QA18", "總價 900、希望貸 600", { price: 900, loan: 600 }, 600, 300, 0);
  qa("QA19", "總價 900、鑑價 800、希望貸 900", { price: 900, appraisal: 800, loan: 900 }, 640, 260, 260);
  qa("QA20", "總價 1,500、一般家庭、希望貸 1,500", { price: 1500, loan: 1500 }, 1000, 500, 500);
  qa("QA21", "總價 1,500、新婚家庭、希望貸 1,500", { price: 1500, loan: 1500, family: "newly" }, 1200, 300, 300);
  qa("QA22", "總價 2,000、育兒家庭、希望貸 1,800", { price: 2000, loan: 1800, family: "child" }, 1500, 500, 300);
  qs("QA23", "30 歲、貸款 41 年", { age: 30, years: 41 }, "invalid");
  qs("QA24", "寬限期 6 年", { graceYears: 6 }, "invalid");
  qs("QA25", "貸款 5 年、寬限 5 年", { years: 5, graceYears: 5 }, "invalid");
  {
    const a = ev({}), b = ev({ priorLoan: "had" }), c = ev({});
    const pass = a.amounts && !b.amounts && c.amounts && c.amounts.policyLoan === a.amounts.policyLoan;
    add("QA26", "新青安", "符合 → 不符合 → 符合", "有金額 → 無金額 → 有金額（同值）",
      `${!!a.amounts} → ${!!b.amounts} → ${!!c.amounts}`, !!pass);
  }
  qa("QA27", "總價 901、希望貸 900", { price: 901, loan: 900 }, 720.8, 180.2, 179.2);
  qs("QA28", "年所得空白", { income: "" }, "missing");
  /* 優先順序：已知不符合要排在「資料未完成」之前，否則會被誤判成暫時符合 */
  qs("QA-PRIO1", "住宅持有未回答＋曾經獲貸", { noHouse: "", priorLoan: "had" }, "fail");
  qs("QA-PRIO2", "年所得空白＋年齡 50 歲", { income: "", age: 50 }, "fail");
  qs("QA-PRIO3", "獲貸紀錄不確定＋名下有房", { priorLoan: "unsure", noHouse: "no" }, "fail");
  {
    const r = ev({ appraisal: "", price: 900, loan: 900 });
    add("QA29", "新青安", "鑑價留白", "pass，以買價估算 720 萬", `${r.overall}，${r.amounts?.policyLoan}，hasAppraisal=${r.hasAppraisal}`,
      r.overall === "pass" && r.amounts?.policyLoan === 720 && r.hasAppraisal === false);
  }
  {
    const z = ev({ appraisal: 0 }), n = ev({ appraisal: -1 });
    add("QA30", "新青安", "鑑價填 0／−1", "invalid／invalid", `${z.overall}／${n.overall}`, z.overall === "invalid" && n.overall === "invalid");
  }
  {
    const r = ev({ city: "新竹縣", price: 1500, family: "child", priorLoan: "had", loan: 1000 });
    add("QA-REPRO", "新青安", "正式站重現：新竹縣 1,500 萬、育兒、曾經獲貸、希望貸 1,000", "fail，不產生任何金額",
      `${r.overall}，amounts=${JSON.stringify(r.amounts)}`, r.overall === "fail" && r.amounts === null);
  }
  {
    /* 月付模擬（固定案例，預期值為 2026/12/18 前已驗收的數字） */
    const sim = Q.simulate({ loanWan: 900, years: 30, graceYears: 0, baseRate: 2.275 });
    const p = Math.round(sim.phases[0].payment);
    add("QA-SIM", "新青安", "貸 900 萬、30 年、基準 2.275%（前 3 年 1.775%）", "起始月付 32,262 元", `${p}`, p === 32262);
  }

  /* ═════════ 新青安月付期別（2026/12/22 新增，編號 QP） ═════════
     固定測試參數（不是正式市場利率）：高雄、35 歲、所得 90 萬、無房、未曾獲貸、育兒、總價與鑑價 1,500 萬、希望貸 1,200 萬、
     補貼後首段年利率 1.775%（＝補貼期滿利率 2.275% − 2 碼）。預期值由獨立的逐月模擬另行算出後寫死，不用待測函式反推。 */
  {
    const fx = { ...base, family: "child", price: 1500, appraisal: 1500, loan: 1200, baseRate: 2.275 };
    const per = (years, graceYears) => {
      const r = Q.evaluateQingan({ ...fx, years, graceYears });
      if (r.overall !== "pass") return { r, d: null, s: `${r.overall}` };
      const d = Q.describePeriods(Q.simulate({ loanWan: r.amounts.policyLoan, years, graceYears, baseRate: 2.275 }), years);
      return { r, d, s: d.periods.map(x => `${x.label}:${x.typeLabel}:${x.rate.toFixed(3)}:${x.payment}`).join("｜") };
    };
    const QP = [
      ["QP01", 30, 0, "第 1–3 年:本息攤還:1.775:43016｜第 4 年:本息攤還:1.900:43689｜第 5 年:本息攤還:2.025:44345｜第 6 年:本息攤還:2.150:44984｜第 7–30 年:本息攤還:2.275:45604"],
      ["QP02", 30, 1, "第 1 年:寬限期只繳息:1.775:17750｜第 2–3 年:本息攤還:1.775:44141｜第 4 年:本息攤還:1.900:44831｜第 5 年:本息攤還:2.025:45504｜第 6 年:本息攤還:2.150:46159｜第 7–30 年:本息攤還:2.275:46797"],
      ["QP03", 30, 2, "第 1–2 年:寬限期只繳息:1.775:17750｜第 3 年:本息攤還:1.775:45347｜第 4 年:本息攤還:1.900:46056｜第 5 年:本息攤還:2.025:46748｜第 6 年:本息攤還:2.150:47421｜第 7–30 年:本息攤還:2.275:48076"],
      ["QP04", 30, 3, "第 1–3 年:寬限期只繳息:1.775:17750｜第 4 年:本息攤還:1.900:47374｜第 5 年:本息攤還:2.025:48086｜第 6 年:本息攤還:2.150:48778｜第 7–30 年:本息攤還:2.275:49452"],
      ["QP05", 30, 5, "第 1–3 年:寬限期只繳息:1.775:17750｜第 4 年:寬限期只繳息:1.900:19000｜第 5 年:寬限期只繳息:2.025:20250｜第 6 年:本息攤還:2.150:51743｜第 7–30 年:本息攤還:2.275:52458"],
      ["QP06", 2, 1, "第 1 年:寬限期只繳息:1.775:17750｜第 2 年:本息攤還:1.775:1009641"],
    ];
    for (const [id, y, g, exp] of QP) { const { s } = per(y, g); add(id, "新青安", `貸 1,200 萬、${y} 年、寬限 ${g} 年（固定測試參數）`, exp, s, s === exp); }
    {
      const { d } = per(30, 2);
      const got = d ? `首期 ${d.first.label}・${d.first.typeLabel}・${d.first.payment}；開始還本金 ${d.firstAmort?.label}・${d.firstAmort?.payment}` : "無";
      const exp = "首期 第 1–2 年・寬限期只繳息・17750；開始還本金 第 3 年・45347";
      add("QP07", "新青安", "主卡：30 年寬限 2 年", exp, got, got === exp);
    }
    {
      const { d } = per(30, 0);
      const got = d ? `首期 ${d.first.label}・${d.first.typeLabel}；開始還本金 ${d.firstAmort === null ? "無" : "有"}` : "無";
      add("QP08", "新青安", "主卡：30 年無寬限期", "首期 第 1–3 年・本息攤還；開始還本金 無", got, got === "首期 第 1–3 年・本息攤還；開始還本金 無");
    }
    {
      const { d } = per(30, 5);
      const got = d ? `首期 ${d.first.label}・${d.first.payment}；開始還本金 ${d.firstAmort.label}・${d.firstAmort.rate.toFixed(3)}%・${d.firstAmort.payment}` : "無";
      const exp = "首期 第 1–3 年・17750；開始還本金 第 6 年・2.150%・51743";
      add("QP09", "新青安", "主卡：30 年寬限 5 年（第 4、5 年補貼先變動，不可誤稱固定金額）", exp, got, got === exp);
    }
    {
      const { d } = per(2, 1);
      const maxYear = d ? Math.max(...d.periods.map(x => x.endYear)) : null;
      add("QP10", "新青安", "2 年、寬限 1 年：不得出現第 3 年", "最後一期為第 2 年", `最後一期為第 ${maxYear} 年`, maxYear === 2);
    }
    {
      const { s } = per(1, 0);
      add("QP11", "新青安", "1 年、無寬限：單年標示", "第 1 年:本息攤還:1.775:1009641", s, s === "第 1 年:本息攤還:1.775:1009641");
    }
    {
      const { r } = per(2, 2);
      add("QP12", "新青安", "貸款年限 2 年＝寬限期 2 年", "invalid，不產生月付", `${r.overall}${r.amounts ? "，有金額" : ""}`, r.overall === "invalid" && r.amounts === null);
    }
    {
      const seq = [["never", "yes"], ["had", "yes"], ["unsure", "yes"], ["never", "yes"]].map(([pl, nh]) => {
        const r = Q.evaluateQingan({ ...fx, years: 30, graceYears: 2, priorLoan: pl, noHouse: nh });
        return `${r.overall}:${r.amounts ? r.amounts.policyLoan : "無"}`;
      });
      add("QP13", "新青安", "符合 → 曾核貸 → 不確定 → 恢復", "pass:1200 → fail:無 → pending:無 → pass:1200", seq.join(" → "), seq.join(" → ") === "pass:1200 → fail:無 → pending:無 → pass:1200");
    }
    {
      const r = ev({ price: 901.00001, loan: 900 });
      add("QP14", "新青安", "金額超過 4 位小數（901.00001 萬）", "invalid（萬元最多到小數第 4 位）", r.overall, r.overall === "invalid");
    }
  }

  /* ═════════ 房地合一稅（金額以元比較） ═════════ */
  const T = loadPure("scripts/tools/property-tax.calc.js", ["computeTax", "validateTax", "fmtMoney", "bracketOf", "toYuan"]);
  const g1 = { buy: 1000, fee: 50, landGain: 30, years: 6, selfUse: true, repurchase: false, newPrice: null };
  const tx = (id, desc, over, expYuan) => {
    const r = T.computeTax({ ...g1, ...over });
    const got = r ? Math.round(r.final) : null;
    add(id, "房地合一稅", desc, `${expYuan.toLocaleString()} 元（顯示 ${T.fmtMoney(expYuan)}）`,
      r ? `${got.toLocaleString()} 元（顯示 ${T.fmtMoney(r.final)}）` : "null", got === expYuan && T.fmtMoney(r.final) === T.fmtMoney(expYuan));
  };
  tx("TAX01", "自住 6 年，賣 1,479 萬", { sell: 1479 }, 0);
  tx("TAX02", "自住 6 年，賣 1,480 萬", { sell: 1480 }, 0);
  tx("TAX03", "自住 6 年，賣 1,480.01 萬", { sell: 1480.01 }, 10);
  tx("TAX04", "自住 6 年，賣 1,480.04 萬", { sell: 1480.04 }, 40);
  tx("TAX05", "自住 6 年，賣 1,480.05 萬", { sell: 1480.05 }, 50);
  tx("TAX06", "自住 6 年，賣 1,480.1 萬", { sell: 1480.1 }, 100);
  tx("TAX07", "自住 6 年，賣 1,481 萬", { sell: 1481 }, 1000);
  tx("TAX08", "自住 6 年，賣 1,490 萬", { sell: 1490 }, 10000);
  tx("TAX09", "自住 6 年，賣 1,500 萬", { sell: 1500 }, 20000);
  const g2 = { sell: 1420, buy: 1000, fee: 0, landGain: 0, selfUse: false, repurchase: false };
  [["TAX10", 1.9, 1890000], ["TAX11", 2, 1890000], ["TAX12", 2.1, 1470000], ["TAX13", 5, 1470000], ["TAX14", 5.1, 840000],
   ["TAX15", 5.9, 840000], ["TAX16", 6, 840000], ["TAX17", 10, 840000], ["TAX18", 10.1, 630000]]
    .forEach(([id, y, e]) => {
      const r = T.computeTax({ ...g2, years: y });
      add(id, "房地合一稅", `課稅所得 420 萬、持有 ${y} 年、未適用自住`, `${e.toLocaleString()} 元`, `${Math.round(r.final).toLocaleString()} 元`, Math.round(r.final) === e);
    });
  {
    const r = T.computeTax({ ...g2, years: 5.9, selfUse: true });
    add("TAX19", "房地合一稅", "持有 5.9 年勾自住、所得 420 萬", "840,000 元，自住不適用", `${Math.round(r.final).toLocaleString()} 元，selfUseOk=${r.selfUseOk}`, Math.round(r.final) === 840000 && r.selfUseOk === false);
  }
  {
    const r = T.computeTax({ ...g2, years: 6, selfUse: true });
    add("TAX20", "房地合一稅", "持有 6 年、符合自住、所得 420 萬", "20,000 元", `${Math.round(r.final).toLocaleString()} 元`, Math.round(r.final) === 20000);
  }
  const vbase = { sell: 1500, buy: 1000, fee: 50, landGain: 30, years: 3, repurchase: false, newPrice: "" };
  const vt = (id, desc, over, expectErr) => {
    const v = T.validateTax({ ...vbase, ...over });
    add(id, "房地合一稅", desc, expectErr ? "停止試算（有錯誤訊息）" : "可試算", v.errors.length ? `停止：${v.errors.join("／")}` : "可試算",
      expectErr ? v.errors.length > 0 : v.errors.length === 0);
    return v;
  };
  { const v = vt("TAX21", "持有年數空白", { years: "" }, true);
    results[results.length - 1].note = `yearsValid=${v.yearsValid}（畫面以此決定不顯示「未滿 6 年」）`;
    if (v.yearsValid !== false) results[results.length - 1].status = "FAIL"; }
  vt("TAX22", "持有年數負數", { years: -1 }, true);
  { const a = T.validateTax({ ...vbase, sell: "" }), b = T.validateTax({ ...vbase, sell: 0 }), c = T.validateTax({ ...vbase, sell: -1 });
    add("TAX23", "房地合一稅", "賣出價空白／0／負數", "三者皆停止", `${a.errors.length > 0}/${b.errors.length > 0}/${c.errors.length > 0}`, a.errors.length && b.errors.length && c.errors.length ? true : false); }
  { const a = T.validateTax({ ...vbase, buy: "" }), b = T.validateTax({ ...vbase, buy: -1 });
    add("TAX24", "房地合一稅", "取得成本空白／負數", "皆停止", `${a.errors.length > 0}/${b.errors.length > 0}`, a.errors.length > 0 && b.errors.length > 0); }
  { const a = T.validateTax({ ...vbase, fee: "" }), b = T.validateTax({ ...vbase, fee: -50 });
    add("TAX25", "房地合一稅", "必要費用空白／−50", "皆停止", `${a.errors.length > 0}/${b.errors.length > 0}`, a.errors.length > 0 && b.errors.length > 0); }
  { const v = T.validateTax({ ...vbase, fee: 0 }); const r = T.computeTax({ sell: 1500, buy: 1000, fee: 0, landGain: 30, years: 3 });
    add("TAX26", "房地合一稅", "必要費用 0", "可試算，1,645,000 元", `${v.errors.length ? "停止" : "可試算"}，${Math.round(r.final).toLocaleString()} 元`, v.errors.length === 0 && Math.round(r.final) === 1645000); }
  { const a = T.validateTax({ ...vbase, landGain: "" }), b = T.validateTax({ ...vbase, landGain: -1 });
    add("TAX27", "房地合一稅", "土地漲價總數額空白／負數", "皆停止", `${a.errors.length > 0}/${b.errors.length > 0}`, a.errors.length > 0 && b.errors.length > 0); }
  { const r = T.computeTax({ sell: 1080, buy: 1000, fee: 50, landGain: 30, years: 3 });
    add("TAX28", "房地合一稅", "課稅所得 0", "無應納稅額（0 元）", `income=${r.income}，final=${r.final}，loss=${r.loss}`, r.income === 0 && r.final === 0 && r.loss); }
  { const r = T.computeTax({ sell: 900, buy: 1000, fee: 50, landGain: 30, years: 3 });
    add("TAX29", "房地合一稅", "課稅所得負數", "交易損失 1,800,000 元，稅額 0", `income=${r.income}，final=${r.final}`, r.income === -1800000 && r.final === 0 && T.fmtMoney(-r.income) === "180 萬元"); }
  { const r = T.computeTax({ sell: 1500, buy: 1000, fee: 0, landGain: 30, years: 6, selfUse: true, repurchase: true, newPrice: null });
    add("TAX30", "房地合一稅", "勾重購但新屋價留白（原稅額 7 萬）", "保留原稅額 70,000 元、不退稅", `tax=${r.tax}，refund=${r.refund}，final=${r.final}`, r.tax === 70000 && r.refund === 0 && r.final === 70000); }
  { const r = T.computeTax({ sell: 1500, buy: 1000, fee: 0, landGain: 30, years: 6, selfUse: true, repurchase: true, newPrice: 900 });
    add("TAX31", "房地合一稅", "原售 1,500 萬、原稅額 7 萬、重購 900 萬", "退稅 42,000、實際負擔 28,000 元", `refund=${Math.round(r.refund)}，final=${Math.round(r.final)}`, Math.round(r.refund) === 42000 && Math.round(r.final) === 28000); }
  { const r = T.computeTax({ sell: 1500, buy: 1000, fee: 0, landGain: 30, years: 6, selfUse: true, repurchase: true, newPrice: 1500 });
    add("TAX32", "房地合一稅", "重購價 = 原售價", "全額退稅 70,000、負擔 0", `refund=${r.refund}，final=${r.final}`, r.refund === 70000 && r.final === 0); }
  { const r = T.computeTax({ sell: 1500, buy: 1000, fee: 0, landGain: 30, years: 6, selfUse: true, repurchase: true, newPrice: 2000 });
    add("TAX33", "房地合一稅", "重購價 > 原售價", "退稅不超過原稅額 70,000", `refund=${r.refund}，final=${r.final}`, r.refund === 70000 && r.final === 0); }
  { const r = T.computeTax({ sell: 1480.04, buy: 1000, fee: 50, landGain: 30, years: 6, selfUse: true, repurchase: true, newPrice: 1480.04 });
    add("TAX34", "房地合一稅", "原稅額 40 元、全額重購", "退稅 40、負擔 0 元", `tax=${Math.round(r.tax)}，refund=${Math.round(r.refund)}，final=${Math.round(r.final)}`, Math.round(r.tax) === 40 && Math.round(r.refund) === 40 && r.final === 0); }
  [[0, "0 元"], [10, "10 元"], [40, "40 元"], [100, "100 元"], [1000, "1,000 元"], [9999, "9,999 元"], [10000, "1 萬元"],
   [12345, "1.2345 萬元"], [1470000, "147 萬元"], [-0, "0 元"], [0.4, "0 元"], [9.6, "10 元"]].forEach(([v, e], i) =>
    add(`FMT${String(i + 1).padStart(2, "0")}`, "金額格式", `fmtMoney(${Object.is(v, -0) ? "-0" : v})`, e, T.fmtMoney(v), T.fmtMoney(v) === e));

  /* ═════════ 一般房貸 ═════════ */
  const M = loadPure("scripts/tools/mortgage.calc.js", ["calc", "validateMortgage"]);
  const mb = { price: 1200, ratio: 80, years: 30, rate: 2.3, graceYears: 0, income: "" };
  const mc = over => M.calc({ ...mb, ...over });
  const mv = over => M.validateMortgage({ ...mb, ...over });
  const R0 = mc({}), R1 = mc({ graceYears: 1 }), R3 = mc({ graceYears: 3 });
  add("MT01", "一般房貸", "無寬限", "每月 36,941 元", Math.round(R0.payment), Math.round(R0.payment) === 36941);
  add("MT02", "一般房貸", "無寬限", "利息總額 3,698,733 元", Math.round(R0.totalInterest), Math.round(R0.totalInterest) === 3698733);
  add("MT03", "一般房貸", "無寬限", "本息合計 13,298,733 元", Math.round(R0.totalPaid), Math.round(R0.totalPaid) === 13298733);
  add("MT04", "一般房貸", "寬限 1 年", "前期 18,400、後期 37,827", `${Math.round(R1.gracePayment)}/${Math.round(R1.payment)}`, Math.round(R1.gracePayment) === 18400 && Math.round(R1.payment) === 37827);
  add("MT05", "一般房貸", "寬限 3 年", "前期 18,400、後期 39,803", `${Math.round(R3.gracePayment)}/${Math.round(R3.payment)}`, Math.round(R3.gracePayment) === 18400 && Math.round(R3.payment) === 39803);
  add("MT06", "一般房貸", "寬限 3 年", "利息總額 3,958,655", Math.round(R3.totalInterest), Math.round(R3.totalInterest) === 3958655);
  add("MT07", "一般房貸", "寬限 3 年", "本息合計 13,558,655", Math.round(R3.totalPaid), Math.round(R3.totalPaid) === 13558655);
  { const seq = [0, 1, 3, 0].map(g => Math.round(mc({ graceYears: g }).payment));
    add("MT08", "一般房貸", "寬限 0→1→3→0", "36941,37827,39803,36941", seq.join(","), seq.join(",") === "36941,37827,39803,36941"); }
  { const r = mc({ rate: 0 }); add("MT09", "一般房貸", "利率 0%", "月付 26,667、利息 0", `${Math.round(r.payment)}/${Math.round(r.totalInterest)}`, Math.round(r.payment) === 26667 && Math.round(r.totalInterest) === 0); }
  { const b = (R0.payment / (10 * 10000) * 100).toFixed(1); add("MT10", "一般房貸", "家庭月收入 10 萬", "負擔比 36.9%", `${b}%`, b === "36.9"); }
  const stop = (id, desc, over) => {
    const v = mv(over), r = mc(over);
    add(id, "一般房貸", desc, "停止試算（有錯誤、calc 回傳 null）", `errors=${v.errors.length}，calc=${r === null ? "null" : "有值"}`, v.errors.length > 0 && r === null);
  };
  stop("MT11", "年限 0.01 年", { years: 0.01 });
  stop("MT12", "年限 0.1 年", { years: 0.1 });
  stop("MT13", "年限 3.01 年、寬限 3 年", { years: 3.01, graceYears: 3 });
  stop("MT14", "年限 30.01 年", { years: 30.01 });
  stop("MT15", "年限 30.5 年", { years: 30.5 });
  stop("MT16", "年限 0 年", { years: 0 });
  { const v = mv({ years: "" }); add("MT17", "一般房貸", "年限留白", "停止試算", `errors=${v.errors.length}`, v.errors.length > 0); }
  stop("MT18", "寬限期 = 年限", { years: 30, graceYears: 30 });
  stop("MT19", "寬限期 > 年限", { years: 30, graceYears: 31 });
  stop("MT20", "寬限期 1.5 年", { graceYears: 1.5 });
  stop("MT21", "年利率 −1%", { rate: -1 });
  { const a = mv({ price: 0 }), b = mv({ price: "" }); add("MT22", "一般房貸", "總價 0／留白", "皆停止", `${a.errors.length > 0}/${b.errors.length > 0}`, a.errors.length > 0 && b.errors.length > 0); }
  { const v = mv({ income: -1 }); add("MT23", "一般房貸", "家庭月收入 −1", "月付照算、負擔比停止並提示", `errors=${v.errors.length}，incomeError=${!!v.incomeError}`, v.errors.length === 0 && !!v.incomeError); }
  { const v = mv({ income: "" }); add("MT24", "一般房貸", "家庭月收入留白", "月付照算、不顯示負擔比、無錯誤", `errors=${v.errors.length}，incomeError=${!!v.incomeError}`, v.errors.length === 0 && !v.incomeError); }
  { const r = mc({ years: 1 }); add("MT25", "一般房貸", "1 年、無寬限", "12 期", `總期數 ${r.totalMonths}、攤還 ${r.amortMonths}`, r.totalMonths === 12 && r.amortMonths === 12); }
  { const a = mc({}), b = mc({ years: 0.01 }), c = mc({}); add("MT26", "一般房貸", "有效 → 無效 → 有效", "有值 → null → 同值", `${!!a} → ${b === null ? "null" : "有值"} → ${!!c}`, !!a && b === null && c.payment === a.payment); }
  /* 共通數學驗證 */
  let inv = 0;
  for (const [y, g, rt] of [[30, 0, 2.3], [30, 3, 2.3], [1, 0, 2.3], [40, 5, 3.1], [20, 0, 0], [10, 9, 0.0000001], [2, 1, 12]]) {
    const r = mc({ years: y, graceYears: g, rate: rt });
    const ok = r && r.totalPaid >= r.P - 1e-6 && r.totalInterest >= -1e-6 && Math.abs(r.totalPaid - (r.P + r.totalInterest)) < 1e-6
      && r.payment <= r.totalPaid && r.totalMonths === r.graceMonths + r.amortMonths && r.amortMonths > 0
      && [r.payment, r.totalPaid, r.totalInterest, r.gracePayment].every(Number.isFinite);
    if (!ok) inv++;
    add(`MATH-${y}y-${g}g-${rt}%`, "數學驗證", `年限 ${y}、寬限 ${g}、利率 ${rt}%`, "本息≥本金、利息≥0、本息＝本金＋利息、單期≤總額、期數一致、皆為有限數",
      r ? `月付 ${Math.round(r.payment)}、本息 ${Math.round(r.totalPaid)}、期數 ${r.graceMonths}+${r.amortMonths}=${r.totalMonths}` : "null", !!ok);
  }

  /* ═════════ 輸入精度（2026/12/22 新增，編號 PREC） ═════════ */
  {
    const v1 = T.validateTax({ sell: 1480.04, buy: 1000, fee: 50, landGain: 30, years: 6, repurchase: false, newPrice: "" });
    add("PREC01", "房地合一稅", "售價 1,480.04 萬（4 位小數以內）", "無錯誤", v1.errors.join("／") || "無錯誤", v1.errors.length === 0);
    const v2 = T.validateTax({ sell: 1480.00005, buy: 1000, fee: 50, landGain: 30, years: 6, repurchase: false, newPrice: "" });
    add("PREC02", "房地合一稅", "售價 1,480.00005 萬（超過 4 位小數）", "停止試算", v2.errors.length ? "停止試算" : "未停止", v2.errors.length > 0);
    const v3 = T.validateTax({ sell: 1500, buy: 1000, fee: 50, landGain: 30, years: 5.9, repurchase: false, newPrice: "" });
    add("PREC03", "房地合一稅", "持有 5.9 年（任意小數）", "無錯誤", v3.errors.join("／") || "無錯誤", v3.errors.length === 0);
    const m1 = M.validateMortgage({ ...mb, price: 1200.00001 });
    add("PREC04", "一般房貸", "總價 1,200.00001 萬", "停止試算", m1.errors.length ? "停止試算" : "未停止", m1.errors.length > 0);
    const m2 = M.validateMortgage({ ...mb, rate: 2.275 });
    add("PREC05", "一般房貸", "利率 2.275%（不受步距限制）", "無錯誤", m2.errors.join("／") || "無錯誤", m2.errors.length === 0);
  }

  /* ═════════ 央行文章「多貸一成」與月付差額 ═════════ */
  const { setArticleStats, fillStats } = await import(new URL("./build-articles.js", import.meta.url).href);
  setArticleStats({ areas: [
    { key: "美術館特區", medianTotal: 1870 }, { key: "農十六特區", medianTotal: 1273 },
    { key: "瑞豐", medianTotal: 1434 }, { key: "中都", medianTotal: 1581 }] });
  [["美術館", "187", "7,389"], ["農十六", "127.3", "5,030"], ["瑞豐", "143.4", "5,666"], ["中都", "158.1", "6,247"]].forEach(([k, gap, pay], i) => {
    const g = fillStats(`{{${k}成數差額}}`), p = fillStats(`{{${k}月付差額}}`);
    add(`CBC0${i + 1}`, "央行文章", `${k}（2026/12/18 固定測試資料）`, `多貸一成 ${gap} 萬、每月增加 ${pay} 元`, `${g} 萬、${p} 元`, g === gap && p === pay);
  });

  return results;
}

/* ---------- CLI ---------- */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = await runCalculatorTests();
  const fail = results.filter(r => r.status !== "PASS");
  for (const r of results) console.log(`${r.status === "PASS" ? "✓" : "✗"} ${r.id}　${r.input}　預期：${r.expected}　實際：${r.actual}${r.note ? "　（" + r.note + "）" : ""}`);
  console.log(`\n單元測試：${results.length} 項，通過 ${results.length - fail.length}，失敗 ${fail.length}`);
  const j = process.argv.indexOf("--json");
  if (j > 0 && process.argv[j + 1]) writeFileSync(process.argv[j + 1], JSON.stringify(results, null, 2));
  process.exit(fail.length ? 1 : 0);
}
