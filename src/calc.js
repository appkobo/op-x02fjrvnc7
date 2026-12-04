/* one-pagerビューア：計算（CCr・eGFR・LDL-C・高血糖時の補正Na）
   入力した値は画面の中で持つだけで、端末にも送信先にも保存しない。
   式・代入した数字・出典を画面に出し、手で検算できるようにする。 */
(function () {
  "use strict";

  /* ---------- 式（純粋な計算。画面とは分けて検算しやすくする） ---------- */
  var F = {
    // Cockcroft-Gault（mL/min）。scr は mg/dL
    ccr: function (age, wt, scr, female) { return (140 - age) * wt / (72 * scr) * (female ? 0.85 : 1); },
    // 理想体重（Devine）。身長1インチ＝2.54cm、5フィート＝152.4cm
    ibw: function (ht, female) { return (female ? 45.5 : 50) + 2.3 * (ht - 152.4) / 2.54; },
    // 補正体重（理想体重＋0.4×超過分）
    abw: function (wt, ibw) { return ibw + 0.4 * (wt - ibw); },
    // 日本人のGFR推算式（クレアチニン）mL/min/1.73m²
    egfrCr: function (age, scr, female) { return 194 * Math.pow(scr, -1.094) * Math.pow(age, -0.287) * (female ? 0.739 : 1); },
    // 日本人のGFR推算式（シスタチンC）mL/min/1.73m²
    egfrCys: function (age, cys, female) { return 104 * Math.pow(cys, -1.019) * Math.pow(0.996, age) * (female ? 0.929 : 1) - 8; },
    // 体表面積（DuBois）m²
    bsa: function (ht, wt) { return 0.007184 * Math.pow(wt, 0.425) * Math.pow(ht, 0.725); },
    // Friedewald（mg/dL）
    ldl: function (tc, hdl, tg) { return tc - hdl - tg / 5; },
    // 高血糖時の補正Na（mEq/L）。k は 100mg/dLあたりの係数
    na: function (na, glu, k) { return na + k * (glu - 100) / 100; }
  };
  function gfrCat(v) { return v >= 90 ? "G1" : v >= 60 ? "G2" : v >= 45 ? "G3a" : v >= 30 ? "G3b" : v >= 15 ? "G4" : "G5"; }

  /* ---------- 入力（画面を開いている間だけ持つ。CCrとeGFRで年齢・性別などを共有） ---------- */
  var V = {};
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  function num(k) { var s = V[k]; if (s == null || s === "") return null; var n = parseFloat(String(s).normalize("NFKC").replace(/[,，]/g, ".")); return isFinite(n) ? n : NaN; }
  function r1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function r0(x) { return String(Math.round(x)); }
  function r2(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function n(x) { return String(+x); }     // 入力した数字をそのまま式に出す

  var TOOLS = [
    { id: "ccr", name: "CCr", sub: "Cockcroft-Gault", kw: "ccr クレアチニンクリアランス cockcroft gault 腎機能 抗菌薬 用量 理想体重 補正体重" },
    { id: "egfr", name: "eGFR", sub: "日本人の推算式", kw: "egfr gfr 推算 クレアチニン シスタチン cys 腎機能 ckd 体表面積" },
    { id: "ldl", name: "LDL-C", sub: "Friedewald式", kw: "ldl ldl-c friedewald フリードワルド コレステロール non-hdl 脂質" },
    { id: "na", name: "補正Na", sub: "高血糖時", kw: "na ナトリウム 補正 高血糖 低ナトリウム 血糖 katz hillier" }
  ];

  /* 入力欄 */
  var RANGE = {
    age: [18, 120, "年齢", "歳"], wt: [10, 300, "体重", "kg"], ht: [100, 230, "身長", "cm"], scr: [0.1, 30, "血清Cr", "mg/dL"],
    cys: [0.3, 10, "シスタチンC", "mg/L"], tc: [30, 2000, "TC", "mg/dL"], hdl: [5, 300, "HDL-C", "mg/dL"], tg: [5, 10000, "TG", "mg/dL"],
    sna: [90, 200, "Na", "mEq/L"], glu: [20, 3000, "血糖", "mg/dL"]
  };
  function field(k, opt) {
    var R = RANGE[k];
    return '<label class="cf"><span class="cl">' + R[2] + (opt ? '<i>任意</i>' : "") + '</span><span class="ci"><input data-k="' + k + '" type="text" inputmode="decimal" autocomplete="off" value="' +
      esc(V[k] == null ? "" : V[k]) + '"><span class="cu">' + R[3] + "</span></span></label>";
  }
  function sexField() {
    var f = V.sex;
    return '<div class="cf"><span class="cl">性別</span><span class="cseg" role="group" aria-label="性別">' +
      '<button data-v="sex" data-x="m" class="' + (f === "m" ? "on" : "") + '">男性</button><button data-v="sex" data-x="f" class="' + (f === "f" ? "on" : "") + '">女性</button></span></div>';
  }
  /* 範囲外・未入力の確認。足りないものの名前を返す */
  function need(keys) {
    var miss = [], bad = [];
    keys.forEach(function (k) {
      if (k === "sex") { if (!V.sex) miss.push("性別"); return; }
      var x = num(k), R = RANGE[k];
      if (x === null) miss.push(R[2]);
      else if (isNaN(x) || x < R[0] || x > R[1]) bad.push(R[2] + "は" + R[0] + "〜" + R[1] + R[3] + "で入れる");
    });
    if (bad.length) return '<div class="cr warn">' + bad.map(esc).join("<br>") + "</div>";
    if (miss.length) return '<div class="cr wait">' + esc(miss.join("・")) + "を入れると計算する</div>";
    return "";
  }
  function optBad(k) { var x = num(k), R = RANGE[k]; return x !== null && (isNaN(x) || x < R[0] || x > R[1]) ? R[2] + "は" + R[0] + "〜" + R[1] + R[3] + "で入れる" : ""; }
  function res(label, val, unit, extra, main) {
    return '<div class="rv' + (main ? " main" : "") + '"><span class="rl">' + label + '</span><span class="rn">' + val + '<small>' + unit + "</small></span>" + (extra ? '<span class="rx">' + extra + "</span>" : "") + "</div>";
  }
  function box(title, body) { return '<div class="cbox"><h4>' + title + "</h4>" + body + "</div>"; }
  function src(list) { return box("出典", "<ol>" + list.map(function (s) { return "<li>" + s + "</li>"; }).join("") + "</ol>"); }

  /* ---------- 各計算 ---------- */
  function ccrForm() {
    return sexField() + field("age") + field("wt") + field("scr") + field("ht", true) +
      '<label class="ctg"><input type="checkbox" data-c="plus"' + (V.plus ? " checked" : "") + '><span>血清Crに0.2を足して計算する（下の注意を参照）</span></label>';
  }
  function ccrOut() {
    var w = need(["sex", "age", "wt", "scr"]); if (w) return w;
    var fem = V.sex === "f", age = num("age"), wt = num("wt"), cr0 = num("scr"), cr = V.plus ? cr0 + 0.2 : cr0, ht = num("ht"), ob = optBad("ht");
    var sx = fem ? " × 0.85" : "", crs = V.plus ? "(" + n(cr0) + " + 0.2)" : n(cr0);
    var h = "", calc = [];
    var main = F.ccr(age, wt, cr, fem);
    h += res("実体重で", r1(main), "mL/min", "", true);
    calc.push("実体重：(140 − " + n(age) + ") × " + n(wt) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(main));
    if (ob) h += '<div class="cr warn">' + esc(ob) + "</div>";
    else if (ht !== null) {
      var ibw = F.ibw(ht, fem), ci = F.ccr(age, ibw, cr, fem), pct = wt / ibw * 100;
      calc.push("理想体重：" + (fem ? "45.5" : "50") + " + 2.3 × (" + n(ht) + " − 152.4) ÷ 2.54 = " + r1(ibw) + " kg（実体重はその" + r0(pct) + "%）");
      calc.push("理想体重で：(140 − " + n(age) + ") × " + r1(ibw) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(ci));
      if (ibw > 0) {
        h += res("理想体重で", r1(ci), "mL/min", "理想体重 " + r1(ibw) + " kg");
        if (wt > ibw) {
          var ab = F.abw(wt, ibw), ca = F.ccr(age, ab, cr, fem);
          h += res("補正体重で", r1(ca), "mL/min", "補正体重 " + r1(ab) + " kg");
          calc.push("補正体重：" + r1(ibw) + " + 0.4 × (" + n(wt) + " − " + r1(ibw) + ") = " + r1(ab) + " kg");
          calc.push("補正体重で：(140 − " + n(age) + ") × " + r1(ab) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(ca));
        }
        h += '<p class="rnote">実体重は理想体重の' + r0(pct) + "%" + (pct >= 120 ? "。肥満では実体重を使うと高めに出やすい" : pct < 100 ? "。実体重が理想体重より少ないので、理想体重で計算すると高めに出る" : "") + "。</p>";
      }
    } else h += '<p class="rnote">身長を入れると、理想体重・補正体重での値も出す。</p>';
    return h + box("計算（代入した数字）", calc.map(function (c) { return "<p>" + esc(c) + "</p>"; }).join("")) +
      box("式", "<p>CCr（mL/min）＝（140 − 年齢）× 体重 ÷（72 × 血清Cr）　女性は × 0.85</p><p>理想体重（Devine）：男性 50、女性 45.5 kg ＋ 2.3 kg ×（身長 − 152.4 cm）÷ 2.54</p><p>補正体重：理想体重 ＋ 0.4 ×（実体重 − 理想体重）</p>") +
      box("注意", "<ul><li>この式はJaffe法の血清Crで作られた。日本の酵素法の値はJaffe法より約0.2 mg/dL低いため、薬の投与設計では酵素法の値に0.2を足して計算することがある。足すかどうかは添付文書・施設の取り決めに従う。</li>" +
        "<li>どの体重を使うかは薬剤・施設で異なる。肥満では補正体重または理想体重を使うことがある。</li>" +
        "<li>高齢・長期臥床など筋肉量の少ない人では、血清Crが低く出て腎機能を高く見積もりやすい。シスタチンCでの評価も考える。</li>" +
        "<li>腎機能が急に変わっているとき（AKIなど）は、推算式の値は当てにならない。</li>" +
        "<li>投与量は添付文書と各シートの用量表で確認する。</li></ul>") +
      src(["Cockcroft DW, Gault MH. Prediction of creatinine clearance from serum creatinine. Nephron. 1976;16:31-41.", "Devine BJ. Gentamicin therapy. Drug Intell Clin Pharm. 1974;8:650-655.（理想体重）"]);
  }

  function egfrForm() { return sexField() + field("age") + field("scr") + field("cys", true) + field("ht", true) + field("wt", true); }
  function egfrOut() {
    var w = need(["sex", "age", "scr"]); if (w) return w;
    var fem = V.sex === "f", age = num("age"), cr = num("scr"), cys = num("cys"), ht = num("ht"), wt = num("wt");
    var h = "", calc = [], ob = [optBad("cys"), optBad("ht"), optBad("wt")].filter(Boolean);
    var e1 = F.egfrCr(age, cr, fem);
    h += res("eGFRcreat", r1(e1), "mL/min/1.73m²", "GFR区分 " + gfrCat(e1), true);
    calc.push("eGFRcreat：194 × " + n(cr) + "^−1.094 × " + n(age) + "^−0.287" + (fem ? " × 0.739" : "") + " = " + r1(e1));
    var e2 = null;
    if (cys !== null && !optBad("cys")) {
      e2 = F.egfrCys(age, cys, fem);
      h += res("eGFRcys", r1(e2), "mL/min/1.73m²", "GFR区分 " + gfrCat(e2));
      calc.push("eGFRcys：104 × " + n(cys) + "^−1.019 × 0.996^" + n(age) + (fem ? " × 0.929" : "") + " − 8 = " + r1(e2));
    }
    if (ht !== null && wt !== null && !optBad("ht") && !optBad("wt")) {
      var b = F.bsa(ht, wt);
      calc.push("体表面積（DuBois）：0.007184 × " + n(wt) + "^0.425 × " + n(ht) + "^0.725 = " + r2(b) + " m²");
      h += res("体表面積で補正しない値（creat）", r1(e1 * b / 1.73), "mL/min", "体表面積 " + r2(b) + " m²");
      calc.push("補正しない値（creat）：" + r1(e1) + " × " + r2(b) + " ÷ 1.73 = " + r1(e1 * b / 1.73));
      if (e2 !== null) {
        h += res("体表面積で補正しない値（cys）", r1(e2 * b / 1.73), "mL/min", "");
        calc.push("補正しない値（cys）：" + r1(e2) + " × " + r2(b) + " ÷ 1.73 = " + r1(e2 * b / 1.73));
      }
    } else if (!ob.length) h += '<p class="rnote">身長と体重を入れると、体表面積で補正しない値（mL/min）も出す。薬の用量の目安にはこちらを使うことが多い。</p>';
    if (ob.length) h += '<div class="cr warn">' + ob.map(esc).join("<br>") + "</div>";
    return h + box("計算（代入した数字）", calc.map(function (c) { return "<p>" + esc(c) + "</p>"; }).join("")) +
      box("式", "<p>eGFRcreat（mL/min/1.73m²）＝ 194 × 血清Cr^−1.094 × 年齢^−0.287　女性は × 0.739</p><p>eGFRcys（mL/min/1.73m²）＝ 104 × シスタチンC^−1.019 × 0.996^年齢 − 8　女性は − 8 の前に × 0.929</p>" +
        "<p>体表面積（DuBois）＝ 0.007184 × 体重^0.425 × 身長^0.725</p><p>補正しない値（mL/min）＝ eGFR × 体表面積 ÷ 1.73</p>") +
      box("注意", "<ul><li>18歳以上が対象。血清Crは酵素法の値をそのまま入れる。</li>" +
        "<li>GFR区分はeGFRだけから出したもの。CKDの重症度は原疾患・蛋白尿（アルブミン尿）と合わせて判断する。</li>" +
        "<li>筋肉量が少ない・多い人ではeGFRcreatがずれやすい。シスタチンCは筋肉量の影響を受けにくいが、甲状腺機能異常や副腎皮質ステロイドなどの影響を受ける。</li>" +
        "<li>体の大きさで補正した値（/1.73m²）は腎機能の評価用。薬の用量には、体表面積で補正しない値やCCrを使うことが多い。添付文書がどちらの指標で書かれているかを確認する。</li>" +
        "<li>腎機能が急に変わっているとき（AKIなど）は、推算式の値は当てにならない。</li></ul>") +
      src(["Matsuo S, et al. Revised equations for estimated GFR from serum creatinine in Japan. Am J Kidney Dis. 2009;53:982-992.", "Horio M, et al. GFR estimation using standardized serum cystatin C in Japan. Am J Kidney Dis. 2013;61:197-203.", "Du Bois D, Du Bois EF. A formula to estimate the approximate surface area if height and weight be known. Arch Intern Med. 1916;17:863-871."]);
  }

  function ldlForm() {
    var f = V.fast;
    return field("tc") + field("hdl") + field("tg") +
      '<div class="cf"><span class="cl">採血</span><span class="cseg" role="group" aria-label="採血の条件">' +
      '<button data-v="fast" data-x="y" class="' + (f === "y" ? "on" : "") + '">空腹時</button><button data-v="fast" data-x="n" class="' + (f === "n" ? "on" : "") + '">随時</button></span></div>' +
      '<p class="rnote">空腹時＝10時間以上の絶食（水やお茶など、カロリーのない水分は可）。確かめられないときは随時。</p>';
  }
  function ldlOut() {
    var w = need(["tc", "hdl", "tg"]); if (w) return w;
    if (!V.fast) return '<div class="cr wait">採血が空腹時か随時かを選ぶと計算する</div>';
    var tc = num("tc"), hdl = num("hdl"), tg = num("tg"), h = "", calc = [];
    if (hdl >= tc) return '<div class="cr warn">HDL-CがTC以上になっている。入力を確かめる</div>';
    var nh = tc - hdl, ok = V.fast === "y" && tg < 400;
    if (ok) {
      var l = F.ldl(tc, hdl, tg);
      h += res("LDL-C（Friedewald）", r0(l), "mg/dL", "", true);
      calc.push("LDL-C：" + n(tc) + " − " + n(hdl) + " − " + n(tg) + " ÷ 5 = " + r1(l));
    } else {
      h += '<div class="cr warn">' + (V.fast === "n" ? "随時採血" : "TGが400 mg/dL以上") + "のため、Friedewald式では計算しない。non-HDL-CかLDL-C直接法で評価する。</div>";
    }
    h += res("non-HDL-C", r0(nh), "mg/dL", "", !ok);
    calc.push("non-HDL-C：" + n(tc) + " − " + n(hdl) + " = " + r0(nh));
    return h + box("計算（代入した数字）", calc.map(function (c) { return "<p>" + esc(c) + "</p>"; }).join("")) +
      box("式", "<p>LDL-C ＝ TC − HDL-C − TG ÷ 5（単位はすべてmg/dL。空腹時採血でTG 400 mg/dL未満のときだけ）</p><p>non-HDL-C ＝ TC − HDL-C</p>") +
      box("注意", "<ul><li>TGが400 mg/dL以上、または随時採血のときは、non-HDL-CかLDL-C直接法を使う（動脈硬化性疾患予防ガイドライン2022年版）。</li>" +
        "<li>non-HDL-Cの管理目標値は、LDL-Cの管理目標値に30 mg/dLを足した値。高TG血症がないときは、LDL-Cとの差が30 mg/dLより小さくなることがある。</li>" +
        "<li>TGが高めのとき（400 mg/dL未満でも）や、LDL-Cがかなり低いときは、Friedewald式は低めに出やすい。</li></ul>") +
      src(["Friedewald WT, Levy RI, Fredrickson DS. Estimation of the concentration of low-density lipoprotein cholesterol in plasma, without use of the preparative ultracentrifuge. Clin Chem. 1972;18:499-502.", "日本動脈硬化学会編．動脈硬化性疾患予防ガイドライン2022年版．日本動脈硬化学会；2022．"]);
  }

  function naForm() { return field("sna") + field("glu"); }
  function naOut() {
    var w = need(["sna", "glu"]); if (w) return w;
    var na = num("sna"), g = num("glu"), h = "", calc = [];
    if (g <= 100) return res("補正Na", r1(na), "mEq/L", "血糖が100 mg/dL以下なので補正しない", true) + naNotes();
    var a = F.na(na, g, 1.6), b = F.na(na, g, 2.4);
    h += res("係数2.4で", r1(b), "mEq/L", "Hillier 1999", true);
    h += res("係数1.6で", r1(a), "mEq/L", "Katz 1973");
    if (g > 400) h += '<p class="rnote">血糖が400 mg/dLを超えている。Hillierらの検討では、この範囲ではさらに大きい係数（4.0）がよく合った。</p>';
    calc.push("係数2.4：" + n(na) + " + 2.4 × (" + n(g) + " − 100) ÷ 100 = " + r1(b));
    calc.push("係数1.6：" + n(na) + " + 1.6 × (" + n(g) + " − 100) ÷ 100 = " + r1(a));
    return h + box("計算（代入した数字）", calc.map(function (c) { return "<p>" + esc(c) + "</p>"; }).join("")) + naNotes();
  }
  function naNotes() {
    return box("式", "<p>補正Na ＝ 実測Na ＋ 係数 ×（血糖 − 100）÷ 100　（血糖はmg/dL、係数は1.6または2.4）</p>") +
      box("注意", "<ul><li>高血糖で細胞内から水が移って薄まった分を戻した値。高血糖が治ったときのNaの見込みの目安になる。</li>" +
        "<li>係数は1.6が古くから使われてきた。健常者で高血糖を起こした実験では平均2.4で、1.6より有意に大きかった。</li>" +
        "<li>低Na血症の補正速度の計算（輸液でどれだけ上がるか）ではない。治療中は実測Naを繰り返し測って確かめる。</li></ul>") +
      src(["Katz MA. Hyperglycemia-induced hyponatremia—calculation of expected serum sodium depression. N Engl J Med. 1973;289:843-844.", "Hillier TA, Abbott RD, Barrett EJ. Hyponatremia: evaluating the correction factor for hyperglycemia. Am J Med. 1999;106:399-403."]);
  }

  var IMPL = { ccr: [ccrForm, ccrOut], egfr: [egfrForm, egfrOut], ldl: [ldlForm, ldlOut], na: [naForm, naOut] };

  /* ---------- 画面 ---------- */
  var root = null, curId = "ccr";
  function render(id) {
    if (id) curId = IMPL[id] ? id : "ccr";
    var t = TOOLS.filter(function (x) { return x.id === curId; })[0];
    root.querySelector("#calcTabs").innerHTML = TOOLS.map(function (x) {
      return '<button class="chip' + (x.id === curId ? " on" : "") + '" data-tool="' + x.id + '">' + esc(x.name) + "</button>";
    }).join("");
    root.querySelector("#calcMain").innerHTML =
      '<h2 class="ch">' + esc(t.name) + "<span>" + esc(t.sub) + "</span></h2>" +
      '<div class="cform">' + IMPL[curId][0]() + "</div>" +
      '<div id="calcOut" aria-live="polite">' + IMPL[curId][1]() + "</div>" +
      '<button class="big ghost" data-act="clear">入力を消す</button>' +
      '<p class="note">入力した値はこの端末にも保存しない（アプリを閉じると消える）。患者の氏名やIDは入れない。結果は目安であり、投与量などは添付文書・原典で確認する。</p>';
    root.querySelector("#calcMain").scrollTop = 0;
  }
  function refresh() { var o = root.querySelector("#calcOut"); if (o) o.innerHTML = IMPL[curId][1](); }
  function init(el) {
    root = el;
    el.addEventListener("input", function (e) {
      var k = e.target.dataset.k;
      if (k) { V[k] = e.target.value; refresh(); }
    });
    el.addEventListener("change", function (e) {
      var c = e.target.dataset.c;
      if (c) { V[c] = e.target.checked; refresh(); }
    });
    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-tool]");
      if (t) { render(t.dataset.tool); if (CALC.onTool) CALC.onTool(curId); return; }
      var v = e.target.closest("[data-v]");
      if (v) {
        V[v.dataset.v] = v.dataset.x;
        Array.prototype.forEach.call(v.parentNode.children, function (b) { b.classList.toggle("on", b === v); });
        refresh(); return;
      }
      var a = e.target.closest("[data-act]");
      if (a && a.dataset.act === "clear") { V = {}; render(); }
    });
    el.addEventListener("keydown", function (e) {     // Enterで次の入力欄へ（片手で続けて入れられるように）
      if (e.key !== "Enter" || !e.target.dataset.k) return;
      var ins = Array.prototype.slice.call(el.querySelectorAll("input[data-k]")), i = ins.indexOf(e.target);
      e.preventDefault();
      if (i >= 0 && i < ins.length - 1) ins[i + 1].focus(); else e.target.blur();
    });
  }

  var CALC = window.CALC = { F: F, gfrCat: gfrCat, TOOLS: TOOLS, init: init, render: render, cur: function () { return curId; }, onTool: null,
    _set: function (o) { V = o; }, _out: function (id) { return IMPL[id][1](); } };   // _set/_out は検算用
})();
