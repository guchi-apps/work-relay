#!/usr/bin/env node
// サーバー（TypeScript）とiOSアプリ（Swift）で揃えておく値・判定が食い違っていないかを照合する。
// Xcodeの無い環境（subpc・CI）でも動く。`pnpm test` の `src/lib/native-auth/ios-consistency.test.ts`
// が同じ関数を使う。単独でも `node ios/scripts/check-consistency.mjs` で実行できる。
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf-8");

/** 問題の一覧を返す（空なら整合している）。 */
export function checkConsistency() {
  const problems = [];
  const appConfig = read("ios/WorkRelay/AppConfig.swift");
  const nativeApp = read("src/lib/native-auth/native-app.ts");
  const webViewModel = read("ios/WorkRelay/WebViewModel.swift");
  const nativeAuth = read("ios/WorkRelay/NativeAuth.swift");
  const pbxproj = read("ios/WorkRelay.xcodeproj/project.pbxproj");

  const swiftScheme = appConfig.match(/authCallbackScheme = "([^"]+)"/)?.[1];
  const tsScheme = nativeApp.match(/NATIVE_SCHEME = "([^"]+)"/)?.[1];
  if (!swiftScheme || swiftScheme !== tsScheme) {
    problems.push(`戻り先スキームが一致しません: Swift=${swiftScheme} / TS=${tsScheme}`);
  }

  // 戻り先のホスト（auth-callback / google-connected）
  for (const host of ["auth-callback"]) {
    if (!nativeApp.includes(`://${host}`)) problems.push(`native-app.ts に ${host} がありません`);
    if (!webViewModel.includes(`"${host}"`)) problems.push(`WebViewModel.swift に ${host} がありません`);
  }

  // 横取りするパスは、Web側の入口と同じ
  for (const path of ["/auth/signin"]) {
    if (!appConfig.includes(`"${path}"`)) problems.push(`AppConfig.swift が ${path} を横取りしていません`);
  }
  // 引き継ぎの経路
  for (const path of ["auth/native/start", "/auth/native/consume"]) {
    if (!webViewModel.includes(path)) problems.push(`WebViewModel.swift が ${path} を使っていません`);
  }

  // 同一オリジン判定は、スキーム・ホスト・ポートまで見る（ワークリレー外はWebViewへ読み込まない）
  if (!/url\.scheme == baseURL\.scheme && url\.host == baseURL\.host && url\.port == baseURL\.port/.test(appConfig)) {
    problems.push("AppConfig.isAppURL がスキーム・ホスト・ポートの一致を見ていません");
  }
  if (!/openExternally\(url\)\s*\n\s*return \.cancel/.test(webViewModel)) {
    problems.push("WebViewModel.swift が外部URLをSafariで開いて .cancel していません");
  }

  // 認証シートは毎回エフェメラル（Safariの既存セッションに触れない）
  if (!nativeAuth.includes("prefersEphemeralWebBrowserSession = true")) {
    problems.push("認証シートがエフェメラルではありません");
  }

  // Bundle ID・表示名
  if (!pbxproj.includes("PRODUCT_BUNDLE_IDENTIFIER = com.gucchii.workrelay;")) problems.push("Bundle ID が com.gucchii.workrelay ではありません");
  if (!pbxproj.includes("INFOPLIST_KEY_CFBundleDisplayName = workRelay;")) problems.push("表示名が workRelay ではありません");

  // iPadでも全画面で出す（#634）。iPhone専用に戻ると、iPadでは小さな窓の互換表示になる。
  // 分割表示に対応するアプリは、iPadの4方向が揃っていないと配信の検査で弾かれる
  if ((pbxproj.match(/TARGETED_DEVICE_FAMILY = "1,2";/g)?.length ?? 0) !== 4) {
    problems.push("アプリと共有拡張の Debug/Release の TARGETED_DEVICE_FAMILY が \"1,2\"（iPhone・iPad）ではありません");
  }
  const ipadOrientations = [...pbxproj.matchAll(/UISupportedInterfaceOrientations_iPad = "([^"]+)"/g)].map((m) => m[1].split(" ").length);
  if (ipadOrientations.length !== 2 || ipadOrientations.some((count) => count !== 4)) {
    problems.push("Debug/Release の両方に、iPadの4方向の指定がありません");
  }

  // ウインドウは1つだけ（#639）。橋渡し（PhotoBridge・PushBridge）も共有の取り込みも1画面の前提で、
  // 複数開けると撮影・写真選択が別のウインドウに出る。Xcodeの生成指定はtrueにするので使わない
  if (!/<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\/>/.test(read("ios/WorkRelay-Info.plist")) || pbxproj.includes("UIApplicationSceneManifest_Generation")) {
    problems.push("iOSアプリが複数ウインドウを開ける設定になっています（UIApplicationSupportsMultipleScenes は false）");
  }

  // 戻り先スキームをOSへ登録する（CFBundleURLTypes）。生成Info.plistに部分plistを足す形で、Debug/Releaseの両方が指す。
  // 登録が無いと workrelay://auth-callback がアプリへ戻らず、Googleログインを完了できない
  const infoPlist = read("ios/WorkRelay-Info.plist");
  const urlSchemes = infoPlist.match(/<key>CFBundleURLSchemes<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] ?? "";
  if (!swiftScheme || !urlSchemes.includes(`<string>${swiftScheme}</string>`)) {
    problems.push(`WorkRelay-Info.plist の CFBundleURLSchemes に ${swiftScheme} がありません`);
  }
  // 画面の「写真を撮る」はCameraSession.swift（標準カメラの連続撮影）か<input type="file" capture>で、どちらもカメラを起動する。
  // NSCameraUsageDescription が無いとiOSはその場でアプリを強制終了する（#326）
  if (!/<key>NSCameraUsageDescription<\/key>\s*<string>[^<]+<\/string>/.test(infoPlist)) {
    problems.push("WorkRelay-Info.plist に NSCameraUsageDescription がありません（カメラ起動でクラッシュする）");
  }
  // 標準カメラの連続撮影（#633）の目印と受け口。名前が食い違うと、新しいビルドでも黙って1枚ずつになる・撮影が始まらない
  const cameraMarker = webViewModel.match(/window\.(\w+) = true;/)?.[1];
  if (!cameraMarker || !read("src/lib/native-photos.ts").includes(`.${cameraMarker} === true`)) {
    problems.push(`連続撮影の目印が Swift と TS で一致しません: Swift=${cameraMarker}`);
  }
  // 送信した写真の削除（#603）。利用目的が無いと、許可を求めた瞬間にアプリが強制終了する
  if (!/<key>NSPhotoLibraryUsageDescription<\/key>\s*<string>[^<]+<\/string>/.test(infoPlist)) {
    problems.push("WorkRelay-Info.plist に NSPhotoLibraryUsageDescription がありません（写真の削除でクラッシュする）");
  }
  if (!read("ios/WorkRelay/PhotoBridge.swift").includes('case "capture":') || !read("src/lib/native-photos.ts").includes('action: "capture"')) {
    problems.push("連続撮影の受け口（capture）が Swift と TS で揃っていません");
  }
  const photosName = read("ios/WorkRelay/PhotoBridge.swift").match(/messageName = "([^"]+)"/)?.[1];
  if (!photosName || !read("src/lib/native-photos.ts").includes(`messageHandlers?.${photosName}`)) {
    problems.push(`写真の橋渡しの名前が Swift と TS で一致しません: Swift=${photosName}`);
  }
  const plistRefs = pbxproj.match(/INFOPLIST_FILE = "?WorkRelay-Info\.plist"?;/g)?.length ?? 0;
  // 共有拡張（INFOPLIST_FILE = WorkRelayShare-Info.plist）ぶんの2設定は別に数える
  const shareRefs = pbxproj.match(/INFOPLIST_FILE = "?WorkRelayShare-Info\.plist"?;/g)?.length ?? 0;
  const configCount = (pbxproj.match(/GENERATE_INFOPLIST_FILE = YES;/g)?.length ?? 0) - shareRefs;
  if (plistRefs !== configCount || configCount < 2 || shareRefs !== 2) {
    problems.push("Debug/Release の両方が INFOPLIST_FILE = WorkRelay-Info.plist を指していません");
  }

  // 版番号（MARKETING_VERSION）が package.json の version と揃っている（sync-version.mjs で揃える）。
  // npm version は package.json の version スクリプトが sync-version.mjs まで実行するが、手で編集した場合や
  // --ignore-scripts を付けた場合はずれうる。pnpm test（CI）では見ず、IOS_CHECK_VERSION=1 を付けたときだけ見る
  // （TestFlight配布はアーカイブ時に version を MARKETING_VERSION へ注入するので、ずれていても影響しない）
  const { version } = JSON.parse(read("package.json"));
  for (const m of process.env.IOS_CHECK_VERSION === "1" ? pbxproj.matchAll(/MARKETING_VERSION = ([^;]+);/g) : []) {
    if (m[1] !== version) problems.push(`MARKETING_VERSION(${m[1]}) が package.json の version(${version}) と違います。node ios/scripts/sync-version.mjs を実行してください`);
  }

  // 共有拡張（#318）。拡張とアプリが同じApp Groupを持ち、上限がサーバー（share-inbox.ts）と揃っている。
  // App Groupが食い違うと、拡張が保存した内容をアプリが読めず、共有が黙って消えたように見える
  const shareStore = read("ios/Shared/ShareStore.swift");
  const shareInbox = read("src/lib/share-inbox.ts");
  const group = shareStore.match(/appGroup = "([^"]+)"/)?.[1];
  for (const file of ["ios/WorkRelay.entitlements", "ios/WorkRelayShare.entitlements"]) {
    const entitlements = read(file);
    if (!group || !entitlements.includes(`<string>${group}</string>`)) problems.push(`${file} に App Group ${group} がありません`);
  }
  if ((pbxproj.match(/CODE_SIGN_ENTITLEMENTS = /g)?.length ?? 0) < 4) {
    problems.push("アプリと共有拡張の Debug/Release の両方が CODE_SIGN_ENTITLEMENTS を指していません");
  }
  if (!pbxproj.includes("PRODUCT_BUNDLE_IDENTIFIER = com.gucchii.workrelay.ShareExtension;")) {
    problems.push("共有拡張の Bundle ID が com.gucchii.workrelay.ShareExtension ではありません");
  }
  if (!read("ios/WorkRelayShare-Info.plist").includes("com.apple.share-services")) {
    problems.push("WorkRelayShare-Info.plist が共有拡張（com.apple.share-services）になっていません");
  }
  // アプリを開く相手はセレクタの有無で探さない。手前の UIScene にも同名のメソッドがあり、型の違う引数で拡張が落ちる（#617）
  const shareController = read("ios/WorkRelayShare/ShareViewController.swift").replace(/\/\/.*$/gm, "");
  if (!shareController.includes("as? UIApplication") || /openURL:options:/.test(shareController)) {
    problems.push("ShareViewController.swift が UIApplication を型で探してアプリを開いていません（共有拡張が落ちる）");
  }
  const swiftFiles = Number(shareStore.match(/maxFiles = (\d+)/)?.[1]);
  const tsFiles = Number(shareInbox.match(/SHARE_INBOX_MAX_FILES = (\d+)/)?.[1]);
  if (!swiftFiles || swiftFiles !== tsFiles) problems.push(`共有できる写真の枚数が一致しません: Swift=${swiftFiles} / TS=${tsFiles}`);
  const swiftBytes = shareStore.match(/maxTotalBytes = ([\d* ]+)/)?.[1]?.trim();
  const tsBytes = shareInbox.match(/SHARE_INBOX_MAX_TOTAL_BYTES = ([\d* ]+);/)?.[1]?.trim();
  if (!swiftBytes || swiftBytes !== tsBytes) problems.push(`共有できる写真の合計サイズが一致しません: Swift=${swiftBytes} / TS=${tsBytes}`);
  // アプリは受け口をセッションで呼ぶ（ショートカット用トークンを使わない）
  const importer = read("ios/WorkRelay/ShareImporter.swift");
  if (!importer.includes("api/share/inbox")) problems.push("ShareImporter.swift が /api/share/inbox を呼んでいません");
  if (/Authorization|SHARE_SHORTCUT_TOKEN/.test(importer.replace(/\/\/.*$/gm, ""))) {
    problems.push("ShareImporter.swift が Authorization / SHARE_SHORTCUT_TOKEN を使っています（セッション認証にする）");
  }

  // SWIFT_UPCOMING_FEATURE_MEMBER_IMPORT_VISIBILITY = YES のため、@Published / ObservableObject を使う
  // ファイルは import Combine が要る（SwiftUI経由では見えない）。無いとアーカイブで
  // 「missing import of defining module 'Combine'」になり、Xcodeの無いsubpc・CIでは気付けない（#361）
  const swiftSources = readdirSync(join(root, "ios"), { recursive: true })
    .filter((path) => path.endsWith(".swift"))
    .map((path) => join("ios", path));
  for (const file of swiftSources) {
    const source = read(file);
    if (/@Published|ObservableObject/.test(source) && !/^import Combine$/m.test(source)) {
      problems.push(`${file} が @Published / ObservableObject を使っているのに import Combine がありません`);
    }
  }

  // プッシュ通知（#538）。entitlementが無いと端末トークンが取れず、通知が黙って届かない。
  // 配布の書き出しでは値が production に置き換わるので、ファイルは development のまま
  if (!/<key>aps-environment<\/key>\s*<string>development<\/string>/.test(read("ios/WorkRelay.entitlements"))) {
    problems.push("WorkRelay.entitlements に aps-environment がありません");
  }
  const topic = read("src/lib/apns-rules.ts").match(/APNS_TOPIC = "([^"]+)"/)?.[1];
  if (!topic || !pbxproj.includes(`PRODUCT_BUNDLE_IDENTIFIER = ${topic};`)) {
    problems.push(`APNs の宛先（${topic}）がアプリの Bundle ID と一致しません`);
  }
  const pushName = read("ios/WorkRelay/PushBridge.swift").match(/messageName = "([^"]+)"/)?.[1];
  if (!pushName || !read("src/lib/native-push.ts").includes(`messageHandlers?.${pushName}`)) {
    problems.push(`通知の橋渡しの名前が Swift と TS で一致しません: Swift=${pushName}`);
  }

  // ステータスバーの帯（HeaderBand）は、Webのヘッダーの背景（--paper）とライト・ダークの両方で同じ色にする。
  // ダーク側が無いと、端末がダーク表示のとき画面上部だけが白く残る（#550）
  const css = read("src/app/globals.css");
  const paper = {
    light: css.match(/:root\{[^}]*?--paper:(#[0-9a-fA-F]{6})/)?.[1],
    dark: css.match(/@media\(prefers-color-scheme:dark\)\{\s*:root\{[^}]*?--paper:(#[0-9a-fA-F]{6})/)?.[1],
  };
  const { colors } = JSON.parse(read("ios/WorkRelay/Assets.xcassets/HeaderBand.colorset/Contents.json"));
  for (const mode of ["light", "dark"]) {
    const entry = colors.find((c) => (c.appearances?.[0]?.value ?? "light") === mode);
    const { red, green, blue } = entry?.color.components ?? {};
    const band = entry && `#${[red, green, blue].map((v) => v.replace("0x", "")).join("")}`;
    if (!band || band.toLowerCase() !== paper[mode]?.toLowerCase()) {
      problems.push(`HeaderBand の${mode}の色が globals.css の --paper と一致しません: iOS=${band} / CSS=${paper[mode]}`);
    }
  }

  // 開発用のURLをコミットしていない
  if (!/baseURL = URL\(string: "https:\/\/research-desk\.gucchii\.com\/"\)!/.test(appConfig)) {
    problems.push("AppConfig.baseURL が本番URLではありません（開発用のまま？）");
  }

  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkConsistency();
  if (problems.length > 0) {
    for (const problem of problems) console.error(`✖ ${problem}`);
    process.exit(1);
  }
  console.log("iOSアプリとサーバーの整合: OK");
}
