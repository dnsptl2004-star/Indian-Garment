import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MERCHANT_SCOPE = "https://www.googleapis.com/auth/content";
export const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const MERCHANT_API_BASE = "https://merchantapi.googleapis.com";
const PLACEHOLDER_HOST = "via.placeholder.com";

export const REMOVED_CATEGORIES = [
  "saree",
  "lehenga",
  "sherwani",
  "nehru jacket",
  "festive wear",
  "accessories",
];

export function isRemovedCategory(text = "") {
  const lower = String(text || "").toLowerCase();
  return REMOVED_CATEGORIES.some((term) => lower.includes(term));
}

export function isHiddenCatalogProduct(product) {
  if (!product) return false;
  return isRemovedCategory(product.category) || isRemovedCategory(product.name);
}

let cachedAccessToken = null;
let cachedAccessTokenKey = "";
let cachedAccessTokenExp = 0;

export function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function resolveMerchantConfig(env = process.env) {
  const merchantId = String(env.GOOGLE_MERCHANT_ID || env.MERCHANT_ID || "").trim();
  const dataSourceId = String(
    env.GOOGLE_MERCHANT_DATA_SOURCE_ID || env.DATA_SOURCE_ID || ""
  ).trim();
  const serviceAccountJson = String(env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim();
  const serviceAccountKeyPath = String(
    env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH || env.GOOGLE_APPLICATION_CREDENTIALS || ""
  ).trim();
  const storeBaseUrl = String(
    env.STORE_BASE_URL || "https://indiangarment.vercel.app"
  )
    .trim()
    .replace(/\/+$/, "");
  const backendBaseUrl = String(
    env.BACKEND_PUBLIC_URL || "https://indian-garment-5dyf.onrender.com"
  )
    .trim()
    .replace(/\/+$/, "");

  return {
    merchantId,
    dataSourceId,
    serviceAccountJson,
    serviceAccountKeyPath,
    storeBaseUrl,
    backendBaseUrl,
  };
}

export function loadServiceAccountCredentials(cfg = resolveMerchantConfig()) {
  let rawText = "";
  if (cfg.serviceAccountJson) {
    const trimmed = cfg.serviceAccountJson.trim();
    if (trimmed.startsWith("{")) {
      rawText = trimmed;
    } else {
      rawText = Buffer.from(trimmed, "base64").toString("utf8");
    }
  } else if (cfg.serviceAccountKeyPath) {
    const resolved = path.resolve(cfg.serviceAccountKeyPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Service account JSON file not found at: ${cfg.serviceAccountKeyPath}`);
    }
    rawText = fs.readFileSync(resolved, "utf8");
  } else {
    throw new Error(
      "Missing service account credentials (set GOOGLE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_KEY_PATH)."
    );
  }

  const parsed = JSON.parse(rawText);
  if (!parsed?.client_email || !parsed?.private_key) {
    throw new Error("Service account JSON is missing client_email or private_key.");
  }
  return parsed;
}

export function isMerchantSyncConfigured(cfg = resolveMerchantConfig()) {
  if (!cfg.merchantId || !cfg.dataSourceId) return false;
  if (cfg.serviceAccountJson) return true;
  if (cfg.serviceAccountKeyPath) {
    try {
      return fs.existsSync(path.resolve(cfg.serviceAccountKeyPath));
    } catch {
      return false;
    }
  }
  return false;
}

export async function getServiceAccountAccessToken(cfg = resolveMerchantConfig()) {
  const creds = loadServiceAccountCredentials(cfg);
  const cacheIdentity = `${creds.client_email}:${creds.private_key_id || ""}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (cachedAccessToken && cachedAccessTokenKey === cacheIdentity && cachedAccessTokenExp - 60 > nowSec) {
    return cachedAccessToken;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: MERCHANT_SCOPE,
      aud: OAUTH_TOKEN_URL,
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  const signature = base64UrlEncode(signer.sign(creds.private_key));

  const res = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsignedJwt}.${signature}`,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `OAuth token request failed (${res.status}): ${data.error_description || data.error || "Unknown error"}`
    );
  }

  cachedAccessToken = data.access_token;
  cachedAccessTokenKey = cacheIdentity;
  cachedAccessTokenExp = nowSec + Number(data.expires_in || 3600);
  return cachedAccessToken;
}

export function resolvePublicImageUrl(rawImg, productId, index, backendBaseUrl) {
  const clean = String(rawImg || "").trim();
  if (!clean || clean.includes(PLACEHOLDER_HOST)) return "";
  if (clean.startsWith("data:image/")) {
    if (!backendBaseUrl) return "";
    return index === 0
      ? `${backendBaseUrl}/api/products/${productId}/image`
      : `${backendBaseUrl}/api/products/${productId}/image/${index}`;
  }
  if (clean.startsWith("/api/")) {
    return backendBaseUrl ? `${backendBaseUrl}${clean}` : "";
  }
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    return clean.replace(/^http:\/\//i, "https://");
  }
  return "";
}

export function toAmountMicros(inrValue) {
  const num = Number(inrValue);
  if (!Number.isFinite(num) || num <= 0) return "";
  return String(Math.round(num * 1_000_000));
}

export function buildFactualProductDescription(product) {
  const explicit = String(product?.description || "").trim();
  if (explicit) return explicit;

  const parts = [];
  const name = String(product?.name || "").trim();
  const brand = String(product?.brand || "").trim();
  const fabric = String(product?.fabric || "").trim();
  const category = String(product?.category || "").trim();
  const rawSizes = Array.isArray(product?.size)
    ? product.size
    : typeof product?.size === "string"
      ? product.size.split(",")
      : [];
  const sizes = rawSizes.map((s) => String(s).trim()).filter(Boolean);

  if (name) {
    parts.push(brand ? `${name} by ${brand}` : name);
  }
  if (fabric) parts.push(`Fabric: ${fabric}`);
  if (category) parts.push(`Category: ${category}`);
  if (sizes.length > 0) parts.push(`Available sizes: ${sizes.join(", ")}`);
  return parts.join(". ").trim();
}

export function buildMerchantProductPayload(product, storeBaseUrl, backendBaseUrl) {
  const id = String(product?._id || product?.id || "");
  const title = String(product?.name || "").trim();
  const description = buildFactualProductDescription(product);
  const brand = String(product?.brand || "").trim();
  const sku = String(product?.sku || "").trim();
  const offerId = sku || id;
  const priceNum = Number(product?.price);
  const discountNum = Number(product?.discountPrice);
  const material = String(product?.fabric || "").trim();

  const rawPhotos = [];
  if (typeof product?.img === "string" && product.img.trim()) {
    rawPhotos.push(product.img.trim());
  }
  if (Array.isArray(product?.images)) {
    for (const entry of product.images) {
      if (typeof entry === "string" && entry.trim() && !rawPhotos.includes(entry.trim())) {
        rawPhotos.push(entry.trim());
      }
    }
  }

  const resolvedPhotos = rawPhotos
    .map((src, idx) => resolvePublicImageUrl(src, id, idx, backendBaseUrl))
    .filter(Boolean);

  const imageLink = resolvedPhotos[0] || "";
  const additionalImageLinks = resolvedPhotos.slice(1, 10);
  const link = storeBaseUrl && id ? `${storeBaseUrl}/product/${encodeURIComponent(id)}` : "";

  const missingFields = [];
  if (!title) missingFields.push("name (title)");
  if (!description) missingFields.push("description");
  if (!brand) missingFields.push("brand");
  if (!imageLink) missingFields.push("img (valid non-placeholder image)");
  if (!Number.isFinite(priceNum) || priceNum <= 0) missingFields.push("price (> 0)");
  if (!link) missingFields.push("STORE_BASE_URL (for product link)");

  let priceObj = null;
  let salePriceObj = null;
  if (Number.isFinite(priceNum) && priceNum > 0) {
    if (Number.isFinite(discountNum) && discountNum > priceNum) {
      priceObj = { amountMicros: toAmountMicros(discountNum), currencyCode: "INR" };
      salePriceObj = { amountMicros: toAmountMicros(priceNum), currencyCode: "INR" };
    } else {
      priceObj = { amountMicros: toAmountMicros(priceNum), currencyCode: "INR" };
    }
  }

  const productAttributes = {
    title,
    description,
    link,
    imageLink,
    availability: product?.inStock === false ? "OUT_OF_STOCK" : "IN_STOCK",
    condition: "NEW",
    brand,
    ...(priceObj ? { price: priceObj } : {}),
    ...(salePriceObj ? { salePrice: salePriceObj } : {}),
    ...(material ? { material } : {}),
    ...(additionalImageLinks.length > 0 ? { additionalImageLinks } : {}),
  };

  return {
    id,
    offerId,
    name: title || "(unnamed)",
    missingFields,
    body: {
      offerId,
      contentLanguage: "en",
      feedLabel: "IN",
      productAttributes,
    },
  };
}

export function buildDataSourceName(merchantId, dataSourceId) {
  return dataSourceId.startsWith("accounts/")
    ? dataSourceId
    : `accounts/${merchantId}/dataSources/${dataSourceId}`;
}

export function buildProductInputIdSegment(offerId, contentLanguage = "en", feedLabel = "IN") {
  const raw = `${contentLanguage}~${feedLabel}~${offerId}`;
  return /^[A-Za-z0-9._-]+$/.test(offerId) ? raw : base64UrlEncode(raw);
}

export async function insertProductInput(merchantId, dataSourceId, accessToken, body) {
  const dataSourceName = buildDataSourceName(merchantId, dataSourceId);
  const url =
    `${MERCHANT_API_BASE}/products/v1/accounts/${encodeURIComponent(merchantId)}/productInputs:insert` +
    `?dataSource=${encodeURIComponent(dataSourceName)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, data: json || text };
}

export async function deleteProductInput(
  merchantId,
  dataSourceId,
  accessToken,
  offerId,
  contentLanguage = "en",
  feedLabel = "IN"
) {
  const dataSourceName = buildDataSourceName(merchantId, dataSourceId);
  const segment = buildProductInputIdSegment(offerId, contentLanguage, feedLabel);
  const url =
    `${MERCHANT_API_BASE}/products/v1/accounts/${encodeURIComponent(merchantId)}/productInputs/${encodeURIComponent(segment)}` +
    `?dataSource=${encodeURIComponent(dataSourceName)}`;

  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, data: json || text };
}

export async function syncProductToMerchant(product, options = {}) {
  const cfg = options.config || resolveMerchantConfig();
  if (!isMerchantSyncConfigured(cfg)) {
    return { status: "skipped", reason: "Merchant sync credentials not configured" };
  }

  if (isHiddenCatalogProduct(product)) {
    return {
      status: "skipped",
      id: String(product?._id || product?.id || ""),
      name: String(product?.name || "(unnamed)").trim() || "(unnamed)",
      reason: "Hidden/removed category (not shown on storefront)",
    };
  }

  const mapped = buildMerchantProductPayload(product, cfg.storeBaseUrl, cfg.backendBaseUrl);
  if (mapped.missingFields.length > 0) {
    return {
      status: "skipped",
      id: mapped.id,
      name: mapped.name,
      reason: `Missing required fields: ${mapped.missingFields.join(", ")}`,
    };
  }

  const token = options.accessToken || (await getServiceAccountAccessToken(cfg));
  const res = await insertProductInput(cfg.merchantId, cfg.dataSourceId, token, mapped.body);
  if (!res.ok) {
    return {
      status: "failed",
      id: mapped.id,
      name: mapped.name,
      httpStatus: res.status,
      error: typeof res.data === "string" ? res.data : JSON.stringify(res.data),
    };
  }

  return {
    status: "synced",
    id: mapped.id,
    name: mapped.name,
    httpStatus: res.status,
  };
}

export async function deleteProductFromMerchant(product, options = {}) {
  const cfg = options.config || resolveMerchantConfig();
  if (!isMerchantSyncConfigured(cfg)) {
    return { status: "skipped", reason: "Merchant sync credentials not configured" };
  }

  const id = String(product?._id || product?.id || "").trim();
  const offerId = String(product?.sku || "").trim() || id;
  if (!offerId) {
    return { status: "skipped", reason: "Missing product offerId" };
  }

  const token = options.accessToken || (await getServiceAccountAccessToken(cfg));
  const res = await deleteProductInput(cfg.merchantId, cfg.dataSourceId, token, offerId);
  if (res.status === 404) {
    return {
      status: "skipped",
      id,
      offerId,
      httpStatus: 404,
      reason: "Product not found in Merchant Center",
    };
  }
  if (!res.ok) {
    return {
      status: "failed",
      id,
      offerId,
      httpStatus: res.status,
      error: typeof res.data === "string" ? res.data : JSON.stringify(res.data),
    };
  }

  return {
    status: "deleted",
    id,
    offerId,
    httpStatus: res.status,
  };
}

export async function syncAllProductsToMerchant(ProductModel, options = {}) {
  const cfg = options.config || resolveMerchantConfig();
  if (!isMerchantSyncConfigured(cfg)) {
    return {
      status: "skipped",
      total: 0,
      synced: 0,
      failed: 0,
      skipped: 0,
      reason: "Merchant sync credentials not configured",
    };
  }

  const products = await ProductModel.find({}).sort({ createdAt: -1 }).lean();
  const token = options.accessToken || (await getServiceAccountAccessToken(cfg));

  let synced = 0;
  let failed = 0;
  let skipped = 0;
  const hiddenProducts = [];
  const errors = [];

  for (const product of products) {
    const res = await syncProductToMerchant(product, { config: cfg, accessToken: token });
    if (res.status === "synced") {
      synced += 1;
    } else if (res.status === "failed") {
      failed += 1;
      errors.push({ id: res.id, name: res.name, httpStatus: res.httpStatus, error: res.error });
    } else {
      skipped += 1;
      if (isHiddenCatalogProduct(product)) {
        hiddenProducts.push({
          id: res.id || String(product?._id || product?.id || ""),
          name: res.name || String(product?.name || "(unnamed)").trim() || "(unnamed)",
          category: String(product?.category || "").trim(),
        });
      }
    }
  }

  return {
    status: failed > 0 ? "partial" : "ok",
    total: products.length,
    synced,
    failed,
    skipped,
    hidden: hiddenProducts.length,
    hiddenProducts,
    errors,
  };
}
