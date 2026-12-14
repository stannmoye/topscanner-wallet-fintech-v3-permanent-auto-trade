import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Camera, Check, Loader2, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useReducedMotion } from "../MotionFeedback";
import { cameraSupportsSwitching, describeCameraError, facingLabel, nextFacing, type CameraFacing } from "@/lib/kyc-camera";
import { deriveFaceDescriptor, snapshotVideo, uploadCapture } from "./capture-client";
import {
  blendshapesToMap,
  evaluateChallenge,
  faceCoveragePct,
  headPoseFromMatrix,
  stillScoreFromLandmarks,
  type ChallengeMetrics,
  type LivenessChallengeResult,
} from "@shared/kyc-liveness";

// Self-hosted MediaPipe assets (vendored into client/public) — no external CDN.
const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/mediapipe/face_landmarker.task";
// A challenge must stay satisfied this long before it counts, so a single lucky
// frame cannot pass a prompt.
const HOLD_MS = 350;
const CHALLENGE_TIMEOUT_MS = 20_000;
// Default to the front camera for a selfie; the on-screen control flips to the
// rear camera on devices that expose one (roadmap §6 "mobile rear/front
// camera selection").
const FACE_VIDEO: MediaTrackConstraints = { facingMode: "user", width: 640, height: 480 };

type Status = "idle" | "loading" | "ready" | "running" | "submitting" | "done" | "error";

type Props = {
  sessionId: string;
  onSubmitted?: (result: { outcome: string; code: string }) => void;
};

function instructionFor(config: { instructions?: Array<{ step: string; title: string; body: string }> } | undefined, step: string): string | undefined {
  return config?.instructions?.find((row) => row.step === step)?.body;
}

function boundingBox(landmarks: Array<{ x?: number; y?: number }>, width: number, height: number) {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const point of landmarks) {
    const x = point.x ?? 0;
    const y = point.y ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { width: (maxX - minX) * width, height: (maxY - minY) * height };
}

