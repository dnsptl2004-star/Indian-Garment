const fs = require("fs");
const path = require("path");

const BASE_URL = "https://indiangarment.vercel.app";
const API_PRODUCTS_URL =
  process.env.REACT_APP_API_URL
    ? `${String(process.env.REACT_APP_API_URL).replace(/\/+$/, "")}/api/products`
    : "https://indian-garment-5dyf.onrender.com/api/products";

const REMOVED_CATEGORIES = [
  "saree",
  "lehenga",
  "sherwani",
  "nehru jacket",
  "festive wear",
  "accessories",
];

function escapeHtml(value = "") {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeXml(value = "") {
  return escapeHtml(value);
}

function isRemovedCategory(text = "") {
  const lower = String(text || "").toLowerCase();
  return REMOVED_CATEGORIES.some((term) => lower.includes(term));
}

const PUBLIC_PRODUCT_FIELDS = [
  "_id",
  "name",
  "category",
  "price",
  "discountPrice",
  "sku",
  "img",
  "images",
  "description",
  "size",
  "brand",
  "fabric",
  "inStock",
  "ratings",
  "reviews",
];

function sanitizeSnapshotImageUrl(rawImg, productId, index = 0, version = null) {
  const clean = String(rawImg || "").trim();
  if (!clean || clean.includes("via.placeholder.com")) return "";
  if (clean.startsWith("data:image/")) {
    if (!productId) return "";
    const vSuffix = version ? `?v=${encodeURIComponent(String(version))}` : "";
    return index === 0
      ? `https://indian-garment-5dyf.onrender.com/api/products/${encodeURIComponent(productId)}/image${vSuffix}`
      : `https://indian-garment-5dyf.onrender.com/api/products/${encodeURIComponent(productId)}/image/${index}${vSuffix}`;
  }
  if (clean.startsWith("/api/")) {
    return `https://indian-garment-5dyf.onrender.com${clean}`;
  }
  if (/^https?:\/\//i.test(clean)) {
    return clean.replace(/^http:\/\//i, "https://");
  }
  return "";
}

function toPublicCatalogProduct(product) {
  if (!product || !product._id) return null;
  const id = String(product._id).trim();
  if (!id) return null;

  const out = {};
  for (const field of PUBLIC_PRODUCT_FIELDS) {
    if (product[field] !== undefined) {
      out[field] = product[field];
    }
  }
  out._id = id;
  out.name = String(product.name || "").trim();
  out.category = String(product.category || "Menswear").trim();
  out.price = Number(product.price || 0);
  out.discountPrice = Number(product.discountPrice || 0);
  out.sku = String(product.sku || "").trim();
  out.description = String(product.description || "").trim();
  out.size = Array.isArray(product.size) ? product.size.map((s) => String(s).trim()).filter(Boolean) : [];
  out.brand = String(product.brand || "").trim();
  out.fabric = String(product.fabric || "").trim();
  out.inStock = product.inStock !== false;
  out.ratings = Number(product.ratings || 0);
  out.reviews = Number(product.reviews || 0);

  const version = product.updatedAt ? new Date(product.updatedAt).getTime() : null;
  const normalizedImg = sanitizeSnapshotImageUrl(product.img, id, 0, version);
  const rawList = Array.isArray(product.images) ? product.images : [];
  const normalizedImages = [];
  if (normalizedImg) normalizedImages.push(normalizedImg);
  for (let i = 0; i < rawList.length; i += 1) {
    const resolved = sanitizeSnapshotImageUrl(rawList[i], id, i, version);
    if (resolved && !normalizedImages.includes(resolved)) {
      normalizedImages.push(resolved);
    }
  }
  out.img = normalizedImages[0] || "";
  out.images = normalizedImages;
  return out;
}

function serializeSnapshotScript(products, localThumbs = null) {
  const safeList = (Array.isArray(products) ? products : [])
    .map(toPublicCatalogProduct)
    .filter((p) => p && !isRemovedCategory(p.category) && !isRemovedCategory(p.name));
  const safeJson = JSON.stringify(safeList)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  let scripts = `<script>window.__CATALOG_SNAPSHOT__=${safeJson};</script>`;
  if (localThumbs && Object.keys(localThumbs).length > 0) {
    const thumbsJson = JSON.stringify(localThumbs)
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
    scripts += `\n  <script>window.__LOCAL_THUMBS__=${thumbsJson};</script>`;
  }
  return scripts;
}

const API_FETCH_TIMEOUT_MS = 60000;
const IMAGE_FETCH_TIMEOUT_MS = 30000;
const IMAGE_FETCH_CONCURRENCY = 3;

function normalizeImageCacheKey(url) {
  const clean = String(url || "").trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    parsed.searchParams.delete("w");
    parsed.searchParams.delete("fmt");
    parsed.searchParams.delete("_r");
    return parsed.toString();
  } catch {
    return clean;
  }
}

function buildResponsiveCacheKey(normalizedUrl, width) {
  if (!normalizedUrl) return "";
  if (!width || width >= 850) return normalizedUrl;
  return `${normalizedUrl}${normalizedUrl.includes("?") ? "&" : "?"}w=${width}`;
}

function resolveCachedThumbUrl(localThumbs, rawUrl, width = 480) {
  if (!localThumbs || !rawUrl) return "";
  const normalized = normalizeImageCacheKey(rawUrl);
  if (!normalized) return "";
  if (width <= 480) {
    const wKey = buildResponsiveCacheKey(normalized, 480);
    if (localThumbs[wKey]) return localThumbs[wKey];
  }
  if (localThumbs[normalized]) return localThumbs[normalized];
  return "";
}

async function fetchImageWithRetries(
  fetchImpl,
  url,
  { timeoutMs = IMAGE_FETCH_TIMEOUT_MS, maxRetries = 2, retryDelayMs = 1000 } = {}
) {
  let lastError = "unknown error";
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0 && retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
    }
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: "image/webp" },
        signal:
          typeof AbortSignal !== "undefined" && AbortSignal.timeout
            ? AbortSignal.timeout(timeoutMs)
            : undefined,
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const ct = String(res.headers.get("content-type") || "").toLowerCase();
      if (!ct.startsWith("image/")) {
        lastError = `unexpected content-type "${ct || "none"}"`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) {
        lastError = "empty image body";
        continue;
      }
      return { ok: true, buffer: buf };
    } catch (err) {
      lastError = err?.message || "network error";
    }
  }
  return { ok: false, reason: lastError };
}

