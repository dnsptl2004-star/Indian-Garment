import React from "react";
import { SHOP_NAME, SHOP_ADDRESS_EN, SHOP_PHONE, getShopDirectionsUrl } from "./shopConfig";

function PrivacyPolicyPage({ onBackToStore, onVisitShop, isNativeApp = false }) {
  const cleanPhoneHref = `tel:${SHOP_PHONE.replace(/[^+\d]/g, "")}`;
  const directionsUrl = getShopDirectionsUrl();
  const externalTarget = isNativeApp ? undefined : "_blank";
  const externalRel = isNativeApp ? undefined : "noopener noreferrer";

  return (
    <section className="visit-shop-page return-policy-page" aria-label="Privacy Policy">
      <div className="visit-page-top">
        {onBackToStore && (
          <button type="button" className="btn-back-store" onClick={onBackToStore}>
            ← Back to Shop
          </button>
        )}
        <div className="visit-heading-block">
          <span className="visit-eyebrow">{SHOP_NAME} • Store Policy</span>
          <h1>Privacy Policy</h1>
        </div>
      </div>

      <article className="visit-info-card return-policy-card">
        <div className="return-policy-points">
          <p className="return-policy-item">
            <strong>1. Information We Collect:</strong> When you sign in, place an online order, or
            submit a shop visit request with {SHOP_NAME} (Ramanlal Somachandas Patel, Indian Fashion),
            we collect your name, email address, phone number, and Vadnagar (384355) delivery address.
            If you use Google Sign-In, we receive your basic Google profile name, email address, and
            profile photo to authenticate your account.
          </p>

          <p className="return-policy-item">
            <strong>2. How We Use Your Information:</strong> We use your details solely to manage your
            account, process and deliver orders within Vadnagar (384355), send order confirmation
            updates, and respond to in-store visit requests. We do not sell or rent your personal
            information to third parties.
          </p>

          <p className="return-policy-item">
            <strong>3. Data Storage &amp; Security:</strong> Your account and order records are stored
            securely on our backend servers, and session tokens stay on your device to keep you
            signed in. Authentication tokens issued by Google Sign-In are verified directly with
            Google before granting access.
          </p>

          <p className="return-policy-item">
            <strong>4. Contact &amp; Data Requests:</strong> To update or delete your account details,
            call{" "}
            <a href={cleanPhoneHref} className="policy-phone-link">
              {SHOP_PHONE}
            </a>{" "}
            or visit us at {SHOP_ADDRESS_EN}.
          </p>
        </div>

        <div className="return-policy-actions">
          <a href={cleanPhoneHref} className="btn-primary">
            Call Now ({SHOP_PHONE})
          </a>
          {onVisitShop && (
            <button type="button" className="btn-try-in-shop" onClick={onVisitShop}>
              Visit Our Shop
            </button>
          )}
          {directionsUrl && (
            <a
              href={directionsUrl}
              target={externalTarget}
              rel={externalRel}
              className="btn-outline"
            >
              Get Directions
            </a>
          )}
        </div>
      </article>
    </section>
  );
}

export default PrivacyPolicyPage;
