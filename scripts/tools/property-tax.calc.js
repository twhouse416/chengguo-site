
const { useState, useMemo } = React;

const BRAND = {
  officialSite: "https://store.twhg.com.tw/TE80",
  phone: "07-9766977",
  phoneHref: "tel:079766977",
};

/* @pure-begin ─────────────────────────────────────────────
   這一段只有純計算，沒有 React。scripts/test-calculators.mjs 會把它取出來直接跑固定案例。 */

/* 房地合一稅 2.0 稅率級距（境內居住者個人）
   upTo 是該級距的持有年數上限；超過上限就落到下一級。
   資料來源：財政部南區國稅局「輕鬆看懂房地合一稅 2.0」。 */
const BRACKETS = [
  { key: "u2",   label: "2 年以內",         rate: 45, upTo: 2 },
  { key: "2to5", label: "超過 2 年未逾 5 年",  rate: 35, upTo: 5 },
  { key: "5to10",label: "超過 5 年未逾 10 年", rate: 20, upTo: 10 },
  { key: "o10",  label: "超過 10 年",        rate: 15, upTo: Infinity },
];

/* 持有年數 → 級距。「2 年以內」含滿 2 年，所以用 <= 判斷。 */
function bracketOf(years) {
  return BRACKETS.find(b => years <= b.upTo) || BRACKETS[BRACKETS.length - 1];
}

const SELF_USE_EXEMPT_YUAN = 4000000; // 自住免稅額 400 萬元（以元計）
const SELF_USE_RATE = 10;             // 自住超額部分稅率

/* 2026/12/18 第二輪：原本全程以「萬元」計算、顯示時只留兩位小數（＝百元），
   課稅所得 400.01 萬時稅額是 0.001 萬（10 元），畫面卻顯示 0。
   現在輸入的萬元先換成整數元，計算全程用元，只在最後顯示時才四捨五入到元。
   輸入欄最多到 0.0001 萬（1 元），四捨五入換成整數元不會損失精度，也避開 0.1+0.2 這類浮點尾差。 */
const toYuan = wan => Math.round(wan * 10000);

/* 金額顯示：未滿 1 萬元顯示到「元」，1 萬元以上顯示萬元（最多 4 位小數，等於精確到元）。
   任何大於 0 的金額都不會被顯示成 0。負數用全形減號；−0 一律顯示 0。 */
function fmtMoneyParts(yuan) {
  if (typeof yuan !== "number" || !Number.isFinite(yuan)) return ["—", ""];
  let v = Math.round(yuan);
  if (Object.is(v, -0)) v = 0;
  const neg = v < 0, a = Math.abs(v);
  const sign = neg ? "−" : "";
  if (a < 10000) return [sign + a.toLocaleString("zh-TW"), "元"];
  return [sign + (a / 10000).toLocaleString("zh-TW", { maximumFractionDigits: 4 }), "萬元"];
}
const fmtMoney = yuan => fmtMoneyParts(yuan).join(" ");

/* 持有年數等非金額數字 */
const fmtNum = n => (Math.round(n * 100) / 100).toLocaleString("zh-TW");

/* 試算本體。輸入是萬元與年，回傳全部以元計（不取整）。
   這裡不做輸入檢查（由 validateTax 負責），但數字不合理時回傳 null，避免呼叫端拿到矛盾結果。 */
