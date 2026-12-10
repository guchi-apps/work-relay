/**
 * iOSアプリへのプッシュ通知（APNs、#538）のうち、DB・通信に触れない判定だけを置く。
 * `pnpm test`（`node --test`）から読めるよう、Prismaをimportしない。
 */
import { createPrivateKey, createSign } from "node:crypto";

/** `apns-topic`。アプリのBundle ID（`ios/scripts/check-consistency.mjs` がXcodeの設定と照合する） */
export const APNS_TOPIC = "com.gucchii.workrelay";

/** Xcodeから入れたビルドはsandbox、TestFlightはproductionのトークンになる */
export type ApnsEnvironment = "production" | "sandbox";

export interface ApnsDeviceInput {
  token: string;
  environment: ApnsEnvironment;
}

export interface ApnsConfig {
  keyPem: string;
  keyId: string;
  teamId: string;
}

export interface ApnsMessage {
  title: string;
  body: string;
  /** タップで開くアプリ内のパス */
  url: string;
  /** 同じ値の通知は端末側で1件に置き換わる（`apns-collapse-id`、64バイトまで） */
  tag: string;
  /** アイコンバッジの数（未判定の件数）。0でバッジが消える */
  badge: number;
}

// 端末トークンは16進文字列。長さはAppleが固定していないので幅を持たせる。送信先のパスに入るため文字は絞る
const DEVICE_TOKEN_PATTERN = /^[0-9a-f]{32,200}$/;

export function parseDeviceToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.toLowerCase();
  return DEVICE_TOKEN_PATTERN.test(token) ? token : null;
}

export function parseDeviceBody(body: unknown): ApnsDeviceInput | null {
  if (typeof body !== "object" || body === null) return null;
  const input = body as { token?: unknown; environment?: unknown };
  const token = parseDeviceToken(input.token);
  if (!token) return null;
  if (input.environment !== "production" && input.environment !== "sandbox") return null;
  return { token, environment: input.environment };
}

/**
 * `.p8`の鍵を読む。共用の1Password項目はbase64の1行だが、PEMのまま（改行を`\n`の2文字にした形を含む）
 * でも受ける。どちらでもなければnull
 */
export function readApnsKey(raw: string): string | null {
  const value = raw.trim().replace(/\\n/g, "\n");
  if (!value) return null;
  const pem = value.includes("-----BEGIN") ? value : Buffer.from(value, "base64").toString("utf8").trim();
  try {
    createPrivateKey(pem);
    return pem;
  } catch {
    return null;
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/** ES256のJWT。署名はJWS形式（r||s） */
export function createApnsJwt(config: ApnsConfig, issuedAtSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId }));
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat: issuedAtSeconds }));
  const signingInput = `${header}.${claims}`;
  const signature = createSign("SHA256")
    .update(signingInput)
    .sign({ key: createPrivateKey(config.keyPem), dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(signature)}`;
}

export function buildApnsBody(message: ApnsMessage): string {
  return JSON.stringify({
    aps: {
      alert: { title: message.title, body: message.body },
      sound: "default",
      badge: message.badge,
      "thread-id": message.tag,
    },
    url: message.url,
  });
}

export function buildNewArticlesMessage(insertedCount: number, pendingCount: number, url: string): ApnsMessage {
  const pending = pendingCount > 0 ? `未判定は${pendingCount}件です。` : "";
  return {
    title: "新着記事があります",
    body: `新着${insertedCount}件を収集しました。${pending}`,
    url,
    // 同じ朝に収集の経路が2つ走っても、通知は新しいもの1件になる
    tag: "research-desk-new-articles",
    badge: pendingCount,
  };
}

export type ApnsOutcome = "sent" | "gone" | "failed";

/**
 * 登録を消してよいのは410と`Unregistered`だけ。`BadDeviceToken`は環境（sandbox／production）の
 * 取り違えでも返るため、消すと正しい端末を失う
 */
export function classifyApnsResponse(status: number | null, reason: string | null): ApnsOutcome {
  if (status === 200) return "sent";
  if (status === 410 || reason === "Unregistered") return "gone";
  return "failed";
}
