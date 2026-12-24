
const { useState, useMemo } = React;

const BRAND = {
  officialSite: "https://store.twhg.com.tw/TE80",
  phone: "07-9766977",
  phoneHref: "tel:079766977",
};

/* @pure-begin ─────────────────────────────────────────────
   這一段只有純計算，沒有 React。scripts/test-calculators.mjs 會把它取出來直接跑固定案例。 */
/* 房屋總價上限（萬元），依購屋所在縣市三級制 */
const PRICE_CAPS = [
  { name: "臺北市", cap: 3500 },
  { name: "新北市", cap: 2500 },
  { name: "新竹縣", cap: 2500 },
  { name: "新竹市", cap: 2500 },
  { name: "高雄市", cap: 2000 },
  { name: "其他縣市", cap: 2000 },
];

/* 家庭狀況對應的貸款額度上限（萬元） */
const QUOTAS = [
  { key: "single", label: "一般家庭", quota: 1000, note: "未符合下列婚育條件" },
  { key: "newly",  label: "申請日前2年內完成結婚登記", quota: 1200, note: "申請日前 2 年內完成結婚登記" },
  { key: "child",  label: "育有未成年子女或符合孕有胎兒資格", quota: 1500, note: "育有未成年子女，含本人或配偶孕有胎兒" },
];

const fmt = n => Math.round(n).toLocaleString("zh-TW");
/* 萬元顯示：最多 4 位小數（＝精確到元），避免 720.8 被進位成 721、或小額被顯示成 0 */
const fmtW = n => (Math.round(n * 10000) / 10000).toLocaleString("zh-TW", { maximumFractionDigits: 4 });

/* 3+3 利息補貼退場：前3年補貼2碼，滿3年後每年減半碼，第7年起回復原利率 */
function rateForYear(year, baseRate) {
  if (year <= 3) return baseRate - 0.5;
  if (year === 4) return baseRate - 0.375;
  if (year === 5) return baseRate - 0.25;
  if (year === 6) return baseRate - 0.125;
  return baseRate;
}

/* 逐月模擬：利率變動時，以當時餘額與剩餘期數重算月付 */
function simulate({ loanWan, years, graceYears, baseRate }) {
  const P = loanWan * 10000;
  const n = years * 12;
  const g = Math.min(graceYears * 12, n - 1);

  let balance = P;
  let payment = 0;
  let prevRate = null;
  let totalInterest = 0;
  const phases = [];

  for (let m = 0; m < n; m++) {
    const year = Math.floor(m / 12) + 1;
    const rate = rateForYear(year, baseRate);
    const i = rate / 100 / 12;
    const inGrace = m < g;

    if (rate !== prevRate || m === g) {
      if (inGrace) {
        payment = balance * i;
      } else {
        const rem = n - m;
        payment = i === 0 ? balance / rem : (balance * i) / (1 - Math.pow(1 + i, -rem));
      }
      phases.push({ startYear: year, startMonth: m, rate, payment, grace: inGrace });
      prevRate = rate;
    }

    const interest = balance * i;
    totalInterest += interest;
    if (!inGrace) balance -= payment - interest;
  }

  /* 只合併「利率、繳款方式、月付」三者都相同的相鄰階段；利率不同就一定分開列，避免跨利率段誤稱固定金額 */
  const merged = phases.filter((p, idx) =>
    idx === 0 || p.rate !== phases[idx - 1].rate || p.grace !== phases[idx - 1].grace || Math.round(p.payment) !== Math.round(phases[idx - 1].payment)
  );

  return { P, totalInterest, totalPaid: P + totalInterest, phases: merged, n };
}

/* 2026/12/22：月付期別一律由 simulate() 的逐月明細產生（唯一數據來源），不再寫死「前 3 年」。
   每一段標出實際起訖年、繳款方式（寬限期只繳息／本息攤還）、年利率與月付（四捨五入到元）。
   summary.first      ＝ 第一段（主卡顯示）
   summary.firstAmort ＝ 第一段是寬限期時，第一個開始償還本金的期間；沒有寬限期或沒有下一期就是 null */
