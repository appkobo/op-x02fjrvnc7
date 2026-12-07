#!/usr/bin/env python3
"""確認リストとDriveの状態から、何を公開するかを決める。
  python3 plan.py rows.json drive.json            → plan.json を書き、変更の有無を表示
  python3 plan.py --news plan.json                → 組み立ての前に news.json へ1行足す
  python3 plan.py --state plan.json               → 公開が成功したあと state.json を更新
rows.json : 確認リストの行の配列（A列からO列まで、列の順のまま）。A〜C は [テーマ, エビデンス確認, ハルシネーション確認]。「HTML版は最新か」の列は見出しの名前で探す。
            見出し行を必ず含める。「公開範囲」の列は見出しの名前で探す（今はM列。途中の空欄は null で埋めて列の位置を保つこと）
drive.json: Driveの検索結果の files の配列（id, title, parentId, modifiedTime を使う）
掲載の基準: エビデンス確認＝済、ハルシネーション確認＝済、HTML版は最新か＝最新 の3つがそろっていること。
            DriveにスマホPDFがあればPDF（＋取り込み済みのHTML版）で載せる。PDFがなく、「HTML版のリンク」の列にアーティファクトのリンクがあれば、HTML版だけで載せる（2026-12-07 Akaneの指示）。
            設定（config.json）のシートに "skipEvidence": true があるものは、エビデンス確認を見ない（Akaneがシートごとに指示したものだけ）。
HTML版だけ: 1回目の実行で「changed: FETCH」と取り込むページの一覧が出る。htmlsrc/<id>.html に保存してから `--fetched` を付けてもう一度実行する。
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

def html_check(path):
    """取り込んだHTML版が載せられる形か。だめなら理由を返す"""
    s = open(path, encoding="utf-8", errors="replace").read()
    s = re.sub(r'<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>', "", s)
    if 'id="mw"' not in s or "wtop" not in s: return "one-pagerのHTML版の形ではない"
    if re.search(r'(?:src|href)\s*=\s*["\'](?!#|data:)', s): return "外部のファイルを参照している"
    if len(s) < 2000: return "中身が短すぎる"
    return None

def make(rows_p, drive_p, fetched=False):
    conf, state = load(J("config.json")), load(J("state.json"))
    allrows = load(rows_p)
    head = [[str(c or "").strip() for c in r] for r in allrows if r and r[0] == "テーマ"]
    if not head or "公開範囲" not in head[0]:   # この列を読み落とすと、管理者のみのシートを公開してしまう。必ず止める
        print("changed: STOP（確認リストの見出しに「公開範囲」の列が見当たらない。A1:O200 を見出し行ごと読むこと）"); sys.exit(2)
    SC = head[0].index("公開範囲")
    if head[0][:3] != ["テーマ", "エビデンス確認", "ハルシネーション確認"] or "HTML版は最新か" not in head[0]:
        print("changed: STOP（確認リストの列の並びが変わっている。見出し: %s）" % "、".join(head[0][:8])); sys.exit(2)
    HC = head[0].index("HTML版のリンク") if "HTML版のリンク" in head[0] else None   # HTML版だけで載せるときの取り込み元
    LC = head[0].index("HTML版は最新か")   # 掲載の基準の3つ目。2026-12-03 Akaneの指示で「PDFは最新か」から変更。見出しの名前で探す
    rows = [r for r in allrows if r and r[0] and r[0] != "テーマ"]
    files = load(drive_p)
    kid = load(J("keys.json"))["kid"] if os.path.exists(J("keys.json")) else None
    hmap = load(J("html.json")) if os.path.exists(J("html.json")) else {}
    if len(rows) < 10 or len(files) < 5:   # 読み取りに失敗したまま進むと全部消してしまうので止める
        print("changed: STOP（確認リストかDriveの読み取りが少なすぎる。rows=%d files=%d）" % (len(rows), len(files))); sys.exit(2)
    by_theme = {s["theme"]: (i, s) for i, s in enumerate(conf["sheets"])}
    pub, blocked, unknown, nokey, fetch, hbad = [], [], [], [], [], []
    for r in rows:
        r = list(r) + [None] * (max(SC, LC, HC or 0) + 8)
        sc = "adm" if str(r[SC] or "").strip().startswith("管理者") else "pub"
        theme = r[0].strip()
        short = re.sub(r"（[^（）]*）$", "", theme)   # 末尾のかっこ書き（出典名など）を外した名前でも探す
        bare = re.sub(r"\s*チェックシート$", "", short)   # 題名から「チェックシート」を外した名前でも探す
        known = next((by_theme[k] for k in (theme, short, bare) if k in by_theme), None)
        skip_ev = bool(known and known[1].get("skipEvidence"))   # Akaneが「エビデンス確認なしで載せてよい」と指示したシートだけ
        ok = sc == "adm" or ((r[1] == "済" or skip_ev) and r[2] == "済" and r[LC] == "最新")
        if not ok:
            continue
        if sc == "adm" and not kid:      # 鍵がないうちは暗号化できない。公開側にも出さない
            nokey.append(theme); continue
        if known:
            i, s = known
        else:   # 設定にないテーマは「その他」に入れる
            i, s = 900, {"id": "x" + hashlib.sha1(theme.encode()).hexdigest()[:6], "cat": "etc", "name": bare, "sub": "", "theme": theme, "match": [short]}
            unknown.append(theme)
        f = pick(s, files, conf["driveSmartphoneFolder"])
        old = state["published"].get(s["id"])
        if not f:
            # PDFがない：HTML版のリンクがあれば、HTML版だけで載せる（公開のシートだけ。管理者のみは未対応）
            m = re.search(r"claude\.ai/(?:code/)?artifact/([A-Za-z0-9-]+)", json.dumps(r[HC], ensure_ascii=False)) if HC is not None and r[HC] else None
            if not m or sc != "pub":
                blocked.append(theme); continue
            src = J(os.path.join("htmlsrc", s["id"] + ".html"))
            fetch.append({"id": s["id"], "name": s["name"], "slug": m.group(1), "to": "htmlsrc/" + s["id"] + ".html"})
            e = {"id": s["id"], "cat": s["cat"], "name": s["name"], "sub": s["sub"], "order": i, "title": "", "driveId": None, "modified": None,
                 "scope": sc, "was": old.get("scope", "pub") if old else None, "src": "html", "link": m.group(1)}
            if os.path.exists(src):
                why = html_check(src)
                if why:
                    hbad.append("%s（%s）" % (theme, why))
                    if not (old and old.get("src") == "html"): continue
                    e["hsrc"], e["action"] = old.get("hsrc"), "keep"     # 取り込んだものがおかしいときは、公開中のものを残す
                else:
                    e["hsrc"] = hashlib.sha1(open(src, "rb").read()).hexdigest()[:12]
                    e["action"] = "add" if not old else ("keep" if old.get("src") == "html" and old.get("hsrc") == e["hsrc"] else "update")
            elif old and old.get("src") == "html":
                e["hsrc"], e["action"] = old.get("hsrc"), "keep"         # 取り込めなかったときは、公開中のものを残す（掲載を止めない）
                if fetched: hbad.append("%s（取り込めなかった。公開中の版のまま）" % theme)
            else:
                if fetched: hbad.append("%s（取り込めなかった）" % theme)
                continue
            pub.append(e); continue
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
    if fetch and not fetched:   # HTML版だけのシートがある。取り込んでから判定し直す
        dump({"fetch": fetch}, J("plan.json"))
        print("changed: FETCH")
        print("  次のHTML版を取り込み、`python3 plan.py rows.json drive.json --fetched` をもう一度実行する:")
        for x in fetch: print("   ", x["name"], "slug=" + x["slug"], "→", x["to"])
        return
    plan = {"publish": pub, "remove": remove, "blocked": blocked, "unknown": unknown, "nokey": nokey, "hbad": hbad,
            "changed": bool(remove) or any(e["action"] != "keep" for e in pub)}
    if len(remove) > 3 or (state["published"] and not pub):   # 一度に大きく減るのは読み違いの疑い。人に確認する
        dump(plan, J("plan.json"))
        print("changed: STOP（一度に %d 枚の掲載をやめる計画になった。自動では進めない）" % len(remove)); sys.exit(2)
    dump(plan, J("plan.json"))
    print("changed:", plan["changed"])
    lab = {"pub": "公開", "adm": "管理者のみ"}
    for e in pub:
        if e["action"] != "keep": print(" ", e["action"], e["id"], e["name"], "[" + lab[e["scope"]] + "]", "←", ("HTML版のみ " + e["link"]) if e.get("src") == "html" else e["title"], e["driveId"] or "")
        if e["was"] and e["was"] != e["scope"]: print("    公開範囲の変更:", e["name"], lab[e["was"]], "→", lab[e["scope"]])
    for e in remove: print("  remove", e["id"], e["name"], "[" + lab[e["scope"]] + "]")
    print("  公開 %d 枚／管理者のみ %d 枚" % (sum(e["scope"] == "pub" for e in pub), sum(e["scope"] == "adm" for e in pub)))
    if nokey: print("  公開範囲が「管理者」だが、鍵が未登録のためどこにも出していない:", "、".join(nokey))
    honly = [e["name"] for e in pub if e.get("src") == "html"]
    if honly: print("  HTML版だけで載せているもの:", "、".join(honly))
    if hbad: print("  HTML版を載せられなかった・更新できなかったもの:", "、".join(hbad))
    stale = [e["name"] for e in pub if e.get("src") != "html" and e["id"] in hmap and (hmap[e["id"]].get("driveId") != e["driveId"] or hmap[e["id"]].get("modified") != e["modified"])]
    if stale: print("  PDFが新しくなったためHTML版を外しPDF表示に戻した（HTML版の作り直しが必要）:", "、".join(stale))
    if blocked: print("  基準は満たすが、スマホ版PDFもHTML版のリンクもなく載せられない:", "、".join(blocked))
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
    keep = ["driveId", "modified", "name", "scope", "fid", "hsig", "fmt", "kid", "src", "hsrc", "link"]
    dump({"published": {e["id"]: {k: e[k] for k in keep if k in e} for e in plan["publish"]}}, J("state.json"))
    print("state:", len(plan["publish"]), "枚")

if __name__ == "__main__":
    if sys.argv[1] == "--news": news(sys.argv[2])        # 組み立ての前：Newsを足す
    elif sys.argv[1] == "--state": state(sys.argv[2])    # 公開が成功した後：公開中の記録を更新
    else: make(sys.argv[1], sys.argv[2], "--fetched" in sys.argv)
