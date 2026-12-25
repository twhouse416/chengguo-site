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

# 2026/12/25b 修改（使用者 12/25 第二份指令第三節）：
#   推送被拒、遠端已經有別人推的新版本時，一律不把這次的產物套到新版本上：
#   ・遠端內容與這次要推的內容完全相同（部署紀錄那一行不算）→ 不推送、不做空提交（結束代碼 0）
#   ・其他任何差異 → 停止（結束代碼 3），不推送。這次的產物、報告與指紋只對應建置當下的來源與資料，
#     遠端多出來的不論是程式、文章、還是流程自動抓的行情／影片／社區成交資料，都必須以最新內容重新跑全部關卡。
#   原本「遠端只改產出就套回」的做法取消：它只能用核心頁面指紋核對，無法證明全部發布檔案都是驗收過的內容。
#   遠端改了哪些檔案、各是建置輸入還是產出（依 GENERATED_PATHS 判斷，沒設就全部視為輸入）都寫進 reports/ci/push.json。
#   結束代碼：0＝已推送／無需推送／遠端已相同　1＝推送失敗（重試用完或 git 錯誤）　3＝遠端已有不同內容，停止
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
record() {  # record <結果代號> <說明> [遠端版本] [推送後版本] [遠端改到的建置輸入（以 | 分隔）] [遠端改到的產出（以 | 分隔）]
  node -e '
    const [result, note, remote, pushed, inputs, base, attempts, outputs] = process.argv.slice(1);
    require("fs").writeFileSync("reports/ci/push.json", JSON.stringify({ result, note, baseSha: base, remoteSha: remote || "", pushedSha: pushed || "",
      inputsChangedOnRemote: inputs ? inputs.split("|").filter(Boolean) : [], outputsChangedOnRemote: outputs ? outputs.split("|").filter(Boolean) : [], attempts: Number(attempts || 0),
      time: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).replace(" ", "T") + "+08:00" }, null, 2));
  ' "$1" "$2" "${3:-}" "${4:-}" "${5:-}" "$BASE" "${ATTEMPT:-0}" "${6:-}"
}
ATTEMPT=0

# 某個檔案是不是「純建置產出」（GENERATED_PATHS 列出的檔案或資料夾底下）；只用來在紀錄裡標示，不再據此放行
read -r -a GEN <<< "${GENERATED_PATHS:-}"
is_output() {
  local f="$1" p
  for p in "${GEN[@]}"; do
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

  # 遠端在這段期間有新版本：先看是不是剛好和這次要推的內容完全相同（部署紀錄不算）
  if git diff --quiet "$MINE" "$REMOTE" -- . ':(exclude)config/deploy-history.jsonl'; then
    git reset -q --hard "$REMOTE" >/dev/null 2>&1 || true
    echo "遠端已經是相同內容，不需要再推送"
    record "same-on-remote" "遠端已是相同內容，未推送（無空提交，也不為部署紀錄單獨推送）" "$REMOTE" "$REMOTE"
    exit 0
  fi
  # 內容不同：列出遠端改了什麼，一律停止
  mapfile -t REMOTE_CHANGED < <(git diff --name-only "$BASE" "$REMOTE")
  INPUTS=(); OUTPUTS=()
  for f in "${REMOTE_CHANGED[@]}"; do
    [ "$f" = "config/deploy-history.jsonl" ] && continue
    if is_output "$f"; then OUTPUTS+=("$f"); else INPUTS+=("$f"); fi
  done
  echo "::error::遠端在驗收後有新版本（建置輸入 ${#INPUTS[@]} 個：${INPUTS[*]:0:8}；產出 ${#OUTPUTS[@]} 個），這次的產物與驗收只對應舊內容，不得推送。已停止，請以最新內容重新執行建置。"
  record "superseded" "遠端已有不同內容，舊產物與舊報告作廢，未推送；需以最新內容重跑" "$REMOTE" "" "$(IFS='|'; echo "${INPUTS[*]}")" "$(IFS='|'; echo "${OUTPUTS[*]}")"
  exit 3
done

echo "::error::推送失敗 $RETRIES 次"
record "exhausted" "推送失敗 $RETRIES 次，未推送（正式網站維持上一版）"
exit 1
