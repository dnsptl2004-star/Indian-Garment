import axios from "axios";

// Smart API configuration:
// Defaults to http://localhost:5000 during local dev, or REACT_APP_API_URL if configured.
const getBaseUrl = () => {
  if (process.env.REACT_APP_API_URL) return process.env.REACT_APP_API_URL;
  if (typeof window !== "undefined") {
    if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
      if (window.location.port === "3000") {
        return "http://localhost:5000";
      }
      return window.location.origin;
    }
    return window.location.origin;
  }
  return "http://localhost:5000";
};

export const API_BASE = getBaseUrl();
export const API = `${API_BASE}/api`;
export const PUBLIC_STORE_URL = (
  process.env.REACT_APP_PUBLIC_URL || "https://client-ruddy-rho.vercel.app"
).replace(/\/+$/, "");

export const getPublicStoreOrigin = () => {
  if (typeof window === "undefined") return PUBLIC_STORE_URL;
  const isCapacitorNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const origin = String(window.location.origin || "");
  if (
    isCapacitorNative ||
    !origin ||
    origin === "null" ||
    origin.startsWith("capacitor://") ||
    origin.startsWith("file://") ||
    (window.location.hostname === "localhost" && !window.location.port)
  ) {
    return PUBLIC_STORE_URL;
  }
  return origin.replace(/\/+$/, "");
};

export const buildProductShareUrl = (product) => {
  const origin = getPublicStoreOrigin();
  const id =
    typeof product === "object" && product !== null
      ? product._id || product.id || ""
      : String(product || "");
  const cleanId = String(id || "").trim();
  if (!cleanId) return `${origin}/`;
  return `${origin}/?product=${encodeURIComponent(cleanId)}`;
};

export const extractSharedProductId = (search = null, pathname = null) => {
  if (typeof window === "undefined" && search === null && pathname === null) return "";
  const rawSearch = search !== null ? String(search) : String(window.location.search || "");
  const rawPath = pathname !== null ? String(pathname) : String(window.location.pathname || "");
  try {
    const params = new URLSearchParams(rawSearch);
    const fromQuery = params.get("product");
    if (fromQuery && fromQuery.trim()) return fromQuery.trim();
  } catch {}
  const match = rawPath.match(/^\/product\/([^/?#]+)/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]).trim();
    } catch {
      return match[1].trim();
    }
  }
  return "";
};

export const copyTextToClipboard = async (text) => {
  const value = String(text || "");
  if (!value) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {}
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      return Boolean(copied);
    } catch {}
  }
  return false;
};

export const shareProductLink = async (product = {}) => {
  const url = buildProductShareUrl(product);
  const title = product?.name || "Indian Garment";
  const priceNum =
    product?.price !== undefined && product?.price !== null && product?.price !== ""
      ? Number(product.price)
      : null;
  const text =
    Number.isFinite(priceNum) && priceNum > 0
      ? `${title} (₹${priceNum.toLocaleString("en-IN")}) — Indian Garment`
      : `${title} — Indian Garment`;

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text, url });
      return { method: "shared", url };
    } catch (err) {
      if (err?.name === "AbortError") {
        return { method: "cancelled", url };
      }
    }
  }

  const copied = await copyTextToClipboard(url);
  return { method: copied ? "copied" : "manual", url };
};

export const FALLBACK_GARMENT_IMAGE =
  "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=400";

export const resolveOrderItemImage = (item, productImageById = {}) => {
  const productId = typeof item?.product === "object" ? item.product?._id : item?.product;
  const idKey = productId ? String(productId) : "";
  const raw = (idKey && productImageById[idKey]) || item?.img || "";

  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("/api/")) return `${API_BASE}${trimmed}`;
    if (trimmed.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(trimmed)) {
      return trimmed.replace("http://", "https://");
    }
    return trimmed;
  }

  return idKey ? `${API_BASE}/api/products/${idKey}/image` : FALLBACK_GARMENT_IMAGE;
};

