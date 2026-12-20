/**
 * Global language switcher.
 *
 * A globe icon that opens a dropdown listing every language the platform
 * supports (the same catalogue the in-portal "Language & time" panel uses).
 * It reads and writes the app-wide language context, so the selection applies
 * to the whole site immediately — including the registration and sign-in pages
 * — and is remembered on the device across sign-out.
 *
 * `data-no-translate` keeps the picker's own labels in their native form so the
 * runtime translator never mangles the language names it lists.
 */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Globe2 } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageProvider";
import { findLanguage } from "@/i18n/languages";

export function LanguageGlobeMenu({
  variant = "portal",
  className = "",
}: {
  /** `auth` sits in the credential frame; `portal` sits in the header rail. */
  variant?: "auth" | "portal";
  className?: string;
}) {
  const { language, setLanguage, supported, translating, suggestedLanguage } = useLanguage();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = findLanguage(language) || supported[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (code: string) => {
    setLanguage(code);
    setOpen(false);
  };

  return (
    <div
      ref={rootRef}
      className={`lang-globe lang-globe--${variant}${className ? ` ${className}` : ""}`}
      data-no-translate
    >
      <button
        type="button"
        className="lang-globe-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Change language. Current language: ${current.label}`}
        title="Change language"
        onClick={() => setOpen(value => !value)}
      >
        <Globe2 size={18} aria-hidden="true" />
        <span className="lang-globe-current">{current.nativeLabel}</span>
        <ChevronDown size={14} className={`lang-globe-caret${open ? " is-open" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="lang-globe-menu" role="listbox" aria-label="Select a language">
          <div className="lang-globe-menu-head">
            <Globe2 size={14} aria-hidden="true" />
            <span>Choose your language</span>
            {translating && <em>applying…</em>}
          </div>
          <ul className="lang-globe-list">
            {supported.map(option => {
              const active = option.code === language;
              const suggested = !active && option.code === suggestedLanguage;
              return (
                <li key={option.code}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={active ? "is-active" : ""}
                    onClick={() => choose(option.code)}
                  >
                    <span className="lang-globe-name">
                      <strong>{option.nativeLabel}</strong>
                      {option.nativeLabel !== option.label && <small>{option.label}</small>}
                      {suggested && <small>Detected for your region</small>}
                    </span>
                    {active && <Check size={15} aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export default LanguageGlobeMenu;
