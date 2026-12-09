import { useEffect, useRef, useState } from "react";

/**
 * Quét mã QR bằng camera (ưu tiên camera sau trên điện thoại), hoặc chọn ảnh có mã QR.
 * Dùng bộ đọc mã có sẵn của trình duyệt (BarcodeDetector) nếu có, nếu không thì thư viện jsQR (tải khi cần).
 * Camera chỉ dùng được khi trang mở bằng https:// (hoặc localhost).
 */

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (opts: { formats: string[] }) => Detector;

/** Lấy mã ưu đãi từ nội dung QR: chữ thường, hoặc đường link có ?code=… / ?ma=… */
export function codeFromQr(raw: string): string {
  const text = raw.trim();
  try {
    const u = new URL(text);
    const q = u.searchParams.get("code") ?? u.searchParams.get("ma") ?? new URLSearchParams(u.hash.split("?")[1] ?? "").get("code");
    if (q) return q.trim().toUpperCase();
  } catch {
    /* không phải đường link */
  }
  return text.toUpperCase();
}

async function makeDecoder(): Promise<(src: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement, w: number, h: number) => Promise<string | null>> {
  const BD = (window as unknown as { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (BD) {
    try {
      const formats = (await BD.getSupportedFormats?.()) ?? ["qr_code"];
      if (formats.includes("qr_code")) {
        const d = new BD({ formats: ["qr_code"] });
        return async (src) => (await d.detect(src))[0]?.rawValue ?? null;
      }
    } catch {
      /* dùng jsQR */
    }
  }
  const jsQR = (await import("jsqr")).default;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (src, w, h) => {
    // Thu nhỏ khung hình cho nhanh (QR vẫn đọc tốt ở ~640px)
    const scale = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
  };
}

export function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const done = useRef(false);

  const finish = (text: string) => {
    if (done.current) return;
    done.current = true;
    navigator.vibrate?.(60);
    onResult(text);
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("Trang đang mở bằng http:// nên không bật được camera. Mở SaleKit bằng https://, hoặc bấm “Chọn ảnh có mã QR”.");
        setStarting(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) {
        const name = (e as DOMException).name;
        setError(
          name === "NotAllowedError"
            ? "Chưa được phép dùng camera. Bấm biểu tượng ổ khoá cạnh địa chỉ trang → cho phép Camera, rồi mở lại. Hoặc bấm “Chọn ảnh có mã QR”."
            : name === "NotFoundError"
              ? "Không tìm thấy camera trên máy này. Bấm “Chọn ảnh có mã QR” để chọn ảnh."
              : "Không bật được camera. Bấm “Chọn ảnh có mã QR” để chọn ảnh.",
        );
        setStarting(false);
        return;
      }
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => {});
      setStarting(false);
      const decode = await makeDecoder();
      const tick = async () => {
        if (stopped || done.current) return;
        if (v.readyState >= 2 && v.videoWidth) {
          const text = await decode(v, v.videoWidth, v.videoHeight).catch(() => null);
          if (text) return finish(text);
        }
        timer = window.setTimeout(() => void tick(), 180);
      };
      void tick();
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const fromImage = async (f: File) => {
    setError(null);
    const url = URL.createObjectURL(f);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const decode = await makeDecoder();
      const text = await decode(img, img.naturalWidth, img.naturalHeight);
      if (text) finish(text);
      else setError("Không tìm thấy mã QR trong ảnh. Chụp gần hơn, rõ nét, đủ sáng rồi thử lại.");
    } catch {
      setError("Không đọc được ảnh này.");
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="qr-scan" role="dialog" aria-label="Quét mã QR">
      <div className="qr-scan-head">
        <b>Quét mã QR</b>
        <button className="qr-scan-x" onClick={onClose} aria-label="Đóng">
          ✕
        </button>
      </div>
      <div className="qr-scan-view">
        <video ref={video} playsInline muted />
        {!error && <div className="qr-scan-frame" aria-hidden="true" />}
        {starting && !error && <div className="qr-scan-msg">Đang bật camera…</div>}
        {error && <div className="qr-scan-msg qr-scan-err">{error}</div>}
      </div>
      <div className="qr-scan-foot">
        <span>Đưa mã QR của khách vào giữa khung, hệ thống tự đọc.</span>
        <button className="btn" onClick={() => file.current?.click()}>
          🖼 Chọn ảnh có mã QR
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void fromImage(f);
          }}
        />
      </div>
    </div>
  );
}
