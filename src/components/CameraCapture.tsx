"use client";

import { useEffect, useRef, useState } from "react";
import { cameraFileName } from "@/lib/camera-rules";

type Props = {
  /** 1枚撮るたびに呼ぶ。戻り値は一覧から消すときのid */
  onCapture: (file: File) => string;
  onRemove: (id: string) => void;
  /** カメラを開けなかったときに、端末標準のカメラへ切り替える（ボタン操作から呼ぶ） */
  onUseDeviceCamera: () => void;
  onClose: () => void;
};

type Shot = { id: string; thumb: string };

const THUMB_SIZE = 128;

function makeThumb(source: HTMLCanvasElement): string {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  const side = Math.min(source.width, source.height);
  canvas.getContext("2d")?.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE);
  return canvas.toDataURL("image/jpeg", 0.7);
}

/** 画面内の連続撮影カメラ（#625）。撮った写真はその場で呼び出し元の一覧へ足す */
export default function CameraCapture({ onCapture, onRemove, onUseDeviceCamera, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const sequenceRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
      .then((result) => {
        stream = result;
        // 許可の確認中に閉じられた場合は、すぐにカメラを止める
        if (closed || !videoRef.current) return stop();
        videoRef.current.srcObject = result;
        void videoRef.current.play().catch(() => {});
      })
      .catch((reason: unknown) => {
        if (closed) return;
        setError(reason instanceof DOMException && reason.name === "NotAllowedError" ? "カメラの使用が許可されていません。端末やブラウザの設定で許可してください。" : "カメラを起動できませんでした。");
      });
    return () => {
      closed = true;
      stop();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  // 撮るたびに、一覧の新しい写真が見える位置へ送る
  useEffect(() => {
    stripRef.current?.scrollTo({ left: stripRef.current.scrollWidth });
  }, [shots.length]);

  function shoot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || saving) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    setSaving(true);
    canvas.toBlob((blob) => {
      setSaving(false);
      if (!blob) return;
      sequenceRef.current += 1;
      const now = new Date();
      const id = onCapture(new File([blob], cameraFileName(now, sequenceRef.current), { type: "image/jpeg", lastModified: now.getTime() }));
      setShots((current) => [...current, { id, thumb: makeThumb(canvas) }]);
    }, "image/jpeg", 0.92);
  }

  function remove(id: string) {
    setShots((current) => current.filter((shot) => shot.id !== id));
    onRemove(id);
  }

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label="写真を撮る">
      <div className="camera-top">
        <b>写真を撮る</b>
        <span role="status">{shots.length > 0 ? `${shots.length}枚撮影しました` : ""}</span>
      </div>
      <div className="camera-view">
        <video ref={videoRef} autoPlay muted playsInline onLoadedMetadata={() => setReady(true)} />
        {error ? (
          <div className="camera-message" role="alert">
            <p>{error}</p>
            <button type="button" className="camera-done" onClick={onUseDeviceCamera}>端末のカメラで撮る</button>
          </div>
        ) : !ready && (
          <div className="camera-message" role="status"><p>カメラを起動しています…</p></div>
        )}
      </div>
      <div className="camera-strip" ref={stripRef}>
        {shots.map((shot, index) => (
          <div key={shot.id} className="camera-shot" style={{ backgroundImage: `url(${shot.thumb})` }}>
            <button type="button" aria-label={`${index + 1}枚目を削除`} onClick={() => remove(shot.id)}>×</button>
          </div>
        ))}
      </div>
      <div className="camera-controls">
        <span />
        <button type="button" className="camera-shutter" aria-label="撮影する" disabled={!ready || saving || Boolean(error)} onClick={shoot} />
        <button type="button" className="camera-done" autoFocus onClick={onClose}>{shots.length > 0 ? `完了（${shots.length}枚）` : "閉じる"}</button>
      </div>
    </div>
  );
}
