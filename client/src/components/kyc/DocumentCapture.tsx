import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Camera, Check, FileText, Loader2, RefreshCw, ScanLine, ShieldCheck, Upload, UserRound } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useReducedMotion } from "../MotionFeedback";
import { cameraSupportsSwitching, describeCameraError, facingLabel, nextFacing, type CameraFacing } from "@/lib/kyc-camera";
import { analyzeDocument, snapshotVideo, uploadCapture, type CaptureQuality, type DocumentAnalysis } from "./capture-client";

type Props = {
  documentType: string;
  countryCode: string;
  documentNumber: string;
  onSubmitted?: (result: { outcome: string; codes: string[] }) => void;
};

type Status = "idle" | "camera" | "reading" | "ready" | "submitting" | "done" | "error";

// Documents are read with the rear camera by default; the on-screen control
// flips to the front camera on devices that expose one (roadmap §6 "mobile
// rear/front camera selection").
const DOCUMENT_VIDEO: MediaTrackConstraints = { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } };

/** A light client-side hint that OCR found a machine-readable zone. The server
 * re-parses the raw text itself; this only reassures the customer. */
function looksLikeMrz(text: string): boolean {
  return text
    .split(/\r?\n/)
    .some((line) => line.replace(/\s/g, "").length >= 28 && line.includes("<"));
}

function instructionFor(config: { instructions?: Array<{ step: string; body: string }> } | undefined, step: string, fallback: string): string {
  return config?.instructions?.find((row) => row.step === step)?.body || fallback;
}

