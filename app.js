/* one-pagerビューア 本体 */
(function () {
  "use strict";
  var C = window.CATALOG, SHEETS = C.sheets.slice(), BY = {};
  SHEETS.forEach(function (s) { BY[s.id] = s; });
  var PDF_CACHE = "op-pdf-v1";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var STAR = '<svg viewBox="0 0 24 24"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z"/></svg>';

  /* ---------- 端末内の記録（お気に入り・最近・読んでいた位置） ---------- */
  var st = { fav: [], recent: [], pos: {}, fs: 0, usePdf: {}, posH: {} };
  try { var raw = JSON.parse(localStorage.getItem("op1") || "{}"); st.fav = raw.fav || []; st.recent = raw.recent || []; st.pos = raw.pos || {}; st.fs = [0, 1, 2].indexOf(raw.fs) >= 0 ? raw.fs : 0; st.usePdf = raw.usePdf || {}; st.posH = raw.posH || {}; st.qz = raw.qz || {}; st.trial = !!raw.trial; } catch (e) {}
  function known(i) { return !!BY[i]; }   // 管理者のみのシートは解錠するまで一覧にない。記録は消さず、出すときに絞る
  function save() { try { localStorage.setItem("op1", JSON.stringify(st)); } catch (e) {} }

  var toastT;
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- PDFの取得と端末への保存 ---------- */
  var saved = {};
  // s.enc＝暗号化して置いてあるシートの置き場所（"s/…"＝合言葉つきのサイトの全シート、"a/…"＝管理者のみ）。s.ek＝開く鍵
  function pdfUrl(s) { return s.enc ? s.enc + ".p" : "pdf/" + s.id + ".pdf?v=" + s.v; }
  function htmlUrl(s) { return s.enc ? s.enc + ".h" : "html/" + s.id + ".html?v=" + s.html; }
  function hasCaches() { return typeof caches !== "undefined"; }
  function refreshSaved() {
    if (!hasCaches()) return Promise.resolve();
    return caches.open(PDF_CACHE).then(function (c) { return c.keys(); }).then(function (keys) {
      var sp = {}, sh = {}, ap = {}, ah = {};
      keys.forEach(function (r) {
        var u = new URL(r.url), m = u.pathname.match(/\/pdf\/([^/]+)\.pdf$/), h = u.pathname.match(/\/html\/([^/]+)\.html$/);
        var a = u.pathname.match(/\/([as]\/[0-9a-f]+)\.([pmh])$/);
        if (a) { if (a[2] === "p") ap[a[1]] = true; if (a[2] === "h") ah[a[1]] = true; return; }   // 管理者のみ（暗号化されたまま保存）
        if (m && BY[m[1]] && !BY[m[1]].enc && u.searchParams.get("v") === BY[m[1]].v) sp[m[1]] = true;
        else if (m && (!BY[m[1]] || BY[m[1]].enc)) caches.open(PDF_CACHE).then(function (c) { c.delete(r); });   // 暗号化に切り替わる前の保存分も消す   // 収録から外したシートは端末からも消す
        if (h && BY[h[1]] && !BY[h[1]].enc && BY[h[1]].html && u.searchParams.get("v") === BY[h[1]].html) sh[h[1]] = true;
        else if (h) caches.open(PDF_CACHE).then(function (c) { c.delete(r); });                 // 古いHTML版も消す
      });
      saved = {};
      SHEETS.forEach(function (s) {
        if (s.enc ? (s.np ? ah[s.enc] : ap[s.enc] && (!s.html || ah[s.enc])) : s.np ? sh[s.id] : (sp[s.id] && (!s.html || sh[s.id]))) saved[s.id] = true;   // np＝PDFがなくHTML版だけのシート
      });
    }).catch(function () {});
  }
  function fetchPdf(s) {
    var p = fetchRaw(s);
    return s.enc ? p.then(function (buf) { return ADM.open(s.ek, buf); }) : p;   // 管理者のみのシートは端末の中で復号する
  }
  function cacheGet(url) {   // 端末に保存してあればそれを、なければ取りに行って保存する
    var net = function (c) {
      return fetch(url).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        if (c) c.put(url, res.clone()).catch(function () {});
        return res.arrayBuffer();
      });
    };
    if (!hasCaches()) return net(null);
    return caches.open(PDF_CACHE).then(function (c) {
      return c.match(url).then(function (hit) { return hit ? hit.arrayBuffer() : net(c); });
    }, function () { return net(null); });
  }
  function fetchRaw(s) {
    var url = pdfUrl(s);
    var net = function (cache) {
      return fetch(url).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        if (cache) {
          cache.put(url, res.clone()).then(function () {
            saved[s.id] = true;
            return cache.keys().then(function (keys) {      // 同じシートの古い版を消す
              keys.forEach(function (r) {
                var u = new URL(r.url);
                if (u.pathname.endsWith("/pdf/" + s.id + ".pdf") && u.searchParams.get("v") !== s.v) cache.delete(r);
              });
            });
          }).catch(function () {});
        }
        return res.arrayBuffer();
      });
    };
    if (!hasCaches()) return net(null);
    return caches.open(PDF_CACHE).then(function (c) {
      return c.match(url).then(function (hit) { return hit ? hit.arrayBuffer() : net(c); });
    }, function () { return net(null); });
  }

  /* ---------- 一覧 ---------- */
  var chip = "all", query = "";
  function kata(s) { return s.replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 96); }); }
  function norm(s) { return kata(s.normalize("NFKC").toLowerCase()); }
  var NS = null;
  function searchIndex() {
    if (!NS) { NS = {}; SHEETS.forEach(function (s) { NS[s.id] = (window.SEARCH[s.id] || []).map(norm); }); }
    return NS;
  }
  function cardHtml(s) {
    var on = st.fav.indexOf(s.id) >= 0;
    return '<div class="card" role="button" tabindex="0" data-open="' + s.id + '"><span class="t"><span class="n">' + esc(s.name) +
      '</span><span class="s">' + (s.np ? esc(s.sub) : (s.sub ? esc(s.sub) + "・" : "") + s.n + "ページ") + (s.adm ? '<i class="off adm">管理者のみ</i>' : "") + (saved[s.id] ? '<i class="off">保存済</i>' : "") +
      '</span></span><button class="st' + (on ? " on" : "") + '" data-star="' + s.id + '" aria-label="お気に入り' + (on ? "から外す" : "に入れる") + '">' + STAR + "</button></div>";
  }
  var EXT = '<svg viewBox="0 0 24 24"><path d="M14 5h5v5M19 5l-8 8M11 7H6v11h11v-5"/></svg>';
  function newsRow(n) { return '<div class="nw"><span class="d">' + esc(n.d) + "</span><span>" + esc(n.t) + "</span></div>"; }
  function group(title, list) {
    return list.length ? '<div class="grp">' + esc(title) + '</div><div class="cards">' + list.map(cardHtml).join("") + "</div>" : "";
  }
  function mark(text, terms) {
    var n = norm(text), spans = [];
    terms.forEach(function (t) { var i = -1; while ((i = n.indexOf(t, i + 1)) >= 0) spans.push([i, i + t.length]); });
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var out = "", p = 0;
    spans.forEach(function (sp) { if (sp[0] < p) return; out += esc(text.slice(p, sp[0])) + "<mark>" + esc(text.slice(sp[0], sp[1])) + "</mark>"; p = sp[1]; });
    return out + esc(text.slice(p));
  }
  /* ---------- 計算（calc.js） ---------- */
  var CALC_T = window.CALC ? window.CALC.TOOLS : [];
  var CALC_I = '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7h7M8.5 11.5h1M12 11.5h0M15.5 11.5h0M8.5 15h1M12 15h0M15.5 15h0M8.5 18h1M12 18h3.5"/></svg>';
  function calcCard(t) {
    return '<div class="card" role="button" tabindex="0" data-calc="' + t.id + '"><span class="t"><span class="n">' + esc(t.name) + '</span><span class="s">' + esc(t.sub) + '</span></span><span class="st">' + CALC_I + "</span></div>";
  }
  function openCalc(id, push) {
    if (!window.CALC) return;
    closeSheetDoc(); setLoading(null); showView("calc");
    window.CALC.render(id);
    if (push) history.pushState({ calc: window.CALC.cur() }, "", "#calc/" + window.CALC.cur());
  }
  if (window.CALC) {
    window.CALC.init($("calc"));
    window.CALC.onTool = function (id) { try { history.replaceState({ calc: id }, "", "#calc/" + id); } catch (e) {} };
  }
  function renderHome() {
    var h = "";
    var CATS = cats(), nAdm = SHEETS.filter(function (s) { return s.adm; }).length;
    if (chip !== "all" && chip !== "adm" && !CATS.some(function (c) { return c.id === chip; })) chip = "all";
    if (chip === "adm" && !nAdm) chip = "all";
    $("chips").innerHTML = [{ id: "all", name: "すべて" }].concat(CALC_T.length ? [{ id: "calc", name: "計算" }] : [], nAdm ? [{ id: "adm", name: "管理者のみ" }] : [], CATS).map(function (c) {
      return '<button class="chip' + (chip === c.id ? " on" : "") + (c.id === "calc" ? " calc" : "") + '" data-chip="' + c.id + '">' + esc(c.name) + "</button>";
    }).join("");
    $("qClear").hidden = !query;
    var terms = norm(query).split(/\s+/).filter(Boolean);
    if (terms.length) {
      var titleHits = SHEETS.filter(function (s) { var n = norm(s.name + " " + s.sub); return terms.every(function (t) { return n.indexOf(t) >= 0; }); });
      h += group("シート", titleHits);
      var calcHits = CALC_T.filter(function (t) { var n = norm(t.name + " " + t.sub + " " + t.kw); return terms.every(function (x) { return n.indexOf(x) >= 0; }); });
      if (calcHits.length) h += '<div class="grp">計算</div><div class="cards">' + calcHits.map(calcCard).join("") + "</div>";
      var idx = searchIndex(), hits = [], total = 0;
      SHEETS.forEach(function (s) {
        idx[s.id].forEach(function (pt, pi) {
          if (!terms.every(function (t) { return pt.indexOf(t) >= 0; })) return;
          total++;
          if (hits.length >= 60) return;
          var src = window.SEARCH[s.id][pi], at = pt.indexOf(terms[0]);
          var a = Math.max(0, at - 22), b = Math.min(src.length, at + terms[0].length + 44);
          hits.push('<button class="hit" data-open="' + s.id + '" data-page="' + (pi + 1) + '" data-ctx="' + esc(src.slice(at, at + terms[0].length + 10)) + '"><b>' + esc(s.name) + (s.np ? "" : "<i>" + (pi + 1) + " / " + s.n + "ページ</i>") + "</b><span>" +
            (a > 0 ? "…" : "") + mark(src.slice(a, b), terms) + (b < src.length ? "…" : "") + "</span></button>");
        });
      });
      if (hits.length) h += '<div class="grp">本文（' + total + "か所" + (total > 60 ? "、うち60件を表示" : "") + "）</div>" + hits.join("");
      if (!h) h = '<div class="empty">「' + esc(query) + "」は見つからなかった。<br>ひらがなでもカタカナでも探せる。</div>";
    } else if (chip === "all") {
      h += '<p class="upd"><span>最終更新：' + esc(C.updated) + (admKey ? "　／　管理者として表示中" : "") + '</span><button class="hlp" data-act="help">使い方</button></p>';
      if (C.news && C.news.length) {
        h += '<div class="grp">News</div><div class="news">' + C.news.slice(0, 2).map(newsRow).join("") +
          (C.news.length > 2 ? '<button class="more" data-act="news">これまでのNewsを見る</button>' : "") + "</div>";
      }
      h += group("お気に入り", st.fav.filter(known).map(function (i) { return BY[i]; }));
      h += group("最近見たもの", st.recent.filter(known).filter(function (i) { return st.fav.indexOf(i) < 0; }).slice(0, 4).map(function (i) { return BY[i]; }));
      CATS.forEach(function (c) { h += group(c.name, SHEETS.filter(function (s) { return s.cat === c.id; })); });
      if (ppOk()) { var w0 = PP.weeks[0]; h += '<div class="grp">今週の論文' + (PP.trial ? "（試作）" : "") + '</div><div class="cards"><div class="card" role="button" tabindex="0" data-papers="1"><span class="t"><span class="n">論文ピックアップ</span><span class="s wrap">総合診療・内分泌代謝から週3本ずつ。最新 ' + esc(ppDate(w0.week)) + "（" + PPF[w0.field] + "）</span></span></div></div>"; }
      var qs = Object.keys(QZ).filter(qzOk);
      qs.sort(function (a, b) { var ia = SHEETS.indexOf(BY[a]), ib = SHEETS.indexOf(BY[b]); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });   // シートの並びに合わせる
      var fl = Object.keys(FL).filter(flOk);
      fl.sort(function (a, b) { var ia = SHEETS.indexOf(BY[a]), ib = SHEETS.indexOf(BY[b]); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });
      if (fl.length) h += '<div class="grp">かんたんフロー' + (fl.some(function (i) { return FL[i].trial; }) ? "（試作）" : "") + '</div><div class="qzl">' + fl.map(function (i) { return '<button class="qzb" data-flow="' + i + '" aria-label="' + esc(FL[i].name) + 'のかんたんフロー">' + esc(FL[i].name) + (FL[i].trial ? "<i>試作</i>" : "") + "</button>"; }).join("") + "</div>";
      if (qs.length) h += '<div class="grp">確認テスト' + (qs.some(function (i) { return QZ[i].trial; }) ? "（試作）" : "") + '</div><div class="qzl">' + qs.map(quizCard).join("") + "</div>";
      if (CALC_T.length) h += '<div class="grp">計算</div><div class="cards">' + CALC_T.map(calcCard).join("") + "</div>";
      if (C.links && C.links.length) {
        h += '<div class="grp">関連ツール</div><div class="cards">' + C.links.map(function (l) {
          return '<a class="card" href="' + esc(l.url) + '" target="_blank" rel="noopener"><span class="t"><span class="n">' + esc(l.name) + '</span><span class="s wrap">' + esc(l.sub) + '</span></span><span class="st">' + EXT + "</span></a>";
        }).join("") + "</div>";
      }
      if (C.feedback) h += '<button class="big ghost fb" data-act="feedback">ご意見・お問い合わせ</button>';
    } else if (chip === "adm") {
      h += group("管理者のみ", SHEETS.filter(function (s) { return s.adm; }));
    } else {
      var c = CATS.filter(function (x) { return x.id === chip; })[0];
      h += group(c.name, SHEETS.filter(function (s) { return s.cat === chip; }));
    }
    $("list").innerHTML = h;
  }
  function toggleFav(id) {
    var i = st.fav.indexOf(id);
    if (i >= 0) st.fav.splice(i, 1); else st.fav.push(id);
    save();
  }
  $("list").addEventListener("click", function (e) {
    var star = e.target.closest("[data-star]");
    if (star) { toggleFav(star.dataset.star); renderHome(); return; }
    var act = e.target.closest("[data-act]");
    if (act && act.dataset.act === "news") { openPanel("<h2>News</h2><div class=\"news\">" + C.news.map(newsRow).join("") + "</div>"); return; }
    if (act && act.dataset.act === "help") { openPanel(helpHtml()); return; }
    if (act && act.dataset.act === "feedback") { openFeedback(null); return; }
    if (e.target.closest("[data-papers]")) { openPapers(true); return; }
    var ff = e.target.closest("[data-flow]");
    if (ff) { openFlow(ff.dataset.flow, true); return; }
    var qq = e.target.closest("[data-quiz]");
    if (qq) { openQuiz(qq.dataset.quiz, true); return; }
    var cc = e.target.closest("[data-calc]");
    if (cc) { openCalc(cc.dataset.calc, true); return; }
    var o = e.target.closest("[data-open]");
    if (o) openSheet(o.dataset.open, o.dataset.page ? +o.dataset.page : null, true, o.dataset.page ? query.split(/\s+/)[0] : "", o.dataset.ctx || "");
  });
  $("list").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.dataset.calc) { openCalc(e.target.dataset.calc, true); return; }
    if (e.key === "Enter" && e.target.dataset.quiz) { openQuiz(e.target.dataset.quiz, true); return; }
    if (e.key === "Enter" && e.target.dataset.papers) { openPapers(true); return; }
    if (e.key === "Enter" && e.target.classList.contains("card")) openSheet(e.target.dataset.open, null, true);
  });
  $("chips").addEventListener("click", function (e) {
    var b = e.target.closest("[data-chip]"); if (!b) return;
    if (b.dataset.chip === "calc") { openCalc(window.CALC.cur(), true); return; }   // 「計算」は絞り込みではなく、計算の画面を開く
    chip = b.dataset.chip; query = ""; $("q").value = ""; renderHome(); $("homeMain").scrollTop = 0;
  });
  var qT;
  $("q").addEventListener("input", function () {
    clearTimeout(qT); var v = this.value;
    qT = setTimeout(function () { query = v.trim(); renderHome(); $("homeMain").scrollTop = 0; }, 120);
  });
  $("q").addEventListener("keydown", function (e) { if (e.key === "Enter") this.blur(); });
  $("qClear").addEventListener("click", function () { query = ""; $("q").value = ""; renderHome(); });

  /* ---------- 表示 ---------- */
  var scroller = $("scroller"), pagesEl = $("pages");
  var cur = null;            // 開いているシートの状態
  var zoom = 1, ZMIN = 1, ZMAX = 3;
  /* 文字サイズ：0 標準／1 大／2 特大。一覧や説明の文字と、シートを開いたときの大きさに効く */
  var FS_UI = [1, 1.15, 1.3], FS_SHEET = [1, 1.25, 1.5], FS_NAME = ["標準", "大", "特大"];
  function sheetScale() { return FS_SHEET[st.fs] || 1; }
  function startZoom() { return scroller.clientWidth >= 640 ? 1 : sheetScale(); }   // 広い画面は並べる枚数を減らして大きくする。狭い画面は拡大して開く
  function applyFs() { document.documentElement.style.setProperty("--fz", FS_UI[st.fs] || 1); }
  function fsHtml() {
    return '<div class="seg" role="group" aria-label="文字サイズ">' + FS_NAME.map(function (n, i) {
      return '<button data-fs="' + i + '"' + (st.fs === i ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '><span style="font-size:' + (14 + i * 3) + 'px">あ</span>' + n + "</button>";
    }).join("") + "</div>";
  }
  function setFs(i) {
    st.fs = i; save(); applyFs();
    Array.prototype.forEach.call(document.querySelectorAll("[data-fs]"), function (b) { var on = +b.dataset.fs === i; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    if (cur && cur.html) { try { hframe.contentDocument.documentElement.style.zoom = fsHtmlZoom(); if (cur.pad) cur.pad(); if (cur.fit) cur.fit(); } catch (e) {} }
    if (cur && cur.pgs.length) { var p = cur.page; zoom = startZoom(); layout(); updateZoomLabel(); scroller.scrollLeft = 0; scrollToPage(p - 1, 0, false); cur.gen++; pump(); }
  }
  var DPR = Math.min(window.devicePixelRatio || 1, 3);
  var ONE_MAX = 10e6, ALL_MAX = 36e6;   // 1ページ・全体で持つ画素数の上限

  function showView(name) {
    $("home").hidden = name !== "home";
    $("viewer").hidden = name !== "viewer";
    $("calc").hidden = name !== "calc";
    $("quiz").hidden = name !== "quiz";
    $("papers").hidden = name !== "papers";
    $("flow").hidden = name !== "flow";
  }
  function setLoading(msg, err) {
    var l = $("loading");
    if (!msg) { l.hidden = true; return; }
    l.hidden = false; l.classList.toggle("err", !!err); $("loadMsg").innerHTML = msg;
  }
  function updateStar() {
    var on = cur && st.fav.indexOf(cur.s.id) >= 0;
    $("btnStar").classList.toggle("on", !!on);
  }

  /* HTML版（文字の大きさに合わせて折り返す）。そのシートにHTML版があり、PDF表示を選んでいないときに使う */
  var hframe = $("hframe");
  function useHtml(s) { return !!s.html && (!!s.np || !st.usePdf[s.id]); }
  function fsHtmlZoom() { return [1, 1.2, 1.4][st.fs] || 1; }
  function setMode(s) {
    var b = $("btnMode"), h = useHtml(s);
    b.hidden = !s.html || !!s.np; b.textContent = h ? "PDF" : "HTML";
    b.setAttribute("aria-label", h ? "PDFで表示する" : "HTML版で表示する");
    $("viewer").classList.toggle("hm", h); hframe.hidden = !h;
    $("btnQuiz").hidden = !qzOk(s.id);
    $("btnFlow").hidden = !flOk(s.id);
  }
  /* 表を読みやすくする（HTML版）。元のHTMLはA4の紙面用に列の幅を決めてあるので、スマホの幅では
     短い見出しの列が1〜2文字幅につぶれたり、文字が欄からはみ出して重なったりする。そこで表示のときだけ、
     1) 列の幅を中身に合わせて決め直し、2) それでも画面に収まらない表は左端の列を固定して横に動かせるようにする。
     元のHTMLは書き換えない。欄を結合している表も、欄の位置を数え直して扱う */
  function fitTables(d) {
    var W = d.defaultView, mw = d.getElementById("mw"); if (!mw) return;
    var tlen = function (c) {      // その欄でいちばん長い行の長さ（全角1、半角0.55）
      return (c.innerText || "").split("\n").reduce(function (m, l) {
        var n = 0; l = l.trim(); for (var i = 0; i < l.length; i++) n += l.charCodeAt(i) < 0x2000 ? 0.55 : 1;
        return Math.max(m, n);
      }, 0);
    };
    var clear = /rgba\(0, 0, 0, 0\)|transparent/;
    Array.prototype.forEach.call(mw.querySelectorAll("table"), function (tb) {
      if (tb.querySelector("table") || !tb.rows.length) return;
      var tw = tb.parentElement;
      if (!tw.classList.contains("tw")) {      // 横に動かす枠がない表には枠を付ける
        tw = d.createElement("div"); tw.className = "tw opq"; tb.parentNode.insertBefore(tw, tb); tw.appendChild(tb);
      }
      if (!tw.clientWidth) return;             // 閉じている項目の中。開いたときにやり直す
      var rows = Array.prototype.slice.call(tb.rows), cells = [], occ = [], n = 0;
      rows.forEach(function (r, ri) {          // 結合を数えて、各欄が何列目にあるかを出す
        var ci = 0; occ[ri] = occ[ri] || [];
        Array.prototype.forEach.call(r.cells, function (c) {
          while (occ[ri][ci]) ci++;
          var cs = c.colSpan || 1, rs = c.rowSpan || 1;
          for (var y = 0; y < rs; y++) { occ[ri + y] = occ[ri + y] || []; for (var x = 0; x < cs; x++) occ[ri + y][ci + x] = 1; }
          cells.push({ c: c, col: ci, cs: cs }); ci += cs; n = Math.max(n, ci);
        });
      });
      tb.classList.remove("opw", "opa", "opt");
      var fixed = W.getComputedStyle(tb).tableLayout === "fixed";   // 紙面用に列の幅を固定してある表。スマホでは文字がはみ出す
      tb.classList.add("opt"); tw.classList.remove("opx", "opf"); tb.style.minWidth = "";
      cells.forEach(function (x) { x.c.classList.remove("opl", "opn"); x.c.style.minWidth = ""; x.c.style.maxWidth = ""; if (x.c.dataset.opbg) { x.c.style.backgroundColor = ""; delete x.c.dataset.opbg; } });
      var em = parseFloat(W.getComputedStyle(tb).fontSize) || 10, box = tw.clientWidth;
      var L = [], rep = [], i;
      for (i = 0; i < n; i++) { L.push(0); rep.push(null); }
      cells.forEach(function (x) { if (x.cs === 1) { L[x.col] = Math.max(L[x.col], tlen(x.c)); if (!rep[x.col]) rep[x.col] = x.c; } });
      // 手を入れるのは、はっきり読みにくい表だけ：文字が欄からはみ出して重なる／列が2文字ぶんもなく縦に並ぶ／
      // 画面の幅に収まらない／列が5つ以上ある。それ以外の表は元のままにする
      var span = cells.some(function (x) { return x.cs > 1 || (x.c.rowSpan || 1) > 1; });
      var bad = fixed || (n >= 5 && !span) || tb.offsetWidth > box + 4 || cells.some(function (x) { return x.c.scrollWidth > x.c.clientWidth + 2; }) ||
        rep.some(function (c, i) { return c && L[i] >= 3 && c.offsetWidth < 2.9 * em; });
      if (!bad) return;
      // 列ごとの最低の幅。短い語の列は1行に収まる幅、文の列は全角4文字ぶん
      var need = L.map(function (l, i) { return l <= 0 ? 1.5 : l <= 7 ? l + 1.2 : (i === 0 ? 7.2 : 5.2); });
      tb.classList.add("opa");                 // 紙面用の幅の指定をやめて、中身に合わせる
      var sum = need.reduce(function (a, v) { return a + v; }, 0);
      if (sum * em > box) {                    // どうしても収まらない。横に動かす前提で、文の列をゆったり取る
        need = L.map(function (l, i) { return l <= 0 ? 1.5 : l <= 7 ? l + 1.2 : (i === 0 ? 7.2 : Math.min(l, 10) + 1.2); });
      }
      rep.forEach(function (c, i) { if (c) c.style.minWidth = Math.round(need[i] * em) + "px"; });
      if (tb.offsetWidth <= box + 4) return;
      tb.classList.add("opw"); tw.classList.add("opx", "opf");
      var lim = Math.round(box * 0.38), wide = cells.some(function (x) { return x.col === 0 && x.cs === 1 && x.c.offsetWidth > lim; });
      cells.forEach(function (x) {
        if (x.col !== 0 || x.cs !== 1) return;
        var c = x.c; c.classList.add("opl");
        if (wide) { c.classList.add("opn"); c.style.minWidth = c.style.maxWidth = lim + "px"; }   // 固定する列が画面をふさがないようにする
        if (!c.style.backgroundColor && clear.test(W.getComputedStyle(c).backgroundColor)) {
          var bg = W.getComputedStyle(c.parentElement).backgroundColor; c.style.backgroundColor = clear.test(bg) ? "#fff" : bg; c.dataset.opbg = "1";
        }
      });
      if (tb.offsetWidth <= box + 4) { tw.classList.remove("opx", "opf"); tb.classList.remove("opw"); cells.forEach(function (x) { x.c.classList.remove("opl"); }); }
    });
  }
  /* 紙面の下端に置く指定（出典など）が、スマホでは本文の上に重なる。本文の流れに戻す */
  function unpin(d) {
    var mw = d.getElementById("mw"); if (!mw) return;
    Array.prototype.forEach.call(mw.querySelectorAll("div,p,footer,section,ul,table"), function (e) {
      if (e.closest(".wtools,.svgw,svg")) return;
      var cs = d.defaultView.getComputedStyle(e);
      if ((cs.position === "absolute" || cs.position === "fixed") && (e.textContent || "").trim().length >= 20) {
        e.style.setProperty("position", "static", "important"); e.style.setProperty("margin-top", "10px", "important");
      }
    });
  }
  function openHtml(s, page, push, term, ctx) {
    var id = s.id, my = cur = { s: s, html: true, pdf: null, pgs: [], vis: {}, gen: 0, page: 1, busy: false, links: {} };
    showView("viewer"); setMode(s);
    $("vName").textContent = s.name; $("vSub").textContent = s.sub; updateStar();
    if (push) history.pushState({ s: id }, "", "#" + id);
    st.recent = [id].concat(st.recent.filter(function (i) { return i !== id; })).slice(0, 8); save();
    setLoading("読み込み中");
    var load = s.enc
      ? cacheGet(htmlUrl(s)).then(function (b) { return ADM.open(s.ek, b); }).then(function (pt) {   // 復号した本文は保存せず、開いている間だけ持つ
          if (cur !== my) return "";
          my.blob = URL.createObjectURL(new Blob([pt], { type: "text/html;charset=utf-8" })); return my.blob;
        })
      : fetch(htmlUrl(s)).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }).then(function () { return new URL(htmlUrl(s), location.href).href; });
    load.then(function (target) {
      if (cur !== my) return;
      hframe.onload = function () {
        if (cur !== my) return;
        var d, w;
        try { d = hframe.contentDocument; w = hframe.contentWindow; } catch (e) { return; }
        if (!d || !d.body || d.location.href === "about:blank") return;
        setLoading(null);
        d.documentElement.style.zoom = fsHtmlZoom();
        // 図は画面の幅に収めて出し、タップで拡大（図の中だけ横に動かす）
        var stl = d.createElement("style");
        stl.textContent = "#mw .svgw img{min-width:0!important;max-width:100%!important;height:auto!important;max-height:none!important;cursor:zoom-in}" +
          "#mw .svgw.opz{overflow-x:auto!important}#mw .svgw.opz img{width:230%!important;max-width:none!important;cursor:zoom-out}" +
          "#mw .fig .svgw:not(.opz)::after{content:'図をタップで拡大';display:block;font-size:11px;color:#6b7186;text-align:right;line-height:1.4}" +
          // 幅に収まらない表：左端の列を固定して横に動かす（fitTables が印を付ける）
          "#mw table.opw{border-collapse:separate!important;border-spacing:0;border-top:.25mm solid #C9D6E0;border-left:.25mm solid #C9D6E0}" +
          "#mw table.opw th,#mw table.opw td{border-width:0 .25mm .25mm 0!important}" +
          "#mw table.opt{table-layout:auto!important}" +
          "#mw table.opa th,#mw table.opa td{width:auto!important}" +
          "#mw table .opn{white-space:normal!important;overflow-wrap:anywhere}" +
          "#mw table.opw .opl{position:sticky;left:0;z-index:1;box-shadow:3px 0 4px -2px rgba(0,0,0,.35)}" +
          "#mw .tw.opx::after{content:'表は横に動かせる';display:block;position:sticky;left:0;font-size:.8em;color:#6b7186;text-align:right;line-height:1.6}" +
          "#mw .tw.opx.opf::after{content:'表は横に動かせる（左の列は固定）'}" +
          // キーワード検索：いま見ている場所の印と、前後へ移るボタン
          "#mw mark.opcur{background:#ff9632!important;color:#000!important;outline:2px solid #d9480f;outline-offset:1px;border-radius:2px}" +
          ".opnv{display:inline-flex;align-items:center;gap:4px}.opnv[hidden]{display:none}" +
          ".opnv b{min-width:3.2em;text-align:center;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}" +
          ".wtools .opnv button{min-width:44px;padding:0;font-size:15px;line-height:1}";
        d.head.appendChild(stl);
        d.addEventListener("click", function (e) {
          var im = e.target.closest && e.target.closest("#mw .svgw img"); if (!im) return;
          im.closest(".svgw").classList.toggle("opz");
        });
        var fitT, fit = function () { unpin(d); fitTables(d); }, fitSoon = function () { clearTimeout(fitT); fitT = setTimeout(function () { if (cur === my) fit(); }, 80); };
        fit(); my.fit = fit;
        d.addEventListener("toggle", fitSoon, true);
        d.addEventListener("click", fitSoon);                 // 閉じていた項目を開いたとき
        w.addEventListener("resize", fitSoon);
        if (w.MutationObserver && d.getElementById("mw")) new w.MutationObserver(fitSoon).observe(d.getElementById("mw"), { childList: true, subtree: true });   // ページ内の検索は本文を作り直すので、そのたびに整え直す
        var pad = function () { var t = d.querySelector(".wtools"); if (t) d.documentElement.style.scrollPaddingTop = (t.offsetHeight + 8) + "px"; };   // 上に固定された検索欄に見出しが隠れないようにする
        pad(); my.pad = pad;
        var h1 = d.querySelector(".wtop h1"); if (h1) h1.textContent = s.name + (s.sub ? "　" + s.sub : "");
        Array.prototype.forEach.call(d.querySelectorAll('a[href^="http"]'), function (a) { a.target = "_blank"; a.rel = "noopener noreferrer"; });
        d.addEventListener("click", function (e) {      // ページ内の移動で「戻る」の履歴を増やさない
          var a = e.target.closest && e.target.closest('a[href^="#"]'); if (!a) return;
          e.preventDefault();
          var t = d.getElementById(a.getAttribute("href").slice(1)); if (t) t.scrollIntoView();
        });
        var q = d.getElementById("q");
        // キーワード検索のヒットを順に移れるようにする（シート側の検索は絞り込みと色づけだけなので、ここで足す）
        var hitsEl = d.getElementById("hits");
        if (q && hitsEl) {
          var nv = d.createElement("span"), fi = -1, ft = 0, want = ctx ? norm(ctx).replace(/\s+/g, "") : "";
          nv.className = "opnv"; nv.hidden = true;
          nv.innerHTML = '<button type="button" data-d="-1" aria-label="前のキーワードへ">▲</button><b aria-live="polite"></b><button type="button" data-d="1" aria-label="次のキーワードへ">▼</button>';
          hitsEl.parentNode.insertBefore(nv, hitsEl.nextSibling);
          var marks = function () { return Array.prototype.filter.call(d.querySelectorAll("#mw mark"), function (m) { return m.getClientRects().length; }); };
          var go = function (i) {
            var m = marks(); nv.hidden = !m.length; pad();
            if (!m.length) { fi = -1; return; }
            fi = ((i % m.length) + m.length) % m.length;
            Array.prototype.forEach.call(d.querySelectorAll("#mw mark.opcur"), function (x) { x.classList.remove("opcur"); });
            m[fi].classList.add("opcur");
            nv.querySelector("b").textContent = (fi + 1) + " / " + m.length;
            m[fi].scrollIntoView({ block: "center", inline: "center" });
            // 横に動かせる表の中のヒットは、表の中も動かして見える位置へ（文字を大きくしていると自動では動かないことがある）
            for (var e = m[fi].parentElement; e && e !== d.body; e = e.parentElement) {
              if (e.scrollWidth <= e.clientWidth + 1 || !/auto|scroll/.test(w.getComputedStyle(e).overflowX)) continue;
              var mr = m[fi].getBoundingClientRect(), er = e.getBoundingClientRect(), k = e.clientWidth ? er.width / e.clientWidth : 1;
              e.scrollLeft += ((mr.left + mr.width / 2) - (er.left + er.width / 2)) / (k || 1);
            }
          };
          // シート側の検索が拾わない場所（開閉する項目の外にある表など）にある語は、絞り込みを解いてこちらで印を付ける
          var unOwn = function () {
            Array.prototype.forEach.call(d.querySelectorAll("#mw mark.opm"), function (x) { var p = x.parentNode; x.replaceWith(d.createTextNode(x.textContent)); if (p) p.normalize(); });
          };
          var ownFind = function (v) {
            var lv = v.toLowerCase(), root = d.getElementById("mw"); if (!root || !lv) return;
            var hit = function () {
              var tw = d.createTreeWalker(root, w.NodeFilter.SHOW_TEXT), r = [], t;
              while ((t = tw.nextNode())) { if (t.data.toLowerCase().indexOf(lv) >= 0 && !(t.parentElement && t.parentElement.closest("script,style,.wtools"))) r.push(t); }
              return r;
            };
            if (!hit().length) return;          // どこにもなければ、シート側の「該当なし」の表示のままにする
            q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); q.value = v;     // 絞り込みを解く（本文が作り直されるので、探し直す）
            var ns = hit();
            ns.forEach(function (t) {
              var f = d.createDocumentFragment(), low = t.data.toLowerCase(), i = 0, j;
              while ((j = low.indexOf(lv, i)) >= 0) {
                f.appendChild(d.createTextNode(t.data.slice(i, j)));
                var mk = d.createElement("mark"); mk.className = "opm"; mk.textContent = t.data.slice(j, j + v.length); f.appendChild(mk); i = j + v.length;
              }
              f.appendChild(d.createTextNode(t.data.slice(i)));
              var par = t.parentElement; t.replaceWith(f);
              for (var e = par; e && e !== root; e = e.parentElement) {     // 閉じている項目の中なら開く
                if (e.classList.contains("wclosed")) { e.classList.remove("wclosed"); var wh = e.querySelector(":scope>.wh"); if (wh) wh.setAttribute("aria-expanded", "true"); }
                if (e.tagName === "DETAILS") e.open = true;
              }
            });
            if (ns.length) { hitsEl.textContent = ns.length + "件"; var no = d.getElementById("none"); if (no) no.style.display = "none"; }
          };
          var first = function () {       // 打ち終わってから最初のヒットへ。検索結果から開いたときは、選んだ場所に近いヒットへ
            var m = marks(), k = 0;
            if (!m.length && q.value.trim()) { ownFind(q.value.trim()); m = marks(); }
            if (want) {
              for (var j = 0; j < m.length; j++) {
                var bl = m[j].closest("td,th,li,p,dd,dt,h2,h3,h4,summary,div") || m[j].parentNode;
                if (norm(bl.textContent).replace(/\s+/g, "").indexOf(want) >= 0) { k = j; break; }
              }
              want = "";
            }
            go(k);
          };
          q.addEventListener("input", function () { unOwn(); fi = -1; nv.hidden = true; clearTimeout(ft); if (q.value.trim()) ft = setTimeout(function () { if (cur === my) first(); }, 450); });
          q.addEventListener("keydown", function (e) { if (e.key !== "Enter") return; e.preventDefault(); clearTimeout(ft); if (fi < 0) first(); else go(fi + (e.shiftKey ? -1 : 1)); });
          nv.addEventListener("click", function (e) { e.stopPropagation();    // 表の整え直し（横の位置が先頭に戻る）を起こさない
            var b = e.target.closest("button"); if (!b) return; clearTimeout(ft); if (fi < 0) first(); else go(fi + (+b.dataset.d)); });
        }
        if (term && q) { q.value = term; q.dispatchEvent(new Event("input", { bubbles: true })); }
        else if (st.posH[id]) w.scrollTo(0, st.posH[id]);
      };
      hframe.contentWindow.location.replace(target);   // 履歴を増やさずに読み込む
    }).catch(function (err) {
      if (cur !== my) return;
      console.warn(err);
      setLoading("読み込めなかった。<br>通信できる場所で一度開くと、次からは圏外でも見られる。<br><button class=\"big\" id=\"retry\" style=\"width:auto;padding:0 22px;margin:14px auto 0\">もう一度</button>", true);
      $("retry").onclick = function () { openSheet(id, page, false, term); };
    });
  }
  $("btnMode").addEventListener("click", function () {
    if (!cur) return;
    var s = cur.s;
    if (useHtml(s)) st.usePdf[s.id] = 1; else delete st.usePdf[s.id];
    save(); openSheet(s.id, null, false);
  });
  function openSheet(id, page, push, term, ctx) {
    var s = BY[id]; if (!s) return;
    closeSheetDoc();
    if (useHtml(s)) { openHtml(s, page, push, term, ctx); return; }
    setMode(s);
    var my = cur = { s: s, pdf: null, pgs: [], vis: {}, gen: 0, page: 1, busy: false, links: {} };
    showView("viewer");
    zoom = startZoom();
    $("vName").textContent = s.name; $("vSub").textContent = s.sub;
    updateStar(); updateZoomLabel();
    if (push) history.pushState({ s: id }, "", "#" + id);
    st.recent = [id].concat(st.recent.filter(function (i) { return i !== id; })).slice(0, 8); save();

    pagesEl.innerHTML = "";
    for (var i = 0; i < s.n; i++) {
      var d = document.createElement("div");
      d.className = "pg"; d.dataset.i = i; d.style.aspectRatio = s.w + " / " + s.h;
      pagesEl.appendChild(d); my.pgs.push({ el: d, canvas: null, w: 0 });
    }
    layout();
    var start = page || st.pos[id] || 1;
    scroller.scrollLeft = 0; scrollToPage(Math.min(start, s.n) - 1, 0, false);
    updatePageNo();
    setLoading("読み込み中");

    fetchPdf(s).then(function (buf) {
      if (cur !== my) return;
      return window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise.then(function (pdf) {
        if (cur !== my) { pdf.destroy(); return; }
        my.pdf = pdf; setLoading(null);
        my.io = new IntersectionObserver(function (ents) {
          ents.forEach(function (en) { if (en.isIntersecting) my.vis[en.target.dataset.i] = 1; else delete my.vis[en.target.dataset.i]; });
          pump();
        }, { root: scroller, rootMargin: "60% 0px" });
        my.pgs.forEach(function (p) { my.io.observe(p.el); });
        if (page) flash(page - 1);
      });
    }).catch(function (err) {
      if (cur !== my) return;
      console.warn(err); pagesEl.innerHTML = ""; my.pgs = [];
      setLoading("読み込めなかった。<br>通信できる場所で一度開くと、次からは圏外でも見られる。<br><button class=\"big\" id=\"retry\" style=\"width:auto;padding:0 22px;margin:14px auto 0\">もう一度</button>", true);
      $("retry").onclick = function () { openSheet(id, page, false); };
    });
  }
  function closeSheetDoc() {
    if (!cur) return;
    if (cur.html) {
      try { var y = Math.round(hframe.contentWindow.scrollY || 0); if (y > 0) st.posH[cur.s.id] = y; else delete st.posH[cur.s.id]; save(); } catch (e) {}
      hframe.onload = null; try { hframe.contentWindow.location.replace("about:blank"); } catch (e) {}
      if (cur.blob) { try { URL.revokeObjectURL(cur.blob); } catch (e) {} }
    }
    if (cur.io) cur.io.disconnect();
    if (cur.task) { try { cur.task.cancel(); } catch (e) {} }
    if (cur.pdf) cur.pdf.destroy();
    cur.pgs.forEach(function (p) { if (p.canvas) { p.canvas.width = p.canvas.height = 0; } });
    cur = null; pagesEl.innerHTML = "";
  }
  function goHome() {
    closeSheetDoc(); setLoading(null); $("viewer").classList.remove("hm"); hframe.hidden = true; showView("home");
    refreshSaved().then(renderHome); renderHome();
  }

  function cols() { var w = scroller.clientWidth / sheetScale(); return w >= 1000 ? 3 : w >= 640 ? 2 : 1; }
  function layout() {
    var n = cols(), base = Math.min(scroller.clientWidth, n * 470 * sheetScale());
    pagesEl.style.gridTemplateColumns = "repeat(" + n + ",1fr)";
    pagesEl.style.width = Math.round(base * zoom) + "px";
  }
  function scrollToPage(i, frac, smooth) {
    if (!cur || !cur.pgs.length) return;
    var el = cur.pgs[Math.max(0, Math.min(cur.s.n - 1, i))].el;
    var top = el.offsetTop + (frac || 0) * el.offsetHeight - 8;
    var left = zoom > 1.02 ? scroller.scrollLeft : 0;
    if (cols() > 1 && zoom > 1.02) left = Math.max(0, el.offsetLeft - 8);
    scroller.scrollTo({ top: Math.max(0, top), left: left, behavior: smooth ? "smooth" : "auto" });
  }
  function flash(i) {
    var el = cur && cur.pgs[i] && cur.pgs[i].el; if (!el) return;
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }
  function currentPage() {
    if (!cur || !cur.pgs.length) return 1;
    var y = scroller.scrollTop + scroller.clientHeight * 0.3, x = scroller.scrollLeft + scroller.clientWidth * 0.3, best = 0;
    for (var i = 0; i < cur.pgs.length; i++) {
      var el = cur.pgs[i].el;
      if (el.offsetTop <= y && (el.offsetLeft <= x || cols() === 1)) best = i;
      if (el.offsetTop > y) break;
    }
    return best + 1;
  }
  function currentPos() {   // いま画面の上端にあるページ番号＋ページ内の位置（1ページ目の真ん中なら1.5）
    var p = currentPage(), el = cur.pgs[p - 1].el;
    return p + Math.max(0, Math.min(0.999, (scroller.scrollTop + 10 - el.offsetTop) / el.offsetHeight));
  }
  function updatePageNo() {
    if (!cur || !cur.pgs.length) return;
    var p = currentPage();
    $("pageNo").textContent = p + " / " + cur.s.n;
    if (p !== cur.page) {
      cur.page = p; st.pos[cur.s.id] = p; save();
      try { history.replaceState(history.state, "", "#" + cur.s.id + (p > 1 ? "/" + p : "")); } catch (e) {}
    }
  }
  var scT;
  scroller.addEventListener("scroll", function () {
    if (scT) return;
    scT = requestAnimationFrame(function () { scT = 0; updatePageNo(); });
  }, { passive: true });

  /* 描画：見えている所から順に1ページずつ。倍率が変わったら描き直す */
  function targetW(my, p) {
    var cssW = p.el.clientWidth, w = Math.round(cssW * DPR), h = w * my.s.h / my.s.w;
    if (w * h > ONE_MAX) w = Math.floor(Math.sqrt(ONE_MAX * my.s.w / my.s.h));
    return w;
  }
  function pump() {
    var my = cur; if (!my || !my.pdf || my.busy) return;
    var mid = scroller.scrollTop + scroller.clientHeight / 2, pick = -1, bestD = Infinity;
    Object.keys(my.vis).forEach(function (k) {
      var p = my.pgs[k]; if (!p || Math.abs(p.w - targetW(my, p)) <= 2) return;
      var d = Math.abs(p.el.offsetTop + p.el.offsetHeight / 2 - mid);
      if (d < bestD) { bestD = d; pick = +k; }
    });
    if (pick < 0) { evict(); return; }
    my.busy = true;
    var gen = my.gen, p = my.pgs[pick], w = targetW(my, p);
    my.pdf.getPage(pick + 1).then(function (page) {
      if (cur !== my) return;
      var vp = page.getViewport({ scale: w / page.view[2] === Infinity ? 1 : w / (page.view[2] - page.view[0]) });
      var cv = document.createElement("canvas");
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      my.task = page.render({ canvasContext: cv.getContext("2d", { alpha: false }), viewport: vp });
      var linkJob = my.links[pick] ? null : addLinks(my, pick, page);
      return my.task.promise.then(function () {
        if (cur !== my) return;
        if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); }
        p.canvas = cv; p.w = gen === my.gen ? w : -1; p.px = cv.width * cv.height;
        p.el.insertBefore(cv, p.el.firstChild);
        return linkJob;
      });
    }).catch(function (e) { if (cur !== my) return; if (e && e.name !== "RenderingCancelledException") console.error(e); p.w = targetW(my, p); })
      .then(function () { if (cur === my) { my.busy = false; my.task = null; pump(); } });
  }
  function evict() {
    var my = cur, total = 0, far = [];
    if (!my) return;
    var mid = scroller.scrollTop + scroller.clientHeight / 2;
    my.pgs.forEach(function (p, i) {
      if (!p.canvas) return;
      total += p.px;
      if (!my.vis[i]) far.push([Math.abs(p.el.offsetTop - mid), p]);
    });
    far.sort(function (a, b) { return b[0] - a[0]; });
    while (total > ALL_MAX && far.length) {
      var p = far.shift()[1]; total -= p.px;
      p.canvas.width = p.canvas.height = 0; p.canvas.remove(); p.canvas = null; p.w = 0;
    }
  }

  /* PDFの中のリンク（目次のタップ移動・外部リンク） */
  function addLinks(my, i, page) {
    my.links[i] = true;
    return page.getAnnotations().then(function (as) {
      if (cur !== my) return;
      var v = page.view, W = v[2] - v[0], H = v[3] - v[1], host = my.pgs[i].el;
      as.forEach(function (a) {
        if (a.subtype !== "Link" || !a.rect || (!a.url && !a.dest)) return;
        var el = document.createElement("a"), r = a.rect;
        el.style.left = (Math.min(r[0], r[2]) - v[0]) / W * 100 + "%";
        el.style.top = (1 - (Math.max(r[1], r[3]) - v[1]) / H) * 100 + "%";
        el.style.width = Math.abs(r[2] - r[0]) / W * 100 + "%";
        el.style.height = Math.abs(r[3] - r[1]) / H * 100 + "%";
        if (a.url) { el.href = a.url; el.target = "_blank"; el.rel = "noopener noreferrer"; }
        else { el.href = "#"; el.addEventListener("click", function (e) { e.preventDefault(); goDest(my, a.dest); }); }
        host.appendChild(el);
      });
    }).catch(function () {});
  }
  function goDest(my, dest) {
    Promise.resolve(typeof dest === "string" ? my.pdf.getDestination(dest) : dest).then(function (d) {
      if (!d || cur !== my) return;
      return Promise.resolve(typeof d[0] === "object" ? my.pdf.getPageIndex(d[0]) : d[0]).then(function (idx) {
        if (cur !== my) return;
        var kind = d[1] && d[1].name, y = kind === "XYZ" ? d[3] : (kind === "FitH" || kind === "FitBH") ? d[2] : null;
        var frac = (y == null || !isFinite(y)) ? 0 : Math.max(0, Math.min(1, 1 - y / my.s.h));
        scrollToPage(idx, frac, false); flash(idx);
      });
    }).catch(function () {});
  }

  /* 拡大縮小 */
  var zT;
  function updateZoomLabel() { $("btnZoom").textContent = Math.round(zoom * 100) + "%"; }
  function setZoom(z, cx, cy) {
    if (!cur) return;
    z = Math.max(ZMIN, Math.min(ZMAX, z));
    if (Math.abs(z - zoom) < 0.001) return;
    var r = scroller.getBoundingClientRect();
    if (cx == null) { cx = r.width / 2; cy = r.height / 2; } else { cx -= r.left; cy -= r.top; }
    var W0 = pagesEl.offsetWidth, H0 = pagesEl.offsetHeight;
    var offX = pagesEl.offsetLeft, fx = (scroller.scrollLeft + cx - offX) / W0, fy = (scroller.scrollTop + cy) / H0;
    zoom = z; layout();
    var W1 = pagesEl.offsetWidth, H1 = pagesEl.offsetHeight;
    scroller.scrollLeft = fx * W1 + pagesEl.offsetLeft - cx;
    scroller.scrollTop = fy * H1 - cy;
    updateZoomLabel();
    clearTimeout(zT);
    zT = setTimeout(function () { if (cur) { cur.gen++; if (cur.task && cur.busy) { /* 今の1枚は描き切ってから描き直す */ } pump(); } }, 160);
  }
  $("btnIn").addEventListener("click", function () { setZoom(zoom < 1.5 ? 1.5 : zoom < 2 ? 2 : zoom + 0.5); });
  $("btnOut").addEventListener("click", function () { setZoom(zoom > 2 ? zoom - 0.5 : zoom > 1.5 ? 1.5 : 1); });
  $("btnZoom").addEventListener("click", function () { setZoom(Math.abs(zoom - startZoom()) < 0.03 ? 1 : startZoom()); });

  var pinch = null, lastTap = null;
  function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
  scroller.addEventListener("touchstart", function (e) {
    if (e.touches.length === 2) { pinch = { d: dist(e.touches), z: zoom }; lastTap = null; }
  }, { passive: true });
  scroller.addEventListener("touchmove", function (e) {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    setZoom(pinch.z * dist(e.touches) / pinch.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  }, { passive: false });
  scroller.addEventListener("touchend", function (e) {
    if (pinch) { if (e.touches.length < 2) pinch = null; return; }
    if (e.changedTouches.length !== 1 || e.touches.length) return;
    var t = e.changedTouches[0], now = Date.now();
    if (lastTap && now - lastTap.t < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 32) {
      e.preventDefault(); lastTap = null;
      setZoom(zoom > startZoom() + 0.05 ? startZoom() : 2, t.clientX, t.clientY);
    } else lastTap = { t: now, x: t.clientX, y: t.clientY };
  }, { passive: false });
  scroller.addEventListener("touchmove", function () { lastTap = null; }, { passive: true });
  scroller.addEventListener("dblclick", function (e) { setZoom(zoom > startZoom() + 0.05 ? startZoom() : 2, e.clientX, e.clientY); });
  scroller.addEventListener("wheel", function (e) {
    if (!e.ctrlKey) return; e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY);
  }, { passive: false });
  var rsT;
  window.addEventListener("resize", function () {
    clearTimeout(rsT);
    rsT = setTimeout(function () { if (!cur) return; var p = cur.page; layout(); scrollToPage(p - 1, 0, false); cur.gen++; pump(); }, 150);
  });

  document.addEventListener("keydown", function (e) {
    if (!cur || !$("sheet").hidden) return;
    if (e.key === "PageDown" || e.key === "ArrowRight") { e.preventDefault(); scrollToPage(currentPage(), 0, false); }
    if (e.key === "PageUp" || e.key === "ArrowLeft") { e.preventDefault(); scrollToPage(currentPage() - 2, 0, false); }
  });
  $("btnBack").addEventListener("click", function () { if (history.state && history.state.s) history.back(); else goHome(); });
  $("btnStar").addEventListener("click", function () {
    if (!cur) return; toggleFav(cur.s.id); updateStar();
    toast(st.fav.indexOf(cur.s.id) >= 0 ? "お気に入りに入れた" : "お気に入りから外した");
  });

  /* ---------- 下から出るパネル（目次・このアプリについて） ---------- */
  function openPanel(html) {
    $("sheetBody").innerHTML = html; $("sheetBody").scrollTop = 0;
    $("shade").hidden = false; $("sheet").hidden = false;
    var s = history.state || {};
    if (!s.panel) history.pushState({ s: s.s, panel: true }, "");
  }
  function hidePanel() { $("shade").hidden = true; $("sheet").hidden = true; }
  function closePanel() { if (history.state && history.state.panel) history.back(); else hidePanel(); }
  $("shade").addEventListener("click", closePanel);

  $("btnToc").addEventListener("click", function () {
    if (!cur) return;
    var s = cur.s, p = currentPage(), rows = [[1, "表紙・目次", 0]].concat(s.toc);
    if (!s.toc.length) { rows = []; for (var i = 1; i <= s.n; i++) rows.push([i, (window.SEARCH[s.id][i - 1] || "").slice(0, 26) || i + "ページ", 0]); }
    var here = currentPos(), curIdx = 0; rows.forEach(function (r, i) { if (r[0] + r[2] <= here + 0.02) curIdx = i; });
    openPanel("<h2>" + esc(s.name) + " の目次</h2>" + rows.map(function (r, i) {
      return '<button class="row' + (i === curIdx ? " cur" : "") + '" data-go="' + r[0] + '" data-f="' + r[2] + '"><span class="p">p.' + r[0] + "</span><span>" + esc(r[1]) + "</span></button>";
    }).join(""));
    var c = $("sheetBody").querySelector(".cur"); if (c) c.scrollIntoView({ block: "center" });
  });
  $("btnFs").addEventListener("click", function () {
    openPanel("<h2>文字サイズ</h2>" + fsHtml() + "<p>一覧や説明の文字と、シートの文字の大きさが変わる。HTML版があるシートは画面の幅で折り返す。PDFのシートは拡大して開くので、幅に収まらないときは横にも動かして読む。</p>");
  });
  $("btnFs2").addEventListener("click", function () { $("btnFs").click(); });
  $("btnFs3").addEventListener("click", function () { $("btnFs").click(); });
  $("btnFs4").addEventListener("click", function () { $("btnFs").click(); });
  $("btnFs5").addEventListener("click", function () { $("btnFs").click(); });
  $("btnFs6").addEventListener("click", function () { $("btnFs").click(); });
  $("btnCalcBack").addEventListener("click", function () { if (history.state && history.state.calc) history.back(); else goHome(); });
  $("sheetBody").addEventListener("click", function (e) {
    var fsb = e.target.closest("[data-fs]");
    if (fsb) { setFs(+fsb.dataset.fs); return; }
    var g = e.target.closest("[data-go]");
    if (g) { var pg = +g.dataset.go, fr = +g.dataset.f || 0; closePanel(); setTimeout(function () { scrollToPage(pg - 1, fr, false); flash(pg - 1); }, 60); return; }
    if (e.target.id === "siteLockBtn") { siteForget().then(function () { location.reload(); }); return; }
    if (e.target.id === "admOpen") { openAdm(false); return; }
    if (e.target.id === "admRe") { openAdm(true); return; }
    if (e.target.id === "admGo") { admUnlock(e.target); return; }
    if (e.target.id === "admMake") { admMake(e.target); return; }
    if (e.target.id === "admCopy") { admCopy(); return; }
    if (e.target.id === "admLock") { admLock(); closePanel(); toast("ロックした"); return; }
    if (e.target.id === "helpOpen") { $("sheetBody").innerHTML = helpHtml(); $("sheetBody").scrollTop = 0; return; }
    if (e.target.id === "saveAll") saveAll(e.target);
    if (e.target.id === "fbSend") sendFeedback(e.target);
    if (e.target.id === "fbOpen") { hidePanel(); openFeedback(cur ? cur.s.id : null); }
    if (e.target.id === "reload") {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {}).then(function () { location.reload(); });
      else location.reload();
    }
  });
  /* ---------- 確認テスト ----------
     問題はシートの本文に書いてあることだけから作り、各問に根拠の項目を付けてある（quiz/<id>.json → 組み立てで1つにまとめる）。
     成績はこの端末の中だけに残す（送らない）。trial の印がある問題は、試作の表示をオンにした端末でだけ出る（アドレスの末尾に #trial） */
  var QZ = {}, qz = null;
  var LV = { b: "基本", a: "応用" }, LVS = { b: "初期研修医向け", a: "専攻医向け" };
  function qzOk(id) { return !!QZ[id] && (!QZ[id].trial || st.trial); }
  function qzList(id, lv) { var r = []; QZ[id].q.forEach(function (q, i) { if (q.lv === lv) r.push(i); }); return r; }
  function qzRec(id, lv) { var r = st.qz[id] && st.qz[id][lv]; return r && r.h === QZ[id].h ? r : null; }
  function quizLoad() {
    var p = C.lock ? (siteKey ? fetch("s/quiz.m", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.arrayBuffer(); }).then(function (b) { return ADM.open(siteKey, b); }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); }) : Promise.reject())
      : fetch("quiz.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); });
    return p.then(function (d) {
      QZ = d.quiz || {};
      if (cur) $("btnQuiz").hidden = !qzOk(cur.s.id); else if ($("quiz").hidden && $("calc").hidden) renderHome();
      if (mq && qzOk(mq[1]) && !cur && $("quiz").hidden) { openQuiz(mq[1], true); mq = null; }
    }, function () {});
  }
  function quizCard(id) {
    var z = QZ[id], rb = qzRec(id, "b"), ra = qzRec(id, "a");
    var sub = ["b", "a"].filter(function (l) { return qzList(id, l).length; }).map(function (l) { var r = qzRec(id, l); return LV[l] + " " + qzList(id, l).length + "問" + (r ? "（前回 " + r.s + "/" + r.n + "）" : ""); }).join("・");
    var done = ["b", "a"].filter(function (l) { return qzRec(id, l); }).map(function (l) { var r = qzRec(id, l); return LV[l] + " " + r.s + "/" + r.n; }).join("・");
    return '<button class="qzb" data-quiz="' + id + '" aria-label="' + esc(z.name) + "の確認テスト。" + sub + '">' + esc(z.name) + (z.trial ? '<i>試作</i>' : "") + (done ? "<span>" + done + "</span>" : "") + "</button>";
  }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function openQuiz(id, push) {
    if (!qzOk(id)) return;
    closeSheetDoc(); setLoading(null); $("viewer").classList.remove("hm"); hframe.hidden = true; showView("quiz");
    if (!qz || qz.id !== id) qz = { id: id, lv: (qz && qz.lv) || "b", ph: "start" };
    else if (push && qz.ph !== "q") qz.ph = "start";
    if (push) history.pushState({ quiz: id }, "", "#quiz/" + id);
    quizRender();
  }
  function quizStart(only) {
    var id = qz.id, list = only || qzList(id, qz.lv);
    qz.run = shuffle(list.slice()).map(function (qi) {
      var q = QZ[id].q[qi], o = { qi: qi };
      if (q.t === "mc") o.ord = shuffle(q.c.map(function (_, i) { return i; }));   // 選択肢は毎回並べ替える（正解は元の1番目）
      return o;
    });
    qz.i = 0; qz.ph = "q"; qz.part = !!only; quizRender();
  }
  function fillOk(q, v) {
    var n = function (x) { return String(x).normalize("NFKC").replace(/[\s,，、]/g, "").toLowerCase(); };
    var a = n(v); if (!a) return false;
    return q.a.some(function (x) { var b = n(x); return a === b || (/^[\d.]+$/.test(a) && /^[\d.]+$/.test(b) && parseFloat(a) === parseFloat(b)); });
  }
  function quizAnswer(v) {
    var r = qz.run[qz.i], q = QZ[qz.id].q[r.qi];
    if (r.done) return;
    r.v = v; r.ok = q.t === "mc" ? r.ord[v] === 0 : q.t === "tf" ? v === q.a : fillOk(q, v);
    r.done = true; quizRender();
  }
  function quizFinish() {
    var id = qz.id, ok = qz.run.filter(function (r) { return r.ok; }).length;
    if (!qz.part) {      // 全問を解いたときだけ成績を残す
      st.qz[id] = st.qz[id] || {};
      st.qz[id][qz.lv] = { s: ok, n: qz.run.length, h: QZ[id].h, w: qz.run.filter(function (r) { return !r.ok; }).map(function (r) { return r.qi; }) };
    } else {
      var rec = qzRec(id, qz.lv);
      if (rec) rec.w = rec.w.filter(function (qi) { return !qz.run.some(function (r) { return r.qi === qi && r.ok; }); });
    }
    save(); qz.ph = "end"; quizRender();
  }
  function ansText(q) { return q.t === "mc" ? q.c[0] : q.t === "tf" ? (q.a ? "○（正しい）" : "×（誤り）") : q.a[0] + (q.u || ""); }
  function qKind(q) { return q.t === "mc" ? "選択" : q.t === "tf" ? "○×" : "穴埋め"; }
  function fbHtml(q, r) {
    return '<div class="qfb ' + (r.ok ? "ok" : "ng") + '"><b>' + (r.ok ? "正解" : "不正解") + "</b>" + (r.ok ? "" : "<span>正しい答え：" + esc(ansText(q)) + "</span>") + "</div>" +
      '<p class="qex">' + esc(q.ex) + "</p>" +
      '<p class="qsec">根拠：シートの「' + esc(q.sec) + "」</p>" +
      (BY[qz.id] ? '<button class="big ghost" data-qa="see">シートのこの項目を開く</button>' : "");
  }
  function quizRender() {
    var id = qz.id, z = QZ[id], h = "", M = $("quizMain");
    $("qzSub").textContent = z.name + (qz.ph === "q" ? "　" + LV[qz.lv] + (qz.part ? "（まちがえた問題）" : "") : "");
    if (qz.ph === "start") {
      var n = qzList(id, qz.lv).length, rec = qzRec(id, qz.lv), w = rec ? rec.w.filter(function (i) { return z.q[i]; }) : [];
      h = '<div class="qbox"><h2>' + esc(z.name) + "</h2>" +
        (z.trial ? '<p class="qtrial">試作中の問題。内容の確認が済んでいないので、ほかの人にはまだ見えない。</p>' : "") +
        "<p>シートに書いてあることから出題する。選択・○×・穴埋めが混ざる。答えるたびに、解説と根拠の項目が出る。</p>" +
        '<div class="seg" role="group" aria-label="レベル">' + ["b", "a"].map(function (l) {
          return '<button data-qlv="' + l + '"' + (qz.lv === l ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + "><b>" + LV[l] + "</b>" + LVS[l] + "・" + qzList(id, l).length + "問</button>";
        }).join("") + "</div>" +
        (rec ? '<p class="qrec">前回：' + rec.s + " / " + rec.n + " 問正解</p>" : "") +
        '<button class="big" data-qa="go"' + (n ? "" : " disabled") + ">はじめる（" + n + "問）</button>" +
        (w.length ? '<button class="big ghost" data-qa="wrong">前回まちがえた問題だけ（' + w.length + "問）</button>" : "") +
        (st.trial ? '<button class="big ghost" data-qa="list">問題と答えの一覧（確認用）</button>' : "") +
        (BY[id] ? '<button class="big ghost" data-qa="sheet">シートを読む</button>' : '<p class="qsec">このシートは、まだサイトに載っていない。</p>') +
        '<p class="qnote">成績はこの端末の中だけに残り、どこにも送られない。問題はシートの内容の確認用で、診療の判断は原典・最新のガイドラインで確かめること。</p></div>';
    } else if (qz.ph === "q") {
      var r = qz.run[qz.i], q = z.q[r.qi];
      h = '<div class="qbox"><p class="qprog"><span>' + (qz.i + 1) + " / " + qz.run.length + '</span><span class="qk">' + qKind(q) + '</span></p><div class="qbar"><i style="width:' + Math.round(qz.i / qz.run.length * 100) + '%"></i></div>' +
        '<p class="qq">' + esc(q.q) + "</p>";
      if (q.t === "mc") h += '<div class="qcs">' + r.ord.map(function (ci, k) {
        var cls = r.done ? (ci === 0 ? " ok" : k === r.v ? " ng" : "") : "";
        return '<button class="qc' + cls + '" data-qv="' + k + '"' + (r.done ? " disabled" : "") + ">" + esc(q.c[ci]) + "</button>";
      }).join("") + "</div>";
      else if (q.t === "tf") h += '<div class="qtf">' + [[true, "○", "正しい"], [false, "×", "誤り"]].map(function (o) {
        var cls = r.done ? (o[0] === q.a ? " ok" : o[0] === r.v ? " ng" : "") : "";
        return '<button class="qc' + cls + '" data-qtf="' + (o[0] ? 1 : 0) + '"' + (r.done ? " disabled" : "") + "><b>" + o[1] + "</b>" + o[2] + "</button>";
      }).join("") + "</div>";
      else h += '<form class="qfill" id="qfForm"><input id="qfIn" type="text" inputmode="' + (q.a.every(function (x) { return /^[\d.,]+$/.test(x); }) ? "decimal" : "text") + '" autocomplete="off" enterkeyhint="done" aria-label="答え"' + (r.done ? ' disabled value="' + esc(r.v) + '"' : "") + "><span>" + esc(q.u || "") + "</span>" +
        (r.done ? "" : '<button class="big" type="submit">答える</button>') + "</form>";
      if (r.done) h += fbHtml(q, r) + '<button class="big" data-qa="next">' + (qz.i + 1 < qz.run.length ? "次の問題へ" : "結果を見る") + "</button>";
      h += "</div>";
    } else if (qz.ph === "end") {
      var ok = qz.run.filter(function (x) { return x.ok; }).length, ng = qz.run.filter(function (x) { return !x.ok; });
      h = '<div class="qbox"><h2>結果</h2><p class="qscore"><b>' + ok + "</b> / " + qz.run.length + " 問正解</p>" +
        (ng.length ? '<div class="grp">まちがえた問題</div>' + ng.map(function (x) { var q = z.q[x.qi]; return '<div class="qrev"><p class="qq">' + esc(q.q) + '</p><p class="qans">答え：' + esc(ansText(q)) + '</p><p class="qex">' + esc(q.ex) + '</p><p class="qsec">根拠：シートの「' + esc(q.sec) + "」</p></div>"; }).join("") : "<p>全問正解。</p>") +
        (ng.length ? '<button class="big" data-qa="again">まちがえた問題をもう一度（' + ng.length + "問）</button>" : "") +
        '<button class="big ghost" data-qa="top">テストの最初に戻る</button>' +
        (BY[id] ? '<button class="big ghost" data-qa="sheet">シートを読む</button>' : "") + "</div>";
    } else if (qz.ph === "list") {
      h = '<div class="qbox"><h2>問題と答えの一覧</h2><p>確認用。直したい問題は、番号と直し方を伝えれば反映する。</p>' + ["b", "a"].map(function (l) {
        return '<div class="grp">' + LV[l] + "（" + LVS[l] + "）</div>" + qzList(id, l).map(function (qi, k) {
          var q = z.q[qi];
          return '<div class="qrev"><p class="qq"><span class="qno">' + LV[l] + (k + 1) + "・" + qKind(q) + "</span>" + esc(q.q) + "</p>" +
            (q.t === "mc" ? '<ul class="qcl">' + q.c.map(function (c, i) { return "<li" + (i === 0 ? ' class="ok"' : "") + ">" + esc(c) + "</li>"; }).join("") + "</ul>" : '<p class="qans">答え：' + esc(ansText(q)) + (q.t === "fill" && q.a.length > 1 ? "（" + q.a.slice(1).map(esc).join("、") + " も正解）" : "") + "</p>") +
            '<p class="qex">' + esc(q.ex) + '</p><p class="qsec">根拠：シートの「' + esc(q.sec) + "」</p></div>";
        }).join("");
      }).join("") + '<button class="big ghost" data-qa="top">テストの最初に戻る</button></div>';
    }
    M.innerHTML = h; M.scrollTop = 0;
    if (qz.ph === "q" && !qz.run[qz.i].done && $("qfIn")) { try { $("qfIn").focus(); } catch (e) {} }
    if (qz.ph === "q" && qz.run[qz.i].done) { var f = M.querySelector(".qfb"); if (f && f.scrollIntoView) f.scrollIntoView({ block: "nearest" }); }
  }
  $("quizMain").addEventListener("submit", function (e) { e.preventDefault(); var v = $("qfIn").value; if (!v.trim()) { toast("答えを入れてください"); return; } quizAnswer(v); });
  $("quizMain").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b || !qz) return;
    if (b.dataset.qlv) { qz.lv = b.dataset.qlv; quizRender(); return; }
    if (b.dataset.qv) { quizAnswer(+b.dataset.qv); return; }
    if (b.dataset.qtf) { quizAnswer(b.dataset.qtf === "1"); return; }
    var a = b.dataset.qa; if (!a) return;
    if (a === "go") quizStart();
    else if (a === "wrong") { var rec = qzRec(qz.id, qz.lv); quizStart(rec.w.filter(function (i) { return QZ[qz.id].q[i]; })); }
    else if (a === "again") quizStart(qz.run.filter(function (r) { return !r.ok; }).map(function (r) { return r.qi; }));
    else if (a === "next") { if (qz.i + 1 < qz.run.length) { qz.i++; quizRender(); } else quizFinish(); }
    else if (a === "top") { qz.ph = "start"; quizRender(); }
    else if (a === "list") { qz.ph = "list"; quizRender(); }
    else if (a === "sheet") openSheet(qz.id, null, true);
    else if (a === "see") openSheet(qz.id, null, true, QZ[qz.id].q[qz.run[qz.i].qi].k);
  });
  $("btnQuiz").addEventListener("click", function () { if (cur) openQuiz(cur.s.id, true); });
  $("btnQuizBack").addEventListener("click", function () {
    if (qz && (qz.ph === "list" || qz.ph === "end")) { qz.ph = "start"; quizRender(); return; }
    if (qz && qz.ph === "q") { qz.ph = "start"; quizRender(); toast("テストを中断した"); return; }
    if (history.state && history.state.quiz) history.back(); else goHome();
  });

  /* ---------- かんたんフロー ----------
     シートの内容を、場面（外来初診時・結果が出てから・入院時など）ごとに数手順へ縮めたもの。tools ブランチの flow/<id>.json。
     書いてあるのはシートにある内容だけで、各手順からシートの該当箇所へ飛べる。細かい項目は電子カルテのセットに任せ、
     画面にはセットの場所（研修医用＞疾患別＞…）だけを出す。カルテとの連携はしない */
  var FL = {}, flCur = null, flScene = {};
  function flOk(id) { return !!FL[id] && (!FL[id].trial || st.trial); }
  function flowLoad() {
    var p = C.lock ? (siteKey ? fetch("s/flow.m", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.arrayBuffer(); }).then(function (b) { return ADM.open(siteKey, b); }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); }) : Promise.reject())
      : fetch("flow.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); });
    return p.then(function (d) {
      FL = d.flow || {};
      if (cur) $("btnFlow").hidden = !flOk(cur.s.id); else if ($("quiz").hidden && $("calc").hidden && $("papers").hidden && $("flow").hidden) renderHome();
      if (mf && flOk(mf[1]) && !cur && $("flow").hidden) { openFlow(mf[1], true); mf = null; }
    }, function () {});
  }
  function openFlow(id, push) {
    if (!flOk(id)) return;
    closeSheetDoc(); setLoading(null); $("viewer").classList.remove("hm"); hframe.hidden = true; showView("flow");
    flCur = id; $("flTtl").textContent = FL[id].name;
    if (push) history.pushState({ flow: id }, "", "#flow/" + id);
    flowRender(); $("flowMain").scrollTop = 0;
  }
  var flOpen = {};
  function flowRender() {
    var f = FL[flCur], si = Math.min(flScene[flCur] || 0, f.scenes.length - 1), sc = f.scenes[si];
    var all = sc.steps.every(function (x, i) { return flOpen[flCur + "/" + si + "/" + i]; });
    var h = '<div class="qbox">' + (f.trial ? '<p class="ppnote">試作。内容の確認がまだ済んでいない。</p>' : "") +
      '<div class="flt" role="tablist" aria-label="場面">' + f.scenes.map(function (x, i) { return '<button role="tab" data-fls="' + i + '"' + (i === si ? ' class="on" aria-selected="true"' : ' aria-selected="false"') + ">" + esc(x.t) + "</button>"; }).join("") + "</div>" +
      '<ol class="flw">' + sc.steps.map(function (x, i) {
        var op = !!flOpen[flCur + "/" + si + "/" + i];
        return '<li' + (op ? ' class="on"' : "") + '><button class="flh" data-flo="' + i + '" aria-expanded="' + op + '"><span class="fln">' + (i + 1) + "</span><b>" + esc(x.t) + "</b>" + (x.set ? '<i>セット</i>' : "") + '<span class="flc">' + (op ? "▴" : "▾") + "</span></button>" +
          (op ? '<div class="flb">' +
            (x.d && x.d.length ? "<ul>" + x.d.map(function (y) { return "<li>" + esc(y) + "</li>"; }).join("") + "</ul>" : "") +
            (x.br && x.br.length ? '<div class="flr">' + x.br.map(function (y) { return "<p><span>" + esc(y[0]) + "</span><em>→ " + esc(y[1]) + "</em></p>"; }).join("") + "</div>" : "") +
            (x.set ? '<p class="fls"><span>カルテのセット</span>' + esc(x.set) + "</p>" : "") +
            '<button class="flk" data-flk="' + i + '">くわしく：' + esc(x.sec) + " ›</button></div>" : "") + "</li>";
      }).join("") + "</ol>" +
      '<button class="big ghost" data-flo="all">' + (all ? "すべて閉じる" : "すべて開く") + "</button>" +
      '<p class="qsec">シートの内容を短く並べたもの。数値の条件や例外はシートで確かめる。</p>' +
      '<button class="big ghost" data-flk="all">シート全体を開く</button></div>';
    $("flowMain").innerHTML = h;
  }
  $("flowMain").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b || !flCur) return;
    var si = Math.min(flScene[flCur] || 0, FL[flCur].scenes.length - 1), sc = FL[flCur].scenes[si];
    if (b.dataset.fls) { flScene[flCur] = +b.dataset.fls; flowRender(); $("flowMain").scrollTop = 0; return; }
    if (b.dataset.flo === "all") { var all = sc.steps.every(function (x, i) { return flOpen[flCur + "/" + si + "/" + i]; }); sc.steps.forEach(function (x, i) { flOpen[flCur + "/" + si + "/" + i] = !all; }); flowRender(); if (all) $("flowMain").scrollTop = 0; return; }
    if (b.dataset.flo) {
      var k = flCur + "/" + si + "/" + b.dataset.flo, y = b.getBoundingClientRect().top; flOpen[k] = !flOpen[k]; flowRender();
      var nb = $("flowMain").querySelector('[data-flo="' + b.dataset.flo + '"]'); if (nb) $("flowMain").scrollTop += nb.getBoundingClientRect().top - y;   // 押した行が動かないようにする
      return;
    }
    if (b.dataset.flk === "all") { openSheet(flCur, null, true); return; }
    if (b.dataset.flk) openSheet(flCur, null, true, sc.steps[+b.dataset.flk].k);
  });
  $("btnFlow").addEventListener("click", function () { if (cur) openFlow(cur.s.id, true); });
  $("btnFlBack").addEventListener("click", function () { if (history.state && history.state.flow) history.back(); else goHome(); });

  /* ---------- 論文ピックアップ ----------
     毎週の定期作業が選んだ論文（総合診療・内分泌代謝、各3本）。tools ブランチの papers/ を組み立てで1つにまとめたもの。
     AIが自動で集めて要約したもので、人の確認は入っていない。画面にそのことを必ず出す */
  var PP = { weeks: [] }, PPF = { gp: "総合診療", endo: "内分泌・代謝" }, ppF = "all", ppOpen = {};
  function ppOk() { return !!(PP.weeks && PP.weeks.length) && (!PP.trial || st.trial); }
  function ppDate(w) { var m = /^(\d+)-(\d+)-(\d+)$/.exec(w); return m ? m[1] + "." + (+m[2]) + "." + (+m[3]) : w; }
  function papersLoad() {
    var p = C.lock ? (siteKey ? fetch("s/papers.m", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.arrayBuffer(); }).then(function (b) { return ADM.open(siteKey, b); }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); }) : Promise.reject())
      : fetch("papers.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); });
    return p.then(function (d) {
      PP = d.papers || { weeks: [] };
      if (!$("papers").hidden) papersRender(); else if (!cur && $("quiz").hidden && $("calc").hidden) renderHome();
      if (location.hash === "#papers" && ppOk() && !cur && $("papers").hidden) openPapers(false);
    }, function () {});
  }
  function openPapers(push) {
    if (!ppOk()) return;
    closeSheetDoc(); setLoading(null); $("viewer").classList.remove("hm"); hframe.hidden = true; showView("papers");
    if (push) history.pushState({ papers: 1 }, "", "#papers");
    papersRender(); $("papersMain").scrollTop = 0;
  }
  var ppQ = "", ppWk = {}, PP_OPEN_N = 4;
  function ppHit(p, q) { return norm([p.jt, p.title, p.journal, p.one, p.design].filter(Boolean).join(" ")).indexOf(q) >= 0; }
  function ppList() {
    var q = norm(ppQ.trim()), h = "";
    var ws = PP.weeks.filter(function (w) { return ppF === "all" || w.field === ppF; });
    if (!ws.length) return "<p>この分野の論文は、まだ入っていない。</p>";
    var total = 0, shown = 0;
    ws.forEach(function (w, wi) {
      var its = w.items.map(function (p, i) { return { p: p, i: i }; });
      if (q) its = its.filter(function (x) { return ppHit(x.p, q); });
      if (!its.length) return;
      total += its.length;
      var wk = w.week + "-" + w.field, open = q ? true : (wk in ppWk ? ppWk[wk] : wi < PP_OPEN_N);
      h += '<button class="grp ppw" data-ppw="' + wk + '" aria-expanded="' + open + '"' + (q ? " disabled" : "") + ">" + esc(ppDate(w.week)) + "の週　" + PPF[w.field] + "<span>" + its.length + "本" + (q ? "" : open ? " ▴" : " ▾") + "</span></button>";
      if (!open) return;
      its.forEach(function (x) {
        if (q && shown >= 60) return;
        shown++;
        var p = x.p, k = wk + "-" + x.i, op = !!ppOpen[k], meta = [p.journal, p.ym, p.design].filter(Boolean).join("・");
        h += '<article class="pp' + (op ? " on" : "") + '"><button class="pph" data-ppk="' + k + '" aria-expanded="' + op + '"><b' + (p.jt ? "" : ' class="en"') + ">" + esc(p.jt || p.title) + "</b><span>" + esc(meta) + "</span></button>" +
          '<p class="ppone">' + esc(p.one) + "</p>";
        if (op) {
          h += '<div class="ppd">';
          if (p.jt || p.authors) h += '<p class="ppt">' + (p.jt ? esc(p.title) : "") + (p.jt && p.authors ? "<br>" : "") + (p.authors ? esc(p.authors) : "") + "</p>";
          if (p.sum && p.sum.length) h += "<h4>研究の概要</h4><dl>" + p.sum.map(function (y) { return "<dt>" + esc(y[0]) + "</dt><dd>" + esc(y[1]) + "</dd>"; }).join("") + "</dl>";
          if (p.points) h += "<h4>臨床的に重要なポイント</h4><p>" + esc(p.points) + "</p>";
          if (p.limits) h += "<h4>限界</h4><p>" + esc(p.limits) + "</p>";
          if (p.memo) h += "<h4>実践メモ</h4><p>" + esc(p.memo) + "</p>";
          if (p.why) h += "<h4>選んだ理由</h4><p>" + esc(p.why) + "</p>";
          h += '<p class="qsec">要約の元：' + (p.conf ? esc(p.conf) : p.basis === "不明" ? "記録なし（以前のNotionの記録から移したもの）" : esc(p.basis) + "まで読んで作成") + "</p>";
          h += p.url ? '<a class="big ghost ppl" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">原著のページを開く' + EXT + "</a>" : '<p class="qsec">原著のリンクは記録がない。題名で検索して確認する。</p>';
          h += "</div>";
        }
        h += "</article>";
      });
    });
    if (q) h = '<p class="qsec">' + (total ? "「" + esc(ppQ.trim()) + "」を含む論文：" + total + "本" + (total > shown ? "（はじめの" + shown + "本を表示。語を足すと絞れる）" : "") : "「" + esc(ppQ.trim()) + "」を含む論文はない。") + "</p>" + h;
    return h;
  }
  function papersRender() {
    var n = PP.weeks.reduce(function (a, w) { return a + w.items.length; }, 0);
    $("papersMain").innerHTML = '<div class="qbox"><p class="ppnote">AIが自動で集めて要約したもの。内容の確認は入っておらず、誤りを含むことがある。診療や発表に使う前に、必ず原著を確認すること。</p>' +
      '<div class="seg pps" role="group" aria-label="分野">' + [["all", "すべて"], ["gp", "総合診療"], ["endo", "内分泌・代謝"]].map(function (x) {
        return '<button data-ppf="' + x[0] + '"' + (ppF === x[0] ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + ">" + x[1] + "</button>";
      }).join("") + "</div>" +
      '<input id="ppQ" class="ppq" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="論文をさがす（全' + n + '本。薬剤名・病名・雑誌名）" aria-label="論文をさがす" value="' + esc(ppQ) + '">' +
      '<div id="ppList">' + ppList() + "</div></div>";
  }
  var ppT = 0;
  $("papersMain").addEventListener("input", function (e) {
    if (e.target.id !== "ppQ") return;
    ppQ = e.target.value; clearTimeout(ppT);
    ppT = setTimeout(function () { var l = $("ppList"); if (l) l.innerHTML = ppList(); }, 200);      // 入力欄は作り直さない（キーボードが閉じないように）
  });
  $("papersMain").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.dataset.ppf) { ppF = b.dataset.ppf; $("ppList").innerHTML = ppList(); [].forEach.call($("papersMain").querySelectorAll("[data-ppf]"), function (x) { var on = x.dataset.ppf === ppF; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); }); return; }
    var y = b.getBoundingClientRect().top, sel = null;
    if (b.dataset.ppw) { var wk = b.dataset.ppw; ppWk[wk] = b.getAttribute("aria-expanded") !== "true"; sel = '[data-ppw="' + wk + '"]'; }
    else if (b.dataset.ppk) { var k = b.dataset.ppk; ppOpen[k] = !ppOpen[k]; sel = '[data-ppk="' + k + '"]'; }
    if (!sel) return;
    $("ppList").innerHTML = ppList();
    var nb = $("papersMain").querySelector(sel);      // 開閉しても、押した行が同じ高さに残るようにする
    if (nb) $("papersMain").scrollTop += nb.getBoundingClientRect().top - y;
  });
  $("btnPpBack").addEventListener("click", function () { if (history.state && history.state.papers) history.back(); else goHome(); });

  /* ---------- 使い方 ---------- */
  function helpHtml() {
    var H = function (t) { return "<h3>" + t + "</h3>"; }, L = function (a) { return '<ul class="hl">' + a.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>"; };
    return '<h2>使い方</h2><p>one-pager（病態ごとのまとめ）を、スマホで読むためのページ。はじめての人は「1」と「4」だけ先にやっておくとよい。</p>' +
      H("1　はじめて開くとき") + L([
        (C.lock ? "合言葉を入れる。一度入れると、その端末では次から聞かれない。大文字・小文字、全角・半角はどちらでもよい。" : "合言葉はいらない。そのまま使える。"),
        "ホーム画面に置くと、アプリのように1タップで開ける。やり方は下のとおり。"]) +
      '<p class="hsub">Android（Chrome）</p>' + L([
        "右上のメニュー（︙）を押す。",
        "「ホーム画面に追加」を選び、「インストール」または「追加」を押す。"]) +
      '<p class="hsub">iPhone（Safari）</p>' + L([
        "Safariでこのページを開く。",
        "共有ボタン（四角から上向きの矢印が出ている印）を押す。",
        "下へ送って「ホーム画面に追加」を選び、右上の「追加」を押す。",
        (C.lock ? "ホーム画面にできたアイコンから開き、そこで合言葉を入れる。" : "ホーム画面にできたアイコンから開く。") + "iPhoneでは、Safariで開いたときとアイコンから開いたときで保存場所が別になるので、「4」の「すべて端末に保存」もアイコンから開いた画面で行う。"]) +
      H("2　シートをさがす") + L([
        "下の欄に病名・薬剤名を入れる。題名だけでなく本文も探す。ひらがな・カタカナのどちらでもよい。",
        "本文の検索結果をタップすると、その語が出てくる場所を開く。",
        "検索欄の上に並ぶボタン（すべて、腎臓 など）で、分類ごとに絞り込める。",
        "よく使うシートは、右の ☆ を押すと一覧のいちばん上に並ぶ。最近見たものも上に出る。"]) +
      H("3　シートを読む") + L([
        "上から下へ読む。右上の「あ」で文字の大きさを3段階に変えられる（標準・大・特大）。",
        "横に長い表は、表の上を指で左右に動かす。左端の列は動かずに残る。",
        "シートの上の「キーワードで探す」に語を入れると、その語のある項目だけになり、最初の場所へ移る。▼で次の場所、▲で前の場所へ移る（キーボードの確定キーでも次へ進む）。",
        "右上に「PDF」「HTML」と出るシートは、押すと表示を切り替えられる。ふだんはHTMLが読みやすい。",
        "PDF表示では、下の「目次」から項目へ移動できる。拡大はピンチ、ダブルタップ、右下の＋−。倍率の数字を押すと元に戻る。",
        "閉じても、次に開くと前に読んでいた場所から始まる。",
        "左上の ‹ か、端末の「戻る」で一覧に戻る。"].concat(Object.keys(FL).some(flOk) ? ["「かんたん」のあるシートは、場面ごと（外来初診時・結果が出てから・入院時など）にやることを数手順で見られる。一覧の「かんたんフロー」か、シートの右上の「かんたん」から開く。各手順の「くわしく」で、シートのその箇所に飛ぶ。「カルテのセット」は、電子カルテのセットの場所を示している。"] : []).concat(ppOk() ? ["一覧の「論文ピックアップ」には、総合診療と内分泌・代謝の新しい論文の要約が毎週入る。AIが自動で作ったもので、内容の確認は入っていない。読むきっかけとして使い、診療や発表に使う前に必ず原著を確認する。"] : []).concat(Object.keys(QZ).some(qzOk) ? ["右上に「テスト」と出るシートには確認テストがある。基本（初期研修医向け）と応用（専攻医向け）を選べ、答えるたびに解説と根拠の項目が出る。成績は端末の中だけに残る。"] : [])) +
      H("4　圏外で使う（病棟・当直の前に）") + L([
        "一度開いたシートは端末に残り、次からは通信なしで開ける。",
        "右上の ⓘ →「すべて端末に保存」で、全部をまとめて入れておける。Wi-Fiのある場所で1回やっておく。",
        "新しいシートが増えたときは、もう一度「すべて端末に保存」を押す。"]) +
      (CALC_T.length ? H("5　計算") + L([
        "「計算」を押すと、" + CALC_T.map(function (t) { return esc(t.name); }).join("・") + " の計算が使える。式と出典が画面に出るので、検算できる。",
        "入れた数字は保存されず、端末の外にも送られない。患者さんの氏名やIDは入れない。"]) : "") +
      H((CALC_T.length ? "6" : "5") + "　こまったとき") + L([
        "新しいシートが出てこない：ⓘ →「最新版を確認して読み込み直す」。",
        (C.lock ? "また合言葉を聞かれた：ブラウザの履歴やデータを消すと、入れ直しになる。合言葉が分からないときは、教えてくれた人に聞く。" : "表示がおかしい：ⓘ →「最新版を確認して読み込み直す」を試す。"),
        (C.lock ? "共用の端末で使ったあと：ⓘ →「この端末をロックする」。" : "文字が小さい：右上の「あ」で大きくできる。"),
        (C.feedback ? "内容の誤りや使いにくい点：一覧のいちばん下の「ご意見・お問い合わせ」から送れる。患者さんの情報は書かない。" : "内容の誤りや使いにくい点は、このページを教えてくれた人に伝える。")]) +
      H("お願い") + "<p>個人で作成した学習用のまとめで、内容の正確さを保証するものではない。診療に使うときは、各シートに記載の原典・最新のガイドライン・添付文書を確認すること。" + (C.lock ? "合言葉とこのページの場所は、関係者以外に伝えない。" : "") + "</p>";
  }
  function infoHtml() {
    var n = SHEETS.filter(function (s) { return saved[s.id]; }).length;
    var mb = Math.round(SHEETS.reduce(function (a, s) { return a + s.kb; }, 0) / 1024);
    return "<h2>このアプリについて</h2>" +
      "<p>作成したone-pager" + SHEETS.length + "枚を、スマホで読みやすい大きさで開く。検索は病名・薬剤名のほか本文も探せる。</p>" +
      '<button class="big ghost" id="helpOpen">使い方を見る</button>' +
      "<h3>圏外で使う</h3><p>一度開いたシートは端末に保存され、次からは通信なしで開ける。先に全部保存しておくこともできる。<br>端末に保存済み：<b id=\"savedN\">" + n + " / " + SHEETS.length + "</b></p>" +
      (hasCaches() ? '<button class="big" id="saveAll"' + (n === SHEETS.length ? " disabled" : "") + ">" + (n === SHEETS.length ? "すべて保存済み" : "すべて端末に保存（約" + mb + "MB）") + "</button>" : "<p>このブラウザでは端末への保存が使えない。</p>") +
      "<h3>ホーム画面に置く</h3><p>Android（Chrome）は右上のメニュー（︙）から、iPhone（Safari）は共有ボタンから「ホーム画面に追加」を選ぶと、アプリのように起動できる。くわしくは「使い方」に書いてある。</p>" +
      "<h3>文字サイズ</h3>" + fsHtml() +
      "<h3>操作</h3><p>拡大はピンチ、ダブルタップ、右下の＋−。倍率の数字を押すと元に戻る。文字サイズは右上の「あ」からも変えられる。HTML版があるシートは、文字を大きくしても画面の幅で折り返す。右上の「PDF」「HTML」で表示を切り替えられる。目次の行をタップするとその項目へ移動する。前回読んでいたページから再開する。</p>" +
      "<h3>注意</h3><p>個人で作成した学習用のまとめで、内容の正確さを保証するものではない。診療に使うときは、各シートに記載の原典・最新のガイドライン・添付文書を確認すること。患者情報は入力・保存しない。</p>" +
      (C.lock ? "<h3>合言葉</h3><p>この端末は合言葉を入れた状態になっている。共用の端末では、使い終わったらロックする。</p><button class=\"big ghost\" id=\"siteLockBtn\">この端末をロックする</button>" : "") +
      "<h3>管理者</h3>" + (admKey
        ? "<p>管理者として表示中。管理者のみのシートは " + SHEETS.filter(function (s) { return s.adm; }).length + "枚。ロックすると、この端末では合言葉を入れ直すまで開けなくなる。</p><button class=\"big ghost\" id=\"admLock\">ロックする</button>"
        : "<p>管理者のみのシートは、合言葉を入れた端末でだけ開ける。</p><button class=\"big ghost\" id=\"admOpen\">管理者ページを開く</button>") +
      (C.feedback ? '<h3>ご意見・お問い合わせ</h3><p>内容の誤りや使いにくい点があれば知らせてください。</p><button class="big ghost" id="fbOpen">ご意見・お問い合わせを書く</button>' : "") +
      '<button class="big ghost" id="reload">最新版を確認して読み込み直す</button>' +
      '<p style="color:var(--mut);font-size:12px;margin-top:12px">最終更新 ' + esc(C.updated) + "　版 " + esc(C.version) + "</p>";
  }
  function openFeedback(preId) {
    var opts = ['<option value="アプリ全体">アプリ全体（特定のページではない）</option>'].concat(SHEETS.filter(function (s) { return !s.adm; }).map(function (s) {
      return '<option value="' + esc(s.name) + '"' + (preId === s.id ? " selected" : "") + ">" + esc(s.name) + "</option>";
    }));
    openPanel("<h2>ご意見・お問い合わせ</h2>" +
      '<label class="fl">どのページ<select id="fbPage">' + opts.join("") + "</select></label>" +
      '<label class="fl">問題点<textarea id="fbText" rows="6" maxlength="2000" placeholder="例：3ページ目の表の用量が添付文書と違う"></textarea></label>' +
      '<p class="fnote">患者さんの氏名・ID・病歴など、個人が分かる情報は書かないでください。返信が必要な場合は連絡先も書いてください。</p>' +
      '<button class="big" id="fbSend">送信</button>');
  }
  function sendFeedback(btn) {
    var text = $("fbText").value.trim(), page = $("fbPage").value, f = C.feedback;
    if (!text) { toast("問題点を書いてください"); return; }
    btn.disabled = true; btn.textContent = "送信中";
    var body = new URLSearchParams(); body.append(f.page, page); body.append(f.text, text + "\n\n（版 " + C.version + "／" + C.updated + "）");
    fetch(f.action, { method: "POST", mode: "no-cors", body: body }).then(function () {
      $("sheetBody").innerHTML = "<h2>送信しました</h2><p>ありがとうございます。内容を確認します。</p>";
    }, function () {
      btn.disabled = false; btn.textContent = "送信"; toast("送信できなかった。通信できる場所でもう一度");
    });
  }
  $("btnInfo").addEventListener("click", function () { refreshSaved().then(function () { openPanel(infoHtml()); }); });
  function saveAll(btn) {
    btn.disabled = true;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    var todo = SHEETS.filter(function (s) { return !saved[s.id]; }), fail = 0, i = 0;
    (function next() {
      if (i >= todo.length) {
        refreshSaved().then(function () {
          var n = SHEETS.filter(function (s) { return saved[s.id]; }).length;
          if ($("savedN")) $("savedN").textContent = n + " / " + SHEETS.length;
          btn.textContent = fail ? fail + "枚を保存できなかった。もう一度" : "すべて保存済み";
          btn.disabled = !fail; renderHome();
        });
        return;
      }
      btn.textContent = "保存中 " + (i + 1) + " / " + todo.length;
      var s = todo[i++];
      caches.open(PDF_CACHE).then(function (c) {
        return (s.np ? Promise.resolve() : fetch(pdfUrl(s)).then(function (res) { if (!res.ok) throw new Error("HTTP"); return c.put(pdfUrl(s), res); })).then(function () {
          if (!s.html) return;
          return fetch(htmlUrl(s)).then(function (res) { if (!res.ok) throw new Error("HTTP"); return c.put(htmlUrl(s), res); });
        });
      }).then(function () { saved[s.id] = true; }, function () { fail++; }).then(next);
    })();
  }

  /* ---------- 管理者のみのシート ----------
     中身は暗号化して置いてあり、合言葉を入れた端末でだけ開ける。合言葉は保存しない。
     解錠した鍵は「書き出せない鍵」としてこの端末のブラウザに置き、次からは入れ直さなくてよい。 */
  var ADM = window.OPADM, admKey = null;
  function cats() { return (C.allCats || C.cats).filter(function (c) { return SHEETS.some(function (s) { return s.cat === c.id; }); }); }
  function idb(mode, fn) {
    return new Promise(function (res, rej) {
      var o; try { o = indexedDB.open("op-adm", 1); } catch (e) { rej(e); return; }
      o.onupgradeneeded = function () { o.result.createObjectStore("k"); };
      o.onerror = function () { rej(o.error); };
      o.onsuccess = function () {
        var db = o.result, tx = db.transaction("k", mode), rq = fn(tx.objectStore("k"));
        tx.oncomplete = function () { db.close(); res(rq && rq.result); };
        tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
      };
    });
  }
  function admClear() {
    SHEETS.forEach(function (s) { if (s.adm) { delete BY[s.id]; delete window.SEARCH[s.id]; } });
    SHEETS = SHEETS.filter(function (s) { return !s.adm; }); NS = null;
  }
  function admLock() {
    admKey = null; admClear();
    idb("readwrite", function (st) { return st.delete("priv"); }).catch(function () {});
    if (cur && cur.s.adm) goHome(); else renderHome();
  }
  /* 暗号化して置いてあるシートを読み込む。dir は "s"（合言葉つきのサイトの全シート）か "a"（管理者のみ） */
  function encLoad(dir, key, isAdm) {
    return fetch(dir + "/index.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(function (ix) {
      return Promise.all(ix.items.map(function (fid) {
        return cacheGet(dir + "/" + fid + ".m").then(function (b) {
          return ADM.open(key, b).then(function (pt) { return { fid: fid, m: JSON.parse(new TextDecoder().decode(pt)) }; }, function () { return { fid: fid, bad: true }; });
        }, function () { return { fid: fid, miss: true }; });   // 圏外で未保存のものは出さない
      })).then(function (rs) {
        if ((isAdm ? admKey : siteKey) !== key) return false;
        if (rs.length && rs.every(function (r) { return r.bad; })) return "bad";
        SHEETS.forEach(function (s) { if (s.enc && s.enc.indexOf(dir + "/") === 0) { delete BY[s.id]; delete window.SEARCH[s.id]; } });
        SHEETS = SHEETS.filter(function (s) { return !(s.enc && s.enc.indexOf(dir + "/") === 0); });
        rs.filter(function (r) { return r.m; }).sort(function (a, b) { return a.m.order - b.m.order; }).forEach(function (r) {
          var m = r.m; if (BY[m.id]) return;
          var s = { id: m.id, cat: m.cat, name: m.name, sub: m.sub, n: m.n, w: m.w, h: m.h, v: m.v, kb: m.kb, toc: m.toc, html: m.html, np: m.np, enc: dir + "/" + r.fid, ek: key, ord: m.order };
          if (isAdm) s.adm = r.fid;
          SHEETS.push(s); BY[s.id] = s; window.SEARCH[s.id] = m.text;
        });
        var co = {}; (C.allCats || C.cats).forEach(function (c, i) { co[c.id] = i; });
        SHEETS.sort(function (a, b) { return (co[a.cat] - co[b.cat]) || ((a.ord || 0) - (b.ord || 0)); });
        NS = null;
        if (hasCaches()) {   // 置き場所から消えた古い暗号化ファイルを端末からも消す
          var live = {}; ix.items.forEach(function (f) { live[f] = 1; });
          caches.open(PDF_CACHE).then(function (c) { return c.keys().then(function (ks) { ks.forEach(function (r) { var a = new URL(r.url).pathname.match(/\/([as])\/([0-9a-f]+)\.[pmh]$/); if (a && a[1] === dir && !live[a[2]]) c.delete(r); }); }); }).catch(function () {});
        }
        return refreshSaved().then(function () { return true; });
      });
    });
  }
  function admLoad() {
    return encLoad("a", admKey, true).then(function (r) {
      if (r === "bad") { admLock(); toast("鍵が変わった。合言葉を入れ直してください"); return; }
      if (!cur) renderHome();
    }, function (e) { console.warn(e); });
  }

  /* ---------- サイト全体の合言葉 ----------
     C.lock があるサイトは、シートがすべて暗号化して置いてある。合言葉を一度入れると、開く鍵（書き出せない形）を
     この端末に覚え、次からは聞かない。合言葉そのものは保存しない */
  var siteKey = null;
  function showLock(msg) {
    var el = $("lock");
    if (!el) {
      el = document.createElement("div"); el.id = "lock";
      el.innerHTML = '<form class="lk" autocomplete="off"><h1>one-pager</h1><p>合言葉を入れてください。<br>一度入れると、この端末では次から聞かれない。</p>' +
        '<input id="lkPass" type="password" inputmode="text" autocapitalize="characters" autocomplete="current-password" spellcheck="false" aria-label="合言葉">' +
        '<button class="big" id="lkGo" type="submit">開く</button><p id="lkMsg" role="alert"></p>' +
        '<details class="lkh"><summary>はじめての方へ</summary><ul><li>合言葉は、このページを教えてくれた人に聞く。</li><li>大文字・小文字、全角・半角はどちらでもよい。</li><li>開いたあと、一覧の「使い方」に操作の説明がある。</li></ul></details></form>';
      document.body.appendChild(el);
      el.querySelector("form").addEventListener("submit", function (e) { e.preventDefault(); siteUnlock(); });
    }
    el.hidden = false; $("lkMsg").textContent = msg || "";
    if (!ADM || !ADM.ok || typeof indexedDB === "undefined") { $("lkMsg").textContent = "このブラウザでは開けない。Chrome などの新しいブラウザで開いてください。"; $("lkGo").disabled = true; }
  }
  function siteUnlock() {
    var pass = $("lkPass").value.normalize("NFKC").trim().toUpperCase(), btn = $("lkGo");   // 大文字・小文字、全角・半角は区別しない
    if (!pass) { $("lkMsg").textContent = "合言葉を入れてください。"; return; }
    btn.disabled = true; btn.textContent = "確認中"; $("lkMsg").textContent = "";
    var back = function (msg) { btn.disabled = false; btn.textContent = "開く"; $("lkMsg").textContent = msg; };
    fetch("s/key.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("net"); return r.json(); }).then(function (kj) {
      return ADM.unlock(pass, kj).then(function (key) {
        siteKey = key;
        idb("readwrite", function (st) { return st.put({ key: key, kid: kj.kid }, "site"); }).catch(function () {});
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
        return siteLoad().then(function (ok) { if (ok) { $("lkPass").value = ""; btn.disabled = false; btn.textContent = "開く"; openFirst(); startAdm(); } else back("読み込めなかった。通信できる場所でもう一度。"); });
      }, function () { back("合言葉が違う。"); });
    }, function () { back("通信できる場所でもう一度。"); });
  }
  function siteLoad() {
    var key = siteKey;
    return Promise.all([
      encLoad("s", key, false),
      cacheNet("s/site.m").then(function (b) { return ADM.open(key, b); }).then(function (pt) { C.news = JSON.parse(new TextDecoder().decode(pt)).news || []; }, function () {})
    ]).then(function (r) {
      if (r[0] === "bad") { siteForget(); showLock("合言葉が変わった。新しい合言葉を入れてください。"); return false; }
      if (r[0] !== true) return false;
      if ($("lock")) $("lock").hidden = true;
      if (!cur) renderHome();
      quizLoad(); papersLoad(); flowLoad();
      return true;
    }, function () { return false; });
  }
  function cacheNet(url) {   // 通信できれば新しいもの、だめなら保存分（Newsなど、毎回変わりうるもの）
    return fetch(url, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.arrayBuffer(); });
  }
  function siteForget() {
    siteKey = null;
    return idb("readwrite", function (st) { return st.delete("site"); }).catch(function () {});
  }
  function admInput(id, ph, ac) { return '<label class="fl">' + ph + '<input id="' + id + '" type="password" autocomplete="' + ac + '" autocapitalize="off" spellcheck="false"></label>'; }
  function openAdm(remake) {
    if (!ADM || !ADM.ok || typeof indexedDB === "undefined") { openPanel("<h2>管理者ページ</h2><p>このブラウザでは使えない。Chrome などの新しいブラウザで、https のアドレスから開いてください。</p>"); return; }
    if (C.admin && !remake) {
      openPanel("<h2>管理者ページ</h2><p>合言葉を入れると、管理者のみのシートがこの端末で開けるようになる。合言葉は保存されない。</p>" +
        admInput("admPass", "合言葉", "current-password") + '<button class="big" id="admGo">開く</button>' +
        '<button class="more" id="admRe">合言葉を作り直す（管理者向け）</button>');
    } else {
      openPanel("<h2>" + (C.admin ? "合言葉を作り直す" : "管理者ページの準備") + "</h2>" +
        "<p>管理者だけが知る合言葉を決める。12文字以上で、他で使っていない長めの文（単語を4つ以上並べるなど）にする。置いてあるデータは誰でも取れるので、短い合言葉は総当たりで破られる。</p>" +
        "<p>合言葉はこの画面の外に出ない。忘れると開けなくなり、作り直しになる。</p>" +
        admInput("admP1", "合言葉", "new-password") + admInput("admP2", "もう一度", "new-password") +
        '<button class="big" id="admMake">登録用コードを作る</button><div id="admOut"></div>');
    }
  }
  function admUnlock(btn) {
    var pass = $("admPass").value;
    if (!pass) { toast("合言葉を入れてください"); return; }
    btn.disabled = true; btn.textContent = "確認中";
    fetch("a/key.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("net"); return r.json(); }).then(function (kj) {
      return ADM.unlock(pass, kj).then(function (key) {
        admKey = key;
        idb("readwrite", function (st) { return st.put({ key: key, kid: kj.kid }, "priv"); }).catch(function () {});
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
        $("sheetBody").innerHTML = "<h2>開きました</h2><p>管理者のみのシートが一覧に出る（「管理者のみ」の印が付く）。この端末では次から合言葉は要らない。共用の端末では、使い終わったら「このアプリについて」からロックすること。</p>";
        return admLoad();
      }, function () { btn.disabled = false; btn.textContent = "開く"; toast("合言葉が違う"); });
    }, function () { btn.disabled = false; btn.textContent = "開く"; toast("通信できる場所でもう一度"); });
  }
  function admMake(btn) {
    var a = $("admP1").value.normalize("NFKC").trim(), b = $("admP2").value.normalize("NFKC").trim();
    if (a.length < 12) { toast("12文字以上にしてください"); return; }
    if (a !== b) { toast("2つの合言葉が一致しない"); return; }
    btn.disabled = true; btn.textContent = "作成中";
    ADM.setup(a).then(function (code) {
      btn.hidden = true;
      $("admOut").innerHTML = "<h3>登録用コード</h3><p>このコードをコピーして、Claudeとのチャットに貼って送る。登録が済むと、この合言葉で開けるようになる。コードに合言葉そのものは入っていない。</p>" +
        '<label class="fl"><textarea id="admCode" rows="5" readonly></textarea></label><button class="big" id="admCopy">コードをコピー</button>';
      $("admCode").value = code;
    }, function () { btn.disabled = false; btn.textContent = "登録用コードを作る"; toast("作成できなかった"); });
  }
  function admCopy() {
    var t = $("admCode"), done = function () { toast("コピーした"); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.value).then(done, function () { t.select(); document.execCommand("copy"); done(); });
    else { t.select(); document.execCommand("copy"); done(); }
  }

  /* ---------- 画面の行き来（端末の「戻る」に対応） ---------- */
  window.addEventListener("popstate", function (e) {
    var s = e.state || {};
    if (!s.panel) hidePanel();
    if (s.s) { if (!cur || cur.s.id !== s.s) openSheet(s.s, null, false); }
    else if (s.calc) { if ($("calc").hidden) openCalc(s.calc, false); }
    else if (s.quiz) { if ($("quiz").hidden) openQuiz(s.quiz, false); }
    else if (s.papers) { if ($("papers").hidden) openPapers(false); }
    else if (s.flow) { if ($("flow").hidden || flCur !== s.flow) openFlow(s.flow, false); }
    else if (cur || !$("viewer").hidden || !$("calc").hidden || !$("quiz").hidden || !$("papers").hidden || !$("flow").hidden) goHome();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (!$("sheet").hidden) closePanel(); else if (cur) $("btnBack").click(); else if (!$("calc").hidden) $("btnCalcBack").click(); }
    if (e.key === "/" && !cur && $("calc").hidden && document.activeElement !== $("q")) { e.preventDefault(); $("q").focus(); }
  });

  /* ---------- 起動 ---------- */
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js";
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  /* 新しい版が出ていたら、一覧を見ているときに1回だけ自動で読み込み直す */
  function checkFresh() {
    if (cur || !$("sheet").hidden || !$("calc").hidden || !$("quiz").hidden || !$("papers").hidden || !$("flow").hidden || !navigator.onLine) return;   // 計算の入力中は読み込み直さない
    fetch("catalog.js?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      var u = (t.match(/"updated":"([^"]*)"/) || [])[1], done = null;
      if (!u || u === C.updated || cur) return;
      try { done = sessionStorage.getItem("opFresh"); sessionStorage.setItem("opFresh", u); } catch (e) { return; }
      if (done === u) return;     // 同じ版で2回は読み込み直さない
      var go = function () { location.reload(); };
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {}).then(go);
      else go();
    }).catch(function () {});
  }
  setTimeout(checkFresh, 1200);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) checkFresh(); });
  applyFs();
  if (location.hash === "#trial" || location.hash === "#trial-off") { st.trial = location.hash === "#trial"; save(); setTimeout(function () { toast(st.trial ? "試作の表示をオンにした" : "試作の表示をオフにした"); }, 600); location.hash = ""; }
  var m = location.hash.match(/^#([a-z0-9-]+)(?:\/(\d+))?$/), mc = location.hash.match(/^#calc(?:\/([a-z]+))?$/), mq = location.hash.match(/^#quiz\/([a-z0-9-]+)$/), mf = location.hash.match(/^#flow\/([a-z0-9-]+)$/);
  history.replaceState({}, "", location.pathname + location.search);
  renderHome();
  refreshSaved().then(function () { if (!cur) renderHome(); });
  var openFirst = function () {     // アドレスで指定されたシート・計算を開く
    if (cur) return;
    if (mc) { openCalc(mc[1] || "renal", true); mc = null; }
    else if (m && BY[m[1]]) { openSheet(m[1], m[2] ? +m[2] : null, true); m = null; }
  };
  var startAdm = function () {
    if (!(C.admin && ADM && ADM.ok && typeof indexedDB !== "undefined")) return;
    idb("readonly", function (st) { return st.get("priv"); }).then(function (rec) {
      if (!rec || !rec.key) return;
      if (rec.kid !== C.admin) { idb("readwrite", function (st) { return st.delete("priv"); }).catch(function () {}); return; }   // 合言葉が作り直された
      admKey = rec.key;
      return admLoad().then(openFirst);
    }).catch(function () {});
  };
  if (C.lock) {
    // 合言葉つきのサイト：この端末に鍵があればそのまま開き、なければ合言葉を聞く
    var ask = function () { showLock(); };
    if (!ADM || !ADM.ok || typeof indexedDB === "undefined") ask();
    else idb("readonly", function (st) { return st.get("site"); }).then(function (rec) {
      if (!rec || !rec.key || rec.kid !== C.lock) { ask(); return; }
      siteKey = rec.key;
      return siteLoad().then(function (ok) { if (ok) { openFirst(); startAdm(); } else if (!SHEETS.length) showLock("読み込めなかった。通信できる場所でもう一度。"); });
    }).catch(ask);
  } else { quizLoad(); papersLoad(); flowLoad(); openFirst(); startAdm(); }
})();
