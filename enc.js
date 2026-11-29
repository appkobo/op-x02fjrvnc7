#!/usr/bin/env node
/* 管理者のみのシートを暗号化する。合言葉は要らない（公開鍵だけで暗号化できる）。
   使い方: node enc.js <keys.json> <入力> <出力>
           node enc.js --check <登録用コード または keys.json>   … コードの形を確かめ、keys.json の中身を標準出力に出す
   形式: "OPA1"｜包んだ鍵の長さ(2バイト)｜包んだ鍵(RSA-OAEP SHA-256)｜IV(12)｜本文(AES-256-GCM)｜認証タグ(16) */
const crypto = require("crypto"), fs = require("fs");

function pubKey(k) { return crypto.createPublicKey({ key: Buffer.from(k.pub, "base64"), format: "der", type: "spki" }); }

if (process.argv[2] === "--check") {
  let src = process.argv[3];
  if (fs.existsSync(src)) src = fs.readFileSync(src, "utf8");
  src = src.trim();
  const k = src.startsWith("OPKEY1.") ? JSON.parse(Buffer.from(src.slice(7), "base64").toString("utf8")) : JSON.parse(src);
  const pk = pubKey(k);
  const ok = pk.asymmetricKeyType === "rsa" && pk.asymmetricKeyDetails.modulusLength >= 2048 && k.iter >= 300000 &&
    Buffer.from(k.salt, "base64").length === 16 && Buffer.from(k.iv, "base64").length === 12 && Buffer.from(k.priv, "base64").length > 1000;
  if (!ok) { console.error("登録用コードの形が正しくない"); process.exit(1); }
  const kid = crypto.createHash("sha256").update(Buffer.from(k.pub, "base64")).digest("hex").slice(0, 12);
  process.stdout.write(JSON.stringify({ kid, pub: k.pub, salt: k.salt, iter: k.iter, iv: k.iv, priv: k.priv }, null, 1) + "\n");
} else {
  const [kp, inp, out] = process.argv.slice(2);
  const k = JSON.parse(fs.readFileSync(kp, "utf8"));
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(fs.readFileSync(inp)), c.final(), c.getAuthTag()]);
  const wrapped = crypto.publicEncrypt({ key: pubKey(k), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
  const len = Buffer.alloc(2); len.writeUInt16BE(wrapped.length);
  fs.writeFileSync(out, Buffer.concat([Buffer.from("OPA1"), len, wrapped, iv, body]));
}
