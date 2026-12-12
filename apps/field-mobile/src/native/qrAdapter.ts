import { Capacitor } from "@capacitor/core";

/**
 * QR/barcode adapter: ML Kit barcode scanning on native Android
 * (@capacitor-mlkit/barcode-scanning), the BarcodeDetector Web API on web
 * (Chromium). Returns the raw decoded value, or null when nothing was
 * scanned / no detector is available.
 */

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (
  options?: unknown,
) => BarcodeDetectorInstance;

async function scanWithDetector(): Promise<string | null> {
  const Detector = (
    window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }
  ).BarcodeDetector;
  if (!Detector) return null;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
    audio: false,
  });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const detector = new Detector();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const found = await detector.detect(video);
      const value = found[0]?.rawValue;
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return null;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

export async function scanBarcode(): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    const { BarcodeScanner } =
      await import("@capacitor-mlkit/barcode-scanning");
    const permission = await BarcodeScanner.requestPermissions();
    if (permission.camera === "denied") {
      throw new Error("Camera permission denied");
    }
    const { barcodes } = await BarcodeScanner.scan();
    return barcodes[0]?.rawValue ?? null;
  }
  return scanWithDetector();
}
