import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import path from "path";
import crypto from "crypto";
import zlib from "zlib";
import { fileURLToPath } from "url";
import compression from "compression";

let sharpLib = null;
try {
  const mod = await import("sharp");
  sharpLib = mod.default || mod;
} catch {
  sharpLib = null;
}

import User from "./models/User.js";
import Product from "./models/Product.js";
import Address from "./models/Address.js";
import Order from "./models/Order.js";
import VisitRequest from "./models/VisitRequest.js";
import { validateVisitRequestPayload } from "./utils/visitValidation.js";
import {
  deleteProductFromMerchant,
  isMerchantSyncConfigured,
  syncAllProductsToMerchant,
  syncProductToMerchant,
} from "./utils/merchantSync.js";
import { scheduleVercelDeployRebuild } from "./utils/vercelDeployHook.js";
import {
  DELIVERY_PINCODES,
  DELIVERY_RESTRICTION_MESSAGE,
  validateOrderDeliveryPincode,
} from "./utils/deliveryValidation.js";
import {
  buildOrderNotificationContent,
  getEmailProviderName,
  isEmailConfigured,
  notifyOrderCreated,
  notifyVisitRequestCreated,
  resolveAdminEmails,
  sendEmailMessage,
} from "./utils/orderNotifications.js";

dotenv.config();
dotenv.config({ path: "/etc/secrets/.env" });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(compression({ level: 6, threshold: 512 }));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Default security & hardening headers middleware
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), payment=(), geolocation=(self)");
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// Lightweight in-memory sliding-window rate limiter for auth & checkout endpoints
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 30, message = "Too many requests, please try again shortly" } = {}) => {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits.entries()) {
      if (now >= v.resetAt) hits.delete(k);
    }
  }, Math.min(windowMs, 5 * 60 * 1000));
  if (timer.unref) timer.unref();

  return (req, res, next) => {
    const ip = req.ip || req.headers["x-forwarded-for"] || "unknown";
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 1, resetAt: now + windowMs };
      hits.set(ip, entry);
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retrySec));
      return res.status(429).json({ error: message });
    }
    return next();
  };
};

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: "Too many sign-in attempts. Please wait a few minutes and retry.",
});

const orderRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: "Too many order requests. Please wait a moment and try again.",
});

const visitRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many visit requests. Please wait a few minutes and try again.",
});

const CACHE_TTL = 15 * 60 * 1000; // 15 minutes
const USER_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const MEMO_TTL = 2 * 60 * 1000; // 2 minutes

// Pre-serialized + pre-compressed RAM response cache
const responseCache = new Map();
// Decoded binary cache for base64 product images so catalog JSON stays ~4KB instead of ~1.3MB
const imageCache = new Map();
// Raw lean products array populated at startup & refreshed on invalidation
let rawProductsCache = null;

// Query memoization cache for single document lookups (e.g. login)
const queryMemo = new Map();

const getMemo = (key) => {
  const item = queryMemo.get(key);
  if (!item) return null;
  if (Date.now() > item.expiry) {
    queryMemo.delete(key);
    return null;
  }
  return item.data;
};

const setMemo = (key, data) => {
  queryMemo.set(key, { data, expiry: Date.now() + MEMO_TTL });
};

const clearMemo = (prefix) => {
  for (const key of queryMemo.keys()) {
    if (key.startsWith(prefix)) queryMemo.delete(key);
  }
};

const getRequestBaseUrl = (req) => {
  const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || req.protocol || "https";
  const host = req.get("host");
  return host ? `${proto}://${host}` : "";
};