async function cacheLocalProductImages(
  products,
  buildDir,
  {
    fetchImpl = (...args) => globalThis.fetch(...args),
    concurrency = IMAGE_FETCH_CONCURRENCY,
    timeoutMs = IMAGE_FETCH_TIMEOUT_MS,
    maxRetries = 2,
    retryDelayMs = 1000,
    logger = console,
  } = {}
) {
  const localThumbs = {};
  if (!buildDir || !Array.isArray(products) || products.length === 0) return localThumbs;

  const outDir = path.join(buildDir, "catalog-img", "products");
  fs.mkdirSync(outDir, { recursive: true });

  const jobs = [];
  const seenKeys = new Set();

  for (const product of products) {
    const id = String(product?._id || product?.id || "").trim();
    if (!id) continue;
    const urls = resolveProductImages(product);
    urls.forEach((rawUrl, idx) => {
      if (!rawUrl || !rawUrl.includes("/api/products/")) return;
      const normalized = normalizeImageCacheKey(rawUrl);
      if (!normalized) return;

      let versionTag = "1";
      try {
        const u = new URL(normalized);
        versionTag = (u.searchParams.get("v") || "1").replace(/[^a-zA-Z0-9_-]/g, "");
      } catch {}
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
      const slug = slugifyImageName(product?.name || "garment");

      // 1. Gallery / product-page image (full 850px quality, keyed by normalized URL with ?v=)
      if (!seenKeys.has(normalized)) {
        seenKeys.add(normalized);
        const galleryFile = `${slug}-${safeId}-${versionTag}-${idx}.webp`;
        jobs.push({
          productId: id,
          cacheKey: normalized,
          fetchUrl: normalized,
          publicPath: `/catalog-img/products/${galleryFile}`,
          filePath: path.join(outDir, galleryFile),
        });
      }

      // 2. Card / thumbnail-strip image (480px WebP, keyed by normalized URL + w=480)
      const w480Key = buildResponsiveCacheKey(normalized, 480);
      if (!seenKeys.has(w480Key)) {
        seenKeys.add(w480Key);
        const thumbFile = `${slug}-${safeId}-${versionTag}-${idx}-w480.webp`;
        jobs.push({
          productId: id,
          cacheKey: w480Key,
          fetchUrl: w480Key,
          publicPath: `/catalog-img/products/${thumbFile}`,
          filePath: path.join(outDir, thumbFile),
        });
      }
    });
  }

  for (let i = 0; i < jobs.length; i += concurrency) {
    const batch = jobs.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (job) => {
        const result = await fetchImageWithRetries(fetchImpl, job.fetchUrl, {
          timeoutMs,
          maxRetries,
          retryDelayMs,
        });
        if (result.ok) {
          fs.writeFileSync(job.filePath, result.buffer);
          localThumbs[job.cacheKey] = job.publicPath;
        } else if (logger && typeof logger.warn === "function") {
          logger.warn(
            `⚠️ [SEO IMAGE] Failed to cache photo for product ${job.productId} (${job.fetchUrl}) after ${1 + maxRetries} attempts: ${result.reason}`
          );
        }
      })
    );
  }

  return localThumbs;
}

