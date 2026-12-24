/**
 * 澄果團隊｜必要測試清單核對（2026/12/22 新增）
 * ------------------------------------------------
 * 必要測試的編號寫在 tests/required-tests.json（跟著版本控制，修改要經過審閱）。
 * 這裡拿「這一次實際跑出來的結果」去對那份清單，任何一種情況都算失敗：
 *   ・清單上的編號沒有結果（漏跑、被刪掉、測試程式中途壞掉）
 *   ・同一個編號出現兩次以上（複製貼上、重複計算）
 *   ・分類跟清單不同（編號被挪去測別的東西）
 *   ・狀態不是 PASS（FAIL、SKIP、BLOCKED、空白或任何看不懂的狀態）
 * 不看總數：多跑一堆無關的案例，不能抵銷漏跑的必要案例。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export function loadRequired(root) {
  const j = JSON.parse(readFileSync(path.join(root, "tests/required-tests.json"), "utf-8"));
  for (const [ph, list] of Object.entries(j.phases)) {
    const ids = list.map(x => x.id); const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    if (dup.length) throw new Error(`tests/required-tests.json 的「${ph}」清單本身有重複編號：${[...new Set(dup)].join("、")}`);
  }
  return j;
}

export function checkRequired(required, results) {
  const byId = new Map();
  for (const r of results) { if (!byId.has(r.id)) byId.set(r.id, []); byId.get(r.id).push(r); }
  const missing = [], duplicate = [], wrongGroup = [], notPass = [];
  for (const { id, group } of required) {
    const rs = byId.get(id) || [];
    if (!rs.length) { missing.push(id); continue; }
    if (rs.length > 1) duplicate.push(`${id}×${rs.length}`);
    if (group && rs.some(r => r.group !== group)) wrongGroup.push(`${id}（應為 ${group}，實際 ${[...new Set(rs.map(r => r.group))].join("／")}）`);
    const bad = rs.filter(r => r.status !== "PASS");
    if (bad.length) notPass.push(`${id}＝${bad.map(r => r.status || "無狀態").join("／")}`);
  }
  const ok = !missing.length && !duplicate.length && !wrongGroup.length && !notPass.length;
  return { ok, required: required.length, missing, duplicate, wrongGroup, notPass };
}

export function describeRequired(c) {
  const lines = [`必要項目 ${c.required} 項：${c.ok ? "全部有結果且通過" : "未通過"}`];
  if (c.missing.length) lines.push(`- ❌ 缺少結果 ${c.missing.length} 項：${c.missing.slice(0, 30).join("、")}${c.missing.length > 30 ? "…" : ""}`);
  if (c.duplicate.length) lines.push(`- ❌ 重複編號：${c.duplicate.join("、")}`);
  if (c.wrongGroup.length) lines.push(`- ❌ 分類不符：${c.wrongGroup.join("、")}`);
  if (c.notPass.length) lines.push(`- ❌ 未通過（含 FAIL／SKIP／BLOCKED／無狀態）：${c.notPass.slice(0, 30).join("、")}`);
  return lines;
}
