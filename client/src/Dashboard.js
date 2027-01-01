import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import "./Dashboard.css";
import VisitShopPage from "./VisitShopPage";
import ReturnPolicyPage from "./ReturnPolicyPage";
import PrivacyPolicyPage from "./PrivacyPolicyPage";
import ShootingShirtingSection from "./ShootingShirtingSection";
import { FABRIC_LANGUAGE_STORAGE_KEY } from "./shootingShirtingContent";
import {
  SHOP_NAME,
  SHOP_FULL_NAME,
  SHOP_ADDRESS,
  SHOP_ADDRESS_EN,
  SHOP_ADDRESS_GU,
  SHOP_PHONE,
  SHOP_HOURS,
  DELIVERY_AVAILABILITY_NOTE,
  DELIVERY_RESTRICTION_MESSAGE,
  getShopDirectionsUrl,
  isDeliveryPincodeAllowed,
  isShopFieldConfigured,
  isValidSixDigitPincode,
} from "./shopConfig";
import {
  API_BASE,
  PUBLIC_STORE_URL,
  authApi,
  fetchOrders as fetchOrdersApi,
  FALLBACK_GARMENT_IMAGE,
  resolveOrderItemImage,
  buildGoogleMapsUrl,
  buildOrderWhatsAppUrl,
  extractSharedProductId,
  shareProductLink,
} from "./api";

const SUPPORT_NUMBER = "8866398458";

const REMOVED_CATEGORIES = ["saree", "lehenga", "sherwani", "nehru jacket", "festive wear", "accessories"];

// Standard Menswear Categories - Clean & Professional
const defaultCats = [
  "all",
  "Kurta",
  "Shirt",
  "Cord Set",
  "Pant",
  "T-shirts",
  "Men's Track Pants",
  "Men's Shorts",
  "Men's Pyjama",
  "Men's Cargo Pants",
];

const fabrics = ["all", "Cotton", "Silk", "Linen", "Chanderi", "Rayon", "Jacquard"];

const PRODUCTS_CACHE_KEY = "ig_products_cache_v2";
const CART_STORAGE_KEY = "ig_cart_v1";
const WISHLIST_STORAGE_KEY = "ig_wishlist_v1";
const USER_PREFS_STORAGE_KEY = "ig_user_prefs_v1";
const LAST_CONFIRMED_ORDER_KEY = "ig_last_confirmed_order_v1";
const DEFAULT_SIZES = ["S", "M", "L", "XL", "XXL"];

export const getProductSizes = (product) => {
  if (!product) return DEFAULT_SIZES;
  const raw =
    Array.isArray(product.size) && product.size.length > 0
      ? product.size
      : Array.isArray(product.edition) && product.edition.length > 0
        ? product.edition
        : typeof product.size === "string" && product.size.trim()
          ? product.size.split(",")
          : typeof product.edition === "string" && product.edition.trim()
            ? product.edition.split(",")
            : [];
  const cleaned = [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))];
  return cleaned.length > 0 ? cleaned : DEFAULT_SIZES;
};

export const getCartItemSizes = (item, productsList) => {
  const liveProduct = Array.isArray(productsList)
    ? productsList.find((p) => p._id === item._id)
    : null;
  if (liveProduct) {
    return getProductSizes(liveProduct);
  }
  if (Array.isArray(item.availableSizes) && item.availableSizes.length > 0) {
    return [...new Set(item.availableSizes.map((s) => String(s).trim()).filter(Boolean))];
  }
  return item.size ? [item.size] : DEFAULT_SIZES;
};

export const getProductImages = (product) => {
  if (!product) return [FALLBACK_GARMENT_IMAGE];
  const list = [];
  if (typeof product.img === "string" && product.img.trim() && !product.img.includes("via.placeholder.com")) {
    list.push(product.img.trim());
  }
  if (Array.isArray(product.images)) {
    for (const src of product.images) {
      if (typeof src === "string" && src.trim() && !src.includes("via.placeholder.com") && !list.includes(src.trim())) {
        list.push(src.trim());
      }
    }
  }
  return list.length > 0 ? list : [product.img || FALLBACK_GARMENT_IMAGE];
};

export const trackPurchaseEvent = (confirmedOrder, fallbackItems = [], trackedOrderIds = null) => {
  if (typeof window === "undefined") return false;
  const orderObj = confirmedOrder?.order || confirmedOrder;
  const transactionId = String(orderObj?._id || orderObj?.id || confirmedOrder?._id || "").trim();
  if (!transactionId) return false;
  if (trackedOrderIds && trackedOrderIds.has(transactionId)) return false;
  if (trackedOrderIds) trackedOrderIds.add(transactionId);

  const sourceItems =
    Array.isArray(orderObj?.items) && orderObj.items.length > 0
      ? orderObj.items
      : Array.isArray(fallbackItems)
        ? fallbackItems
        : [];

  const items = sourceItems.map((item) => {
    const itemId = String(item?.product?._id || item?.product || item?._id || "").trim();
    const mapped = {
      ...(itemId ? { item_id: itemId } : {}),
      item_name: String(item?.name || "Garment"),
      price: Number(item?.price || 0),
      quantity: Number(item?.quantity || 1),
    };
    if (item?.category) mapped.item_category = String(item.category);
    if (item?.size) mapped.item_variant = String(item.size);
    return mapped;
  });

  const value = Number(orderObj?.totalAmount ?? confirmedOrder?.totalAmount ?? 0);
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ ecommerce: null });
  window.dataLayer.push({
    event: "purchase",
    ecommerce: {
      transaction_id: transactionId,
      value: Number.isFinite(value) ? value : 0,
      currency: "INR",
      items,
    },
  });
  return true;
};

const readStoredJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const isRemovedCategory = (text = "") => {
  const lower = String(text || "").toLowerCase();
  return REMOVED_CATEGORIES.some((term) => lower.includes(term));
};

const FALLBACK_PRODUCT_IMG =
  "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=1000";

const normalizeImageCacheKey = (url = "") => {
  const clean = String(url || "").trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean, typeof window !== "undefined" ? window.location.origin : "https://indiangarment.vercel.app");
    parsed.searchParams.delete("w");
    parsed.searchParams.delete("fmt");
    parsed.searchParams.delete("_r");
    return parsed.toString();
  } catch {
    return clean;
  }
};

const resolveLocalThumb = (url = "", width = 480) => {
  if (typeof window === "undefined" || !window.__LOCAL_THUMBS__) return "";
  const map = window.__LOCAL_THUMBS__;
  const normalized = normalizeImageCacheKey(url);
  if (!normalized) return "";

  if (width <= 480) {
    const w480Key = `${normalized}${normalized.includes("?") ? "&" : "?"}w=480`;
    if (typeof map[w480Key] === "string") return map[w480Key];
  }
  if (typeof map[normalized] === "string") return map[normalized];

  // Fallback for legacy cached/seed products whose URL omitted ?v=
  try {
    const parsed = new URL(normalized);
    if (!parsed.searchParams.has("v") && parsed.pathname.includes("/api/products/")) {
      const entries = Object.entries(map);
      if (width <= 480) {
        const w480Hit = entries.find(([k]) => {
          try {
            const u = new URL(k);
            return u.pathname === parsed.pathname && u.searchParams.get("w") === "480";
          } catch {
            return false;
          }
        });
        if (w480Hit && typeof w480Hit[1] === "string") return w480Hit[1];
      }
      const pathHit = entries.find(([k]) => {
        try {
          const u = new URL(k);
          return u.pathname === parsed.pathname && !u.searchParams.has("w");
        } catch {
          return false;
        }
      });
      if (pathHit && typeof pathHit[1] === "string") return pathHit[1];
    }
  } catch {}
  return "";
};

const toResponsiveProductThumb = (url, width = 480, { skipLocal = false } = {}) => {
  const raw = String(url || "").trim();
  if (!raw) return raw;
  if (!skipLocal) {
    const localThumb = resolveLocalThumb(raw, width);
    if (localThumb) return localThumb;
  }
  if (!raw.includes("/api/products/") || width >= 850 || /[?&]w=/.test(raw)) return raw;
  return `${raw}${raw.includes("?") ? "&" : "?"}w=${width}`;
};

const IMG_RETRY_DELAYS_MS = [1500, 3000, 5000, 8000];

const SmartProductImg = React.memo(function SmartProductImg({
  src,
  remoteSrc = "",
  previewSrc = "",
  alt,
  className = "",
  style,
  loading = "lazy",
  fetchpriority,
  decoding = "async",
  showLoadingText = true,
}) {
  const initialSrc = String(src || "").trim() || FALLBACK_PRODUCT_IMG;
  const fallbackRemote = String(remoteSrc || src || "").trim();
  const [imgState, setImgState] = useState({
    baseSrc: initialSrc,
    activeSrc: initialSrc,
    status: "loading",
    retryCount: 0,
    isWaking: false,
  });
  const imgElRef = useRef(null);
  const retryTimerRef = useRef(null);

  useEffect(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const nextSrc = String(src || "").trim() || FALLBACK_PRODUCT_IMG;
    setImgState({
      baseSrc: nextSrc,
      activeSrc: nextSrc,
      status: "loading",
      retryCount: 0,
      isWaking: false,
    });
  }, [src]);

  useEffect(() => {
    const el = imgElRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgState((prev) => (prev.status === "loaded" ? prev : { ...prev, status: "loaded", isWaking: false }));
    }
  }, [imgState.activeSrc]);

  useEffect(() => {
    if (imgState.status !== "loading" || imgState.retryCount <= 0) return undefined;
    const delayMs = IMG_RETRY_DELAYS_MS[imgState.retryCount - 1] || 3000;
    const retryTarget = fallbackRemote || imgState.baseSrc;
    const attempt = imgState.retryCount;
    const timer = setTimeout(() => {
      const sep = retryTarget.includes("?") ? "&" : "?";
      setImgState((curr) =>
        curr.baseSrc !== imgState.baseSrc || curr.status !== "loading"
          ? curr
          : { ...curr, activeSrc: `${retryTarget}${sep}_r=${attempt}` }
      );
    }, delayMs);
    retryTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (retryTimerRef.current === timer) retryTimerRef.current = null;
    };
  }, [imgState.baseSrc, imgState.retryCount, imgState.status, fallbackRemote]);

  const handleLoad = () => {
    setImgState((prev) =>
      prev.status === "loaded" ? prev : { ...prev, status: "loaded", isWaking: false }
    );
  };

  const handleError = () => {
    setImgState((prev) => {
      if (prev.activeSrc === FALLBACK_PRODUCT_IMG || prev.status === "fallback") {
        return prev;
      }

      // If a pre-cached /catalog-img/ asset failed or was missing, immediately switch to Render API URL
      if (
        prev.activeSrc.startsWith("/catalog-img/") &&
        fallbackRemote &&
        fallbackRemote !== prev.activeSrc
      ) {
        return {
          ...prev,
          activeSrc: fallbackRemote,
          status: "loading",
          isWaking: true,
        };
      }

      // Auto-retry transient cold-start timeouts / 502 / 503 for backend product photos
      const retryTarget = fallbackRemote || prev.baseSrc;
      if (retryTarget.includes("/api/products/") && prev.retryCount < IMG_RETRY_DELAYS_MS.length) {
        return {
          ...prev,
          retryCount: prev.retryCount + 1,
          status: "loading",
          isWaking: true,
        };
      }

      return {
        ...prev,
        activeSrc: FALLBACK_PRODUCT_IMG,
        status: "fallback",
        isWaking: false,
      };
    });
  };

  const isLoading = imgState.status === "loading";
  const hasPreview = Boolean(previewSrc && previewSrc !== imgState.activeSrc);

  return (
    <>
      {isLoading && hasPreview && (
        <img
          src={previewSrc}
          alt=""
          aria-hidden="true"
          className={`ig-img-preview ${className}`.trim()}
          style={style}
        />
      )}
      <img
        ref={imgElRef}
        src={imgState.activeSrc}
        alt={alt}
        className={`${className} ${isLoading ? "is-img-loading" : "is-img-ready"}`.trim()}
        style={style}
        loading={loading}
        fetchpriority={fetchpriority}
        decoding={decoding}
        onLoad={handleLoad}
        onError={handleError}
      />
      {isLoading &&
        (hasPreview ? (
          showLoadingText && (
            <span className="ig-img-hd-badge" role="status" aria-live="polite">
              <span className="ig-img-spinner small" aria-hidden="true" />
              Loading HD...
            </span>
          )
        ) : (
          <div className="ig-img-loading-overlay" role="status" aria-live="polite">
            <span className="ig-img-spinner" aria-hidden="true" />
            {showLoadingText && (
              <span className="ig-img-loading-label">
                {imgState.isWaking ? "Waking server, loading..." : "Loading photo..."}
              </span>
            )}
          </div>
        ))}
    </>
  );
});