function formatSnapshotAge(ageMs) {
  const ms = Math.max(0, Number(ageMs) || 0);
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${Math.max(1, mins)} minute(s)`;
  const hours = ms / 3600000;
  if (hours < 48) return `${hours.toFixed(1)} hour(s)`;
  const days = ms / 86400000;
  return `${days.toFixed(1)} day(s)`;
}

function filterPublicCatalog(list) {
  return (Array.isArray(list) ? list : []).filter(
    (p) => p && p._id && !isRemovedCategory(p.category) && !isRemovedCategory(p.name)
  );
}

function buildFactualProductDescription(product) {
  const explicit = String(product?.description || "").trim();
  if (explicit) return explicit;
  const parts = [];
  const name = String(product?.name || "").trim();
  const brand = String(product?.brand || "Indian Garment").trim();
  const fabric = String(product?.fabric || "").trim();
  const category = String(product?.category || "").trim();
  const sizes = Array.isArray(product?.size)
    ? product.size.map((s) => String(s).trim()).filter(Boolean)
    : [];
  if (name) parts.push(`${name} by ${brand}`);
  if (fabric) parts.push(`Fabric: ${fabric}`);
  if (category) parts.push(`Category: ${category}`);
  if (sizes.length > 0) parts.push(`Available sizes: ${sizes.join(", ")}`);
  return parts.join(". ").trim();
}

function buildProductTitle(product) {
  const cleanName = String(product?.name || "Garment").trim();
  const longTitle = `${cleanName} | Indian Fashion Vadnagar`;
  if (longTitle.length < 60) return longTitle;
  const shortTitle = `${cleanName} | Indian Fashion`;
  if (shortTitle.length < 60) return shortTitle;
  return `${cleanName.slice(0, 39).trimEnd()}... | Indian Fashion`;
}

function slugifyImageName(value = "") {
  const clean = String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return clean || "garment";
}

function isWebpImageUrl(url = "") {
  const lower = String(url || "").toLowerCase();
  return lower.includes(".webp") || lower.includes("/api/products/");
}

function resolveAbsoluteSeoImages(product, localThumbs = null, baseUrl = BASE_URL) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const rawList = resolveProductImages(product);
  const out = [];
  for (const rawUrl of rawList) {
    const cached = resolveCachedThumbUrl(localThumbs, rawUrl, 850);
    const resolved = cached
      ? cached.startsWith("http")
        ? cached
        : `${cleanBase}${cached.startsWith("/") ? "" : "/"}${cached}`
      : rawUrl;
    if (resolved && /^https:\/\//i.test(resolved) && !out.includes(resolved)) {
      out.push(resolved);
    }
  }
  return out;
}

function buildProductAltText(product) {
  const name = String(product?.name || "Garment").trim();
  const fabric = String(product?.fabric || "").trim();
  const category = String(product?.category || "Menswear").trim();
  return `${name}${fabric ? ` (${fabric})` : ""} - ${category} by Indian Garment`;
}

function buildProductMetaDescription(product) {
  const name = String(product?.name || "Garment").trim();
  const fabric = String(product?.fabric || "").trim();
  const price = Number(product?.price || 0);
  const desc = buildFactualProductDescription(product);
  const header = `${name}${fabric ? ` (${fabric})` : ""} at ₹${price.toLocaleString("en-IN")} from Ramanlal Somachandas Patel, Indian Fashion in Vadnagar (384355).`;
  let combined = desc && desc !== `${name} by Indian Garment` ? `${header} ${desc}` : header;
  if (combined.length < 120) {
    combined = `${combined} Order online for Vadnagar (384355) delivery or visit our shop in Mator Bazar.`;
  }
  return combined.length > 160 ? `${combined.slice(0, 157).trimEnd()}...` : combined;
}

function resolveProductImage(product) {
  const id = String(product?._id || product?.id || "").trim();
  const raw = String(product?.img || "").trim();
  if (raw && /^https?:\/\//i.test(raw) && !raw.includes("via.placeholder.com")) {
    return raw.replace(/^http:\/\//i, "https://");
  }
  if (raw && raw.startsWith("/api/")) {
    return `https://indian-garment-5dyf.onrender.com${raw}`;
  }
  if (id) {
    return `https://indian-garment-5dyf.onrender.com/api/products/${encodeURIComponent(id)}/image`;
  }
  return `${BASE_URL}/brand-logo.png`;
}

function resolveProductImages(product) {
  const list = [];
  const primary = resolveProductImage(product);
  if (primary) list.push(primary);
  const id = String(product?._id || product?.id || "").trim();
  const rawImages = Array.isArray(product?.images) ? product.images : [];
  rawImages.forEach((rawItem, idx) => {
    const resolved = sanitizeSnapshotImageUrl(rawItem, id, idx);
    if (resolved && !list.includes(resolved)) list.push(resolved);
  });
  return list;
}

