/* one-pagerビューア：管理者のみのシートを開くための暗号まわり（ブラウザ標準の Web Crypto だけを使う）
   しくみ：シートは1つずつ使い捨ての鍵（AES-256-GCM）で暗号化し、その鍵を公開鍵（RSA-OAEP 2048）で包んで置く。
   開くための秘密鍵は、合言葉から作った鍵（PBKDF2-SHA256）で暗号化して置く。合言葉そのものはどこにも置かない。 */
(function (root) {
  "use strict";
  var subtle = root.crypto && root.crypto.subtle;
  var ITER = 600000, MAGIC = [79, 80, 65, 49];   // "OPA1"

  function b64(buf) {
    var a = new Uint8Array(buf), s = "";
    for (var i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) {
    var b = atob(s), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  function norm(pass) { return String(pass).normalize("NFKC").trim(); }
  function kdf(pass, salt, iter) {
    return subtle.importKey("raw", new TextEncoder().encode(norm(pass)), "PBKDF2", false, ["deriveKey"]).then(function (k) {
      return subtle.deriveKey({ name: "PBKDF2", salt: salt, iterations: iter, hash: "SHA-256" }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }

  /* 合言葉から鍵の組を新しく作り、登録用のコード（公開してよい部分だけ）を返す */
  function setup(pass) {
    var salt = root.crypto.getRandomValues(new Uint8Array(16)), iv = root.crypto.getRandomValues(new Uint8Array(12));
    return subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]).then(function (kp) {
      return Promise.all([subtle.exportKey("spki", kp.publicKey), subtle.exportKey("pkcs8", kp.privateKey), kdf(pass, salt, ITER)]);
    }).then(function (r) {
      return subtle.encrypt({ name: "AES-GCM", iv: iv }, r[2], r[1]).then(function (priv) {
        var o = { pub: b64(r[0]), salt: b64(salt), iter: ITER, iv: b64(iv), priv: b64(priv) };
        return "OPKEY1." + b64(new TextEncoder().encode(JSON.stringify(o)));
      });
    });
  }

  /* 合言葉で秘密鍵を取り出す（取り出した鍵は外に書き出せない形にする）。合言葉が違うと失敗する */
  function unlock(pass, kj) {
    return kdf(pass, unb64(kj.salt), kj.iter).then(function (k) {
      return subtle.decrypt({ name: "AES-GCM", iv: unb64(kj.iv) }, k, unb64(kj.priv));
    }).then(function (pk) {
      return subtle.importKey("pkcs8", pk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    });
  }

  /* 暗号化されたファイル（OPA1｜包んだ鍵の長さ2バイト｜包んだ鍵｜IV12バイト｜本文＋認証タグ）を開く */
  function open(priv, buf) {
    var a = new Uint8Array(buf);
    for (var i = 0; i < 4; i++) if (a[i] !== MAGIC[i]) return Promise.reject(new Error("形式が違う"));
    var n = (a[4] << 8) | a[5], wrapped = a.subarray(6, 6 + n), iv = a.subarray(6 + n, 18 + n), body = a.subarray(18 + n);
    return subtle.decrypt({ name: "RSA-OAEP" }, priv, wrapped).then(function (raw) {
      return subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    }).then(function (k) { return subtle.decrypt({ name: "AES-GCM", iv: iv }, k, body); });
  }

  var api = { ok: !!subtle, setup: setup, unlock: unlock, open: open };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.OPADM = api;
})(typeof self !== "undefined" ? self : globalThis);
