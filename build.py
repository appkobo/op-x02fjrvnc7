#!/usr/bin/env python3
"""one-pagerビューア 組み立てスクリプト。
使い方: python3 build.py <PDFのあるフォルダ> <出力フォルダ> <plan.json>
PDFのフォルダには <id>.pdf を置く。載せるシートは plan.json の publish（plan.py が確認リストから作る）。
公開範囲が「管理者」のシートは enc.js で暗号化して a/ に置く（keys.json が必要）。
"""
import sys, os, re, json, shutil, hashlib, subprocess, unicodedata
from PIL import Image, ImageDraw

VERSION = "1.21"
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
PDFJS = os.path.join(HERE, "node_modules", "pdfjs-dist", "build")
CONF = json.load(open(os.path.join(HERE, "config.json"), encoding="utf-8"))
NEWS = json.load(open(os.path.join(HERE, "news.json"), encoding="utf-8"))
CATS = CONF["cats"]
LINKS = CONF["links"]
FEEDBACK = CONF["feedback"]

HEAD = re.compile(r"^\s*(\d{1,2})[.．]\s*(\S.{1,60})$")


def page_texts(path):
    out = subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, check=True).stdout.decode("utf-8", "replace")
    pages = out.split("\f")
    if pages and not pages[-1].strip():
        pages.pop()
    return pages


def clean(t):
    t = unicodedata.normalize("NFKC", t)
    return re.sub(r"\s+", " ", t).strip()


def page_size(path):
    info = subprocess.run(["pdfinfo", path], capture_output=True, check=True).stdout.decode()
    m = re.search(r"Page size:\s+([\d.]+) x ([\d.]+)", info)
    return float(m.group(1)), float(m.group(2))


def icon(size, path, maskable=False):
    im = Image.new("RGB", (size, size), "#16202b")
    d = ImageDraw.Draw(im)
    pad = size * (0.26 if maskable else 0.2)
    w = size - 2 * pad
    x0, y0 = pad + w * 0.12, pad
    x1, y1 = pad + w * 0.88, pad + w
    d.rounded_rectangle([x0, y0, x1, y1], radius=size * 0.05, fill="#ffffff")
    d.rectangle([x0, y0 + w * 0.12, x1, y0 + w * 0.26], fill="#e8833a")
    lw = max(2, int(size * 0.028))
    for i, frac in enumerate([0.42, 0.56, 0.70, 0.84]):
        y = y0 + w * frac
        d.line([x0 + w * 0.1, y, x1 - w * (0.1 if i % 2 == 0 else 0.26), y], fill="#9aa7b4", width=lw)
    im.save(path)


def gitshow(path):
    """公開中のサイト（origin/main）から1ファイル取り出す。なければ None"""
    r = subprocess.run(["git", "-C", HERE, "show", "origin/main:" + path], capture_output=True)
    return r.stdout if r.returncode == 0 else None


def encrypt(data, dst, keyfile="keys.json"):
    tmp = dst + ".plain"
    open(tmp, "wb").write(data)
    try:
        subprocess.run(["node", os.path.join(HERE, "enc.js"), os.path.join(HERE, keyfile), tmp, dst], check=True)
    finally:
        os.remove(tmp)


NOCS = re.compile(r"チ ?ェ ?ッ ?ク ?シ ?ー ?ト")   # 検索の抜粋に出さない語（PDFでは字の間に空きが入ることがある）


def html_sections(hs):
    """HTML版の本文を、検索用に項目ごとの文に分ける（PDFがないシート用）"""
    body = hs[hs.find("<body"):] if "<body" in hs else hs
    body = re.sub(r"<script.*?</script>|<style.*?</style>|<header.*?</header>", " ", body, flags=re.S)
    parts = re.split(r'(?=<[a-z0-9]+[^>]*class="[^"]*\bwunit\b)', body)
    out = []
    for part in parts:
        t = clean(re.sub(r"<[^>]+>", " ", part).replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">"))
        while len(t) > 1400:                      # 長い項目は区切る（抜粋を探しやすくする）
            out.append(t[:1400]); t = t[1400:]
        if len(t) > 3: out.append(t)
    return out or [""]