function buildSitemapXml(products, baseUrl = BASE_URL, localThumbs = null) {
  const cleanBase = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const entries = [
    { loc: `${cleanBase}/`, changefreq: "daily", priority: "1.0" },
    { loc: `${cleanBase}/visit-shop`, changefreq: "weekly", priority: "0.8" },
    { loc: `${cleanBase}/return-policy`, changefreq: "monthly", priority: "0.6" },
    { loc: `${cleanBase}/privacy-policy`, changefreq: "monthly", priority: "0.5" },
    ...products.map((p) => ({
      loc: `${cleanBase}/product/${encodeURIComponent(String(p._id))}`,
      changefreq: "weekly",
      priority: "0.9",
      images: resolveAbsoluteSeoImages(p, localThumbs, cleanBase),
    })),
  ];

  const rows = entries
    .map((u) => {
      const imageXml =
        Array.isArray(u.images) && u.images.length
          ? "\n" +
            u.images
              .map(
                (imgUrl) =>
                  `    <image:image>\n      <image:loc>${escapeXml(imgUrl)}</image:loc>\n    </image:image>`
              )
              .join("\n")
          : "";
      return `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>${imageXml}\n  </url>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${rows}
</urlset>
`;
}

function prioritizeMainCss(html, buildDir = null) {
  const cssLinkRegex = /<link\b[^>]*href=(["'])(\/static\/css\/[^"']+\.css)\1[^>]*>/gi;
  const matchedTags = [];
  const stripped = String(html || "").replace(cssLinkRegex, (tag, _quote, href) => {
    matchedTags.push({ tag, href });
    return "";
  });
  if (!matchedTags.length) return String(html || "");

  const seenHref = new Set();
  const blocks = [];
  for (const { tag, href } of matchedTags) {
    if (seenHref.has(href)) continue;
    seenHref.add(href);

    if (buildDir) {
      const cssFilePath = path.join(buildDir, href.replace(/^\/+/, ""));
      if (fs.existsSync(cssFilePath)) {
        const cssText = fs.readFileSync(cssFilePath, "utf8").replace(/<\/style/gi, "<\\/style");
        if (cssText.trim()) {
          blocks.push(`<style data-inline-main="${escapeHtml(href)}">${cssText}</style>`);
          continue;
        }
      }
    }

    if (!/\brel=(["'])preload\1/i.test(tag)) {
      blocks.push(`<link rel="preload" as="style" href="${escapeHtml(href)}"/>${tag}`);
    } else {
      blocks.push(tag);
    }
  }

  const earlyBlock = blocks.join("");
  if (/<meta\b[^>]*\bname=(["'])google-site-verification\1[^>]*>/i.test(stripped)) {
    return stripped.replace(
      /(<meta\b[^>]*\bname=(["'])google-site-verification\2[^>]*>)/i,
      (_m, verificationTag) => `${verificationTag}${earlyBlock}`
    );
  }
  if (/<\/title>/i.test(stripped)) {
    return stripped.replace(/<\/title>/i, () => `</title>${earlyBlock}`);
  }
  return stripped.replace(/<\/head>/i, () => `${earlyBlock}</head>`);
}

function buildSeoHtml(
  baseHtml,
  {
    title,
    description,
    canonicalUrl,
    ogImage,
    ogType = "website",
    extraHeadHtml = "",
    initialBodyHtml = "",
    catalogSnapshot = null,
    localThumbs = null,
    buildDir = null,
  }
) {
  let html = prioritizeMainCss(String(baseHtml || ""), buildDir);
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeCanonical = escapeHtml(canonicalUrl);
  const resolvedOgImage = ogImage || `${BASE_URL}/brand-logo.png`;
  const safeImage = escapeHtml(resolvedOgImage);
  const safeOgType = escapeHtml(ogType);

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  html = html.replace(
    /<meta\b[^>]*\bname=(["'])description\1[^>]*>/i,
    `<meta name="description" content="${safeDesc}" />`
  );
  html = html.replace(
    /<link\b[^>]*\brel=(["'])canonical\1[^>]*>/i,
    `<link rel="canonical" href="${safeCanonical}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:type\1[^>]*>/i,
    `<meta property="og:type" content="${safeOgType}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:url\1[^>]*>/i,
    `<meta property="og:url" content="${safeCanonical}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:title\1[^>]*>/i,
    `<meta property="og:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:description\1[^>]*>/i,
    `<meta property="og:description" content="${safeDesc}" />`
  );
  const imageTypeTag = isWebpImageUrl(resolvedOgImage)
    ? `\n  <meta property="og:image:type" content="image/webp" />`
    : "";
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:image\1[^>]*>/i,
    `<meta property="og:image" content="${safeImage}" />`
  );
  if (/<meta\b[^>]*\bproperty=(["'])og:image:secure_url\1[^>]*>/i.test(html)) {
    html = html.replace(
      /<meta\b[^>]*\bproperty=(["'])og:image:secure_url\1[^>]*>/i,
      `<meta property="og:image:secure_url" content="${safeImage}" />${imageTypeTag}`
    );
  } else {
    html = html.replace(
      /<meta\b[^>]*\bproperty=(["'])og:image\1[^>]*>/i,
      `<meta property="og:image" content="${safeImage}" />\n  <meta property="og:image:secure_url" content="${safeImage}" />${imageTypeTag}`
    );
  }
  html = html.replace(
    /<meta\b[^>]*\bname=(["'])twitter:title\1[^>]*>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bname=(["'])twitter:description\1[^>]*>/i,
    `<meta name="twitter:description" content="${safeDesc}" />`
  );
  html = html.replace(
    /<meta\b[^>]*\bname=(["'])twitter:image\1[^>]*>/i,
    `<meta name="twitter:image" content="${safeImage}" />`
  );

  const snapshotScript = Array.isArray(catalogSnapshot)
    ? serializeSnapshotScript(catalogSnapshot, localThumbs)
    : "";
  const combinedExtraHead = [snapshotScript, extraHeadHtml].filter(Boolean).join("\n  ");
  if (combinedExtraHead) {
    html = html.replace(/<\/head>/i, () => `  ${combinedExtraHead}\n</head>`);
  }

  if (initialBodyHtml) {
    html = html.replace(
      /<div id=["']root["']><\/div>/i,
      `<div id="root">${initialBodyHtml}</div>`
    );
  }

  return html;
}

function wrapStorefrontShell(innerHtml) {
  return (
    `<header class="site-header"><div class="header-inner">` +
    `<a href="/" class="brand-logo"><picture><source srcset="/brand-logo-sm.avif" type="image/avif"/><source srcset="/brand-logo-sm.webp" type="image/webp"/><img src="/brand-logo.png" alt="Ramanlal Somachandas Patel - Indian Fashion" width="46" height="46" class="brand-logo-img"/></picture>` +
    `<div class="brand-text-wrap"><h1>INDIAN FASHION</h1><span>AUTHENTIC ETHNIC &amp; MODERN MENSWEAR</span></div></a>` +
    `<nav class="main-nav"><ul>` +
    `<li><a href="/">Buy Online</a></li>` +
    `<li><a href="/visit-shop">Visit Shop</a></li>` +
    `<li><a href="/return-policy">Return Policy</a></li>` +
    `<li><a href="/privacy-policy">Privacy Policy</a></li>` +
    `</ul></nav>` +
    `</div></header>` +
    `<main class="store-container">${innerHtml}</main>`
  );
}

function buildHomeInitialBody(products, localThumbs = null) {
  const itemsHtml = products
    .map((p, idx) => {
      const id = encodeURIComponent(String(p._id));
      const name = escapeHtml(p.name || "Garment");
      const price = Number(p.price || 0).toLocaleString("en-IN");
      const hasMrp = p.discountPrice && Number(p.discountPrice) > Number(p.price || 0);
      const mrp = hasMrp ? ` <span class="mrp">₹${Number(p.discountPrice).toLocaleString("en-IN")}</span>` : "";
      const desc = escapeHtml(buildFactualProductDescription(p));
      const stock = p.inStock === false ? "Out of Stock" : "In Stock";
      const rawImgUrl = resolveProductImage(p);
      const localThumb = resolveCachedThumbUrl(localThumbs, rawImgUrl, 480);
      const cardImgUrl =
        localThumb ||
        (rawImgUrl.includes("/api/products/")
          ? `${rawImgUrl}${rawImgUrl.includes("?") ? "&" : "?"}w=480`
          : rawImgUrl);
      const imgUrl = escapeHtml(cardImgUrl);
      const imgAlt = escapeHtml(buildProductAltText(p));
      const loadingAttr = idx < 2 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
      return (
        `<article class="product-card">` +
        `<div class="product-image-container"><a href="/product/${id}"><img src="${imgUrl}" alt="${imgAlt}" ${loadingAttr} decoding="async"/></a></div>` +
        `<div class="product-info">` +
        `<h3 class="product-title"><a href="/product/${id}">${name}</a></h3>` +
        `<div class="product-price-row"><span class="price">₹${price}</span>${mrp}</div>` +
        `<p class="product-desc">${stock} • ${desc}</p>` +
        `</div></article>`
      );
    })
    .join("");

  return wrapStorefrontShell(
    `<section class="store-hero-banner" aria-label="Indian Fashion Collection"><div class="hero-inner">` +
    `<span class="hero-eyebrow">Ramanlal Somachandas Patel • Fine Menswear</span>` +
    `<h2 class="hero-title">Crafted Ethnic &amp; Contemporary Menswear</h2>` +
    `<p class="hero-subtitle">Explore pure handloom kurtas, tailored cord sets, shirts, and unstitched kapad fabrics at Indian Fashion (Indian Garment • Indian Kapad / ઇન્ડિયન કાપડ) — Mator Bazar, Near Vadnagar Nagrik Sahakari Bank, Vadnagar 384355 • +918866398458.</p>` +
    `</div></section>` +
    `<section class="shop-choice-section" aria-label="Shopping Options">` +
    `<h2 class="shop-choice-heading">How would you like to shop?</h2>` +
    `<div class="shop-choice-grid">` +
    `<div class="shop-choice-card"><span class="shop-choice-tag">In-Store Trial</span><h3>Visit Shop</h3><p>See the fabric and try your size in person.</p><a href="/visit-shop" class="btn-shop-choice primary">Visit Our Shop</a></div>` +
    `<div class="shop-choice-card"><span class="shop-choice-tag">Doorstep Delivery</span><h3>Buy Online</h3><p>Order from home and get it delivered.</p><p class="delivery-area-note">Online delivery available only in Vadnagar (384355)</p><a href="#catalog-section" class="btn-shop-choice secondary">Shop Online</a></div>` +
    `</div></section>` +
    `<section class="shooting-shirting-section" lang="en" aria-label="Premium Shooting & Shirting Collection">` +
    `<div class="ss-layout-grid"><div class="ss-visual-col"><figure class="ss-photo-card primary"><div class="ss-photo-wrap">` +
    `<picture><source srcset="/catalog-img/shooting-fabrics.avif" type="image/avif"/><source srcset="/catalog-img/shooting-fabrics.webp" type="image/webp"/>` +
    `<img src="/catalog-img/shooting-fabrics.jpg" alt="Premium shooting suiting and crisp shirting fabric rolls neatly arranged at Indian Fashion showroom" width="1152" height="864" loading="eager" fetchpriority="high" decoding="async"/></picture>` +
    `<span class="ss-price-ribbon">₹300 – ₹1,200</span></div><figcaption>Unstitched Shooting &amp; Shirting Fabrics</figcaption></figure></div>` +
    `<div class="ss-content-col"><h2 class="ss-heading">Premium Shooting &amp; Shirting Collection</h2>` +
    `<p class="ss-description">Looking for quality shooting and shirting fabrics? Visit our shop and explore a wide range of premium fabrics at affordable prices.</p>` +
    `<div class="ss-price-banner"><div class="ss-price-header"><span class="ss-price-range-tag">₹300 – ₹1,200</span><strong class="ss-price-headline">Starting from ₹300 to ₹1,200</strong></div></div>` +
    `<a href="/visit-shop" class="ss-cta-btn">Visit Our Shop</a></div></div></section>` +
    `<section id="catalog-section" class="products-section" aria-label="Garment Collection">` +
    `<div class="section-header"><h2>Garment Collection (${products.length} items)</h2></div>` +
    `<div class="products-grid">${itemsHtml}</div></section>`
  );
}

function buildProductInitialBody(product, localThumbs = null) {
  const name = escapeHtml(product.name || "Garment");
  const price = Number(product.price || 0).toLocaleString("en-IN");
  const mrp =
    product.discountPrice && Number(product.discountPrice) > Number(product.price || 0)
      ? ` (MRP ₹${Number(product.discountPrice).toLocaleString("en-IN")})`
      : "";
  const desc = escapeHtml(buildFactualProductDescription(product));
  const fabric = escapeHtml(product.fabric || "Cotton");
  const category = escapeHtml(product.category || "Menswear");
  const sizes = Array.isArray(product.size) && product.size.length
    ? escapeHtml(product.size.join(", "))
    : "M, L, XL";
  const stock = product.inStock === false ? "Out of Stock" : "In Stock";
  const seoImages = resolveAbsoluteSeoImages(product, localThumbs, BASE_URL);
  const imgUrl = escapeHtml(seoImages[0] || resolveProductImage(product));
  const imgAlt = escapeHtml(buildProductAltText(product));

  return wrapStorefrontShell(
    `<section class="visit-shop-page"><article class="visit-info-card">` +
    `<img src="${imgUrl}" alt="${imgAlt}" width="360" loading="eager" fetchpriority="high" decoding="async" style="max-width:100%;height:auto;border-radius:10px"/>` +
    `<h2>${name}</h2><p><strong>Price:</strong> ₹${price}${mrp} — ${stock}</p>` +
    `<p><strong>Brand:</strong> Indian Garment • <strong>Category:</strong> ${category} • <strong>Fabric:</strong> ${fabric}</p>` +
    `<p><strong>Sizes:</strong> ${sizes}</p><p>${desc}</p>` +
    `<p>Online delivery available only in Vadnagar (384355) or visit our shop near Nagrik Bank, Mator Bazar, Vadnagar 384355.</p>` +
    `</article></section>`
  );
}

function buildProductJsonLd(product, canonicalUrl, localThumbs = null) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: String(product.name || "Garment"),
    url: canonicalUrl,
    description: buildFactualProductDescription(product),
    sku: String(product.sku || product._id || ""),
    category: String(product.category || "Menswear"),
    ...(product.fabric ? { material: String(product.fabric) } : {}),
    image: resolveAbsoluteSeoImages(product, localThumbs, BASE_URL),
    brand: {
      "@type": "Brand",
      name: String(product.brand || "Indian Garment"),
    },
    offers: {
      "@type": "Offer",
      url: canonicalUrl,
      priceCurrency: "INR",
      price: Number(product.price || 0),
      availability:
        product.inStock === false
          ? "https://schema.org/OutOfStock"
          : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
    },
  };
  return `<script type="application/ld+json">${JSON.stringify(schema)}</script>`;
}

async function fetchCatalogSnapshot(
  seedPath,
  {
    apiUrl = API_PRODUCTS_URL,
    fetchImpl = (...args) => globalThis.fetch(...args),
    logger = console,
    timeoutMs = API_FETCH_TIMEOUT_MS,
    maxRetries = 3,
    retryDelayMs = 2000,
  } = {}
) {
  let apiReason = "";
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0 && retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
    }
    try {
      const res = await fetchImpl(apiUrl, {
        signal:
          typeof AbortSignal !== "undefined" && AbortSignal.timeout
            ? AbortSignal.timeout(timeoutMs)
            : undefined,
      });
      if (res.ok) {
        const liveData = await res.json();
        const hasValidArray = Array.isArray(liveData) || (liveData && Array.isArray(liveData.products));
        if (hasValidArray) {
          const liveList = Array.isArray(liveData) ? liveData : liveData.products;
          const cleanLive = filterPublicCatalog(liveList).map(toPublicCatalogProduct).filter(Boolean);
          return { products: cleanLive, source: "api", seedTimestamp: null, seedAgeText: null };
        }
        apiReason = "unexpected API payload";
        break;
      }
      apiReason = `HTTP ${res.status}`;
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxRetries) {
        if (logger && typeof logger.warn === "function") {
          logger.warn(`⏳ [SEO BUILD] Render API returned ${apiReason}; waking retry ${attempt + 1}/${maxRetries}...`);
        }
        continue;
      }
      break;
    } catch (err) {
      apiReason = err?.message || "network error";
      if (attempt < maxRetries) {
        if (logger && typeof logger.warn === "function") {
          logger.warn(`⏳ [SEO BUILD] Render API unavailable (${apiReason}); retry ${attempt + 1}/${maxRetries}...`);
        }
        continue;
      }
    }
  }

  let seedProducts = [];
  let seedTimestamp = null;
  let seedAgeText = "unknown age";
  if (fs.existsSync(seedPath)) {
    try {
      const stat = fs.statSync(seedPath);
      seedTimestamp = stat.mtime.toISOString();
      seedAgeText = formatSnapshotAge(Date.now() - stat.mtimeMs);
      const parsed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
      seedProducts = filterPublicCatalog(parsed).map(toPublicCatalogProduct).filter(Boolean);
    } catch {}
  }

  logger.warn(
    `⚠️ [SEO BUILD] Could not reach live API (${apiReason || "unavailable"}); using catalog-seed.json snapshot from ${seedTimestamp || "unknown time"} (${seedAgeText} old). Prices and stock reflect that snapshot.`
  );
  return { products: seedProducts, source: "seed", seedTimestamp, seedAgeText };
}

async function runBuildSeo({
  buildDir = path.resolve(__dirname, "..", "build"),
  seedPath = path.resolve(__dirname, "..", "public", "catalog-seed.json"),
} = {}) {
  const indexHtmlPath = path.join(buildDir, "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`Missing build/index.html at ${indexHtmlPath}`);
  }

  const rawBaseHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const baseHtml = prioritizeMainCss(rawBaseHtml, buildDir);
  const { products, source, seedTimestamp, seedAgeText } = await fetchCatalogSnapshot(seedPath);
  const localThumbs = source === "api" ? await cacheLocalProductImages(products, buildDir) : {};
  const cachedThumbCount = Object.keys(localThumbs).length;

  // 1. Write sitemap.xml with all public pages, /product/<id> URLs, and product images
  fs.writeFileSync(
    path.join(buildDir, "sitemap.xml"),
    buildSitemapXml(products, BASE_URL, localThumbs),
    "utf8"
  );

  // 2. Write Home (build/index.html) with embedded initial product names, prices & descriptions
  const homeTitle = "Indian Fashion | Men's Clothing Shop in Vadnagar";
  const homeDesc =
    "Ramanlal Somachandas Patel, Indian Fashion: men's kurtas, shirts, t-shirts, cord sets & track pants in Mator Bazar, Vadnagar. Visit or order.";
  const homeHtml = buildSeoHtml(baseHtml, {
    title: homeTitle,
    description: homeDesc,
    canonicalUrl: `${BASE_URL}/`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: buildHomeInitialBody(products, localThumbs),
  });
  fs.writeFileSync(indexHtmlPath, homeHtml, "utf8");

  // 3. Write static pre-rendered /visit-shop.html
  const visitHtml = buildSeoHtml(baseHtml, {
    title: "Visit Our Shop in Vadnagar | Indian Fashion",
    description:
      "Visit Indian Fashion near Nagrik Bank, Mator Bazar, Vadnagar 384355 to try garments and Shooting & Shirting fabrics in person. Call +918866398458.",
    canonicalUrl: `${BASE_URL}/visit-shop`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page"><article class="visit-info-card"><h2>Visit Indian Fashion in Vadnagar</h2><p><strong>Business Name:</strong> Ramanlal Somachandas Patel, Indian Fashion (Indian Garment • Indian Kapad / ઇન્ડિયન કાપડ)</p><p><strong>Address:</strong> Mator Bazar, Near Vadnagar Nagrik Sahakari Bank, Vadnagar, Gujarat 384355</p><p><strong>Opening Hours:</strong> Monday to Saturday: 9:00 AM to 7:30 PM | Sunday: Closed</p><p><strong>Phone / WhatsApp:</strong> +918866398458</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "visit-shop.html"), visitHtml, "utf8");

  // 4. Write static pre-rendered /return-policy.html
  const returnPolicyHtml = buildSeoHtml(baseHtml, {
    title: "Return and Exchange Policy | Indian Fashion Vadnagar",
    description:
      "No change-of-mind returns. 2-day exchange for size or fit with tags and bill, or replacement/refund for damaged, defective or wrong items in Vadnagar.",
    canonicalUrl: `${BASE_URL}/return-policy`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page return-policy-page"><article class="visit-info-card return-policy-card"><h2>Return and Exchange Policy</h2><p>We do not accept returns for change of mind.</p><p>Exchange for size or fit is available within 2 days of delivery. The item must be unused, unwashed and unaltered, with its tags and bill.</p><p>If you receive a damaged, defective or wrong item, contact us within 2 days of delivery. We will replace it, or refund you if a replacement is not available.</p><p>Delivery is available only in Vadnagar, pincode 384355.</p><p>To request an exchange or report a problem, call +918866398458 or visit our shop near Nagrik Bank, Mator Bajaar, Vadnagar 384355.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "return-policy.html"), returnPolicyHtml, "utf8");

  // 4a. Write static pre-rendered /privacy-policy.html
  const privacyPolicyHtml = buildSeoHtml(baseHtml, {
    title: "Privacy Policy | Indian Fashion Vadnagar",
    description:
      "Privacy Policy for Ramanlal Somachandas Patel, Indian Fashion in Vadnagar 384355 covering account sign-in, orders, and visit requests.",
    canonicalUrl: `${BASE_URL}/privacy-policy`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page return-policy-page"><article class="visit-info-card return-policy-card"><h2>Privacy Policy</h2><p>Ramanlal Somachandas Patel, Indian Fashion collects customer name, email, phone number, and Vadnagar (384355) delivery address solely for account sign-in, order fulfillment, and shop visit scheduling. Contact +918866398458.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "privacy-policy.html"), privacyPolicyHtml, "utf8");

  // 4b. Write static shells for /order-success and /settings
  const orderSuccessHtml = buildSeoHtml(baseHtml, {
    title: "Order Confirmed | Indian Fashion Vadnagar",
    description:
      "Order confirmation for your recent online purchase at Ramanlal Somachandas Patel, Indian Fashion, Mator Bazar, Vadnagar 384355.",
    canonicalUrl: `${BASE_URL}/order-success`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page"><article class="visit-info-card"><h2>Order Confirmation</h2><p>Confirmed orders at Ramanlal Somachandas Patel, Indian Fashion are displayed after checkout completion.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "order-success.html"), orderSuccessHtml, "utf8");

  const settingsHtml = buildSeoHtml(baseHtml, {
    title: "Settings | Indian Fashion Vadnagar",
    description:
      "Manage your Indian Fashion account, default garment size preferences, saved addresses, and Vadnagar (384355) local delivery availability.",
    canonicalUrl: `${BASE_URL}/settings`,
    catalogSnapshot: products,
    localThumbs,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page"><article class="visit-info-card"><h2>Settings</h2><p>Manage garment preferences and Vadnagar (384355) delivery options.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "settings.html"), settingsHtml, "utf8");

  // 5. Write per-product HTML at build/product/<id>.html (cleanUrls: true serves /product/<id> directly)
  const productOutDir = path.join(buildDir, "product");
  fs.mkdirSync(productOutDir, { recursive: true });
  for (const product of products) {
    const pid = String(product._id);
    const canonicalUrl = `${BASE_URL}/product/${encodeURIComponent(pid)}`;
    const seoImages = resolveAbsoluteSeoImages(product, localThumbs, BASE_URL);
    const productHtml = buildSeoHtml(baseHtml, {
      title: buildProductTitle(product),
      description: buildProductMetaDescription(product),
      canonicalUrl,
      ogType: "product",
      ogImage: seoImages[0] || resolveProductImage(product),
      catalogSnapshot: products,
      localThumbs,
      extraHeadHtml: buildProductJsonLd(product, canonicalUrl, localThumbs),
      initialBodyHtml: buildProductInitialBody(product, localThumbs),
    });
    fs.writeFileSync(path.join(productOutDir, `${pid}.html`), productHtml, "utf8");
  }

  console.log(
    `SEO pages generated (${source}${seedTimestamp ? ` ${seedTimestamp}, ${seedAgeText} old` : ""}): home, visit-shop, return-policy, sitemap.xml, ${products.length} product page(s), and ${cachedThumbCount} cached local thumb(s).`
  );
  return { count: products.length, source };
}

if (require.main === module) {
  runBuildSeo().catch((err) => {
    console.error("SEO generation failed:", err);
    process.exit(1);
  });
}

module.exports = {
  buildFactualProductDescription,
  buildProductMetaDescription,
  buildProductTitle,
  buildSeoHtml,
  buildSitemapXml,
  cacheLocalProductImages,
  fetchCatalogSnapshot,
  filterPublicCatalog,
  formatSnapshotAge,
  normalizeImageCacheKey,
  runBuildSeo,
  serializeSnapshotScript,
  toPublicCatalogProduct,
};
