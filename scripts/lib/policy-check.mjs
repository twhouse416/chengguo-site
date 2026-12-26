/**
 * 澄果團隊｜政策條件檢查（CT14：依「網址＋題目」鎖定答案，再用政策條件表核對）
 * ------------------------------------------------
 * 2026/12/22 新增。原本的 CT14 只確認三個新問題的「題名」在不在頁面上，答案改錯也不會發現。
 * 現在每一題分開看兩個地方：
 *   ・畫面上的答案：找到文字「完全等於題目」的 <h3>，取它後面第一個 <p> 的內容
 *   ・結構化資料：FAQPage.mainEntity 裡 name 完全等於題目的那一題的 acceptedAnswer.text
 * 兩邊各自都要包含條件表（tests/policy-conditions.json）要求的每一個條件，而且不能出現禁止寫法。
 * 不搜尋整頁關鍵字：別的段落有寫，不能替這一題的答案過關。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const decode = s => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* 畫面答案：題目必須恰好出現在 1 個 <h3>，答案是之後第一個 <p> */
export function visibleAnswer(html, question) {
  const body = html.includes("</head>") ? html.slice(html.indexOf("</head>")) : html;
  const re = new RegExp(`<h3[^>]*>\\s*${esc(question)}\\s*</h3>`, "g");
  const hits = [...body.matchAll(re)];
  if (hits.length !== 1) return { error: hits.length ? `畫面上同一題出現 ${hits.length} 次` : "畫面上找不到這一題" };
  const rest = body.slice(hits[0].index + hits[0][0].length);
  const m = rest.match(/<p[^>]*>([\s\S]*?)<\/p>/);
  return m ? { text: decode(m[1]) } : { error: "題目後面找不到答案段落" };
}

/* 正文段落（2026/12/25b）：標題完全等於 section 的 <h2> 恰好 1 個，取到下一個 <h2> 或 </article> 為止的全部文字 */
export function visibleSection(html, heading) {
  const body = html.includes("</head>") ? html.slice(html.indexOf("</head>")) : html;
  const re = new RegExp(`<h2[^>]*>\\s*${esc(heading)}\\s*</h2>`, "g");
  const hits = [...body.matchAll(re)];
  if (hits.length !== 1) return { error: hits.length ? `正文同一個標題出現 ${hits.length} 次` : "正文找不到這個段落標題" };
  const rest = body.slice(hits[0].index + hits[0][0].length);
  const end = rest.search(/<h2[\s>]|<\/article>/);
  const text = decode((end >= 0 ? rest.slice(0, end) : rest).replace(/<\/(p|li|div)>/g, "。"));
  return text ? { text: text.replace(/。{2,}/g, "。") } : { error: "段落標題後面沒有內容" };
}

/* 結構化資料答案：FAQPage 裡 name 完全等於題目的那一題 */
export function ldAnswer(html, question) {
  const found = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    for (const n of (Array.isArray(j) ? j : j["@graph"] || [j])) {
      if (![].concat(n["@type"]).includes("FAQPage")) continue;
      for (const q of n.mainEntity || []) if (q.name === question) found.push(q.acceptedAnswer?.text || "");
    }
  }
  if (found.length !== 1) return { error: found.length ? `結構化資料同一題出現 ${found.length} 次` : "結構化資料找不到這一題" };
  return { text: found[0] };
}

export function loadPolicy(root) {
  return JSON.parse(readFileSync(path.join(root, "tests/policy-conditions.json"), "utf-8"));
}

