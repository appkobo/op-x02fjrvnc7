#!/usr/bin/env python3
"""確認リストとDriveの状態から、何を公開するかを決める。
  python3 plan.py rows.json drive.json            → plan.json を書き、変更の有無を表示
  python3 plan.py --news plan.json                → 組み立ての前に news.json へ1行足す
  python3 plan.py --state plan.json               → 公開が成功したあと state.json を更新
rows.json : 確認リストの行の配列（A列からQ列まで、列の順のまま）。A〜C は [テーマ, エビデンス確認, ハルシネーション確認]。「HTML版は最新か」の列は見出しの名前で探す。
            見出し行を必ず含める。「公開範囲」の列は見出しの名前で探す（今はM列。途中の空欄は null で埋めて列の位置を保つこと）
drive.json: Driveの検索結果の files の配列（id, title, parentId, modifiedTime を使う）
掲載の基準: エビデンス確認＝済、ハルシネーション確認＝済、HTML版は最新か＝最新 の3つがそろっていること。
            HTML版の元は「HTML版のリンク」の列のアーティファクト。Driveにスマホ版PDFがあれば、PDFも付けて載せる（アプリで切り替えられる）。PDFがなければHTML版だけで載せる（2026-12-07 Akaneの指示）。
            sitekey.json（サイト全体の合言葉の鍵）があるときは、公開のシートもすべて暗号化して s/ に置く（2026-12-07 Akaneの指示）。
            設定（config.json）のシートに "skipEvidence": true があるものは、エビデンス確認を見ない（Akaneがシートごとに指示したものだけ）。
HTML版    : 1回目の実行で「changed: FETCH」と取り込むページの一覧が出る。htmlsrc/<id>.html に保存してから `--fetched` を付けてもう一度実行する。
公開範囲  : 「公開範囲」の列が「管理者」の行は、公開側には出さず、暗号化して管理者のみに出す（済・最新でなくても出す。下書きを自分で見るため）。
            鍵（keys.json）が未登録のあいだは、管理者の行はどこにも出さない。
"""
import sys, os, re, json, hashlib, datetime, zoneinfo, secrets
KEEP = ["driveId", "modified", "name", "scope", "fid", "fmt", "kid", "src", "hsrc", "link", "enc", "qok", "fok", "mh"]   # state.json に残す項目
ADM_FMT = 2   # 管理者のみのシートの保存形式。変えたら全部を暗号化し直す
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
    s = re.sub(r'<a\b[^>]*href\s*=\s*["\']https://claude\.ai/(?:code/)?artifact/[^"\']*["\'][^>]*>(.*?)</a>', r"\1", s, flags=re.S)   # ほかのシートのアーティファクトへのリンクは、組み立てで外す（build.py clean_html）
    if 'id="mw"' not in s or "wtop" not in s: return "one-pagerのHTML版の形ではない"
    if re.search(r'(?:src|href)\s*=\s*["\'](?!#|data:)', s): return "外部のファイルを参照している"
    if len(s) < 2000: return "中身が短すぎる"
    return None

