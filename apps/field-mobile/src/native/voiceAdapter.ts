import { Capacitor } from "@capacitor/core";

/**
 * Voice adapter: @capacitor-community/speech-recognition on native Android,
 * the Web Speech API (webkitSpeechRecognition) on web. Listens once and
 * resolves with the best transcript (or "" when nothing was heard).
 */

export interface VoiceResult {
  text: string;
  source: "native" | "web";
}

const LISTEN_TIMEOUT_MS = 10_000;

interface WebSpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: WebSpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WebSpeechResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

type WebSpeechConstructor = new () => WebSpeechRecognitionInstance;

function listenWeb(): Promise<VoiceResult> {
  const Ctor = (
    window as unknown as {
      SpeechRecognition?: WebSpeechConstructor;
      webkitSpeechRecognition?: WebSpeechConstructor;
    }
  ).SpeechRecognition ?? (
    window as unknown as { webkitSpeechRecognition?: WebSpeechConstructor }
  ).webkitSpeechRecognition;
  if (!Ctor) {
    return Promise.reject(new Error("Speech recognition is not supported in this browser"));
  }
  return new Promise<VoiceResult>((resolve, reject) => {
    const recognition = new Ctor();
    recognition.lang = "en-AU";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    let settled = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (!settled) {
        settled = true;
        resolve({ text: transcript, source: "web" });
      }
    };
    recognition.onerror = (event) => {
      if (!settled) {
        settled = true;
        reject(new Error(event.error ? `Speech error: ${event.error}` : "Speech error"));
      }
    };
    recognition.onend = () => {
      if (!settled) {
        settled = true;
        resolve({ text: "", source: "web" });
      }
    };
    recognition.start();
  });
}

async function listenNative(): Promise<VoiceResult> {
  const { SpeechRecognition } =
    await import("@capacitor-community/speech-recognition");
  const permission = await SpeechRecognition.requestPermissions();
  if (permission.speechRecognition === "denied") {
    throw new Error("Microphone permission denied");
  }
  const { available } = await SpeechRecognition.available();
  if (!available) throw new Error("Speech recognition is not available on this device");

  let latest = "";
  const partialHandle = await SpeechRecognition.addListener(
    "partialResults",
    (data) => {
      latest = data.matches[0] ?? latest;
    },
  );
  try {
    const started = await SpeechRecognition.start({
      language: "en-AU",
      maxResults: 1,
      popup: false,
      partialResults: true,
    });
    latest = started.matches?.[0] ?? latest;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), LISTEN_TIMEOUT_MS);
      void SpeechRecognition.addListener("listeningState", (data) => {
        if (data.status === "stopped") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await SpeechRecognition.stop().catch(() => undefined);
    return { text: latest, source: "native" };
  } finally {
    await partialHandle.remove().catch(() => undefined);
  }
}

export async function listenOnce(): Promise<VoiceResult> {
  if (Capacitor.isNativePlatform()) return listenNative();
  return listenWeb();
}
