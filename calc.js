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
  function num(k) { var s = V[k]; if (s == null || s === "") return null; var n = parseFloat(String(s).normalize("NFKC").replace(/[,，]/g, ".").replace(/[−‐ー]/g, "-")); return isFinite(n) ? n : NaN; }
  function r1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function r0(x) { return String(Math.round(x)); }
  function r2(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function n(x) { return String(+x); }     // 入力した数字をそのまま式に出す

  var TOOLS = [
    { id: "renal", name: "腎機能", sub: "CCr・eGFR", kw: "ccr クレアチニンクリアランス cockcroft gault egfr gfr 推算 クレアチニン シスタチン cys 腎機能 ckd 抗菌薬 用量 理想体重 補正体重 体表面積" },
    { id: "ldl", name: "LDL-C", sub: "Friedewald式", kw: "ldl ldl-c friedewald フリードワルド コレステロール non-hdl 脂質" },
    { id: "na", name: "補正Na", sub: "高血糖時", kw: "na ナトリウム 補正 高血糖 低ナトリウム 血糖 katz hillier" },
    { id: "obes", name: "肥満", sub: "肥満症の判定・二次性肥満", kw: "bmi 標準体重 肥満度 肥満症 高度肥満 内臓脂肪 腹囲 ウエスト 二次性肥満 内分泌性肥満 症候性肥満 肥満 ホルモン 甲状腺 tsh ft4 クッシング コルチゾール acth デキサメタゾン テストステロン 性腺 lh fsh pcos 多嚢胞性卵巣 amh gh igf 成長ホルモン インスリノーマ 低血糖 インスリン 偽性副甲状腺 pth カルシウム" }
  ];

  /* 入力欄 */
  var RANGE = {
    age: [18, 120, "年齢", "歳"], wt: [10, 300, "体重", "kg"], ht: [100, 230, "身長", "cm"], scr: [0.1, 30, "血清Cr", "mg/dL"],
    cys: [0.3, 10, "シスタチンC", "mg/L"], tc: [30, 2000, "TC", "mg/dL"], hdl: [5, 300, "HDL-C", "mg/dL"], tg: [5, 10000, "TG", "mg/dL"],
    sna: [90, 200, "Na", "mEq/L"], glu: [10, 3000, "血糖", "mg/dL"],
    /* 二次性肥満 */
    tsh: [0.001, 1000, "TSH", "μIU/mL"], ft4: [0.01, 20, "FT4", "ng/dL"], cort: [0.1, 200, "コルチゾール（早朝）", "μg/dL"], acth: [0.5, 5000, "ACTH", "pg/mL"],
    dst: [0.1, 100, "1mg抑制試験後のコルチゾール", "μg/dL"], ncort: [0.1, 200, "深夜のコルチゾール（血中）", "μg/dL"],
    tt: [0.01, 30, "総テストステロン", "ng/mL"], ftt: [0.1, 200, "遊離テストステロン", "pg/mL"], ttf: [0.001, 30, "総テストステロン", "ng/mL"],
    lh: [0.01, 300, "LH", "mIU/mL"], fsh: [0.01, 300, "FSH", "mIU/mL"], prl: [0.1, 5000, "プロラクチン", "ng/mL"],
    lhf: [0.01, 300, "LH", "mIU/mL"], fshf: [0.01, 300, "FSH", "mIU/mL"], prlf: [0.1, 5000, "プロラクチン", "ng/mL"],   // 女性用（基準値を男性と分けて覚える）
    lhc: [0.1, 100, "LHのカットオフ", "mIU/mL"], lrc: [0.1, 10, "LH/FSH比のカットオフ", ""], waist: [40, 250, "ウエスト周囲長", "cm"], vfa: [1, 1000, "内臓脂肪面積", "cm²"], amh: [0.01, 50, "AMH", "ng/mL"], agef: [10, 60, "年齢", "歳"],
    igf: [1, 3000, "IGF-I", "ng/mL"], igfsd: [-10, 10, "IGF-IのSDスコア", "SD"],
    ins: [0.1, 5000, "インスリン", "μU/mL"], cpr: [0.01, 50, "Cペプチド", "ng/mL"], pro: [0.1, 10000, "プロインスリン", "pmol/L"],
    ca: [2, 20, "Ca", "mg/dL"], alb: [0.5, 7, "アルブミン", "g/dL"], pp: [0.3, 20, "リン", "mg/dL"], pth: [0.5, 10000, "intact PTH", "pg/mL"], egfrv: [1, 200, "eGFR", "mL/min/1.73m²"], vd: [1, 300, "25(OH)ビタミンD", "ng/mL"]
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
  /* 腎機能：CCrとeGFRを同じ入力から同じ画面に出す（2026-12-04 Akaneの指示） */
  function renalForm() {
    return sexField() + field("age") + field("scr") + field("wt") + field("ht", true) + field("cys", true) +
      '<label class="ctg"><input type="checkbox" data-c="plus"' + (V.plus ? " checked" : "") + '><span>CCrは血清Crに0.2を足して計算する（eGFRには使わない。下の注意を参照）</span></label>';
  }
  function lines(a) { return a.map(function (c) { return "<p>" + esc(c) + "</p>"; }).join(""); }
  function renalOut() {
    var w = need(["sex", "age", "scr"]); if (w) return w + '<p class="rnote">体重を入れるとCCr、身長も入れると理想体重・補正体重でのCCrと体表面積で補正しないeGFR、シスタチンCを入れるとeGFRcysも出す。</p>';
    var fem = V.sex === "f", age = num("age"), cr0 = num("scr"), cr = V.plus ? cr0 + 0.2 : cr0;
    var wt = optBad("wt") ? null : num("wt"), ht = optBad("ht") ? null : num("ht"), cys = optBad("cys") ? null : num("cys");
    var bad = [optBad("wt"), optBad("ht"), optBad("cys")].filter(Boolean);
    var sx = fem ? " × 0.85" : "", crs = V.plus ? "(" + n(cr0) + " + 0.2)" : n(cr0);
    var A = "", B = "", c1 = [], c2 = [];
    /* CCr */
    if (wt === null) A += '<div class="cr wait">体重を入れるとCCrを計算する</div>';
    else {
      var main = F.ccr(age, wt, cr, fem);
      A += res("実体重で", r1(main), "mL/min", V.plus ? "血清Cr＋0.2で計算" : "", true);
      c1.push("実体重：(140 − " + n(age) + ") × " + n(wt) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(main));
      if (ht !== null) {
        var ibw = F.ibw(ht, fem), pct = wt / ibw * 100;
        if (ibw > 0) {
          var ci = F.ccr(age, ibw, cr, fem);
          A += res("理想体重で", r1(ci), "mL/min", "理想体重 " + r1(ibw) + " kg");
          c1.push("理想体重：" + (fem ? "45.5" : "50") + " + 2.3 × (" + n(ht) + " − 152.4) ÷ 2.54 = " + r1(ibw) + " kg（実体重はその" + r0(pct) + "%）");
          c1.push("理想体重で：(140 − " + n(age) + ") × " + r1(ibw) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(ci));
          if (wt > ibw) {
            var ab = F.abw(wt, ibw), ca = F.ccr(age, ab, cr, fem);
            A += res("補正体重で", r1(ca), "mL/min", "補正体重 " + r1(ab) + " kg");
            c1.push("補正体重：" + r1(ibw) + " + 0.4 × (" + n(wt) + " − " + r1(ibw) + ") = " + r1(ab) + " kg");
            c1.push("補正体重で：(140 − " + n(age) + ") × " + r1(ab) + " ÷ (72 × " + crs + ")" + sx + " = " + r1(ca));
          }
          A += '<p class="rnote">実体重は理想体重の' + r0(pct) + "%" + (pct >= 120 ? "。肥満では実体重を使うと高めに出やすい" : pct < 100 ? "。実体重が理想体重より少ないので、理想体重で計算すると高めに出る" : "") + "。</p>";
        }
      }
    }
    /* eGFR（血清Crは入力値のまま。0.2は足さない） */
    var e1 = F.egfrCr(age, cr0, fem), e2 = cys !== null ? F.egfrCys(age, cys, fem) : null;
    B += res("eGFRcreat", r1(e1), "mL/min/1.73m²", "GFR区分 " + gfrCat(e1), true);
    c2.push("eGFRcreat：194 × " + n(cr0) + "^−1.094 × " + n(age) + "^−0.287" + (fem ? " × 0.739" : "") + " = " + r1(e1));
    if (e2 !== null) {
      B += res("eGFRcys", r1(e2), "mL/min/1.73m²", "GFR区分 " + gfrCat(e2));
      c2.push("eGFRcys：104 × " + n(cys) + "^−1.019 × 0.996^" + n(age) + (fem ? " × 0.929" : "") + " − 8 = " + r1(e2));
    }
    if (ht !== null && wt !== null) {
      var b = F.bsa(ht, wt);
      B += res("体表面積で補正しない値（creat）", r1(e1 * b / 1.73), "mL/min", "体表面積 " + r2(b) + " m²");
      c2.push("体表面積（DuBois）：0.007184 × " + n(wt) + "^0.425 × " + n(ht) + "^0.725 = " + r2(b) + " m²");
      c2.push("補正しない値（creat）：" + r1(e1) + " × " + r2(b) + " ÷ 1.73 = " + r1(e1 * b / 1.73));
      if (e2 !== null) {
        B += res("体表面積で補正しない値（cys）", r1(e2 * b / 1.73), "mL/min", "");
        c2.push("補正しない値（cys）：" + r1(e2) + " × " + r2(b) + " ÷ 1.73 = " + r1(e2 * b / 1.73));
      }
    }
    return (bad.length ? '<div class="cr warn">' + bad.map(esc).join("<br>") + "</div>" : "") +
      '<h3 class="csec">CCr<span>Cockcroft-Gault</span></h3>' + A +
      '<h3 class="csec">eGFR<span>日本人の推算式</span></h3>' + B +
      box("計算（代入した数字）", (c1.length ? "<p class=\"csub\">CCr</p>" + lines(c1) : "") + "<p class=\"csub\">eGFR</p>" + lines(c2)) +
      box("式", "<p>CCr（mL/min）＝（140 − 年齢）× 体重 ÷（72 × 血清Cr）　女性は × 0.85</p><p>理想体重（Devine）：男性 50、女性 45.5 kg ＋ 2.3 kg ×（身長 − 152.4 cm）÷ 2.54</p><p>補正体重：理想体重 ＋ 0.4 ×（実体重 − 理想体重）</p>" +
        "<p>eGFRcreat（mL/min/1.73m²）＝ 194 × 血清Cr^−1.094 × 年齢^−0.287　女性は × 0.739</p><p>eGFRcys（mL/min/1.73m²）＝ 104 × シスタチンC^−1.019 × 0.996^年齢 − 8　女性は − 8 の前に × 0.929</p>" +
        "<p>体表面積（DuBois）＝ 0.007184 × 体重^0.425 × 身長^0.725</p><p>補正しない値（mL/min）＝ eGFR × 体表面積 ÷ 1.73</p>") +
      box("注意", "<ul><li>CCrの式はJaffe法の血清Crで作られた。日本の酵素法の値はJaffe法より約0.2 mg/dL低いため、薬の投与設計では酵素法の値に0.2を足して計算することがある。足すかどうかは添付文書・施設の取り決めに従う。eGFRの式は酵素法の値で作られているので、eGFRには足さない。</li>" +
        "<li>CCrにどの体重を使うかは薬剤・施設で異なる。肥満では補正体重または理想体重を使うことがある。</li>" +
        "<li>薬の用量には、CCrか、体表面積で補正しないeGFR（mL/min）を使うことが多い。体の大きさで補正した値（/1.73m²）は腎機能の評価用。添付文書がどの指標で書かれているかを確認する。</li>" +
        "<li>GFR区分はeGFRだけから出したもの。CKDの重症度は原疾患・蛋白尿（アルブミン尿）と合わせて判断する。</li>" +
        "<li>高齢・長期臥床など筋肉量の少ない人では、血清Crが低く出て腎機能を高く見積もりやすい。シスタチンCは筋肉量の影響を受けにくいが、甲状腺機能異常や副腎皮質ステロイドなどの影響を受ける。</li>" +
        "<li>18歳以上が対象。腎機能が急に変わっているとき（AKIなど）は、推算式の値は当てにならない。</li>" +
        "<li>投与量は添付文書と各シートの用量表で確認する。</li></ul>") +
      src(["Cockcroft DW, Gault MH. Prediction of creatinine clearance from serum creatinine. Nephron. 1976;16:31-41.", "Devine BJ. Gentamicin therapy. Drug Intell Clin Pharm. 1974;8:650-655.（理想体重）",
        "Matsuo S, et al. Revised equations for estimated GFR from serum creatinine in Japan. Am J Kidney Dis. 2009;53:982-992.", "Horio M, et al. GFR estimation using standardized serum cystatin C in Japan. Am J Kidney Dis. 2013;61:197-203.",
        "Du Bois D, Du Bois EF. A formula to estimate the approximate surface area if height and weight be known. Arch Intern Med. 1916;17:863-871."]);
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

  /* ---------- 二次性肥満：ホルモン基礎値の評価（2026-12-04） ----------
     値と「施設の基準値」を入れると高低を判定し、パターンから考えられることと次の検査を示す。
     基準値は患者情報ではないので、この端末に覚える（入力値そのものは覚えない）。 */
  var REF = {};
  try { REF = JSON.parse(localStorage.getItem("op_calc_ref") || "{}") || {}; } catch (e) { REF = {}; }
  function saveRef() { try { localStorage.setItem("op_calc_ref", JSON.stringify(REF)); } catch (e) {} }
  function rnum(k, w) { var s = REF[k + ":" + w]; if (s == null || s === "") return null; var x = parseFloat(String(s).normalize("NFKC").replace(/[,，]/g, ".")); return isFinite(x) ? x : null; }
  /* 施設の基準値と比べる：null（未入力）、"noref"、"low"、"high"、"nl" */
  function fl(k) {
    var x = num(k); if (x === null || isNaN(x)) return null;
    var lo = rnum(k, "lo"), hi = rnum(k, "hi");
    if (lo === null && hi === null) return "noref";
    if (lo !== null && x < lo) return "low";
    if (hi !== null && x > hi) return "high";
    return "nl";
  }
  var FLT = { low: "低値", high: "高値", nl: "基準内", noref: "基準値なし" };
  function refRow(k, opt) {
    var R = RANGE[k];
    return '<div class="cf cf2"><span class="cl">' + R[2] + (opt ? "<i>任意</i>" : "") + '</span><span class="ci"><input data-k="' + k + '" type="text" inputmode="decimal" autocomplete="off" value="' +
      esc(V[k] == null ? "" : V[k]) + '"><span class="cu">' + R[3] + '</span></span><span class="crf">施設の基準値<input data-r="' + k + ':lo" inputmode="decimal" autocomplete="off" aria-label="' + R[2] + 'の基準値の下限" value="' +
      esc(REF[k + ":lo"] || "") + '">〜<input data-r="' + k + ':hi" inputmode="decimal" autocomplete="off" aria-label="' + R[2] + 'の基準値の上限" value="' + esc(REF[k + ":hi"] || "") + '"></span></div>';
  }
  function chk(k, label) { return '<label class="ctg"><input type="checkbox" data-c="' + k + '"' + (V[k] ? " checked" : "") + "><span>" + label + "</span></label>"; }
  function seg(k, opts, label, opt) {
    return '<div class="cf"><span class="cl">' + label + (opt ? "<i>任意</i>" : "") + '</span><span class="cseg wrap" role="group" aria-label="' + label + '">' + opts.map(function (o) {
      return '<button data-v="' + k + '" data-x="' + o[0] + '" class="' + (V[k] === o[0] ? "on" : "") + '">' + o[1] + "</button>";
    }).join("") + "</span></div>";
  }
  /* 入れた値と判定の一覧 */
  function flags(keys) {
    var rows = keys.filter(function (k) { return num(k) !== null; }).map(function (k) {
      var R = RANGE[k], f = fl(k), x = num(k), lo = rnum(k, "lo"), hi = rnum(k, "hi");
      if (isNaN(x)) return '<li><b>' + R[2] + "</b>：数字として読めない</li>";
      var rg = f === "noref" ? "" : "（基準 " + (lo === null ? "" : n(lo)) + "〜" + (hi === null ? "" : n(hi)) + "）";
      return '<li><b>' + R[2] + "</b> " + n(x) + " " + R[3] + ' <span class="fl ' + (f || "") + '">' + (FLT[f] || "") + "</span>" + rg + "</li>";
    });
    return rows.length ? '<ul class="flist">' + rows.join("") + "</ul>" : "";
  }
  function verdict(t, body, tone) { return '<div class="vd ' + (tone || "") + '"><h4>' + t + "</h4>" + body + "</div>"; }
  function ul(a) { return "<ul>" + a.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>"; }
  function noref(keys) { var a = keys.filter(function (k) { return fl(k) === "noref"; }).map(function (k) { return RANGE[k][2]; }); return a.length ? '<div class="cr wait">' + esc(a.join("・")) + "の施設の基準値を入れると判定する</div>" : ""; }
  function badR(keys) { var a = keys.map(optBad).filter(Boolean); return a.length ? '<div class="cr warn">' + a.map(esc).join("<br>") + "</div>" : ""; }

  function thyOut() {
    var w = need(["tsh", "ft4"]); if (w) return w;
    var nr = noref(["tsh", "ft4"]); if (nr) return flags(["tsh", "ft4"]) + nr;
    var t = fl("tsh"), f = fl("ft4"), v;
    if (t === "high" && f === "low") v = verdict("原発性甲状腺機能低下症（顕性）に合致", ul(["次：抗TPO抗体・抗サイログロブリン抗体（橋本病）、ヨウ素の過剰摂取や薬剤（アミオダロン、リチウム、免疫チェックポイント阻害薬など）の確認"]), "pos");
    else if (t === "high" && f === "nl") v = verdict("潜在性甲状腺機能低下症の範囲", ul(["TSHだけが高く、FT4は基準内。ごく軽い機能低下ではTSHだけが上がる", "一過性のこともあるので、時間をおいてTSH・FT4を測り直す。抗TPO抗体・抗サイログロブリン抗体も見る"]), "mid");
    else if ((t === "nl" || t === "low") && f === "low") v = verdict("中枢性甲状腺機能低下症の可能性", ul(["FT4が低いのにTSHが高くない。中枢性では約半数でTSHが正常〜軽度高値になる", "TSH分泌を下げる薬（副腎皮質ステロイドなど）と重い全身疾患の影響を除く", "次：ほかの下垂体ホルモン（ACTH・コルチゾールなど）、下垂体MRI。内分泌専門医に相談", "副腎不全を伴うことがある。甲状腺ホルモンを始める前に副腎機能を確かめる"]), "pos");
    else if (t === "high" && f === "high") v = verdict("TSHもFT4も高い（TSH不適切分泌）", ul(["TSH産生下垂体腫瘍、甲状腺ホルモン不応症、測定系への干渉を考える。測り直しと内分泌専門医への相談"]), "mid");
    else if (t === "low" && (f === "high" || f === "nl")) v = verdict("甲状腺機能低下症ではない", ul(["TSHが低い。甲状腺中毒症（" + (f === "high" ? "顕性" : "潜在性") + "）の範囲で、肥満の原因にはならない"]), "neg");
    else if (t === "nl" && f === "nl") v = verdict("甲状腺機能低下症は否定的", ul(["TSH・FT4とも基準内"]), "neg");
    else v = verdict("この組み合わせは判定しない", ul(["TSH基準内でFT4だけが高い。レボチロキシン内服の直後、測定系への干渉などを考え、測り直す"]), "mid");
    return flags(["tsh", "ft4"]) + v +
      box("注意", ul(["原発性の機能低下では、TSHの上昇が最も鋭敏で信頼できる所見になる", "TSH・FT4の基準値は測定系で違う。施設の基準値で判定する"])) +
      src(["厚生労働省．重篤副作用疾患別対応マニュアル 甲状腺機能低下症．", "厚生労働科学研究費補助金 間脳下垂体機能障害に関する調査研究班．TSH分泌低下症の診断と治療の手引き（平成21年度改訂）．"]);
  }

  function cushOut() {
    var ks = ["cort", "acth"], h = badR(["dst", "ncort"]);
    h += flags(ks);
    var d = optBad("dst") ? null : num("dst"), nc = optBad("ncort") ? null : num("ncort"), a = num("acth"), aOk = a !== null && !isNaN(a), v;
    if (d === null) v = verdict("基礎値だけでは判定できない", ul(["クッシング症候群では早朝のコルチゾール・ACTHが基準内のことが多く、基礎値ではスクリーニングできない",
      "次：1mgデキサメタゾン抑制試験（夜23時ごろに1mg内服、翌朝8〜10時に採血）。米国内分泌学会の指針では、1mg抑制試験、24時間尿中遊離コルチゾール、深夜唾液コルチゾールから1〜2つを選んでスクリーニングする",
      "抑制試験の値を入れると判定する"]), "mid");
    else {
      var lines = [];
      if (d < 1.8) v = verdict("自律的なコルチゾール分泌は否定的", ul(["1mg抑制試験後のコルチゾールが1.8 μg/dL未満"]), "neg");
      else {
        lines.push("1mg抑制試験後のコルチゾールが" + n(d) + " μg/dL（" + (d >= 5 ? "5 μg/dL以上。抑制が明らかに不十分" : "1.8以上5 μg/dL未満。抑制が不十分") + "）");
        if (aOk) lines.push(a < 10 ? "ACTHが10 pg/mL未満：ACTH非依存性（副腎性）を示唆する。次：副腎CT" : "ACTHが10 pg/mL以上：ACTH依存性（クッシング病・異所性ACTH産生腫瘍）の可能性も含めて評価する");
        else lines.push("ACTHを入れると、副腎性かどうかの手がかりを示す");
        if (nc !== null) lines.push(nc >= 5 ? "深夜の血中コルチゾールが5 μg/dL以上：日内変動の消失を示唆する" : "深夜の血中コルチゾールが5 μg/dL未満");
        lines.push("日本内分泌学会の副腎性サブクリニカルクッシング症候群の基準では、抑制試験後1.8 μg/dL以上に、ACTH 10 pg/mL未満（またはCRHへの反応低下）と深夜コルチゾール5 μg/dL以上を合わせて判定し、抑制試験後5 μg/dL以上では手術を勧める");
        lines.push("内分泌専門医に相談する");
        v = verdict(d >= 5 ? "コルチゾール過剰を強く疑う" : "コルチゾールの自律的分泌を疑う", ul(lines), "pos");
      }
    }
    return h + v + box("注意", ul(["抑制試験の偽陽性：経口エストロゲン（コルチゾール結合グロブリンが増える）、デキサメタゾンの代謝を速める薬（抗てんかん薬、リファンピシンなど）、飲み忘れ",
      "ACTHによる局在の手がかりは、コルチゾール過剰を確かめてから使う。基礎値が基準内でもクッシング症候群は否定できない"])) +
      src(["Yanase T, et al. New diagnostic criteria of adrenal subclinical Cushing's syndrome: opinion from the Japan Endocrine Society. Endocr J. 2018;65:383-393.", "Nieman LK, et al. The diagnosis of Cushing's syndrome: an Endocrine Society clinical practice guideline. J Clin Endocrinol Metab. 2008;93:1526-1540."]);
  }

  function mhgOut() {
    var w = need(["tt"]); if (w) return w + '<p class="rnote">総テストステロンは午前中（10時ごろまで）に採血した値を使う。</p>';
    var ks = ["tt", "lh", "fsh", "prl"], h = badR(["ftt"]) + flags(ks), tt = num("tt"), ft = optBad("ftt") ? null : num("ftt"), why = [];
    if (tt < 2.5) why.push("総テストステロンが2.5 ng/mL（250 ng/dL）未満");
    if (fl("tt") === "low") why.push("総テストステロンが施設の基準値の下限未満");
    if (ft !== null && ft < 7.5) why.push("遊離テストステロンが7.5 pg/mL未満");
    var lh = fl("lh"), fs = fl("fsh"), v;
    if (!why.length) v = verdict("テストステロン低値ではない", ul(["性腺機能低下症は否定的。症状が強いときは、別の日の午前中にもう一度測る"]), "neg");
    else {
      var L = ["低値の根拠：" + why.join("、")];
      if (lh === null || fs === null) L.push("LH・FSHを入れると、原発性か続発性かの手がかりを示す");
      else if (lh === "noref" || fs === "noref") L.push("LH・FSHの施設の基準値を入れると、原発性か続発性かの手がかりを示す");
      else if (lh === "high" || fs === "high") L.push("LH・FSHが高い：原発性（精巣性）。次：精巣の診察、染色体検査（クラインフェルター症候群）など。泌尿器科に相談");
      else L.push("LH・FSHが高くない：続発性（低ゴナドトロピン性）。肥満そのもの、オピオイド、副腎皮質ステロイド、睡眠時無呼吸でも起こる。次：プロラクチン、ほかの下垂体ホルモン、必要なら下垂体MRI");
      if (fl("prl") === "high") L.push("プロラクチンが高い：薬剤（抗精神病薬、制吐薬など）とプロラクチノーマを考える");
      L.push("1回の値で決めず、別の日の午前中に測り直して確かめる");
      v = verdict("テストステロン低値", ul(L), "pos");
    }
    return h + v + box("注意", ul(["日本のLOH症候群診療の手引き2022は、総テストステロン250 ng/dL未満を主な基準、遊離テストステロン7.5 pg/mL未満を補助の基準とする（日本の検査会社は総テストステロンをng/mLで返すことが多い。250 ng/dL＝2.5 ng/mL）",
      "肥満では性ホルモン結合グロブリンが低く、総テストステロンが低めに出る。境界の値では遊離テストステロンも見る", "テストステロンは朝に高く夕方に下がる"])) +
      src(["日本泌尿器科学会・日本メンズヘルス医学会．LOH症候群（加齢男性・性腺機能低下症）診療の手引き．2022．", "Bhasin S, et al. Testosterone therapy in men with hypogonadism: an Endocrine Society clinical practice guideline. J Clin Endocrinol Metab. 2018;103:1715-1744."]);
  }

  function pcosOut() {
    var h = badR(["lhc", "lrc", "amh", "agef"]) + flags(["ttf", "lhf", "fshf", "prlf"]);
    /* 2. 多嚢胞卵巣 または AMH高値 */
    var amh = optBad("amh") ? null : num("amh"), age = optBad("agef") ? null : num("agef"), amhHi = null, amhTxt = "";
    if (amh !== null) {
      if (age === null || !V.ama) amhTxt = "AMHは年齢と測定系を入れると判定する";
      else if (age < 20 || age >= 40) amhTxt = "AMHのカットオフは20〜39歳だけ示されている";
      else {
        var c = V.ama === "ac" ? (age < 30 ? 4.4 : 3.1) : (age < 30 ? 4.0 : 2.8);
        amhHi = amh >= c; amhTxt = "AMH " + n(amh) + " ng/mL（カットオフ " + c + "）：" + (amhHi ? "高値" : "高値ではない");
      }
    }
    /* 3. アンドロゲン過剰症 または LH高値 */
    var cut = V.lha === "ar" ? [7.1, 1.21] : V.lha === "el" ? [9.9, 1.51] : V.lha === "ot" ? [optBad("lhc") ? null : num("lhc"), optBad("lrc") ? null : num("lrc")] : [null, null];
    var lh = num("lhf"), fsh = num("fshf"), bmi = bmiVal(), lhHi = null, lhTxt = "";
    if (lh !== null && fsh !== null && !isNaN(lh) && !isNaN(fsh) && fsh > 0) {
      var r = lh / fsh;
      if (!V.lha) lhTxt = "LH/FSH比 " + r2(r) + "。LH・FSHの測定系を選ぶと判定する";
      else if (cut[0] === null || cut[1] === null) lhTxt = "LH/FSH比 " + r2(r) + "。その他の測定系では、LHとLH/FSH比のカットオフを入れる";
      else if (bmi === null) lhTxt = "LH/FSH比 " + r2(r) + "。上の「肥満の判定」に身長・体重を入れると判定する（肥満では判定のしかたが変わる）";
      else {
        var ob = bmi >= 25; lhHi = ob ? r >= cut[1] : (lh >= cut[0] && r >= cut[1]);
        lhTxt = "LH " + n(lh) + "（カットオフ " + cut[0] + "）、LH/FSH比 " + r2(r) + "（カットオフ " + cut[1] + "）" + (ob ? "。BMI 25以上なので比だけで判定" : "") + "：" + (lhHi ? "LH高値" : "LH高値ではない");
      }
    }
    var tf = fl("ttf"), andro = V.hir || tf === "high";
    var c1 = !!V.mens, c2 = V.pco || amhHi === true, c3 = andro || lhHi === true;
    var mk = function (ok, und) { return ok ? '<span class="fl pos">満たす</span>' : und ? '<span class="fl">未評価</span>' : '<span class="fl neg">満たさない</span>'; };
    var items = [
      "1．月経周期の異常 " + mk(c1, false),
      "2．多嚢胞卵巣またはAMH高値 " + mk(c2, !V.pco && amhHi === null) + (amhTxt ? "<br><small>" + esc(amhTxt) + "</small>" : ""),
      "3．アンドロゲン過剰症またはLH高値 " + mk(c3, !andro && lhHi === null && tf !== "nl") + "<br><small>" + esc([V.hir ? "多毛あり" : "", tf === "high" ? "総テストステロンが基準値の上限を超える" : tf === "nl" ? "総テストステロンは基準内" : tf === "noref" ? "総テストステロンの施設の基準値を入れる" : "", lhTxt].filter(Boolean).join("。")) + "</small>"
    ];
    var all = c1 && c2 && c3, ex = [];
    if (fl("prlf") === "high") ex.push("プロラクチンが高い：高プロラクチン血症による月経異常を先に考える");
    if (fl("tsh") === "high" || fl("tsh") === "low") ex.push("TSH（甲状腺の欄）が基準外：甲状腺疾患による月経異常を考える");
    var v = verdict(all ? "PCOSの診断基準（日産婦2024）の1〜3をすべて満たす" : "PCOSの診断基準の1〜3をすべては満たしていない", ul(items.concat(ex)) + '<p class="rnote">1〜3をすべて満たすものをPCOSとする。診断と治療は婦人科と相談する。</p>', all ? "pos" : "mid");
    return h + v + box("注意", ul(["LH高値は、LH基礎値とLH/FSH比がともに高いことで判定し、BMI 25以上では比だけでもよい。カットオフはアーキテクトでLH 7.1 mIU/mL・比1.21、エクルーシスでLH 9.9 mIU/mL・比1.51",
      "総テストステロンは測定系の基準範囲の上限で判定する", "AMH高値は多嚢胞卵巣の代わりに使えるが、AMH高値だけでPCOSとは診断できない。カットオフ（アクセス・ルミパルス）20〜29歳4.4、30〜39歳3.1 ng/mL、（エクルーシス）20〜29歳4.0、30〜39歳2.8 ng/mL",
      "月経異常の原因として、高プロラクチン血症・甲状腺疾患も確かめる"])) +
      src(["日本産科婦人科学会 生殖・内分泌委員会．多囊胞性卵巣症候群の診断基準（2024）．"]);
  }

  function ghOut() {
    var h = badR(["igfsd"]) + flags(["igf"]), sd = optBad("igfsd") ? null : num("igfsd"), f = fl("igf");
    if (num("igf") === null && sd === null) return h + '<div class="cr wait">IGF-IかIGF-IのSDスコアを入れると判定する</div>';
    var low = (sd !== null && sd < -2) || f === "low", v;
    if (f === "noref" && sd === null) return h + noref(["igf"]) + '<p class="rnote">検査結果にSDスコアがあれば、それを入れてもよい。</p>';
    if (low) v = verdict("IGF-I低値", ul([(sd !== null ? "SDスコア " + n(sd) + (sd < -2 ? "（−2未満）" : "") : "施設の基準値の下限未満"),
      "成人GH分泌不全症を支持する所見だが、低栄養、肝疾患、コントロール不良の糖尿病、経口エストロゲン、甲状腺機能低下症でも低くなる",
      "確定にはGH分泌刺激試験（GHRP-2負荷など）が要る。判定値は間脳下垂体機能障害の診断の手引きに従う。内分泌専門医に相談"]), "pos");
    else v = verdict("IGF-I低値ではない", ul(["IGF-Iが正常でも成人GH分泌不全症は否定できない。" + (V.pit ? "視床下部・下垂体の病気などがあるので、GH分泌刺激試験を考える" : "視床下部・下垂体の病気、その治療歴、頭部外傷がなければ、可能性は低い")]), V.pit ? "mid" : "neg");
    return h + v + box("注意", ul(["随時のGHは拍動的に分泌されるため、1回の値では判断できない", "IGF-Iは年齢・性別で基準が大きく違う。SDスコア（日本人の基準値による）で見るのがよい。−2未満を低値の目安とすることが多い",
      "肥満ではGH分泌刺激試験の反応が低く出やすく、分泌不全と誤りやすい"])) +
      src(["厚生労働科学研究費補助金 間脳下垂体機能障害に関する調査研究班．成人成長ホルモン分泌不全症の診断と治療の手引き（最新版）．", "Molitch ME, et al. Evaluation and treatment of adult growth hormone deficiency: an Endocrine Society clinical practice guideline. J Clin Endocrinol Metab. 2011;96:1587-1609.", "Isojima T, et al. Standardized centile curves and reference intervals of serum insulin-like growth factor-I (IGF-I) levels in a normal Japanese population using the LMS method. Endocr J. 2012;59:771-780."]);
  }

  function insOut() {
    var w = need(["glu", "ins", "cpr"]); if (w) return w + '<p class="rnote">低血糖（症状があるとき）に同時に採った血糖・インスリン・Cペプチドを入れる。</p>';
    var g = num("glu"), i = num("ins"), c = num("cpr"), p = optBad("pro") ? null : num("pro"), v, L = [];
    L.push("血糖 " + n(g) + " mg/dL、インスリン " + n(i) + " μU/mL、Cペプチド " + n(c) + " ng/mL" + (p !== null ? "、プロインスリン " + n(p) + " pmol/L" : ""));
    if (g >= 55) v = verdict("低血糖時の採血ではないので判定しない", ul(["血糖55 mg/dL以上のときのインスリン値では、インスリノーマは判断できない", "肥満ではインスリン抵抗性のため、空腹時インスリンが高いのが普通で、インスリノーマの根拠にならない",
      "次：低血糖の症状があるときに血糖・インスリン・Cペプチドを同時に採る。必要なら入院で72時間絶食試験"]), "mid");
    else if (i >= 3 && c >= 0.6) v = verdict("内因性の高インスリン性低血糖に合致", ul(L.concat(["血糖55未満でインスリン3 μU/mL以上、Cペプチド0.6 ng/mL以上" + (p !== null ? (p >= 5 ? "、プロインスリン5 pmol/L以上" : "（プロインスリンは5 pmol/L未満）") : ""),
      "インスリノーマのほか、スルホニル尿素薬・グリニド薬の服用、インスリン自己免疫症候群、胃の手術後などでも起こる", "次：血中の血糖降下薬のスクリーニング、抗インスリン抗体、膵の画像検査（造影CT、超音波内視鏡など）。内分泌専門医に相談"])), "pos");
    else if (i >= 3) v = verdict("外因性インスリンを疑う", ul(L.concat(["インスリンが高いのにCペプチドが0.6 ng/mL未満。注射したインスリン（誤投与を含む）を考える"])), "pos");
    else v = verdict("インスリンを介さない低血糖", ul(L.concat(["血糖55未満でインスリン3 μU/mL未満。インスリノーマは考えにくい", "副腎不全、肝不全、腎不全、低栄養、IGF-II産生腫瘍、薬剤（アルコールなど）を考える"])), "mid");
    return h0() + v + box("注意", ul(["症状、低血糖、血糖を上げると症状が消えること（Whippleの3徴）を確かめてから評価する", "判定値は米国内分泌学会の指針（血糖55 mg/dL未満のとき、インスリン3 μU/mL以上、Cペプチド0.6 ng/mL以上、プロインスリン5 pmol/L以上）"])) +
      src(["Cryer PE, et al. Evaluation and management of adult hypoglycemic disorders: an Endocrine Society clinical practice guideline. J Clin Endocrinol Metab. 2009;94:709-728."]);
    function h0() { return badR(["pro"]); }
  }

  function phpOut() {
    var w = need(["ca", "pth", "egfrv"]); if (w) return w;
    var nr = noref(["ca"]); if (nr) return flags(["ca", "pp"]) + nr;
    var ca = num("ca"), alb = optBad("alb") ? null : num("alb"), cc = ca, calc = "", h = badR(["alb", "vd"]) + flags(["ca", "pp"]);
    if (alb !== null && alb < 4) { cc = ca + (4 - alb); calc = "補正Ca：" + n(ca) + " + (4 − " + n(alb) + ") = " + r1(cc) + " mg/dL（Payneの式）"; }
    var lo = rnum("ca", "lo"), low = lo !== null && cc < lo, pf = fl("pp"), pth = num("pth"), eg = num("egfrv"), vd = optBad("vd") ? null : num("vd"), L = [], v;
    if (calc) L.push(calc);
    if (!low) v = verdict("低Ca血症ではない", ul(L.concat(["偽性副甲状腺機能低下症の典型像（低Ca・高P・PTH高値）ではない。正Ca血症の例もあるので、オルブライト遺伝性骨ジストロフィーの所見があれば専門医に相談する"])), "neg");
    else if (eg < 30) v = verdict("腎機能低下による低Ca血症の可能性", ul(L.concat(["eGFRが30未満。診断基準はeGFR 30以上を求める"])), "mid");
    else if (pth < 30) v = verdict("PTH不足性の副甲状腺機能低下症に合致", ul(L.concat(["低Ca血症でintact PTHが30 pg/mL未満。偽性ではなく、PTHの分泌そのものが足りない", "低Mg血症でもPTH分泌が落ちるので確かめる"])), "mid");
    else {
      L.push("低Ca血症、eGFR 30以上、intact PTH 30 pg/mL以上" + (pf === "low" ? "。ただしリンが低い（基準は正または高リン）" : pf === null ? "。リンを入れると基準をすべて確かめられる" : pf === "noref" ? "。リンの施設の基準値を入れる" : "、リンは正または高値"));
      if (vd !== null && vd < 20) L.push("25(OH)ビタミンDが20 ng/mL未満：ビタミンD欠乏でもPTHが上がる。補充してから評価し直す");
      L.push("ビタミンD欠乏などを除き、確定は遺伝学的検査（GNAS遺伝子）で行う。内分泌専門医に相談");
      v = verdict(pf === "low" ? "PTH抵抗性を疑うが、リンが合わない" : "偽性副甲状腺機能低下症の検査所見に合致", ul(L), pf === "low" ? "mid" : "pos");
    }
    return h + v + box("注意", ul(["指定難病の診断基準（検査所見）：低Ca血症かつ正または高リン血症、eGFR 30以上、intact PTH 30 pg/mL以上", "肥満・低身長・円形顔貌・短指趾（第4・5中手骨の短縮）・皮下の異所性石灰化（オルブライト遺伝性骨ジストロフィー）を伴うものがIa型で、肥満の原因になる",
      "アルブミンが4 g/dL未満のときは補正Caで見る"])) +
      src(["厚生労働省．指定難病236 偽性副甲状腺機能低下症（診断基準）．", "Payne RB, et al. Interpretation of serum calcium in patients with abnormal serum proteins. Br Med J. 1973;4:643-646."]);
  }
  /* ---------- 肥満（1ページ）：肥満の判定 ＋ 二次性肥満（2026-12-04 Akaneの指示で1ページに） ---------- */
  var HD = ["耐糖能障害（2型糖尿病・耐糖能異常など）", "脂質異常症", "高血圧", "高尿酸血症・痛風", "冠動脈疾患", "脳梗塞・一過性脳虚血発作", "非アルコール性脂肪性肝疾患",
    "月経異常・女性不妊", "閉塞性睡眠時無呼吸症候群・肥満低換気症候群", "運動器疾患（変形性関節症：膝関節・股関節・手指関節、変形性脊椎症）", "肥満関連腎臓病"];
  function bmiVal() { var h = optBad("ht") ? null : num("ht"), w = optBad("wt") ? null : num("wt"); return h && w ? w / Math.pow(h / 100, 2) : null; }
  function bmiCls(b) { return b < 18.5 ? "低体重" : b < 25 ? "普通体重" : b < 30 ? "肥満（1度）" : b < 35 ? "肥満（2度）" : b < 40 ? "肥満（3度）・高度肥満" : "肥満（4度）・高度肥満"; }
  /* 肥満の判定：{t: 見出し, tone, body} を返す（まとめと本文で共有） */
  function judgeA() {
    var b = bmiVal(); if (b === null) return null;
    var ht = num("ht"), sw = 22 * Math.pow(ht / 100, 2), wc = optBad("waist") ? null : num("waist"), vf = optBad("vfa") ? null : num("vfa");
    var nh = HD.filter(function (x, i) { return V["hd" + i]; }).length, L = [], t, tone;
    L.push("BMI：" + n(num("wt")) + " ÷ (" + r2(ht / 100) + ")² = " + r1(b) + "　" + bmiCls(b));
    L.push("標準体重（BMI 22）：22 × (" + r2(ht / 100) + ")² = " + r1(sw) + " kg（現在の体重との差 " + (num("wt") - sw >= 0 ? "+" : "") + r1(num("wt") - sw) + " kg）");
    var susp = wc !== null && V.sex && wc >= (V.sex === "m" ? 85 : 90);
    if (wc !== null) L.push(!V.sex ? "ウエスト周囲長は性別を選ぶと判定する" : susp ? "ウエスト周囲長 " + n(wc) + " cm（" + (V.sex === "m" ? "男性85" : "女性90") + " cm以上）：内臓脂肪蓄積を疑う。CTなどで内臓脂肪面積を測る" : "ウエスト周囲長 " + n(wc) + " cm：基準未満");
    if (vf !== null) L.push("内臓脂肪面積 " + n(vf) + " cm²" + (vf >= 100 ? "（100以上）：内臓脂肪型肥満" : "（100未満）"));
    L.push("肥満症の診断に必要な健康障害：" + (nh ? nh + "項目" : "チェックなし"));
    var visc = vf !== null && vf >= 100, high = b >= 35;
    if (b < 25) { t = "肥満ではない（BMI 25未満）"; tone = "neg"; L.push("BMI 25未満でも、内臓脂肪蓄積や高血圧・脂質異常・耐糖能異常を伴う病態（メタボリックシンドロームなど）はある"); }
    else if (nh || visc) { t = (high ? "高度肥満症" : "肥満症") + "に該当"; tone = "pos"; L.push(nh && visc ? "健康障害があり、内臓脂肪型肥満でもある" : nh ? "健康障害を合併している" : "内臓脂肪型肥満は、健康障害がなくても肥満症と診断する"); if (!high) L.push("肥満症（高度肥満症でないもの）の減量目標は、3〜6か月で現体重の3%以上"); }
    else { t = (high ? "高度肥満" : "肥満") + "（肥満症の基準は満たさない）"; tone = "mid"; L.push(susp && vf === null ? "ウエスト周囲長から内臓脂肪蓄積を疑う。内臓脂肪面積100 cm²以上なら肥満症" : "健康障害のチェックと、内臓脂肪の評価を確かめる"); }
    if (b >= 25) L.push("二次性肥満（下の内分泌性のほか、薬剤性・遺伝性・視床下部性）を除いてから判定する");
    return { t: t, tone: tone, body: ul(L.map(esc)) };
  }
  function outA() {
    var w = need(["ht", "wt"]); if (w) return w;
    var j = judgeA();
    return verdict(esc(j.t), j.body, j.tone) +
      box("注意", ul(["肥満：BMI 25以上。BMI 35以上を高度肥満とする", "肥満症：肥満のうち、肥満症の診断に必要な健康障害（11項目）を1つ以上合併するもの、または内臓脂肪型肥満（ウエスト周囲長で疑い、CTなどで内臓脂肪面積100 cm²以上）", "高度肥満症：高度肥満のうち、健康障害を合併するか内臓脂肪蓄積を認めるもの"])) +
      src(["日本肥満学会編．肥満症診療ガイドライン2022．ライフサイエンス出版；2022．"]);
  }
  var OB = [["thy", "甲状腺機能低下症", ["tsh", "ft4"]], ["cush", "クッシング症候群", ["cort", "acth", "dst", "ncort"]], ["mhg", "男性の性腺機能低下症", ["tt", "ftt", "lh", "fsh", "prl"]],
    ["pcos", "多嚢胞性卵巣症候群（PCOS）", ["mens", "pco", "hir", "ttf", "lhf", "fshf", "amh", "prlf"]], ["gh", "成人成長ホルモン分泌不全症", ["igf", "igfsd"]], ["ins", "インスリノーマ", ["glu", "ins", "cpr", "pro"]],
    ["php", "偽性副甲状腺機能低下症", ["ca", "pp", "pth", "egfrv", "alb", "vd"]]];
  var OPEN = {};
  function shown(o) { return !(o[0] === "mhg" && V.sex === "f") && !(o[0] === "pcos" && V.sex === "m"); }
  function entered(o) { return o[2].some(function (k) { return V[k] === true || (V[k] != null && V[k] !== "" && V[k] !== false); }); }
  function secForm(d) {
    if (d === "thy") return refRow("tsh") + refRow("ft4");
    if (d === "cush") return refRow("cort") + refRow("acth") + field("dst", true) + field("ncort", true);
    if (d === "mhg") return refRow("tt") + field("ftt", true) + refRow("lh") + refRow("fsh") + refRow("prl", true);
    if (d === "pcos") return chk("mens", "月経周期の異常がある（稀発月経・無月経など）") + chk("pco", "超音波で多嚢胞卵巣がある（両側の卵巣に多数の小卵胞があり、少なくとも一方で2〜9mmの小卵胞が10個以上）") + chk("hir", "男性型多毛がある（modified Ferriman-Gallweyスコア6以上）") +
      refRow("ttf") + refRow("lhf") + refRow("fshf") + seg("lha", [["ar", "アーキテクト"], ["el", "エクルーシス"], ["ot", "その他"]], "LH・FSHの測定系") +
      (V.lha === "ot" ? field("lhc") + field("lrc") : "") + field("amh", true) + field("agef", true) + seg("ama", [["ac", "アクセス・ルミパルス"], ["el", "エクルーシス"]], "AMHの測定系", true) + refRow("prlf", true) +
      '<p class="rnote" style="grid-column:1/-1">BMIは上の「肥満の判定」の身長・体重から、TSHは「甲状腺機能低下症」の欄から使う。</p>';
    if (d === "gh") return refRow("igf") + field("igfsd", true) + chk("pit", "視床下部・下垂体の病気、その手術・放射線治療、頭部外傷のいずれかがある");
    if (d === "ins") return field("glu") + field("ins") + field("cpr") + field("pro", true);
    if (d === "php") return refRow("ca") + field("alb", true) + refRow("pp") + field("pth") + field("egfrv") + field("vd", true);
  }
  function obesForm() {
    var h = '<div id="obSum" class="obsum" aria-live="polite"></div>' +
      '<section class="obsec"><h3 class="csec">肥満の判定<span>肥満症診療ガイドライン2022</span></h3><div class="cgrid">' +
      sexField() + field("ht") + field("wt") + field("waist", true) + field("vfa", true) + "</div>" +
      '<details class="hdl"' + (OPEN.hd ? " open" : "") + ' data-sec="hd"><summary>肥満症の診断に必要な健康障害（あるものにチェック）</summary>' + HD.map(function (x, i) { return chk("hd" + i, (i + 1) + "．" + x); }).join("") + "</details>" +
      '<div id="obA"></div></section>' +
      '<h3 class="csec">二次性肥満<span>内分泌性肥満をホルモンの基礎値から見る</span></h3>' +
      '<p class="rnote">値と施設の基準値を入れると高低を判定する。施設の基準値はこの端末に覚える（入れた値は覚えない）。' + (V.sex ? "性別に合わせて、性腺の欄は" + (V.sex === "m" ? "男性" : "女性（PCOS）") + "だけを出している。" : "") + "</p>";
    OB.filter(shown).forEach(function (o) {
      h += '<details class="obd" id="sec_' + o[0] + '" data-sec="' + o[0] + '"' + (OPEN[o[0]] ? " open" : "") + '><summary><span>' + o[1] + '</span><span class="obst" id="st_' + o[0] + '"></span></summary><div class="cgrid">' + secForm(o[0]) + '</div><div id="ob_' + o[0] + '"></div></details>';
    });
    return h;
  }
  var OBO = { thy: thyOut, cush: cushOut, mhg: mhgOut, pcos: pcosOut, gh: ghOut, ins: insOut, php: phpOut };
  function vtitle(html) { var m = /<div class="vd ([a-z]*)"><h4>(.*?)<\/h4>/.exec(html); return m ? { tone: m[1], t: m[2] } : null; }
  /* 1ページの中身を更新する（まとめ・肥満の判定・各疾患） */
  function obesRefresh() {
    var A = root.querySelector("#obA"); if (!A) return;
    A.innerHTML = outA();
    var rows = [], j = judgeA();
    rows.push('<button class="osr ' + (j ? j.tone : "") + '" data-go="hd"><b>肥満の判定</b><span>' + (j ? "BMI " + r1(bmiVal()) + "　" + esc(j.t) : "身長・体重を入れる") + "</span></button>");
    OB.filter(shown).forEach(function (o) {
      var box2 = root.querySelector("#ob_" + o[0]), st = root.querySelector("#st_" + o[0]);
      if (!entered(o)) { box2.innerHTML = '<div class="cr wait">値を入れると判定する</div>'; st.textContent = "未入力"; st.className = "obst"; return; }
      var html = OBO[o[0]](), v = vtitle(html); box2.innerHTML = html;
      st.textContent = v ? (v.tone === "pos" ? "要確認" : v.tone === "neg" ? "否定的" : "判定あり") : "入力中"; st.className = "obst " + (v ? v.tone : "");
      rows.push('<button class="osr ' + (v ? v.tone : "") + '" data-go="' + o[0] + '"><b>' + o[1] + "</b><span>" + (v ? v.t : "入力が足りない") + "</span></button>");
    });
    var rest = OB.filter(shown).filter(function (o) { return !entered(o); }).map(function (o) { return o[1]; });
    root.querySelector("#obSum").innerHTML = '<h4>まとめ</h4>' + rows.join("") + (rest.length ? '<p class="rnote">未入力：' + esc(rest.join("、")) + "</p>" : "");
  }
  function obesOut() { return ""; }   // 1ページの中身は obesRefresh が書く
  /* 検算用：1つの疾患の判定だけを返す */
  function obesOne(d) { return d === "a" ? outA() : OBO[d](); }

  var IMPL = { renal: [renalForm, renalOut], ldl: [ldlForm, ldlOut], na: [naForm, naOut], obes: [obesForm, obesOut] };
  var ALIAS = { ccr: "renal", egfr: "renal" };   // v1.9の確認用で使った #calc/ccr・#calc/egfr も開けるように

  /* ---------- 画面 ---------- */
  var root = null, curId = "renal";
  function render(id) {
    if (id) { id = ALIAS[id] || id; curId = IMPL[id] ? id : "renal"; }
    var t = TOOLS.filter(function (x) { return x.id === curId; })[0];
    root.querySelector("#calcTabs").innerHTML = TOOLS.map(function (x) {
      return '<button class="chip' + (x.id === curId ? " on" : "") + '" data-tool="' + x.id + '">' + esc(x.name) + "</button>";
    }).join("");
    root.querySelector("#calcMain").innerHTML =
      '<h2 class="ch">' + esc(t.name) + "<span>" + esc(t.sub) + "</span></h2>" +
      '<div class="cform cf-' + curId + '">' + IMPL[curId][0]() + "</div>" +
      '<div id="calcOut" aria-live="polite">' + IMPL[curId][1]() + "</div>" +
      '<button class="big ghost" data-act="clear">入力を消す</button>' +
      '<p class="note">入力した値はこの端末にも保存しない（アプリを閉じると消える）。患者の氏名やIDは入れない。結果は目安であり、投与量などは添付文書・原典で確認する。</p>';
    if (curId === "obes") obesRefresh();
    root.querySelector("#calcMain").scrollTop = 0;
  }
  /* 入力欄の組み直し（スクロール位置と、入力中の欄を保つ） */
  function reform() {
    var m = root.querySelector("#calcMain"), st = m.scrollTop;
    root.querySelector(".cform").innerHTML = IMPL[curId][0](); refresh(); m.scrollTop = st;
  }
  function refresh() { if (curId === "obes") { obesRefresh(); return; } var o = root.querySelector("#calcOut"); if (o) o.innerHTML = IMPL[curId][1](); }
  function init(el) {
    root = el;
    el.addEventListener("input", function (e) {
      var k = e.target.dataset.k, r = e.target.dataset.r;
      if (k) { V[k] = e.target.value; refresh(); }
      if (r) { REF[r] = e.target.value; saveRef(); refresh(); }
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
        if (v.dataset.v === "lha" || (v.dataset.v === "sex" && curId === "obes")) { reform(); return; }   // 入力欄が変わるものは組み直す
        Array.prototype.forEach.call(v.parentNode.children, function (b) { b.classList.toggle("on", b === v); });
        refresh(); return;
      }
      var g = e.target.closest("[data-go]");
      if (g) {   // まとめから、その欄へ移る（閉じていれば開く）
        var sec = root.querySelector('[data-sec="' + g.dataset.go + '"]');
        if (sec) { if (sec.tagName === "DETAILS") { sec.open = true; OPEN[g.dataset.go] = true; } (g.dataset.go === "hd" ? root.querySelector(".obsec") : sec).scrollIntoView({ block: "start", behavior: "smooth" }); }
        return;
      }
      var a = e.target.closest("[data-act]");
      if (a && a.dataset.act === "clear") { V = {}; render(); }
    });
    el.addEventListener("toggle", function (e) { var d = e.target.dataset && e.target.dataset.sec; if (d) OPEN[d] = e.target.open; }, true);   // 折りたたみの開閉を覚える（組み直しても保つ）
    el.addEventListener("keydown", function (e) {     // Enterで次の入力欄へ（片手で続けて入れられるように）
      if (e.key !== "Enter" || !(e.target.dataset.k || e.target.dataset.r)) return;
      var ins = Array.prototype.slice.call(el.querySelectorAll("input[data-k],input[data-r]")), i = ins.indexOf(e.target);
      e.preventDefault();
      if (i >= 0 && i < ins.length - 1) ins[i + 1].focus(); else e.target.blur();
    });
  }

  var CALC = window.CALC = { F: F, gfrCat: gfrCat, TOOLS: TOOLS, init: init, render: render, cur: function () { return curId; }, onTool: null,
    _set: function (o) { V = o; }, _ref: function (o) { REF = o; }, _out: function (id) { return IMPL[ALIAS[id] || id][1](); }, _ob: obesOne };   // _set/_out は検算用
})();