function describePeriods(sim, years) {
  if (!sim || !sim.phases || !sim.phases.length) return null;
  const periods = sim.phases.map((p, i) => {
    const next = sim.phases[i + 1];
    const startYear = p.startYear;
    const endYear = next ? next.startYear - 1 : years;
    return {
      startYear, endYear,
      label: endYear > startYear ? `第 ${startYear}–${endYear} 年` : `第 ${startYear} 年`,
      type: p.grace ? "grace" : "amort",
      typeLabel: p.grace ? "寬限期只繳息" : "本息攤還",
      rate: Math.round(p.rate * 1000) / 1000,
      payment: Math.round(p.payment),
    };
  });
  const first = periods[0];
  const firstAmort = first.type === "grace" ? (periods.find(x => x.type === "amort") || null) : null;
  return { periods, first, firstAmort };
}

/* ──────────────────────────────────────────────────────────────
   2026/12/18 依財政部國庫署「青安3.0問答集」（https://www.nta.gov.tw/singlehtml/109）重寫資格與額度判斷。
   修正前的問題：
     ・貸款金額只取「希望貸款、家庭額度、房屋總價」的最小值，沒有 8 成上限 → 900 萬的房子可以貸 900 萬、自備 0 元
     ・寬限期、年限、總價沒有驗證 → 寬限期 6 年、總價 0 元都顯示「初步符合資格」
     ・「無自有住宅」「未曾申請過青安」預設打勾 → 沒回答也被當成符合；而且規定看的是「核貸」不是「申請」
     ・總價門檻只看成交價 → 問答第 10 題是「鑑價或買賣總價，二者取孰高」
   兩個用途不同的金額，刻意分開算：
     ・資格門檻（第 10 題）：成交價與鑑價取「較高者」
     ・可貸金額的保守估算：成交價與鑑價取「較低者」× 8 成。問答第 11 題只說實際成數視擔保品與房屋狀況而定，
       沒有規定 8 成的計算基礎，所以這裡明講是「工具的保守試算假設」，不是法定公式。
   ────────────────────────────────────────────────────────────── */
const MAX_LTV = 0.8;          // 問答第 14 題：本項貸款最高成數 8 成
const MAX_YEARS = 40;         // 問答第 4 題：貸款年限最長 40 年，含寬限期
const MAX_GRACE = 5;          // 問答第 4、15 題：寬限期最長 5 年
const INCOME_CAP = 200;       // 問答第 9 題：本人年所得總額逾 200 萬元不得申辦（萬元）

const provided = v => v !== null && v !== undefined && String(v).trim() !== "";
/* 萬元欄位最多到小數第 4 位（＝1 元）。畫面上的輸入框 step 也是 0.0001，兩邊規則一致。 */
const tooPrecise = v => v !== null && Math.abs(v * 10000 - Math.round(v * 10000)) > 1e-6;
const PRECISION_MSG = "金額以萬元填寫，最多到小數第 4 位（即 1 元）。";
const num = v => (provided(v) && Number.isFinite(Number(v)) ? Number(v) : null);


/* 資格與可貸金額的判斷（2026/12/18 第二輪改為純函式，畫面與測試共用同一份）。
   狀態五種，優先順序：invalid（輸入錯誤）→ fail（已知明確不符合）→ missing（資料未完成）→ pending（待銀行確認）→ pass。
   「已知不符合」排在「未完成」之前：已經確定不符合的案件，不會因為別的欄位沒填而被說成「暫時符合」。
   只有 pass 才算出個人化的可貸金額、自備款與月付；其他狀態一律回傳 null，畫面上也就沒有任何舊數字可以殘留。 */