export const buildGoogleMapsUrl = (addr = {}) => {
  if (!addr || typeof addr !== "object") return "";
  const rawMap = typeof addr.mapUrl === "string" ? addr.mapUrl.trim() : "";
  if (/^https?:\/\//i.test(rawMap)) return rawMap;

  const lat = Number(addr.lat);
  const lng = Number(addr.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }

  const query = [addr.line1, addr.city, addr.state, addr.pincode]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(", ");
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "";
};

export const normalizeWhatsAppDigits = (raw, defaultCountryCode = "91") => {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `${defaultCountryCode}${digits.slice(1)}`;
  return digits;
};

export const buildOrderWhatsAppUrl = (order = {}, targetPhone = "", role = "admin") => {
  const digits = normalizeWhatsAppDigits(targetPhone);
  if (!digits) return "";
  const idRaw = String(order?.order?._id || order?._id || "");
  const ref = idRaw ? idRaw.slice(-8).toUpperCase() : "NEW";
  const addr = order?.shippingAddress || {};
  const mapUrl = buildGoogleMapsUrl(addr);
  const itemsText = (Array.isArray(order?.items) ? order.items : [])
    .map((it) => `• ${it.name || "Garment"} (${it.size || "Standard"} × ${it.quantity || it.count || 1})`)
    .join("\n");
  const total = Number(order?.order?.totalAmount ?? order?.totalAmount ?? 0).toLocaleString("en-IN");
  const addressLine = [addr.fullName, addr.line1, addr.city, addr.pincode].filter(Boolean).join(", ");

  const lines =
    role === "client"
      ? [
          `Namaste ${addr.fullName || order?.user?.name || "Customer"}, update for your Indian Garment Order #${ref}:`,
          `Status: ${String(order?.orderStatus || "pending").toUpperCase()}`,
          itemsText,
          `Total (COD): ₹${total}`,
        ]
      : [
          `New Indian Garment Order #${ref}`,
          `Customer: ${addr.fullName || order?.user?.name || "Customer"} (${addr.phone || "-"})`,
          itemsText,
          `Total (COD): ₹${total}`,
          addressLine ? `Address: ${addressLine}` : "",
          mapUrl ? `Location: ${mapUrl}` : "",
        ];

  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.filter(Boolean).join("\n"))}`;
};

export const buildOrderMailtoUrl = (order = {}, recipientEmail = "dnsptl2004@gmail.com,parth1821995@gmail.com") => {
  const to = String(recipientEmail || "").trim();
  if (!to) return "";
  const idRaw = String(order?.order?._id || order?._id || "");
  const ref = idRaw ? idRaw.slice(-8).toUpperCase() : "NEW";
  const addr = order?.shippingAddress || {};
  const mapUrl = buildGoogleMapsUrl(addr);
  const itemsText = (Array.isArray(order?.items) ? order.items : [])
    .map((it) => `• ${it.name || "Garment"} (Size: ${it.size || "Standard"} × ${it.quantity || it.count || 1})`)
    .join("\n");
  const total = Number(order?.order?.totalAmount ?? order?.totalAmount ?? 0).toLocaleString("en-IN");
  const clientEmail = order?.user?.email || "-";
  const subject = `[New Order #${ref}] ${addr.fullName || order?.user?.name || "Customer"} (${clientEmail}) — ₹${total}`;
  const body = [
    `Order ID: #${ref}`,
    `Customer: ${addr.fullName || order?.user?.name || "Customer"}`,
    `Client Gmail/Email: ${clientEmail}`,
    `Phone: ${addr.phone || "-"}`,
    ``,
    `Items:`,
    itemsText,
    ``,
    `Total Payable (COD): ₹${total}`,
    `Address: ${[addr.line1, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ")}`,
    mapUrl ? `Location: ${mapUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
};

export const calculateDiscount = () => ({ code: "", label: "", discount: 0 });

export const authApi = axios.create({
  baseURL: API,
  timeout: 45000
});

export const fetchProducts = () =>
  authApi.get(`/products?_t=${Date.now()}`);

export const fetchOrders = (email) =>
  authApi.get(`/checkout/orders/${encodeURIComponent(email)}`);

authApi.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default authApi;
