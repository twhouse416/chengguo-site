
const { useState, useMemo } = React;

const BRAND = {
  officialSite: "https://store.twhg.com.tw/TE80",
  phone: "07-9766977",
  phoneHref: "tel:079766977",
};

const fmtWan = n => (Math.round(n * 10) / 10).toLocaleString("zh-TW");
const fmtMoney = n => Math.round(n).toLocaleString("zh-TW");

/* @pure-begin ─────────────────────────────────────────────
   這一段只有純計算，沒有 React。scripts/test-calculators.mjs 會把它取出來直接跑固定案例，
   請不要在這段裡使用 React 或畫面元件。 */

const isNum = v => typeof v === "number" && Number.isFinite(v);

/* 輸入檢查（2026/12/18 第二輪）：
   原本貸款年限只檢查「大於 0」，填 0.01 年時總期數只有 0.12 期，算出單月應繳 961 萬、
   比本息合計還高；填 3.01 年配 3 年寬限期也一樣。改成整數年制，和新青安工具一致。
   家庭月收入是選填：填錯只停掉負擔比，不擋月付試算。 */
function validateMortgage({ price, ratio, years, rate, graceYears, income }) {
  const errors = [];
  if (!isNum(price) || price <= 0) errors.push("房屋總價請填大於 0 的數字。");
  if (!isNum(ratio) || ratio < 10 || ratio > 90) errors.push("貸款成數請在 10% 至 90% 之間。");
  const yearsOk = isNum(years) && Number.isInteger(years) && years > 0;
  if (!yearsOk) errors.push("貸款年限請填寫大於0的整數年，例如20年、30年或40年。");
  const g = graceYears === "" ? 0 : graceYears;
  if (!isNum(g) || !Number.isInteger(g) || g < 0 || (yearsOk && g >= years))
    errors.push("寬限期請填寫0以上的整數年，且必須短於貸款年限，才能保留償還本金的期間。");
  if (!isNum(rate)) errors.push("年利率請填寫數字（可以填 0）。");
  else if (rate < 0) errors.push("年利率不得為負數，請重新確認貸款利率。");
  const tooPrecise = v => isNum(v) && Math.abs(v * 10000 - Math.round(v * 10000)) > 1e-6;
  if (tooPrecise(price)) errors.push("房屋總價以萬元填寫，最多到小數第 4 位（即 1 元）。");
  let incomeError = null;
  if (income !== "" && income !== null && income !== undefined && (!isNum(income) || income <= 0))
    incomeError = "家庭月收入請填寫大於0的金額，如不需要計算房貸負擔比，可將此欄留白。";
  else if (tooPrecise(income)) incomeError = "家庭月收入以萬元填寫，最多到小數第 4 位（即 1 元）。";
  return { errors, incomeError, graceYears: isNum(g) ? g : 0 };
}

/* 本息平均攤還，支援寬限期（寬限期內只繳息）。
   金額以元計算，回傳值不取整，畫面顯示時才四捨五入。
   計算前自己再檢查一次：不合規則就回傳 null，不讓呼叫端拿到矛盾的數字。 */
