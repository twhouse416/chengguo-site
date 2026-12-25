#!/usr/bin/env bash
#
# 澄果團隊｜工作流程共用的「提交並推送」步驟
# ------------------------------------------------
# 用法：bash scripts/git-push-retry.sh "提交訊息" 路徑1 路徑2 ...
#
# 為什麼要有這支腳本：
#   原本每個工作流程各自寫一段推送重試，裡面用的是
#       git pull --rebase --autostash || true
#   兩個工作流程同時跑的時候（例如「同步影片」跟「更新行情」都會重建全站），
#   後推的那一個會被 GitHub 擋下來，接著 pull --rebase 在產生出來的 HTML 上撞到衝突。
#   `|| true` 把錯誤吞掉，但 repo 已經停在 rebase 中途、留著未合併的檔案，
#   於是後面每一次重試都撞同一個錯，最後就是執行紀錄上看到的：
#       error: Pulling is not possible because you have unmerged files.
#       fatal: You are not currently on a branch.
#       Error: 推送失敗 5 次
#
# 這裡改成不做合併：被擋下來時，直接以遠端最新為底，
# 只把這次產生的那幾個路徑重新套上去，再提交一次。
#   - 不可能有衝突，也就不會卡在未合併狀態
#   - 這些路徑本來就是機器產生的（HTML、tailwind.css、資料 JSON），
#     以「這次跑出來的結果」為準是正確的
#   - 其他路徑完全採用遠端版本，不會蓋掉別的工作流程剛推上去的東西
#
# 另外 actions/checkout 取出來的是 detached HEAD，
# 先 checkout -B 回真正的分支，推送與重試才不會出現
# 「You are not currently on a branch」。

# 2026/12/25 修改（使用者 12/25 指令第五項）：
#   推送被拒、遠端已經有別人推的新版本時，不再「把舊產物套到新版本上」就推。
#   ・遠端改到的檔案裡只要有任何一個「不是這個流程的產出路徑」（也就是建置的來源：data/、scripts/、tests/、
#     articles.json、workflow 等），代表這次的產物和驗收是用舊來源做的 → 停止（結束代碼 3），不推送，
#     紀錄寫「已被較新來源取代，需以最新來源重跑」。下一次建置會從最新來源重新跑全部關卡。
#   ・遠端只改到產出路徑（例如別的流程剛推上同一份來源建出的頁面）：照原本方式以遠端為底套回這次的產物，
#     但推送前再核對一次核心頁面的成品指紋必須等於驗收時的指紋，對不上一樣停止（結束代碼 3）。
#   ・套回後和遠端完全相同 → 不推送、不做空提交（結束代碼 0，紀錄「遠端已是相同內容」）。
#   每一種結果都寫進 reports/ci/push.json，給 ci-gate.mjs record final 讀。
#   結束代碼：0＝已推送／無需推送／遠端已相同　1＝推送失敗（重試用完或 git 錯誤）　3＝來源已更新或指紋不符，停止
set -uo pipefail

if [ "$#" -lt 2 ]; then
  echo "::error::用法：git-push-retry.sh \"提交訊息\" 路徑..."
  exit 1
fi

MSG="$1"; shift
BRANCH="${GITHUB_REF_NAME:-main}"
RETRIES="${PUSH_RETRIES:-5}"

# 只保留真的存在的路徑。像 assets/videos、data/area-deals 這種目錄
# 在還沒跑過對應流程時可能不存在，git add 遇到就會整個失敗。
PATHS=()
for p in "$@"; do
  # 檔案被這次建置刪掉時，工作目錄裡雖然沒有，但 git 還記得，
  # 這種要留著讓 git add 記錄下刪除。
  if [ -e "$p" ] || git ls-files --error-unmatch -- "$p" >/dev/null 2>&1; then
    PATHS+=("$p")
  else
    echo "（略過不存在的路徑：$p）"
  fi
done
if [ "${#PATHS[@]}" -eq 0 ]; then
  echo "::error::指定的路徑都不存在，沒有東西可以提交"
  exit 1
fi

git config user.name "chengguo-bot"
git config user.email "actions@users.noreply.github.com"

# 中文檔名一定要關掉 quotepath。
# git 預設會把非 ASCII 的路徑印成 "d/\345\255\270..." 這種八進位跳脫字串，
# 下面重試時用 git diff --name-only 取出這次改到的檔案清單，
# 拿那串跳脫字串去 git cat-file 一定找不到，檔案就被當成「這次刪掉的」而丟掉。
# 2026/12/17 學區對帳的三個中文檔名就是這樣消失的——推送看起來成功，檔案卻沒進版本庫。
git config core.quotepath false

# 保險：萬一進來時就卡在 rebase／merge 中途，先清乾淨，
# 否則 git add 會把含衝突標記的檔案加進去。
# 正常情況下 actions/checkout 取出來是乾淨的，這三行不會做任何事。
git rebase --abort >/dev/null 2>&1 || true
git merge  --abort >/dev/null 2>&1 || true
git am     --abort >/dev/null 2>&1 || true

# 落回真正的分支（checkout@v4 預設是 detached HEAD）
git checkout -B "$BRANCH" >/dev/null 2>&1 || true

if ! git add -- "${PATHS[@]}"; then
  echo "::error::git add 失敗"
  exit 1
fi

