#!/usr/bin/env python3
"""確認リストとDriveの状態から、何を公開するかを決める。
  python3 plan.py rows.json drive.json            → plan.json を書き、変更の有無を表示
  python3 plan.py --news plan.json                → 組み立ての前に news.json へ1行足す
  python3 plan.py --state plan.json               → 公開が成功したあと state.json を更新
rows.json : 確認リストの行の配列（A列からO列まで、列の順のまま）。A〜C は [テーマ, エビデンス確認, ハルシネーション確認]。「HTML版は最新か」の列は見出しの名前で探す。
            見出し行を必ず含める。「公開範囲」の列は見出しの名前で探す（今はM列。途中の空欄は null で埋めて列の位置を保つこと）
drive.json: Driveの検索結果の files の配列（id, title, parentId, modifiedTime を使う）
掲載の基準: エビデンス確認＝済、ハルシネーション確認＝済、HTML版は最新か＝最新 の3つがそろい、スマホ版PDFがDriveにあること。
公開範囲  : 「公開範囲」の列が「管理者」の行は、公開側には出さず、暗号化して管理者のみに出す（済・最新でなくても出す。下書きを自分で見るため）。
            鍵（keys.json）が未登録のあいだは、管理者の行はどこにも出さない。
"""
import sys, os, re, json, hashlib, datetime, zoneinfo, secrets
ADM_FMT = 1   # 管理者のみのシートの保存形式。変えたら全部を暗号化し直す
HERE = os.path.dirname(os.path.abspath(__file__))
J = lambda n: os.path.join(HERE, n)
load = lambda p: json.load(open(p, encoding="utf-8"))
def dump(o, p): json.dump(o, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

def pick(entry, files, folder):
    c = [f for f in files if f.get("title", "").endswith("スマホ版.pdf") and not f.get("trashed")
         and all(m in f["title"] for m in entry["match"]) and not any(x in f["title"] for x in entry.get("exclude", []))]
    inf = [f for f in c if f.get("parentId") == folder]
    c = inf or c          # 「スマホ版」フォルダにあるものを優先。なければ他の場所
    return max(c, key=lambda f: f.get("modifiedTime", "")) if c else None

def make(rows_p, drive_p):
    conf, state = load(J("config.json")), load(J("state.json"))
    allrows = load(rows_p)
    head = [[str(c or "").strip() for c in r] for r in allrows if r and r[0] == "テーマ"]
    if not head or "公開範囲" not in head[0]:   # この列を読み落とすと、管理者のみのシートを公開してしまう。必ず止める
        print("changed: STOP（確認リストの見出しに「公開範囲」の列が見当たらない。A1:O200 を見出し行ごと読むこと）"); sys.exit(2)
    SC = head[0].index("公開範囲")
    if head[0][:3] != ["テーマ", "エビデンス確認", "ハルシネーション確認"] or "HTML版は最新か" not in head[0]:
        print("changed: STOP（確認リストの列の並びが変わっている。見出し: %s）" % "、".join(head[0][:8])); sys.exit(2)
    LC = head[0].index("HTML版は最新か")   # 掲載の基準の3つ目。2026-12-03 Akaneの指示で「PDFは最新か」から変更。見出しの名前で探す
    rows = [r for r in allrows if r and r[0] and r[0] != "テーマ"]
    files = load(drive_p)
    kid = load(J("keys.json"))["kid"] if os.path.exists(J("keys.json")) else None
    hmap = load(J("html.json")) if os.path.exists(J("html.json")) else {}
    if len(rows) < 10 or len(files) < 5:   # 読み取りに失敗したまま進むと全部消してしまうので止める
        print("changed: STOP（確認リストかDriveの読み取りが少なすぎる。rows=%d files=%d）" % (len(rows), len(files))); sys.exit(2)
    by_theme = {s["theme"]: (i, s) for i, s in enumerate(conf["sheets"])}
    pub, blocked, unknown, nokey = [], [], [], []
    for r in rows:
        r = list(r) + [None] * (max(SC, LC) + 8)
        sc = "adm" if str(r[SC] or "").strip().startswith("管理者") else "pub"
        theme, ok = r[0].strip(), (sc == "adm" or (r[1] == "済" and r[2] == "済" and r[LC] == "最新"))
        if not ok:
            continue
        if sc == "adm" and not kid:      # 鍵がないうちは暗号化できない。公開側にも出さない
            nokey.append(theme); continue
        short = re.sub(r"（[^（）]*）$", "", theme)   # 末尾のかっこ書き（出典名など）を外した名前でも探す
        if theme in by_theme:
            i, s = by_theme[theme]
        elif short in by_theme:
            i, s = by_theme[short]
        else:   # 設定にないテーマは「その他」に入れる
            i, s = 900, {"id": "x" + hashlib.sha1(theme.encode()).hexdigest()[:6], "cat": "etc", "name": short, "sub": "", "theme": theme, "match": [short]}
            unknown.append(theme)
        f = pick(s, files, conf["driveSmartphoneFolder"])
        if not f:
            blocked.append(theme); continue
        old = state["published"].get(s["id"])
        same = bool(old) and old.get("driveId") == f["id"] and old.get("modified") == f.get("modifiedTime") and old.get("scope", "pub") == sc
        e = {"id": s["id"], "cat": s["cat"], "name": s["name"], "sub": s["sub"], "order": i, "title": f["title"],
             "driveId": f["id"], "modified": f.get("modifiedTime"), "scope": sc, "was": old.get("scope", "pub") if old else None}
        if sc == "adm":
            hm, hp = hmap.get(s["id"]), J(os.path.join("html", s["id"] + ".html"))
            e["hsig"] = hashlib.sha1(open(hp, "rb").read()).hexdigest()[:8] if hm and os.path.exists(hp) and hm.get("driveId") == f["id"] and hm.get("modified") == f.get("modifiedTime") else None
            same = same and old.get("hsig") == e["hsig"] and old.get("fmt") == ADM_FMT and old.get("kid") == kid and bool(old.get("fid"))
            e["fid"] = old["fid"] if same else secrets.token_hex(8)   # 置き場所の名前。中身が変わるたびに新しくする
            e["fmt"], e["kid"] = ADM_FMT, kid
        e["action"] = "add" if not old else ("keep" if same else "update")
        pub.append(e)
    ids = {e["id"] for e in pub}
    names = {s["id"]: s["name"] for s in conf["sheets"]}
    remove = [{"id": k, "name": v.get("name") or names.get(k, k), "scope": v.get("scope", "pub")} for k, v in state["published"].items() if k not in ids]
    plan = {"publish": pub, "remove": remove, "blocked": blocked, "unknown": unknown, "nokey": nokey,
            "changed": bool(remove) or any(e["action"] != "keep" for e in pub)}
    if len(remove) > 3 or (state["published"] and not pub):   # 一度に大きく減るのは読み違いの疑い。人に確認する
        dump(plan, J("plan.json"))
        print("changed: STOP（一度に %d 枚の掲載をやめる計画になった。自動では進めない）" % len(remove)); sys.exit(2)
    dump(plan, J("plan.json"))
    print("changed:", plan["changed"])
    lab = {"pub": "公開", "adm": "管理者のみ"}
    for e in pub:
        if e["action"] != "keep": print(" ", e["action"], e["id"], e["name"], "[" + lab[e["scope"]] + "]", "←", e["title"], e["driveId"])
        if e["was"] and e["was"] != e["scope"]: print("    公開範囲の変更:", e["name"], lab[e["was"]], "→", lab[e["scope"]])
    for e in remove: print("  remove", e["id"], e["name"], "[" + lab[e["scope"]] + "]")
    print("  公開 %d 枚／管理者のみ %d 枚" % (sum(e["scope"] == "pub" for e in pub), sum(e["scope"] == "adm" for e in pub)))
    if nokey: print("  公開範囲が「管理者」だが、鍵が未登録のためどこにも出していない:", "、".join(nokey))
    stale = [e["name"] for e in pub if e["id"] in hmap and (hmap[e["id"]].get("driveId") != e["driveId"] or hmap[e["id"]].get("modified") != e["modified"])]
    if stale: print("  PDFが新しくなったためHTML版を外しPDF表示に戻した（HTML版の作り直しが必要）:", "、".join(stale))
    if blocked: print("  基準は満たすがスマホ版PDFが見つからない:", "、".join(blocked))
    if unknown: print("  設定にないテーマ（その他に入れた）:", "、".join(unknown))

def news(plan_p):
    plan, news = load(plan_p), load(J("news.json"))
    d = datetime.datetime.now(zoneinfo.ZoneInfo("Asia/Tokyo")).strftime("%Y.%m.%d")
    # Newsは誰でも見られる。管理者のみのシートの名前は書かない
    P = [e for e in plan["publish"] if e.get("scope", "pub") == "pub"]
    add = [e["name"] for e in P if e["action"] == "add" or (e["action"] == "update" and e.get("was") == "adm")]
    upd = [e["name"] for e in P if e["action"] == "update" and e.get("was") != "adm"]
    rem = [e["name"] for e in plan["remove"] if e.get("scope", "pub") == "pub"]
    hid = [e["name"] for e in plan["publish"] if e.get("scope") == "adm" and e.get("was") == "pub"]
    new = []
    if add: new.append({"d": d, "t": "「" + "」「".join(add) + "」を追加しました"})
    if upd: new.append({"d": d, "t": "「" + "」「".join(upd) + "」を更新しました"})
    if rem: new.append({"d": d, "t": "「" + "」「".join(rem) + "」は内容を確認中のため、掲載を一時止めています"})
    if hid: new.append({"d": d, "t": "「" + "」「".join(hid) + "」の掲載を止めています"})
    dump(new + news, J("news.json"))
    print("news +", len(new))

def state(plan_p):
    plan = load(plan_p)
    keep = ["driveId", "modified", "name", "scope", "fid", "hsig", "fmt", "kid"]
    dump({"published": {e["id"]: {k: e[k] for k in keep if k in e} for e in plan["publish"]}}, J("state.json"))
    print("state:", len(plan["publish"]), "枚")

if __name__ == "__main__":
    if sys.argv[1] == "--news": news(sys.argv[2])        # 組み立ての前：Newsを足す
    elif sys.argv[1] == "--state": state(sys.argv[2])    # 公開が成功した後：公開中の記録を更新
    else: make(sys.argv[1], sys.argv[2])
