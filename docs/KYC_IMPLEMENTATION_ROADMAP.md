# KYC Implementation Roadmap

**Status:** Implemented (owner-directed). Phases 0–6 shipped on `main`; see `progress.md` for per-phase commits and validation. Live-database migration and camera/OCR/liveness acceptance remain manual QA.
**Scope:** Customer-facing identity verification (KYC) and the administrator controls that configure it, including KYC-gated withdrawal limits.
**Companion to:** `docs/TRADING_SYSTEM_SPECIFICATION.md`, `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md`, `DATABASE_SOURCE_OF_TRUTH.md`, `AGENTS.md`.

> **Owner directive (this roadmap):** complete the KYC implementation on **both** the customer and administrator sides. KYC must use **open-source / free libraries with no usage restrictions**, must capture a **live camera feed with on-screen instructions telling the customer how to position their face**, and must **unlock higher withdrawal limits that the administrator can configure**. Advanced features are expected, and **everything must be controllable from the administrator portal**.

---

## 1. What already exists (baseline)

An earlier KYC scaffold is present but is **demo/fallback only** and cannot ship:

| Area | Current state | Gap |
| --- | --- | --- |
| Stage model | `server/kyc.ts` implements EMAIL → PHONE → ADDRESS → IDENTITY_DOCUMENT → FACE_LIVENESS with states, transitions, levels L0–L4. | Keep; wire the real providers in. |
| Database | `drizzle/0033_kyc_v2.sql` defines ~26 `kyc_*` tables (profiles, stages, states, sessions, documents, extractions, liveness, face, risk, reviews, overrides, consents, screening, providers, audit). | Keep; add withdrawal-limit + capture-config tables. |
| Documents | `kyc_documents.frontStorageKey` is a **client-generated string**; no file is uploaded. `kyc_document_extractions` records `LOCAL_FALLBACK` / `Provider adapter not configured`. | Real capture + upload + OCR. |
| Face / liveness | `recordFace` writes `DEMO_LOCAL` results from a `demoOutcome` flag; disabled in production. | Real on-device camera + liveness challenge + face match. |
| Admin UI | `AdminKycControlCenter.tsx` has Overview / Workflow / Customers / Reviews / Audit regions. Policy parameters are explicitly **"draft-only … will not affect customer verification"**. | Make every control live and enforced. |
| Customer UI | `KycCenter.tsx` renders a stepper and stage cards; document "capture" is a file picker; face step is a demo button. | Real guided camera capture. |
| Withdrawal gate | Withdrawals are **unconditional**. `getCustomerPayoutEligibility` explicitly removed the KYC/2FA/account-status gates; `kyc_stage_requirements.transactionLimitMinor` is stored but **never read**. | Re-introduce an admin-configurable, KYC-tiered withdrawal limit (owner-approved reversal — see §9). |

**Existing infra we can reuse:** `server/storage.ts` (`storagePut` / `readStorageObject` / `deleteStorageObject`, local filesystem under `UPLOADS_DIR`), the `kyc_provider_configs` registry, the hash-chained `kyc_audit_logs`, and the `createNotification` / email-events pipeline.

---

## 2. Open-source / free stack (no usage restrictions, no API keys)

All chosen libraries are permissive-licensed and run **entirely on-device** (browser WASM/WebGL) or server-side with no external account, quota, or payment. That satisfies "open source or free API with no restrictions" and keeps biometric data off third-party servers.

| Capability | Library | License | Where it runs |
| --- | --- | --- | --- |
| Face detection, 478 3-D landmarks, 52 blendshapes (blink/smile/brow), head pose | `@mediapipe/tasks-vision` (Face Landmarker) | Apache-2.0 | Browser (WASM + GPU) |
| Face embedding + 1:1 match vs document photo | `@vladmandic/face-api` (maintained fork of face-api.js) | MIT | Browser or Node |
| Document OCR / text lines | `tesseract.js` | Apache-2.0 | Browser (WASM worker) |
| Passport MRZ parse + check digits | `mrz` (npm) | MIT | Browser/Node |
| Optional passive anti-spoof | `onnxruntime-web` + an open anti-spoof ONNX model | MIT / model-specific (verify) | Browser |

**Self-host the assets.** MediaPipe WASM runtime and the `.task` / face-api model weights must be **vendored into `client/public/`** (not loaded from a third-party CDN) so there is no runtime dependency on an external host — this is the "no restrictions" guarantee at deploy time. Pin the WASM version to the npm package version.

