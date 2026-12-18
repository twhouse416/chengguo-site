/**
 * 澄果團隊｜文章分享圖（og:image）由 SVG 封面轉成 PNG
 * ------------------------------------------------
 * 為什麼要有這支：
 *   42 篇文章的封面是 SVG（圖表用程式畫，文字清楚、檔案小），
 *   但 Facebook、LINE、X 的分享預覽都不吃 SVG——貼出去是一個沒有圖的連結。
 *   Google 搜尋本身吃 SVG，所以頁面上的 <img> 與 Article 結構化資料不動，
 *   只把 og:image／twitter:image 換成這裡轉出來的 PNG。
 *
 * 規格：
 *   1200×630（社群平台建議比例 1.91:1）。封面原本是 1200×800，
 *   直接裁切會切掉上下的文字，所以等比縮小置中，左右補上封面本身的底色。
 *
 * 只重轉有變的：
 *   assets/og/manifest.json 記每張 SVG 的內容指紋，指紋沒變、PNG 也在就跳過。
 *   封面改了（例如換屋封面 2026/12/18 改版）會自動重轉。
 *
 * 中文字型：
 *   轉檔用的是 sharp（底層 librsvg），字型來自系統。
 *   GitHub 的 ubuntu 機器預設沒有中文字型，轉出來會是方塊——
 *   所以 workflow 只在「有圖要轉」時才安裝 fonts-noto-cjk，
 *   這支程式也會先檢查系統有沒有中文字型，沒有就整個跳過、不寫出壞圖，
 *   頁面會自動退回用 SVG（跟原本一樣），不會更糟。
 *
 * 用法：
 *   node scripts/build-og-images.mjs           轉檔
 *   node scripts/build-og-images.mjs --check   只檢查有沒有要轉的（給 workflow 判斷要不要裝字型）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "assets/og");
const MANIFEST = path.join(OUT_DIR, "manifest.json");
const W = 1200, H = 630;
const CHECK = process.argv.includes("--check");

const hash = buf => createHash("sha256").update(buf).digest("hex").slice(0, 16);
const loadManifest = () => { try { return JSON.parse(readFileSync(MANIFEST, "utf-8")); } catch { return {}; } };

/* 哪些封面要轉：已發布文章、封面是 SVG、檔案存在 */
export function ogTargets() {
  const { articles = [] } = JSON.parse(readFileSync(path.join(ROOT, "data/articles.json"), "utf-8"));
  return articles
    .filter(a => !a.draft && typeof a.cover === "string" && /\.svg$/i.test(a.cover))
    .filter(a => existsSync(path.join(ROOT, a.cover)))
    .map(a => ({ slug: a.slug, svg: a.cover, out: `assets/og/${a.slug}.png` }));
}

/* 給 build-articles.js 用：這篇有轉好的 PNG 就回傳路徑，否則回 null（沿用 SVG）。
   檔名用 slug，不用封面檔名，同一篇換封面時分享圖網址不變。
   只認 manifest 裡有紀錄、且指紋與目前 SVG 相同的 PNG——封面改了但還沒重轉時，
   寧可先用 SVG，也不要讓社群平台抓到舊圖。 */
export function ogPngFor(slug, svgPath) {
  const m = loadManifest()[slug];
  const png = path.join(OUT_DIR, `${slug}.png`);
  if (!m || !existsSync(png) || !svgPath) return null;
  try {
    if (m.svgHash !== hash(readFileSync(path.join(ROOT, svgPath)))) return null;
  } catch { return null; }
  return `assets/og/${slug}.png`;
}

function hasCjkFont() {
  try { return execSync("fc-list :lang=zh family", { encoding: "utf-8" }).trim().length > 0; }
  catch { return false; }
}

async function main() {
  const manifest = loadManifest();
  const todo = ogTargets().filter(t => {
    const m = manifest[t.slug];
    const h = hash(readFileSync(path.join(ROOT, t.svg)));
    t.svgHash = h;
    return !m || m.svgHash !== h || !existsSync(path.join(ROOT, t.out));
  });

  if (CHECK) {
    console.log(todo.length ? `[分享圖] 有 ${todo.length} 張要轉：${todo.map(t => t.slug).join("、")}` : "[分享圖] 都是最新的");
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `need=${todo.length ? "true" : "false"}\n`, { flag: "a" });
    return;
  }
  if (!todo.length) { console.log("[分享圖] 都是最新的，不用轉"); return; }
  if (!hasCjkFont()) {
    console.warn("[分享圖] 系統沒有中文字型，轉出來會是方塊，這次跳過（頁面沿用 SVG）。"
      + "請先安裝 fonts-noto-cjk。");
    return;
  }

  const sharp = (await import("sharp")).default;
  mkdirSync(OUT_DIR, { recursive: true });
  for (const t of todo) {
    const svg = readFileSync(path.join(ROOT, t.svg));
    /* 底色取封面第一個 <rect fill>（各封面都是先鋪底色），取不到用站上的紙色 */
    const bg = (svg.toString("utf-8").match(/<rect[^>]*fill="(#[0-9a-fA-F]{3,6})"/) || [])[1] || "#F4F4F2";
    const inner = await sharp(svg, { density: 144 })
      .resize({ width: W, height: H, fit: "contain", background: bg })
      .flatten({ background: bg })
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(path.join(ROOT, t.out), inner);
    manifest[t.slug] = { svg: t.svg, svgHash: t.svgHash, width: W, height: H };
    console.log("[分享圖]", t.out);
  }
  /* 已經不是 SVG 封面或已刪除的文章，從 manifest 移除（PNG 檔留著無妨，不會再被引用） */
  const live = new Set(ogTargets().map(t => t.slug));
  for (const k of Object.keys(manifest)) if (!live.has(k)) delete manifest[k];
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`[分享圖] 完成，轉了 ${todo.length} 張`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error("[分享圖] 失敗：", e.message); process.exit(0); });
}