function calc({ price, ratio, years, rate, graceYears }) {
  if (!isNum(price) || price <= 0 || !isNum(ratio) || ratio <= 0) return null;
  if (!isNum(years) || !Number.isInteger(years) || years <= 0) return null;
  if (!isNum(graceYears) || !Number.isInteger(graceYears) || graceYears < 0 || graceYears >= years) return null;
  if (!isNum(rate) || rate < 0) return null;

  const loanWan = price * (ratio / 100);          // 貸款金額（萬）
  const P = loanWan * 10000;                       // 本金（元）
  const i = rate / 100 / 12;                       // 月利率
  const n = years * 12;                            // 總期數
  const g = graceYears * 12;                       // 寬限期數
  const m = n - g;                                 // 攤還期數（必為正整數）

  const gracePayment = P * i;                      // 寬限期月付（只繳息）
  /* 分母 1 − (1+i)^−m 改用 expm1／log1p 計算：利率極小時 (1+i)^−m 非常接近 1，
     直接相減會失去精度（測過 1e-7% 時本息合計比本金少 1 元）。利率為 0 時改用 P ÷ m。 */
  const payment = i === 0 ? P / m : (P * i) / -Math.expm1(-m * Math.log1p(i));

  const totalPaid = gracePayment * g + payment * m;
  const totalInterest = totalPaid - P;

  return {
    loanWan,
    downWan: price - loanWan,
    P,
    gracePayment,
    payment,
    graceMonths: g,
    amortMonths: m,
    totalMonths: n,
    totalPaid,
    totalInterest,
  };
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

/* step：年限、寬限期維持 1（整數年，0.01、30.5、1.5 由原生與 validateMortgage 同時擋下）；
   萬元金額 0.0001（＝1 元）；利率 any。 */
function NumInput({ value, onChange, suffix, step = 1, min = 0, describedBy, invalid }) {
  return (
    <div className={`flex items-center border rounded-sm bg-surface focus-within:border-orange ${invalid ? "border-orangeDeep" : "border-line"}`}>
      <input
        type="number" inputMode="decimal" step={step} min={min}
        aria-describedby={describedBy} aria-invalid={invalid ? "true" : undefined}
        className="w-full px-4 py-3 text-[17px] font-mono bg-transparent outline-none"
        value={value}
        onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
      {suffix && <span className="px-4 text-[14px] text-inkFaint shrink-0">{suffix}</span>}
    </div>
  );
}

function Calculator() {

  const [price, setPrice] = useState(1200);
  const [ratio, setRatio] = useState(80);
  const [years, setYears] = useState(30);
  const [rate, setRate] = useState(2.3);
  const [graceYears, setGraceYears] = useState(0);
  const [income, setIncome] = useState("");

  /* 輸入檢查集中在 validateMortgage()（上方純計算區），畫面只負責顯示 */
  const v = validateMortgage({ price, ratio, years, rate, graceYears, income });
  const errors = v.errors;
  const g0 = v.graceYears;
  const ok = errors.length === 0;
  const graceOn = isNum(g0) && g0 > 0;
  const r = useMemo(() => ok ? calc({ price, ratio, years, rate, graceYears: g0 }) : null, [price, ratio, years, rate, g0, ok]);

  const burden = r && !v.incomeError && isNum(income) && income > 0 ? (r.payment / (income * 10000)) * 100 : null;
  return (
    <>
<div className="mt-8 grid lg:grid-cols-5 gap-8">
          {/* 輸入 */}
          <div className="lg:col-span-2 bg-surface border border-line rounded-sm p-7 space-y-6 h-fit">
            <Field label="房屋總價" hint="以萬元為單位">
              <NumInput value={price} onChange={setPrice} suffix="萬" step="0.0001" />
            </Field>

            {/* 高價住宅提醒。
                這個工具只收總價、沒有收銀行鑑價與縣市，所以不可以替使用者「判定」是不是高價住宅——
                央行的認定是「鑑價或買賣金額任一達到門檻」，成交價沒到、鑑價到了一樣算。
                但也不能不分金額一律講「接近門檻」：輸入 8,000 萬還說接近，等於沒講。
                所以依輸入金額分四級，用字從「接近」到「已達全臺各地門檻」逐級加重，
                每一級都明說工具不會自動套用 4 成上限、試算金額可能超過法規允許。
                門檻數字見 scripts/lib/cbc-policy.js，稽核會比對這裡有沒有跟著改。 */}
            {price >= 4500 && (() => {
              const t = price >= 8000
                ? { head: "總價已達全臺各地的高價住宅金額門檻。",
                    body: "臺北市 8,000 萬元、新北市 7,000 萬元、其他地區（含高雄市）5,000 萬元，這個金額在哪一個縣市都已達門檻。" }
                : price >= 7000
                ? { head: "總價已達新北市與其他地區（含高雄市）的高價住宅門檻。",
                    body: "新北市的門檻是 7,000 萬元、其他地區（含高雄市）是 5,000 萬元；臺北市為 8,000 萬元，尚未達到。" }
                : price >= 5000
                ? { head: "總價已達其他地區（含高雄市）的高價住宅門檻。",
                    body: "其他地區（含高雄市）的門檻是 5,000 萬元；新北市 7,000 萬元、臺北市 8,000 萬元，尚未達到。" }
                : { head: "總價接近高價住宅門檻。",
                    body: "其他地區（含高雄市）的門檻是 5,000 萬元，再往上就會適用。" };
              return (
                <div className="text-[13px] leading-[1.9] text-inkSoft border-l-2 border-orange pl-4">
                  <strong className="font-bold text-ink">{t.head}</strong>
                  自 2026/12/18 起，{t.body}
                  認定是<strong className="font-bold text-ink">鑑價或買賣金額任一達到</strong>就適用，
                  不是取較低者；被認定為高價住宅者，成數上限 4 成（以鑑價與買賣金額較低者計算），
                  且不得有寬限期。
                  <br />
                  本工具沒有縣市與銀行鑑價欄位，無法判定你的物件是否屬於高價住宅，
                  <strong className="font-bold text-ink">上面的試算也不會自動套用 4 成上限，
                  算出來的貸款金額可能超過法規允許的額度</strong>，請向承貸銀行確認鑑價結果與適用條件。
                </div>
              );
            })()}

            <Field label={`貸款成數　${ratio}%`} hint={r ? `貸款 ${fmtWan(r.loanWan)} 萬・自備 ${fmtWan(r.downWan)} 萬` : null}>
              <input type="range" min="10" max="90" step="1" value={ratio}
                aria-describedby="ratio-note"
                onChange={e => setRatio(Number(e.target.value))} className="w-full mt-1" />
            </Field>
            <p id="ratio-note" className="-mt-3 text-[13px] leading-[1.8] text-inkSoft">
              預設成數僅供試算，非保證核貸成數。實際貸款金額依銀行鑑價、個人條件及相關規定核定。
            </p>

            <Field label="貸款年限" hint="請填整數年">
              <NumInput value={years} onChange={setYears} suffix="年" min={1} invalid={!ok && errors.some(e => e.startsWith("貸款年限"))} />
            </Field>

            <Field label="年利率" hint="預設 2.3% 僅供試算，實際以銀行核貸為準">
              <NumInput value={rate} onChange={setRate} suffix="%" step="any" />
            </Field>

            <Field label="寬限期" hint="寬限期內只繳利息，不還本金">
              <NumInput value={graceYears} onChange={setGraceYears} suffix="年" min={0}
                describedBy="grace-alert" invalid={!ok && errors.some(e => e.startsWith("寬限期"))} />
            </Field>

            {/* 寬限期申貸資格提醒。
                容器一直存在、內容隨輸入切換，螢幕閱讀器才會在出現時唸出來（aria-live）；
                不用彈出視窗，也不只靠顏色——標題有「注意」字樣。
                只在寬限期大於 0 時出現，改回 0 就消失，不會重複產生。 */}
            <div id="grace-alert" role="status" aria-live="polite" className={graceOn ? "" : "!mt-0"}>
              {graceOn && (
                <div className="bg-tint border-l-4 border-orange rounded-sm px-4 py-3.5 text-[14px] leading-[1.85] text-ink">
                  <p className="font-bold text-orangeDeep">注意｜寬限期申貸資格提醒</p>
                  <p className="mt-1.5">
                    本試算為假設還款情境，<strong className="font-bold">不代表銀行已核准寬限期</strong>。
                  </p>
                  <p className="mt-1.5">
                    依央行規定，部分購屋貸款不得有寬限期，包括一般自然人第 2 戶購屋貸款、
                    名下已有房屋者的第 1 戶購屋貸款、第 3 戶以上、公司法人與高價住宅。
                    原 18 個月換屋協處措施對新申請案件的適用情形尚待確認，實際資格請向承貸銀行確認。
                  </p>
                </div>
              )}
            </div>

            <Field label="家庭月收入（選填）" hint="填了才會顯示負擔比">
              <NumInput value={income} onChange={setIncome} suffix="萬" step="0.0001" invalid={!!v.incomeError} />
            </Field>
            {v.incomeError && (
              <p role="alert" className="-mt-3 text-[13px] leading-[1.8] text-fail">{v.incomeError}</p>
            )}
          </div>

          {/* 結果 */}
          <div className="lg:col-span-3 space-y-6">
            {!ok && (
              <div role="alert" className="bg-surface border border-line rounded-sm p-7 text-[16px] text-inkSoft leading-[1.9]">
                <p className="font-bold text-ink">還不能試算，請修正：</p>
                <ul className="mt-2 space-y-1">
                  {errors.map(e => <li key={e}>・ {e}</li>)}
                </ul>
              </div>
            )}

            {ok && r && (
              <>
                <div className="bg-surface border border-line rounded-sm p-7">
                  {r.graceMonths > 0 && (
                    <div className="mb-6 pb-6 border-b border-line">
                      <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-1">
                        寬限期月付（前 {g0} 年，只繳息・假設銀行核准）
                      </div>
                      <div className="font-mono text-[32px] font-semibold leading-none">
                        {fmtMoney(r.gracePayment)}
                        <span className="text-[14px] font-normal text-inkSoft ml-2">元 / 月</span>
                      </div>
                    </div>
                  )}

                  <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-1">
                    {r.graceMonths > 0 ? `寬限期後月付（第 ${g0 + 1} 年起）` : "每月應繳"}
                  </div>
                  <div className="font-mono text-[40px] font-semibold text-orangeDeep leading-none">
                    {fmtMoney(r.payment)}
                    <span className="text-[15px] font-normal text-inkSoft ml-2">元 / 月</span>
                  </div>

                  {burden !== null && (
                    <div className="mt-6 pt-6 border-t border-line">
                      <div className="flex items-baseline justify-between mb-2">
                        <span className="font-mono text-[12px] tracking-wider text-inkFaint">佔家庭月收入</span>
                        <span className="font-mono text-[20px] font-semibold">{burden.toFixed(1)}%</span>
                      </div>
                      <div className="h-[6px] bg-line rounded-sm overflow-hidden">
                        <div className="h-full bg-orange"
                          style={{ width: `${Math.min(burden, 100)}%` }} />
                      </div>
                      <p className="text-[14px] text-inkSoft leading-[1.8] mt-3">
                        {burden <= 30
                          ? "負擔比偏低，除了月付之外還有餘裕應付裝潢、稅費與突發支出。"
                          : burden <= 40
                          ? "負擔比落在常見範圍。記得把管理費、房屋稅、地價稅與修繕費一起算進生活開支。"
                          : "負擔比偏高，建議重新檢視總價或成數，並預留至少半年生活準備金再進場。"}
                      </p>
                    </div>
                  )}
                </div>

                <div className="bg-surface border border-line rounded-sm p-7">
                  <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep uppercase mb-5">Summary</div>
                  <dl className="divide-y divide-line">
                    {[
                      ["貸款金額", `${fmtWan(r.loanWan)} 萬元`],
                      ["自備款", `${fmtWan(r.downWan)} 萬元`],
                      ["利息總額", `${fmtMoney(r.totalInterest)} 元`],
                      ["本息合計", `${fmtMoney(r.totalPaid)} 元`],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-baseline justify-between py-3">
                        <dt className="text-[15px] text-inkSoft">{k}</dt>
                        <dd className="font-mono text-[17px]">{v}</dd>
                      </div>
                    ))}
                  </dl>

                  <div className="mt-6">
                    <div className="font-mono text-[12px] tracking-wider text-inkFaint mb-2">本金與利息比例</div>
                    <div className="flex h-[10px] rounded-sm overflow-hidden">
                      <div className="bg-ink" style={{ width: `${(r.P / r.totalPaid) * 100}%` }} />
                      <div className="bg-orange" style={{ width: `${(r.totalInterest / r.totalPaid) * 100}%` }} />
                    </div>
                    <div className="flex justify-between font-mono text-[12px] text-inkSoft mt-2">
                      <span>本金 {((r.P / r.totalPaid) * 100).toFixed(0)}%</span>
                      <span className="text-orangeDeep">利息 {((r.totalInterest / r.totalPaid) * 100).toFixed(0)}%</span>
                    </div>
                  </div>

                  {r.graceMonths > 0 && (
                    <p className="text-[14px] text-inkSoft leading-[1.85] mt-6 pt-6 border-t border-line">
                      寬限期讓前期壓力變小，但本金沒有減少，寬限期結束後月付會跳升，
                      而且整段期間付出的利息會比不用寬限期更多。用之前先確認寬限期滿後的月付負擔得起。
                      <br />
                      <strong className="font-bold text-ink">以上寬限期數字是假設情境</strong>，
                      第 2 戶、名下已有房屋者等多種購屋貸款依規定不得有寬限期，
                      能不能用請先向承貸銀行確認（說明見<a href="#grace-alert" className="text-orangeDeep underline underline-offset-2">寬限期欄位下方的提醒</a>）。
                    </p>
                  )}
                </div>

                {/* 換屋與第 2 戶貸款提醒：放在試算結果旁，讀者看完數字就看得到限制。 */}
                <div className="bg-surface border border-line rounded-sm p-7 text-[14px] leading-[1.9] text-inkSoft">
                  <div className="font-mono text-[12px] tracking-[0.18em] text-orangeDeep mb-3">換屋與第 2 戶貸款提醒</div>
                  <p>
                    自 2026 年 12 月 18 日起，央行取消一般自然人第 2 戶購屋貸款的成數上限，
                    <strong className="font-bold text-ink">但仍維持不得有寬限期</strong>的規定；成數上限取消也不代表銀行一定核貸較高成數。
                  </p>
                  <p className="mt-2">
                    原 18 個月實質換屋協處措施對新申請案件的適用情形尚待確認，
                    <strong className="font-bold text-ink">本工具不會自動認定你符合任何例外</strong>。
                    已簽署換屋切結書者，應向原承貸銀行確認契約履約內容及期限。
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("calc")).render(<Calculator />);
