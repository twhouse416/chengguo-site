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
export async function checkPolicy(policy, getHtml) {
  const results = [];
  /* 條件兩種寫法：
     pattern  ＝ 答案裡要出現的一段文字（正規表示式）
     sentence ＝ 2026/12/25 起：答案裡至少要有「一句」同時符合全部 must、且不含任何 mustNot。
                 用來檢查完整意思（例如「本人、配偶及未成年子女……均無自有住宅」必須在同一句，
                 不能把「均有」當成「均無」，也不能拿離婚者那一句來替一般申請人過關）。 */
  const sentencesOf = t => t.split(/(?<=[。；？！])/u).map(x => x.trim()).filter(Boolean);
  /* 否定作用範圍（2026/12/25c）：「一般申請人無須確認……均無自有住宅」裡，必要條件前面的「無須確認」把整個條件否定了，
     不能因為後面還看得到親屬名稱與「均無自有住宅」就放行。做法：找到條件在句子裡的位置，看同一句裡「從句首到條件結尾」
     有沒有否定詞；有 → 這一次出現不算數。否定詞在條件之後（另外說明別的事不必確認）或在別句，都不影響。 */
  const NEG = policy.negators?.pattern ? new RegExp(policy.negators.pattern, "u") : null;
  const notNegated = (snt, re) => {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of snt.matchAll(g)) if (!NEG || !NEG.test(snt.slice(0, m.index + m[0].length))) return true;
    return false;
  };
  const C = Object.fromEntries(Object.entries(policy.conditions).map(([k, v]) => {
    if (v.sentence) {
      const must = v.sentence.must.map(x => new RegExp(x, "u")), not = (v.sentence.mustNot || []).map(x => new RegExp(x, "u"));
      return [k, { ...v, re: { test: t => sentencesOf(t).some(snt => must.every(r => notNegated(snt, r)) && !not.some(r => r.test(snt))) } }];
    }
    const re = new RegExp(v.pattern, "u");
    return [k, { ...v, re: { test: t => sentencesOf(t).some(snt => notNegated(snt, re)) } }];
  }));
  const F = policy.forbidden.map(f => ({ ...f, re: new RegExp(f.pattern, "u") }));
  const cache = {};
  for (const t of policy.targets) {
    const html = cache[t.page] ??= await getHtml(t.page);
    const kinds = t.section
      ? [["VIS", "正文段落", h => visibleSection(h, t.section)]]
      : [["VIS", "畫面答案", h => visibleAnswer(h, t.question)], ["LD", "結構化資料答案", h => ldAnswer(h, t.question)]];
    for (const [kind, label, fn] of kinds) {
      const id = `CT14-${t.id}-${kind}`;
      t.question ??= `（正文）${t.section}`;
      if (html == null) { results.push({ id, page: t.page, question: t.question, kind: label, pass: false, detail: "頁面不存在" }); continue; }
      const a = fn(html);
      if (a.error) { results.push({ id, page: t.page, question: t.question, kind: label, pass: false, detail: a.error }); continue; }
      const missing = t.require.filter(k => !C[k]?.re.test(a.text));
      const bad = F.filter(f => f.re.test(a.text)).map(f => f.desc);
      results.push({ id, page: t.page, question: t.question, kind: label, pass: !missing.length && !bad.length,
        detail: missing.length || bad.length
          ? [`錯誤來源：${label}`, missing.length ? `缺少條件：${missing.map(k => `${k}（${C[k]?.desc || "條件表沒有這個代號"}）`).join("、")}` : "", bad.length ? `出現禁止寫法：${bad.join("、")}` : "",
             `答案開頭：「${a.text.slice(0, 60)}…」`].filter(Boolean).join("；")
          : `符合 ${t.require.join("、")}`,
        answer: a.text });
    }
  }
  return results;
}