function computeTax({ sell, buy, fee, landGain, years, selfUse, repurchase, newPrice }) {
  const ok = [sell, buy, fee, landGain, years].every(v => typeof v === "number" && Number.isFinite(v));
  if (!ok || sell <= 0 || buy < 0 || fee < 0 || landGain < 0 || years < 0) return null;
  const S = toYuan(sell), B = toYuan(buy), F = toYuan(fee), LG = toYuan(landGain);
  const income = S - B - F - LG;                         // 課稅所得（元）
  const selfUseOk = !!selfUse && years >= 6;
  const bracket = bracketOf(years);
  if (income <= 0) {
    return { income, taxable: 0, rate: 0, tax: 0, refund: 0, ratio: 0, final: 0, loss: true, selfUseOk, bracket };
  }
  let taxable, rate;
  if (selfUseOk) { taxable = Math.max(0, income - SELF_USE_EXEMPT_YUAN); rate = SELF_USE_RATE; }
  else { taxable = income; rate = bracket.rate; }
  const tax = taxable * rate / 100;
  const NP = typeof newPrice === "number" && Number.isFinite(newPrice) && newPrice > 0 ? toYuan(newPrice) : null;
  const ratio = repurchase && NP ? Math.min(1, NP / S) : 0;
  const refund = tax * ratio;
  return { income, taxable, rate, tax, refund, ratio, final: Math.max(0, tax - refund), loss: false, selfUseOk, bracket };
}
/* 輸入檢查：空白、負數、非數字一律擋下，並且分清楚「填 0」和「沒填」。
   回傳的 yearsValid 讓畫面先確認持有年數有效，才去判斷「未滿 6 年」。 */
const parseNum = v => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v))) ? null : Number(v);
function validateTax({ sell, buy, fee, landGain, years, repurchase, newPrice }) {
  const S = parseNum(sell), B = parseNum(buy), F = parseNum(fee), LG = parseNum(landGain), YR = parseNum(years), NP = parseNum(newPrice);
  const errors = [];
  if (S === null || S <= 0) errors.push("賣出成交總價：請輸入大於 0 的金額。");
  if (B === null || B < 0) errors.push("當初取得成本：必填，不得為負數。");
  if (F === null || F < 0) errors.push("必要費用：不得為負數；確實沒有費用請填 0。");
  if (LG === null || LG < 0) errors.push("土地漲價總數額：不得為負數；沒有可減除的金額請填 0。");
  if (YR === null || YR < 0) errors.push("持有年數：請輸入 0 以上的數字（可填小數，例如 2.5 年）。");
  /* 萬元欄位最多到小數第 4 位（＝1 元）；輸入框的 step 也是 0.0001，原生檢查與這裡一致 */
  const tooPrecise = v => v !== null && Math.abs(v * 10000 - Math.round(v * 10000)) > 1e-6;
  if ([S, B, F, LG].some(tooPrecise) || (repurchase && tooPrecise(NP))) errors.push("金額以萬元填寫，最多到小數第 4 位（即 1 元）。");
  return { errors, S, B, F, LG, YR, NP, yearsValid: YR !== null && YR >= 0,
           repurchaseOk: !!repurchase && NP !== null && NP > 0 };
}
/* @pure-end ─────────────────────────────────────────────── */

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block font-mono text-[12px] tracking-wider text-inkFaint mb-2">{label}</span>
      {children}
      {hint && <span className="block text-[13px] text-inkFaint mt-1.5 leading-relaxed">{hint}</span>}
    </label>
  );
}

/* step：萬元金額 0.0001（＝1 元）、持有年數 any（可填任意小數）。與 validateTax 的明確驗證一致，不靠關閉原生驗證掩蓋錯誤。 */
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

function Row({ label, value, strong, note }) {
  return (
    <div className="flex items-baseline justify-between py-3 border-b border-line last:border-0 gap-4">
      <div>
        <span className={`text-[15px] ${strong ? "text-ink font-medium" : "text-inkSoft"}`}>{label}</span>
        {note && <span className="block text-[13px] text-inkFaint mt-0.5 leading-relaxed">{note}</span>}
      </div>
      <span className={`font-mono shrink-0 ${strong ? "text-[19px] font-semibold" : "text-[17px]"}`}>{value}</span>
    </div>
  );
}

