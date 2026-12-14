/**
 * Client-side capture helpers for KYC. Everything here runs entirely on the
 * customer's device using self-hosted, license-clean assets vendored into
 * `client/public` (no external CDN, no API keys):
 *
 *   - OCR:       tesseract.js  → /tesseract/*
 *   - face mesh: @vladmandic/face-api → /face-api-model/*
 *
 * The browser only ever produces raw signals (OCR text, a 128-D face
 * descriptor, capture-quality numbers). The server re-derives the MRZ, the
 * face-match similarity and every decision — the client is never trusted.
 */

const FACE_MODEL_BASE = "/face-api-model";

export type FaceApi = typeof import("@vladmandic/face-api");

let faceApiPromise: Promise<FaceApi> | null = null;

/** Load the face-api models once and reuse them for the lifetime of the page. */
export function loadFaceApi(): Promise<FaceApi> {
  if (!faceApiPromise) {
    faceApiPromise = (async () => {
      const faceapi = await import("@vladmandic/face-api");
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_BASE),
        faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_BASE),
        faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_BASE),
      ]);
      return faceapi;
    })().catch((error) => {
      // Allow a later attempt to retry a failed model load.
      faceApiPromise = null;
      throw error;
    });
  }
  return faceApiPromise;
}

/**
 * Derive the 128-D face descriptor for the single largest face in the image.
 * Returns null (rather than throwing) when no face is detectable, so a check
 * can degrade to "face match unavailable" instead of failing the whole flow.
 */
export async function deriveFaceDescriptor(source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement): Promise<number[] | null> {
  const faceapi = await loadFaceApi();
  const detection = await faceapi
    .detectSingleFace(source, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!detection?.descriptor) return null;
  const values = Array.from(detection.descriptor);
  return values.length === 128 ? values : null;
}

/** Run OCR over an image with the vendored tesseract.js worker. */
export async function runOcr(image: HTMLImageElement | HTMLCanvasElement, onProgress?: (progress: number) => void): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", undefined, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract",
    langPath: "/tesseract/lang",
    gzip: true,
    logger: (message: { progress?: number }) => {
      if (onProgress && typeof message.progress === "number") onProgress(message.progress);
    },
  });
  try {
    const result = await worker.recognize(image);
    return String(result?.data?.text || "");
  } finally {
    await worker.terminate();
  }
}

export type CaptureQuality = {
  width: number;
  height: number;
  brightness: number;
  glarePct: number;
  sizeBytes: number | null;
  pdf?: boolean;
};

/**
 * Estimate capture quality from a downsampled copy of the image: overall
 * brightness and the share of near-white, low-saturation pixels (glare). These
 * are hints for the customer; the server never treats them as a verdict.
 */
export function measureQuality(image: HTMLImageElement, sizeBytes: number | null): CaptureQuality {
  const width = 160;
  const height = Math.max(1, Math.round((image.naturalHeight / image.naturalWidth) * width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const base = { width: image.naturalWidth, height: image.naturalHeight, brightness: 0, glarePct: 0, sizeBytes };
  if (!ctx || !image.naturalWidth) return base;
  ctx.drawImage(image, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  let lumaSum = 0;
  let glare = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    lumaSum += luma;
    if (luma > 0.95 && Math.max(r, g, b) - Math.min(r, g, b) < 20) glare += 1;
  }
  const pixels = data.length / 4;
  return {
    ...base,
    brightness: Math.round((lumaSum / pixels) * 1000) / 1000,
    glarePct: Math.round((glare / pixels) * 1000) / 1000,
  };
}

export type DocumentAnalysis = {
  ocrText: string;
  portraitDescriptor: number[] | null;
  quality: CaptureQuality;
};

/**
 * OCR + document-portrait descriptor + quality for a captured document image.
 * PDFs are accepted for storage but skipped for on-device analysis (the server
 * then records MRZ_UNAVAILABLE and routes the upload to manual review).
 */
export async function analyzeDocument(blob: Blob, onOcrProgress?: (progress: number) => void): Promise<DocumentAnalysis> {
  if (blob.type === "application/pdf") {
    return { ocrText: "", portraitDescriptor: null, quality: { width: 0, height: 0, brightness: 0, glarePct: 0, sizeBytes: blob.size, pdf: true } };
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const [ocrText, portraitDescriptor, quality] = await Promise.all([
      runOcr(image, onOcrProgress).catch(() => ""),
      deriveFaceDescriptor(image).catch(() => null),
      Promise.resolve(measureQuality(image, blob.size)),
    ]);
    return { ocrText, portraitDescriptor, quality };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "sync";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The captured image could not be read."));
    image.src = url;
  });
}

/** Grab a still frame from a live video element as a JPEG blob. */
export function snapshotVideo(video: HTMLVideoElement, maxWidth = 1280): Promise<Blob> {
  const sourceWidth = video.videoWidth || maxWidth;
  const sourceHeight = video.videoHeight || Math.round((maxWidth * 3) / 4);
  const scale = Math.min(1, maxWidth / sourceWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("Canvas is unavailable in this browser."));
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not capture the frame."))), "image/jpeg", 0.92);
  });
}

export type CaptureKind = "DOCUMENT_FRONT" | "DOCUMENT_BACK" | "SELFIE";

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json();
    if (body && typeof body.error === "string" && body.error) return body.error;
  } catch {
    /* non-JSON body — fall through to the generic message */
  }
  return fallback;
}

/**
 * Upload a capture through the authenticated two-phase endpoint. The server
 * mints a private, caller-scoped key and re-validates the bytes, so the
 * storage key can never be chosen by the client.
 */
export async function uploadCapture(blob: Blob, fileName: string, kind: CaptureKind): Promise<{ storageKey: string; mimeType: string }> {
  const mimeType = blob.type || "image/jpeg";
  const prepare = await fetch("/api/kyc/capture/prepare-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, fileName, mimeType, sizeBytes: blob.size }),
  });
  if (!prepare.ok) throw new Error(await readError(prepare, "We could not prepare the secure upload. Please try again."));
  const prepared = await prepare.json();
  const uploadUrl = String(prepared?.uploadUrl || "");
  if (!uploadUrl) throw new Error("We could not prepare the secure upload. Please try again.");
  const put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: blob });
  if (!put.ok) throw new Error(await readError(put, "The secure upload was rejected. Please try again."));
  const result = await put.json();
  return { storageKey: String(result?.storageKey || prepared?.storageKey || ""), mimeType: String(result?.mimeType || mimeType) };
}
