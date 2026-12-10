import assert from "node:assert/strict";
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import {
  buildApnsBody,
  buildNewArticlesMessage,
  classifyApnsResponse,
  createApnsJwt,
  parseDeviceBody,
  readApnsKey,
} from "./apns-rules.ts";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim();

test("鍵はbase64の1行・PEM・改行を\\nにしたPEMのどれでも読める", () => {
  assert.equal(readApnsKey(Buffer.from(pem).toString("base64")), pem);
  assert.equal(readApnsKey(pem), pem);
  assert.equal(readApnsKey(pem.replace(/\n/g, "\\n")), pem);
  assert.equal(readApnsKey(""), null);
  assert.equal(readApnsKey("not-a-key"), null);
});

test("JWTはES256で署名し、鍵IDとチームIDを持つ", () => {
  const jwt = createApnsJwt({ keyPem: pem, keyId: "KEY", teamId: "TEAM" }, 1000);
  const [header, claims, signature] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "ES256", kid: "KEY" });
  assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url").toString()), { iss: "TEAM", iat: 1000 });
  const verified = createVerify("SHA256")
    .update(`${header}.${claims}`)
    .verify({ key: createPublicKey(pem), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  assert.equal(verified, true);
});

test("端末の登録は16進のトークンと環境が揃ったものだけ受ける", () => {
  const token = "AB".repeat(32);
  assert.deepEqual(parseDeviceBody({ token, environment: "sandbox" }), { token: token.toLowerCase(), environment: "sandbox" });
  assert.equal(parseDeviceBody({ token, environment: "staging" }), null);
  assert.equal(parseDeviceBody({ token: "../x".repeat(20), environment: "production" }), null);
  assert.equal(parseDeviceBody(null), null);
});

test("収集の通知は新着件数と未判定件数を出し、バッジに未判定件数を入れる", () => {
  const message = buildNewArticlesMessage(3, 12, "/dashboard?triage=pending");
  assert.equal(message.body, "新着3件を収集しました。未判定は12件です。");
  const payload = JSON.parse(buildApnsBody(message));
  assert.equal(payload.aps.badge, 12);
  assert.equal(payload.url, "/dashboard?triage=pending");
  assert.equal(buildNewArticlesMessage(1, 0, "/").body, "新着1件を収集しました。");
});

test("登録を消すのは410かUnregisteredのときだけ", () => {
  assert.equal(classifyApnsResponse(200, null), "sent");
  assert.equal(classifyApnsResponse(410, "Unregistered"), "gone");
  assert.equal(classifyApnsResponse(400, "BadDeviceToken"), "failed");
  assert.equal(classifyApnsResponse(null, null), "failed");
});