const ProductCard = React.memo(function ProductCard({
  product,
  idx,
  isWishlisted,
  isCopied,
  onOpen,
  onToggleWishlist,
  onShare,
  onAddToCart,
}) {
  const rawPrice = product.price !== undefined && product.price !== null ? Number(product.price) : 999;
  const originalPrice =
    product.discountPrice && product.discountPrice > rawPrice
      ? Number(product.discountPrice)
      : Math.round(rawPrice * 1.35) || 1499;

  const discountPercent =
    originalPrice > rawPrice ? Math.round(((originalPrice - rawPrice) / originalPrice) * 100) : 0;

  const sizes = getProductSizes(product);
  const cardImages = getProductImages(product);
  const isOutOfStock = product.inStock === false;
  const cardImgSrc = toResponsiveProductThumb(cardImages[0], 480);
  const cardRemoteSrc = toResponsiveProductThumb(cardImages[0], 480, { skipLocal: true });

  return (
    <div
      className={`product-card ${isOutOfStock ? "out-of-stock" : ""}`}
      onClick={() => onOpen(product)}
    >
      <div className="product-image-container">
        <SmartProductImg
          src={cardImgSrc}
          remoteSrc={cardRemoteSrc}
          alt={`${product.name}${product.fabric ? ` (${product.fabric})` : ""} — ${product.category || "Menswear"}`}
          loading={idx < 2 ? "eager" : "lazy"}
          fetchpriority={idx < 2 ? "high" : "auto"}
          decoding="async"
          showLoadingText={true}
        />

        {cardImages.length > 1 && (
          <span className="badge-photo-count" aria-label={`${cardImages.length} photos available`}>
            📷 {cardImages.length}
          </span>
        )}

        <button
          className={`wishlist-btn ${isWishlisted ? "active" : ""}`}
          onClick={(e) => onToggleWishlist(e, product._id)}
          aria-label="Wishlist"
        >
          {isWishlisted ? "♥" : "♡"}
        </button>

        <button
          type="button"
          className={`card-share-btn ${isCopied ? "copied" : ""}`}
          onClick={(e) => onShare(e, product)}
          aria-label={`Share ${product.name}`}
          title="Share product link"
        >
          {isCopied ? (
            "✓"
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
          )}
        </button>

        {isOutOfStock ? (
          <span className="badge-out-stock">Sold Out</span>
        ) : discountPercent > 0 ? (
          <span className="badge-discount">-{discountPercent}%</span>
        ) : null}
      </div>

      <div className="product-body">
        <div className="brand-category-row">
          <span className="brand-label">{product.brand || "Indian Garment"}</span>
          <span className="category-meta">{product.category || "Menswear"}</span>
        </div>

        <h4 className="product-title">{product.name}</h4>

        <div className="sizes-chip-row">
          {sizes.slice(0, 5).map((s) => (
            <span key={s} className="size-badge-pill">{s}</span>
          ))}
        </div>

        <div className="price-row">
          <div className="price-stack">
            <span className="current-price">₹{rawPrice.toLocaleString("en-IN")}</span>
            {originalPrice > rawPrice && (
              <span className="mrp-price">₹{originalPrice.toLocaleString("en-IN")}</span>
            )}
          </div>
          {product.fabric && <span className="fabric-text">{product.fabric}</span>}
          <button
            className="btn-card-add-mobile"
            disabled={isOutOfStock}
            onClick={(e) => {
              e.stopPropagation();
              onAddToCart(product);
            }}
            aria-label={isOutOfStock ? "Sold Out" : "Add to Bag"}
          >
            {isOutOfStock ? "Sold" : "+ Add"}
          </button>
        </div>
      </div>
    </div>
  );
});

const filterGarmentCatalog = (list) =>
  (Array.isArray(list) ? list : []).filter(
    (p) => !isRemovedCategory(p.category) && !isRemovedCategory(p.name)
  );

const readSnapshotProducts = () => {
  if (typeof window === "undefined") return [];
  return Array.isArray(window.__CATALOG_SNAPSHOT__)
    ? filterGarmentCatalog(window.__CATALOG_SNAPSHOT__)
    : [];
};

const syncCatalogImageVersionsFromSnapshot = (list, snapshotList) => {
  if (!Array.isArray(list) || !Array.isArray(snapshotList) || snapshotList.length === 0) return list;
  const byId = new Map(snapshotList.map((item) => [String(item?._id || item?.id || ""), item]));
  return list.map((item) => {
    const snap = byId.get(String(item?._id || item?.id || ""));
    if (!snap) return item;
    const needsImgVersion =
      typeof item?.img === "string" &&
      item.img.includes("/api/products/") &&
      !item.img.includes("?v=") &&
      typeof snap.img === "string" &&
      snap.img.includes("?v=");
    const needsImagesVersion =
      Array.isArray(item?.images) &&
      item.images.some((u) => typeof u === "string" && u.includes("/api/products/") && !u.includes("?v=")) &&
      Array.isArray(snap.images) &&
      snap.images.some((u) => typeof u === "string" && u.includes("?v="));
    if (!needsImgVersion && !needsImagesVersion) return item;
    return {
      ...item,
      ...(needsImgVersion ? { img: snap.img } : {}),
      ...(needsImagesVersion ? { images: snap.images } : {}),
    };
  });
};

const readCachedProducts = () => {
  const snapshot = readSnapshotProducts();
  try {
    localStorage.removeItem("ig_products_cache");
    const raw = localStorage.getItem(PRODUCTS_CACHE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return syncCatalogImageVersionsFromSnapshot(filterGarmentCatalog(parsed), snapshot);
      }
    }
  } catch {
    // Ignore invalid storage JSON and fall back to embedded snapshot
  }
  return snapshot;
};

