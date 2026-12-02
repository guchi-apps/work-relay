export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // StatusHubの共通アクセス設定へ、利用者の操作が無くても5分以内に1回は確認を送り、適用中の版を伝える
  // （管理画面の「反映済み」の根拠になる）。起動直後と4分ごと。
  const { sendAccessHeartbeat } = await import("@/lib/access/client");
  void sendAccessHeartbeat();
  setInterval(() => void sendAccessHeartbeat(), 4 * 60 * 1000).unref();

  // 停止要求（PM2の再起動・デプロイ）を受けたら、送信中の写真ジョブを送り切ってから終わる（#500）。
  // ZIPはメモリにしか無いので、すぐ終わると途中の通と完了通知が消える。Next.js既定の終了処理は
  // 待たずにexitするため、ecosystemで`NEXT_MANUAL_SIG_HANDLE`を立てて終了をここで担う。
  // 待つ上限はPM2の`kill_timeout`（`deploy/ecosystem.config.js`）より短くする。
  if (process.env.NEXT_MANUAL_SIG_HANDLE) {
    const { getImageMailJobStore } = await import("@/lib/image-mail-job-store");
    const { IMAGE_MAIL_SHUTDOWN_WAIT_MS } = await import("@/lib/image-mail-jobs");
    let stopping = false;
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => {
        if (stopping) return;
        stopping = true;
        void getImageMailJobStore()
          .drain(IMAGE_MAIL_SHUTDOWN_WAIT_MS)
          .catch(() => 1)
          .then((left) => {
            if (left > 0) console.error(`写真送信ジョブ${left}件を送り切れないまま停止します`);
            process.exit(signal === "SIGINT" ? 130 : 143);
          });
      });
    }
  }
}