const buildCompressedImageEntry = async (imgString, updatedAt) => {
  if (typeof imgString !== "string" || !imgString.startsWith("data:image/")) return null;
  const match = imgString.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if (!match) return null;

  let buffer = Buffer.from(match[2], "base64");
  let mimeType = match[1];

  // Compress oversized PNGs/images (> 75 KB) into fast ~45 KB WebP buffers in RAM
  if (sharpLib && (mimeType === "image/png" || buffer.length > 75 * 1024)) {
    try {
      buffer = await sharpLib(buffer)
        .rotate()
        .resize({ width: 850, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      mimeType = "image/webp";
    } catch {}
  }

  const version = updatedAt ? new Date(updatedAt).getTime() : 1;
  const etag = `"${crypto.createHash("sha1").update(buffer).digest("hex")}"`;
  return { buffer, mimeType, etag, version };
};

const clearProductImageCache = (productId) => {
  const prefix = `${String(productId)}:`;
  imageCache.delete(String(productId));
  for (const key of imageCache.keys()) {
    if (key.startsWith(prefix)) imageCache.delete(key);
  }
};

const cacheProductImage = async (productId, imgString, updatedAt, index = 0) => {
  const entry = await buildCompressedImageEntry(imgString, updatedAt);
  if (!entry) return null;
  const id = String(productId);
  imageCache.set(`${id}:${index}`, entry);
  if (index === 0) imageCache.set(id, entry);
  return entry;
};

const cacheProductImages = async (productId, img, images, updatedAt) => {
  const list = [];
  const rawList = Array.isArray(images) ? images : [];
  if (img && typeof img === "string") list.push(img);
  for (const src of rawList) {
    if (typeof src === "string" && src && !list.includes(src)) list.push(src);
  }
  await Promise.all(
    list.map((src, idx) =>
      src.startsWith("data:image/") ? cacheProductImage(productId, src, updatedAt, idx) : null
    )
  );
};

const normalizeStoredImageUrl = (raw, productId, idx, version, baseUrl) => {
  if (raw === "__DATA_IMG__" || (typeof raw === "string" && raw.startsWith("data:image/"))) {
    const suffix = idx > 0 ? `/image/${idx}?v=${version}` : `/image?v=${version}`;
    return baseUrl ? `${baseUrl}/api/products/${productId}${suffix}` : `/api/products/${productId}${suffix}`;
  }
  if (typeof raw === "string" && raw.startsWith("http://")) {
    return raw.replace("http://", "https://");
  }
  return typeof raw === "string" ? raw : "";
};

const formatProductForResponse = (p, baseUrl) => {
  const id = String(p._id);
  const version = p.updatedAt ? new Date(p.updatedAt).getTime() : 1;
  const { isDataImg, ...rest } = p;
  let img = rest.img;

  if (isDataImg || (typeof img === "string" && img.startsWith("data:image/"))) {
    img = baseUrl ? `${baseUrl}/api/products/${id}/image?v=${version}` : `/api/products/${id}/image?v=${version}`;
  } else if (!img) {
    img = "https://via.placeholder.com/400x500?text=No+Image";
  } else if (typeof img === "string" && img.startsWith("http://")) {
    img = img.replace("http://", "https://");
  }

  const rawImages = Array.isArray(rest.images) ? rest.images : [];
  const formattedImages = [];
  if (img && !img.includes("via.placeholder.com")) {
    formattedImages.push(img);
  }
  rawImages.forEach((rawItem, idx) => {
    const url = normalizeStoredImageUrl(rawItem, id, idx, version, baseUrl);
    if (url && !formattedImages.includes(url)) {
      formattedImages.push(url);
    }
  });
  if (formattedImages.length === 0 && img) {
    formattedImages.push(img);
  }

  return { ...rest, img: formattedImages[0] || img, images: formattedImages };
};

const setCachedResponse = (key, data, ttlMs = CACHE_TTL) => {
  const jsonBuffer = Buffer.from(JSON.stringify(data));
  const gzipBuffer = zlib.gzipSync(jsonBuffer, { level: 6 });
  const etag = `"${crypto.createHash("sha1").update(jsonBuffer).digest("hex")}"`;
  const entry = { jsonBuffer, gzipBuffer, etag, expiry: Date.now() + ttlMs };
  responseCache.set(key, entry);
  return entry;
};

const getCachedResponse = (key) => {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiry) {
    responseCache.delete(key);
    return null;
  }
  return entry;
};

const sendCachedEntry = (req, res, entry, { noStore = false } = {}) => {
  if (noStore) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  res.setHeader("ETag", entry.etag);
  res.setHeader("Vary", "Accept-Encoding");

  if (!noStore && req.headers["if-none-match"] === entry.etag) {
    return res.status(304).end();
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const acceptEncoding = req.headers["accept-encoding"] || "";
  if (acceptEncoding.includes("gzip")) {
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Length", entry.gzipBuffer.length);
    return res.send(entry.gzipBuffer);
  }
  res.setHeader("Content-Length", entry.jsonBuffer.length);
  return res.send(entry.jsonBuffer);
};

const invalidateCache = (pattern) => {
  const clearBootstrap = pattern.startsWith("admin-");
  for (const key of responseCache.keys()) {
    if (key.includes(pattern) || (clearBootstrap && key.startsWith("admin-bootstrap"))) {
      responseCache.delete(key);
    }
  }
};

const inFlight = new Map();

const withInFlight = async (key, fn) => {
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = Promise.resolve().then(fn).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
};

const loadRawProducts = async () => {
  return withInFlight("loadRawProducts", async () => {
    // Project out heavy base64 data:image blobs inside MongoDB so only ~5KB transfers over the network
    const products = await Product.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $project: {
          name: 1,
          category: 1,
          price: 1,
          discountPrice: 1,
          sku: 1,
          description: 1,
          size: 1,
          edition: 1,
          brand: 1,
          fabric: 1,
          platform: 1,
          genre: 1,
          inStock: 1,
          ratings: 1,
          reviews: 1,
          createdAt: 1,
          updatedAt: 1,
          isDataImg: {
            $eq: [{ $substrBytes: [{ $ifNull: ["$img", ""] }, 0, 11] }, "data:image/"],
          },
          img: {
            $cond: [
              { $eq: [{ $substrBytes: [{ $ifNull: ["$img", ""] }, 0, 11] }, "data:image/"] },
              "",
              { $ifNull: ["$img", ""] },
            ],
          },
          images: {
            $map: {
              input: { $ifNull: ["$images", []] },
              as: "imgItem",
              in: {
                $cond: [
                  { $eq: [{ $substrBytes: [{ $ifNull: ["$$imgItem", ""] }, 0, 11] }, "data:image/"] },
                  "__DATA_IMG__",
                  { $ifNull: ["$$imgItem", ""] },
                ],
              },
            },
          },
        },
      },
    ]);
    rawProductsCache = { data: products, expiry: Date.now() + CACHE_TTL };
    return products;
  });
};

const getRawProducts = async () => {
  if (rawProductsCache && Date.now() < rawProductsCache.expiry) {
    return rawProductsCache.data;
  }
  return loadRawProducts();
};

