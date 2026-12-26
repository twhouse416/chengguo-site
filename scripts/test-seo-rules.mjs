/**
 * 澄果團隊｜SEO／GEO 規則等效寫法驗收（2026/12/26c 新增，結果編號 SEO-EQ-xx，列在 site 必要清單）
 * ------------------------------------------------
 * 素材在 tests/seo-rules-fixtures.json（版本控制），預期值依 Google 官方規範手寫。
 * 直接呼叫正式使用的 scripts/lib/seo-core.mjs（parseRobots、robotsDecision、indexDirectives），不另寫一套判斷。
 * 每個錯誤案例都有對應的控制組（應允許／應可收錄），避免用過度封鎖取得通過。素材讀不到或格式錯 → SEO-EQ-FIX 失敗。
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parseRobots, robotsDecision, indexDirectives, CRAWLERS } from "./lib/seo-core.mjs";

export function runSeoRuleTests(root) {
  const results = [];
  const add = (id, input, expected, actual, pass) => results.push({ id, group: "SEO規則", input, expected, actual: String(actual), status: pass ? "PASS" : "FAIL", severity: "critical" });
  const f = path.join(root, "tests/seo-rules-fixtures.json");
  let fx = null, err = "";
  try { fx = JSON.parse(readFileSync(f, "utf-8")); } catch (e) { err = existsSync(f) ? `不是合法的 JSON：${e.message}` : "找不到 tests/seo-rules-fixtures.json"; }
  const probs = [];
  if (fx) {
    if (!Array.isArray(fx.robots) || !Array.isArray(fx.index)) probs.push("缺少 robots 或 index 陣列");
    const ids = [...(fx.robots || []), ...(fx.index || [])].map(c => c.id); const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    if (dup.length) probs.push(`編號重複：${[...new Set(dup)].join("、")}`);
    const known = new Set(CRAWLERS.map(c => c.token));
    for (const c of fx.robots || []) { if (typeof c.robots !== "string" || !Array.isArray(c.checks) || !c.checks.length) probs.push(`${c.id}：robots 或 checks 格式錯誤`);
      for (const k of c.checks || []) if (!known.has(k.crawler) || typeof k.path !== "string" || typeof k.allowed !== "boolean") probs.push(`${c.id}：檢查項目格式錯誤（${k.crawler} ${k.path}）`); }
    for (const c of [...(fx.robots || []), ...(fx.index || [])]) if (!c.basis) probs.push(`${c.id}：缺少規範依據 basis`);
    for (const c of fx.index || []) if (typeof c.head !== "string" || !Array.isArray(c.blocking) || !Array.isArray(c.notes)) probs.push(`${c.id}：head／blocking／notes 格式錯誤`);
  }
  add("SEO-EQ-FIX", "tests/seo-rules-fixtures.json", "素材完整、格式正確、編號不重複", err || (probs.length ? `【測試素材損壞】${probs.join("；")}` : `robots ${fx.robots.length} 案、索引指令 ${fx.index.length} 案`), !err && !probs.length);
  if (!fx || err) return results;
  for (const c of fx.robots) {
    let actual, ok;
    try {
      const g = parseRobots(c.robots);
      const got = c.checks.map(k => { const d = robotsDecision(g, k.crawler, k.path); return { ...k, got: d.allowed, rule: d.rule ? `${d.rule.type} ${d.rule.path}` : "無規則", group: d.group }; });
      ok = got.every(k => k.got === k.allowed);
      actual = got.map(k => `${k.crawler} ${k.path}：${k.got ? "允許" : "封鎖"}（群組 ${k.group}，${k.rule}）${k.got === k.allowed ? "" : "✗"}`).join("；");
    } catch (e) { ok = false; actual = `檢查程式中斷：${e.message}`; }
    add(c.id, `${c.desc}｜依據：${c.basis || "未註明"}｜${c.robots.replace(/\r?\n/g, "⏎")}`, c.checks.map(k => `${k.crawler} ${k.path}：${k.allowed ? "允許" : "封鎖"}`).join("；"), actual, ok);
  }
  for (const c of fx.index) {
    let actual, ok;
    try {
      const d = indexDirectives(`<!DOCTYPE html><html><head><title>t</title>${c.head}</head>${c.between || ""}<body><h1>x</h1>${c.body || ""}</body></html>`, c.headers);
      const b = [...new Set(d.blocking.map(x => x.agent))].sort(), n = [...new Set(d.notes.map(x => x.agent))].sort();
      ok = JSON.stringify(b) === JSON.stringify([...c.blocking].sort()) && JSON.stringify(n) === JSON.stringify([...c.notes].sort());
      actual = `不收錄：${b.join("、") || "無"}；提醒：${n.join("、") || "無"}`;
    } catch (e) { ok = false; actual = `檢查程式中斷：${e.message}`; }
    add(c.id, `${c.desc}｜依據：${c.basis || "未註明"}｜head：${c.head || "（無）"}${c.between ? `｜head 與 body 之間：${c.between}` : ""}${c.body ? `｜body：${c.body}` : ""}${c.headers ? `｜標頭 ${JSON.stringify(c.headers)}` : ""}`, `不收錄：${c.blocking.join("、") || "無"}；提醒：${c.notes.join("、") || "無"}`, actual, ok);
  }
  return results;
}
