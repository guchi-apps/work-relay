/**
 * iOSアプリ（#317）へのプッシュ通知（#538）。iOSアプリはWKWebViewなのでWeb Push（`push-notice.ts`）が
 * 動かず、端末トークンへAPNsで直接送る。依存は足さず、Node標準の`http2`・`crypto`を使う。
 * `APNS_KEY_P8`・`APNS_KEY_ID`・`APNS_TEAM_ID`が揃っていないときは機能ごと無効。
 */
import http2 from "node:http2";
import { prisma } from "@/lib/db";
import {
  APNS_TOPIC,
  buildApnsBody,
  classifyApnsResponse,
  createApnsJwt,
  readApnsKey,
  type ApnsConfig,
  type ApnsDeviceInput,
  type ApnsEnvironment,
  type ApnsMessage,
  type ApnsOutcome,
} from "@/lib/apns-rules";

function readConfig(): ApnsConfig | null {
  const rawKey = (process.env.APNS_KEY_P8 ?? "").trim();
  const keyId = (process.env.APNS_KEY_ID ?? "").trim();
  const teamId = (process.env.APNS_TEAM_ID ?? "").trim();
  if (!rawKey || !keyId || !teamId) return null;
  const keyPem = readApnsKey(rawKey);
  if (!keyPem) {
    console.error("APNS_KEY_P8を秘密鍵として読めません");
    return null;
  }
  return { keyPem, keyId, teamId };
}

export function isApnsConfigured(): boolean {
  return readConfig() !== null;
}

export async function saveApnsDevice({ token, environment }: ApnsDeviceInput): Promise<void> {
  await prisma.apnsDevice.upsert({ where: { token }, create: { token, environment }, update: { environment } });
}

export async function deleteApnsDevice(token: string): Promise<void> {
  await prisma.apnsDevice.deleteMany({ where: { token } });
}

// Appleは同じJWTを20分〜1時間のあいだ使い回すことを求める（作り直しすぎると拒否される）
const JWT_TTL_SECONDS = 50 * 60;
let cachedJwt: { token: string; cacheKey: string; issuedAt: number } | null = null;

function providerToken(config: ApnsConfig): string {
  const now = Math.floor(Date.now() / 1000);
  const cacheKey = `${config.teamId}:${config.keyId}`;
  if (cachedJwt && cachedJwt.cacheKey === cacheKey && now - cachedJwt.issuedAt < JWT_TTL_SECONDS) return cachedJwt.token;
  const token = createApnsJwt(config, now);
  cachedJwt = { token, cacheKey, issuedAt: now };
  return token;
}

const HOSTS: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

type DeviceResult = { token: string; outcome: ApnsOutcome; status: number | null; reason: string | null };

function sendOne(client: http2.ClientHttp2Session, deviceToken: string, jwt: string, message: ApnsMessage, body: string): Promise<DeviceResult> {
  return new Promise((resolve) => {
    let status: number | null = null;
    let responseBody = "";
    const finish = (reason: string | null) =>
      resolve({ token: deviceToken, outcome: classifyApnsResponse(status, reason), status, reason });
    try {
      const request = client.request({
        ":method": "POST",
        ":path": `/3/device/${deviceToken}`,
        authorization: `bearer ${jwt}`,
        "apns-topic": APNS_TOPIC,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-collapse-id": message.tag,
        // 端末が圏外でも、翌朝までは届ける（Web PushのTTLと同じ）
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 60 * 60 * 12),
      });
      request.setTimeout(10_000, () => request.close(http2.constants.NGHTTP2_CANCEL));
      request.setEncoding("utf8");
      request.on("response", (headers) => {
        status = Number(headers[":status"]) || null;
      });
      request.on("data", (chunk: string) => {
        responseBody += chunk;
      });
      request.on("error", () => finish("request_error"));
      request.on("close", () => {
        let reason: string | null = null;
        try {
          reason = (JSON.parse(responseBody) as { reason?: string }).reason ?? null;
        } catch {
          // 成功時の本文は空
        }
        finish(reason);
      });
      request.end(body);
    } catch {
      finish("connect_error");
    }
  });
}

export interface ApnsSendResult {
  sent: number;
  removed: number;
  failed: number;
}

/** 登録済みの全端末へ送る。失効した端末は消し、それ以外の失敗は残して`failed`に数える */
export async function sendApnsToAll(message: ApnsMessage): Promise<ApnsSendResult> {
  const result: ApnsSendResult = { sent: 0, removed: 0, failed: 0 };
  const config = readConfig();
  if (!config) return result;

  const devices = await prisma.apnsDevice.findMany();
  if (devices.length === 0) return result;
  const jwt = providerToken(config);
  const body = buildApnsBody(message);

  for (const environment of Object.keys(HOSTS) as ApnsEnvironment[]) {
    const targets = devices.filter((device) => device.environment === environment);
    if (targets.length === 0) continue;
    const client = http2.connect(HOSTS[environment]);
    // 接続の失敗は各リクエストのerrorで数える。ここで受けないとプロセスが落ちる
    client.on("error", () => {});
    try {
      const outcomes = await Promise.all(targets.map((device) => sendOne(client, device.token, jwt, message, body)));
      for (const { token, outcome, status, reason } of outcomes) {
        if (outcome === "sent") result.sent += 1;
        else if (outcome === "gone") {
          await deleteApnsDevice(token);
          result.removed += 1;
        } else {
          // 端末トークンはログへ出さない
          console.error(`APNsの送信に失敗しました（HTTP ${status ?? "unknown"} ${reason ?? ""}）`);
          result.failed += 1;
        }
      }
    } finally {
      client.close();
    }
  }
  return result;
}