const warmImageCacheAsync = async () => {
  try {
    const docs = await Product.find({
      $or: [{ img: /^data:image\// }, { images: /^data:image\// }],
    })
      .select("_id img images updatedAt")
      .lean();
    for (const doc of docs) {
      await cacheProductImages(doc._id, doc.img, doc.images, doc.updatedAt);
    }
    console.log(`🖼️ Image binary cache warmed (${docs.length} products)`);
  } catch (err) {
    console.error("Image warm error:", err.message);
  }
};

const computeAdminSummary = async () => {
  return withInFlight("admin-summary", async () => {
    const [users, productsCount, orders, revenueAgg] = await Promise.all([
      User.estimatedDocumentCount(),
      Product.estimatedDocumentCount(),
      Order.estimatedDocumentCount(),
      Order.aggregate([
        { $match: { orderStatus: "delivered" } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
    ]);
    return { users, products: productsCount, orders, revenue: revenueAgg[0]?.total || 0 };
  });
};

// Non-blocking startup warm-up: fast 5KB metadata first, then background image binary hydration
const fetchAdminOrders = () => Order.find().select("-items.img").sort({ createdAt: -1 }).lean();
const fetchAdminUsers = () => User.find().select("-password").sort({ createdAt: -1 }).lean();

const warmCache = async () => {
  try {
    console.log("🔥 Warming up cache...");
    const [rawProducts, summary, users, orders] = await Promise.all([
      loadRawProducts(),
      computeAdminSummary(),
      fetchAdminUsers(),
      fetchAdminOrders(),
    ]);
    setCachedResponse("admin-summary", summary);
    setCachedResponse("admin-users", users, USER_CACHE_TTL);
    setCachedResponse("admin-orders", orders, USER_CACHE_TTL);
    const externalUrl = (process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
    if (externalUrl) {
      const formattedProducts = rawProducts.map((p) => formatProductForResponse(p, externalUrl));
      setCachedResponse(`products:${externalUrl}`, formattedProducts);
      setCachedResponse(
        `admin-bootstrap:${externalUrl}`,
        { summary, products: formattedProducts, users, orders },
        USER_CACHE_TTL
      );
    }
    console.log("✅ Metadata + admin bootstrap cache warmed successfully");
    warmImageCacheAsync();
  } catch (err) {
    console.error("❌ Cache warming failed:", err.message);
  }
};

// Lightweight MongoDB keep-alive ping every 2 minutes to avoid idle socket drops without wasting bandwidth
const startDbKeepAlive = () => {
  setInterval(() => {
    if (mongoose.connection.readyState === 1) {
      mongoose.connection.db.admin().ping().catch(() => {});
    }
  }, 120000);
};

const isAllowedOrigin = (origin) => {
  if (!origin) return false;
  if (
    origin === "https://indiangarment.vercel.app" ||
    origin === "https://client-ruddy-rho.vercel.app" ||
    origin === "capacitor://localhost" ||
    origin === "ionic://localhost"
  ) {
    return true;
  }
  return (
    /^https?:\/\/localhost(:\d+)?$/.test(origin) ||
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)
  );
};

// CORS middleware supporting Vercel prod/previews, Capacitor Android (https://localhost), iOS, and local dev
app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader(
    "Access-Control-Allow-Origin",
    isAllowedOrigin(origin) ? origin : "https://indiangarment.vercel.app"
  );
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Accept, Origin, Cache-Control, Pragma, Expires");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  next();
});

const JWT_SECRET = process.env.JWT_SECRET || "secret123";

const makeToken = (user) =>
  jwt.sign({ id: user._id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: "7d" });

const protect = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
};

const adminOnly = (req, res, next) => {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only" });
  next();
};

const isOwnerOrAdmin = (req, email) => {
  if (!req.user) return false;
  if (req.user.role === "admin") return true;
  if (!req.user.email) return true; // Legacy token fallback
  return req.user.email.toLowerCase() === String(email || "").trim().toLowerCase();
};

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const calculateCouponDiscount = () => ({ code: "", discount: 0 });


const PORT = process.env.PORT || 5000;

let dbConnectPromise = null;
let lastDbError = "";
const ensureDbConnected = async () => {
  if (mongoose.connection.readyState === 1) return;
  const mongoUri = String(process.env.MONGO_URI || process.env.MONGO_URL || "").trim();
  if (!mongoUri) {
    lastDbError = "MONGO_URI is not configured in environment variables";
    throw new Error(lastDbError);
  }
  if (!dbConnectPromise) {
    dbConnectPromise = mongoose.connect(mongoUri, {
      maxPoolSize: 15,
      minPoolSize: 1,
      socketTimeoutMS: 45000,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      retryWrites: true,
      w: "majority",
    }).then(async (conn) => {
      lastDbError = "";
      console.log("✅ MongoDB connected with optimized pool");
      warmCache();
      startDbKeepAlive();
      return conn;
    }).catch((err) => {
      lastDbError = err?.message || "MongoDB connection failed";
      dbConnectPromise = null;
      throw err;
    });
  }
  await dbConnectPromise;
};

app.use("/api", async (req, res, next) => {
  try {
    await ensureDbConnected();
    next();
  } catch (err) {
    const missingUri = !String(process.env.MONGO_URI || process.env.MONGO_URL || "").trim();
    res.status(503).json({
      error: missingUri
        ? "Database not configured: add MONGO_URI to Render Environment Variables."
        : "Database connecting, please retry shortly",
    });
  }
});
// ✅ Root, health & favicon handlers
app.get("/", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "Indian Garment API",
    message: "Backend is running",
  });
});

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    dbConnected: mongoose.connection.readyState === 1,
    mongoUriConfigured: Boolean(String(process.env.MONGO_URI || process.env.MONGO_URL || "").trim()),
    merchantSyncConfigured: isMerchantSyncConfigured(),
    emailConfigured: isEmailConfigured(),
    emailProvider: getEmailProviderName(),
    timestamp: new Date().toISOString(),
  });
});

app.get("/warmup", async (req, res) => {
  try {
    await Promise.all([getRawProducts(), computeAdminSummary()]);
  } catch {}
  res.status(200).json({ status: "warmed", timestamp: new Date().toISOString() });
});

app.get("/favicon.ico", (req, res) => {
  res.status(204).end();
});