def clean_html(hs):
    """取り込んだHTML版をサイト用に整える。載せられない形なら None"""
    hs = re.sub(r'<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>', "", hs)      # 外部の書体は読み込まない（圏外でも待たされない）
    hs = hs.replace("<head>", '<head><meta name="robots" content="noindex, nofollow">', 1)
    # ほかのシートの元のアーティファクトへのリンクは、本人しか開けない。リンクを外して文字だけ残す
    hs = re.sub(r'<a\b[^>]*href\s*=\s*["\']https://claude\.ai/(?:code/)?artifact/[^"\']*["\'][^>]*>(.*?)</a>', r"\1", hs, flags=re.S)
    if re.search(r'(?:src|href)\s*=\s*["\'](?!#|data:)', hs) or 'id="mw"' not in hs:   # 外部ファイルを参照するものは使わない
        return None
    return hs


def load_quiz(okids, pubnames):
    """quiz/<シートのid>.json を読み、形を確かめる。おかしければ止める（誤った問題を黙って載せない）"""
    qd, res = os.path.join(HERE, "quiz"), {}
    names = dict({x["id"]: x["name"] for x in CONF["sheets"]}, **pubnames)   # 設定にないシート（その他）は、掲載中の名前を使う
    for fn in sorted(os.listdir(qd)) if os.path.isdir(qd) else []:
        if not fn.endswith(".json"):
            continue
        raw = open(os.path.join(qd, fn), encoding="utf-8").read()
        d, sid = json.loads(raw), fn[:-5]
        if d.get("sheet") != sid:
            sys.exit("確認テスト %s：ファイル名と中のidが合わない" % fn)
        if sid not in names:      # 設定にも掲載中にもないシートのテストは載せない（止めはしない）
            print("確認テスト %s：シートが設定にも掲載中にもないので載せない" % fn)
            continue
        for i, q in enumerate(d["q"]):
            ok = q.get("lv") in ("b", "a") and all(isinstance(q.get(k), str) and q[k].strip() for k in ("q", "ex", "sec", "k"))
            if q.get("t") == "mc":
                ok = ok and isinstance(q.get("c"), list) and len(q["c"]) >= 3 and len(set(q["c"])) == len(q["c"])
            elif q.get("t") == "tf":
                ok = ok and isinstance(q.get("a"), bool)
            elif q.get("t") == "fill":
                ok = ok and isinstance(q.get("a"), list) and q["a"] and all(isinstance(x, str) and x for x in q["a"])
            else:
                ok = False
            if not ok:
                sys.exit("確認テスト %s：%d問目の形がおかしい" % (fn, i + 1))
        res[sid] = {"name": names[sid], "trial": sid not in okids, "h": hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8], "q": d["q"]}
    return res


def load_flow(okids, pubnames):
    """flow/<シートのid>.json（かんたんフロー）を読み、形を確かめる。おかしければ止める。
    中身はシートにある内容を場面ごとに短く並べたもの。「フロー確認＝済」のシートだけ全員に出し、ほかは試作の端末にだけ出る"""
    fd, res = os.path.join(HERE, "flow"), {}
    names = dict({x["id"]: x["name"] for x in CONF["sheets"]}, **pubnames)
    S = lambda v, n: isinstance(v, str) and 0 < len(v.strip()) <= n
    for fn in sorted(os.listdir(fd)) if os.path.isdir(fd) else []:
        if not fn.endswith(".json"):
            continue
        d, sid = json.load(open(os.path.join(fd, fn), encoding="utf-8")), fn[:-5]
        if d.get("sheet") != sid:
            sys.exit("かんたんフロー %s：ファイル名と中のidが合わない" % fn)
        if sid not in names:
            print("かんたんフロー %s：シートが設定にも掲載中にもないので載せない" % fn)
            continue
        sc = d.get("scenes")
        ok = isinstance(sc, list) and 1 <= len(sc) <= 5
        for x in sc if ok else []:
            ok = ok and S(x.get("t"), 24) and isinstance(x.get("steps"), list) and 1 <= len(x["steps"]) <= 8
            for st in x["steps"] if ok else []:
                ok = ok and S(st.get("t"), 40) and S(st.get("sec"), 60) and S(st.get("k"), 40) \
                    and isinstance(st.get("d", []), list) and len(st.get("d", [])) <= 6 and all(S(y, 90) for y in st.get("d", [])) \
                    and isinstance(st.get("br", []), list) and len(st.get("br", [])) <= 5 and all(isinstance(y, list) and len(y) == 2 and S(y[0], 60) and S(y[1], 70) for y in st.get("br", [])) \
                    and ("set" not in st or (S(st["set"], 60) and st["set"].startswith("研修医用＞"))) \
                    and not (set(st) - {"t", "d", "br", "set", "sec", "k"}) and (st.get("d") or st.get("br"))
        if not ok:
            sys.exit("かんたんフロー %s：形がおかしい（場面は5つまで、1場面8手順まで、文の長さに上限がある）" % fn)
        res[sid] = {"name": names[sid], "trial": sid not in okids, "scenes": sc}
    return res


