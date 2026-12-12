import { Capacitor } from "@capacitor/core";

/**
 * Camera adapter: Capacitor Camera on native Android, Web APIs on web.
 * Always returns a displayable URI + (web) the Blob so callers can hand the
 * bytes to fileStorageAdapter / the sync engine's media offload. Native
 * photos are referenced by their on-device URI — never base64 in IndexedDB.
 */
export interface CapturedPhoto {
  /** Displayable URI (native file URI / web object URL). */
  uri: string;
  format: string;
  source: "native" | "web";
  /** Present on web; on native the file stays behind `uri` until upload. */
  blob?: Blob;
}

async function captureFromCameraStream(): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
    audio: false,
  });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(video, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Capture failed"))),
        "image/jpeg",
        0.85,
      ),
    );
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

function captureViaFileInput(): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.capture = "environment";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) resolve(file);
      else reject(new Error("No photo selected"));
    };
    input.click();
  });
}

export async function takePhoto(): Promise<CapturedPhoto> {
  if (Capacitor.isNativePlatform()) {
    const { Camera, CameraResultType, CameraSource } =
      await import("@capacitor/camera");
    const photo = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.Uri,
      source: CameraSource.Prompt,
    });
    const uri = photo.webPath ?? photo.path ?? "";
    if (!uri) throw new Error("Camera returned no image URI");
    return { uri, format: photo.format ?? "jpeg", source: "native" };
  }

  let blob: Blob;
  try {
    blob = await captureFromCameraStream();
  } catch {
    blob = await captureViaFileInput();
  }
  return {
    uri: URL.createObjectURL(blob),
    format: "jpeg",
    source: "web",
    blob,
  };
}