// ✅ Auth
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post("/api/register", authRateLimiter, async (req, res) => {
  try {
    const { name, username, email, password } = req.body;
    const finalName = String(name || username || "").trim();
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!finalName || !normalizedEmail || !password) {
      return res.status(400).json({ error: "All fields required" });
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address" });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }
    const [existingUser, hashed] = await Promise.all([
      User.findOne({ email: normalizedEmail }).select("_id").lean(),
      bcrypt.hash(password, 8),
    ]);
    if (existingUser) return res.status(409).json({ error: "Email already exists" });

    const user = await User.create({ name: finalName, email: normalizedEmail, password: hashed, role: "user" });
    invalidateCache("admin-users");
    invalidateCache("admin-summary");
    res.json({ message: "Registered", token: makeToken(user), user: { _id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/login", authRateLimiter, async (req, res) => {
  try {
    const email = (req.body.email || "").trim().toLowerCase();
    const { password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    const memoKey = `user-${email}`;
    let user = getMemo(memoKey);

    if (!user) {
      user = await User.findOne({ email }).select("_id name email password role").lean();
      if (user) setMemo(memoKey, user);
    }

    if (!user) return res.status(401).json({ error: "Invalid credentials" });
    if (!user.password) {
      return res.status(401).json({ error: "This account uses Google Sign-In. Please click Continue with Google." });
    }
    if (!(await bcrypt.compare(password, user.password)))
      return res.status(401).json({ error: "Invalid credentials" });
    res.json({ message: "Login successful", token: makeToken(user), user: { _id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/auth/google", authRateLimiter, async (req, res) => {
  try {
    const { credential } = req.body || {};
    if (!credential) return res.status(400).json({ error: "Google credential is required" });

    const expectedClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    if (!expectedClientId) {
      return res.status(503).json({ error: "Google Sign-In is not configured on the server yet (missing GOOGLE_CLIENT_ID)" });
    }

    const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!tokenRes.ok) return res.status(401).json({ error: "Invalid Google credential" });

    const payload = await tokenRes.json();
    const isValidIssuer = payload.iss === "accounts.google.com" || payload.iss === "https://accounts.google.com";
    const isEmailVerified = payload.email_verified === true || payload.email_verified === "true";
    const isUnexpired = Number(payload.exp || 0) * 1000 > Date.now();

    if (payload.aud !== expectedClientId || !isValidIssuer || !payload.email || !isEmailVerified || !isUnexpired) {
      return res.status(401).json({ error: "Google token verification failed" });
    }

    const email = payload.email.trim().toLowerCase();
    const displayName = (payload.name || email.split("@")[0]).trim();
    const googleId = String(payload.sub || "");
    const avatar = String(payload.picture || "");

    let user = await User.findOne({ email });
    if (!user) {
      user = await User.create({
        name: displayName,
        email,
        password: "",
        authProvider: "google",
        googleId,
        avatar,
        role: "user",
      });
      invalidateCache("admin-users");
      invalidateCache("admin-summary");
    } else {
      let dirty = false;
      if (googleId && !user.googleId) {
        user.googleId = googleId;
        dirty = true;
      }
      if (avatar && !user.avatar) {
        user.avatar = avatar;
        dirty = true;
      }
      if (dirty) await user.save();
    }

    clearMemo(`user-${email}`);
    res.json({
      message: "Google Sign-In successful",
      token: makeToken(user),
      user: { _id: user._id, name: user.name, email: user.email, role: user.role, avatar: user.avatar },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Fast cached binary image endpoint (supports single & multi-photo ?index / /:index)
app.get(["/api/products/:id/image", "/api/products/:id/image/:index"], async (req, res) => {
  try {
    const id = req.params.id;
    if (!isValidObjectId(id)) return res.status(404).end();
    const rawIdx = req.params.index !== undefined ? req.params.index : req.query.index;
    const idx = rawIdx !== undefined ? Math.max(0, parseInt(rawIdx, 10) || 0) : 0;
    const cacheKey = `${id}:${idx}`;
    let entry = imageCache.get(cacheKey) || (idx === 0 ? imageCache.get(id) : null);

    if (!entry) {
      const result = await withInFlight(`img:${cacheKey}`, async () => {
        if (imageCache.has(cacheKey)) return { entry: imageCache.get(cacheKey) };
        const product = await Product.findById(id).select("img images updatedAt").lean();
        if (!product) return null;

        const allSources = [];
        if (product.img && typeof product.img === "string") allSources.push(product.img);
        if (Array.isArray(product.images)) {
          for (const item of product.images) {
            if (typeof item === "string" && item && !allSources.includes(item)) {
              allSources.push(item);
            }
          }
        }
        const target = allSources[idx];
        if (!target) return null;
        if (!target.startsWith("data:image/")) {
          return { redirect: target.replace(/^http:\/\//, "https://") };
        }
        const cached = await cacheProductImage(id, target, product.updatedAt, idx);
        return cached ? { entry: cached } : null;
      });
      if (!result) return res.status(404).end();
      if (result.redirect) return res.redirect(302, result.redirect);
      entry = result.entry;
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("ETag", entry.etag);

    if (req.headers["if-none-match"] === entry.etag) {
      return res.status(304).end();
    }

    res.setHeader("Content-Type", entry.mimeType);
    res.setHeader("Content-Length", entry.buffer.length);
    return res.send(entry.buffer);
  } catch (err) {
    return res.status(404).end();
  }
});

// ✅ Products - Served from pre-compressed RAM cache with instant write invalidation
app.get("/api/products", async (req, res) => {
  try {
    const baseUrl = getRequestBaseUrl(req);
    const cacheKey = `products:${baseUrl}`;
    let entry = getCachedResponse(cacheKey);
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const rawProducts = await getRawProducts();
    const formatted = rawProducts.map((p) => formatProductForResponse(p, baseUrl));
    entry = setCachedResponse(cacheKey, formatted);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Product Search
app.get("/api/products/search", async (req, res) => {
  try {
    const q = (req.query.q || "").trim();
    if (!q) return res.json({ products: [], total: 0 });

    const baseUrl = getRequestBaseUrl(req);
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;
    const cacheKey = `products-search:${baseUrl}:${q.toLowerCase()}:${page}:${limit}`;

    const cached = getCachedResponse(cacheKey);
    if (cached) return sendCachedEntry(req, res, cached);

    const searchQuery = {
      $or: [
        { name: { $regex: q, $options: "i" } },
        { category: { $regex: q, $options: "i" } },
        { brand: { $regex: q, $options: "i" } },
      ],
    };

    const [products, total] = await Promise.all([
      Product.find(searchQuery)
        .select("_id name category price discountPrice img images inStock ratings reviews updatedAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(searchQuery),
    ]);

    const response = {
      products: products.map((p) => formatProductForResponse(p, baseUrl)),
      total,
      page,
      pages: Math.ceil(total / limit),
    };
    const entry = setCachedResponse(cacheKey, response);
    return sendCachedEntry(req, res, entry);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Single Product Lookup (used by direct share links when product is not yet cached)
app.get("/api/products/:id", async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: "Invalid product ID" });
    }
    const baseUrl = getRequestBaseUrl(req);
    const rawProducts = await getRawProducts();
    let product = rawProducts.find((p) => String(p._id) === String(req.params.id));
    if (!product) {
      product = await Product.findById(req.params.id).lean();
    }
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }
    return res.json(formatProductForResponse(product, baseUrl));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/products", protect, adminOnly, async (req, res) => {
  try {
    const baseUrl = getRequestBaseUrl(req);
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 50;
    const skip = (page - 1) * limit;
    const cacheKey = `admin-products:${baseUrl}:${page}:${limit}`;

    let entry = getCachedResponse(cacheKey);
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const allProducts = await getRawProducts();
    const total = allProducts.length;
    const paged = allProducts.slice(skip, skip + limit).map((p) => formatProductForResponse(p, baseUrl));
    entry = setCachedResponse(cacheKey, {
      products: paged,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const sanitizeProductImagesPayload = (rawImg, rawImages, existingSources = [], productId = "") => {
  const resolveUrlToken = (val) => {
    const str = String(val || "").trim();
    if (!str) return "";
    if (productId && str.includes(`/api/products/${productId}/image`)) {
      const m = str.match(/\/api\/products\/[^/]+\/image(?:\/(\d+))?/i);
      const idx = m && m[1] ? Math.max(0, parseInt(m[1], 10) || 0) : 0;
      return existingSources[idx] || "";
    }
    return str;
  };

  const merged = [];
  if (Array.isArray(rawImages)) {
    for (const item of rawImages) {
      const resolved = resolveUrlToken(item);
      if (resolved && !merged.includes(resolved)) merged.push(resolved);
      if (merged.length >= 10) break;
    }
  }
  const primaryResolved = resolveUrlToken(rawImg);
  if (primaryResolved && !merged.includes(primaryResolved)) {
    merged.unshift(primaryResolved);
  }
  const capped = merged.slice(0, 10);
  return {
    img: capped[0] || primaryResolved || "https://via.placeholder.com/400x500",
    images: capped,
  };
};

const triggerMerchantProductSync = (product, action = "update") => {
  if (!product || !isMerchantSyncConfigured()) return;
  const target = typeof product.toObject === "function" ? product.toObject() : product;
  setImmediate(() => {
    syncProductToMerchant(target)
      .then((result) => {
        if (result.status !== "skipped") {
          console.log(`🛒 Merchant auto-sync (${action}):`, JSON.stringify(result));
        }
      })
      .catch((err) => {
        console.error(`🛒 Merchant auto-sync (${action}) failed:`, err?.message || err);
      });
  });
};

const triggerMerchantProductDelete = (product) => {
  if (!product || !isMerchantSyncConfigured()) return;
  const target = typeof product.toObject === "function" ? product.toObject() : product;
  setImmediate(() => {
    deleteProductFromMerchant(target)
      .then((result) => {
        if (result.status !== "skipped") {
          console.log("🛒 Merchant auto-delete:", JSON.stringify(result));
        }
      })
      .catch((err) => {
        console.error("🛒 Merchant auto-delete failed:", err?.message || err);
      });
  });
};

app.post("/api/admin/products", protect, adminOnly, async (req, res) => {
  try {
    const createData = { ...req.body };
    delete createData.color;
    delete createData.occasion;
    const normalizedMedia = sanitizeProductImagesPayload(createData.img, createData.images);
    createData.img = normalizedMedia.img;
    createData.images = normalizedMedia.images;
    const product = await Product.create(createData);
    rawProductsCache = null;
    await cacheProductImages(product._id, product.img, product.images, product.updatedAt);
    invalidateCache("products");
    invalidateCache("admin-products");
    invalidateCache("admin-summary");
    const responseDoc = formatProductForResponse(product.toObject(), getRequestBaseUrl(req));
    triggerMerchantProductSync(product, "create");
    scheduleVercelDeployRebuild("product-create");
    res.status(201).json(responseDoc);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put("/api/admin/products/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid product ID" });
    const updateData = { ...req.body };
    delete updateData.color;
    delete updateData.occasion;

    const needsExistingSources =
      (typeof updateData.img === "string" && updateData.img.includes(`/api/products/${req.params.id}/image`)) ||
      (Array.isArray(updateData.images) &&
        updateData.images.some((u) => typeof u === "string" && u.includes(`/api/products/${req.params.id}/image`)));

    let existingSources = [];
    if (needsExistingSources) {
      const existingDoc = await Product.findById(req.params.id).select("img images").lean();
      if (!existingDoc) return res.status(404).json({ error: "Product not found" });
      if (existingDoc.img) existingSources.push(existingDoc.img);
      if (Array.isArray(existingDoc.images)) {
        for (const s of existingDoc.images) {
          if (typeof s === "string" && s && !existingSources.includes(s)) existingSources.push(s);
        }
      }
    }

    if (updateData.img !== undefined || updateData.images !== undefined) {
      const normalizedMedia = sanitizeProductImagesPayload(
        updateData.img,
        updateData.images,
        existingSources,
        req.params.id
      );
      updateData.img = normalizedMedia.img;
      updateData.images = normalizedMedia.images;
    }

    const product = await Product.findByIdAndUpdate(req.params.id, updateData, { new: true }).lean();
    if (!product) return res.status(404).json({ error: "Product not found" });

    rawProductsCache = null;
    clearProductImageCache(req.params.id);
    await cacheProductImages(product._id, product.img, product.images, product.updatedAt);
    invalidateCache("products");
    invalidateCache("admin-products");
    invalidateCache("admin-summary");
    const responseDoc = formatProductForResponse(product, getRequestBaseUrl(req));
    triggerMerchantProductSync(product, "update");
    scheduleVercelDeployRebuild("product-update");
    res.json(responseDoc);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/products/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid product ID" });
    const deleted = await Product.findByIdAndDelete(req.params.id).lean();
    rawProductsCache = null;
    clearProductImageCache(req.params.id);
    invalidateCache("products");
    invalidateCache("admin-products");
    invalidateCache("admin-summary");
    if (deleted) {
      triggerMerchantProductDelete(deleted);
      scheduleVercelDeployRebuild("product-delete");
    }
    res.json({ message: "Product deleted" });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/admin/merchant-sync", protect, adminOnly, async (req, res) => {
  try {
    await ensureDbConnected();
    const summary = await syncAllProductsToMerchant(Product);
    if (summary.status === "skipped") {
      return res.status(400).json(summary);
    }
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Addresses
app.get("/api/checkout/addresses/:email", protect, async (req, res) => {
  try {
    const email = (req.params.email || "").trim().toLowerCase();
    if (!email || !isOwnerOrAdmin(req, email)) return res.status(403).json({ error: "Access denied" });
    const cacheKey = `addresses:${email}`;
    let entry = getCachedResponse(cacheKey);
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const data = await Address.find({ userEmail: req.params.email }).sort({ createdAt: -1 }).lean();
    entry = setCachedResponse(cacheKey, data, USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/checkout/addresses", protect, async (req, res) => {
  try {
    const email = (req.body.userEmail || req.user?.email || "").trim().toLowerCase();
    if (!email || !isOwnerOrAdmin(req, email)) return res.status(403).json({ error: "Access denied" });
    const address = await Address.create({ ...req.body, userEmail: email });
    invalidateCache(`addresses:${email}`);
    invalidateCache("admin-addresses");
    res.json(address);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Orders - GET
app.get("/api/checkout/orders/:email", protect, async (req, res) => {
  try {
    const email = req.params.email || req.query.email;
    if (!email) return res.status(400).json({ error: "Email required" });
    if (!isOwnerOrAdmin(req, email)) return res.status(403).json({ error: "Access denied" });
    const cacheKey = `orders:${email.trim().toLowerCase()}`;
    let entry = getCachedResponse(cacheKey);
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const orders = await Order.find({ "user.email": email }).sort({ createdAt: -1 }).lean();
    entry = setCachedResponse(cacheKey, orders, USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Orders - CREATE (with server-side product price, stock, quantity, pincode & coupon verification)
export const createOrderHandler = (deps = {}) => async (req, res) => {
  const ProductModel = deps.ProductModel || Product;
  const OrderModel = deps.OrderModel || Order;
  const UserModel = deps.UserModel || User;
  const notifyOrder = deps.notifyOrder || notifyOrderCreated;

  try {
    const { user, items = [], shippingAddress = {}, paymentMethod = "cod", couponCode = "" } = req.body;
    const customerEmail = (user?.email || req.user?.email || "").trim().toLowerCase();
    if (!customerEmail || !isOwnerOrAdmin(req, customerEmail)) {
      return res.status(403).json({ error: "Valid signed-in account required" });
    }
    if (!Array.isArray(items) || !items.length) {
      return res.status(400).json({ error: "Cart is empty" });
    }
    if (!shippingAddress.fullName || !shippingAddress.phone || !shippingAddress.line1 || !shippingAddress.city || !shippingAddress.pincode) {
      return res.status(400).json({ error: "Complete shipping address is required" });
    }

    const deliveryCheck = validateOrderDeliveryPincode(shippingAddress.pincode);
    if (!deliveryCheck.ok) {
      return res.status(400).json({
        error: deliveryCheck.error,
        allowedPincodes: DELIVERY_PINCODES,
      });
    }

    const normalizedMethod = String(paymentMethod || "cod").trim().toLowerCase();
    if (normalizedMethod === "upi") {
      return res.status(400).json({ error: "UPI payment is disabled. Please use Cash on Delivery (COD)." });
    }

    const validIds = items.map((i) => i.product || i._id).filter(isValidObjectId);
    const dbProducts = validIds.length
      ? await ProductModel.find({ _id: { $in: validIds } }).select("_id name price inStock brand").lean()
      : [];
    const productMap = new Map(dbProducts.map((p) => [String(p._id), p]));

    const processedItems = [];
    for (const item of items) {
      const pid = String(item.product || item._id || "");
      const dbProd = productMap.get(pid);
      if (dbProd && dbProd.inStock === false) {
        return res.status(400).json({ error: `"${dbProd.name}" is currently out of stock` });
      }
      const qty = Math.max(1, Math.min(20, parseInt(item.quantity || item.count || 1, 10) || 1));
      const unitPrice = dbProd ? Number(dbProd.price || 0) : Math.max(0, Number(item.price || 0));
      const chosenSize = Array.isArray(item.size) ? (item.size[0] || "Standard") : (item.size || "Standard");

      processedItems.push({
        product: isValidObjectId(pid) ? pid : undefined,
        name: dbProd?.name || item.name || "Garment",
        price: unitPrice,
        img: typeof item.img === "string" && !item.img.startsWith("data:image/") ? item.img : "",
        size: String(chosenSize),
        fabric: item.fabric || "",
        color: item.color || "",
        brand: dbProd?.brand || item.brand || "Indian Garment",
        quantity: qty,
        count: qty,
      });
    }

    const subTotal = processedItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const { code: appliedCoupon, discount: discountAmount } = calculateCouponDiscount(couponCode, subTotal);
    const totalAmount = Math.max(0, subTotal - discountAmount);

    const cleanShipping = {
      ...shippingAddress,
      pincode: deliveryCheck.pincode,
      mapUrl:
        typeof shippingAddress.mapUrl === "string" && /^https?:\/\//i.test(shippingAddress.mapUrl.trim())
          ? shippingAddress.mapUrl.trim()
          : Number.isFinite(Number(shippingAddress.lat)) && Number.isFinite(Number(shippingAddress.lng))
            ? `https://www.google.com/maps?q=${Number(shippingAddress.lat)},${Number(shippingAddress.lng)}`
            : "",
    };

    const order = await OrderModel.create({
      user: { name: user?.name || shippingAddress.fullName, email: customerEmail },
      items: processedItems,
      shippingAddress: cleanShipping,
      couponCode: appliedCoupon,
      discountAmount,
      totalAmount,
      paymentMethod: "cod",
      paymentStatus: "pending",
      orderStatus: "pending",
    });

    invalidateCache(`orders:${customerEmail}`);
    invalidateCache("admin-orders");
    invalidateCache("admin-summary");

    const orderObj = typeof order.toObject === "function" ? order.toObject() : order;
    const resolveAdminEmail = async () => {
      const adminUser = await UserModel.findOne({ role: "admin" }).select("email").lean();
      return adminUser?.email || "";
    };
    const notificationPromise = notifyOrder(orderObj, { resolveAdminEmail })
      .then((summary) => {
        console.log("Order notifications:", JSON.stringify({ orderId: orderObj._id, email: summary.email, whatsapp: summary.whatsapp }));
        return summary;
      })
      .catch((err) => {
        console.error("Order notification error:", err.message);
        return null;
      });

    const fallbackContent = buildOrderNotificationContent(orderObj);
    const timeoutFallback = {
      pending: true,
      links: {
        adminWhatsappUrl: fallbackContent.adminWhatsappUrl,
        clientWhatsappUrl: fallbackContent.clientWhatsappUrl,
      },
    };
    const notifications = await Promise.race([
      notificationPromise,
      new Promise((resolve) => setTimeout(() => resolve(timeoutFallback), 8000)),
    ]);

    return res.json({ ...orderObj, notifications: notifications || timeoutFallback });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

app.post("/api/checkout/create-order", orderRateLimiter, protect, createOrderHandler());

app.post("/api/admin/test-email", protect, adminOnly, async (_req, res) => {
  try {
    const targets = resolveAdminEmails();
    const target = targets.join(", ");
    const result = await sendEmailMessage({
      to: targets,
      subject: "Indian Garment — Store Admin Email Diagnostic",
      text: `Live email test from Indian Garment backend at ${new Date().toISOString()}.`,
    });
    res.json({ target, targets, emailConfigured: isEmailConfigured(), result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Orders - UPI discontinued
app.post("/api/checkout/confirm-upi", protect, async (_req, res) => {
  res.status(410).json({ error: "UPI payment is discontinued. Please place orders using Cash on Delivery (COD)." });
});

// ✅ Orders - CANCEL
app.delete("/api/checkout/orders/:id", protect, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid order ID" });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (!isOwnerOrAdmin(req, order.user?.email)) return res.status(403).json({ error: "Access denied" });
    if (order.orderStatus === "delivered") return res.status(400).json({ error: "Delivered orders cannot be cancelled" });
    if (order.orderStatus === "cancelled") return res.status(400).json({ error: "Order already cancelled" });
    order.orderStatus = "cancelled";
    order.paymentStatus = "cancelled";
    await order.save();
    if (order.user?.email) invalidateCache(`orders:${order.user.email.trim().toLowerCase()}`);
    invalidateCache("admin-orders");
    invalidateCache("admin-summary");
    res.json({ message: "Order cancelled successfully" });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Shop Visit Requests - Public booking with rate limit, honeypot & strict validation
app.post("/api/visit-requests", visitRateLimiter, async (req, res) => {
  try {
    const validated = validateVisitRequestPayload(req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const visitDoc = await VisitRequest.create(validated.data);
    let emailSent = false;
    let emailError = "";

    try {
      const emailRes = await Promise.race([
        notifyVisitRequestCreated(visitDoc.toObject()),
        new Promise((resolve) =>
          setTimeout(() => resolve({ status: "failed", error: "Email notification timed out" }), 6000)
        ),
      ]);
      emailSent = emailRes?.status === "sent";
      if (!emailSent) {
        emailError = String(emailRes?.error || emailRes?.reason || "Email dispatch skipped").slice(0, 240);
        console.error("Visit request email not sent:", emailError);
      }
    } catch (emailErr) {
      emailError = String(emailErr?.message || "Email dispatch failed").slice(0, 240);
      console.error("Visit request email error:", emailError);
    }

    await VisitRequest.findByIdAndUpdate(visitDoc._id, {
      $set: { emailSent, emailError },
    }).catch(() => {});

    invalidateCache("admin-visit-requests");
    res.json({
      ok: true,
      id: visitDoc._id,
      emailSent,
      visitRequest: { ...visitDoc.toObject(), emailSent, emailError },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Admin bootstrap - single round-trip loads summary, products, users, orders, and visit requests
app.get("/api/admin/bootstrap", protect, adminOnly, async (req, res) => {
  try {
    const baseUrl = getRequestBaseUrl(req);
    const cacheKey = `admin-bootstrap:${baseUrl}`;
    let entry = getCachedResponse(cacheKey);
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    entry = await withInFlight(cacheKey, async () => {
      const [summary, rawProducts, users, orders, visitRequests] = await Promise.all([
        computeAdminSummary(),
        getRawProducts(),
        fetchAdminUsers(),
        fetchAdminOrders(),
        VisitRequest.find().sort({ createdAt: -1 }).lean(),
      ]);
      const formattedProducts = rawProducts.map((p) => formatProductForResponse(p, baseUrl));
      return setCachedResponse(
        cacheKey,
        { summary, products: formattedProducts, users, orders, visitRequests },
        USER_CACHE_TTL
      );
    });
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Admin routes - cached with instant invalidation
app.get("/api/admin/summary", protect, adminOnly, async (req, res) => {
  try {
    let entry = getCachedResponse("admin-summary");
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const summary = await computeAdminSummary();
    entry = setCachedResponse("admin-summary", summary);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/users", protect, adminOnly, async (req, res) => {
  try {
    let entry = getCachedResponse("admin-users");
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const users = await User.find().select("-password").sort({ createdAt: -1 }).lean();
    entry = setCachedResponse("admin-users", users, USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.patch("/api/admin/users/:id/role", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid user ID" });
    const { role } = req.body;
    if (!["user", "admin"].includes(role)) return res.status(400).json({ error: "Invalid role" });
    const user = await User.findByIdAndUpdate(req.params.id, { $set: { role } }, { new: true }).select("-password").lean();
    if (!user) return res.status(404).json({ error: "User not found" });
    clearMemo(`user-${user.email}`);
    invalidateCache("admin-users");
    res.json(user);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/users/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid user ID" });
    if (String(req.user?.id) === String(req.params.id)) {
      return res.status(400).json({ error: "Cannot delete your own admin account" });
    }
    const deleted = await User.findByIdAndDelete(req.params.id).lean();
    if (!deleted) return res.status(404).json({ error: "User not found" });
    if (deleted.email) {
      const normalizedEmail = deleted.email.trim().toLowerCase();
      clearMemo(`user-${normalizedEmail}`);
      invalidateCache(`orders:${normalizedEmail}`);
      invalidateCache(`addresses:${normalizedEmail}`);
      await Address.deleteMany({ userEmail: normalizedEmail }).catch(() => {});
    }
    invalidateCache("admin-users");
    invalidateCache("admin-addresses");
    invalidateCache("admin-summary");
    res.json({ message: "User deleted", id: req.params.id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/orders", protect, adminOnly, async (req, res) => {
  try {
    let entry = getCachedResponse("admin-orders");
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const orders = await fetchAdminOrders();
    entry = setCachedResponse("admin-orders", orders, USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/addresses", protect, adminOnly, async (req, res) => {
  try {
    let entry = getCachedResponse("admin-addresses");
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const addresses = await Address.find().sort({ createdAt: -1 }).lean();
    entry = setCachedResponse("admin-addresses", addresses || [], USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.patch("/api/admin/orders/:id/status", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid order ID" });
    const { paymentStatus, orderStatus } = req.body;
    const update = {};
    if (paymentStatus !== undefined) update.paymentStatus = paymentStatus;
    if (orderStatus !== undefined) update.orderStatus = orderStatus;
    const order = await Order.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).lean();
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.user?.email) invalidateCache(`orders:${order.user.email.trim().toLowerCase()}`);
    invalidateCache("admin-orders");
    invalidateCache("admin-summary");
    res.json(order);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/orders/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid order ID" });
    const deleted = await Order.findByIdAndDelete(req.params.id).lean();
    if (!deleted) return res.status(404).json({ error: "Order not found" });
    if (deleted.user?.email) invalidateCache(`orders:${deleted.user.email.trim().toLowerCase()}`);
    invalidateCache("admin-orders");
    invalidateCache("admin-summary");
    res.json({ message: "Order deleted", id: req.params.id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/visit-requests", protect, adminOnly, async (req, res) => {
  try {
    let entry = getCachedResponse("admin-visit-requests");
    if (entry) return sendCachedEntry(req, res, entry, { noStore: true });

    const requests = await VisitRequest.find().sort({ createdAt: -1 }).lean();
    entry = setCachedResponse("admin-visit-requests", requests || [], USER_CACHE_TTL);
    return sendCachedEntry(req, res, entry, { noStore: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.patch("/api/admin/visit-requests/:id/status", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid visit request ID" });
    const status = String(req.body?.status || "").trim().toLowerCase();
    if (!["pending", "confirmed", "visited", "cancelled"].includes(status)) {
      return res.status(400).json({ error: "Invalid visit status" });
    }
    const updated = await VisitRequest.findByIdAndUpdate(
      req.params.id,
      { $set: { status } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: "Visit request not found" });
    invalidateCache("admin-visit-requests");
    res.json(updated);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/visit-requests/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid visit request ID" });
    const deleted = await VisitRequest.findByIdAndDelete(req.params.id).lean();
    if (!deleted) return res.status(404).json({ error: "Visit request not found" });
    invalidateCache("admin-visit-requests");
    res.json({ message: "Visit request deleted", id: req.params.id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/robots.txt", (req, res) => {
  res.type("text/plain; charset=utf-8").send("User-agent: *\nAllow: /\n");
});

// ✅ 404 catch-all
app.use((req, res) => {
  console.log(`❌ 404: ${req.method} ${req.originalUrl}`);
  res.status(404).json({
    error: "Route not found",
    method: req.method,
    path: req.path,
    fullUrl: req.originalUrl,
  });
});

// ✅ Global JSON error handler (catches malformed JSON / body errors cleanly)
app.use((err, req, res, next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON request body" });
  }
  console.error("Unhandled server error:", err?.message || err);
  res.status(err?.status || 500).json({ error: err?.message || "Internal server error" });
});

// Start HTTP server immediately so health checks never block on MongoDB cold handshake
const server = app.listen(PORT, () => console.log(`🚀 Indian Garment server on port ${PORT}`));
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

ensureDbConnected().catch((err) => {
  console.error("❌ DB connection failed:", err.message);
});

const DAILY_SYNC_MS = 24 * 60 * 60 * 1000;
const isTestProcess =
  process.env.NODE_ENV === "test" || process.argv.some((a) => a.includes("--test"));

if (!isTestProcess && process.env.DISABLE_MERCHANT_DAILY_SYNC !== "true") {
  const dailyTimer = setInterval(async () => {
    if (!isMerchantSyncConfigured()) return;
    try {
      await ensureDbConnected();
      const summary = await syncAllProductsToMerchant(Product);
      console.log("🛒 Scheduled daily Merchant sync:", JSON.stringify(summary));
    } catch (err) {
      console.error("🛒 Scheduled daily Merchant sync failed:", err?.message || err);
    }
  }, DAILY_SYNC_MS);
  if (typeof dailyTimer.unref === "function") dailyTimer.unref();
}
