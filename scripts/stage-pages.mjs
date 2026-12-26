/**
 * 澄果團隊｜準備 GitHub Pages 發布成品（2026/12/25 新增，使用者 12/25 指令第二項）
 * ------------------------------------------------
 * 只有在 Pages 發布來源改成「GitHub Actions」之後才會用到（repo 變數 PAGES_DEPLOY_MODE=actions）。
 * 把「這次通過全部建置防護」的工作目錄複製到 _site/，再交給 actions/upload-pages-artifact 與 deploy-pages 發布。
 * 這樣正式站只會發布通過驗收的成品；任何一關失敗，後面的發布工作根本不會執行。
 *
 * 複製規則比照現在 GitHub Pages（從 main 分支發布、經過 Jekyll）會公開的檔案：
 *   排除 .git、node_modules、reports、_site 本身，以及名稱以「.」「_」「#」開頭或「~」結尾的檔案與資料夾（Jekyll 預設不發布）。
 * 複製完會重算核心頁面的成品指紋，必須等於本次「待推送」核對過的指紋，不同就失敗、不發布。
 * 2026/12/25e：核對通過後在成品加上 config/deploy-state.json（只在發布成品，不進版本庫），供下一次判斷正式站是否已是同一份內容。
 * 用法：node scripts/stage-pages.mjs [輸出資料夾，預設 _site]
 */
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFingerprint, publishFingerprint } from "./lib/fingerprint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const OUTDIR = path.resolve(ROOT, process.argv[2] || "_site");
/* 2026/12/25b：發布成品一律取自版本庫目前提交的內容（git archive HEAD），不是工作目錄——
   建置順手改到、但不在提交清單裡的檔案不會被發布，正式站與 main 一致。 */
rmSync(OUTDIR, { recursive: true, force: true });
mkdirSync(OUTDIR, { recursive: true });
execSync(`git archive HEAD | tar -x -C "${OUTDIR}"`, { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], shell: "/bin/bash" });
/* 比照 Jekyll 不發布的檔案：名稱以 . _ # 開頭或 ~ 結尾者（含 .github） */
execSync(`find "${OUTDIR}" -mindepth 1 \\( -name '.*' -o -name '_*' -o -name '#*' -o -name '*~' \\) -prune -exec rm -rf {} +`, { shell: "/bin/bash" });
const files = Number(execSync(`find "${OUTDIR}" -type f | wc -l`, { shell: "/bin/bash" }).toString().trim());
const bytes = Number(execSync(`du -sb "${OUTDIR}" | cut -f1`, { shell: "/bin/bash" }).toString().trim());

/* 核對：發布成品的核心頁面指紋 ＝ 這次驗收過的指紋 */
const pending = existsSync("reports/ci/pending.json") ? JSON.parse(readFileSync("reports/ci/pending.json", "utf-8")) : null;
/* 2026/12/25b：除了核心頁面指紋，也核對「全部發布檔案」的指紋（publishFingerprint），兩者都要等於待推送時記下的值 */
const staged = await buildFingerprint(OUTDIR);
const stagedAll = publishFingerprint(OUTDIR, new Set());   // _site 裡沒有 node_modules／reports，全部列入
const ok = !!pending?.ok && pending.buildFingerprint === staged.fingerprint && pending.publishFingerprint === stagedAll.fingerprint && pending.publishCount === stagedAll.count;
const rec = { time: new Date().toISOString(), outDir: path.relative(ROOT, OUTDIR), files, bytes, stagedFingerprint: staged.fingerprint,
  verifiedFingerprint: pending?.buildFingerprint || null, stagedPublishFingerprint: stagedAll.fingerprint, stagedPublishCount: stagedAll.count,
  verifiedPublishFingerprint: pending?.publishFingerprint || null, verifiedPublishCount: pending?.publishCount ?? null, ok };
mkdirSync("reports/ci", { recursive: true });
writeFileSync("reports/ci/stage-pages.json", JSON.stringify(rec, null, 2));
const msg = ok ? `發布成品已準備：${files} 個檔案，核心頁面指紋 ${staged.fingerprint}、全部發布檔案指紋 ${stagedAll.fingerprint} 都與驗收版本相同`
  : `發布成品與驗收版本不同（核心 ${staged.fingerprint}／${pending?.buildFingerprint || "無"}；全部 ${stagedAll.fingerprint}（${stagedAll.count} 檔）／${pending?.publishFingerprint || "無"}（${pending?.publishCount ?? "?"} 檔）），停止發布`;
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 發布成品\n\n${ok ? "✅" : "❌"} ${msg}\n\n`);
console.log(msg);
if (!ok) { console.log(`::error title=發布成品::${msg}`); process.exit(1); }

/* 2026/12/25e：核對通過後，在發布成品（不是版本庫）裡加一個狀態檔 config/deploy-state.json，記下這次部署的內容指紋。
   下一次建置的「決定是否發布」讀正式站上的這個檔：版本庫內容和它相同 → 無內容變更、不重新部署。
   這個檔只存在於發布成品，不提交、不推送；內容只有指紋與執行編號，沒有個人資料。 */
let headSha = ""; try { headSha = execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim(); } catch { /* 留空 */ }
const E = process.env;
const state = { schema: 1, kind: "deploy-state", note: "由建置流程在部署時產生；用來判斷下一次建置是否有需要發布的內容差異",
  time: new Date().toISOString(), workflow: E.GITHUB_WORKFLOW || "本機", runId: E.GITHUB_RUN_ID || "", runAttempt: E.GITHUB_RUN_ATTEMPT || "",
  sourceSha: headSha, publishFingerprint: stagedAll.fingerprint, publishCount: stagedAll.count, coreFingerprint: staged.fingerprint };
mkdirSync(path.join(OUTDIR, "config"), { recursive: true });
writeFileSync(path.join(OUTDIR, "config", "deploy-state.json"), JSON.stringify(state, null, 2) + "\n");
writeFileSync("reports/ci/stage-pages.json", JSON.stringify({ ...rec, deployState: state }, null, 2));
console.log(`已在發布成品加入 config/deploy-state.json（指紋 ${stagedAll.fingerprint}，${stagedAll.count} 檔）`);
