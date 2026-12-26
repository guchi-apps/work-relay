# ワークリレー iOSアプリ

本番のワークリレー（`https://research-desk.gucchii.com/`）をiPhone・iPadのアプリとして開く、SwiftUI + WKWebView の薄い殻です（#317）。
**画面と機能はすべてWeb版が正本**で、ここには「Web版を開く・Googleログインを認証シートで往復させる・通信できないときに再試行させる・共有と通知を受ける・送り終えた写真を端末から削除する」ことしか書いていません。
Web/PWA・ショートカット・AndroidのWeb Share Targetはそのまま残ります。実装の方式は[docs/architecture.md](../docs/architecture.md)の「iOSアプリ」を参照。

| 項目 | 値 |
|---|---|
| 表示名 | workRelay |
| Bundle ID | `com.gucchii.workrelay`（既存アプリ: issuedeck・kurashio・morrow・yoteiflow・AIDEiosと重ならない） |
| 署名 | Automatic（Apple Developer Program のチーム `6AA3WFTR94`。他のiOSアプリと同じ） |
| 対応 | iOS 18以上。iPhoneは縦向き、iPadは全方向（分割表示対応。幅767px以下の窓ではスマホ向けの配置になる。アプリ自体のウインドウは1つだけ） |
| 認証シートの戻り先 | `workrelay://auth-callback`（Supabase・Googleの許可リダイレクトには**登録しない**。サーバーだけが返す） |
| 共有拡張 | `WorkRelayShare`（Bundle ID `com.gucchii.workrelay.ShareExtension`）。共有シートの「workRelay」から写真・URL・文章を渡す（#318） |
| App Group | `group.com.gucchii.workrelay`（アプリと共有拡張が取り込み待ちの内容を受け渡す。トークン・Cookieは置かない） |
| Associated Domains | 使わない |
| プッシュ通知 | APNs（`aps-environment`）。収集の通知と未判定件数のアイコンバッジ（#538。[docs/architecture.md](../docs/architecture.md)） |

## 更新が要る場所

| 変えたもの | Web/PWA | iOSアプリ |
|---|---|---|
| 画面・機能（`src/`） | mainへマージ → 自動デプロイ | 何もしなくてよい（次に開いたとき新しい画面が出る） |
| アプリの殻（`ios/WorkRelay`・`ios/WorkRelayShare`・`ios/Shared`・`ios/WorkRelay.xcodeproj`・`ios/WorkRelay-Info.plist`） | 影響なし | TestFlightへ新しいビルドを上げる |

**画面にカメラ・マイク・位置情報などを使う機能を足したら、`ios/WorkRelay-Info.plist`へ対応する利用目的
（`NSCameraUsageDescription`等）も足す**（#326）。`src/`だけの変更でもWKWebViewはOSの権限を使うため、
キーが無いとiOSはその操作の瞬間にアプリを強制終了する（PWA・Safariでは起きないので気付きにくい）。
カメラのキーは`ios/scripts/check-consistency.mjs`（`pnpm test`）が照合する。

**ステータスバーの帯の色（`Assets.xcassets/HeaderBand.colorset`）はアプリ側が持つ**（#550）。Webのヘッダーの背景
（`src/app/globals.css`の`--paper`）をライト・ダークのどちらか変えたら、同じ値へ直してTestFlightのビルドを上げる。
食い違いは同じ照合が落とす。

## 手作業（人の認証・判断が要るもの）

実装とは別に、次は本人が行います（初回だけ）。

