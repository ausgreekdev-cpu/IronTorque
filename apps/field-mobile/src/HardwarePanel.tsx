import { useState } from "react";
import { takePhoto } from "./native/cameraAdapter.js";
import { scanBarcode } from "./native/qrAdapter.js";
import { listenOnce } from "./native/voiceAdapter.js";

/**
 * Gloved-hand hardware actions (≥52px targets, safe-area padded shell).
 * Camera / QR / voice all route through the native adapters, which fall
 * back to Web APIs in desktop browsers.
 */
export function HardwarePanel() {
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [barcode, setBarcode] = useState<string | null>(null);
  const [voiceText, setVoiceText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hardware unavailable");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Field tools">
      <h2>Field tools</h2>
      <div className="tool-row">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void run("photo", async () => {
              const photo = await takePhoto();
              setPhotoUri(photo.uri);
            })
          }
        >
          {busy === "photo" ? "Opening camera…" : "📷 Take photo"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void run("qr", async () => {
              setBarcode(await scanBarcode());
            })
          }
        >
          {busy === "qr" ? "Scanning…" : "Scan QR / barcode"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() =>
            void run("voice", async () => {
              const result = await listenOnce();
              setVoiceText(result.text || "(nothing heard)");
            })
          }
        >
          {busy === "voice" ? "Listening…" : "🎙 Voice note"}
        </button>
      </div>
      {photoUri && (
        <p>
          <img className="photo-preview" src={photoUri} alt="Captured job photo" />
        </p>
      )}
      {barcode !== null && <p>Scanned: {barcode || "(no barcode found)"}</p>}
      {voiceText !== null && <p>Heard: {voiceText}</p>}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </section>
  );
}
