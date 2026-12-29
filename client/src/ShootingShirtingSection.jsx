import React, { useState, useEffect } from "react";
import {
  FABRIC_LANGUAGE_STORAGE_KEY,
  SHOOTING_SHIRTING_TRANSLATIONS,
} from "./shootingShirtingContent";
import { FALLBACK_GARMENT_IMAGE } from "./api";

const readStoredLanguage = () => {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem(FABRIC_LANGUAGE_STORAGE_KEY);
    return saved === "gu" ? "gu" : "en";
  } catch {
    return "en";
  }
};

function ShootingShirtingSection({
  language: controlledLanguage,
  onChangeLanguage,
  onVisitShop,
}) {
  const [internalLanguage, setInternalLanguage] = useState(readStoredLanguage);
  const lang = controlledLanguage === "gu" || controlledLanguage === "en"
    ? controlledLanguage
    : internalLanguage;

  useEffect(() => {
    if (controlledLanguage === "gu" || controlledLanguage === "en") {
      setInternalLanguage(controlledLanguage);
    }
  }, [controlledLanguage]);

  const handleLanguageChange = (nextLang) => {
    const normalized = nextLang === "gu" ? "gu" : "en";
    setInternalLanguage(normalized);
    try {
      window.localStorage.setItem(FABRIC_LANGUAGE_STORAGE_KEY, normalized);
    } catch {}
    if (typeof onChangeLanguage === "function") {
      onChangeLanguage(normalized);
    }
  };

  const t = SHOOTING_SHIRTING_TRANSLATIONS[lang] || SHOOTING_SHIRTING_TRANSLATIONS.en;
  const publicBase = process.env.PUBLIC_URL || "";

  const handleImageFallback = (e) => {
    e.currentTarget.onerror = null;
    e.currentTarget.src = FALLBACK_GARMENT_IMAGE;
  };

  return (
    <section
      className={`shooting-shirting-section ${lang === "gu" ? "is-gujarati" : ""}`}
      lang={t.langCode}
      aria-label={t.heading}
    >
      <div className="ss-top-bar">
        <span className="ss-eyebrow">{t.eyebrow}</span>

        <div className="ss-lang-toggle" role="group" aria-label="Language toggle">
          <button
            type="button"
            className={`ss-lang-btn ${lang === "en" ? "active" : ""}`}
            aria-pressed={lang === "en"}
            onClick={() => handleLanguageChange("en")}
          >
            English
          </button>
          <span className="ss-lang-sep" aria-hidden="true">|</span>
          <button
            type="button"
            className={`ss-lang-btn ${lang === "gu" ? "active" : ""}`}
            aria-pressed={lang === "gu"}
            onClick={() => handleLanguageChange("gu")}
          >
            ગુજરાતી
          </button>
        </div>
      </div>

      <div className="ss-layout-grid">
        <div className="ss-visual-col">
          <figure className="ss-photo-card primary">
            <div className="ss-photo-wrap">
              <picture>
                <source srcSet={`${publicBase}/catalog-img/shooting-fabrics.avif`} type="image/avif" />
                <source srcSet={`${publicBase}/catalog-img/shooting-fabrics.webp`} type="image/webp" />
                <img
                  src={`${publicBase}/catalog-img/shooting-fabrics.jpg`}
                  alt={t.primaryImageAlt}
                  width="1152"
                  height="864"
                  onError={handleImageFallback}
                  loading="eager"
                  fetchpriority="high"
                  decoding="async"
                />
              </picture>
              <span className="ss-price-ribbon">{t.priceBadge}</span>
            </div>
            <figcaption>{t.primaryCaption}</figcaption>
          </figure>
        </div>

        <div className="ss-content-col">
          <h2 className="ss-heading">{t.heading}</h2>
          <p className="ss-description">{t.description}</p>

          <div className="ss-price-banner">
            <div className="ss-price-header">
              <span className="ss-price-range-tag">{t.priceBadge}</span>
              <strong className="ss-price-headline">{t.priceHeadline}</strong>
            </div>
            <ul className="ss-highlights-list">
              {t.highlights.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="ss-primary-cta-row">
            <button
              type="button"
              className="ss-cta-btn"
              onClick={() => {
                if (typeof onVisitShop === "function") onVisitShop();
              }}
            >
              {t.ctaButton}
            </button>
          </div>

          <p className="ss-supporting-text">{t.supportingText}</p>
        </div>
      </div>
    </section>
  );
}

export default ShootingShirtingSection;