function evaluateQingan(inp) {
  const { age, income, city, price, appraisal, family, noHouse, priorLoan, loan, years, graceYears, baseRate } = inp;
  const cap = PRICE_CAPS.find(c => c.name === city)?.cap ?? 2000;
  const quota = QUOTAS.find(q => q.key === family)?.quota ?? 1000;
  const A = num(age), Y = num(years), G = num(graceYears), P = num(price), L = num(loan), R = num(baseRate);
  const I = num(income), AP = num(appraisal);

  /* 1. 輸入檢查 */
  const errors = [];
  if (A === null || A <= 0 || !Number.isInteger(A)) errors.push("請輸入有效的申貸年齡（整數歲）。");
  if (P === null || P <= 0) errors.push("請輸入大於 0 的房屋總價。");
  if (provided(appraisal) && (AP === null || AP <= 0)) errors.push("銀行鑑價為選填；有填的話請輸入大於 0 的金額。");
  if (provided(income) && (I === null || I < 0)) errors.push("本人年所得不得為負數。");
  if (L === null || L <= 0) errors.push("請輸入有效的貸款金額。");
  if (Y === null || !Number.isInteger(Y) || Y <= 0 || Y > MAX_YEARS)
    errors.push(`新青安貸款最長 ${MAX_YEARS} 年，且申貸年齡加貸款年限不得超過 80，請輸入 1 至 ${MAX_YEARS} 的整數年。`);
  if (G === null || !Number.isInteger(G) || G < 0 || G > MAX_GRACE)
    errors.push(`新青安貸款寬限期最長 ${MAX_GRACE} 年，請重新輸入（0 至 ${MAX_GRACE} 的整數年）。`);
  else if (Y !== null && G >= Y) errors.push("寬限期必須短於貸款年限。");
  if (R === null || R < 0.5 || R > 10) errors.push("補貼期滿後利率請輸入 0.5% 至 10% 之間（補貼 2 碼後利率不得為負）。");
  if ([P, AP, L, I].some(tooPrecise)) errors.push(PRECISION_MSG);
  const inputOk = errors.length === 0;

  /* 2. 資格檢核 */
  const hasAppraisal = AP !== null && AP > 0;
  const eligibilityPrice = P === null ? null : (hasAppraisal ? Math.max(P, AP) : P);   // 第 10 題：取孰高
  const items = [
    { key: "age", status: A === null ? "missing" : (A >= 18 && A < 50 ? "pass" : "fail"),
      label: `申貸年齡 ${A ?? "—"} 歲`, detail: "成年以上、申貸時未滿 50 歲（以申請日年齡為準）",
      reason: A !== null && A >= 50 ? "申貸時年齡已達50歲。" : "申貸年齡未達成年。" },
    { key: "ageTerm", status: A === null || Y === null ? "missing" : (A + Y <= 80 ? "pass" : "fail"),
      label: "年齡加貸款年限", detail: A !== null && Y !== null ? `年齡 ${A} ＋ 年限 ${Y} ＝ ${A + Y}，不得超過 80` : "不得超過 80",
      reason: "申貸年齡與貸款年限合計超過80年。" },
    { key: "income", status: !provided(income) || I === null || I < 0 ? "missing" : (I <= INCOME_CAP ? "pass" : "fail"),
      label: provided(income) ? `本人年所得 ${income} 萬` : "本人年所得（尚未填寫）",
      detail: "看借款人本人的年所得總額，不是夫妻合計；逾 200 萬元不得申辦，由銀行查調國稅局所得資料認定",
      reason: "本人年所得總額超過200萬元。" },
    { key: "price", status: eligibilityPrice === null ? "missing" : (eligibilityPrice <= cap ? "pass" : "fail"),
      label: hasAppraisal ? `買賣總價 ${P} 萬、鑑價 ${AP} 萬，取較高者 ${eligibilityPrice} 萬` : `房屋總價 ${P ?? "—"} 萬`,
      detail: hasAppraisal
        ? `${city}門檻 ${cap.toLocaleString()} 萬元，依規定以鑑價與買賣總價「較高者」判斷`
        : `${city}門檻 ${cap.toLocaleString()} 萬元。目前僅依買賣總價初步判斷，銀行鑑價若高於門檻，仍可能不符合申貸資格`,
      reason: `房屋買賣總價或銀行鑑價超過適用地區門檻（${city} ${cap.toLocaleString()} 萬元）。` },
    { key: "noHouse", status: { yes: "pass", no: "fail", unsure: "pending", "": "missing" }[noHouse || ""],
      label: "本人、配偶及未成年子女名下皆無自有住宅",
      detail: "看的是申請時名下有沒有房，以前買過房、現在已經沒有的人仍有機會。離婚者依規定確認本人及戶籍內具有監護權的未成年子女",
      reason: "依適用的住宅持有查核範圍，名下已有自有住宅。" },
    { key: "priorLoan", status: { never: "pass", had: "fail", unsure: "pending", "": "missing" }[priorLoan || ""],
      label: "未曾獲貸青安或農安貸款",
      detail: "規定看的是「核貸」：2023/8/1 以後經銀行核貸青安貸款、或經農業金融機構核貸農安貸款者，不得再申辦。只申請過但沒有核貸的，不因此排除；撤案、核准未撥款等情形由承貸銀行認定",
      reason: "自2023年8月1日起，曾經銀行核貸青安貸款或經農業金融機構核貸農安貸款。" },
  ];
  const has = s => items.some(x => x.status === s);
  const overall = !inputOk ? "invalid" : has("fail") ? "fail" : has("missing") ? "missing" : has("pending") ? "pending" : "pass";
  const reasons = overall === "fail" ? items.filter(x => x.status === "fail").map(x => x.reason) : [];

  /* 3. 可貸金額：只有 pass 才算。家庭額度、8 成上限（保守以成交價與鑑價較低者估）、希望貸款金額取最小。
     萬元計算到小數第 4 位（＝元），避免 901 × 0.8 這類浮點尾差。 */
  const r4 = x => Math.round(x * 10000) / 10000;
  let amounts = null;
  if (overall === "pass") {
    const estBase = hasAppraisal ? Math.min(P, AP) : P;
    const maxByLtv = r4(estBase * MAX_LTV);
    const schemeCap = Math.min(quota, maxByLtv);                 // 新青安試算可貸上限
    const policyLoan = Math.min(L, schemeCap);                     // 新青安預估貸款金額
    amounts = {
      estBase, maxByLtv, schemeCap, policyLoan, requested: L,
      ownFunds: r4(Math.max(0, P - policyLoan)),                   // 僅使用新青安時的預估購屋自備款
      overBy: r4(Math.max(0, L - policyLoan)),                     // 超出方案額度
      capReason: quota <= maxByLtv ? `家庭額度上限 ${quota.toLocaleString()} 萬` : `最高 8 成（${estBase.toLocaleString("zh-TW")} 萬 × 80%）`,
    };
  }
  return { errors, inputOk, items, overall, reasons, amounts, cap, quota, hasAppraisal,
           values: { A, Y, G, P, L, R, I, AP }, maxYearsByAge: A === null ? 0 : Math.max(0, Math.min(MAX_YEARS, 80 - A)) };
}
/* @pure-end ─────────────────────────────────────────────── */

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block font-mono text-[12px] tracking-wider text-inkFaint mb-2">{label}</span>
      {children}
      {hint && <span className="block text-[13px] text-inkFaint mt-1.5">{hint}</span>}
    </label>
  );
}