def main():
    pdf_dir, out = sys.argv[1], sys.argv[2]
    if os.path.exists(out):
        shutil.rmtree(out)
    for d in ("pdf", "lib", "html"):
        os.makedirs(os.path.join(out, d))
    kp, sp = os.path.join(HERE, "keys.json"), os.path.join(HERE, "sitekey.json")
    keys = json.load(open(kp, encoding="utf-8")) if os.path.exists(kp) else None       # 管理者のみのシートの鍵
    skeys = json.load(open(sp, encoding="utf-8")) if os.path.exists(sp) else None      # サイト全体の合言葉の鍵
    plan = json.load(open(sys.argv[3], encoding="utf-8"))
    if bool(plan.get("lock")) != bool(skeys):
        sys.exit("plan.json とサイトの鍵の有無が合わない。plan.py からやり直す")
    sheets, index, lists = [], {}, {"a": [], "s": []}
    order = [c["id"] for c in CATS]
    entries = sorted(plan["publish"], key=lambda e: (order.index(e["cat"]), e["order"]))
    if any(e.get("enc") == "a" for e in entries) and not keys:
        sys.exit("管理者のみのシートがあるのに keys.json がない")
    if any(e["action"] == "keep" for e in entries):
        subprocess.run(["git", "-C", HERE, "fetch", "-q", "--depth", "1", "origin", "main"], check=True)
    for e in entries:
        sid, cat, name, sub = e["id"], e["cat"], e["name"], e["sub"]
        enc, honly = e.get("enc"), e.get("src") == "html"
        if enc:
            os.makedirs(os.path.join(out, enc), exist_ok=True)
        if enc and e["action"] == "keep":
            # 中身が変わっていない暗号化済みのシートは、公開中のファイルをそのまま使う（元のPDF・HTMLは要らない）
            fid = e["fid"]
            for ext, need in (("m", True), ("p", not honly), ("h", honly)):
                d = gitshow("%s/%s.%s" % (enc, fid, ext))
                if d is None:
                    if need:
                        sys.exit("公開中のサイトに %s/%s.%s がない（%s）" % (enc, fid, ext, name))
                    continue
                open(os.path.join(out, enc, "%s.%s" % (fid, ext)), "wb").write(d)
            lists[enc].append(fid)
            continue
        # HTML版：取り込んだもの（htmlsrc/）があればそれを使う。暗号化しないサイトで変更がない日は、公開中のものを引き継ぐ
        hs, hp = None, os.path.join(HERE, "htmlsrc", sid + ".html")
        if e.get("hsrc") and os.path.exists(hp) and hashlib.sha1(open(hp, "rb").read()).hexdigest()[:12] == e["hsrc"]:
            hs = clean_html(open(hp, encoding="utf-8").read())
        elif e.get("hsrc") and e["action"] == "keep":
            d = gitshow("html/%s.html" % sid)
            hs = d.decode("utf-8") if d else None
        hv = hashlib.sha1(hs.encode("utf-8")).hexdigest()[:8] if hs else None
        data = None
        if honly:
            if hs is None:
                sys.exit("HTML版だけのシートなのに、HTML版がない・載せられる形ではない（%s）" % name)
            text = [NOCS.sub("", t) for t in html_sections(hs)]
            meta = {"id": sid, "cat": cat, "name": name, "sub": sub, "n": len(text), "w": 0, "h": 0, "v": hv,
                    "kb": round(len(hs.encode("utf-8")) / 1024), "toc": [], "html": hv, "np": 1}   # np＝PDFなし
        else:
            p = os.path.join(pdf_dir, sid + ".pdf")
            data = open(p, "rb").read()
            pages = page_texts(p)
            w, hgt = page_size(p)
            r = subprocess.run(["node", os.path.join(HERE, "toc.js"), p], capture_output=True)
            try:
                toc = json.loads(r.stdout.decode("utf-8").strip().splitlines()[-1])
            except Exception:
                toc = []
            meta = {"id": sid, "cat": cat, "name": name, "sub": sub, "n": len(pages), "w": w, "h": hgt,
                    "v": hashlib.sha1(data).hexdigest()[:8], "kb": round(len(data) / 1024), "toc": toc, "html": hv}
            text = [NOCS.sub("", clean(t)) for t in pages]   # 検索結果の抜粋に「チェックシート」の語を出さない（2026-12-07 Akaneの指示）
        if enc:
            # 暗号化して置く：題名・検索用の本文・PDF・HTMLをすべて。公開側の一覧（catalog.js / search.js）には載せない
            fid, kf = e["fid"], ("keys.json" if enc == "a" else "sitekey.json")
            encrypt(json.dumps(dict(meta, order=e["order"], text=text), ensure_ascii=False).encode("utf-8"), os.path.join(out, enc, fid + ".m"), kf)
            if data is not None:
                encrypt(data, os.path.join(out, enc, fid + ".p"), kf)
            if hs:
                encrypt(hs.encode("utf-8"), os.path.join(out, enc, fid + ".h"), kf)
            lists[enc].append(fid)
            print("暗号化" + ("（管理者のみ）" if enc == "a" else ""), sid, meta["n"], "p" if data is not None else "項目", meta["kb"], "KB", "HTML" if hs else "")
            continue
        if data is not None:
            shutil.copy(os.path.join(pdf_dir, sid + ".pdf"), os.path.join(out, "pdf", sid + ".pdf"))
        if hs:
            open(os.path.join(out, "html", sid + ".html"), "w", encoding="utf-8").write(hs)
        sheets.append(meta)
        index[sid] = text
    # 合言葉で暗号化された秘密鍵と、置いてあるファイルの一覧。どちらも見られてよいもの
    for d, kk in (("a", keys), ("s", skeys)):
        if kk:
            os.makedirs(os.path.join(out, d), exist_ok=True)
            json.dump({k: kk[k] for k in ("kid", "salt", "iter", "iv", "priv")}, open(os.path.join(out, d, "key.json"), "w"))
            json.dump({"items": lists[d]}, open(os.path.join(out, d, "index.json"), "w"))
    # 確認テスト：quiz/<id>.json を1つにまとめる。合言葉つきのサイトでは暗号化して置く
    quiz = load_quiz({e["id"] for e in entries if e.get("qok")}, {e["id"]: e["name"] for e in entries})
    if skeys:
        encrypt(json.dumps({"quiz": quiz}, ensure_ascii=False).encode("utf-8"), os.path.join(out, "s", "quiz.m"), "sitekey.json")
    else:
        json.dump({"quiz": quiz}, open(os.path.join(out, "quiz.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print("確認テスト", ", ".join("%s %d問%s" % (k, len(v["q"]), "（試作）" if v.get("trial") else "") for k, v in quiz.items()) or "なし")
    # 論文ピックアップ：papers/ を1つにまとめる。設定の papers.trial が true のあいだは、試作の表示をオンにした端末でだけ出る
    import papers as PP
    pp = {"trial": bool((CONF.get("papers") or {}).get("trial", True)), "weeks": PP.load_all()}
    if skeys:
        encrypt(json.dumps({"papers": pp}, ensure_ascii=False).encode("utf-8"), os.path.join(out, "s", "papers.m"), "sitekey.json")
    else:
        json.dump({"papers": pp}, open(os.path.join(out, "papers.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print("論文", "%d週分、%d本%s" % (len(pp["weeks"]), sum(len(w["items"]) for w in pp["weeks"]), "（試作）" if pp["trial"] else ""))
    if skeys:   # Newsにはシートの題名が入るので、これも暗号化して置く
        encrypt(json.dumps({"news": NEWS}, ensure_ascii=False).encode("utf-8"), os.path.join(out, "s", "site.m"), "sitekey.json")
    import datetime, zoneinfo
    updated = datetime.datetime.now(zoneinfo.ZoneInfo("Asia/Tokyo")).strftime("%Y.%m.%d %H:%M")
    cat = {"version": VERSION, "updated": updated, "news": [] if skeys else NEWS, "lock": skeys["kid"] if skeys else None, "links": LINKS, "feedback": FEEDBACK, "cats": [c for c in CATS if any(x["cat"] == c["id"] for x in sheets)], "allCats": CATS,
           "admin": keys["kid"] if keys else None, "sheets": sheets}
    with open(os.path.join(out, "catalog.js"), "w", encoding="utf-8") as f:
        f.write("window.CATALOG=" + json.dumps(cat, ensure_ascii=False, separators=(",", ":")) + ";\n")
    with open(os.path.join(out, "search.js"), "w", encoding="utf-8") as f:
        f.write("window.SEARCH=" + json.dumps(index, ensure_ascii=False, separators=(",", ":")) + ";\n")
    for fn in ["pdf.min.js", "pdf.worker.min.js"]:
        shutil.copy(os.path.join(PDFJS, fn), os.path.join(out, "lib", fn))
    for fn in ["index.html", "app.js", "adm.js", "calc.js", "style.css", "manifest.webmanifest", "robots.txt"]:
        shutil.copy(os.path.join(SRC, fn), os.path.join(out, fn))
    icon(192, os.path.join(out, "icon-192.png"))
    icon(512, os.path.join(out, "icon-512.png"))
    icon(512, os.path.join(out, "icon-maskable.png"), maskable=True)
    # かんたんフロー：flow/<id>.json を1つにまとめる
    flow = load_flow({e["id"] for e in entries if e.get("fok")}, {e["id"]: e["name"] for e in entries})
    if skeys:
        encrypt(json.dumps({"flow": flow}, ensure_ascii=False).encode("utf-8"), os.path.join(out, "s", "flow.m"), "sitekey.json")
    else:
        json.dump({"flow": flow}, open(os.path.join(out, "flow.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print("かんたんフロー", ", ".join("%s %d場面%s" % (k, len(v["scenes"]), "（試作）" if v.get("trial") else "") for k, v in flow.items()) or "なし")
    shell = ["./", "index.html", "app.js", "adm.js", "calc.js", "style.css", "catalog.js", "search.js", "lib/pdf.min.js",
             "lib/pdf.worker.min.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"]
    if keys:
        shell += ["a/key.json", "a/index.json"]
    if skeys:
        shell += ["s/key.json", "s/index.json", "s/site.m", "s/quiz.m", "s/papers.m", "s/flow.m"]
    else:
        shell += ["quiz.json", "papers.json", "flow.json"]
    stamp = hashlib.sha1()
    for fn in shell[1:]:
        stamp.update(open(os.path.join(out, fn), "rb").read())
    sw = open(os.path.join(SRC, "sw.js"), encoding="utf-8").read()
    sw = sw.replace("__STAMP__", VERSION + "-" + stamp.hexdigest()[:8]).replace("__SHELL__", json.dumps(shell))
    open(os.path.join(out, "sw.js"), "w", encoding="utf-8").write(sw)
    open(os.path.join(out, ".nojekyll"), "w").close()
    for s in sheets:
        print(s["id"], s["n"], "p", s["kb"], "KB", "目次", len(s["toc"]))
    print("search.js", os.path.getsize(os.path.join(out, "search.js")) // 1024, "KB")


if __name__ == "__main__":
    main()
