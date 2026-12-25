// 画面内の連続撮影カメラ（#625）の判定。ブラウザAPIを呼ばない純粋なモジュール。

type CameraEnvironment = {
  userAgent: string;
  /** `navigator.mediaDevices.getUserMedia`があるか（http接続のLAN確認などでは無い） */
  hasGetUserMedia: boolean;
  /** iOSアプリが差し込む目印（`ios/WorkRelay/WebViewModel.swift`） */
  iosInlineCamera: boolean;
};

/**
 * 画面内カメラを使えるか。使えないときは端末標準のカメラ（`<input capture>`）を開く。
 * 目印の無いiOSアプリ（古いビルド）は映像を画面内に再生できないので使わない。
 */
export function canUseInlineCamera({ userAgent, hasGetUserMedia, iosInlineCamera }: CameraEnvironment): boolean {
  if (!hasGetUserMedia) return false;
  return iosInlineCamera || !userAgent.includes("WorkRelayIOS/");
}

/** 撮った写真のファイル名。同じ秒に続けて撮っても重ならないよう通し番号を付ける */
export function cameraFileName(takenAt: Date, sequence: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const date = `${takenAt.getFullYear()}${two(takenAt.getMonth() + 1)}${two(takenAt.getDate())}`;
  const time = `${two(takenAt.getHours())}${two(takenAt.getMinutes())}${two(takenAt.getSeconds())}`;
  return `photo-${date}-${time}-${sequence}.jpg`;
}