/* step：整數欄位（年齡、年限、寬限期）用 1；萬元金額用 0.0001（＝1 元）；利率用 any。
   瀏覽器原生的 step 檢查與下方的明確驗證規則一致，不會出現「畫面能算、欄位卻標成無效」的情況。 */
function NumInput({ value, onChange, suffix, step = 1, min = 0 }) {
  return (
    <div className="flex items-center border border-line rounded-sm bg-surface focus-within:border-orange">
      <input type="number" inputMode="decimal" step={step} min={min}
        className="w-full px-4 py-3 text-[17px] font-mono bg-transparent outline-none"
        value={value}
        onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
      {suffix && <span className="px-4 text-[14px] text-inkFaint shrink-0">{suffix}</span>}
    </div>
  );
}

const STATUS = {
  pass:    { label: "通過", cls: "text-pass" },
  fail:    { label: "不符", cls: "text-fail" },
  pending: { label: "待確認", cls: "text-orangeDeep" },
  missing: { label: "未填", cls: "text-inkFaint" },
};

function Check({ status, children, detail }) {
  const s = STATUS[status];
  return (
    <li className="flex gap-3 py-3 border-b border-line last:border-0">
      <span className={`font-mono text-[13px] shrink-0 mt-0.5 w-[3.5em] ${s.cls}`}>{s.label}</span>
      <span className="flex-1">
        <span className="block text-[15px]">{children}</span>
        {detail && <span className="block text-[13px] text-inkFaint mt-1 leading-relaxed">{detail}</span>}
      </span>
    </li>
  );
}

/* 三選一：用按鈕而不是預設打勾的核取方塊，沒選就是「未回答」 */
function Choice({ legend, value, onChange, options, hint, required = false }) {
  return (
    <fieldset>
      <legend className="block text-[15px] leading-snug mb-2">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={value === v}
            onClick={() => onChange(value === v && !required ? "" : v)}
            className={`px-3.5 py-2 text-[14px] rounded-sm border transition ${value === v
              ? "border-orange bg-tint text-ink font-medium" : "border-line bg-surface text-inkSoft hover:border-orange"}`}>
            {label}
          </button>
        ))}
      </div>
      {hint && <p className="text-[13px] text-inkFaint mt-1.5 leading-relaxed">{hint}</p>}
    </fieldset>
  );
}