/* 回傳逐題逐來源的結果；getHtml(page) 讓靜態檢查（讀檔）與瀏覽器檢查（渲染後的 DOM）共用同一套規則 */
/* ── 否定作用範圍判定（2026/12/25d 重寫）──────────────────────────────
   不再只看「條件前面有沒有否定詞」，而是依句子結構判斷否定詞作用在哪一段：
   1. 先把答案切成「句」（。；？！），每一句再依「子句邊界」切開：逗號、冒號，以及轉折詞（但、但是、然而、不過、而是、卻、
      仍須／仍需／仍要／仍應／仍得）。
   2. 條件之前：只有「同一個子句裡、位於條件之前或條件之中」的否定詞，才算否定這個條件。
      例：「申請人不必先找房仲確認，但一般申請人仍須確認……均無自有住宅」→「不必」在前一個子句、而且有「但」轉折，不影響。
      例：「一般申請人無須確認……均無自有住宅」→ 同一子句、在條件之前，條件被否定。
   3. 條件之後（同一句的後續子句）：
      ・回指＋否定必要性（這／此／上述／前述／以上／該……並非／不是……必要／條件／資格）→ 自相矛盾，條件不成立。
        例：「……均無自有住宅，這並非必要條件」。
      ・否定詞明確作用在別的對象（另外、其他、已成年子女、父母、房仲、代書、車位、訂金……）→ 合法說明，不影響。
        例：「……均無自有住宅，不必另外確認已成年子女名下房產」。
      ・其他「否定詞＋確認／查核／條件／資格／必要」而對象不明 → 不判定通過，列為「需人工確認」並附片段（仍算未通過）。
   4. 整個答案的相反敘述（forbidden，含另一句寫「上述無房條件不是申請資格」）：命中即失敗；
      但同一句裡同時有明確反駁用語（錯誤、不正確、有誤、誤解、迷思、謠言、不實……）時，視為反駁錯誤說法，不算矛盾。
   支援範圍：上述句型。檢查器不是通用的中文理解系統；無法歸類的否定一律列「需人工確認」，不會當成通過。
   ───────────────────────────────────────────────────────────────── */
const BOUNDARY = /[，,：:]|但是|但|然而|不過|而是|卻|仍(?=須|需|要|應|得)/gu;
const lastBoundary = s => { let i = -1; for (const m of s.matchAll(BOUNDARY)) i = m.index + m[0].length; return i; };
const clausesOf = s => s.split(/[，,：:]|(?=但是|但|然而|不過|而是|卻)/u).map(x => x.trim()).filter(Boolean);