export function DocumentCapture({ documentType, countryCode, documentNumber, onSubmitted }: Props) {
  const config = trpc.customer.kycCaptureConfig.useQuery();
  const submitDocument = trpc.customer.kycSubmitDocument.useMutation();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<Status>("idle");
  const [captureMode, setCaptureMode] = useState<"CAMERA" | "UPLOAD">("CAMERA");
  const [preview, setPreview] = useState("");
  const [blob, setBlob] = useState<Blob | null>(null);
  const [fileName, setFileName] = useState("");
  const [analysis, setAnalysis] = useState<DocumentAnalysis | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [canSwitch, setCanSwitch] = useState(false);
  const reducedMotion = useReducedMotion();

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => () => {
    stopCamera();
    setPreview((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return previous;
    });
  }, [stopCamera]);

  // Attach the live stream once the preview element has mounted.
  useEffect(() => {
    if (status === "camera" && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [status]);

  const startCamera = useCallback(async (target: CameraFacing) => {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { ...DOCUMENT_VIDEO, facingMode: target }, audio: false });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        void video.play().catch(() => undefined);
      }
      setCanSwitch(await cameraSupportsSwitching(navigator.mediaDevices));
      setStatus("camera");
    } catch (reason) {
      setStatus("error");
      setError(describeCameraError(reason, reason instanceof Error ? reason.message : "Camera access is required to capture your document."));
    }
  }, []);

  const switchCamera = useCallback(() => {
    const target = nextFacing(facing);
    setFacing(target);
    stopCamera();
    void startCamera(target);
  }, [facing, startCamera, stopCamera]);

  const prepareBlob = useCallback(async (nextBlob: Blob, name: string, mode: "CAMERA" | "UPLOAD") => {
    setBlob(nextBlob);
    setFileName(name);
    setCaptureMode(mode);
    setPreview((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(nextBlob);
    });
    setAnalysis(null);
    setProgress(0);
    setStatus("reading");
    setError("");
    try {
      const result = await analyzeDocument(nextBlob, (value) => setProgress(Math.round(value * 100)));
      setAnalysis(result);
      setStatus("ready");
    } catch (reason) {
      setStatus("error");
      setError(reason instanceof Error ? reason.message : "We could not read the document.");
    }
  }, []);

  const captureFrame = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      const captured = await snapshotVideo(video);
      stopCamera();
      await prepareBlob(captured, `document-${Date.now()}.jpg`, "CAMERA");
    } catch (reason) {
      setStatus("error");
      setError(reason instanceof Error ? reason.message : "Could not capture the frame.");
    }
  };

  const pickFile = async (file?: File | null) => {
    if (!file) return;
    stopCamera();
    await prepareBlob(file, file.name || "document.jpg", "UPLOAD");
  };

  const reset = () => {
    stopCamera();
    setBlob(null);
    setAnalysis(null);
    setFileName("");
    setError("");
    setProgress(0);
    setStatus("idle");
    setPreview((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return "";
    });
  };

  const submit = async () => {
    if (!blob) return;
    setError("");
    setStatus("submitting");
    try {
      const uploaded = await uploadCapture(blob, fileName || "document.jpg", "DOCUMENT_FRONT");
      const result = await submitDocument.mutateAsync({
        documentType,
        countryCode,
        frontStorageKey: uploaded.storageKey,
        captureMode,
        ocrText: analysis?.ocrText || undefined,
        documentNumber: documentNumber || undefined,
        portraitDescriptor: analysis?.portraitDescriptor || undefined,
        quality: (analysis?.quality || undefined) as Record<string, unknown> | undefined,
      });
      setStatus("done");
      onSubmitted?.({ outcome: String(result?.outcome || ""), codes: (result?.consistency?.codes as string[]) || [] });
    } catch (reason) {
      setStatus("error");
      setError(reason instanceof Error ? reason.message : "We could not submit your document.");
    }
  };

  const guidance = useMemo(() => {
    if (status === "camera") return instructionFor(config.data, "DOCUMENT_GUIDE", "Fill the frame with your document, keep it flat and well lit.");
    if (status !== "ready" || !analysis) return "";
    const quality = analysis.quality;
    if (quality.pdf) return "PDF stored securely. A reviewer will read it during manual review.";
    if (quality.glarePct > 0.06) return instructionFor(config.data, "DOCUMENT_GLARE", "Remove glare — tilt the document slightly to reduce reflections.");
    if (quality.brightness < 0.25) return instructionFor(config.data, "TOO_DARK", "Too dark — move somewhere brighter or switch on a light.");
    if (quality.brightness > 0.92) return instructionFor(config.data, "TOO_BRIGHT", "Too bright — reduce the light shining on the document.");
    return "Capture looks good. Submit it for a server-side consistency review.";
  }, [analysis, config.data, status]);

  const mrZFound = analysis ? looksLikeMrz(analysis.ocrText) : false;
  const busy = status === "reading" || status === "submitting";
  // A single polite live region announces only stage-level transitions, so a
  // screen reader is not spammed by per-percent OCR progress updates.
  const liveMessage = useMemo(() => {
    if (status === "camera") return "Document camera ready. Position your document inside the frame.";
    if (status === "reading") return `Reading your document, ${progress}% complete.`;
    if (status === "submitting") return "Submitting your document securely.";
    if (status === "ready") return guidance || "Document read. Review the signals and submit for review.";
    if (status === "done") return "Document submitted and queued for review.";
    if (status === "error") return error || "The document could not be processed.";
    return "";
  }, [status, progress, guidance, error]);

  return (
    <div className={`kyc-doc-capture${reducedMotion ? " kyc-reduced-motion" : ""}`} data-reduced-motion={reducedMotion ? "true" : undefined}>
      <div className="kyc-doc-stage" aria-busy={busy}>
        <video ref={videoRef} className="kyc-doc-video" playsInline muted hidden={status !== "camera"} aria-label="Live document camera preview" aria-describedby="kyc-doc-instructions" />
        {status === "camera" && <div className="kyc-doc-frame" aria-hidden="true" />}
        {status !== "camera" && preview && blob?.type !== "application/pdf" && (
          <img className="kyc-doc-preview" src={preview} alt="Captured document preview" />
        )}
        {status !== "camera" && blob?.type === "application/pdf" && (
          <span className="kyc-doc-file"><FileText size={20} aria-hidden="true" /> {fileName || "document.pdf"}</span>
        )}
        {status === "idle" && (
          <span className="kyc-doc-placeholder"><ScanLine size={26} aria-hidden="true" /> Position your document inside the frame</span>
        )}
        {(status === "reading" || status === "submitting") && (
          <span className="kyc-doc-busy">
            <Loader2 size={20} className="spin" aria-hidden="true" />
            {status === "reading" ? `Reading document… ${progress}%` : "Submitting securely…"}
          </span>
        )}
      </div>

      <div className="kyc-doc-copy">
        <div className="kyc-doc-row"><ShieldCheck size={15} aria-hidden="true" /><b>Identity document</b></div>
        <p id="kyc-doc-instructions" className="sr-only">
          Photograph or upload a government-issued document. Keep it flat, well lit and free of glare so the machine-readable zone and portrait can be read.
        </p>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{liveMessage}</p>
        {guidance && <p className="kyc-doc-guidance">{guidance}</p>}

        {status === "ready" && analysis && (
          <ul className="kyc-doc-signals">
            <li className={analysis.portraitDescriptor ? "ok" : "warn"}>{analysis.portraitDescriptor ? <Check size={12} aria-hidden="true" /> : <AlertCircle size={12} aria-hidden="true" />} Portrait {analysis.portraitDescriptor ? "detected" : "not detected"}</li>
            <li className={mrZFound ? "ok" : "warn"}>{mrZFound ? <Check size={12} aria-hidden="true" /> : <AlertCircle size={12} aria-hidden="true" />} Machine-readable zone {mrZFound ? "found" : "not found"}</li>
            <li className={(analysis.quality.glarePct ?? 0) > 0.06 ? "warn" : "ok"}>Glare {Math.round((analysis.quality.glarePct || 0) * 100)}%</li>
            <li className="ok">Brightness {Math.round((analysis.quality.brightness || 0) * 100)}%</li>
          </ul>
        )}

        {error && <div className="kyc-doc-error" role="alert"><AlertCircle size={15} aria-hidden="true" /><span>{error}</span></div>}

        <div className="kyc-doc-actions">
          {status === "idle" && <button type="button" className="kyc-primary-action" onClick={() => startCamera(facing)}><Camera size={15} aria-hidden="true" /> Use camera</button>}
          {status === "idle" && (
            <label className="kyc-secondary-action kyc-doc-file-button">
              <Upload size={15} aria-hidden="true" /> Upload a file
              <input type="file" className="sr-only" accept="image/*,application/pdf" onChange={(event) => pickFile(event.target.files?.[0])} />
            </label>
          )}
          {status === "camera" && <button type="button" className="kyc-primary-action" onClick={captureFrame}><Camera size={15} aria-hidden="true" /> Capture document</button>}
          {status === "camera" && canSwitch && (
            <button type="button" className="kyc-secondary-action kyc-camera-switch" onClick={switchCamera}>
              <RefreshCw size={14} aria-hidden="true" /> Use {facingLabel(nextFacing(facing))}
            </button>
          )}
          {status === "camera" && <button type="button" className="kyc-secondary-action" onClick={reset}>Cancel</button>}
          {status === "ready" && <button type="button" className="kyc-primary-action" onClick={submit}><ShieldCheck size={15} aria-hidden="true" /> Submit for review</button>}
          {status === "ready" && <button type="button" className="kyc-secondary-action" onClick={reset}><RefreshCw size={14} aria-hidden="true" /> Retake</button>}
          {status === "error" && <button type="button" className="kyc-secondary-action" onClick={reset}><RefreshCw size={14} aria-hidden="true" /> Try again</button>}
          {status === "done" && <button type="button" className="kyc-secondary-action" onClick={reset}><RefreshCw size={14} aria-hidden="true" /> Submit another</button>}
        </div>

        <small className="kyc-doc-note"><UserRound size={12} aria-hidden="true" /> OCR, the machine-readable zone read and the portrait descriptor are produced on your device. The server re-derives the MRZ and the face-match score before any decision.</small>
      </div>
    </div>
  );
}