**Honest limitation to document:** free/permissive passive anti-spoofing is materially weaker than commercial liveness vendors. We will ship **active challenge liveness** (randomised prompt sequence verified with blendshapes + head pose) plus passive cues, and we will **not claim market-grade presentation-attack resistance**. Vendor-grade PAD remains an explicit future upgrade, not a hidden claim.

**Screening (sanctions/PEP), "no restrictions" path:** ingest **public government lists directly** (US OFAC SDN + Consolidated, EU Consolidated, UK OFSI, UN Consolidated) — these are public-domain / freely redistributable. Do **not** depend on aggregators whose commercial terms are restricted (e.g. OpenSanctions' free tier is non-commercial); if an aggregator is ever used, licensing is a separate decision.

---

## 3. Target architecture

```
CUSTOMER (browser)                                  SERVER (Node/tRPC)
─────────────────                                   ──────────────────
CameraCapture component                             kyc.ts orchestrator
  getUserMedia → <video>                       ┌──► session issue/expire (kyc_verification_sessions)
  MediaPipe Face Landmarker (guidance overlay) │    stage transitions (kyc_stage_states)
  live instructions: centre / move closer /    │    liveness verdict ingest
  hold still / blink / turn / smile            │    face-match verdict ingest
  capture still frame + short clip (WebM)  ────┼──► storage.ts (encrypted-at-rest key)
  face-api embedding (client)  ── similarity ──┘    document OCR (tesseract.js in browser)
Document capture: file/camera + OCR + MRZ           ──► kyc_documents / *_extractions
                                                     scoring, risk, manual review
ADMIN (control plane)                                audit chain (kyc_audit_logs)
AdminKycControlCenter: stages, providers,       ◄──► admin router (validated, audited)
  thresholds, retention, retention, challenges,
  camera copy, per-level withdrawal limits
```

Principle: **decision-making stays server-side.** The browser produces evidence (frames, embeddings, challenge timings); the server issues the session, applies thresholds, and records the authoritative verdict. The client can never mark a stage VERIFIED on its own.

---

## 4. Data-model changes (new migrations)

Everything is **admin-configurable and persisted**, with integer minor-units for money and no hard-coded values.

1. **`kyc_liveness_challenges`** — challenge catalogue: `code` (e.g. `BLINK`, `TURN_LEFT`, `TURN_RIGHT`, `SMILE`, `LOOK_UP`, `HOLD_STILL`, `MOVE_CLOSER`), `label`, `instruction`, `enabled`, `rank`. Seeded defaults; editable in admin.
2. **`kyc_capture_instructions`** — admin-editable on-screen copy keyed by `step` (`FACE_GUIDE`, `TOO_DARK`, `MULTIPLE_FACES`, `HOLD_STILL`, `DOCUMENT_GLARE`, …): `step`, `locale`, `title`, `body`, `enabled`.
3. **`kyc_withdrawal_limits`** — the KYC ↔ withdrawal bridge: `levelCode`, `currency` (or `USD_EQUIVALENT`), `perTransactionMinor`, `dailyMinor`, `monthlyMinor`, `enabled`, `version`. Unique on `(levelCode, currency)`. A sentinel row for the **unverified base limit** (`levelCode = "NONE"`).
4. **`kyc_provider_configs`** — already exists; extend `configJson` usage so each capability (`face_liveness`, `face_match`, `document_ocr`, `screening`) selects an **enabled strategy** (`ON_DEVICE` / `GOVERNMENT_LIST` / `MANUAL`) with no secrets in the browser.
5. Extend `kyc_documents` with `captureMode`, `ocrJson`, `mrzJson` (if not already covered by `kyc_document_extractions`), and `selfieStorageKey` on `kyc_face_verifications` for the reference selfie.
6. **Retention**: extend `kyc_retention_policies` to cover `selfie_capture` and `liveness_clip` (short-lived), consistent with the existing raw-capture policy.

Each migration is appended to `drizzle/meta/_journal.json` in idx order and reconciled in `scripts/guarded-main-migrate.mjs` + `scripts/audit-portal-schema.mjs`.

---

## 5. Backend work (`server/kyc.ts` + admin router)

1. **Real sessions**: `startStage` already issues `kyc_verification_sessions`; add server-side nonce + challenge sequence so the client cannot replay or pre-select the challenge order.
2. **Liveness ingest**: replace `recordFace` demo path with `submitLiveness({ sessionId, challengeResults, framesHash, clipStorageKey, deviceMetadata })`. Server validates: session live + unexpired, every required challenge present, timing plausibility, single-face, and thresholds from `kyc_settings`. Verdict → `kyc_liveness_checks`.
3. **Face match**: accept a client-derived embedding (face-api) and compute cosine similarity against the embedding derived from the document photo (server-side via face-api in Node), applying `face_match_pass_threshold` / `face_match_review_threshold`.
4. **Document capture**: `submitDocument` gains a real upload path — accept the captured image (multipart or base64 → `storagePut`), run OCR/MRZ (browser tesseract.js result posted back, server re-derives MRZ check digits with `mrz`), duplicate-identity hash (already implemented), and country/type policy. All outcomes land in `kyc_document_extractions` / `kyc_consistency_results`.
5. **Withdrawal-limit policy API**: `getKycWithdrawalLimits` / `updateKycWithdrawalLimits` (admin), validated (review < pass, non-negative, sane caps), audited, versioned. See §7.
6. **Screening**: `runScreening(profileId)` matches name + DOB against the ingested government lists (a scheduled/cached table), writes `kyc_screening_results`, feeds `kyc_risk_scores` weights already defined in `kyc_risk_rules`.
7. **Admin config API**: expand `getAdminKycSettings` / `updateAdminKycSettings` to cover stage enable/require flags, challenge catalogue, camera instruction copy, provider strategies, rejection reasons, risk rules, retention, and withdrawal limits — all validated, all audited, all **live** (drop the `draftOnly` flag).
8. **Audit**: every new mutation appends to the hash chain via the existing `audit()` helper.

---

## 6. Customer portal (the guided live camera)

New component `client/src/components/kyc/FaceCaptureGuide.tsx` (+ document equivalent), using `getUserMedia`:

- **Permission & fallback**: request camera; if denied/unavailable, offer a documented fallback path and never mark the stage verified.
- **Live positioning instructions** driven by MediaPipe Face Landmarker:
  - "Centre your face" (bounds check), "Move closer / move back" (face-box size), "Hold still" (motion damping), "Too dark / bright" (luma check), "Only one face" (multi-face reject), "Remove glasses/hat if flagged".
  - On-screen oval/guide mask + real-time hint text sourced from `kyc_capture_instructions` (admin-editable).
- **Active liveness challenge**: random order of 2–3 prompts (blink via `eyeBlink*` blendshapes, turn left/right via head-pose yaw, smile via `mouthSmile*`), each verified client-side and re-validated server-side against submitted timings/blendshape peaks.
- **Capture**: attempt counter, quality gates, then capture a still selfie + a short clip (MediaRecorder/WebM), upload both via `storagePut`, compute the face-api embedding, and submit verdicts. Uploads follow the retention policy (raw short-lived).
- **Document capture**: camera or file; live edge/glare hints; OCR + MRZ in-browser; upload the image; submit metadata.
- **Accessibility**: keyboard/aria, screen-reader instructions, reduced-motion mode, mobile rear/front camera selection.

The existing `KycCenter.tsx` stepper, consent gate, and stage cards are retained; the document and face cards are replaced with the real capture components and the demo buttons removed.

---

## 7. KYC-gated withdrawal limits (owner-directed)

**Change in policy.** Withdrawals are currently unconditional (a prior decision removed the KYC/2FA/account-status gates). The owner now wants KYC to **unlock higher withdrawal limits**. This reverses that decision and is recorded as an owner-approved change.

Design:

- Limits are defined **per KYC level** (L0–L4) **and** for the unverified base tier, **per currency** (or a USD-equivalent fallback), with **per-transaction / daily / monthly** ceilings — every dimension admin-editable.
- Enforcement point: `getCustomerPayoutEligibility` + `createCustomerPayoutRequest` in `server/db.ts`. Compute the customer's effective limit for the requested currency, compare against the requested amount **and** rolling daily/monthly totals from `payout_requests`, and fail closed with a clear reason (`KYC_LIMIT_EXCEEDED` / `KYC_REQUIRED_FOR_AMOUNT`) when exceeded.
- **Safe default**: a global `enforce` flag defaults to **off** on rollout (preserves current behaviour) and is turned on by the administrator once the limit table is populated. When off, behaviour is unchanged.
- Customer UX: the withdrawal screen shows the current limit for their level and "Verify your identity to raise your limit", deep-linking into the KYC journey. The KYC hero card states the unlocked limit.
- `kyc_stage_requirements.transactionLimitMinor` (currently dead) is either wired into this model or dropped, so the two limit systems do not coexist.

---

## 8. Administrator portal (everything controllable)

Extend `AdminKycControlCenter.tsx` (new "Access & Limits" and "Capture & Providers" regions):

- **Stage builder**: enable/disable and mark-required each stage; stage dependencies; per-country / per-account-type overrides (tables already exist).
- **Withdrawal limits editor**: per-level × per-currency transaction/daily/monthly ceilings + the unverified base + global enforce toggle. Live preview of what a each level unlocks.
- **Capture & providers**: choose strategy per capability; enable/disable each liveness challenge and reorder it; edit the camera instruction copy; set face-match pass/review thresholds; retention; review SLA.
- **Risk & rejection**: `kyc_risk_rules` weights and `kyc_rejection_reasons` labels.
- **Review queue & audit**: already present; keep.
- Remove the "draft-only / customer flow pending" banners and the `draftOnly` flag once controls are live.

---

## 9. Decisions to confirm (recommended defaults in brackets)

1. **Enforce the withdrawal gate?** This reverses the "unconditional withdrawal" decision. [Recommended: ship the engine + admin toggle, **default off**, turn on explicitly.]
2. **Base (unverified) withdrawal limit** and whether L0/L1 are restricted at all. [Recommended: a low, admin-set base; KYC raises it.]
3. **Limits currency model** — per-currency rows vs one USD-equivalent limit. [Recommended: per-currency rows with a USD-equivalent fallback, integer minor units.]
4. **Liveness strength vs. cost** — active-challenge-only (free, browser) vs. adding an ONNX passive anti-spoof later. [Recommended: active challenge now; ONNX PAD as an optional phase.]
5. **Screening source** — direct government lists only (no restrictions). [Recommended: yes.]
6. **Biometric retention** — how long selfie/clip are kept. [Recommended: raw ≤ 1 day, per existing policy; results long-lived.]

---

## 10. Phased plan

- **Phase 0 — Decisions & scaffold.** Confirm §9; add the new tables + registry entries; remove `demoOnly`.
- **Phase 1 — Guided camera + liveness (customer).** MediaPipe self-hosted; positioning instructions; active challenge; server verdict ingest; audit.
- **Phase 2 — Document capture + OCR/MRZ + face match.** Real upload via `storage.ts`; tesseract.js + `mrz` + face-api; duplicate/consistency checks.
- **Phase 3 — Withdrawal-limit engine + enforcement.** Tables, admin API, `getCustomerPayoutEligibility`/`createCustomerPayoutRequest` gate, customer UI messaging.
- **Phase 4 — Admin control plane.** Live settings for stages, providers, challenges, instructions, thresholds, retention, limits, risk, rejection reasons.
- **Phase 5 — Screening & risk scoring.** Government-list ingestion, `runScreening`, risk weights.
- **Phase 6 — Hardening.** Rate limits, idempotency, replay/tamper resistance, retention jobs, accessibility, mobile QA, contract tests, docs. *(Implemented — see `progress.md`, 2026-12-15.)*

---

## 11. Test & verification strategy

- **Unit/contract tests** (Vitest) for every validator, limit calculation, MRZ check-digit, blendshape/challenge evaluation, and threshold edge case; source-contract tests follow the existing `*.contract.test.ts` convention.
- **Migrations**: journal adjacency + guarded-migrate reconciliation tests (pattern: `scripts/customer-controls-schema-repair.test.mjs`).
- **Integration (opt-in DB)** for the withdrawal-limit gate against real `payout_requests`.
- **Manual camera QA matrix**: permission denied, no camera, poor light, multiple faces, glasses/hat, mobile front/rear, reduced motion.
- **Security review**: confirm no raw biometric leaves the tenant; confirm the client cannot self-verify; confirm audit-chain continuity.

---

## 12. Out of scope

- Commercial/vendor KYC integrations (contradicts the "no restrictions" requirement).
- Claiming regulatory certification / market-grade PAD.
- Changes to trading, deposits, mining, or tenders.
