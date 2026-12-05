import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, Plus, Save, Trash2, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  MAX_PROMOTIONAL_BANNERS,
  MAX_ROTATION_DAYS,
  MAX_VISIBLE_BANNERS,
  MIN_ROTATION_DAYS,
  MIN_VISIBLE_BANNERS,
  isAllowedBannerImageSource,
  type PromotionalBanner,
} from "@shared/promotional-banners";

type BannerDraft = {
  id?: number;
  title: string;
  description: string;
  imageUrl: string;
  linkUrl: string;
  ctaLabel: string;
  displayOrder: number;
  isActive: boolean;
};

const EMPTY_DRAFT: BannerDraft = {
  title: "",
  description: "",
  imageUrl: "",
  linkUrl: "",
  ctaLabel: "",
  displayOrder: 0,
  isActive: true,
};

/**
 * Downscale and compress an uploaded image into a data URL small enough to
 * travel inside a tRPC mutation, so administrators can upload banner artwork
 * directly without a separate storage bucket.
 */
async function fileToBannerImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That image could not be read."));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("That image could not be decoded."));
    element.src = dataUrl;
  });
  const maxWidth = 1280;
  const scale = Math.min(1, maxWidth / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot prepare the image.");
  context.drawImage(image, 0, 0, width, height);
  let quality = 0.82;
  let output = canvas.toDataURL("image/jpeg", quality);
  while (output.length > 640_000 && quality > 0.4) {
    quality -= 0.12;
    output = canvas.toDataURL("image/jpeg", quality);
  }
  return output;
}

function toDraft(banner: PromotionalBanner): BannerDraft {
  return {
    id: banner.id,
    title: banner.title,
    description: banner.description,
    imageUrl: banner.imageUrl,
    linkUrl: banner.linkUrl,
    ctaLabel: banner.ctaLabel,
    displayOrder: banner.displayOrder,
    isActive: banner.isActive,
  };
}

