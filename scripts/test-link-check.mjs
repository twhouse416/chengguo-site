/**
 * 外部連結健檢判定規則的測試（2026/12/29）
 * 素材：tests/link-check-fixtures.json（跟著版本控制，不連外部網站、不讀文章）
 * 用法：node scripts/test-link-check.mjs        失敗時結束代碼 1
 */
import fs from "node:fs";
import { classify } from "./lib/link-classify.mjs";

const fx = JSON.parse(fs.readFileSync(new URL("../tests/link-check-fixtures.json", import.meta.url), "utf-8"));
const ids = new Set();
let fail = 0;
for (const c of fx.cases) {
  if (ids.has(c.id)) { console.log(`FAIL ${c.id} 編號重複`); fail++; continue; }
  ids.add(c.id);
  const got = classify(c.input);
  const ok = got.kind === c.expect;
  if (!ok) fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${c.id} ${c.desc}｜預期 ${c.expect}，實際 ${got.kind}${got.reason ? `（${got.reason}）` : ""}`);
}
const kinds = new Set(fx.cases.map(c => c.expect));
for (const k of ["ok", "soft404", "blocked", "dead"]) {
  if (!kinds.has(k)) { console.log(`FAIL 素材缺少「${k}」類案例`); fail++; }
}
console.log(`\n連結判定規則：${fx.cases.length} 項，失敗 ${fail} 項（素材版本 ${fx.version}）`);
process.exit(fail ? 1 : 0);
