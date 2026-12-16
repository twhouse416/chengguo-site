/**
 * 預售屋交屋後的「重複登錄」去重
 *
 * 預售屋簽約時，內政部會在預售檔（_b）登錄一筆，門牌寫「○○路及○○路交叉路口」、
 * 有建案名稱與棟及號。完工交屋、辦理產權移轉時，同一筆交易又會在成屋檔登錄一次：
 * 這次有正式門牌，但沒有建案名稱，備註常寫「預售屋、或土地及建物分件登記案件」。
 *
 * 兩筆的交易日、樓層、總價完全相同，坪數卻會差一點（例如 79.79 vs 81.08 坪），
 * 所以原本以「日期｜樓層｜坪數｜總價」為鍵的去重抓不到，社區頁會把同一筆成交算兩次。
 * 2026/12 美術1号院補上門牌比對後發現：600 筆裡有 156 組這樣的重複，全站共 1,416 筆。
 *
 * 判定：同一社區內，交易日、樓層、總價相同，而且一筆是「預售」、一筆是「成屋」，
 * 就視為同一筆交易。只合併「預售＋成屋」這一種組合——同一天同樓層同總價的兩筆預售
 * （建商同日賣出同層兩戶）是可能真實存在的，不能合併。
 *
 * 保留預售那筆（有建案名稱、棟及號，坪數是簽約時的口徑），
 * 但若預售那筆的門牌是交叉路口、成屋那筆有正式門牌，就把正式門牌補過去。
 *
 * 第二步：配不到對的交屋登錄（例如交屋時加購或換購車位，總價變了；或預售那筆
 * 不在收錄範圍內）。成屋檔的紀錄帶有「建築完成年月」：成交日期早於建築完成日，
 * 代表這是蓋好之前就簽約的預售交易、只是在交屋時才登錄，不是交屋後的中古轉手。
 * 留在「成屋」裡會讓成屋行情、預售與成屋的比較、備註比率都失真，
 * 所以改標為「預售」並加 transfer: true。沒有建築完成日的紀錄不動。
 */

const norm = s => String(s || "")
  .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
  .replace(/\s+/g, "");

const hasHouseNo = addr => /\d+(之\d+)?號/.test(norm(addr));

export function dedupePresaleTransfer(list) {
  const groups = new Map();
  for (const d of list) {
    if (!d?.date) continue;
    const k = `${d.date}|${norm(d.floor)}|${d.totalPrice}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  const out = [];
  for (const g of groups.values()) {
    const presale = g.filter(d => d.kind === "預售");
    const resale = g.filter(d => d.kind !== "預售");
    if (presale.length === 1 && resale.length === 1) {
      const p = { ...presale[0] };
      const r = resale[0];
      if (!hasHouseNo(p.addr) && hasHouseNo(r.addr)) p.addr = r.addr;
      out.push(p);
    } else {
      out.push(...g);
    }
  }
  return out.map(d => (d.kind !== "預售" && d.built && d.date < d.built)
    ? { ...d, kind: "預售", transfer: true }
    : d);
}