export function FaceCaptureGuide({ sessionId, onSubmitted }: Props) {
  const config = trpc.customer.kycCaptureConfig.useQuery();
  const submit = trpc.customer.kycSubmitLiveness.useMutation();
  const challenges = useMemo(() => config.data?.challenges ?? [], [config.data]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const prevLandmarksRef = useRef<Array<{ x?: number; y?: number }> | null>(null);
  const satisfiedSinceRef = useRef<number | null>(null);
  const challengeStartRef = useRef<number>(0);
  const indexRef = useRef(0);
  const resultsRef = useRef<LivenessChallengeResult[]>([]);
  const singleFaceRef = useRef(false);
  const runningRef = useRef(false);
  const challengesRef = useRef<typeof challenges>([]);

  const [status, setStatus] = useState<Status>("idle");
  const [guidance, setGuidance] = useState("Grant camera access to begin the live check.");
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [currentCode, setCurrentCode] = useState("");
  const [facing, setFacing] = useState<CameraFacing>("user");
  const [canSwitch, setCanSwitch] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => { challengesRef.current = challenges; }, [challenges]);

  const stopCamera = useCallback(() => {
    runningRef.current = false;
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    landmarkerRef.current?.close?.();
    landmarkerRef.current = null;
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const finish = useCallback(async (results: LivenessChallengeResult[], singleFace: boolean) => {
    runningRef.current = false;
    setStatus("submitting");
    setGuidance("Capturing your selfie and submitting for a server-side decision…");
    // Best-effort 1:1 face match: grab a still selfie frame, derive its 128-D
    // descriptor on-device and store the image under the raw-capture retention
    // policy. If any of this fails the liveness result still submits — the
    // server then records the face match as unavailable and routes to review.
    let faceMatch: { selfieDescriptor?: number[]; selfieStorageKey?: string } | undefined;
    const video = videoRef.current;
    if (video && video.videoWidth > 0) {
      try {
        const frame = await snapshotVideo(video);
        const descriptor = await deriveFaceDescriptor(video);
        const uploaded = await uploadCapture(frame, `selfie-${Date.now()}.jpg`, "SELFIE");
        faceMatch = { selfieDescriptor: descriptor || undefined, selfieStorageKey: uploaded.storageKey };
      } catch {
        faceMatch = undefined;
      }
    }
    submit.mutate(
      { sessionId, singleFace, results, faceMatch },
      {
        onSuccess: (data: any) => {
          setStatus("done");
          setGuidance(data?.outcome === "PASS" ? "Liveness verified." : "Your capture needs review. We will keep you posted.");
          onSubmitted?.({ outcome: String(data?.outcome || ""), code: String(data?.code || "") });
        },
        onError: (error: any) => {
          setStatus("error");
          setErrorMessage(error?.message || "We could not record your liveness result.");
        },
      },
    );
  }, [onSubmitted, sessionId, submit]);

  const recordAndAdvance = useCallback((now: number, metrics: ChallengeMetrics, passed: boolean, confidence: number) => {
    const list = challengesRef.current;
    const challenge = list[indexRef.current];
    if (!challenge) return;
    resultsRef.current.push({
      code: challenge.code,
      passed,
      confidence,
      durationMs: Math.max(0, Math.round(now - challengeStartRef.current)),
      metrics,
    });
    satisfiedSinceRef.current = null;
    const next = indexRef.current + 1;
    if (next >= list.length) {
      finish(resultsRef.current, singleFaceRef.current);
      return;
    }
    indexRef.current = next;
    challengeStartRef.current = now;
    setCurrentCode(list[next].code);
    setProgress(Math.round((next / list.length) * 100));
  }, [finish]);

  const tick = useCallback(() => {
    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    if (!video || !landmarker) return;
    if (video.readyState < 2) { rafRef.current = requestAnimationFrame(tick); return; }
    const now = performance.now();
    let result: any = null;
    try { result = landmarker.detectForVideo(video, now); } catch { result = null; }

    const faces: Array<Array<{ x?: number; y?: number }>> = result?.faceLandmarks ?? [];
    const singleFace = faces.length === 1;
    singleFaceRef.current = singleFace;

    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const w = canvas.width;
        const h = canvas.height;
        ctx.lineWidth = 4;
        ctx.strokeStyle = singleFace ? "rgba(52,211,153,0.95)" : "rgba(248,113,113,0.95)";
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w * 0.28, h * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const list = challengesRef.current;
    const challenge = list[indexRef.current];
    if (runningRef.current && challenge) {
      if (faces.length === 0) {
        satisfiedSinceRef.current = null;
        setGuidance(instructionFor(config.data, "FACE_NOT_FOUND") || "Centre your face inside the oval.");
      } else if (faces.length > 1) {
        satisfiedSinceRef.current = null;
        setGuidance(instructionFor(config.data, "MULTIPLE_FACES") || "Only one face should be visible.");
      } else {
        const lms = faces[0];
        const box = boundingBox(lms, video.videoWidth, video.videoHeight);
        const metrics: ChallengeMetrics = {
          blendshapes: blendshapesToMap(result?.faceBlendshapes?.[0]?.categories),
          ...headPoseFromMatrix(result?.facialTransformationMatrixes?.[0]?.data),
          faceCoveragePct: faceCoveragePct(box, { width: video.videoWidth, height: video.videoHeight }),
          stillScore: stillScoreFromLandmarks(prevLandmarksRef.current ?? undefined, lms),
        };
        const evaluated = evaluateChallenge(challenge.code, metrics);
        if (evaluated.passed) {
          if (satisfiedSinceRef.current === null) satisfiedSinceRef.current = now;
          setGuidance(`${challenge.instruction} — hold still…`);
          if (now - satisfiedSinceRef.current >= HOLD_MS) {
            recordAndAdvance(now, metrics, true, evaluated.confidence);
            prevLandmarksRef.current = lms;
            return;
          }
        } else {
          satisfiedSinceRef.current = null;
          setGuidance(challenge.instruction || "Follow the on-screen instruction.");
        }
        prevLandmarksRef.current = lms;
      }
      if (runningRef.current && indexRef.current === list.length - 1 && now - challengeStartRef.current > CHALLENGE_TIMEOUT_MS) {
        recordAndAdvance(now, {}, false, 0);
      }
    }
    if (runningRef.current) rafRef.current = requestAnimationFrame(tick);
  }, [config.data, recordAndAdvance]);

  const start = useCallback(async (target: CameraFacing) => {
    setErrorMessage("");
    setStatus("loading");
    setGuidance("Preparing the on-device face model…");
    try {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
      landmarkerRef.current = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
        runningMode: "VIDEO",
        numFaces: 2,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { ...FACE_VIDEO, facingMode: target } });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("Camera preview is unavailable in this browser.");
      video.srcObject = stream;
      await video.play();
      setCanSwitch(await cameraSupportsSwitching(navigator.mediaDevices));
      // Reset per-attempt state.
      resultsRef.current = [];
      indexRef.current = 0;
      satisfiedSinceRef.current = null;
      challengeStartRef.current = performance.now();
      setProgress(0);
      setCurrentCode(challenges[0]?.code || "");
      setStatus("running");
      runningRef.current = true;
      setGuidance(challenges[0]?.instruction || "Follow the on-screen instruction.");
      rafRef.current = requestAnimationFrame(tick);
    } catch (error) {
      runningRef.current = false;
      setStatus("error");
      setErrorMessage(describeCameraError(error, error instanceof Error ? error.message : "We could not start the camera."));
      setGuidance("Camera access is required for the live check. Check permissions and try again.");
    }
  }, [challenges, tick]);

  const begin = useCallback(() => {
    void start(facing);
  }, [start, facing]);

  const switchCamera = useCallback(() => {
    const target = nextFacing(facing);
    setFacing(target);
    stopCamera();
    void start(target);
  }, [facing, start, stopCamera]);

  const retry = useCallback(() => {
    stopCamera();
    void start(facing);
  }, [facing, start, stopCamera]);

  const badge = status === "done" ? "Complete" : status === "running" ? "Live check" : "Not started";
  const canBegin = status === "idle" || status === "error";
  const activeChallenge = challenges.find((c) => c.code === currentCode);
  // A single polite live region announces only stage-level transitions, so a
  // screen reader is not spammed by the per-frame guidance updates.
  const liveMessage = useMemo(() => {
    if (status === "loading") return "Preparing the live face check.";
    if (status === "running") return `Live check running. Now: ${activeChallenge?.label || currentCode || "follow the prompt"}.`;
    if (status === "submitting") return "Capturing your selfie and submitting for a decision.";
    if (status === "done") return guidance;
    if (status === "error") return errorMessage || "The live check could not be completed.";
    return "";
  }, [status, activeChallenge, currentCode, guidance, errorMessage]);

  return (
    <div className={`kyc-face-guide${reducedMotion ? " kyc-reduced-motion" : ""}`} data-reduced-motion={reducedMotion ? "true" : undefined}>
      <div className="kyc-face-stage" aria-busy={status === "loading" || status === "submitting"}>
        <video ref={videoRef} className="kyc-face-video" playsInline muted aria-label="Live camera preview" aria-describedby="kyc-face-instructions" />
        <canvas ref={canvasRef} className="kyc-face-overlay" width={640} height={480} aria-hidden="true" />
        <span className={`kyc-face-badge ${status}`}>{badge}</span>
      </div>
      <div className="kyc-face-copy">
        <div className="kyc-face-row"><ShieldCheck size={15} aria-hidden="true" /><b>Live face &amp; liveness</b></div>
        <p id="kyc-face-instructions" className="sr-only">
          Position one face inside the oval, keep it well lit, then follow each on-screen prompt. The face analysis runs entirely on your device.
        </p>
        <p className="kyc-face-guidance">{guidance}</p>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{liveMessage}</p>
        {currentCode && status === "running" && <div className="kyc-face-challenge"><span>Now:</span><b>{activeChallenge?.label || currentCode}</b></div>}
        <div className="kyc-face-progress" role="progressbar" aria-label="Liveness challenge progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${progress}% complete`}><span style={{ width: `${progress}%` }} /></div>
        <ol className="kyc-face-steps" aria-label="Liveness challenges">
          {challenges.map((challenge, index) => (
            <li key={challenge.code} aria-current={index === indexRef.current && status === "running" ? "step" : undefined} className={index < indexRef.current ? "done" : index === indexRef.current ? "active" : ""}>
              {index < indexRef.current ? <Check size={12} aria-hidden="true" /> : index + 1} <span>{challenge.label || challenge.code}</span>
            </li>
          ))}
        </ol>
        {errorMessage && <div className="kyc-face-error" role="alert"><AlertCircle size={15} aria-hidden="true" /><span>{errorMessage}</span></div>}
        <div className="kyc-face-actions">
          {canBegin && <button type="button" className="kyc-primary-action" onClick={begin}><Camera size={15} aria-hidden="true" /> Start live check</button>}
          {status === "loading" && <button type="button" className="kyc-primary-action" disabled><Loader2 size={15} className="spin" aria-hidden="true" /> Preparing…</button>}
          {status === "submitting" && <button type="button" className="kyc-primary-action" disabled><Loader2 size={15} className="spin" aria-hidden="true" /> Submitting…</button>}
          {status === "error" && <button type="button" className="kyc-secondary-action" onClick={retry}><RotateCcw size={14} aria-hidden="true" /> Retry</button>}
          {status === "running" && canSwitch && (
            <button type="button" className="kyc-secondary-action kyc-camera-switch" onClick={switchCamera}>
              <RefreshCw size={14} aria-hidden="true" /> Use {facingLabel(nextFacing(facing))}
            </button>
          )}
        </div>
        <small className="kyc-face-note">MediaPipe Face Landmarker and the face-api descriptors run entirely on your device. A still selfie frame and its on-device descriptor are stored under the configured retention policy; the live video itself never leaves your browser.</small>
      </div>
    </div>
  );
}
