import test from "node:test";
import assert from "node:assert/strict";
import { pickApiCreatedDevCertificates } from "./asc-api.mjs";

const cert = (id, certificateType, displayName, name) => ({ id, attributes: { certificateType, displayName, name } });

test("displayName が Created via API の Development 証明書を選ぶ（name は接頭辞つき）", () => {
  const certs = [
    cert("1", "DEVELOPMENT", "Created via API", "Apple Development: Created via API"),
    cert("2", "IOS_DEVELOPMENT", "Created via API", "Apple Development: Created via API"),
  ];
  assert.deepEqual(pickApiCreatedDevCertificates(certs).map((c) => c.id), ["1", "2"]);
});

test("Xcode が作った証明書・Distribution 証明書は選ばない", () => {
  const certs = [
    cert("1", "DEVELOPMENT", "Taro Yamada", "Apple Development: Taro Yamada (ABC123)"),
    cert("2", "DISTRIBUTION", "Created via API", "Apple Distribution: Created via API"),
  ];
  assert.deepEqual(pickApiCreatedDevCertificates(certs), []);
});

test("displayName が無いときは接頭辞つきの name で判定する", () => {
  const certs = [cert("1", "DEVELOPMENT", undefined, "Apple Development: Created via API")];
  assert.equal(pickApiCreatedDevCertificates(certs).length, 1);
});

import { X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { missingTargetsWarning, selectCertificatesToRevoke, serialsFromPem } from "./asc-api.mjs";

function makeCert(daysAgo, serial) {
  const dir = mkdtempSync(join(tmpdir(), "cert-"));
  const key = join(dir, "k.pem");
  const crt = join(dir, "c.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt,
    "-subj", "/CN=test", "-days", "30", "-set_serial", String(serial)], { stdio: "ignore" });
  const pem = readFileSync(crt, "utf8");
  return { pem, der: new X509Certificate(pem).raw.toString("base64") };
}

const withContent = (id, der) => ({
  id,
  attributes: { certificateType: "DEVELOPMENT", displayName: "Created via API", certificateContent: der },
});

test("minAge: 発行から指定分たっていないものは対象外（validFromはほぼ現在）", () => {
  const a = makeCert(0, 1001);
  const certs = [withContent("a", a.der)];
  assert.equal(selectCertificatesToRevoke(certs, { minAgeMinutes: 120 }).length, 0);
  const later = Date.now() + 121 * 60_000;
  assert.equal(selectCertificatesToRevoke(certs, { minAgeMinutes: 120, now: later }).length, 1);
});

test("keychain-pem: PEMのシリアルに一致するものだけ対象", () => {
  const a = makeCert(0, 2002);
  const b = makeCert(0, 3003);
  const certs = [withContent("a", a.der), withContent("b", b.der)];
  const serials = serialsFromPem(a.pem);
  assert.deepEqual(selectCertificatesToRevoke(certs, { keychainSerials: serials }).map((c) => c.id), ["a"]);
});

test("keychain-pem が空なら何も失効させない", () => {
  const a = makeCert(0, 4004);
  assert.equal(selectCertificatesToRevoke([withContent("a", a.der)], { keychainSerials: serialsFromPem("") }).length, 0);
});

test("内容が読めない証明書は条件指定時に対象外、条件なしなら従来どおり", () => {
  const c = { id: "x", attributes: { certificateType: "DEVELOPMENT", displayName: "Created via API" } };
  assert.equal(selectCertificatesToRevoke([c], { minAgeMinutes: 1 }).length, 0);
  assert.equal(selectCertificatesToRevoke([c]).length, 1);
});

test("署名に成功したのに失効の対象が0件のときだけ警告する", () => {
  assert.match(missingTargetsWarning({ expectTargets: true, targetCount: 0 }), /^::warning::/);
  assert.equal(missingTargetsWarning({ expectTargets: true, targetCount: 1 }), null);
  assert.equal(missingTargetsWarning({ expectTargets: false, targetCount: 0 }), null);
});

test("警告の分数は、署名の前の掃除の --min-age-minutes と揃える（#527）", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ios-testflight.yml", import.meta.url), "utf8");
  const minutes = workflow.match(/--min-age-minutes (\d+)/)?.[1];
  assert.ok(minutes);
  assert.ok(missingTargetsWarning({ expectTargets: true, targetCount: 0 }).includes(`発行から${minutes}分以上`));
});