function Calculator() {

  const [age, setAge] = useState(35);
  const [income, setIncome] = useState(90);
  const [city, setCity] = useState("高雄市");
  const [price, setPrice] = useState(1200);
  const [appraisal, setAppraisal] = useState("");
  const [family, setFamily] = useState("single");
  const [noHouse, setNoHouse] = useState("");      // "" 未回答 / yes / no / unsure
  const [priorLoan, setPriorLoan] = useState("");  // "" 未回答 / never / had / unsure

  const [loan, setLoan] = useState(900);
  const [years, setYears] = useState(30);
  const [graceYears, setGraceYears] = useState(0);
  const [baseRate, setBaseRate] = useState(2.275);

  /* 判斷全部在 evaluateQingan()（上方純計算區）；這裡只負責顯示 */
  const ev = evaluateQingan({ age, income, city, price, appraisal, family, noHouse, priorLoan, loan, years, graceYears, baseRate });
  const { errors, inputOk, items, overall, reasons, amounts, cap, quota, hasAppraisal, maxYearsByAge } = ev;
  const { A, Y, G, P, L, R } = ev.values;
  const OVERALL = {
    invalid: { text: "輸入資料有誤", cls: "text-fail" },
    fail:    { text: "未符合新青安申貸資格", cls: "text-fail" },
    missing: { text: "尚有申貸資格資料未完成", cls: "text-inkSoft" },
    pending: { text: "部分資格仍需向承貸銀行確認", cls: "text-orangeDeep" },
    pass:    { text: "依已填資料初步符合", cls: "text-pass" },
  }[overall];

  /* 月付只在 pass 時算；其他狀態 sim 為 null，畫面上不會留下任何個人化數字 */
  const sim = useMemo(
    () => (amounts && amounts.policyLoan > 0 ? simulate({ loanWan: amounts.policyLoan, years: Y, graceYears: G, baseRate: R }) : null),
    [amounts && amounts.policyLoan, Y, G, R]
  );
  const per = sim ? describePeriods(sim, Y) : null;

  return (
    <>
{/* 資格檢核 */}
        <section className="mt-10">
          <h2 className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-4">Step 1　資格檢核</h2>
          <div className="grid lg:grid-cols-5 gap-8">
            <div className="lg:col-span-2 bg-surface border border-line rounded-sm p-7 space-y-6 h-fit">
              <Field label="申貸年齡" hint={A !== null ? `年齡＋貸款年限不得超過 80，你最長可貸 ${maxYearsByAge} 年` : "以申請日的年齡為準"}>
                <NumInput value={age} onChange={setAge} suffix="歲" />
              </Field>

              <Field label="本人年所得總額" hint="以借款人本人計算，不是夫妻合計">
                <NumInput value={income} onChange={setIncome} suffix="萬" step="0.0001" />
              </Field>

              <Field label="購屋所在縣市" hint={`總價門檻 ${cap.toLocaleString()} 萬元`}>
                <select className="w-full border border-line rounded-sm px-4 py-3 text-[17px] bg-surface"
                  value={city} onChange={e => setCity(e.target.value)}>
                  {PRICE_CAPS.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </Field>

              <Field label="房屋買賣總價">
                <NumInput value={price} onChange={setPrice} suffix="萬" step="0.0001" />
              </Field>

              <Field label="銀行鑑價金額（選填）"
                hint="還沒鑑價可以留空。資格門檻看鑑價與買賣總價的較高者；可貸金額則以較低者保守估算">
                <NumInput value={appraisal} onChange={setAppraisal} suffix="萬" step="0.0001" />
              </Field>

              {/* 家庭狀況的選項文字較長，下拉選單在手機與窄欄會被截斷，改成可換行的按鈕（必選一項、不能取消） */}
              <Choice legend="家庭狀況" value={family} onChange={setFamily} required
                options={QUOTAS.map(q => [q.key, `${q.label}（最高${q.quota.toLocaleString()}萬元）`])}
                hint={`貸款額度上限 ${quota.toLocaleString()} 萬元`} />
              {family !== "single" && (
                <p className="-mt-3 text-[13px] text-inkSoft leading-[1.8]">
                  {family === "newly"
                    ? "申請日前2年內完成結婚登記的家庭，可依規定申請最高1,200萬元的貸款額度，仍須符合最高8成貸款成數及其他申貸資格。"
                    : "育有未成年子女的家庭，包含本人或配偶孕有胎兒者，可依規定申請最高1,500萬元的貸款額度。離婚或單親者，未成年子女須與借款人同戶籍，且借款人須具有監護權。實際婚育資格由承貸銀行審認。"}
                  撥貸前婚育狀況若有變動，請重新向承貸銀行確認額度。
                </p>
              )}

              <div className="space-y-5 pt-2">
                <Choice legend="本人、配偶及未成年子女，目前名下都沒有自有住宅嗎？"
                  value={noHouse} onChange={setNoHouse}
                  options={[["yes", "都沒有"], ["no", "有人名下有"], ["unsure", "不確定"]]}
                  hint="一般申請人須確認本人、配偶及未成年子女的住宅持有情況。離婚者請依財政部規定確認本人及戶籍內具有監護權的未成年子女住宅持有情形。若有特殊情況或無法確認，請選擇「不確定」，並向承貸銀行查詢。" />
                <Choice legend="自 2023 年 8 月 1 日起，你是否曾經銀行核貸青安貸款，或經農業金融機構核貸農安貸款？"
                  value={priorLoan} onChange={setPriorLoan}
                  options={[["never", "未曾獲貸"], ["had", "曾經獲貸"], ["unsure", "不確定，需向銀行確認"]]}
                  hint="只申請過、沒有核貸的，選「未曾獲貸」。撤案、核准尚未撥款等特殊情況，請選「不確定」並向承貸銀行確認。" />
              </div>
            </div>

            <div className="lg:col-span-3">
              <div className={`border rounded-sm p-7 bg-surface ${overall === "fail" || overall === "invalid" ? "border-fail/40" : "border-line"}`}
                role="status" aria-live="polite">
                <div className="flex items-baseline gap-3 mb-5">
                  <span className={`display text-[22px] ${OVERALL.cls}`}>{OVERALL.text}</span>
                </div>
                {!inputOk ? (
                  <ul className="space-y-1.5 text-[15px] text-ink leading-[1.8]">
                    {errors.map(e => <li key={e}>・ {e}</li>)}
                  </ul>
                ) : (
                  <ul>
                    {items.map(x => <Check key={x.key} status={x.status} detail={x.detail}>{x.label}</Check>)}
                  </ul>
                )}
                {inputOk && overall === "missing" && (noHouse === "" || priorLoan === "") && (
                  <p className="text-[14px] text-ink leading-[1.85] mt-4 bg-tint px-4 py-3 rounded-sm">
                    請先確認住宅持有及過去獲貸紀錄，才能完成初步資格檢核。
                  </p>
                )}
                {inputOk && overall === "missing" && noHouse !== "" && priorLoan !== "" && (
                  <p className="text-[14px] text-ink leading-[1.85] mt-4 bg-tint px-4 py-3 rounded-sm">
                    請填寫完整資料後再進行資格檢核。
                  </p>
                )}
                <p className="text-[14px] text-inkFaint leading-[1.85] mt-5 pt-5 border-t border-line">
                  這裡只檢核方案明訂的門檻，結果不是核貸結果。實際能不能核貸、能貸多少，仍由承貸銀行依規定、鑑價、收入與信用狀況審查。
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 月付試算 */}
        <section className="mt-14">
          <h2 className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-4">Step 2　可貸金額與月付試算</h2>
          <div className="grid lg:grid-cols-5 gap-8">
            <div className="lg:col-span-2 bg-surface border border-line rounded-sm p-7 space-y-6 h-fit">
              <Field label="希望貸款金額" hint={`新青安最高 8 成，家庭額度上限 ${quota.toLocaleString()} 萬`}>
                <NumInput value={loan} onChange={setLoan} suffix="萬" step="0.0001" />
              </Field>
              <Field label="貸款年限" hint={`最長 ${MAX_YEARS} 年（含寬限期），且年齡加年限不得超過 80`}>
                <NumInput value={years} onChange={setYears} suffix="年" min={1} />
              </Field>
              <Field label="寬限期" hint={`最長 ${MAX_GRACE} 年，期內只繳息`}>
                <NumInput value={graceYears} onChange={setGraceYears} suffix="年" min={0} />
              </Field>
              <Field label="補貼期滿後利率"
                hint="一段式機動利率的原始水準。預設 2.275%＝中華郵政二年期定儲機動利率 1.72% ＋ 0.555%（2026/12/18 查核）。央行 12/18 升息半碼後，郵儲利率預期跟進調整，實際以中華郵政與承貸銀行公告為準，可自行改填">
                <NumInput value={baseRate} onChange={setBaseRate} suffix="%" step="any" />
              </Field>
            </div>

            <div className="lg:col-span-3 space-y-6">
              {!inputOk && (
                <div role="alert" className="bg-surface border border-line rounded-sm p-7 text-[16px] text-inkSoft leading-[1.9]">
                  <p className="font-bold text-ink">輸入資料有誤，暫不試算。</p>
                  <p className="mt-1">請依上方「Step 1」的說明修正，改好後會立即重新計算。</p>
                </div>
              )}

              {inputOk && overall === "fail" && (
                <div role="status" className="bg-surface border border-fail/40 rounded-sm p-7 text-[15px] text-inkSoft leading-[1.9]">
                  <p className="display text-[19px] text-ink">目前填寫的條件未符合新青安申貸資格</p>
                  <p className="mt-2">依照您目前填寫的資料，部分條件未符合新青安貸款規定，因此本工具暫不提供新青安可貸金額、自備款及優惠月付試算。</p>
                  <p className="mt-3 font-bold text-ink">未符合的項目：</p>
                  <ul className="mt-1 space-y-1">{reasons.map(x => <li key={x}>・ {x}</li>)}</ul>
                  <p className="mt-3">您仍可透過一般房貸試算工具，評估不同貸款成數、貸款年限及利率下的購屋負擔。</p>
                  <p className="mt-1">實際申貸資格及貸款條件，請以財政部最新規定及承貸銀行審核結果為準。</p>
                  <a href="../mortgage/" className="inline-flex items-center mt-4 px-5 py-2.5 text-[15px] font-medium rounded-sm bg-orange text-white hover:bg-orangeDeep transition">改用一般房貸試算</a>
                </div>
              )}

              {inputOk && overall === "missing" && (
                <div role="status" className="bg-surface border border-line rounded-sm p-7 text-[15px] text-inkSoft leading-[1.9]">
                  <p className="display text-[19px] text-ink">尚有申貸資格資料未完成</p>
                  <p className="mt-2">請先完成必要的資格檢核，才能進一步評估新青安適用額度及購屋負擔。</p>
                  <ul className="mt-2 space-y-1">{items.filter(x => x.status === "missing").map(x => <li key={x.key}>・ 尚未完成：{x.label.replace("（尚未填寫）", "")}</li>)}</ul>
                </div>
              )}

              {inputOk && overall === "pending" && (
                <div role="status" className="bg-surface border border-line rounded-sm p-7 text-[15px] text-inkSoft leading-[1.9]">
                  <p className="display text-[19px] text-ink">部分資格仍需向承貸銀行確認</p>
                  <p className="mt-2">目前尚無法確認您是否符合新青安申貸條件。請先向承貸銀行確認相關資格，再評估優惠貸款額度與購屋預算。</p>
                  <ul className="mt-2 space-y-1">{items.filter(x => x.status === "pending").map(x => <li key={x.key}>・ 待確認：{x.label}</li>)}</ul>
                </div>
              )}

              {amounts && (
                <div className="bg-surface border border-line rounded-sm p-7">
                  <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-4">可貸金額估算</div>
                  <dl className="divide-y divide-line">
                    {[
                      ["希望貸款金額", `${fmtW(amounts.requested)} 萬元`],
                      ["新青安試算可貸上限", `${fmtW(amounts.schemeCap)} 萬元`, amounts.capReason],
                      ["新青安預估貸款金額", `${fmtW(amounts.policyLoan)} 萬元`],
                      ...(amounts.overBy > 0 ? [["超出方案額度", `${fmtW(amounts.overBy)} 萬元`]] : []),
                      ["僅使用新青安時的預估購屋自備款", `${fmtW(amounts.ownFunds)} 萬元`, "房屋總價 − 新青安預估貸款金額"],
                    ].map(([k, v, note]) => (
                      <div key={k} className="flex items-baseline justify-between gap-4 py-3">
                        <dt className="text-[15px] text-inkSoft">{k}
                          {note && <span className="block text-[12px] text-inkFaint mt-0.5">{note}</span>}
                        </dt>
                        <dd className={`font-mono text-[17px] shrink-0 ${k === "超出方案額度" ? "text-fail" : ""}`}>{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {amounts.overBy > 0 && (
                    <p className="mt-4 bg-tint border-l-4 border-orange rounded-sm px-4 py-3 text-[14px] leading-[1.85] text-ink">
                      <strong className="font-bold text-orangeDeep">注意｜超額貸款提醒</strong><br />
                      您輸入的貸款金額已超過本工具依新青安方案條件估算的貸款上限。超出部分須另外準備資金，
                      或向承貸銀行確認是否有其他適用的貸款方案；超出部分不適用新青安的優惠利率。
                    </p>
                  )}
                  <p className="text-[13px] text-inkSoft leading-[1.85] mt-4">
                    新青安貸款最高成數為 8 成，實際可貸金額仍須同時考量家庭適用額度、房屋鑑價、個人收入、信用狀況及承貸銀行審核結果。
                    {hasAppraisal
                      ? "本工具以買賣總價與鑑價較低者的 8 成保守估算，這是試算假設，不是銀行必然採用的核貸公式。"
                      : "本工具在尚未取得銀行鑑價時，以房屋買賣總價進行初步估算。實際鑑價若低於買賣價格，可能需要準備更多自備款。"}
                    試算結果不包含契稅、印花稅、登記規費、代書費、仲介服務費及其他購屋支出。
                  </p>
                </div>
              )}

              {sim && per && (
                <>
                  <div className="bg-surface border border-line rounded-sm p-7" data-testid="qingan-first-payment">
                    <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-1">
                      首期月付｜{per.first.label}・{per.first.typeLabel}
                    </div>
                    <div className="font-mono text-[40px] font-semibold text-orangeDeep leading-none">
                      {fmt(per.first.payment)}
                      <span className="text-[15px] font-normal text-inkSoft ml-2">元 / 月</span>
                    </div>
                    <div className="font-mono text-[13px] text-inkSoft mt-2">
                      以新青安預估貸款 {fmtW(amounts.policyLoan)} 萬元計算・{per.first.label}年利率 {per.first.rate.toFixed(3)}%
                    </div>
                    {per.firstAmort && (
                      <div className="mt-5 pt-5 border-t border-line" data-testid="qingan-first-amort">
                        <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-1">
                          開始還本金｜{per.firstAmort.label}・本息攤還
                        </div>
                        <div className="font-mono text-[28px] font-semibold text-ink leading-none">
                          {fmt(per.firstAmort.payment)}
                          <span className="text-[14px] font-normal text-inkSoft ml-2">元 / 月</span>
                        </div>
                        <div className="font-mono text-[13px] text-inkSoft mt-2">
                          第 {per.firstAmort.startYear} 年開始還本金・年利率 {per.firstAmort.rate.toFixed(3)}%
                        </div>
                      </div>
                    )}
                    {per.periods.length > 1 && (
                      <p className="text-[13px] text-inkFaint mt-4 leading-relaxed">利率或繳款方式改變時月付會跟著調整，各期金額見下方「月付變化」。</p>
                    )}
                  </div>

                  <div className="bg-surface border border-line rounded-sm p-7">
                    <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-1">
                      月付變化
                    </div>
                    <p className="text-[14px] text-inkSoft leading-[1.8] mb-5">
                      利息補貼採「3＋3」逐年退場，補貼減少或寬限期結束時，月付會跟著調整。以下依本次輸入的貸款年限與寬限期逐段列出。
                    </p>
                    <table className="w-full text-[15px]" data-testid="qingan-periods">
                      <thead>
                        <tr className="font-mono text-[12px] tracking-wider text-inkFaint border-b border-line">
                          <th className="text-left pb-2 font-normal">期間</th>
                          <th className="text-right pb-2 font-normal">年利率</th>
                          <th className="text-right pb-2 font-normal">月付金</th>
                        </tr>
                      </thead>
                      <tbody>
                        {per.periods.map(p => (
                          <tr key={p.startYear} className="border-b border-line last:border-0">
                            <td className="py-3">
                              {p.label}
                              <span className="text-[13px] text-inkFaint ml-2">{p.type === "grace" ? "寬限期只繳息" : "本息攤還"}</span>
                            </td>
                            <td className="py-3 text-right font-mono text-inkSoft">{p.rate.toFixed(3)}%</td>
                            <td className="py-3 text-right font-mono">{fmt(p.payment)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-surface border border-line rounded-sm p-7">
                    <dl className="divide-y divide-line">
                      {[
                        ["利息總額", `${fmt(sim.totalInterest)} 元`],
                        ["本息合計", `${fmt(sim.totalPaid)} 元`],
                      ].map(([k, v]) => (
                        <div key={k} className="flex items-baseline justify-between py-3">
                          <dt className="text-[15px] text-inkSoft">{k}</dt>
                          <dd className="font-mono text-[17px]">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("calc")).render(<Calculator />);