export async function checkPolicy(policy, getHtml) {
  const results = [];
  const sentencesOf = t => t.split(/(?<=[。；？！])/u).map(x => x.trim()).filter(Boolean);
  const S = policy.scope || {};
  const NEG = new RegExp(policy.negators?.pattern || "(?!)", "u");
  const ANA = new RegExp(S.anaphoricNegation || "(?!)", "u");
  const OTHER = new RegExp(S.otherObject || "(?!)", "u");
  const NECESS = new RegExp(S.necessityWords || "(?!)", "u");
  const REFUTE = new RegExp(S.refutation || "(?!)", "u");

  /* 一個條件在一句裡的某一次出現：回傳 ok／negated／contradicted／review 與片段 */
  const judge = (snt, m) => {
    const pre = snt.slice(0, m.index);
    const clauseStart = Math.max(0, lastBoundary(pre));
    const own = snt.slice(clauseStart, m.index + m[0].length);
    const negHit = own.match(NEG);
    if (negHit) return { state: "negated", frag: own, why: `「${negHit[0]}」在同一子句、位於條件之前或之中` };
    for (const c of clausesOf(snt.slice(m.index + m[0].length))) {
      if (ANA.test(c)) return { state: "contradicted", frag: c, why: "條件之後回指並否定其必要性" };
      const n = c.match(NEG);
      if (n && !OTHER.test(c) && NECESS.test(c)) return { state: "review", frag: c, why: `條件之後有「${n[0]}」，無法判定作用對象` };
    }
    return { state: "ok" };
  };
  const scan = (snt, re) => {
    const g = new RegExp(re.source, "gu"); const notes = [];
    for (const m of snt.matchAll(g)) { const j = judge(snt, m); if (j.state === "ok") return { ok: true }; notes.push(j); }
    return { ok: false, notes };
  };
  /* 條件：pattern（任一句出現且未被否定）或 sentence（同一句裡全部 must 都成立且未被否定，且不含 mustNot） */
  const C = Object.fromEntries(Object.entries(policy.conditions).map(([k, v]) => {
    const test = t => {
      const notes = [];
      for (const snt of sentencesOf(t)) {
        if (v.sentence) {
          if ((v.sentence.mustNot || []).some(x => new RegExp(x, "u").test(snt))) continue;
          const rs = v.sentence.must.map(x => scan(snt, new RegExp(x, "u")));
          if (rs.every(r => r.ok)) return { ok: true };
          rs.forEach(r => r.notes && notes.push(...r.notes));
        } else {
          const r = scan(snt, new RegExp(v.pattern, "u"));
          if (r.ok) return { ok: true };
          notes.push(...r.notes);
        }
      }
      return { ok: false, notes };
    };
    return [k, { ...v, test }];
  }));
  const F = policy.forbidden.map(f => ({ ...f, re: new RegExp(f.pattern, "u") }));
  /* 2026/12/26a：「無自有住宅」「沒有住宅」的「有」是否定持有。標了 maskNegatedOwnership 的禁止寫法（以「有住宅／有房」判斷違規的那幾條），
     比對前先把這個「有」換成「〇」，避免把正確的「名下都無自有住宅才符合」誤判成「名下已有住宅仍符合」。
     只遮緊接在「無／沒／未（＋自）」後面的那一個字，同一句別處真正的「有住宅」（例如「配偶有住宅也可申請」）照樣會被擋。 */
  const NEGOWN = S.negatedOwnership ? new RegExp(S.negatedOwnership, "gu") : null;
  const maskOwn = snt => NEGOWN ? snt.replace(NEGOWN, (m, a, b) => `${a}${b}〇`) : snt;
  const forbiddenHits = t => {
    const bad = [], refuted = [];
    for (const snt of sentencesOf(t)) for (const f of F) {
      const m = (f.maskNegatedOwnership ? maskOwn(snt) : snt).match(f.re); if (!m) continue;
      (REFUTE.test(snt) ? refuted : bad).push({ desc: f.desc, frag: snt.slice(0, 80) });
    }
    return { bad, refuted };
  };

  const cache = {};
  for (const t of policy.targets) {
    const html = cache[t.page] ??= await getHtml(t.page);
    const kinds = t.section
      ? [["VIS", "正文段落", h => visibleSection(h, t.section)]]
      : [["VIS", "畫面答案", h => visibleAnswer(h, t.question)], ["LD", "結構化資料答案", h => ldAnswer(h, t.question)]];
    for (const [kind, label, fn] of kinds) {
      const id = `CT14-${t.id}-${kind}`;
      t.question ??= `（正文）${t.section}`;
      /* 2026/12/25e：失敗分成兩類分開報告——頁面定位失敗（找不到頁面／題目、題目重複）與內容不符合政策 */
      if (html == null) { results.push({ id, page: t.page, question: t.question, kind: label, pass: false, category: "LOCATE", detail: `【頁面定位失敗】錯誤來源：${label}；頁面不存在` }); continue; }
      const a = fn(html);
      if (a.error) { results.push({ id, page: t.page, question: t.question, kind: label, pass: false, category: "LOCATE", detail: `【頁面定位失敗】錯誤來源：${label}；${a.error}` }); continue; }
      const evals = t.require.map(k => [k, C[k] ? C[k].test(a.text) : { ok: false, notes: [] }]);
      const missing = evals.filter(([, r]) => !r.ok);
      const review = missing.flatMap(([k, r]) => (r.notes || []).filter(n => n.state === "review").map(n => ({ k, ...n })));
      const negated = missing.flatMap(([k, r]) => (r.notes || []).filter(n => n.state !== "review").map(n => ({ k, ...n })));
      const { bad, refuted } = forbiddenHits(a.text);
      const pass = !missing.length && !bad.length;
      const detail = pass
        ? `符合 ${t.require.join("、")}${refuted.length ? `（另有 ${refuted.length} 處反駁錯誤說法，已辨識為反駁：「${refuted[0].frag}」）` : ""}`
        : [`【內容不符合政策】錯誤來源：${label}`,
           missing.length ? `缺少條件：${missing.map(([k]) => `${k}（${C[k]?.desc || "條件表沒有這個代號"}）`).join("、")}` : "",
           negated.length ? `命中片段：${negated.slice(0, 3).map(n => `${n.k}「${n.frag}」→${n.why}`).join("；")}` : "",
           review.length ? `需人工確認：${review.slice(0, 3).map(n => `${n.k}「${n.frag}」→${n.why}`).join("；")}` : "",
           bad.length ? `出現禁止寫法：${bad.map(b => `${b.desc}「${b.frag}」`).join("、")}` : "",
           `答案開頭：「${a.text.slice(0, 60)}…」`].filter(Boolean).join("；");
      results.push({ id, page: t.page, question: t.question, kind: label, pass, category: pass ? null : "CONTENT", needsReview: !pass && review.length > 0, detail, answer: a.text });
    }
  }
  return results;
}