export function AdminPromotionalBanners() {
  const state = trpc.adminOperations.promotionalBanners.useQuery();
  const bonusState = trpc.bonuses.state.useQuery();
  const utils = trpc.useUtils();
  const saveSettings = trpc.adminOperations.savePromotionalBannerSettings.useMutation();
  const saveBanner = trpc.adminOperations.savePromotionalBanner.useMutation();
  const deleteBanner = trpc.adminOperations.deletePromotionalBanner.useMutation();
  const saveBonusSettings = trpc.bonuses.saveSettings.useMutation();

  const [enabled, setEnabled] = useState(true);
  const [rotationCount, setRotationCount] = useState(6);
  const [rotationDays, setRotationDays] = useState(7);
  const [visibleCount, setVisibleCount] = useState(1);
  const [bonusEnabled, setBonusEnabled] = useState(true);
  const [bonusRevealCodes, setBonusRevealCodes] = useState(true);
  const [bonusHeadline, setBonusHeadline] = useState("Your bonus rewards");
  const [bonusSubheading, setBonusSubheading] = useState("");
  const [draft, setDraft] = useState<BannerDraft>(EMPTY_DRAFT);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const settings = state.data?.settings;
    if (!settings) return;
    setEnabled(settings.enabled);
    setRotationCount(settings.rotationCount);
    setRotationDays(settings.rotationDays);
    setVisibleCount(settings.visibleCount);
  }, [state.data]);

  useEffect(() => {
    const settings = bonusState.data?.settings;
    if (!settings) return;
    setBonusEnabled(settings.enabled);
    setBonusRevealCodes(settings.revealCodes);
    setBonusHeadline(settings.headline);
    setBonusSubheading(settings.subheading);
  }, [bonusState.data]);

  const banners = state.data?.banners ?? [];
  const busy = saveSettings.isPending || saveBanner.isPending || deleteBanner.isPending || saveBonusSettings.isPending;
  const disabled = state.isLoading || state.isError || busy;
  const bonusDisabled = bonusState.isLoading || bonusState.isError || busy;

  const persistSettings = async () => {
    setNotice("");
    setError("");
    try {
      await saveSettings.mutateAsync({ enabled, rotationCount, rotationDays, visibleCount });
      await utils.adminOperations.promotionalBanners.invalidate();
      setNotice("Rotation policy saved. The customer rail updates on its next load.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the rotation policy.");
    }
  };

  const persistBonusBanner = async () => {
    setNotice("");
    setError("");
    try {
      await saveBonusSettings.mutateAsync({
        enabled: bonusEnabled,
        headline: bonusHeadline.trim(),
        subheading: bonusSubheading.trim(),
        revealCodes: bonusRevealCodes,
      });
      await utils.bonuses.state.invalidate();
      setNotice("Bonus-claim banner saved. The customer rail reflects it on its next load.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the bonus-claim banner.");
    }
  };

  const persistBanner = async () => {
    setNotice("");
    setError("");
    try {
      await saveBanner.mutateAsync({
        id: draft.id,
        title: draft.title.trim(),
        description: draft.description.trim(),
        imageUrl: draft.imageUrl.trim(),
        linkUrl: draft.linkUrl.trim(),
        ctaLabel: draft.ctaLabel.trim(),
        displayOrder: draft.displayOrder,
        isActive: draft.isActive,
      });
      await utils.adminOperations.promotionalBanners.invalidate();
      setDraft(EMPTY_DRAFT);
      if (fileInput.current) fileInput.current.value = "";
      setNotice(draft.id ? "Banner updated." : "Banner added to the rotation.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the banner.");
    }
  };

  const removeBanner = async (banner: PromotionalBanner) => {
    setNotice("");
    setError("");
    try {
      await deleteBanner.mutateAsync({ id: banner.id });
      await utils.adminOperations.promotionalBanners.invalidate();
      if (draft.id === banner.id) setDraft(EMPTY_DRAFT);
      setNotice("Banner removed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove the banner.");
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const imageUrl = await fileToBannerImage(file);
      setDraft(current => ({ ...current, imageUrl }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare that image.");
    }
  };

  const canSaveBanner = Boolean(draft.title.trim()) && isAllowedBannerImageSource(draft.imageUrl) && !busy;
  const atCapacity = banners.length >= MAX_PROMOTIONAL_BANNERS && !draft.id;

  // How many days a customer sees before the rotation repeats: one set of
  // `visibleCount` banners changes every `rotationDays`.
  const rotationSteps = Math.max(1, Math.ceil(rotationCount / Math.max(MIN_VISIBLE_BANNERS, visibleCount)));
  const coverageDays = rotationSteps * rotationDays;

  return (
    <div className="portal-page arb-page arb-stack arb-promo-banners-admin">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Platform configuration · Banners &amp; promotions</div>
          <h1>Banners &amp; promotions</h1>
          <p>One place for every customer-rail banner: the rotating promotion advert (how many stay, how many rotate and the artwork itself) and the bonus-claim banner (its wording, visibility and whether claimable codes are shown).</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> {banners.length} / {MAX_PROMOTIONAL_BANNERS} banners</span>
      </div>

      {state.isLoading && <div className="settings-card" role="status">Loading banners…</div>}
      {state.isError && (
        <div className="settings-card" role="alert">
          <p>Banners could not be loaded. Retry before making changes.</p>
          <button type="button" className="primary-button" disabled={state.isFetching} onClick={() => void state.refetch()}>
            {state.isFetching ? "Retrying…" : "Retry loading banners"}
          </button>
        </div>
      )}

      <section className="settings-card">
        <div className="eyebrow">Rotation policy</div>
        <h2>How the customer banner rotates</h2>
        <p>Turn the banner on or off, choose how many banners are shown at the same time, how many stored banners take part in the rotation, and how many days each set stays before the rail switches on. Showing two or three at once fills more of the empty space under the menu, and with enough banners you can plan a full year of promotions.</p>
        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>Banner rotation</span>
            <select value={enabled ? "on" : "off"} disabled={disabled} onChange={event => setEnabled(event.target.value === "on")}>
              <option value="on">Enabled — rotating on the customer rail</option>
              <option value="off">Disabled — hidden from customers</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Banners shown at once ({MIN_VISIBLE_BANNERS}–{MAX_VISIBLE_BANNERS})</span>
            <select value={visibleCount} disabled={disabled} onChange={event => setVisibleCount(Number(event.target.value))}>
              <option value={1}>1 banner</option>
              <option value={2}>2 banners stacked</option>
              <option value={3}>3 banners stacked</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Banners in rotation (1–{MAX_PROMOTIONAL_BANNERS})</span>
            <input
              type="number"
              min={1}
              max={MAX_PROMOTIONAL_BANNERS}
              value={rotationCount}
              disabled={disabled}
              onChange={event => setRotationCount(Number(event.target.value))}
            />
          </label>
          <label className="arb-appearance-field">
            <span>Days each set stays ({MIN_ROTATION_DAYS}–{MAX_ROTATION_DAYS})</span>
            <input
              type="number"
              min={MIN_ROTATION_DAYS}
              max={MAX_ROTATION_DAYS}
              value={rotationDays}
              disabled={disabled}
              onChange={event => setRotationDays(Number(event.target.value))}
            />
          </label>
        </div>
        <p className="arb-promo-upload-hint">
          Showing {visibleCount} at a time across {rotationCount} {rotationCount === 1 ? "banner" : "banners"} in rotation ({rotationSteps} {rotationSteps === 1 ? "set" : "sets"}), each set stays {rotationDays} {rotationDays === 1 ? "day" : "days"} — about {coverageDays} days (≈{Math.max(1, Math.round(coverageDays / 30))} months) before the rotation repeats.
        </p>
        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={disabled} onClick={() => void persistSettings()}>
            <Save size={15} /> {saveSettings.isPending ? "Saving…" : "Save rotation policy"}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">Bonus-claim banner</div>
        <h2>How the customer bonus banner behaves</h2>
        <p>Switch the bonus programme banner on or off, choose the wording customers see on their rail, and decide whether claimable codes are shown openly or customers must enter them. The bonus codes themselves are designed under the left Bonus &amp; Promo Codes menu.</p>
        {bonusState.isLoading && <div className="settings-card" role="status">Loading the bonus banner policy…</div>}
        {bonusState.isError && (
          <div className="settings-card" role="alert">
            <p>The bonus banner policy could not be loaded. Retry before saving a change.</p>
            <button type="button" className="primary-button" disabled={bonusState.isFetching} onClick={() => void bonusState.refetch()}>
              {bonusState.isFetching ? "Retrying…" : "Retry loading"}
            </button>
          </div>
        )}
        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>Bonus programme banner</span>
            <select value={bonusEnabled ? "on" : "off"} disabled={bonusDisabled} onChange={(event) => setBonusEnabled(event.target.value === "on")}>
              <option value="on">Enabled — visible on the customer rail</option>
              <option value="off">Disabled — hidden from customers</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Reveal claimable codes</span>
            <select value={bonusRevealCodes ? "on" : "off"} disabled={bonusDisabled} onChange={(event) => setBonusRevealCodes(event.target.value === "on")}>
              <option value="on">Show the code with a Claim button</option>
              <option value="off">Require the customer to type the code</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Banner headline</span>
            <input type="text" maxLength={120} value={bonusHeadline} disabled={bonusDisabled} onChange={(event) => setBonusHeadline(event.target.value)} />
          </label>
          <label className="arb-appearance-field">
            <span>Banner subheading</span>
            <input type="text" maxLength={240} value={bonusSubheading} disabled={bonusDisabled} onChange={(event) => setBonusSubheading(event.target.value)} />
          </label>
        </div>
        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={bonusDisabled} onClick={() => void persistBonusBanner()}>
            <Save size={15} /> {saveBonusSettings.isPending ? "Saving…" : "Save bonus banner"}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">{draft.id ? "Edit banner" : "Add banner"}</div>
        <h2>{draft.id ? `Editing banner #${draft.id}` : "New promotional banner"}</h2>
        <p>Upload the image directly (it is resized for you), then set the headline, supporting line and optional button. Up to {MAX_PROMOTIONAL_BANNERS} banners can be stored.</p>
        <div className="arb-promo-editor">
          <div className="arb-promo-editor-preview" aria-hidden={!draft.imageUrl}>
            {draft.imageUrl && isAllowedBannerImageSource(draft.imageUrl) ? (
              <img src={draft.imageUrl} alt="" />
            ) : (
              <span><ImageIcon size={22} /> Image preview</span>
            )}
          </div>
          <div className="arb-promo-editor-fields">
            <label className="arb-appearance-field">
              <span>Banner image</span>
              <div className="arb-promo-upload-row">
                <button type="button" className="secondary-button" disabled={disabled} onClick={() => fileInput.current?.click()}>
                  <Upload size={14} /> Upload image
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={event => void handleUpload(event.target.files?.[0])}
                />
                <span className="arb-promo-upload-hint">or paste a URL below</span>
              </div>
            </label>
            <label className="arb-appearance-field">
              <span>Image URL</span>
              <input
                type="text"
                value={draft.imageUrl.startsWith("data:") ? "" : draft.imageUrl}
                placeholder={draft.imageUrl.startsWith("data:") ? "Uploaded image attached" : "https://… or /promotional/example.jpg"}
                disabled={disabled}
                onChange={event => setDraft(current => ({ ...current, imageUrl: event.target.value }))}
              />
            </label>
            <label className="arb-appearance-field">
              <span>Headline</span>
              <input type="text" maxLength={160} value={draft.title} disabled={disabled} onChange={event => setDraft(current => ({ ...current, title: event.target.value }))} />
            </label>
            <label className="arb-appearance-field">
              <span>Supporting line</span>
              <textarea rows={2} maxLength={600} value={draft.description} disabled={disabled} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} />
            </label>
            <div className="arb-promo-editor-row">
              <label className="arb-appearance-field">
                <span>Button label (optional)</span>
                <input type="text" maxLength={60} value={draft.ctaLabel} disabled={disabled} onChange={event => setDraft(current => ({ ...current, ctaLabel: event.target.value }))} />
              </label>
              <label className="arb-appearance-field">
                <span>Link (optional)</span>
                <input type="text" maxLength={500} value={draft.linkUrl} disabled={disabled} onChange={event => setDraft(current => ({ ...current, linkUrl: event.target.value }))} />
              </label>
            </div>
            <div className="arb-promo-editor-row">
              <label className="arb-appearance-field">
                <span>Display order</span>
                <input type="number" min={0} value={draft.displayOrder} disabled={disabled} onChange={event => setDraft(current => ({ ...current, displayOrder: Number(event.target.value) }))} />
              </label>
              <label className="arb-appearance-field arb-promo-checkbox">
                <span>Status</span>
                <span className="arb-promo-checkbox-row">
                  <input type="checkbox" checked={draft.isActive} disabled={disabled} onChange={event => setDraft(current => ({ ...current, isActive: event.target.checked }))} />
                  <span>Include in rotation</span>
                </span>
              </label>
            </div>
          </div>
        </div>
        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={!canSaveBanner || atCapacity} onClick={() => void persistBanner()}>
            {draft.id ? <Save size={15} /> : <Plus size={15} />} {saveBanner.isPending ? "Saving…" : draft.id ? "Save banner" : "Add banner"}
          </button>
          {draft.id && <button type="button" className="secondary-button" disabled={disabled} onClick={() => setDraft(EMPTY_DRAFT)}>Cancel edit</button>}
          {atCapacity && <p role="alert">You have reached {MAX_PROMOTIONAL_BANNERS} banners. Remove one before adding another.</p>}
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">Banner library</div>
        <h2>Stored banners</h2>
        <p>These banners rotate in the customer rail in display order, each staying for the configured number of days. Toggle one off to keep it stored but out of the rotation.</p>
        {banners.length === 0 && <div className="empty-state" role="status"><strong>No banners yet</strong><span>Add your first promotional banner above.</span></div>}
        <div className="arb-promo-library">
          {banners.map(banner => (
            <article key={banner.id} className={`arb-promo-card${banner.isActive ? "" : " is-inactive"}`}>
              <div className="arb-promo-card-image">
                <img src={banner.imageUrl} alt="" loading="lazy" />
                <span className="arb-promo-card-order">#{banner.displayOrder}</span>
                {!banner.isActive && <span className="arb-promo-card-off">Hidden</span>}
              </div>
              <div className="arb-promo-card-body">
                <strong>{banner.title}</strong>
                {banner.description && <small>{banner.description}</small>}
                <div className="arb-promo-card-actions">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(toDraft(banner))}>Edit</button>
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void removeBanner(banner)}>
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {notice && <p role="status" className="arb-promo-notice">{notice}</p>}
      {error && <p role="alert" className="arb-promo-error">{error}</p>}
    </div>
  );
}

export default AdminPromotionalBanners;
