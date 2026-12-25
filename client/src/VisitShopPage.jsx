import React, { useState, useEffect } from "react";
import { authApi } from "./api";
import {
  SHOP_NAME,
  SHOP_ADDRESS,
  SHOP_ADDRESS_EN,
  SHOP_ADDRESS_GU,
  SHOP_PHONE,
  WHATSAPP_NUMBER,
  SHOP_HOURS,
  MAP_EMBED_URL,
  isShopFieldConfigured,
  getShopDirectionsUrl,
} from "./shopConfig";

const ALLOWED_CATEGORIES = [
  "Kurta",
  "Cord Set",
  "Shirt",
  "T-shirts",
  "Men's Track Pants",
  "Men's Shorts",
  "Men's Pyjama",
  "Men's Cargo Pants",
];
const TIME_SLOTS = [
  "10:30 AM",
  "12:00 PM",
  "02:00 PM",
  "04:00 PM",
  "06:00 PM",
  "07:30 PM",
];

const getTodayDateString = () => {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

function VisitShopPage({
  initialProduct = "",
  initialCategory = "Kurta",
  onBackToCatalog,
  isNativeApp = false,
}) {
  const safeInitialCat = ALLOWED_CATEGORIES.includes(initialCategory) ? initialCategory : "Kurta";
  const [form, setForm] = useState({
    name: "",
    mobile: "",
    preferredDate: getTodayDateString(),
    preferredTime: TIME_SLOTS[0],
    category: safeInitialCat,
    productName: initialProduct || "",
    message: initialProduct ? `I would like to try "${initialProduct}" in shop.` : "",
    website: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [submittedRecord, setSubmittedRecord] = useState(null);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      category: ALLOWED_CATEGORIES.includes(initialCategory) ? initialCategory : prev.category,
      productName: initialProduct || "",
      message: initialProduct
        ? `I would like to try "${initialProduct}" in shop.`
        : prev.productName
          ? ""
          : prev.message,
    }));
    setSubmittedRecord(null);
    setErrorMsg("");
  }, [initialProduct, initialCategory]);

  const showAddress = isShopFieldConfigured(SHOP_ADDRESS);
  const showHours = isShopFieldConfigured(SHOP_HOURS);
  const showMap = isShopFieldConfigured(MAP_EMBED_URL) && /^https?:\/\//i.test(MAP_EMBED_URL);
  const directionsUrl = getShopDirectionsUrl();
  const cleanPhoneHref = `tel:${SHOP_PHONE.replace(/[^+\d]/g, "")}`;
  const whatsappText = encodeURIComponent(
    initialProduct
      ? `Hello ${SHOP_NAME}! I want to visit your store to try "${initialProduct}".`
      : `Hello ${SHOP_NAME}! I would like to visit your store.`
  );
  const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${whatsappText}`;
  const externalTarget = isNativeApp ? undefined : "_blank";
  const externalRel = isNativeApp ? undefined : "noopener noreferrer";

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmittedRecord(null);

    const cleanName = form.name.trim();
    const digitsOnly = form.mobile.replace(/\D/g, "");
    const cleanMobile =
      digitsOnly.length === 12 && digitsOnly.startsWith("91")
        ? digitsOnly.slice(2)
        : digitsOnly.length === 11 && digitsOnly.startsWith("0")
          ? digitsOnly.slice(1)
          : digitsOnly;

    if (cleanName.length < 2 || cleanName.length > 80) {
      setErrorMsg("Please enter your full name (2–80 characters).");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setErrorMsg("Please enter a valid 10-digit Indian mobile number.");
      return;
    }
    const today = getTodayDateString();
    if (!form.preferredDate || form.preferredDate < today) {
      setErrorMsg("Please select today or a future visit date.");
      return;
    }
    if (!form.preferredTime) {
      setErrorMsg("Please choose a preferred time slot.");
      return;
    }
    if (!ALLOWED_CATEGORIES.includes(form.category)) {
      setErrorMsg("Please select a valid category.");
      return;
    }
    if (form.message.trim().length > 500) {
      setErrorMsg("Message must be 500 characters or fewer.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.post("/visit-requests", {
        name: cleanName,
        mobile: cleanMobile,
        preferredDate: form.preferredDate,
        preferredTime: form.preferredTime,
        category: form.category,
        productName: form.productName.trim(),
        message: form.message.trim(),
        website: form.website,
      });

      if (!res.data?.ok) {
        setErrorMsg("Could not confirm your visit request. Please try again.");
        return;
      }

      setSubmittedRecord(res.data.visitRequest || { name: cleanName, preferredDate: form.preferredDate, preferredTime: form.preferredTime });
      setForm({
        name: "",
        mobile: "",
        preferredDate: today,
        preferredTime: TIME_SLOTS[0],
        category: "Kurta",
        productName: "",
        message: "",
        website: "",
      });
    } catch (err) {
      setErrorMsg(err.response?.data?.error || err.message || "Unable to send request right now.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="visit-shop-page" aria-label="Visit Our Shop">
      <div className="visit-page-top">
        <button type="button" className="btn-back-store" onClick={onBackToCatalog}>
          ← Back to Shop Online
        </button>
        <div className="visit-heading-block">
          <span className="visit-eyebrow">In-Store Styling &amp; Trial</span>
          <h2>Visit {SHOP_NAME}</h2>
          <p>See the handloom fabrics up close, check your fit in person, and book a dedicated visit slot.</p>
        </div>
      </div>

      <div className="visit-shop-grid">
        <div className="visit-info-card">
          <h3>{SHOP_NAME} Showroom</h3>

          {showAddress && (
            <div className="visit-detail-item">
              <span className="visit-detail-label">Shop Address</span>
              <p className="visit-detail-value">{SHOP_ADDRESS_EN}</p>
              <p className="visit-detail-value" style={{ marginTop: "4px" }}>
                {SHOP_ADDRESS_GU}
              </p>
            </div>
          )}

          <div className="visit-detail-item">
            <span className="visit-detail-label">Phone &amp; WhatsApp</span>
            <p className="visit-detail-value">{SHOP_PHONE}</p>
          </div>

          {showHours && (
            <div className="visit-detail-item">
              <span className="visit-detail-label">Opening Hours</span>
              <p className="visit-detail-value">{SHOP_HOURS}</p>
            </div>
          )}

          <div className="visit-quick-actions">
            <a href={cleanPhoneHref} className="btn-visit-call">
              📞 Call Now
            </a>
            <a
              href={whatsappHref}
              target={externalTarget}
              rel={externalRel}
              className="btn-visit-whatsapp"
            >
              💬 WhatsApp Us
            </a>
            {directionsUrl && (
              <a
                href={directionsUrl}
                target={externalTarget}
                rel={externalRel}
                className="btn-visit-directions"
              >
                📍 Get Directions
              </a>
            )}
          </div>

          {showMap && (
            <div className="visit-map-wrap">
              <iframe
                title={`${SHOP_NAME} Store Location`}
                src={MAP_EMBED_URL}
                className="visit-map-frame"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>
          )}
        </div>

        <div className="visit-form-card">
          <h3>Book an In-Store Visit</h3>
          <p className="visit-form-sub">
            Reserve a quick fit session so we can keep your preferred styles ready.
          </p>

          {submittedRecord && (
            <div className="visit-success-box" role="status">
              <strong>Visit request sent!</strong>
              <p>
                Thank you, {submittedRecord.name}. Your visit for{" "}
                <b>{submittedRecord.preferredDate}</b> at <b>{submittedRecord.preferredTime}</b> has
                been recorded and our store team has been notified.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="visit-error-box" role="alert">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="visit-booking-form" noValidate>
            {/* Hidden honeypot field */}
            <input
              type="text"
              name="website"
              value={form.website}
              onChange={(e) => setForm({ ...form, website: e.target.value })}
              className="visit-honeypot-field"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
            />

            <div className="form-group">
              <label htmlFor="visit-name">Full Name *</label>
              <input
                id="visit-name"
                type="text"
                required
                maxLength={80}
                placeholder="Enter your name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label htmlFor="visit-mobile">Mobile Number (10 digits) *</label>
              <input
                id="visit-mobile"
                type="tel"
                inputMode="numeric"
                required
                maxLength={10}
                placeholder="e.g. 9876543210"
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })}
              />
            </div>

            <div className="visit-row-two">
              <div className="form-group">
                <label htmlFor="visit-date">Preferred Date *</label>
                <input
                  id="visit-date"
                  type="date"
                  required
                  min={getTodayDateString()}
                  value={form.preferredDate}
                  onChange={(e) => setForm({ ...form, preferredDate: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label htmlFor="visit-time">Preferred Time *</label>
                <select
                  id="visit-time"
                  required
                  value={form.preferredTime}
                  onChange={(e) => setForm({ ...form, preferredTime: e.target.value })}
                >
                  {TIME_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="visit-category">Category *</label>
              <select
                id="visit-category"
                required
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {ALLOWED_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {form.productName && (
              <div className="form-group">
                <label htmlFor="visit-product">Garment to Try</label>
                <input
                  id="visit-product"
                  type="text"
                  maxLength={120}
                  value={form.productName}
                  onChange={(e) => setForm({ ...form, productName: e.target.value })}
                />
              </div>
            )}

            <div className="form-group">
              <label htmlFor="visit-message">Message / Size Notes</label>
              <textarea
                id="visit-message"
                rows={3}
                maxLength={500}
                placeholder="Share preferred size or garment details..."
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
              />
            </div>

            <button type="submit" className="btn-visit-submit" disabled={submitting}>
              {submitting ? "Sending Request..." : "Request Shop Visit"}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

export default VisitShopPage;
