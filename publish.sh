#!/bin/bash
# 使い方: bash publish.sh <pdfのフォルダ> （plan.json を作り、pdfs/<id>.pdf をそろえた後に実行）
# サイト一式を組み立て、main を履歴なしの1コミットで置き換える（掲載をやめたPDFを履歴に残さないため）
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; PDFS="$1"; OUT="$(mktemp -d)/site"
REPO="https://github.com/appkobo/op-x02fjrvnc7"
# 元のPDFが要るのは、PDFで載せる公開のシートと、新しく暗号化する管理者のみのシート（変更のない管理者のみのシートは公開中の暗号化済みファイルを使う）
for id in $(python3 -c "import json;print(' '.join(e['id'] for e in json.load(open('$HERE/plan.json'))['publish'] if e.get('src')!='html' and (e.get('scope','pub')=='pub' or e['action']!='keep')))"); do
  f="$PDFS/$id.pdf"; [ -s "$f" ] && [ "$(head -c 4 "$f")" = "%PDF" ] || { echo "PDFがない・壊れている: $id"; exit 1; }
done
python3 "$HERE/build.py" "$PDFS" "$OUT" "$HERE/plan.json"
n=$(ls "$OUT/pdf" | wc -l); want=$(python3 -c "import json;print(sum(e.get('scope','pub')=='pub' and e.get('src')!='html' for e in json.load(open('$HERE/plan.json'))['publish']))")
nh=$(python3 -c "import json,os;print(sum(e.get('src')=='html' and not os.path.exists('$OUT/html/'+e['id']+'.html') for e in json.load(open('$HERE/plan.json'))['publish']))")
na=$(ls "$OUT/a" 2>/dev/null | grep -c '\.m$' || true); wanta=$(python3 -c "import json;print(sum(e.get('scope')=='adm' for e in json.load(open('$HERE/plan.json'))['publish']))")
[ "$n" = "$want" ] && [ "$nh" = "0" ] && [ "$na" = "$wanta" ] && [ -s "$OUT/index.html" ] && [ -s "$OUT/catalog.js" ] || { echo "組み立て結果がおかしい"; exit 1; }
# 管理者のみのシートの題名や本文が、暗号化されていない場所に出ていないことを確かめる
python3 - "$OUT" "$HERE/plan.json" <<'PY' || { echo "管理者のみのシートが公開側に漏れている"; exit 1; }
import sys, os, json
out, plan = sys.argv[1], json.load(open(sys.argv[2]))
adm = [e for e in plan["publish"] if e.get("scope") == "adm"]
pub = {e["name"] for e in plan["publish"] if e.get("scope", "pub") == "pub"}
txt = open(os.path.join(out, "catalog.js"), encoding="utf-8").read() + open(os.path.join(out, "search.js"), encoding="utf-8").read()
bad = [e["name"] for e in adm if os.path.exists(os.path.join(out, "pdf", e["id"] + ".pdf")) or os.path.exists(os.path.join(out, "html", e["id"] + ".html")) or '"id":"%s"' % e["id"] in txt or '"%s":[' % e["id"] in txt]
for f in os.listdir(os.path.join(out, "a")) if os.path.isdir(os.path.join(out, "a")) else []:
    if f[-2:] in (".m", ".p", ".h") and open(os.path.join(out, "a", f), "rb").read(4) != b"OPA1": bad.append(f)
sys.exit(1 if bad else 0)
PY
cd "$OUT" && git init -q -b main && git add -A
git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q -m "自動更新：確認リストに合わせて掲載を更新（公開$n枚）${COMMIT_TRAILER:+

$COMMIT_TRAILER}"
git remote add origin "$REPO" && git push --force origin main 2>&1 | tail -1
[ "$(git ls-remote origin refs/heads/main | cut -f1)" = "$(git rev-parse HEAD)" ] && echo "PUBLISHED $n" || { echo "push失敗"; exit 1; }
