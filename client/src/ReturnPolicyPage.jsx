import React from "react";
import { SHOP_NAME, SHOP_PHONE, getShopDirectionsUrl } from "./shopConfig";

function ReturnPolicyPage({ onBackToStore, onVisitShop, isNativeApp = false }) {
  const cleanPhoneHref = `tel:${SHOP_PHONE.replace(/[^+\d]/g, "")}`;
  const directionsUrl = getShopDirectionsUrl();
  const externalTarget = isNativeApp ? undefined : "_blank";
  const externalRel = isNativeApp ? undefined : "noopener noreferrer";

  return (
    <section className="visit-shop-page return-policy-page" aria-label="Return and Exchange Policy">
      <div className="visit-page-top">
        {onBackToStore && (
          <button type="button" className="btn-back-store" onClick={onBackToStore}>
            ← Back to Shop
          </button>
        )}
        <div className="visit-heading-block">
          <span className="visit-eyebrow">{SHOP_NAME} • Store Policy</span>
          <h1>Return and Exchange Policy</h1>
        </div>
      </div>

      <article className="visit-info-card return-policy-card">
        <div className="return-policy-points">
          <p className="return-policy-item">
            We do not accept returns for change of mind.
          </p>

          <p className="return-policy-item">
            Exchange for size or fit is available within 2 days of delivery. The item must be
            unused, unwashed and unaltered, with its tags and bill.
          </p>

          <p className="return-policy-item">
            If you receive a damaged, defective or wrong item, contact us within 2 days of
            delivery. We will replace it, or refund you if a replacement is not available.
          </p>

          <p className="return-policy-item">
            Delivery is available only in Vadnagar, pincode 384355.
          </p>

          <p className="return-policy-item return-policy-contact">
            To request an exchange or report a problem, call{" "}
            <a href={cleanPhoneHref} className="policy-phone-link">
              {SHOP_PHONE}
            </a>{" "}
            or visit our shop near Nagrik Bank, Mator Bajaar, Vadnagar 384355.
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

export default ReturnPolicyPage;
