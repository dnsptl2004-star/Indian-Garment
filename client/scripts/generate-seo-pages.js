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
  const longTitle = `${cleanName} | Indian Garment Vadnagar`;
  if (longTitle.length < 60) return longTitle;
  const shortTitle = `${cleanName} | Indian Garment`;
  if (shortTitle.length < 60) return shortTitle;
  return `${cleanName.slice(0, 39).trimEnd()}... | Indian Garment`;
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

function buildSitemapXml(products, baseUrl = BASE_URL) {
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
    })),
  ];

  const rows = entries
    .map(
      (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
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
  { title, description, canonicalUrl, ogImage, extraHeadHtml = "", initialBodyHtml = "", buildDir = null }
) {
  let html = prioritizeMainCss(String(baseHtml || ""), buildDir);
  const safeTitle = escapeHtml(title);
  const safeDesc = escapeHtml(description);
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeImage = escapeHtml(ogImage || `${BASE_URL}/brand-logo.png`);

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
  html = html.replace(
    /<meta\b[^>]*\bproperty=(["'])og:image\1[^>]*>/i,
    `<meta property="og:image" content="${safeImage}" />`
  );

  if (extraHeadHtml) {
    html = html.replace(/<\/head>/i, `  ${extraHeadHtml}\n</head>`);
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
    `<a href="/" class="brand-logo"><img src="/brand-logo.png" alt="Ramanlal Somachandas Patel - Indian Fashion" class="brand-logo-img"/>` +
    `<div class="brand-text-wrap"><h1>INDIAN GARMENT</h1><span>AUTHENTIC ETHNIC &amp; MODERN MENSWEAR</span></div></a>` +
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

function buildHomeInitialBody(products) {
  const itemsHtml = products
    .map((p, idx) => {
      const id = encodeURIComponent(String(p._id));
      const name = escapeHtml(p.name || "Garment");
      const price = Number(p.price || 0).toLocaleString("en-IN");
      const hasMrp = p.discountPrice && Number(p.discountPrice) > Number(p.price || 0);
      const mrp = hasMrp ? ` <span class="mrp">₹${Number(p.discountPrice).toLocaleString("en-IN")}</span>` : "";
      const desc = escapeHtml(buildFactualProductDescription(p));
      const stock = p.inStock === false ? "Out of Stock" : "In Stock";
      const imgUrl = escapeHtml(resolveProductImage(p));
      const loadingAttr = idx < 4 ? "eager" : "lazy";
      return (
        `<article class="product-card">` +
        `<div class="product-image-container"><a href="/product/${id}"><img src="${imgUrl}" alt="${name}" loading="${loadingAttr}" decoding="async"/></a></div>` +
        `<div class="product-info">` +
        `<h3 class="product-title"><a href="/product/${id}">${name}</a></h3>` +
        `<div class="product-price-row"><span class="price">₹${price}</span>${mrp}</div>` +
        `<p class="product-desc">${stock} • ${desc}</p>` +
        `</div></article>`
      );
    })
    .join("");

  return wrapStorefrontShell(
    `<section class="store-hero-banner" aria-label="Indian Garment Collection"><div class="hero-inner">` +
    `<span class="hero-eyebrow">Ramanlal Somachandas Patel • Fine Menswear</span>` +
    `<h2 class="hero-title">Crafted Ethnic &amp; Contemporary Menswear</h2>` +
    `<p class="hero-subtitle">Explore pure handloom kurtas, tailored cord sets, and contemporary shirts — crafted for timeless comfort and everyday elegance. Mator Bazar, Near Vadnagar Nagrik Sahakari Bank, Vadnagar 384355 • +918866398458.</p>` +
    `</div></section>` +
    `<section class="products-section" aria-label="Garment Collection">` +
    `<div class="section-header"><h2>Garment Collection (${products.length} items)</h2></div>` +
    `<div class="products-grid">${itemsHtml}</div></section>`
  );
}

function buildProductInitialBody(product) {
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
  const imgUrl = escapeHtml(resolveProductImage(product));

  return wrapStorefrontShell(
    `<section class="visit-shop-page"><article class="visit-info-card">` +
    `<img src="${imgUrl}" alt="${name}" width="360" style="max-width:100%;height:auto;border-radius:10px"/>` +
    `<h2>${name}</h2><p><strong>Price:</strong> ₹${price}${mrp} — ${stock}</p>` +
    `<p><strong>Brand:</strong> Indian Garment • <strong>Category:</strong> ${category} • <strong>Fabric:</strong> ${fabric}</p>` +
    `<p><strong>Sizes:</strong> ${sizes}</p><p>${desc}</p>` +
    `<p>Online delivery available only in Vadnagar (384355) or visit our shop near Nagrik Bank, Mator Bazar, Vadnagar 384355.</p>` +
    `</article></section>`
  );
}

function buildProductJsonLd(product, canonicalUrl) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: String(product.name || "Garment"),
    description: buildFactualProductDescription(product),
    image: [resolveProductImage(product)],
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

async function fetchCatalogSnapshot(seedPath) {
  let seedProducts = [];
  if (fs.existsSync(seedPath)) {
    try {
      seedProducts = JSON.parse(fs.readFileSync(seedPath, "utf8"));
    } catch {}
  }

  try {
    const res = await fetch(API_PRODUCTS_URL, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const liveData = await res.json();
      const liveList = Array.isArray(liveData) ? liveData : liveData?.products || [];
      if (liveList.length > 0) {
        return filterPublicCatalog(liveList);
      }
    }
  } catch {}

  return filterPublicCatalog(seedProducts);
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
  const products = await fetchCatalogSnapshot(seedPath);

  // 1. Write sitemap.xml with all public pages and /product/<id> URLs
  fs.writeFileSync(path.join(buildDir, "sitemap.xml"), buildSitemapXml(products), "utf8");

  // 2. Write Home (build/index.html) with embedded initial product names, prices & descriptions
  const homeTitle = "Indian Fashion | Men's Clothing Shop in Vadnagar";
  const homeDesc =
    "Ramanlal Somachandas Patel, Indian Fashion: men's kurtas, sherwanis, cord sets and shirts in Mator Bazar, Vadnagar. Visit our shop or order online.";
  const homeHtml = buildSeoHtml(baseHtml, {
    title: homeTitle,
    description: homeDesc,
    canonicalUrl: `${BASE_URL}/`,
    initialBodyHtml: buildHomeInitialBody(products),
  });
  fs.writeFileSync(indexHtmlPath, homeHtml, "utf8");

  // 3. Write static pre-rendered /visit-shop.html
  const visitHtml = buildSeoHtml(baseHtml, {
    title: "Visit Our Shop in Vadnagar | Indian Fashion",
    description:
      "Visit Indian Garment near Nagrik Bank, Mator Bazar, Vadnagar 384355 to try garments and Shooting & Shirting fabrics in person. Call +918866398458.",
    canonicalUrl: `${BASE_URL}/visit-shop`,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page"><article class="visit-info-card"><h2>Visit Indian Garment in Vadnagar</h2><p><strong>Business Name:</strong> Ramanlal Somachandas Patel, Indian Fashion (Indian Garment)</p><p><strong>Address:</strong> Mator Bazar, Near Vadnagar Nagrik Sahakari Bank, Vadnagar, Gujarat 384355</p><p><strong>Phone / WhatsApp:</strong> +918866398458</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "visit-shop.html"), visitHtml, "utf8");

  // 4. Write static pre-rendered /return-policy.html
  const returnPolicyHtml = buildSeoHtml(baseHtml, {
    title: "Return and Exchange Policy | Indian Garment Vadnagar",
    description:
      "No change-of-mind returns. 2-day exchange for size or fit with tags and bill, or replacement/refund for damaged, defective or wrong items in Vadnagar.",
    canonicalUrl: `${BASE_URL}/return-policy`,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page return-policy-page"><article class="visit-info-card return-policy-card"><h2>Return and Exchange Policy</h2><p>We do not accept returns for change of mind.</p><p>Exchange for size or fit is available within 2 days of delivery. The item must be unused, unwashed and unaltered, with its tags and bill.</p><p>If you receive a damaged, defective or wrong item, contact us within 2 days of delivery. We will replace it, or refund you if a replacement is not available.</p><p>Delivery is available only in Vadnagar, pincode 384355.</p><p>To request an exchange or report a problem, call +918866398458 or visit our shop near Nagrik Bank, Mator Bajaar, Vadnagar 384355.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "return-policy.html"), returnPolicyHtml, "utf8");

  // 4a. Write static pre-rendered /privacy-policy.html
  const privacyPolicyHtml = buildSeoHtml(baseHtml, {
    title: "Privacy Policy | Indian Garment Vadnagar",
    description:
      "Privacy Policy for Indian Garment (Ramanlal Somachandas Patel, Indian Fashion) in Vadnagar 384355 covering account sign-in, orders, and visit requests.",
    canonicalUrl: `${BASE_URL}/privacy-policy`,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page return-policy-page"><article class="visit-info-card return-policy-card"><h2>Privacy Policy</h2><p>Indian Garment collects customer name, email, phone number, and Vadnagar (384355) delivery address solely for account sign-in, order fulfillment, and shop visit scheduling. Contact +918866398458.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "privacy-policy.html"), privacyPolicyHtml, "utf8");

  // 4b. Write static shells for /order-success and /settings
  const orderSuccessHtml = buildSeoHtml(baseHtml, {
    title: "Order Confirmed | Indian Garment Vadnagar",
    description:
      "Order confirmation for your purchase at Indian Garment (Ramanlal Somachandas Patel, Indian Fashion), Mator Bazar, Vadnagar 384355.",
    canonicalUrl: `${BASE_URL}/order-success`,
    initialBodyHtml: wrapStorefrontShell(
      `<section class="visit-shop-page"><article class="visit-info-card"><h2>Order Confirmation</h2><p>Confirmed orders are displayed after checkout completion.</p></article></section>`
    ),
  });
  fs.writeFileSync(path.join(buildDir, "order-success.html"), orderSuccessHtml, "utf8");

  const settingsHtml = buildSeoHtml(baseHtml, {
    title: "Settings | Indian Garment Vadnagar",
    description:
      "Manage your Indian Garment account, default garment size preferences, saved addresses, and Vadnagar (384355) local delivery availability.",
    canonicalUrl: `${BASE_URL}/settings`,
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
    const productHtml = buildSeoHtml(baseHtml, {
      title: buildProductTitle(product),
      description: buildProductMetaDescription(product),
      canonicalUrl,
      ogImage: resolveProductImage(product),
      extraHeadHtml: buildProductJsonLd(product, canonicalUrl),
      initialBodyHtml: buildProductInitialBody(product),
    });
    fs.writeFileSync(path.join(productOutDir, `${pid}.html`), productHtml, "utf8");
  }

  console.log(
    `SEO pages generated: home, visit-shop, return-policy, sitemap.xml, and ${products.length} product page(s).`
  );
  return { count: products.length };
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
  filterPublicCatalog,
  runBuildSeo,
};