def make(rows_p, drive_p, fetched=False):
    conf, state = load(J("config.json")), load(J("state.json"))
    allrows = load(rows_p)
    head = [[str(c or "").strip() for c in r] for r in allrows if r and r[0] == "テーマ"]
    if not head or "公開範囲" not in head[0]:   # この列を読み落とすと、管理者のみのシートを公開してしまう。必ず止める
        print("changed: STOP（確認リストの見出しに「公開範囲」の列が見当たらない。A1:Q200 を見出し行ごと読むこと）"); sys.exit(2)
    SC = head[0].index("公開範囲")
    if head[0][:3] != ["テーマ", "エビデンス確認", "ハルシネーション確認"] or "HTML版は最新か" not in head[0]:
        print("changed: STOP（確認リストの列の並びが変わっている。見出し: %s）" % "、".join(head[0][:8])); sys.exit(2)
    HC = head[0].index("HTML版のリンク") if "HTML版のリンク" in head[0] else None   # HTML版だけで載せるときの取り込み元
    LC = head[0].index("HTML版は最新か")   # 掲載の基準の3つ目。2026-12-03 Akaneの指示で「PDFは最新か」から変更。見出しの名前で探す
    FC = head[0].index("フロー確認") if "フロー確認" in head[0] else None   # かんたんフローを全員に出す基準（2026-12-16）。「済」のシートだけ。列がなければ全部が試作のまま
    TC = head[0].index("テスト確認") if "テスト確認" in head[0] else None   # 確認テストを全員に出す基準（2026-12-09 Akaneの指示）。「済」のシートだけ。列がなければ全部が試作のまま
    rows = [r for r in allrows if r and r[0] and r[0] != "テーマ"]
    files = load(drive_p)
    kid = load(J("keys.json"))["kid"] if os.path.exists(J("keys.json")) else None
    if len(rows) < 10 or len(files) < 5:   # 読み取りに失敗したまま進むと全部消してしまうので止める
        print("changed: STOP（確認リストかDriveの読み取りが少なすぎる。rows=%d files=%d）" % (len(rows), len(files))); sys.exit(2)
    by_theme = {s["theme"]: (i, s) for i, s in enumerate(conf["sheets"])}
    pub, blocked, unknown, nokey, fetch, hbad, todo = [], [], [], [], [], [], []
    skid = load(J("sitekey.json"))["kid"] if os.path.exists(J("sitekey.json")) else None   # サイト全体の合言葉の鍵。あれば公開のシートも暗号化して置く
    for r in rows:
        r = list(r) + [None] * (max(SC, LC, HC or 0, TC or 0, FC or 0) + 8)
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
        m = re.search(r"claude\.ai/(?:code/)?artifact/([A-Za-z0-9-]+)", json.dumps(r[HC], ensure_ascii=False)) if HC is not None and r[HC] else None
        if not f and not m:
            blocked.append(theme); continue
        # 暗号化して置くか：管理者のみは a/（管理者の鍵）、公開のシートはサイト全体の合言葉があれば s/（サイトの鍵）
        enc = "a" if sc == "adm" else ("s" if skid else None)
        k = kid if sc == "adm" else skid
        e = {"id": s["id"], "cat": s["cat"], "name": s["name"], "sub": s["sub"], "order": i, "title": f["title"] if f else "",
             "driveId": f["id"] if f else None, "modified": f.get("modifiedTime") if f else None, "scope": sc, "was": old.get("scope", "pub") if old else None}
        if not f: e["src"] = "html"          # PDFがなく、HTML版だけで載せるシート
        src = J(os.path.join("htmlsrc", s["id"] + ".html"))
        if m:
            # HTML版の元はアーティファクト。毎回取り込み、中身（ハッシュ）が変わっていたら更新する
            e["link"] = m.group(1)
            fetch.append({"id": s["id"], "name": s["name"], "slug": m.group(1), "to": "htmlsrc/" + s["id"] + ".html"})
            why = html_check(src) if os.path.exists(src) else ("取り込めなかった" if fetched else None)
            if os.path.exists(src) and not why:
                e["hsrc"] = hashlib.sha1(open(src, "rb").read()).hexdigest()[:12]
            else:
                e["hsrc"] = old.get("hsrc") if old else None     # 取り込めない・形がおかしいときは、公開中のHTML版を前の版のまま使う
                if why: hbad.append("%s（%s）" % (theme, why))
        okfile = os.path.exists(src) and e.get("hsrc") and not html_check(src)
        same = bool(old) and old.get("driveId") == e["driveId"] and old.get("modified") == e["modified"] and old.get("scope", "pub") == sc \
            and old.get("hsrc") == e.get("hsrc") and old.get("src") == e.get("src")
        if enc:
            same = same and old.get("enc") == enc and old.get("fmt") == ADM_FMT and old.get("kid") == k and bool(old.get("fid"))
            e["enc"], e["fmt"], e["kid"] = enc, ADM_FMT, k
            # 分類・名前・補足は暗号化したファイルの中に入っている。中身が同じでも、ここが変われば作り直す
            # （前の記録に mh がないとき：自動で番号が付いたシートは「その他」で作られているので、いま「その他」でなければ作り直す）
            e["mh"] = hashlib.sha1(json.dumps([s["cat"], s["name"], s["sub"]], ensure_ascii=False).encode()).hexdigest()[:10]
            if same and old.get("mh", None if (s["id"].startswith("x") and s["cat"] != "etc") else e["mh"]) != e["mh"]:
                same = False; e["quiet"] = True      # 中身は変わっていないので、お知らせには「更新」と出さない
            e["fid"] = old["fid"] if same else secrets.token_hex(8)   # 置き場所の名前。中身が変わるたびに新しくする
        else:
            same = same and not old.get("enc")
        e["action"] = "add" if not old else ("keep" if same else "update")
        if e["action"] != "keep" and not okfile:
            if not f:      # HTML版だけのシートを作り直す必要があるのに、HTML版が手元にない
                if old and old.get("scope", "pub") == sc and old.get("enc") == enc and (not enc or old.get("kid") == k):
                    e = dict(e, **{x: old[x] for x in KEEP if x in old}); e["action"] = "keep"   # 公開中のものをそのまま残す
                    if "mh" not in old: e.pop("mh", None)    # 作り直せなかったので、次の回にもう一度試す
                else:
                    continue
            else:
                e["hsrc"] = None     # PDFだけで載せる。HTML版は次に取り込めたときに付く
        if e["action"] != "keep" and f:   # PDFの元が要る。公開中のサイトに同じものが平文であればそこから、なければDriveから
            onmain = bool(old) and not old.get("enc") and old.get("driveId") == e["driveId"] and old.get("modified") == e["modified"] and old.get("src") != "html"
            todo.append({"id": s["id"], "name": s["name"], "how": "main" if onmain else "drive", "driveId": e["driveId"]})
        elif e["action"] == "keep" and f and not enc:
            todo.append({"id": s["id"], "name": s["name"], "how": "main", "driveId": e["driveId"]})
        # 確認テスト：「テスト確認＝済」で、問題のファイルがあるものだけ全員に出す。管理者のみのシートのテストは出さない
        e["qok"] = bool(TC is not None and str(r[TC] or "").strip() == "済" and sc == "pub" and os.path.exists(J(os.path.join("quiz", s["id"] + ".json"))))
        e["qwas"] = bool(old and old.get("qok"))
        e["fok"] = bool(FC is not None and str(r[FC] or "").strip() == "済" and sc == "pub" and os.path.exists(J(os.path.join("flow", s["id"] + ".json"))))
        e["fwas"] = bool(old and old.get("fok"))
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
    plan = {"publish": pub, "remove": remove, "blocked": blocked, "unknown": unknown, "nokey": nokey, "hbad": hbad, "todo": todo, "lock": bool(skid),
            "changed": bool(remove) or any(e["action"] != "keep" for e in pub) or any(e["qok"] != e["qwas"] for e in pub) or any(e["fok"] != e["fwas"] for e in pub)}
    # 論文ピックアップ（papers/）：中身が前回の公開から変わっていれば公開し直す。新しく入った週はNewsに使う
    import papers as PP
    plan["phash"] = PP.phash()
    seenw = set(state.get("pweeks") or [])
    plan["pweeks"] = [f[:-5] for f in PP.files()]
    plan["pnew"] = [w for w in plan["pweeks"] if w not in seenw] if "pweeks" in state else []
    plan["ptrial"] = bool((conf.get("papers") or {}).get("trial", True))
    if plan["phash"] != state.get("phash", PP.phash() if not PP.files() else ""):
        plan["changed"] = True
    # かんたんフロー（flow/）の中身と、アプリ本体（src/・build.py の版）が変わったときも公開し直す
    hh = hashlib.sha1()
    for dn in ("flow", "src"):
        for root, _, fs in sorted(os.walk(J(dn))):
            for fn in sorted(fs):
                hh.update(fn.encode()); hh.update(open(os.path.join(root, fn), "rb").read())
    hh.update((re.search(r'VERSION = "([^"]*)"', open(J("build.py"), encoding="utf-8").read()) or [0, ""])[1].encode())
    plan["ahash"] = hh.hexdigest()[:12]
    if plan["ahash"] != state.get("ahash"):
        plan["changed"] = True
    # 分類・名前・並びの設定（config.json）が変わったときも公開し直す
    plan["chash"] = hashlib.sha1(json.dumps([conf.get("cats"), [[s.get(k) for k in ("id", "cat", "name", "sub")] for s in conf["sheets"]]], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
    if plan["chash"] != state.get("chash"):
        plan["changed"] = True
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
    if plan["changed"] and todo:
        print("  pdfs/<id>.pdf にそろえるPDF:")
        for t in todo: print("    %s.pdf ← %s （%s）" % (t["id"], "公開中のサイト: git show origin/main:pdf/%s.pdf" % t["id"] if t["how"] == "main" else "Drive: " + t["driveId"], t["name"]))
    if skid: print("  サイト全体に合言葉あり（公開のシートも暗号化して置く）")
    honly = [e["name"] for e in pub if e.get("src") == "html"]
    if honly: print("  HTML版だけで載せているもの:", "、".join(honly))
    if hbad: print("  HTML版を載せられなかった・更新できなかったもの:", "、".join(hbad))
    nohtml = [e["name"] for e in pub if e.get("src") != "html" and not e.get("hsrc")]
    if nohtml: print("  HTML版がなくPDFだけで載せているもの:", "、".join(nohtml))
    if blocked: print("  基準は満たすが、スマホ版PDFもHTML版のリンクもなく載せられない:", "、".join(blocked))
    if unknown: print("  設定にないテーマ（その他に入れた）:", "、".join(unknown))
    qon, qoff = [e["name"] for e in pub if e["qok"] and not e["qwas"]], [e["name"] for e in pub if e["qwas"] and not e["qok"]]
    if qon: print("  確認テストを全員に出す（テスト確認＝済）:", "、".join(qon))
    if qoff: print("  確認テストを試作に戻す（テスト確認が済でなくなった）:", "、".join(qoff))
    print("  確認テスト：全員に出しているもの %d、試作のままのもの %d" % (sum(e["qok"] for e in pub), sum(os.path.exists(J(os.path.join("quiz", e["id"] + ".json"))) and not e["qok"] for e in pub)))
    print("  かんたんフロー：全員に出しているもの %d、試作のままのもの %d" % (sum(e["fok"] for e in pub), sum(os.path.exists(J(os.path.join("flow", e["id"] + ".json"))) and not e["fok"] for e in pub)))

def news(plan_p):
    plan, news = load(plan_p), load(J("news.json"))
    d = datetime.datetime.now(zoneinfo.ZoneInfo("Asia/Tokyo")).strftime("%Y.%m.%d")
    # Newsは誰でも見られる。管理者のみのシートの名前は書かない
    P = [e for e in plan["publish"] if e.get("scope", "pub") == "pub"]
    add = [e["name"] for e in P if e["action"] == "add" or (e["action"] == "update" and e.get("was") == "adm")]
    upd = [e["name"] for e in P if e["action"] == "update" and e.get("was") != "adm" and not e.get("quiet")]
    rem = [e["name"] for e in plan["remove"] if e.get("scope", "pub") == "pub"]
    hid = [e["name"] for e in plan["publish"] if e.get("scope") == "adm" and e.get("was") == "pub"]
    new = []
    if add: new.append({"d": d, "t": "「" + "」「".join(add) + "」を追加しました"})
    if upd: new.append({"d": d, "t": "「" + "」「".join(upd) + "」を更新しました"})
    if rem: new.append({"d": d, "t": "「" + "」「".join(rem) + "」は内容を確認中のため、掲載を一時止めています"})
    if hid: new.append({"d": d, "t": "「" + "」「".join(hid) + "」の掲載を止めています"})
    if plan.get("pnew") and not plan.get("ptrial"):
        fl = sorted({"総合診療" if w.endswith("-gp") else "内分泌・代謝" for w in plan["pnew"]}, reverse=True)
        new.append({"d": d, "t": "今週の論文（" + "、".join(fl) + "）を追加しました"})
    fon = [e["name"] for e in P if e.get("fok") and not e.get("fwas")]
    if fon: new.append({"d": d, "t": "「" + "」「".join(fon) + "」に「かんたんフロー」を追加しました"})
    qon = [e["name"] for e in P if e.get("qok") and not e.get("qwas")]
    if qon: new.append({"d": d, "t": "「" + "」「".join(qon) + "」に確認テストを追加しました"})
    dump(new + news, J("news.json"))
    print("news +", len(new))

def state(plan_p):
    plan = load(plan_p)
    st = {"published": {e["id"]: {k: e[k] for k in KEEP if k in e} for e in plan["publish"]}}
    for k in ("phash", "pweeks", "chash", "ahash"):
        if k in plan: st[k] = plan[k]
    dump(st, J("state.json"))
    print("state:", len(plan["publish"]), "枚")

if __name__ == "__main__":
    if sys.argv[1] == "--news": news(sys.argv[2])        # 組み立ての前：Newsを足す
    elif sys.argv[1] == "--state": state(sys.argv[2])    # 公開が成功した後：公開中の記録を更新
    else: make(sys.argv[1], sys.argv[2], "--fetched" in sys.argv)
