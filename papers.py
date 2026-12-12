#!/usr/bin/env python3
"""週ごとの論文ピックアップ（papers/<掲載週>-<分野>.json）の道具。

  python3 papers.py --seen            これまでに載せた論文の原題とリンクを出す（重複を避けるため。全分野）
  python3 papers.py --check <file>    1つのファイルの形を確かめる（おかしければ理由を出して止まる）
  python3 papers.py --check-all       全ファイルを確かめる

ファイルの形（1ファイル＝1分野の1週。論文は3本まで）:
{
 "field": "gp" または "endo",          gp＝総合診療、endo＝内分泌・代謝・糖尿病
 "week": "2026-12-14",                 掲載週（実行した日。ファイル名の日付と同じ）
 "items": [
  {"title": "原題のまま", "jt": "日本語の一言タイトル", "journal": "誌名（原文）", "ym": "2026年12月",
   "design": "RCT など", "authors": "筆頭著者 et al.",（任意）
   "url": "https://…（論文のページ。確かめられたものだけ。なければ入れない）",
   "basis": "本文" | "抄録" | "二次情報",   要約を書くときに実際に読めた範囲
   "one": "まず一言で（1〜2文）",
   "sum": [["研究背景","…"],["デザイン","…"],["対象","…"],["介入/比較","…"],["主要評価項目","…"],["主な結果","…"]],（任意）
   "points": "臨床的に重要なポイント", "limits": "限界",（任意） "memo": "実践メモ",（任意） "why": "選定理由"（任意）}
 ]
}
"""
import json, os, re, sys, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, "papers")
FIELDS = {"gp": "総合診療", "endo": "内分泌・代謝"}
BASIS = ("本文", "抄録", "二次情報", "不明")   # 不明＝以前のNotionの記録から移したもの
MAXN = 3


def files():
    return sorted(f for f in os.listdir(DIR) if re.fullmatch(r"\d{4}-\d{2}-\d{2}-(gp|endo)\.json", f)) if os.path.isdir(DIR) else []


def check(path):
    fn = os.path.basename(path)
    m = re.fullmatch(r"(\d{4}-\d{2}-\d{2})-(gp|endo)\.json", fn)
    if not m:
        return "ファイル名は <YYYY-MM-DD>-<gp|endo>.json にする"
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception as e:
        return "JSONとして読めない: %s" % e
    if d.get("week") != m.group(1) or d.get("field") != m.group(2):
        return "week・field がファイル名と合わない"
    it = d.get("items")
    old = isinstance(it, list) and bool(it) and all(isinstance(p, dict) and p.get("basis") == "不明" for p in it)   # 以前のNotionの記録から移した週（本数の上限なし、項目が少なくてもよい）
    if not isinstance(it, list) or not it or (not old and len(it) > MAXN):
        return "items は1〜%d本" % MAXN
    for i, p in enumerate(it, 1):
        for k in (("title", "journal", "one") if old else ("title", "jt", "journal", "ym", "design", "one", "points")):
            if not isinstance(p.get(k), str) or not p[k].strip():
                return "%d本目：%s がない" % (i, k)
        for k in ("jt", "ym", "design", "points"):
            if k in p and not (isinstance(p[k], str) and p[k].strip()):
                return "%d本目：%s は空にしない（なければ項目ごと省く）" % (i, k)
        if p.get("basis") not in BASIS:
            return "%d本目：basis は %s のどれか" % (i, "・".join(BASIS))
        if "url" in p and not (isinstance(p["url"], str) and re.match(r"https://[^\s\"'<>]+$", p["url"])):
            return "%d本目：url は https:// で始まる1つのアドレス" % i
        for k in ("authors", "limits", "memo", "why", "conf"):
            if k in p and not isinstance(p[k], str):
                return "%d本目：%s は文字で書く" % (i, k)
        if "sum" in p and not (isinstance(p["sum"], list) and all(isinstance(x, list) and len(x) == 2 and all(isinstance(y, str) and y.strip() for y in x) for x in p["sum"])):
            return "%d本目：sum は [見出し, 本文] の並び" % i
        extra = set(p) - {"title", "jt", "journal", "ym", "design", "authors", "url", "basis", "one", "sum", "points", "limits", "memo", "why", "conf"}
        if extra:
            return "%d本目：知らない項目 %s" % (i, "、".join(sorted(extra)))
    return ""


def load_all():
    """組み立て用：新しい週が先。形がおかしいファイルがあれば止める"""
    out = []
    for f in files():
        err = check(os.path.join(DIR, f))
        if err:
            sys.exit("論文 %s：%s" % (f, err))
        out.append(json.load(open(os.path.join(DIR, f), encoding="utf-8")))
    out.sort(key=lambda d: (d["week"], d["field"]), reverse=True)
    return out


def phash():
    h = hashlib.sha1()
    for f in files():
        h.update(f.encode()); h.update(open(os.path.join(DIR, f), "rb").read())
    return h.hexdigest()[:12]


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["--seen"]:
        for f in files():
            d = json.load(open(os.path.join(DIR, f), encoding="utf-8"))
            for p in d.get("items", []):
                print("%s\t%s\t%s\t%s" % (d.get("week"), FIELDS.get(d.get("field"), "?"), p.get("title", ""), p.get("url", "")))
    elif a[:1] == ["--check"] and len(a) == 2:
        e = check(a[1]); print(e or "OK"); sys.exit(1 if e else 0)
    elif a[:1] == ["--check-all"]:
        bad = [(f, check(os.path.join(DIR, f))) for f in files()]
        bad = [x for x in bad if x[1]]
        for f, e in bad: print(f, e)
        print("OK %d ファイル" % len(files()) if not bad else "NG"); sys.exit(1 if bad else 0)
    else:
        print(__doc__)
