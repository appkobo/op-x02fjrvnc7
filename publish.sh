#!/bin/bash
# 使い方: bash publish.sh <pdfのフォルダ> （plan.json を作り、pdfs/<id>.pdf をそろえた後に実行）
# サイト一式を組み立て、main を履歴なしの1コミットで置き換える（掲載をやめたPDFを履歴に残さないため）
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; PDFS="$1"; OUT="$(mktemp -d)/site"
REPO="https://github.com/appkobo/op-x02fjrvnc7"
# 元のPDFが要るもの（plan.py が todo に出したもの）がそろっているか
for id in $(python3 -c "import json;print(' '.join(t['id'] for t in json.load(open('$HERE/plan.json')).get('todo',[])))"); do
  f="$PDFS/$id.pdf"; [ -s "$f" ] && [ "$(head -c 4 "$f")" = "%PDF" ] || { echo "PDFがない・壊れている: $id"; exit 1; }
done
python3 "$HERE/build.py" "$PDFS" "$OUT" "$HERE/plan.json"
# 組み立て結果の検査：枚数が合うこと、暗号化して置くはずのシート（管理者のみ・合言葉つきサイトの全シート）が読める形で出ていないこと
python3 - "$OUT" "$HERE/plan.json" <<'PY' || { echo "組み立て結果がおかしい、または暗号化するはずのシートが漏れている"; exit 1; }
import sys, os, json
out, plan = sys.argv[1], json.load(open(sys.argv[2]))
P = plan["publish"]; bad = []
txt = open(os.path.join(out, "catalog.js"), encoding="utf-8").read() + open(os.path.join(out, "search.js"), encoding="utf-8").read()
ex = lambda *a: os.path.exists(os.path.join(out, *a))
for e in P:
    if e.get("enc"):
        if not ex(e["enc"], e["fid"] + ".m"): bad.append("暗号化ファイルがない: " + e["id"])
        if ex("pdf", e["id"] + ".pdf") or ex("html", e["id"] + ".html") or '"id":"%s","cat"' % e["id"] in txt or '"%s":["' % e["id"] in txt or '"name":"%s"' % e["name"] in txt:
            bad.append("読める形で出ている: " + e["id"])
    else:
        if e.get("src") == "html" and not ex("html", e["id"] + ".html"): bad.append("HTML版がない: " + e["id"])
        if e.get("src") != "html" and not ex("pdf", e["id"] + ".pdf"): bad.append("PDFがない: " + e["id"])
for d in ("a", "s"):
    for f in (os.listdir(os.path.join(out, d)) if ex(d) else []):
        if f[-2:] in (".m", ".p", ".h") and open(os.path.join(out, d, f), "rb").read(4) != b"OPA1": bad.append("暗号化されていない: " + d + "/" + f)
if plan.get("lock") and (os.listdir(os.path.join(out, "pdf")) or os.listdir(os.path.join(out, "html")) or '"news":[]' not in txt):
    bad.append("合言葉つきなのに、読める形のファイルがある")
if not (os.path.getsize(os.path.join(out, "index.html")) and os.path.getsize(os.path.join(out, "catalog.js"))): bad.append("本体がない")
print("\n".join(bad)); sys.exit(1 if bad else 0)
PY
n=$(python3 -c "import json;print(len(json.load(open('$HERE/plan.json'))['publish']))")
cd "$OUT" && git init -q -b main && git add -A
git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q -m "自動更新：確認リストに合わせて掲載を更新（公開$n枚）${COMMIT_TRAILER:+

$COMMIT_TRAILER}"
git remote add origin "$REPO" && git push --force origin main 2>&1 | tail -1
[ "$(git ls-remote origin refs/heads/main | cut -f1)" = "$(git rev-parse HEAD)" ] && echo "PUBLISHED $n" || { echo "push失敗"; exit 1; }