function Calculator() {

  const [sell, setSell] = useState(1500);
  const [buy, setBuy] = useState(1000);
  const [fee, setFee] = useState(50);
  const [landGain, setLandGain] = useState(30);
  const [years, setYears] = useState(3);

  const [selfUse, setSelfUse] = useState(false);
  const [repurchase, setRepurchase] = useState(false);
  const [newPrice, setNewPrice] = useState(1200);

  /* 輸入檢查在 validateTax()（上方純計算區）。原本空白會被當成 0、負數照算——
     必要費用填 −50 會把稅額算成 182 萬，持有年數清空會被當成 0 年算出 189 萬。 */
  const vt = validateTax({ sell, buy, fee, landGain, years, repurchase, newPrice });
  const { errors, S, B, F, LG, YR, NP, repurchaseOk } = vt;
  const inputOk = errors.length === 0;
  const yrs = YR ?? 0;
  const yearsValid = vt.yearsValid;   // 先確認持有年數有效，才判斷自住年限
  /* 自住優惠必須持有並居住連續滿 6 年。勾了但年數未滿時，原本仍照 400 萬免稅計算，
     等於替使用者推定符合優惠；改成不套用、改用一般稅率，並在勾選處說明原因。 */
  const selfUseOk = selfUse && yrs >= 6;
  const bracket = bracketOf(yrs);
  const holding = bracket.key;

  /* 計算集中在 computeTax()（上方純計算區），全部以元計 */
  const r = useMemo(() => {
    if (!inputOk) return { income: 0, taxable: 0, rate: 0, tax: 0, refund: 0, final: 0, loss: false, invalid: true };
    return computeTax({ sell: S, buy: B, fee: F, landGain: LG, years: YR, selfUse, repurchase: repurchaseOk, newPrice: NP });
  }, [inputOk, S, B, F, LG, YR, selfUse, repurchaseOk, NP]);
  /* 下一個級距還差幾個月、少繳多少。用來提醒級距邊界。 */
  const next = useMemo(() => {
    if (!inputOk || selfUseOk || bracket.upTo === Infinity) return null;
    const i = BRACKETS.indexOf(bracket);
    const nb = BRACKETS[i + 1];
    const gapYears = bracket.upTo - yrs;
    if (gapYears < 0 || gapYears > 1.5) return null;   // 離邊界太遠就不提醒
    /* 級距是「超過」才跨，所以剛好滿 N 年時剩的不是幾個月，而是「再過一天」。
       寫成「再持有 1 個月」會誤導，這種情況分開講。 */
    const months = gapYears <= 0 ? 0 : Math.max(1, Math.ceil(gapYears * 12));
    const saving = r.loss ? 0 : r.income * (bracket.rate - nb.rate) / 100;
    return { months, at: bracket.upTo, rate: nb.rate, saving };
  }, [inputOk, selfUseOk, bracket, yrs, r]);

  return (
    <>
<div className="mt-10 grid lg:grid-cols-5 gap-8">
          {/* 輸入 */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-surface border border-line rounded-sm p-7 space-y-6">
              <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase">基本資料</div>

              <Field label="賣出成交總價">
                <NumInput value={sell} onChange={setSell} suffix="萬" step="0.0001" />
              </Field>

              <Field label="當初取得成本" hint={B === 0 ? "你填了 0，請確認是否正確（繼承、受贈的取得成本另有認定方式）" : "買入總價，含契稅、代書費等取得時支出"}>
                <NumInput value={buy} onChange={setBuy} suffix="萬" step="0.0001" />
              </Field>

              <Field label="必要費用" hint="仲介費、廣告費、清潔搬運費、印花稅、代書費、規費等，須有憑證；沒有請填 0">
                <NumInput value={fee} onChange={setFee} suffix="萬" step="0.0001" />
              </Field>

              <Field label="依法可減除的土地漲價總數額" hint="請填寫計算房地合一稅時依法可減除的土地漲價總數額。此金額與實際繳納的土地增值稅稅額不同，若申報土地移轉現值高於公告土地現值，應另行確認可減除上限。">
                <NumInput value={landGain} onChange={setLandGain} suffix="萬" step="0.0001" />
              </Field>

              <Field label="持有年數" hint="從取得日至出售日計算，可輸入小數年進行概算；級距最終以實際取得及交易日期認定。一般受贈取得的房地，原則上自受贈移轉登記日起算。繼承或配偶贈與等特殊情況，請先確認依法適用的持有期間。">
                <NumInput value={years} onChange={setYears} suffix="年" step="any" />
              </Field>

              {YR !== null && YR >= 0 && <div className="bg-paper border border-line rounded-sm px-4 py-3">
                <span className="font-mono text-[12px] text-inkFaint">持有 {fmtNum(yrs)} 年　落在</span>
                <span className="block text-[15px] mt-1">
                  {bracket.label}　<strong className="font-semibold text-orangeDeep">稅率 {bracket.rate}%</strong>
                </span>
                {next && (
                  <span className="block text-[13px] text-inkSoft mt-2 leading-relaxed">
                    {next.months === 0
                      ? <>級距是「超過」才跨，<strong className="font-semibold text-ink">只要持有超過 {fmtNum(next.at)} 年</strong>就降到 {next.rate}%</>
                      : <>再持有 <strong className="font-semibold text-ink">{next.months} 個月</strong>（超過 {fmtNum(next.at)} 年）就降到 {next.rate}%</>}
                    {next.saving > 0 && <>，以目前的課稅所得估算，稅額少 <strong className="font-semibold text-orangeDeep">{fmtMoney(next.saving)}</strong></>}。
                  </span>
                )}
              </div>}
            </div>

            <div className="bg-surface border border-line rounded-sm p-7 space-y-5">
              <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase">優惠適用</div>

              <label className="flex gap-3 items-start cursor-pointer">
                <input type="checkbox" checked={selfUse} onChange={e => setSelfUse(e.target.checked)} className="mt-0.5" />
                <span>
                  <span className="block text-[15px] leading-snug">符合自住房地優惠
                    {selfUse && yearsValid && yrs < 6 &&
                      <span className="block font-mono text-[12px] text-fail mt-1">持有年數未滿 6 年，不符合自住優惠，試算已改用一般稅率</span>}
                  </span>
                  <span className="block text-[13px] text-inkFaint mt-1 leading-relaxed">
                    本人、配偶或未成年子女設有戶籍、持有並居住於該房屋連續滿 6 年；交易前 6 年內無出租、供營業或執行業務使用；
                    且本人與配偶及未成年子女交易前 6 年內未曾適用此優惠。三項要同時符合，勾選代表你自行確認，本工具無法替你判定。
                  </span>
                </span>
              </label>

              <label className="flex gap-3 items-start cursor-pointer">
                <input type="checkbox" checked={repurchase} onChange={e => setRepurchase(e.target.checked)} className="mt-0.5" />
                <span>
                  <span className="block text-[15px] leading-snug">申請重購退稅</span>
                  <span className="block text-[13px] text-inkFaint mt-1 leading-relaxed">
                    先買後賣或先賣後買皆可，兩案移轉登記間隔須在 2 年內，新舊屋都須符合自住規定。
                  </span>
                </span>
              </label>

              {repurchase && (
                <Field label="重購房屋總價" hint={repurchaseOk ? "新屋價格大於等於舊屋售價可全額退稅，否則按比例退還" : "請填大於 0 的重購房屋總價；填好之前不計算退稅"}>
                  <NumInput value={newPrice} onChange={setNewPrice} suffix="萬" step="0.0001" />
                </Field>
              )}
            </div>
          </div>

          {/* 結果 */}
          <div className="lg:col-span-3 space-y-6">
            {!inputOk ? (
              <div role="alert" className="bg-surface border border-fail/40 rounded-sm p-7 text-[16px] text-inkSoft leading-[1.9]">
                <p className="font-bold text-ink">輸入資料有誤，暫不試算：</p>
                <ul className="mt-2 space-y-1">{errors.map(e => <li key={e}>・ {e}</li>)}</ul>
                <p className="mt-3 text-[14px]">改正後會立即重新計算，其他欄位不受影響。</p>
              </div>
            ) : r.loss ? (
              <div className="bg-surface border border-line rounded-sm p-7">
                <div className="display text-[22px] mb-3">本次交易無應納稅額</div>
                <p className="text-[15px] text-inkSoft leading-[1.9]">
                  {r.income < 0
                    ? `交易損失 ${fmtMoney(-r.income)}（課稅所得為負），不需繳納房地合一稅。`
                    : "課稅所得為 0，未產生所得，因此不需繳納房地合一稅。"}
                </p>
                <p className="text-[15px] text-orangeDeep leading-[1.9] mt-4 pt-4 border-t border-line">
                  即使賠錢賣，仍須在所有權移轉登記日次日起 30 日內完成申報。
                  未申報會被處 3,000 元至 3 萬元罰鍰。
                </p>
              </div>
            ) : (
              <>
                <div className="bg-surface border border-line rounded-sm p-7">
                  <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-1">
                    {r.refund > 0 ? "重購退稅後實際負擔" : "應納稅額"}
                  </div>
                  <div className="font-mono text-[40px] font-semibold text-orangeDeep leading-none">
                    {fmtMoneyParts(r.final)[0]}
                    <span className="text-[15px] font-normal text-inkSoft ml-2">{fmtMoneyParts(r.final)[1]}</span>
                  </div>
                  <div className="font-mono text-[13px] text-inkSoft mt-2">
                    適用稅率 {r.rate}%
                    {selfUseOk && "・自住優惠"}
                  </div>
                  {selfUseOk && r.tax === 0 && (
                    <p className="text-[14px] text-inkSoft leading-[1.85] mt-3">
                      符合自住優惠，課稅所得在 400 萬元以內，免稅（仍須在期限內申報）。
                    </p>
                  )}
                  {repurchase && !repurchaseOk && (
                    <p className="text-[14px] text-ink leading-[1.85] mt-3 bg-tint px-4 py-2.5 rounded-sm">
                      已勾選重購退稅，但還沒填重購房屋總價，以上稅額尚未計入退稅。
                    </p>
                  )}
                </div>

                <div className="bg-surface border border-line rounded-sm p-7">
                  <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-4">計算過程</div>
                  <Row label="賣出成交總價" value={fmtMoney(toYuan(S))} />
                  <Row label="減：取得成本" value={`− ${fmtMoney(toYuan(B))}`} />
                  <Row label="減：必要費用" value={`− ${fmtMoney(toYuan(F))}`} />
                  <Row label="減：依法可減除的土地漲價總數額" value={`− ${fmtMoney(toYuan(LG))}`} />
                  <Row label="課稅所得" value={fmtMoney(r.income)} strong />

                  {selfUseOk && (
                    <Row label="減：自住免稅額" value={`− ${fmtMoney(Math.min(r.income, SELF_USE_EXEMPT_YUAN))}`}
                      note="自住房地優惠，課稅所得 400 萬元以下免稅" />
                  )}

                  <Row label="課稅基礎" value={fmtMoney(r.taxable)} />
                  <Row label={`乘：適用稅率 ${r.rate}%`} value={fmtMoney(r.tax)} strong
                    note={selfUseOk ? "超過免稅額部分適用 10% 優惠稅率" : `持有${bracket.label}`} />

                  {r.refund > 0 && (
                    <>
                      <Row label="減：重購退稅"
                        value={`− ${fmtMoney(r.refund)}`}
                        note={`退還比例 ${(r.ratio * 100).toFixed(1)}%（重購 ${fmtMoney(toYuan(NP))} ÷ 出售 ${fmtMoney(toYuan(S))}）`} />
                      <Row label="實際負擔" value={fmtMoney(r.final)} strong />
                    </>
                  )}
                </div>

                {/* 情境比較：四種稅率一次並列，自住優惠也放進來比 */}
                {(
                  <div className="bg-surface border border-line rounded-sm p-7">
                    <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-1">
                      不同持有期間比較
                    </div>
                    <p className="text-[14px] text-inkSoft leading-[1.8] mb-5">
                      同樣的課稅所得 {fmtMoney(r.income)}，四個級距的稅額差距如下。
                      目前的持有年數落在<strong className="font-medium text-ink">{bracket.label}</strong>。
                    </p>
                    <table className="w-full text-[15px]">
                      <thead>
                        <tr className="font-mono text-[12px] tracking-wider text-inkFaint border-b border-line">
                          <th className="text-left pb-2 font-normal">持有期間</th>
                          <th className="text-right pb-2 font-normal">稅率</th>
                          <th className="text-right pb-2 font-normal">應納稅額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {BRACKETS.map(b => (
                          <tr key={b.key}
                            className={`border-b border-line last:border-0 ${!selfUseOk && b.key === holding ? "bg-tint" : ""}`}>
                            <td className="py-3">
                              {b.label}
                              {!selfUseOk && b.key === holding &&
                                <span className="font-mono text-[12px] text-orangeDeep ml-2">← 你的情況</span>}
                            </td>
                            <td className="py-3 text-right font-mono text-inkSoft">{b.rate}%</td>
                            <td className="py-3 text-right font-mono">{fmtMoney(r.income * b.rate / 100)}</td>
                          </tr>
                        ))}
                        <tr className={`border-t-2 border-ink ${selfUseOk ? "bg-tint" : ""}`}>
                          <td className="py-3">
                            符合全部自住優惠條件
                            {selfUseOk && <span className="font-mono text-[12px] text-orangeDeep ml-2">← 你的情況</span>}
                          </td>
                          <td className="py-3 text-right font-mono text-inkSoft">10%</td>
                          <td className="py-3 text-right font-mono text-pass">
                            {fmtMoney(Math.max(0, r.income - SELF_USE_EXEMPT_YUAN) * SELF_USE_RATE / 100)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="bg-paper border border-line rounded-sm p-7">
                  <div className="display text-[19px] mb-2">賣價填多少才接近行情？</div>
                  <p className="text-[15px] text-inkSoft leading-[1.9]">
                    試算的結果完全取決於你填的賣出價。與其猜，不如直接看同社區最近實際成交多少——
                    本站收錄高雄四大生活圈的社區逐筆成交紀錄，日期、坪數、樓層、格局、車位都列出來。
                  </p>
                  <p className="mt-5 font-mono text-[13px] leading-[2.2]">
                    <a href="../../communities/" className="text-orangeDeep hover:underline mr-4">社區成交行情總覽 →</a>
                    <a href="../../areas/art-museum/" className="text-orangeDeep hover:underline mr-4">美術館特區 →</a>
                    <a href="../../areas/nong16/" className="text-orangeDeep hover:underline mr-4">農十六特區 →</a>
                    <a href="../../areas/ruifeng-arena/" className="text-orangeDeep hover:underline mr-4">瑞豐・巨蛋 →</a>
                    <a href="../../areas/zhongdu/" className="text-orangeDeep hover:underline">中都重劃區 →</a>
                  </p>
                </div>

                {repurchase && (
                  <div className="bg-surface border border-orange/30 rounded-sm p-7">
                    <div className="text-[15px] font-medium mb-2">重購退稅的閉鎖期</div>
                    <p className="text-[15px] text-inkSoft leading-[1.9]">
                      申請重購退稅後，新屋在 5 年內不得改作出租、營業等其他用途，也不得再移轉。
                      違反時國稅局會追繳已退還的稅款。換屋前請把這 5 年一起考慮進去。
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("calc")).render(<Calculator />);