# 推送結果紀錄（reports/ci/push.json）
BASE="$(git rev-parse HEAD)"          # 這次建置與驗收所用的來源版本
mkdir -p reports/ci
record() {  # record <結果代號> <說明> [遠端版本] [推送後版本] [來源變更檔案（以 | 分隔）]
  node -e '
    const [result, note, remote, pushed, inputs, base, attempts] = process.argv.slice(1);
    require("fs").writeFileSync("reports/ci/push.json", JSON.stringify({ result, note, baseSha: base, remoteSha: remote || "", pushedSha: pushed || "",
      inputsChangedOnRemote: inputs ? inputs.split("|").filter(Boolean) : [], attempts: Number(attempts || 0),
      time: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00" }, null, 2));
  ' "$1" "$2" "${3:-}" "${4:-}" "${5:-}" "$BASE" "${ATTEMPT:-0}"
}
ATTEMPT=0

# 某個檔案是不是這個流程的產出路徑（PATHS 列出的檔案或資料夾底下）
is_output() {
  local f="$1" p
  for p in "${PATHS[@]}"; do
    p="${p%/}"
    if [ "$f" = "$p" ] || [ "${f#"$p"/}" != "$f" ]; then return 0; fi
  done
  return 1
}

if git diff --cached --quiet; then
  echo "工作目錄沒有新變動"
else
  git commit -m "$MSG" || { echo "::error::git commit 失敗"; record "error" "git commit 失敗"; exit 1; }
fi

ahead="$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 1)"
if [ "$ahead" = "0" ]; then
  echo "沒有需要推送的內容"
  record "nothing-to-push" "沒有需要推送的內容（無空提交）" "" "$(git rev-parse HEAD)"
  exit 0
fi

for i in $(seq 1 "$RETRIES"); do
  ATTEMPT=$i
  if git push origin "HEAD:$BRANCH"; then
    echo "推送成功"
    record "pushed" "推送成功" "" "$(git rev-parse HEAD)"
    exit 0
  fi

  if [ "$i" -ge "$RETRIES" ]; then
    echo "::error::推送失敗 $RETRIES 次"
    record "exhausted" "推送失敗 $RETRIES 次，未推送（正式網站維持上一版）"
    exit 1
  fi

  WAIT=$((i * 15))
  echo "推送失敗，${WAIT} 秒後重試（第 $i 次）"
  sleep "$WAIT"

  # 清掉任何殘留狀態，否則接下來每一個 git 指令都會被未合併的檔案擋住
  git rebase --abort >/dev/null 2>&1 || true
  git merge  --abort >/dev/null 2>&1 || true
  git am     --abort >/dev/null 2>&1 || true

  MINE="$(git rev-parse HEAD)"

  if ! git fetch origin "$BRANCH"; then
    echo "  取回遠端失敗，直接重試推送"
    continue
  fi
  REMOTE="$(git rev-parse FETCH_HEAD)"

  if [ "$REMOTE" = "$BASE" ]; then
    echo "  遠端沒有變動（可能是暫時性錯誤），直接重試推送"
    continue
  fi

  # 遠端在這段期間有新版本：先看遠端改了哪些檔案
  mapfile -t REMOTE_CHANGED < <(git diff --name-only "$BASE" "$REMOTE")
  INPUTS=()
  for f in "${REMOTE_CHANGED[@]}"; do
    [ "$f" = "config/deploy-history.jsonl" ] && continue
    is_output "$f" || INPUTS+=("$f")
  done
  if [ "${#INPUTS[@]}" -gt 0 ]; then
    echo "::error::遠端在驗收後有新的來源變更（${INPUTS[*]:0:10}），這次的產物與驗收屬於舊來源，不得推送。已停止，請以最新來源重新執行建置。"
    record "superseded" "遠端已有較新來源，舊產物與舊報告作廢，未推送；需以最新來源重跑" "$REMOTE" "" "$(IFS='|'; echo "${INPUTS[*]}")"
    exit 3
  fi

  # 遠端只改到產出路徑：以遠端為底，只把這次改到的檔案套回來（不會有衝突）
  mapfile -t CHANGED < <(git diff --name-only "$MINE^" "$MINE")
  echo "  遠端只更新了產出檔案，以遠端最新為底重做，套回 ${#CHANGED[@]} 個檔案"
  git reset --hard "$REMOTE" >/dev/null || { echo "::error::無法切到遠端最新"; record "error" "無法切到遠端最新"; exit 1; }
  for f in "${CHANGED[@]}"; do
    if git cat-file -e "$MINE:$f" 2>/dev/null; then
      git checkout "$MINE" -- "$f" 2>/dev/null || true
      git add -A -- "$f" 2>/dev/null || true
    else
      git rm -q -f --ignore-unmatch -- "$f" 2>/dev/null || true
    fi
  done

  # 只剩部署紀錄那一行不同，也算「遠端已是相同內容」：不為了一行紀錄推送（2026/12/25 隔離模擬 R05 發現）
  if [ -z "$(git diff --cached --name-only | grep -v '^config/deploy-history.jsonl$')" ]; then
    git reset -q --hard "$REMOTE" >/dev/null 2>&1 || true
    echo "遠端已經是相同內容，不需要再推送"
    record "same-on-remote" "遠端已是相同內容，未推送（無空提交，也不為部署紀錄單獨推送）" "$REMOTE" "$REMOTE"
    exit 0
  fi
  # 推送前再核對一次：組合後的核心頁面必須和驗收時的成品指紋相同
  if [ -f scripts/ci-gate.mjs ] && ! node scripts/ci-gate.mjs verify-tree; then
    echo "::error::以遠端為底組合後的成品與驗收版本不同，不得推送。已停止，請重新執行建置。"
    git reset -q --hard "$MINE" >/dev/null 2>&1 || true
    record "superseded" "組合後成品指紋與驗收時不同，未推送；需重跑" "$REMOTE"
    exit 3
  fi
  git commit -m "$MSG" || { echo "::error::重新提交失敗"; record "error" "重新提交失敗" "$REMOTE"; exit 1; }
done

echo "::error::推送失敗 $RETRIES 次"
record "exhausted" "推送失敗 $RETRIES 次，未推送（正式網站維持上一版）"
exit 1