- [ ] [App Store Connect](https://appstoreconnect.apple.com/) → マイApp →「+」→ 新規App：iOS・名前「workRelay」・言語 日本語・Bundle ID `com.gucchii.workrelay`・SKU 例 `workrelay`（Bundle IDが一覧に無ければ先に Developer サイトで Identifiers に登録）
- [ ] TestFlight →「内部テスト」にグループを作り、自分を追加。暗号化の質問は「いいえ（標準の暗号化のみ）」
- [ ] GitHubのsecret`ASC_KEY_ID`・`ASC_ISSUER_ID`・`ASC_KEY_P8`が入っている（`scripts/sync-github-secrets.sh --only ASC_KEY_ID,ASC_ISSUER_ID,ASC_KEY_P8`。下の「TestFlightへの配布」）
- [ ] 本番にマイグレーション（`native_auth_handoffs`）と`NATIVE_AUTH_ENCRYPTION_KEY`が入っている（`main`へのリリース後）
- [ ] 実機で最初のログインが通る（Supabaseの許可リダイレクトURLが`/auth/callback?native=1&…`のクエリ付きを弾く場合は、`https://research-desk.gucchii.com/auth/callback**`のようにワイルドカードを足す）

App Store Connect API キーは**新しく作らず**、他のiOSアプリと共用（1Passwordの`apps/AppStoreConnect`の`key-id`・`issuer-id`・`key-p8`）。`.github/secrets-manifest.tsv`の対応表どおりGitHubのsecretへ同期して使う。実値はどこにも書かない。

## ビルド方法（Mac + Xcode）

**subpcにはXcodeが無い**ため、ビルド・実機確認はMacで行います。このリポジトリはissue-deckの`ios-precheck.sh`の
対象に登録されていない（`configured: false`。#538で確認）ので、subpcからコンパイルを確かめるときは、コミット済みの
`ios/`をMac miniの一時ディレクトリへ送って署名なしでビルドします。

```bash
git archive HEAD ios | ssh guchimac-mini 'd=$(mktemp -d) && tar x -C "$d" && xcodebuild -project "$d/ios/WorkRelay.xcodeproj" -scheme WorkRelay -destination "generic/platform=iOS Simulator" -derivedDataPath "$d/dd" CODE_SIGNING_ALLOWED=NO build -quiet; s=$?; rm -rf "$d"; exit $s'
```

1. `open ios/WorkRelay.xcodeproj`（Xcode 27系）
2. スキーム`WorkRelay`・実行先を自分のiPhoneにし、Signing & CapabilitiesのTeamを確かめて ⌘R
3. 初回はiPhoneの 設定 → プライバシーとセキュリティ → デベロッパモード をオン

開発サーバーへ向けるときは`WorkRelay/AppConfig.swift`の`baseURL`だけを変えます（LAN IPの`http://`ではSupabase Authのリダイレクトが戻れないため`sslip-io-lan-dev`の手順でホスト名化）。
**戻し忘れてコミットしないこと**（`node ios/scripts/check-consistency.mjs`と`pnpm test`が本番URLかを確かめます）。

## TestFlightへの配布・再配布

**GitHub Actions（macOSランナー）が自動で配る**（#336。IssueDeck等の他アプリと同じ流れ）。以前のsubpcからMacへSSHする
手動方式（#317）は、SSH経由だとログインキーチェーンが閉じていて署名が`errSecInternalComponent`で失敗するため廃止した。

`deploy.yml`（Deploy to Production）が`main`で成功 → `ios-testflight-trigger.yml` → `ios-testflight.yml`

1. **判定**（`ios/scripts/ios-changes.mjs`）：最後に配布し終えたコミットのタグ`ios-testflight/<ビルド番号>`以降に、
   `ios/WorkRelay`・`ios/WorkRelayShare`・`ios/Shared`・`ios/WorkRelay.xcodeproj`・各Info.plist・entitlements・`ios/scripts/ExportOptions.plist`の実質的な差分があるときだけ配る
   （Markdownと、pbxprojの版番号の行だけの差分は数えない）。Webだけの変更ではスキップする。タグが無ければ初回として配る
2. **署名・アーカイブ・アップロード**（`xcode-27`ランナー）：APIキーによるクラウド署名（`-allowProvisioningUpdates`）。キーチェーンは使わない
3. **ビルド処理待ち → 内部テストグループへ配布 → タグ`ios-testflight/<ビルド番号>`を打つ**（`ios/scripts/asc-api.mjs`）

- ビルド番号は`run_number*100+run_attempt`。版番号は`package.json`の`version`をアーカイブ時に`MARKETING_VERSION`へ注入する
  （pbxprojの値はリリースのバンプに追従しなくてよい）
- 認証情報はGitHubのsecret`ASC_KEY_ID`・`ASC_ISSUER_ID`・`ASC_KEY_P8`。値を変えたときだけ
  `scripts/sync-github-secrets.sh --only ASC_KEY_ID,ASC_ISSUER_ID,ASC_KEY_P8`で1Passwordから同期する。内部グループが複数あるときだけ
  repository variable`TESTFLIGHT_GROUP`にグループ名を入れる
- **再実行**：失敗したrunは「Re-run failed jobs」か、Actionsから`iOS TestFlight`を同じ`sha`で手動実行する（`dry_run`で判定だけ見られる）。
  印は配布し終えたときだけ進むので、失敗した変更は次の判定にも残る
- **TestFlightのビルドは90日で期限切れ**：変更が無くても上げ直すときは、最新の`ios-testflight/*`タグを（本人の判断で）削除してから
  手動実行する。タグが無い扱いになり、初回として配る
- 失敗はDiscordへ通知される。iOSの失敗はWebのデプロイの成否とは別のrunで赤くなる（Webの本番反映は済んでいる）
- 署名鍵・APIキー・IPAはリポジトリにも公開artifactにも含めない（IPAは同じジョブ内でアップロードして捨てる）

## 実機確認（TestFlightのビルドで）

- [ ] TestFlightからインストールでき、新しいビルドを上げると更新できる
- [ ] iPadで画面いっぱいに表示され、横向き・縦向きのどちらでも崩れない。下端の判定ボタンがホームバーに重ならない
- [ ] 起動してGoogleでログインでき、アプリを終了して開き直してもログインしたまま
- [ ] 許可外のGoogleアカウントは「このGoogleアカウントは利用が許可されていません」と出て入れない
- [ ] ログアウトすると保護された画面（`/dashboard`）に入れずログイン画面に戻る
- [ ] 業界ニュースの閲覧・仕分け、画像・記事・文章のメール送信画面が動く（`alert`/`confirm`含む）
- [ ] 外部リンクはSafariで開く／機内モードで再試行画面が出て、復帰すると自動で読み直す
- [ ] Safari・PWAのログイン、ショートカット（`docs/share-shortcut.md`）が従来どおり動く

## 送信した写真の端末からの削除（#603）

「画像を送る」で送信できた写真を、写真ライブラリから削除できます。コードは`ios/WorkRelay/PhotoBridge.swift`です。
iOSの写真アプリに「アーカイブ」は無いため削除にしており、消した写真は「最近削除した項目」に30日間残ります。
仕組みは[docs/architecture.md](../docs/architecture.md)の「送信した写真を端末から削除する（#603）」。

### 実機確認（TestFlightのビルドで）

- [ ] 「写真を追加」→「写真ライブラリから選ぶ」で標準の写真選択が開き、複数枚を選ぶと画面に並ぶ（選ぶだけでは許可を求められない）
- [ ] 送信が成功すると、写真へのアクセス許可（初回）とiOSの削除確認が出て、削除すると「最近削除した項目」へ移る
- [ ] 確認で「許可しない（削除しない）」を選ぶと端末に残り、「端末の写真を削除」からやり直せる
- [ ] 写真アプリから共有した写真も、同じ写真が削除確認に出る（別の写真が出ないこと）。編集した写真・他アプリで保存した写真・スクリーンショットは、特定できた枚数を確かめる
- [ ] 送信中にアプリを終了し、開き直して「画像を送る」を開くと削除のボタンが出る
- [ ] アクセスを「限定」「なし」にしても、写真の選択と送信は通る
- [ ] 「写真を追加」→「ファイルから選ぶ」で、ファイルアプリの写真を追加できる

## 仕組み（ログインの引き継ぎ）

1. Webの`/login`の「Googleでログイン」（素の`<a href="/auth/signin">`）をアプリが`decidePolicyFor`で捕まえ、WebView内では開かない
2. アプリがPKCEの`verifier`/`challenge`を作り、認証シート（毎回エフェメラル）で`/auth/native/start`を開く
3. Google → Supabase → `/auth/callback?native=1`。許可判定（`decideAccess`）を通ったときだけ一度限り・60秒のコードを`workrelay://auth-callback?code=…`で返す。許可外は`?error=not_allowed`
4. アプリがWebView内から`POST /auth/native/consume`（本文に`code`と`verifier`）を呼び、通常のSupabase SSR Cookieを受け取って`next`を開く

トークンはURL・ログ・Swiftのコードに出ません。`workrelay://`を他アプリが横取りしても、`verifier`が無ければコードを消費できません。
ログイン状態はWKWebViewの既定データストアに残り、再起動しても維持されます。

## プッシュ通知とアイコンバッジ（#538）

アプリの 設定 →「新着記事の通知」でオンにします。コードは`ios/WorkRelay/PushBridge.swift`です。

- App ID `com.gucchii.workrelay`の**Push Notifications**機能が要ります。署名で失敗する場合は、Developerサイトの
  Identifiersで有効にして（本人のログインが要る）、失敗したrunを再実行します
- `aps-environment`はファイルでは`development`のままにします（配布の書き出しで`production`になります）
- 配布したビルドの値は、App Store Connect APIの`GET /v1/builds?…&include=buildBundles`が返す`entitlements`で
  確かめられます（#543。ビルド2901で`production`。共有拡張に`aps-environment`が無いのは正しい）
- APNsの鍵・鍵ID・チームIDは、端末が無くても確かめられます。`api.push.apple.com`の存在しないトークン
  （`0`を64桁）へ送り、`400 BadDeviceToken`なら認証は通っています（誤りなら`403 InvalidProviderToken`）。誰にも届きません

### 実機確認（TestFlightのビルドで）

- [ ] 設定で通知をオンにするとiOSの確認が出て、許可すると「このiPhoneで通知を受け取っています」になる
- [ ] 「テスト通知」が届き、タップすると業界ニュースの「未判定」が開く（アプリを終了した状態でも開く）
- [ ] アイコンの数字が「未判定」タブの件数と一致し、仕分けてホーム画面へ戻ると減っている
- [ ] オフにするとバッジが消え、テスト通知・収集の通知が届かない
- [ ] 毎朝の収集で新しい記事が入った日に通知が届く

## 共有拡張（Share Extension、#318）

共有シートの「workRelay」から写真（最大20枚・合計10MB）・記事のURL・文章を渡せます。拡張は端末へ保存してアプリを開くだけで、
**何も送信しません**。写真だけのときは確認画面を挟まずに開きます（#605）。記事のURL・文章（写真と一緒の場合も含む）と、前回分の置き換え・20枚超・
読み込めない項目がある場合は、確認画面を出します。アプリが開くと保存分を取り込み、既存の「画像を送る」「共有された記事／文章」を開きます（送信は本人が押す）。
仕組みは[docs/architecture.md](../docs/architecture.md)の「共有メニュー（Share Extension）からの取り込み」。ショートカット・Safari・
AndroidのWeb Share Targetは従来どおり使えます（[docs/share-shortcut.md](../docs/share-shortcut.md)）。

- コードは`ios/WorkRelayShare/`（拡張）・`ios/Shared/`（アプリと共通）・`ios/WorkRelay/ShareImporter.swift`（アプリ側の取り込み）
- **App ID `com.gucchii.workrelay.ShareExtension`とApp Group `group.com.gucchii.workrelay`**: App IDはAPIキーの自動署名で作られるが、
  **App Groupは自動では作られない**（App Store Connect APIにApp Groupの作成口が無い）。未登録だと署名・アーカイブが
  `Authentication failed: Make sure a bearer token was provided…` → `No profiles for 'com.gucchii.workrelay' were found`で止まる
  （APIキー自体は有効でも、この文言で出る。#358）。**配布の前にDeveloperサイトの Identifiers →「App Groups」で
  `group.com.gucchii.workrelay`を作り、`com.gucchii.workrelay`と`com.gucchii.workrelay.ShareExtension`の両方のApp IDの
  App Groups機能にそのグループを割り当てる**（本人のAppleアカウントでのログインが要る）。そのあと失敗したrunを「Re-run failed jobs」で再実行する
  - **グループを作っただけでは足りない**（#361）。各App IDの App Groups の「Configure」でグループにチェックし、**Saveまで**行う。
    割り当てたかはASC APIで確かめられる: そのApp IDのプロファイル（`GET /v1/bundleIds/{id}/profiles`の`profileContent`）の
    `com.apple.security.application-groups`が**空配列なら未割り当て**。割り当てると既存プロファイルが`INVALID`に変わる
- **`@Published`・`ObservableObject`を使うSwiftファイルには`import Combine`が要る**（#361）。プロジェクトが
  `SWIFT_UPCOMING_FEATURE_MEMBER_IMPORT_VISIBILITY = YES`のため`import SwiftUI`経由では見えず、アーカイブが
  `missing import of defining module 'Combine'`で落ちる。subpc・CIではSwiftをコンパイルできないので、`check-consistency.mjs`が検査する
- **拡張からアプリを開く相手は`UIApplication`を型で探す**（#617）。セレクタ`openURL:options:completionHandler:`は`UIScene`にもあり、
  `responds(to:)`で探すとそちらへ辞書を渡して`universalLinksOnly: unrecognized selector`で落ちる。ビルドは通り、写真は保存済みなので
  「アプリが開かないだけ」に見える。`check-consistency.mjs`が検査する
- **共有の動作はシミュレータでも確かめられる**（#617）。`CODE_SIGN_IDENTITY=-`で署名してビルド・インストールし（`CODE_SIGNING_ALLOWED=NO`だと
  App Groupが付かない）、XCUITestで写真アプリ（`com.apple.mobileslideshow`）を操作して、アプリが`.runningForeground`になるかを見る。
  落ちたときの記録は`~/Library/Logs/DiagnosticReports/WorkRelayShare-*.ips`。`xcodebuild test`には`-collect-test-diagnostics never`を
  付ける（付けないと失敗時の診断収集で10分ほど待つ）
- 失敗時の動き: ログイン切れは内容を端末に残してログイン後に続きから取り込む／通信失敗はやり直しか破棄／上限超過・24時間超過は破棄して理由を表示

### 実機確認（TestFlightのビルドで）

- [ ] 写真アプリで複数枚（例: 4枚）を選んで共有 →「workRelay」を選ぶと、ボタンを押さずにアプリが開き、「画像を送る」に写真が入る（メールは送信されない）。写真アプリへ戻ると共有シートは閉じている
- [ ] 前回の共有が未取り込みのまま写真を共有 → 確認画面に置き換えの注意が出て、勝手には進まない
- [ ] 21枚以上を選んで共有 → 先頭の20枚だけ渡すと案内される
- [ ] Safariで記事を共有 →「共有された記事」にURLが入る。メモ等の文章だけを共有 →「共有された文章」に入る
- [ ] アプリがアプリスイッチャーから消えている状態、バックグラウンドにある状態の両方で動く
- [ ] ログアウトした状態で共有 → ログイン切れの案内が出て、ログインすると続きから取り込まれる
- [ ] 機内モードで共有 → 「取り込めませんでした」と端末に残っている旨が出て、復帰後に「もう一度取り込む」で取り込める
- [ ] 拡張からアプリが自動で開かない場合でも、手でworkRelayを開くと取り込まれる
- [ ] ショートカット（`docs/share-shortcut.md`）とAndroidの共有メニューが従来どおり動く