function Dashboard({ user = {}, onLogout, onLogin, isAdmin = false, onReturnToAdmin }) {
  const [cart, setCart] = useState(() => {
    const saved = readStoredJson(CART_STORAGE_KEY, []);
    return Array.isArray(saved) ? saved : [];
  });
  const [orders, setOrders] = useState([]);
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [products, setProducts] = useState(readCachedProducts);
  const [isCatalogLoading, setIsCatalogLoading] = useState(() => readCachedProducts().length === 0);
  const productsRef = React.useRef(products);
  productsRef.current = products;
  const lastProductsFetchRef = React.useRef(0);
  const isFetchingProductsRef = React.useRef(false);
  const pendingSharedProductIdRef = React.useRef(extractSharedProductId());
  const sharedFetchAttemptedRef = React.useRef("");
  const trackedPurchaseIdsRef = React.useRef(new Set());
  const [message, setMessage] = useState("");
  const [copiedShareId, setCopiedShareId] = useState("");
  const [showShopInfoModal, setShowShopInfoModal] = useState(false);
  const [fabricLanguage, setFabricLanguage] = useState(() => {
    if (typeof window === "undefined") return "en";
    try {
      return window.localStorage.getItem(FABRIC_LANGUAGE_STORAGE_KEY) === "gu" ? "gu" : "en";
    } catch {
      return "en";
    }
  });
  const [userPrefs, setUserPrefs] = useState(() => {
    const saved = readStoredJson(USER_PREFS_STORAGE_KEY, {});
    return {
      defaultSize: typeof saved?.defaultSize === "string" ? saved.defaultSize : "M",
    };
  });
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window === "undefined") return "products";
    const path = window.location.pathname.replace(/\/+$/, "") || "/";
    if (path === "/visit-shop") return "visit-shop";
    if (path === "/return-policy") return "return-policy";
    if (path === "/privacy-policy") return "privacy-policy";
    if (path === "/order-success") return "order-success";
    if (path === "/settings") return "settings";
    return "products";
  });
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [visitPrefillProduct, setVisitPrefillProduct] = useState("");
  const [visitPrefillCategory, setVisitPrefillCategory] = useState("Kurta");
  const [selectedSize, setSelectedSize] = useState(() => userPrefs.defaultSize || "M");
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [fabricFilter, setFabricFilter] = useState("all");
  const [priceFilter, setPriceFilter] = useState("all");
  const [sortBy, setSortBy] = useState("featured");
  const [visibleCatalogCount, setVisibleCatalogCount] = useState(() =>
    typeof window !== "undefined" && window.innerWidth <= 640 ? 12 : 24
  );
  const [inStockOnly, setInStockOnly] = useState(false);
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [wishlist, setWishlist] = useState(() => {
    const saved = readStoredJson(WISHLIST_STORAGE_KEY, []);
    return Array.isArray(saved) ? saved : [];
  });
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Detail Modal Tab
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isImageZoomed, setIsImageZoomed] = useState(false);
  const [zoomOrigin, setZoomOrigin] = useState("50% 30%");
  const [modalQuantity, setModalQuantity] = useState(1);
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [pincodeInput, setPincodeInput] = useState("");
  const [deliveryEstimate, setDeliveryEstimate] = useState(null);
  const [deliveryStatus, setDeliveryStatus] = useState("");

  const [customerOrderFilter, setCustomerOrderFilter] = useState("all");

  const [shippingAddress, setShippingAddress] = useState({
    fullName: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    pincode: "",
    landmark: "",
    lat: null,
    lng: null,
    mapUrl: "",
  });
  const [checkoutStep, setCheckoutStep] = useState(1);
  const paymentMethod = "cod";
  const [isOrdering, setIsOrdering] = useState(false);
  const [isLocatingMap, setIsLocatingMap] = useState(false);
  const [createdOrder, setCreatedOrder] = useState(() => {
    if (typeof window === "undefined") return null;
    try {
      const saved = window.sessionStorage?.getItem(LAST_CONFIRMED_ORDER_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      const oid = parsed?.order?._id || parsed?._id || parsed?.id;
      return oid ? parsed : null;
    } catch {
      return null;
    }
  });

  const isNativeApp =
    typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());

  const navigateToTab = useCallback(
    (nextTab, { scrollToCatalog = false, skipHistory = false } = {}) => {
      setActiveTab(nextTab);
      setSelectedProduct(null);
      setShowShopInfoModal(false);
      if (typeof window !== "undefined" && !skipHistory && window.history?.pushState) {
        const targetPath =
          nextTab === "visit-shop"
            ? "/visit-shop"
            : nextTab === "return-policy"
              ? "/return-policy"
              : nextTab === "privacy-policy"
                ? "/privacy-policy"
                : nextTab === "order-success"
                  ? "/order-success"
                  : nextTab === "settings"
                    ? "/settings"
                    : "/";
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ tab: nextTab }, "", targetPath);
        }
      }
      if (scrollToCatalog && typeof document !== "undefined") {
        setTimeout(() => {
          const el = document.getElementById("catalog-section");
          if (el && typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }, 40);
      } else if ((nextTab === "visit-shop" || nextTab === "return-policy" || nextTab === "privacy-policy" || nextTab === "order-success" || nextTab === "settings") && typeof window !== "undefined" && window.scrollTo) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    []
  );

  const openVisitShop = useCallback(
    (product = null) => {
      if (product && product.name) {
        setVisitPrefillProduct(product.name);
        const catMatch = [
          "Kurta",
          "Cord Set",
          "Shirt",
          "T-shirts",
          "Men's Track Pants",
          "Men's Shorts",
          "Men's Pyjama",
          "Men's Cargo Pants",
        ].find((c) => c.toLowerCase() === String(product.category || "").trim().toLowerCase());
        setVisitPrefillCategory(catMatch || "Kurta");
      } else {
        setVisitPrefillProduct("");
        setVisitPrefillCategory("Kurta");
      }
      navigateToTab("visit-shop");
    },
    [navigateToTab]
  );

  const openProductModal = useCallback((p, { skipHistory = false } = {}) => {
    if (!p) return;
    setSelectedProduct(p);
    setActiveImageIndex(0);
    setIsImageZoomed(false);
    setZoomOrigin("50% 30%");
    setModalQuantity(1);
    setShowSizeGuide(false);
    setDeliveryEstimate(null);
    setDeliveryStatus("");
    const sizes = getProductSizes(p);
    const defaultSize = sizes.includes(userPrefs.defaultSize) ? userPrefs.defaultSize : sizes[0] || "M";
    setSelectedSize(defaultSize);
    const productId = p._id || p.id;
    if (!skipHistory && productId && typeof window !== "undefined" && window.history?.pushState) {
      const targetUrl = `/product/${encodeURIComponent(String(productId))}`;
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (currentUrl !== targetUrl) {
        window.history.pushState({ tab: "products", productId: String(productId) }, "", targetUrl);
      }
    }
  }, [userPrefs.defaultSize]);

  const closeProductModal = useCallback(({ skipHistory = false } = {}) => {
    setSelectedProduct(null);
    if (!skipHistory && typeof window !== "undefined" && window.history?.pushState) {
      if (extractSharedProductId()) {
        window.history.pushState({ tab: "products" }, "", "/");
      }
    }
  }, []);

  const handleShareProduct = useCallback(async (e, product) => {
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
    if (!product) return;
    const result = await shareProductLink(product);
    if (result.method === "cancelled") return;
    const pid = String(product._id || product.id || "shared");
    setCopiedShareId(pid);
    setTimeout(() => {
      setCopiedShareId((prev) => (prev === pid ? "" : prev));
    }, 2500);
    if (result.method === "shared") {
      setMessage("Product link ready to share!");
    } else if (result.method === "copied") {
      setMessage("Product link copied! Share it anywhere.");
    } else {
      setMessage(`Share link: ${result.url}`);
    }
    setTimeout(() => setMessage(""), 3000);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => {
      const sharedId = extractSharedProductId();
      if (sharedId) {
        const match = products.find(
          (item) => String(item?._id || item?.id || "") === sharedId
        );
        if (match) {
          setActiveTab("products");
          openProductModal(match, { skipHistory: true });
          return;
        }
        pendingSharedProductIdRef.current = sharedId;
      }
      const cleanPath = window.location.pathname.replace(/\/+$/, "") || "/";
      const next =
        cleanPath === "/visit-shop"
          ? "visit-shop"
          : cleanPath === "/return-policy"
            ? "return-policy"
            : cleanPath === "/privacy-policy"
              ? "privacy-policy"
              : cleanPath === "/order-success"
                ? "order-success"
                : cleanPath === "/settings"
                  ? "settings"
                  : "products";
      setActiveTab(next);
      setSelectedProduct(null);
      setShowShopInfoModal(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [products, openProductModal]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    window.__handleAndroidBack = () => {
      if (showShopInfoModal) {
        setShowShopInfoModal(false);
        return true;
      }
      if (selectedProduct) {
        closeProductModal();
        return true;
      }
      if (activeTab !== "products") {
        navigateToTab("products");
        return true;
      }
      return false;
    };
    return () => {
      delete window.__handleAndroidBack;
    };
  }, [showShopInfoModal, selectedProduct, activeTab, navigateToTab, closeProductModal]);

  const handleCall = () => {
    window.location.href = `tel:+91${SUPPORT_NUMBER}`;
  };

  useEffect(() => {
    if (typeof document === "undefined") return;
    const baseCanonicalTitle = "Indian Fashion | Men's Clothing Shop in Vadnagar";
    const baseDesc =
      "Ramanlal Somachandas Patel, Indian Fashion: men's kurtas, shirts, t-shirts, cord sets & track pants in Mator Bazar, Vadnagar. Visit or order.";

    const buildBoundedProductTitle = (rawName) => {
      const cleanName = String(rawName || "Garment").trim();
      const longTitle = `${cleanName} | Indian Fashion Vadnagar`;
      if (longTitle.length < 60) return longTitle;
      const shortTitle = `${cleanName} | Indian Fashion`;
      if (shortTitle.length < 60) return shortTitle;
      return `${cleanName.slice(0, 39).trimEnd()}... | Indian Fashion`;
    };

    let canonicalHref = `${PUBLIC_STORE_URL}/`;
    let nextTitle = baseCanonicalTitle;
    let nextDescription = baseDesc;
    let nextOgType = "website";
    let nextOgImage = `${PUBLIC_STORE_URL}/brand-logo.png`;

    if (selectedProduct && (selectedProduct._id || selectedProduct.id)) {
      const pid = encodeURIComponent(String(selectedProduct._id || selectedProduct.id));
      canonicalHref = `${PUBLIC_STORE_URL}/product/${pid}`;
      nextTitle = buildBoundedProductTitle(selectedProduct.name);
      nextOgType = "product";
      const modalPhotos = getProductImages(selectedProduct);
      const rawPrimary = modalPhotos[0] || "";
      const cachedPrimary = resolveLocalThumb(rawPrimary, 850);
      if (cachedPrimary) {
        nextOgImage = cachedPrimary.startsWith("http")
          ? cachedPrimary
          : `${PUBLIC_STORE_URL}${cachedPrimary.startsWith("/") ? "" : "/"}${cachedPrimary}`;
      } else if (/^https:\/\//i.test(rawPrimary)) {
        nextOgImage = rawPrimary;
      } else if (rawPrimary.startsWith("/")) {
        nextOgImage = `${PUBLIC_STORE_URL}${rawPrimary}`;
      }
      const fabricPart = selectedProduct.fabric ? ` (${selectedProduct.fabric})` : "";
      const priceVal = Number(selectedProduct.price || 0).toLocaleString("en-IN");
      const descPart = String(selectedProduct.description || "").trim();
      let rawProductDesc = `${selectedProduct.name}${fabricPart} at ₹${priceVal} from Ramanlal Somachandas Patel, Indian Fashion in Vadnagar (384355).${descPart ? ` ${descPart}` : ""}`;
      if (rawProductDesc.length < 120) {
        rawProductDesc = `${rawProductDesc} Order online for Vadnagar (384355) delivery or visit our shop in Mator Bazar.`;
      }
      nextDescription =
        rawProductDesc.length > 160 ? `${rawProductDesc.slice(0, 157).trimEnd()}...` : rawProductDesc;
    } else if (activeTab === "visit-shop") {
      canonicalHref = `${PUBLIC_STORE_URL}/visit-shop`;
      nextTitle = "Visit Our Shop in Vadnagar | Indian Fashion";
      nextDescription =
        "Visit Indian Fashion near Nagrik Bank, Mator Bazar, Vadnagar 384355 to try garments and Shooting & Shirting fabrics in person. Call +918866398458.";
    } else if (activeTab === "return-policy") {
      canonicalHref = `${PUBLIC_STORE_URL}/return-policy`;
      nextTitle = "Return and Exchange Policy | Indian Fashion Vadnagar";
      nextDescription =
        "No change-of-mind returns. 2-day exchange for size or fit with tags and bill, or replacement/refund for damaged, defective or wrong items in Vadnagar.";
    } else if (activeTab === "privacy-policy") {
      canonicalHref = `${PUBLIC_STORE_URL}/privacy-policy`;
      nextTitle = "Privacy Policy | Indian Fashion Vadnagar";
      nextDescription =
        "Privacy Policy for Ramanlal Somachandas Patel, Indian Fashion in Vadnagar 384355 covering account sign-in, orders, and visit requests.";
    } else if (activeTab === "order-success") {
      canonicalHref = `${PUBLIC_STORE_URL}/order-success`;
      nextTitle = "Order Confirmed | Indian Fashion Vadnagar";
      nextDescription =
        "Order confirmation for your recent online purchase at Ramanlal Somachandas Patel, Indian Fashion, Mator Bazar, Vadnagar 384355.";
    } else if (activeTab === "settings") {
      canonicalHref = `${PUBLIC_STORE_URL}/settings`;
      nextTitle = "Settings | Indian Fashion Vadnagar";
      nextDescription =
        "Manage your Indian Fashion account, default garment size preferences, saved addresses, and Vadnagar (384355) local delivery availability.";
    }

    document.title = nextTitle;
    const upsertMeta = (attrName, attrValue, content) => {
      let el = document.querySelector(`meta[${attrName}="${attrValue}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attrName, attrValue);
        document.head.appendChild(el);
      }
      el.setAttribute("content", content);
    };
    upsertMeta("name", "description", nextDescription);
    upsertMeta("property", "og:type", nextOgType);
    upsertMeta("property", "og:site_name", "Indian Fashion");
    upsertMeta("property", "og:title", nextTitle);
    upsertMeta("property", "og:description", nextDescription);
    upsertMeta("property", "og:url", canonicalHref);
    upsertMeta("property", "og:image", nextOgImage);
    upsertMeta("property", "og:image:secure_url", nextOgImage);
    if (nextOgImage.toLowerCase().includes(".webp") || nextOgImage.includes("/api/products/")) {
      upsertMeta("property", "og:image:type", "image/webp");
    } else {
      document.querySelector('meta[property="og:image:type"]')?.remove();
    }
    upsertMeta("name", "twitter:title", nextTitle);
    upsertMeta("name", "twitter:description", nextDescription);
    upsertMeta("name", "twitter:image", nextOgImage);

    let canonicalLink = document.querySelector('link[rel="canonical"]');
    if (!canonicalLink) {
      canonicalLink = document.createElement("link");
      canonicalLink.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.setAttribute("href", canonicalHref);
  }, [activeTab, selectedProduct]);

  const handleWhatsApp = (garmentName = "") => {
    const text = encodeURIComponent(
      `Hello Indian Fashion! I would like assistance with ${garmentName ? `"${garmentName}"` : "your menswear collection"}.`
    );
    window.open(`https://wa.me/91${SUPPORT_NUMBER}?text=${text}`, "_blank");
  };

  const handleImgError = useCallback((e) => {
    e.target.onerror = null;
    e.target.src = "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=1000";
  }, []);

  const categories = useMemo(() => {
    const dynamicCats = new Set(defaultCats);
    products.forEach((p) => {
      const cat = p.category;
      if (cat && !isRemovedCategory(cat)) {
        dynamicCats.add(cat);
      }
    });
    return Array.from(dynamicCats);
  }, [products]);

  const toggleWishlist = useCallback((e, productId) => {
    e.stopPropagation();
    setWishlist((prev) => {
      const exists = prev.includes(productId);
      const updated = exists ? prev.filter((id) => id !== productId) : [...prev, productId];
      setMessage(exists ? "Removed from wishlist" : "Added to your wishlist");
      setTimeout(() => setMessage(""), 2000);
      return updated;
    });
  }, []);

  const normalizeText = (value = "") =>
    value.toString().toLowerCase().trim();

  // Fetch products with instant SWR local cache + HTTP cache-friendly revalidation
  const fetchProducts = useCallback(async (isManualRefresh = false) => {
    const now = Date.now();
    if (!isManualRefresh) {
      if (isFetchingProductsRef.current) return;
      if (lastProductsFetchRef.current && now - lastProductsFetchRef.current < 60000) return;
    }

    const applyValidCatalogResponse = (payload) => {
      const hasValidList = Array.isArray(payload) || (payload && Array.isArray(payload.products));
      if (!hasValidList) {
        throw new Error("Invalid catalog payload");
      }
      const list = Array.isArray(payload) ? payload : payload.products;
      const cleanList = filterGarmentCatalog(list);
      setProducts(cleanList);
      productsRef.current = cleanList;
      setSelectedProduct((prev) => {
        if (!prev) return prev;
        const pid = String(prev._id || prev.id || "");
        return cleanList.find((item) => String(item?._id || item?.id || "") === pid) || null;
      });
      lastProductsFetchRef.current = Date.now();
      try {
        localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(cleanList));
      } catch { }
      return cleanList;
    };

    isFetchingProductsRef.current = true;
    try {
      if (isManualRefresh) setIsRefreshing(true);

      let data = null;
      const prefetchFresh =
        typeof window !== "undefined" &&
        window.__PREFETCH_PRODUCTS__ &&
        Date.now() - (window.__PREFETCH_PRODUCTS_AT__ || 0) < 15000 &&
        API_BASE === "https://indian-garment-5dyf.onrender.com";

      if (!isManualRefresh && prefetchFresh) {
        const prefetchedPromise = window.__PREFETCH_PRODUCTS__;
        window.__PREFETCH_PRODUCTS__ = null;
        data = await prefetchedPromise;
      }

      if (!data) {
        const endpoint = isManualRefresh ? `/products?_t=${now}` : "/products";
        const res = await authApi.get(endpoint, {
          timeout: isManualRefresh ? 45000 : 12000,
        });
        data = res.data;
      }

      applyValidCatalogResponse(data);

      if (isManualRefresh) {
        setMessage("Catalog refreshed successfully");
        setTimeout(() => setMessage(""), 2500);
      }
    } catch (err) {
      console.error("fetchProducts error:", err);
      try {
        if (err?.response?.status === 503) {
          await new Promise((r) => setTimeout(r, 1500));
        }
        const { data } = await authApi.get("/products", {
          timeout: isManualRefresh ? 45000 : 10000,
        });
        applyValidCatalogResponse(data);
      } catch (err2) {
        if (productsRef.current.length === 0) {
          try {
            const seedRes = await fetch("/catalog-seed.json");
            if (seedRes.ok) {
              const seedData = await seedRes.json();
              const cleanSeed = syncCatalogImageVersionsFromSnapshot(
                filterGarmentCatalog(seedData),
                readSnapshotProducts()
              );
              if (cleanSeed.length > 0) {
                setProducts(cleanSeed);
                productsRef.current = cleanSeed;
                return;
              }
            }
          } catch { }
          const serverErr = err2?.response?.data?.error;
          setMessage((prev) => prev || (serverErr && serverErr.includes("MONGO_URI") ? serverErr : "Unable to load products. Please check connection."));
        }
      }
    } finally {
      isFetchingProductsRef.current = false;
      setIsCatalogLoading(false);
      if (isManualRefresh) setIsRefreshing(false);
    }
  }, []);

  const fetchOrders = useCallback(async () => {
    if (!user?.email) return;
    try {
      const { data } = await fetchOrdersApi(user.email);
      setOrders(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("fetchOrders error:", err);
    }
  }, [user?.email]);

  const fetchAddresses = useCallback(async () => {
    if (!user?.email) return;
    try {
      const { data } = await authApi.get(`/checkout/addresses/${encodeURIComponent(user.email)}`);
      if (Array.isArray(data)) setSavedAddresses(data);
    } catch { }
  }, [user?.email]);

  useEffect(() => {
    try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart)); } catch { }
  }, [cart]);

  useEffect(() => {
    try { localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(wishlist)); } catch { }
  }, [wishlist]);

  useEffect(() => {
    try { localStorage.setItem(USER_PREFS_STORAGE_KEY, JSON.stringify(userPrefs)); } catch { }
  }, [userPrefs]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (showShopInfoModal) setShowShopInfoModal(false);
        else if (selectedProduct) closeProductModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showShopInfoModal, selectedProduct, closeProductModal]);

  useEffect(() => {
    const sharedId = pendingSharedProductIdRef.current;
    if (!sharedId) return;

    const match = products.find(
      (item) =>
        String(item?._id || "") === sharedId ||
        String(item?.id || "") === sharedId ||
        String(item?.sku || "") === sharedId
    );
    if (match) {
      pendingSharedProductIdRef.current = "";
      sharedFetchAttemptedRef.current = "";
      setActiveTab("products");
      openProductModal(match, { skipHistory: true });
      return;
    }

    if (!isCatalogLoading && sharedFetchAttemptedRef.current !== sharedId) {
      sharedFetchAttemptedRef.current = sharedId;
      authApi
        .get(`/products/${encodeURIComponent(sharedId)}`)
        .then(({ data }) => {
          if (data && data._id) {
            pendingSharedProductIdRef.current = "";
            setActiveTab("products");
            openProductModal(data, { skipHistory: true });
          }
        })
        .catch(() => {
          pendingSharedProductIdRef.current = "";
          setMessage("Shared garment link could not be found.");
          setTimeout(() => setMessage(""), 3500);
        });
    }
  }, [products, isCatalogLoading, openProductModal]);

  useEffect(() => {
    let seedTimer = null;
    if (readCachedProducts().length === 0) {
      seedTimer = setTimeout(async () => {
        if (productsRef.current.length > 0) return;
        try {
          const res = await fetch("/catalog-seed.json");
          if (!res.ok) return;
          const seedData = await res.json();
          const cleanSeed = filterGarmentCatalog(seedData);
          if (cleanSeed.length > 0 && productsRef.current.length === 0) {
            setProducts(cleanSeed);
            productsRef.current = cleanSeed;
            setIsCatalogLoading(false);
          }
        } catch { }
      }, 450);
    }

    fetchProducts();

    const onFocus = () => fetchProducts();
    window.addEventListener("focus", onFocus);
    const onVisibility = () => {
      if (document.visibilityState === "visible") fetchProducts();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (seedTimer) clearTimeout(seedTimer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchProducts]);

  useEffect(() => {
    fetchOrders();
    fetchAddresses();
  }, [fetchOrders, fetchAddresses]);

  // Filtered & Sorted Products
  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        const name = normalizeText(p.name);
        const description = normalizeText(p.description);
        const category = normalizeText(p.category || "");
        const fabric = normalizeText(p.fabric || "");
        const brand = normalizeText(p.brand || "");
        const search = normalizeText(searchTerm);
        const selectedCategory = normalizeText(categoryFilter);
        const selectedFabric = normalizeText(fabricFilter);
        const priceVal = p.price !== undefined && p.price !== null ? Number(p.price) : 999;

        const matchesCategory =
          selectedCategory === "all" ||
          category.includes(selectedCategory) ||
          name.includes(selectedCategory);

        const matchesFabric =
          selectedFabric === "all" ||
          fabric.includes(selectedFabric) ||
          name.includes(selectedFabric) ||
          description.includes(selectedFabric);

        const matchesPrice =
          priceFilter === "all" ||
          (priceFilter === "under-1000" && priceVal < 1000) ||
          (priceFilter === "1000-1500" && priceVal >= 1000 && priceVal <= 1500) ||
          (priceFilter === "above-1500" && priceVal > 1500);

        const matchesStock = !inStockOnly || p.inStock !== false;
        const matchesWishlist = !wishlistOnly || wishlist.includes(p._id);

        const matchesSearch =
          !search ||
          name.includes(search) ||
          description.includes(search) ||
          category.includes(search) ||
          fabric.includes(search) ||
          brand.includes(search);

        return matchesCategory && matchesFabric && matchesPrice && matchesStock && matchesWishlist && matchesSearch;
      })
      .sort((a, b) => {
        const priceA = a.price !== undefined && a.price !== null ? Number(a.price) : 999;
        const priceB = b.price !== undefined && b.price !== null ? Number(b.price) : 999;

        if (sortBy === "price-asc") return priceA - priceB;
        if (sortBy === "price-desc") return priceB - priceA;
        if (sortBy === "newest") {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tB - tA;
        }
        if (sortBy === "rating") return (b.ratings || 4.8) - (a.ratings || 4.8);
        return 0;
      });
  }, [products, searchTerm, categoryFilter, fabricFilter, priceFilter, inStockOnly, wishlistOnly, wishlist, sortBy]);

  const categoryCounts = useMemo(() => {
    const counts = { all: products.length };
    for (const c of defaultCats) {
      if (c === "all") continue;
      const needle = normalizeText(c);
      counts[c] = products.filter(
        (p) => normalizeText(p.category || "").includes(needle) || normalizeText(p.name || "").includes(needle)
      ).length;
    }
    return counts;
  }, [products]);

  const relatedProducts = useMemo(() => {
    if (!selectedProduct) return [];
    const currentId = String(selectedProduct._id || selectedProduct.id || "");
    const targetCat = normalizeText(selectedProduct.category || "");
    const targetFabric = normalizeText(selectedProduct.fabric || "");
    return products
      .filter((item) => String(item?._id || item?.id || "") !== currentId && item?.inStock !== false)
      .sort((a, b) => {
        const scoreA =
          (targetCat && normalizeText(a.category || "").includes(targetCat) ? 2 : 0) +
          (targetFabric && normalizeText(a.fabric || "").includes(targetFabric) ? 1 : 0);
        const scoreB =
          (targetCat && normalizeText(b.category || "").includes(targetCat) ? 2 : 0) +
          (targetFabric && normalizeText(b.fabric || "").includes(targetFabric) ? 1 : 0);
        return scoreB - scoreA;
      })
      .slice(0, 4);
  }, [products, selectedProduct]);

  const handleAddressChange = (e) => {
    const { name, value } = e.target;
    setShippingAddress((prev) => ({ ...prev, [name]: value }));
  };

  const getPositionWithFallback = () =>
    new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        resolve,
        (err) => {
          if (err && err.code === 1) {
            reject(err);
            return;
          }
          // Desktop/indoor fallback using Wi-Fi / OS network location
          navigator.geolocation.getCurrentPosition(
            resolve,
            reject,
            { enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 }
          );
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });

  const locateDeliveryAddress = async () => {
    if (typeof window !== "undefined" && window.isSecureContext === false) {
      setMessage("GPS requires HTTPS (or localhost). Click 'Pin Typed Address' or paste a Google Maps link.");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setMessage("GPS is unavailable on this browser. Click 'Pin Typed Address' or paste a Google Maps link.");
      return;
    }
    setIsLocatingMap(true);
    setMessage("");
    try {
      const pos = await getPositionWithFallback();
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
      let geoPatch = {};
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`
        );
        if (res.ok) {
          const data = await res.json();
          const addr = data?.address || {};
          const streetParts = [addr.house_number, addr.road, addr.suburb || addr.neighbourhood]
            .filter(Boolean)
            .join(", ");
          const cityVal = addr.city || addr.town || addr.village || addr.state_district || "";
          const pinVal = String(addr.postcode || "").replace(/\D/g, "").slice(0, 6);
          geoPatch = {
            ...(streetParts ? { line1: streetParts } : {}),
            ...(cityVal ? { city: cityVal } : {}),
            ...(addr.state ? { state: addr.state } : {}),
            ...(pinVal.length === 6 ? { pincode: pinVal } : {}),
          };
        }
      } catch { }

      setShippingAddress((prev) => ({
        ...prev,
        ...geoPatch,
        lat,
        lng,
        mapUrl,
      }));
      setMessage("Google Maps delivery location pinned!");
      setTimeout(() => setMessage(""), 3000);
    } catch (err) {
      if (err && err.code === 1) {
        setMessage("Location permission blocked. Allow Location in browser/Android settings, or use 'Pin Typed Address' below.");
      } else {
        setMessage("Device GPS unavailable (enable OS Location Services) — or use 'Pin Typed Address' / paste a Google Maps link.");
      }
    } finally {
      setIsLocatingMap(false);
    }
  };

  const pinTypedAddressOnMap = async () => {
    const query = [shippingAddress.line1, shippingAddress.city, shippingAddress.state, shippingAddress.pincode]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .join(", ");
    if (!query) {
      setMessage("Enter Street Address, City, or Pincode first to pin it on Maps.");
      return;
    }
    setIsLocatingMap(true);
    setMessage("");
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
      );
      if (res.ok) {
        const list = await res.json();
        const first = Array.isArray(list) ? list[0] : null;
        if (first?.lat && first?.lon) {
          const lat = Number(Number(first.lat).toFixed(6));
          const lng = Number(Number(first.lon).toFixed(6));
          setShippingAddress((prev) => ({
            ...prev,
            lat,
            lng,
            mapUrl: `https://www.google.com/maps?q=${lat},${lng}`,
          }));
          setMessage("Address pinned on Google Maps!");
          setTimeout(() => setMessage(""), 3000);
          return;
        }
      }
      const fallbackUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
      setShippingAddress((prev) => ({ ...prev, mapUrl: fallbackUrl }));
      setMessage("Google Maps search link attached for your address.");
      setTimeout(() => setMessage(""), 3000);
    } catch {
      const fallbackUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
      setShippingAddress((prev) => ({ ...prev, mapUrl: fallbackUrl }));
      setMessage("Google Maps search link attached for your address.");
      setTimeout(() => setMessage(""), 3000);
    } finally {
      setIsLocatingMap(false);
    }
  };

  const updateCartItemSize = (index, newSize) => {
    setCart((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const duplicateIdx = prev.findIndex(
        (it, i) => i !== index && it._id === target._id && (it.size || "M") === newSize
      );
      if (duplicateIdx !== -1) {
        return prev
          .map((it, i) =>
            i === duplicateIdx
              ? { ...it, quantity: Math.min(20, (it.quantity || 1) + (target.quantity || 1)) }
              : it
          )
          .filter((_, i) => i !== index);
      }
      const next = [...prev];
      next[index] = { ...target, size: newSize };
      return next;
    });
  };

  const updateCartQuantity = (index, delta) => {
    setCart((prev) => {
      const copy = [...prev];
      const newQty = (copy[index].quantity || 1) + delta;
      if (newQty <= 0) {
        return copy.filter((_, i) => i !== index);
      }
      copy[index] = { ...copy[index], quantity: newQty };
      return copy;
    });
  };

  const addToCart = useCallback((product, sizeOverride, qtyOverride = 1) => {
    if (product.inStock === false) {
      setMessage(`"${product.name}" is currently out of stock`);
      setTimeout(() => setMessage(""), 2500);
      return;
    }

    const availableSizes = getProductSizes(product);
    const chosenSize =
      sizeOverride && availableSizes.includes(sizeOverride)
        ? sizeOverride
        : availableSizes[0] || "M";
    const addQty = Math.max(1, Math.min(20, parseInt(qtyOverride, 10) || 1));

    const itemPrice = product.price !== undefined && product.price !== null ? Number(product.price) : 999;

    setCart((prev) => {
      const existingIdx = prev.findIndex(
        (item) => item._id === product._id && (item.size || availableSizes[0] || "M") === chosenSize
      );
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          availableSizes,
          quantity: Math.min(20, (next[existingIdx].quantity || 1) + addQty),
        };
        return next;
      }
      return [
        ...prev,
        {
          _id: product._id,
          name: product.name,
          price: itemPrice,
          discountPrice: product.discountPrice || 0,
          img: product.img,
          category: product.category || "Ethnic Wear",
          brand: product.brand || "Indian Garment",
          fabric: product.fabric || "Pure Cotton",
          size: chosenSize,
          availableSizes,
          quantity: addQty,
        },
      ];
    });
    setMessage(`Added ${addQty > 1 ? `${addQty} × ` : ""}"${product.name}" (Size ${chosenSize}) to your bag`);
    setTimeout(() => setMessage(""), 3000);
  }, []);

  const deleteSavedAddress = async (addressId) => {
    if (!addressId || !user?.email) return;
    try {
      await authApi.delete(`/checkout/addresses/${addressId}`);
      setSavedAddresses((prev) => prev.filter((a) => String(a._id) !== String(addressId)));
      setMessage("Saved address removed");
      setTimeout(() => setMessage(""), 2500);
    } catch (err) {
      setMessage("Unable to remove address: " + (err.response?.data?.error || err.message));
    }
  };

  const removeFromCart = (index) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
    setMessage("Item removed from bag");
    setTimeout(() => setMessage(""), 2000);
  };

  const cartCount = useMemo(
    () => cart.reduce((sum, item) => sum + (item.quantity || 1), 0),
    [cart]
  );

  const productImageById = useMemo(() => {
    const map = {};
    for (const p of products) {
      if (p?._id && p?.img) map[String(p._id)] = p.img;
    }
    return map;
  }, [products]);

  const subTotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + Number(item.price || 0) * (item.quantity || 1), 0);
  }, [cart]);

  const cartTotal = subTotal;

  const checkPincode = () => {
    const pin = pincodeInput.trim();
    if (!isValidSixDigitPincode(pin)) {
      setDeliveryStatus("invalid");
      setDeliveryEstimate("Please enter a valid 6-digit Pincode.");
      return;
    }
    if (isDeliveryPincodeAllowed(pin)) {
      setDeliveryStatus("available");
      setDeliveryEstimate("Available: Online delivery available in Vadnagar (384355) within 1-2 business days.");
    } else {
      setDeliveryStatus("unavailable");
      setDeliveryEstimate(`Not available for ${pin}. ${DELIVERY_RESTRICTION_MESSAGE}`);
    }
  };

  const cleanShippingPincode = String(shippingAddress.pincode || "").trim();
  const isShippingSixDigitPincode = isValidSixDigitPincode(cleanShippingPincode);
  const isShippingPincodeAllowed = isDeliveryPincodeAllowed(cleanShippingPincode);

  const handleCreateOrder = async () => {
    if (!user?.email) {
      setMessage("Please sign in to place your order");
      onLogin();
      return;
    }

    const cleanPhone = shippingAddress.phone.replace(/\D/g, "");
    const cleanPincode = shippingAddress.pincode.trim();

    if (
      !shippingAddress.fullName.trim() ||
      !shippingAddress.line1.trim() ||
      !shippingAddress.city.trim()
    ) {
      setMessage("Please complete all required shipping address fields");
      return;
    }

    if (cleanPhone.length < 10) {
      setMessage("Please enter a valid 10-digit mobile number");
      return;
    }

    if (!isValidSixDigitPincode(cleanPincode)) {
      setMessage("Please enter a valid 6-digit pincode");
      return;
    }

    if (!isDeliveryPincodeAllowed(cleanPincode)) {
      setMessage(DELIVERY_RESTRICTION_MESSAGE);
      return;
    }

    if (!cart.length) {
      setMessage("Your shopping bag is empty");
      return;
    }

    setIsOrdering(true);
    setMessage("");

    try {
      const normalizedAddr = { ...shippingAddress, phone: cleanPhone, pincode: cleanPincode };
      const orderPayload = {
        user: {
          name: user.name || shippingAddress.fullName,
          email: user.email,
        },
        items: cart.map((item) => {
          const itemSizes = getCartItemSizes(item, products);
          const resolvedSize = itemSizes.includes(item.size) ? item.size : itemSizes[0] || "M";
          return {
            product: item._id,
            name: item.name,
            price: Number(item.price || 0),
            quantity: item.quantity || 1,
            size: resolvedSize,
            fabric: item.fabric || "Cotton",
            img: item.img || "",
          };
        }),
        shippingAddress: normalizedAddr,
        paymentMethod,
        totalAmount: cartTotal,
      };

      const res = await authApi.post(`/checkout/create-order`, orderPayload);
      const isDuplicateAddr = savedAddresses.some(
        (a) => a.line1 === normalizedAddr.line1 && a.pincode === normalizedAddr.pincode
      );
      if (!isDuplicateAddr) {
        authApi.post(`/checkout/addresses`, { ...normalizedAddr, userEmail: user.email })
          .then(() => fetchAddresses())
          .catch(() => { });
      }

      trackPurchaseEvent(res.data, orderPayload.items, trackedPurchaseIdsRef.current);
      setCreatedOrder(res.data);
      try {
        window.sessionStorage?.setItem(LAST_CONFIRMED_ORDER_KEY, JSON.stringify(res.data));
      } catch { }
      setCart([]);
      setCheckoutStep(3);
      navigateToTab("order-success");
      setMessage("Your order has been placed successfully!");
      await fetchOrders();
    } catch (err) {
      setMessage("Failed to place order: " + (err.response?.data?.error || err.message));
    } finally {
      setIsOrdering(false);
    }
  };

  const cancelOrder = async (orderId) => {
    if (!orderId) return;
    try {
      await authApi.delete(`/checkout/orders/${orderId}`);
      setMessage("Order cancelled successfully");
      await fetchOrders();
      setTimeout(() => setMessage(""), 3000);
    } catch (err) {
      setMessage("Failed to cancel order: " + (err.response?.data?.error || err.message));
    }
  };

  const renderProductCard = (p, idx = 0) => (
    <ProductCard
      key={p._id}
      product={p}
      idx={idx}
      isWishlisted={wishlist.includes(p._id)}
      isCopied={copiedShareId === String(p._id)}
      onOpen={openProductModal}
      onToggleWishlist={toggleWishlist}
      onShare={handleShareProduct}
      onAddToCart={addToCart}
    />
  );

  const renderTabContent = () => {
    // PRODUCT DETAIL MODAL
    if (selectedProduct) {
      const rawPrice =
        selectedProduct.price !== undefined && selectedProduct.price !== null
          ? Number(selectedProduct.price)
          : 999;

      const originalPrice =
        selectedProduct.discountPrice && selectedProduct.discountPrice > rawPrice
          ? Number(selectedProduct.discountPrice)
          : Math.round(rawPrice * 1.35) || 1499;

      const discountPercent =
        originalPrice > rawPrice ? Math.round(((originalPrice - rawPrice) / originalPrice) * 100) : 0;

      const sizes = getProductSizes(selectedProduct);
      const modalImages = getProductImages(selectedProduct);
      const safeImageIndex = activeImageIndex < modalImages.length ? activeImageIndex : 0;
      const activePhotoUrl = modalImages[safeImageIndex] || modalImages[0];

      return (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={selectedProduct.name} onClick={() => closeProductModal()}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <button className="close-details" onClick={() => closeProductModal()} aria-label="Close">
              ✕
            </button>

            <div className="product-details-shell">
              <div className="details-gallery-col">
                <div
                  className={`details-img-wrap ${isImageZoomed ? "is-zoomed" : ""}`}
                  onClick={(e) => {
                    if (e.target.closest("button")) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xPct = rect.width ? Math.round(((e.clientX - rect.left) / rect.width) * 100) : 50;
                    const yPct = rect.height ? Math.round(((e.clientY - rect.top) / rect.height) * 100) : 30;
                    setZoomOrigin(`${xPct}% ${yPct}%`);
                    setIsImageZoomed((prev) => !prev);
                  }}
                  onMouseMove={(e) => {
                    if (!isImageZoomed) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xPct = rect.width ? Math.round(((e.clientX - rect.left) / rect.width) * 100) : 50;
                    const yPct = rect.height ? Math.round(((e.clientY - rect.top) / rect.height) * 100) : 30;
                    setZoomOrigin(`${xPct}% ${yPct}%`);
                  }}
                >
                  <SmartProductImg
                    src={toResponsiveProductThumb(activePhotoUrl, 850)}
                    remoteSrc={activePhotoUrl}
                    previewSrc={toResponsiveProductThumb(activePhotoUrl, 480)}
                    alt={`${selectedProduct.name} — view ${safeImageIndex + 1}`}
                    style={isImageZoomed ? { transformOrigin: zoomOrigin } : undefined}
                    loading="eager"
                    showLoadingText={true}
                  />
                  <button
                    type="button"
                    className="gallery-zoom-pill"
                    onClick={() => setIsImageZoomed((prev) => !prev)}
                    aria-label={isImageZoomed ? "Reset image zoom" : "Zoom product image"}
                  >
                    {isImageZoomed ? "✕ Reset Zoom" : "🔍 Zoom"}
                  </button>
                  {modalImages.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="gallery-nav-btn prev"
                        aria-label="Previous photo"
                        onClick={() => {
                          setIsImageZoomed(false);
                          setActiveImageIndex((prev) => (prev - 1 + modalImages.length) % modalImages.length);
                        }}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        className="gallery-nav-btn next"
                        aria-label="Next photo"
                        onClick={() => {
                          setIsImageZoomed(false);
                          setActiveImageIndex((prev) => (prev + 1) % modalImages.length);
                        }}
                      >
                        ›
                      </button>
                      <span className="gallery-counter-pill">
                        {safeImageIndex + 1} / {modalImages.length}
                      </span>
                    </>
                  )}
                </div>

                {modalImages.length > 1 && (
                  <div className="details-thumb-strip" role="group" aria-label="Product photos">
                    {modalImages.map((src, idx) => (
                      <button
                        key={`${idx}-${src.slice(0, 24)}`}
                        type="button"
                        className={`details-thumb-btn ${idx === safeImageIndex ? "active" : ""}`}
                        aria-label={`View photo ${idx + 1}`}
                        aria-pressed={idx === safeImageIndex}
                        onClick={() => {
                          setIsImageZoomed(false);
                          setActiveImageIndex(idx);
                        }}
                      >
                        <SmartProductImg
                          src={toResponsiveProductThumb(src, 480)}
                          remoteSrc={src}
                          alt={`${selectedProduct.name} thumbnail ${idx + 1}`}
                          loading="lazy"
                          showLoadingText={false}
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="details-content">
                <div className="detail-header">
                  <span className="detail-brand">{selectedProduct.brand || "Indian Garment Menswear"}</span>
                  <h2 className="detail-name">{selectedProduct.name}</h2>
                  <div className="detail-meta-pills">
                    <span className="detail-category">{selectedProduct.category || "Ethnic Wear"}</span>
                    <span className={`detail-stock-badge ${selectedProduct.inStock === false ? "out" : "in"}`}>
                      {selectedProduct.inStock === false
                        ? "Out of Stock"
                        : "In Stock • Ready for Vadnagar Delivery"}
                    </span>
                  </div>
                </div>

                <div className="detail-pricing-box">
                  <span className="detail-price">₹{rawPrice.toLocaleString("en-IN")}</span>
                  {originalPrice > rawPrice && (
                    <span className="detail-mrp">₹{originalPrice.toLocaleString("en-IN")}</span>
                  )}
                  {discountPercent > 0 && (
                    <span className="discount-tag">Save {discountPercent}%</span>
                  )}
                </div>

                <p className="detail-desc">
                  {selectedProduct.description ||
                    "Expertly crafted from premium handloom textiles, featuring refined tailoring and comfortable fit for everyday and special wear."}
                </p>

                {/* Garment Attribute Matrix */}
                <div className="specs-list">
                  <div className="spec-row">
                    <span className="spec-label">Fabric</span>
                    <span className="spec-val">{selectedProduct.fabric || "Pure Cotton Handloom"}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-label">Return &amp; Exchange</span>
                    <span className="spec-val">
                      2-day size/fit exchange (tags &amp; bill intact); no change-of-mind returns •{" "}
                      <a
                        href="/return-policy"
                        className="policy-inline-link"
                        onClick={(e) => {
                          e.preventDefault();
                          navigateToTab("return-policy");
                        }}
                      >
                        Return Policy
                      </a>
                    </span>
                  </div>
                </div>

                {/* SIZES */}
                <div className="size-selector-section">
                  <div className="size-label-row">
                    <span className="size-heading">Select Size:</span>
                    <button
                      className="size-guide-toggle-btn"
                      onClick={() => setShowSizeGuide(!showSizeGuide)}
                    >
                      {showSizeGuide ? "Hide Size Chart" : "View Size Chart"}
                    </button>
                  </div>

                  <div className="size-chips">
                    {sizes.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={selectedSize === s ? "size-chip active" : "size-chip"}
                        onClick={() => setSelectedSize(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>

                  {showSizeGuide && (
                    <div className="size-guide-panel">
                      <table className="size-table">
                        <thead>
                          <tr>
                            <th>Size</th>
                            <th>Chest (in)</th>
                            <th>Shoulder (in)</th>
                            <th>Length (in)</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr><td>S (38)</td><td>38 - 39</td><td>17.5</td><td>40</td></tr>
                          <tr><td>M (40)</td><td>40 - 41</td><td>18.0</td><td>42</td></tr>
                          <tr><td>L (42)</td><td>42 - 43</td><td>18.5</td><td>43</td></tr>
                          <tr><td>XL (44)</td><td>44 - 45</td><td>19.0</td><td>44</td></tr>
                          <tr><td>XXL (46)</td><td>46 - 47</td><td>19.5</td><td>45</td></tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Pincode Estimator */}
                <div className="pincode-section">
                  <span className="pincode-label">Check delivery</span>
                  <div className="pincode-input-group">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      aria-label="Check delivery pincode"
                      placeholder="Enter 6-digit Pincode"
                      maxLength={6}
                      value={pincodeInput}
                      onChange={(e) => {
                        setPincodeInput(e.target.value);
                        setDeliveryEstimate(null);
                        setDeliveryStatus("");
                      }}
                    />
                    <button type="button" onClick={checkPincode}>Check</button>
                  </div>
                  {deliveryEstimate && (
                    <div className={`delivery-note ${deliveryStatus}`}>
                      <span>{deliveryEstimate}</span>
                      {deliveryStatus === "unavailable" && (
                        <button
                          type="button"
                          className="btn-visit-shop-link"
                          onClick={() => openVisitShop(selectedProduct)}
                        >
                          Visit Shop
                        </button>
                      )}
                    </div>
                  )}
                  <p className="return-policy-note">
                    {DELIVERY_AVAILABILITY_NOTE} • 2-day size/fit exchange only (unused, tags &amp; bill).{" "}
                    <a
                      href="/return-policy"
                      className="policy-inline-link"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToTab("return-policy");
                      }}
                    >
                      Return Policy
                    </a>
                  </p>
                </div>

                {/* QUANTITY SELECTOR */}
                <div className="modal-qty-row">
                  <span className="size-heading">Quantity:</span>
                  <div className="qty-stepper modal-qty-stepper">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      disabled={modalQuantity <= 1 || selectedProduct.inStock === false}
                      onClick={() => setModalQuantity((q) => Math.max(1, q - 1))}
                    >
                      −
                    </button>
                    <span>{modalQuantity}</span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      disabled={modalQuantity >= 10 || selectedProduct.inStock === false}
                      onClick={() => setModalQuantity((q) => Math.min(10, q + 1))}
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="detail-actions-row">
                  <button
                    className="btn-add-to-bag"
                    disabled={selectedProduct.inStock === false}
                    onClick={() => {
                      addToCart(selectedProduct, selectedSize, modalQuantity);
                    }}
                  >
                    {selectedProduct.inStock === false ? "Out of Stock" : "Add to Bag"}
                  </button>
                  <button
                    type="button"
                    className="btn-try-in-shop"
                    onClick={() => openVisitShop(selectedProduct)}
                  >
                    Try in Shop
                  </button>
                  <button
                    className="btn-buy-now"
                    disabled={selectedProduct.inStock === false}
                    onClick={() => {
                      addToCart(selectedProduct, selectedSize, modalQuantity);
                      closeProductModal();
                      setActiveTab("cart");
                    }}
                  >
                    Buy Now
                  </button>
                  <button
                    type="button"
                    className={`btn-share-link ${copiedShareId === String(selectedProduct._id || "") ? "copied" : ""}`}
                    onClick={(e) => handleShareProduct(e, selectedProduct)}
                    aria-label="Share product link"
                  >
                    {copiedShareId === String(selectedProduct._id || "") ? "✓ Link Copied" : "Share Link"}
                  </button>
                  <button
                    className="btn-whatsapp"
                    onClick={() => handleWhatsApp(selectedProduct.name)}
                    title="Inquire via WhatsApp"
                  >
                    WhatsApp Inquire
                  </button>
                </div>

                {relatedProducts.length > 0 && (
                  <div className="related-products-section">
                    <h4>You May Also Like</h4>
                    <div className="related-products-grid">
                      {relatedProducts.map((rel) => {
                        const relImgs = getProductImages(rel);
                        return (
                          <button
                            key={rel._id}
                            type="button"
                            className="related-product-card"
                            onClick={() => openProductModal(rel)}
                          >
                            <div className="related-product-thumb-wrap">
                              <SmartProductImg
                                src={toResponsiveProductThumb(relImgs[0], 480)}
                                remoteSrc={toResponsiveProductThumb(relImgs[0], 480, { skipLocal: true })}
                                alt={`${rel.name}${rel.fabric ? ` (${rel.fabric})` : ""} by Indian Garment`}
                                loading="lazy"
                                showLoadingText={false}
                              />
                            </div>
                            <div className="related-product-info">
                              <strong>{rel.name}</strong>
                              <span>₹{Number(rel.price || 0).toLocaleString("en-IN")}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    const renderOrderConfirmedCard = () => {
      const orderIdDisplay = createdOrder?.order?._id || createdOrder?._id || "";
      if (!orderIdDisplay) {
        return (
          <div className="order-confirmed-card">
            <h3>No Completed Order Found</h3>
            <p>
              This page only displays confirmed orders after checkout is completed. No purchase was recorded.
            </p>
            <div className="order-confirmed-actions">
              <button className="btn-primary" onClick={() => navigateToTab("orders")}>
                View My Orders
              </button>
              <button
                className="btn-outline"
                onClick={() => {
                  setCheckoutStep(1);
                  navigateToTab("products");
                }}
              >
                Continue Shopping
              </button>
            </div>
          </div>
        );
      }

      const notif = createdOrder.notifications || {};
      const emailOk =
        notif.email?.client?.status === "sent" || notif.email?.admin?.status === "sent";
      const waOk =
        notif.whatsapp?.client?.status === "sent" || notif.whatsapp?.admin?.status === "sent";
      const resolvedShipping = createdOrder.shippingAddress || shippingAddress;
      const orderWithFallback = {
        ...createdOrder,
        user: createdOrder.user || { name: user?.name || resolvedShipping.fullName, email: user?.email },
        shippingAddress: resolvedShipping,
      };
      const adminWaUrl =
        notif.links?.adminWhatsappUrl ||
        buildOrderWhatsAppUrl(orderWithFallback, SUPPORT_NUMBER, "admin");
      const customerEmailDisplay = orderWithFallback.user?.email || user?.email || "";
      const totalPayable = Number(
        createdOrder.order?.totalAmount ?? createdOrder.totalAmount ?? 0
      );

      return (
        <div className="order-confirmed-card">
          <h3>Order Confirmed</h3>
          <p>
            Thank you for shopping with {SHOP_FULL_NAME}. Your order has been placed successfully.
          </p>
          <div className="receipt-box">
            <div><b>Order ID:</b> {orderIdDisplay}</div>
            <div><b>Total Amount:</b> ₹{totalPayable.toLocaleString("en-IN")}</div>
            <div><b>Payment Method:</b> Cash on Delivery (COD)</div>
            {customerEmailDisplay && (
              <div><b>Customer Gmail:</b> {customerEmailDisplay}</div>
            )}
            {resolvedShipping?.fullName && (
              <div>
                <b>Delivery Address:</b> {resolvedShipping.fullName}, {resolvedShipping.city} - {resolvedShipping.pincode}
              </div>
            )}
            {buildGoogleMapsUrl(resolvedShipping) && (
              <div>
                <a
                  href={buildGoogleMapsUrl(resolvedShipping)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="order-map-link"
                >
                  📍 View Delivery Location on Google Maps ↗
                </a>
              </div>
            )}
            <div>
              <b>Policy:</b> No change-of-mind returns. 2-day size/fit exchange (unused, tags &amp; bill) or replacement/refund for damaged/wrong items.{" "}
              <a
                href="/return-policy"
                className="policy-inline-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToTab("return-policy");
                }}
              >
                Return Policy
              </a>
            </div>
            <div className="order-notif-banner">
              <span>
                {emailOk || waOk
                  ? `Automatic notification sent (${emailOk ? "Gmail ✓" : ""}${emailOk && waOk ? " • " : ""}${waOk ? "WhatsApp ✓" : ""}) to you & store admin.`
                  : notif.pending
                    ? "Sending automatic confirmation email to you & store admin..."
                    : notif.email?.admin?.error
                      ? `Automatic store email failed (${notif.email.admin.error}).`
                      : notif.email?.admin?.reason
                        ? `Automatic email not active (${notif.email.admin.reason}).`
                        : "Order confirmed."}
              </span>
              {adminWaUrl && (
                <div className="order-notif-actions">
                  <a href={adminWaUrl} className="btn-whatsapp-order">
                    💬 Send Order on WhatsApp to Store
                  </a>
                </div>
              )}
            </div>
          </div>
          <div className="order-confirmed-actions">
            <button
              className="btn-primary"
              onClick={() => {
                try {
                  window.sessionStorage?.removeItem(LAST_CONFIRMED_ORDER_KEY);
                } catch { }
                setCheckoutStep(1);
                navigateToTab("orders");
              }}
            >
              View Order Status
            </button>
            <button
              className="btn-outline"
              onClick={() => {
                try {
                  window.sessionStorage?.removeItem(LAST_CONFIRMED_ORDER_KEY);
                } catch { }
                setCreatedOrder(null);
                setCheckoutStep(1);
                navigateToTab("products");
              }}
            >
              Continue Shopping
            </button>
          </div>
        </div>
      );
    };

    switch (activeTab) {
      case "visit-shop":
        return (
          <VisitShopPage
            initialProduct={visitPrefillProduct}
            initialCategory={visitPrefillCategory}
            onBackToCatalog={() => navigateToTab("products", { scrollToCatalog: true })}
            isNativeApp={isNativeApp}
          />
        );

      case "return-policy":
        return (
          <ReturnPolicyPage
            onBackToStore={() => navigateToTab("products")}
            onVisitShop={() => openVisitShop()}
            isNativeApp={isNativeApp}
          />
        );

      case "privacy-policy":
        return (
          <PrivacyPolicyPage
            onBackToStore={() => navigateToTab("products")}
            onVisitShop={() => openVisitShop()}
            isNativeApp={isNativeApp}
          />
        );

      case "home":
      case "products":
        return (
          <>
            {/* Editorial Hero Banner */}
            <section className="store-hero-banner" aria-label="Indian Fashion Collection">
              <div className="hero-inner">
                <span className="hero-eyebrow">Ramanlal Somachandas Patel • Fine Menswear</span>
                <h2 className="hero-title">Crafted Ethnic &amp; Contemporary Menswear</h2>
                <p className="hero-subtitle">
                  Explore pure handloom kurtas, tailored cord sets, contemporary shirts, and fine
                  kapad fabrics at Indian Fashion (Indian Kapad / ઇન્ડિયન કાપડ) — crafted for
                  timeless comfort and everyday elegance.
                </p>
              </div>
            </section>

            {/* How would you like to shop? */}
            <section className="shop-choice-section" aria-label="Shopping Options">
              <h2 className="shop-choice-heading">How would you like to shop?</h2>
              <div className="shop-choice-grid">
                <div className="shop-choice-card">
                  <span className="shop-choice-tag">In-Store Trial</span>
                  <h3>Visit Shop</h3>
                  <p>See the fabric and try your size in person.</p>
                  <button
                    type="button"
                    className="btn-shop-choice primary"
                    onClick={() => openVisitShop()}
                  >
                    Visit Our Shop
                  </button>
                </div>

                <div className="shop-choice-card">
                  <span className="shop-choice-tag">Doorstep Delivery</span>
                  <h3>Buy Online</h3>
                  <p>Order from home and get it delivered.</p>
                  <p className="delivery-area-note">{DELIVERY_AVAILABILITY_NOTE}</p>
                  <button
                    type="button"
                    className="btn-shop-choice secondary"
                    onClick={() => navigateToTab("products", { scrollToCatalog: true })}
                  >
                    Shop Online
                  </button>
                </div>
              </div>
            </section>

            <ShootingShirtingSection
              language={fabricLanguage}
              onChangeLanguage={setFabricLanguage}
              onVisitShop={() => openVisitShop()}
            />

            <section id="catalog-section" className="store-catalog">
              <div className="catalog-toolbar">
                <div className="toolbar-top">
                  <div>
                    <h3 className="catalog-title">Garment Collection</h3>
                    <span className="catalog-count">{filteredProducts.length} items available</span>
                  </div>

                  <div className="toolbar-search-box">
                    <input
                      type="text"
                      placeholder="Search kurtas, shirts, cord sets, fabrics..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                    />
                    {searchTerm && (
                      <button className="btn-clear-search" onClick={() => setSearchTerm("")}>
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {/* Category Filter Pills */}
                <div className="category-pills-bar">
                  {categories.map((c) => (
                    <button
                      key={c}
                      className={`category-pill ${categoryFilter === c ? "active" : ""}`}
                      onClick={() => {
                        setCategoryFilter(c);
                        setVisibleCatalogCount(24);
                      }}
                    >
                      {c === "all" ? "All Garments" : c}
                      {categoryCounts[c] > 0 && c !== "all" ? ` (${categoryCounts[c]})` : ""}
                    </button>
                  ))}
                </div>

                {/* Sub-Filters: Fabric, Sort, In-Stock */}
                <div className="sub-filters-bar">
                  <div className="fabric-filter-group">
                    <span className="filter-group-label">Fabric:</span>
                    {fabrics.map((f) => (
                      <button
                        key={f}
                        className={`filter-btn ${fabricFilter === f ? "active" : ""}`}
                        onClick={() => setFabricFilter(f)}
                      >
                        {f === "all" ? "All" : f}
                      </button>
                    ))}
                  </div>

                  <div className="sort-group">
                    <button
                      type="button"
                      className={`filter-btn btn-wishlist-filter ${wishlistOnly ? "active" : ""}`}
                      onClick={() => setWishlistOnly((prev) => !prev)}
                    >
                      {wishlistOnly ? "♥" : "♡"} Saved ({wishlist.length})
                    </button>

                    <label className="checkbox-stock">
                      <input
                        type="checkbox"
                        checked={inStockOnly}
                        onChange={(e) => setInStockOnly(e.target.checked)}
                      />
                      In Stock Only
                    </label>

                    <select
                      aria-label="Filter by price range"
                      value={priceFilter}
                      onChange={(e) => {
                        setPriceFilter(e.target.value);
                        setVisibleCatalogCount(24);
                      }}
                      className="select-sort"
                    >
                      <option value="all">All Prices</option>
                      <option value="under-1000">Under ₹1,000</option>
                      <option value="1000-1500">₹1,000 – ₹1,500</option>
                      <option value="above-1500">Above ₹1,500</option>
                    </select>

                    <select
                      aria-label="Sort garments"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="select-sort"
                    >
                      <option value="featured">Featured</option>
                      <option value="newest">Newest Arrivals</option>
                      <option value="price-asc">Price: Low to High</option>
                      <option value="price-desc">Price: High to Low</option>
                      <option value="rating">Top Rated</option>
                    </select>

                    <button
                      className="btn-refresh"
                      onClick={() => fetchProducts(true)}
                      disabled={isRefreshing}
                    >
                      <span className={isRefreshing ? "spin-icon" : ""}>↻</span> Refresh
                    </button>
                  </div>
                </div>
              </div>

              {/* Products Grid */}
              <div className="product-grid">
                {filteredProducts.length > 0 ? (
                  filteredProducts.slice(0, visibleCatalogCount).map((p, idx) => renderProductCard(p, idx))
                ) : isCatalogLoading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="product-card skeleton-card" aria-hidden="true">
                      <div className="skeleton-img" />
                      <div className="product-card-info">
                        <div className="skeleton-line short" />
                        <div className="skeleton-line" />
                        <div className="skeleton-line medium" />
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="empty-catalog-state">
                    <h4>No matching garments found</h4>
                    <p>Try clearing your search query or adjusting your fabric, price, or category filters.</p>
                    <button
                      className="btn-primary"
                      onClick={() => {
                        setSearchTerm("");
                        setCategoryFilter("all");
                        setFabricFilter("all");
                        setPriceFilter("all");
                        setInStockOnly(false);
                        setWishlistOnly(false);
                      }}
                    >
                      Reset Filters
                    </button>
                  </div>
                )}
              </div>

              {filteredProducts.length > visibleCatalogCount && (
                <div className="catalog-load-more-row">
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => setVisibleCatalogCount((c) => c + 24)}
                  >
                    Show More Garments ({filteredProducts.length - visibleCatalogCount} remaining)
                  </button>
                </div>
              )}
            </section>

            {/* Why Shop With Us / Store Trust Section */}
            <section className="trust-pillars-section" aria-label="Why Shop With Us">
              <div className="trust-pillars-grid">
                <div className="trust-pillar-card">
                  <strong>Pure Cotton &amp; Linen</strong>
                  <p>Curated men&apos;s kurtas, shirts, cord sets, bottom wear, and fabrics.</p>
                </div>
                <div className="trust-pillar-card">
                  <strong>Try In Shop First</strong>
                  <p>Visit {SHOP_NAME} at Mator Bazar, Vadnagar to check fabrics and sizing.</p>
                </div>
                <div className="trust-pillar-card">
                  <strong>Cash on Delivery (384355)</strong>
                  <p>Pay safely upon doorstep delivery within Vadnagar, pincode 384355.</p>
                </div>
                <div className="trust-pillar-card">
                  <strong>2-Day Fit Exchange</strong>
                  <p>Easy 2-day size/fit exchange with tags and bill intact.</p>
                </div>
              </div>
            </section>
          </>
        );

      case "order-success":
        return (
          <section className="store-cart" aria-label="Order Success">
            {renderOrderConfirmedCard()}
          </section>
        );

      case "cart":
        return (
          <section className="store-cart">
            <h3 className="page-heading">Shopping Bag ({cartCount})</h3>

            {!cart.length && checkoutStep !== 3 ? (
              <div className="empty-cart-state">
                <h4>Your bag is currently empty</h4>
                <p>Browse our curated collection of festive kurtas, shirts, and cord sets.</p>
                <button className="btn-primary" onClick={() => setActiveTab("products")}>
                  Start Shopping
                </button>
              </div>
            ) : checkoutStep === 3 ? (
              renderOrderConfirmedCard()
            ) : (
              <div className="cart-checkout-layout">
                <div className="cart-left-col">
                  {checkoutStep === 1 ? (
                    <div className="cart-items-wrapper">
                      <div className="cart-items-list">
                        {cart.map((item, index) => {
                          const itemSizes = getCartItemSizes(item, products);
                          const activeSize = itemSizes.includes(item.size) ? item.size : itemSizes[0] || "M";
                          return (
                            <div key={index} className="cart-item-row">
                              <img
                                src={item.img}
                                alt={item.name}
                                className="cart-item-thumb"
                                onError={handleImgError}
                              />
                              <div className="cart-item-details">
                                <h4>{item.name}</h4>
                                <span className="cart-item-sub">
                                  Category: {item.category} | Fabric: {item.fabric}
                                </span>

                                <div className="cart-item-controls">
                                  <div className="size-select-box">
                                    <span>Size:</span>
                                    {itemSizes.length > 1 ? (
                                      <select
                                        value={activeSize}
                                        onChange={(e) => updateCartItemSize(index, e.target.value)}
                                      >
                                        {itemSizes.map((s) => (
                                          <option key={s} value={s}>{s}</option>
                                        ))}
                                      </select>
                                    ) : (
                                      <span className="size-static-badge">{activeSize}</span>
                                    )}
                                  </div>

                                  <div className="qty-stepper">
                                    <button onClick={() => updateCartQuantity(index, -1)} aria-label="Decrease">-</button>
                                    <span>{item.quantity || 1}</span>
                                    <button onClick={() => updateCartQuantity(index, 1)} aria-label="Increase">+</button>
                                  </div>
                                </div>
                              </div>

                              <div className="cart-item-price-area">
                                <span className="cart-item-price">
                                  ₹{(Number(item.price || 0) * (item.quantity || 1)).toLocaleString("en-IN")}
                                </span>
                                <button
                                  className="btn-remove-item"
                                  onClick={() => removeFromCart(index)}
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <button
                        className="btn-checkout-primary"
                        onClick={() => setCheckoutStep(2)}
                      >
                        Proceed to Delivery Details →
                      </button>
                    </div>
                  ) : (
                    /* STEP 2: ADDRESS & PAYMENT */
                    <div className="checkout-step-panel">
                      <div className="step-panel-header">
                        <h4>Delivery Address & Payment</h4>
                        <button className="link-back-cart" onClick={() => setCheckoutStep(1)}>
                          ← Back to Bag Items
                        </button>
                      </div>

                      {savedAddresses.length > 0 && (
                        <div className="saved-addresses-box">
                          <span className="saved-addresses-label">Saved Addresses:</span>
                          <div className="saved-addresses-chips">
                            {savedAddresses.slice(0, 3).map((addr) => {
                              const savedAllowed = isDeliveryPincodeAllowed(addr.pincode);
                              return (
                                <button
                                  key={addr._id}
                                  type="button"
                                  className={`saved-address-chip ${savedAllowed ? "" : "restricted"}`}
                                  onClick={() => {
                                    setShippingAddress({
                                      fullName: addr.fullName || "",
                                      phone: addr.phone || "",
                                      line1: addr.line1 || "",
                                      line2: addr.line2 || "",
                                      city: addr.city || "",
                                      state: addr.state || "",
                                      pincode: addr.pincode || "",
                                      landmark: addr.landmark || "",
                                      lat: addr.lat || null,
                                      lng: addr.lng || null,
                                      mapUrl: addr.mapUrl || "",
                                    });
                                    if (!savedAllowed) {
                                      setMessage(DELIVERY_RESTRICTION_MESSAGE);
                                      setTimeout(() => setMessage(""), 4000);
                                    }
                                  }}
                                >
                                  <strong>{addr.fullName}</strong> — {addr.line1}, {addr.city} ({addr.pincode})
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleCreateOrder();
                        }}
                      >
                        <div className="checkout-form-grid">
                          <div className="form-group">
                            <label>Full Name *</label>
                            <input
                              name="fullName"
                              placeholder="Recipient's Name"
                              value={shippingAddress.fullName}
                              onChange={handleAddressChange}
                              required
                            />
                          </div>

                          <div className="form-group">
                            <label>Contact Phone Number *</label>
                            <input
                              name="phone"
                              type="tel"
                              inputMode="tel"
                              autoComplete="tel"
                              placeholder="10-digit Mobile Number"
                              value={shippingAddress.phone}
                              onChange={handleAddressChange}
                              required
                            />
                          </div>

                          <div className="form-group full">
                            <label>Location from Google Maps</label>
                            <div className="map-picker-row">
                              <button
                                type="button"
                                className="btn-map-locate"
                                disabled={isLocatingMap}
                                onClick={locateDeliveryAddress}
                              >
                                {isLocatingMap ? "Locating..." : "📍 Use Current Location (GPS)"}
                              </button>
                              <button
                                type="button"
                                className="btn-map-locate secondary"
                                disabled={isLocatingMap}
                                onClick={pinTypedAddressOnMap}
                              >
                                🔍 Pin Typed Address
                              </button>
                              <a
                                href={buildGoogleMapsUrl(shippingAddress) || "https://maps.google.com"}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="order-map-link"
                                style={{ marginTop: 0 }}
                              >
                                {buildGoogleMapsUrl(shippingAddress) ? "Open Pin on Maps ↗" : "Pick on Google Maps ↗"}
                              </a>
                            </div>
                            <input
                              name="mapUrl"
                              type="url"
                              placeholder="Paste Google Maps share link (or use GPS / Pin Typed Address)"
                              value={shippingAddress.mapUrl || ""}
                              onChange={handleAddressChange}
                            />
                            {Number.isFinite(Number(shippingAddress.lat)) &&
                              Number.isFinite(Number(shippingAddress.lng)) &&
                              shippingAddress.lat !== null && (
                                <iframe
                                  title="Delivery location preview"
                                  className="map-preview-frame"
                                  loading="lazy"
                                  src={`https://maps.google.com/maps?q=${shippingAddress.lat},${shippingAddress.lng}&z=15&output=embed`}
                                />
                              )}
                          </div>

                          <div className="form-group full">
                            <label>Street Address / House / Flat *</label>
                            <input
                              name="line1"
                              placeholder="Building name, Street, Area"
                              value={shippingAddress.line1}
                              onChange={handleAddressChange}
                              required
                            />
                          </div>

                          <div className="form-group">
                            <label>City *</label>
                            <input
                              name="city"
                              placeholder="City"
                              value={shippingAddress.city}
                              onChange={handleAddressChange}
                              required
                            />
                          </div>

                          <div className="form-group">
                            <label>Pincode *</label>
                            <input
                              name="pincode"
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              autoComplete="postal-code"
                              maxLength={6}
                              placeholder="6-digit Pincode (384355)"
                              value={shippingAddress.pincode}
                              onChange={handleAddressChange}
                              required
                            />
                          </div>

                          <div className="form-group full">
                            {isShippingPincodeAllowed ? (
                              <div className="checkout-delivery-ok" role="status">
                                ✓ Delivery available in Vadnagar (384355)
                              </div>
                            ) : (
                              <div className="checkout-delivery-alert" role="alert">
                                <p>
                                  {!cleanShippingPincode
                                    ? "Enter a 6-digit pincode. " + DELIVERY_RESTRICTION_MESSAGE
                                    : !isShippingSixDigitPincode
                                      ? "Please enter a valid 6-digit pincode. " + DELIVERY_RESTRICTION_MESSAGE
                                      : DELIVERY_RESTRICTION_MESSAGE}
                                </p>
                                <button
                                  type="button"
                                  className="btn-visit-shop-inline"
                                  onClick={() => openVisitShop()}
                                >
                                  Visit Shop
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="form-group full">
                            <label>Payment Method</label>
                            <div className="payment-radio-group">
                              <label className="payment-radio-card active">
                                <input
                                  type="radio"
                                  name="paymentMethod"
                                  value="cod"
                                  checked
                                  readOnly
                                />
                                <div>
                                  <strong>Cash on Delivery (COD)</strong>
                                  <small>Pay cash when your garment arrives</small>
                                </div>
                              </label>
                            </div>
                          </div>
                        </div>

                        <div className="checkout-step-actions">
                          <button type="button" className="btn-outline" onClick={() => setCheckoutStep(1)}>
                            ← Back
                          </button>
                          <button
                            type="submit"
                            className="btn-primary"
                            disabled={isOrdering || !isShippingPincodeAllowed}
                          >
                            {isOrdering ? "Placing Order..." : `Place Order (₹${cartTotal.toLocaleString("en-IN")})`}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>

                {/* Right Column: Order Summary */}
                <div className="cart-summary-col">
                  <div className="summary-card">
                    <h4>Order Summary</h4>
                    <div className="summary-line">
                      <span>Subtotal ({cartCount} items)</span>
                      <span>₹{subTotal.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="summary-line">
                      <span>Vadnagar Delivery (384355)</span>
                      <span className="text-free">FREE</span>
                    </div>
                    <div className="summary-rule" />
                    <div className="summary-line total">
                      <span>Total Payable</span>
                      <span className="total-amount">₹{cartTotal.toLocaleString("en-IN")}</span>
                    </div>
                    <span className="secure-badge">🔒 Cash on Delivery Available</span>
                    <p className="return-policy-note" style={{ marginTop: "10px", textAlign: "center" }}>
                      No change-of-mind returns. 2-day size/fit exchange (unused, tags &amp; bill intact).{" "}
                      <a
                        href="/return-policy"
                        className="policy-inline-link"
                        onClick={(e) => {
                          e.preventDefault();
                          navigateToTab("return-policy");
                        }}
                      >
                        Return Policy
                      </a>
                    </p>
                  </div>
                </div>
              </div>
            )}
          </section>
        );

      case "orders":
        return (
          <section className="store-orders">
            <h3 className="page-heading">Order History ({orders.length})</h3>
            {!orders.length ? (
              <div className="empty-orders-state">
                <h4>No orders found</h4>
                <p>You have not placed any orders yet with {user?.email || "this account"}.</p>
                <button className="btn-primary" onClick={() => setActiveTab("products")}>
                  Explore Collections
                </button>
              </div>
            ) : (
              <div className="orders-list">
                <div className="category-pills-bar" style={{ marginBottom: "10px" }}>
                  {["all", "pending", "confirmed", "shipped", "delivered", "cancelled"].map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`category-pill ${customerOrderFilter === st ? "active" : ""}`}
                      onClick={() => setCustomerOrderFilter(st)}
                    >
                      {st === "all" ? `All (${orders.length})` : st.charAt(0).toUpperCase() + st.slice(1)}
                    </button>
                  ))}
                </div>
                {orders
                  .filter((o) => customerOrderFilter === "all" || (o.orderStatus || "pending").toLowerCase() === customerOrderFilter)
                  .map((order) => (
                    <div key={order._id} className="order-box">
                      <div className="order-box-header">
                        <div>
                          <span className="order-ref">Order #{order._id.slice(-8).toUpperCase()}</span>
                          <span className="order-date">
                            Placed on{" "}
                            {new Date(order.createdAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        </div>
                        <span className={`status-pill status-${order.orderStatus || "pending"}`}>
                          {order.orderStatus || "Processing"}
                        </span>
                      </div>

                      {(order.orderStatus || "pending").toLowerCase() !== "cancelled" && (
                        <div className="order-progress-track" aria-label="Order tracking progress">
                          {["pending", "confirmed", "shipped", "delivered"].map((step, sIdx) => {
                            const statusOrder = ["pending", "confirmed", "shipped", "delivered"];
                            const currentIdx = Math.max(
                              0,
                              statusOrder.indexOf((order.orderStatus || "pending").toLowerCase())
                            );
                            const isDone = sIdx <= currentIdx;
                            return (
                              <div key={step} className={`order-track-step ${isDone ? "done" : ""}`}>
                                <span className="order-track-dot">{isDone ? "✓" : sIdx + 1}</span>
                                <span className="order-track-label">
                                  {step.charAt(0).toUpperCase() + step.slice(1)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="order-items-grid">
                        {(order.items || []).map((it, idx) => (
                          <div key={idx} className="ordered-item-cell">
                            <div className="ordered-item-main">
                              <img
                                src={resolveOrderItemImage(it, productImageById)}
                                alt={it.name || "Garment"}
                                className="ordered-item-thumb"
                                loading="eager"
                                decoding="async"
                                onError={(e) => {
                                  e.currentTarget.onerror = null;
                                  e.currentTarget.src = FALLBACK_GARMENT_IMAGE;
                                }}
                              />
                              <div className="ordered-item-info">
                                <strong>{it.name}</strong>
                                <span className="item-specs">
                                  Size: {it.size || "M"} • Qty: {it.quantity || 1} • ₹{Number(it.price || 0).toLocaleString("en-IN")}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="order-box-footer">
                        <div className="delivery-info">
                          <small>Delivery Address:</small>
                          <span>{order.shippingAddress?.fullName}, {order.shippingAddress?.line1}, {order.shippingAddress?.city} - {order.shippingAddress?.pincode}</span>
                          {buildGoogleMapsUrl(order.shippingAddress) && (
                            <div>
                              <a
                                href={buildGoogleMapsUrl(order.shippingAddress)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="order-map-link"
                              >
                                📍 View Location on Google Maps ↗
                              </a>
                            </div>
                          )}
                          <div className="return-policy-note">
                            Policy: No change-of-mind returns. 2-day size/fit exchange (tags &amp; bill) or damaged/wrong item support.{" "}
                            <a
                              href="/return-policy"
                              className="policy-inline-link"
                              onClick={(e) => {
                                e.preventDefault();
                                navigateToTab("return-policy");
                              }}
                            >
                              Return Policy
                            </a>
                          </div>
                        </div>

                        <div className="order-total-action">
                          <div>
                            <span className="order-grand-total">
                              Total: ₹{Number(order.totalAmount || 0).toLocaleString("en-IN")}
                            </span>
                            {order.couponCode && Number(order.discountAmount || 0) > 0 && (
                              <div className="coupon-feedback" style={{ marginTop: "4px", fontSize: "0.75rem" }}>
                                {order.couponCode}: -₹{Number(order.discountAmount).toLocaleString("en-IN")} saved
                              </div>
                            )}
                          </div>
                          <div className="order-action-btns">
                            <button
                              className="btn-cancel"
                              disabled={["delivered", "cancelled"].includes(order.orderStatus)}
                              onClick={() => cancelOrder(order._id)}
                            >
                              {order.orderStatus === "cancelled" ? "Cancelled" : "Cancel Order"}
                            </button>
                            <button className="btn-support" onClick={handleCall}>
                              Need Assistance?
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>
        );

      case "settings":
        return (
          <section className="store-settings" aria-label="Customer Settings">
            <div className="settings-header-bar">
              <div>
                <h2 className="page-heading" style={{ marginBottom: "4px" }}>Settings</h2>
                <p className="settings-subtitle">
                  Manage your account, apparel preferences, delivery pincode check, and shop details.
                </p>
              </div>
              <button
                type="button"
                className="btn-outline"
                onClick={() => navigateToTab("products")}
              >
                ← Back to Shop
              </button>
            </div>

            <div className="settings-grid">
              <div className="settings-card">
                <h3>Account &amp; Profile</h3>
                {user?.email ? (
                  <div className="settings-account-box">
                    <p><strong>Name:</strong> {user.name || "Customer"}</p>
                    <p><strong>Email:</strong> {user.email}</p>
                    <div className="settings-btn-row">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => navigateToTab("orders")}
                      >
                        My Orders ({orders.length})
                      </button>
                      <button type="button" className="btn-primary" onClick={onLogout}>
                        Sign Out
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="settings-account-box">
                    <p>Sign in with email or Google to save addresses and track orders.</p>
                    <button type="button" className="btn-primary" onClick={onLogin}>
                      Sign In
                    </button>
                  </div>
                )}
              </div>

              <div className="settings-card">
                <h3>Apparel Preferences</h3>
                <div className="settings-field">
                  <label htmlFor="pref-default-size">Default Garment Size</label>
                  <select
                    id="pref-default-size"
                    value={userPrefs.defaultSize}
                    onChange={(e) => {
                      const val = e.target.value;
                      setUserPrefs((prev) => ({ ...prev, defaultSize: val }));
                      setSelectedSize(val);
                      setMessage(`Default size set to ${val}`);
                      setTimeout(() => setMessage(""), 2500);
                    }}
                  >
                    {DEFAULT_SIZES.map((sz) => (
                      <option key={sz} value={sz}>{sz}</option>
                    ))}
                  </select>
                </div>

                <div className="settings-field">
                  <label htmlFor="pref-default-fabric">Quick Fabric Filter (Session)</label>
                  <select
                    id="pref-default-fabric"
                    value={fabricFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFabricFilter(val);
                      setMessage(
                        val === "all"
                          ? "Showing all fabrics"
                          : `Filtering catalog by ${val}`
                      );
                      setTimeout(() => setMessage(""), 2500);
                    }}
                  >
                    {fabrics.map((f) => (
                      <option key={f} value={f}>{f === "all" ? "All Fabrics" : f}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="settings-card">
                <h3>Delivery Area &amp; Return Policy</h3>
                <p className="settings-policy-note">{DELIVERY_AVAILABILITY_NOTE}</p>
                <p className="settings-policy-sub">
                  No change-of-mind returns. 2-day exchange for size/fit (unused, unwashed, unaltered with tags &amp; bill).{" "}
                  <a
                    href="/return-policy"
                    className="policy-inline-link"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToTab("return-policy");
                    }}
                  >
                    Return Policy
                  </a>
                </p>
                <div className="pincode-input-group" style={{ marginTop: "10px" }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    aria-label="Settings check delivery pincode"
                    placeholder="Enter 6-digit Pincode"
                    maxLength={6}
                    value={pincodeInput}
                    onChange={(e) => {
                      setPincodeInput(e.target.value);
                      setDeliveryEstimate(null);
                      setDeliveryStatus("");
                    }}
                  />
                  <button type="button" onClick={checkPincode}>Check</button>
                </div>
                {deliveryEstimate && (
                  <div className={`delivery-note ${deliveryStatus}`}>
                    <span>{deliveryEstimate}</span>
                  </div>
                )}
                {savedAddresses.length > 0 && (
                  <div className="settings-saved-addresses">
                    <strong>Saved Addresses ({savedAddresses.length})</strong>
                    <ul>
                      {savedAddresses.slice(0, 4).map((addr) => (
                        <li key={addr._id}>
                          <span>{addr.line1}, {addr.city} ({addr.pincode})</span>
                          <div className="settings-addr-actions">
                            <span className={isDeliveryPincodeAllowed(addr.pincode) ? "pin-tag ok" : "pin-tag no"}>
                              {isDeliveryPincodeAllowed(addr.pincode) ? "Delivery OK" : "Visit Shop"}
                            </span>
                            <button
                              type="button"
                              className="btn-remove-addr"
                              aria-label={`Remove address ${addr.line1}`}
                              onClick={() => deleteSavedAddress(addr._id)}
                            >
                              Remove
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="settings-card">
                <h3>Shop Logo, Details &amp; App Data</h3>
                <div className="settings-shop-preview" onClick={() => setShowShopInfoModal(true)}>
                  <img
                    src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                    alt="Ramanlal Somachandas Patel - Indian Fashion"
                    className="settings-shop-logo"
                  />
                  <div>
                    <strong>{SHOP_NAME} • Ramanlal Somachandas Patel</strong>
                    <p>Tap to view full logo &amp; shop details</p>
                  </div>
                </div>
                {isShopFieldConfigured(SHOP_ADDRESS) && (
                  <p className="settings-address-line">{SHOP_ADDRESS_EN}</p>
                )}
                <div className="settings-btn-row">
                  <button type="button" className="btn-outline" onClick={() => setShowShopInfoModal(true)}>
                    View Shop Info
                  </button>
                  <button type="button" className="btn-outline" onClick={() => openVisitShop()}>
                    Visit Shop
                  </button>
                  <button type="button" className="btn-outline" onClick={() => fetchProducts(true)}>
                    Refresh Catalog
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => {
                      setWishlist([]);
                      setMessage("Wishlist cleared");
                      setTimeout(() => setMessage(""), 2500);
                    }}
                  >
                    Clear Wishlist ({wishlist.length})
                  </button>
                </div>
              </div>
            </div>
          </section>
        );

      default:
        return null;
    }
  };

  return (
    <>
      {/* Main Navigation Header */}
      <header className="site-header">
        <div className="header-inner">
          <button
            type="button"
            className="brand-logo"
            aria-label="Open Indian Fashion shop logo and details"
            title="Click to view Shop Logo & Store Details"
            onClick={() => setShowShopInfoModal(true)}
          >
            <picture>
              <source srcSet={`${process.env.PUBLIC_URL || ""}/brand-logo-sm.avif`} type="image/avif" />
              <source srcSet={`${process.env.PUBLIC_URL || ""}/brand-logo-sm.webp`} type="image/webp" />
              <img
                src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                alt="Ramanlal Somachandas Patel - Indian Fashion"
                width="46"
                height="46"
                className="brand-logo-img"
              />
            </picture>
            <div className="brand-text-wrap">
              <h1>INDIAN FASHION</h1>
              <span>AUTHENTIC ETHNIC & MODERN MENSWEAR</span>
            </div>
          </button>

          <nav className="main-nav">
            <ul>
              <li
                className={categoryFilter === "all" && activeTab === "products" ? "active" : ""}
                onClick={() => {
                  setCategoryFilter("all");
                  setFabricFilter("all");
                  setSearchTerm("");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                Buy Online
              </li>
              <li
                className={activeTab === "visit-shop" ? "active" : ""}
                onClick={() => openVisitShop()}
              >
                Visit Shop
              </li>
              <li
                className={categoryFilter === "Kurta" && activeTab === "products" ? "active" : ""}
                onClick={() => {
                  setCategoryFilter("Kurta");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                Kurtas
              </li>
              <li
                className={categoryFilter === "Cord Set" && activeTab === "products" ? "active" : ""}
                onClick={() => {
                  setCategoryFilter("Cord Set");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                Cord Sets
              </li>
              <li
                className={categoryFilter === "Shirt" && activeTab === "products" ? "active" : ""}
                onClick={() => {
                  setCategoryFilter("Shirt");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                Shirts
              </li>
              <li
                className={categoryFilter === "T-shirts" && activeTab === "products" ? "active" : ""}
                onClick={() => {
                  setCategoryFilter("T-shirts");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                T-shirts
              </li>
            </ul>
          </nav>

          <div className="header-utilities">
            <button
              className="utility-btn bag-btn"
              onClick={() => navigateToTab("cart")}
              aria-label="Shopping Bag"
            >
              Bag ({cartCount})
            </button>

            <button
              className="utility-btn hide-on-mobile"
              onClick={() => navigateToTab("orders")}
            >
              Orders
            </button>

            <button
              className="utility-btn hide-on-mobile"
              onClick={() => navigateToTab("settings")}
            >
              Settings
            </button>

            {isAdmin && onReturnToAdmin && (
              <button className="utility-btn admin-btn" onClick={onReturnToAdmin}>
                Admin
              </button>
            )}

            {user?.email ? (
              <button
                className="utility-btn auth-action"
                onClick={onLogout}
                title={`Signed in as ${user.name || user.email}`}
              >
                <span className="user-text-full">Sign Out ({user.name || "Customer"})</span>
                <span className="user-text-mobile">Sign Out</span>
              </button>
            ) : (
              <button className="utility-btn auth-action primary" onClick={onLogin}>
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="store-container">
        {renderTabContent()}
        {message && <div className="toast-bar">{message}</div>}

        {/* Support Help Widget */}
        <div className="support-widget" onClick={handleCall} title="Customer Assistance">
          <span>Need Help? Call Us</span>
        </div>
      </main>

      {showShopInfoModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Shop Logo and Details"
          onClick={() => setShowShopInfoModal(false)}
        >
          <div className="modal-content shop-info-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="close-details"
              onClick={() => setShowShopInfoModal(false)}
              aria-label="Close Shop Details"
            >
              ✕
            </button>

            <div className="shop-info-hero">
              <div className="shop-info-logo-frame">
                <img
                  src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                  alt="Ramanlal Somachandas Patel - Indian Fashion Logo"
                  className="shop-info-large-logo"
                />
              </div>
              <span className="visit-eyebrow">Official Storefront Identity</span>
              <h2>{SHOP_FULL_NAME}</h2>
              <p className="shop-info-tagline">
                Authentic Ethnic &amp; Modern Menswear • Pure Cotton &amp; Linen Specialists
              </p>
            </div>

            <div className="shop-info-details-grid">
              <div className="shop-info-block">
                <span className="spec-label">Collection</span>
                <p>
                  Kurtas, Shirts, Cord Sets, Pants, T-shirts, Men&apos;s Track Pants, Men&apos;s Shorts,
                  Men&apos;s Pyjama &amp; Men&apos;s Cargo Pants (Cotton &amp; Linen)
                </p>
              </div>
              {isShopFieldConfigured(SHOP_ADDRESS) && (
                <div className="shop-info-block">
                  <span className="spec-label">Shop Address</span>
                  <p>{SHOP_ADDRESS_EN}</p>
                  <p className="shop-info-gu">{SHOP_ADDRESS_GU}</p>
                </div>
              )}
              <div className="shop-info-block">
                <span className="spec-label">Contact &amp; Hours</span>
                <p>Phone / WhatsApp: {SHOP_PHONE}</p>
                {isShopFieldConfigured(SHOP_HOURS) && <p>Hours: {SHOP_HOURS}</p>}
              </div>
              <div className="shop-info-block">
                <span className="spec-label">Delivery &amp; Return Policy</span>
                <p>{DELIVERY_AVAILABILITY_NOTE}</p>
                <p>No change-of-mind returns. 2-day size/fit exchange (tags &amp; bill intact) or damaged/wrong item replacement.</p>
                <a
                  href="/return-policy"
                  className="policy-inline-link"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToTab("return-policy");
                  }}
                >
                  View Return Policy
                </a>
              </div>
            </div>

            <div className="shop-info-actions">
              <a className="btn-primary" href={`tel:${SHOP_PHONE}`}>Call Now</a>
              <a
                className="btn-outline"
                href={`https://wa.me/91${SUPPORT_NUMBER}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                WhatsApp Us
              </a>
              {getShopDirectionsUrl() && (
                <a
                  className="btn-outline"
                  href={getShopDirectionsUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Get Directions
                </a>
              )}
              <button
                type="button"
                className="btn-try-in-shop"
                onClick={() => openVisitShop()}
              >
                Visit Shop
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Store Footer */}
      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-col">
            <h4>{SHOP_NAME}</h4>
            <p>{SHOP_FULL_NAME} (Indian Garment • Indian Kapad / ઇન્ડિયન કાપડ) — Authentic ethnic &amp; modern menswear crafted for comfort and timeless style.</p>
            <p className="footer-delivery-note">{DELIVERY_AVAILABILITY_NOTE}</p>
          </div>
          <div className="footer-col">
            <h4>Shopping Options</h4>
            <div className="footer-links">
              <a
                href="/visit-shop"
                onClick={(e) => {
                  e.preventDefault();
                  openVisitShop();
                }}
              >
                Visit Shop
              </a>
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  setCategoryFilter("all");
                  navigateToTab("products", { scrollToCatalog: true });
                }}
              >
                Buy Online
              </a>
              <a
                href="/return-policy"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToTab("return-policy");
                }}
              >
                Return Policy
              </a>
              <a
                href="/privacy-policy"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToTab("privacy-policy");
                }}
              >
                Privacy Policy
              </a>
              <button type="button" onClick={() => navigateToTab("cart")}>
                Shopping Bag ({cartCount})
              </button>
              <button type="button" onClick={() => navigateToTab("orders")}>
                Orders
              </button>
              <button type="button" onClick={() => navigateToTab("settings")}>
                Settings
              </button>
            </div>
          </div>
          <div className="footer-col">
            <h4>Store Contact</h4>
            <p>Phone / WhatsApp: {SHOP_PHONE}</p>
            {isShopFieldConfigured(SHOP_ADDRESS) && (
              <>
                <p>{SHOP_ADDRESS_EN}</p>
                <p>{SHOP_ADDRESS_GU}</p>
              </>
            )}
            {isShopFieldConfigured(SHOP_HOURS) && <p>Hours: {SHOP_HOURS}</p>}
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <button
          className={activeTab === "products" ? "active" : ""}
          onClick={() => {
            setCategoryFilter("all");
            setFabricFilter("all");
            setSearchTerm("");
            navigateToTab("products", { scrollToCatalog: true });
          }}
        >
          Buy Online
        </button>
        <button
          className={activeTab === "visit-shop" ? "active" : ""}
          onClick={() => openVisitShop()}
        >
          Visit Shop
        </button>
        <button
          className={activeTab === "cart" ? "active" : ""}
          onClick={() => navigateToTab("cart")}
        >
          Bag ({cartCount})
        </button>
        <button
          className={activeTab === "orders" ? "active" : ""}
          onClick={() => navigateToTab("orders")}
        >
          Orders
        </button>
        <button
          className={activeTab === "settings" ? "active" : ""}
          onClick={() => navigateToTab("settings")}
        >
          Settings
        </button>
      </nav>
    </>
  );
}

export default Dashboard;
