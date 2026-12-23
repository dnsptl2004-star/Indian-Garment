import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import path from "path";
import { fileURLToPath } from "url";

import User from "./models/User.js";
import Product from "./models/Product.js";
import Address from "./models/Address.js";
import Order from "./models/Order.js";
import { buildOrderNotificationContent, notifyOrderCreated } from "./utils/orderNotifications.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

// Optimized CORS setup
app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Cache-Control, Pragma, Expires, X-Requested-With, Accept");
  res.setHeader("Access-Control-Allow-Credentials", "true");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  
  next();
});

app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Health check endpoint for keep-alive monitoring
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

// Warmup endpoint to pre-load resources and keep server warm
app.get("/warmup", async (req, res) => {
  try {
    // Pre-load database connection
    if (mongoose.connection.readyState !== 1) {
      await connectToDatabase();
    }
    // Pre-warm with a simple query
    await User.findOne().limit(1).lean().catch(() => {});
    res.status(200).json({ status: "warmed", timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
  }
});

// Cache middleware for static responses
const cacheMiddleware = (duration) => {
  return (req, res, next) => {
    res.set('Cache-Control', `public, max-age=${duration}`);
    next();
  };
};

const JWT_SECRET = process.env.JWT_SECRET || "secret123";

// Simple in-memory cache for user sessions (email -> user data + timestamp)
const userCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Token cache to avoid repeated JWT verification
const tokenCache = new Map();
const TOKEN_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

const getCachedUser = (email) => {
  const cached = userCache.get(email);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.user;
  }
  userCache.delete(email);
  return null;
};

const setCachedUser = (email, user) => {
  userCache.set(email, { user, timestamp: Date.now() });
};

const getCachedToken = (token) => {
  const cached = tokenCache.get(token);
  if (cached && Date.now() - cached.timestamp < TOKEN_CACHE_TTL) {
    return cached.user;
  }
  tokenCache.delete(token);
  return null;
};

const setCachedToken = (token, user) => {
  tokenCache.set(token, { user, timestamp: Date.now() });
};

const makeToken = (user) =>
  jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: "7d" });

const protect = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "No token" });
    
    // Check cache first
    const cachedUser = getCachedToken(token);
    if (cachedUser) {
      req.user = cachedUser;
      return next();
    }
    
    req.user = jwt.verify(token, JWT_SECRET);
    setCachedToken(token, req.user);
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
};

const adminOnly = (req, res, next) => {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only" });
  next();
};


// ✅ Auth
app.post("/api/register", async (req, res) => {
  try {
    const { name, username, email, password } = req.body;
    const finalName = name || username;
    if (!finalName || !email || !password) return res.status(400).json({ error: "All fields required" });
    
    // Check cache first for existing user
    const cachedExisting = getCachedUser(email);
    if (cachedExisting) return res.status(409).json({ error: "Email already exists" });
    
    const [existingUser, hashed] = await Promise.all([
      User.findOne({ email }).lean(),
      bcrypt.hash(password, 3)
    ]);
    if (existingUser) {
      setCachedUser(email, existingUser);
      return res.status(409).json({ error: "Email already exists" });
    }

    const user = await User.create({ name: finalName, email, password: hashed, role: "user" });
    res.json({ message: "Registered", token: makeToken(user), user: { _id: user._id, name: user.name, email: user.email, role: user.role } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Check cache first for recent successful logins
    const cachedUser = getCachedUser(email);
    
    if (cachedUser) {
      const isMatch = await bcrypt.compare(password, cachedUser.password);
      if (isMatch) {
        return res.json({ 
          message: "Login successful", 
          token: makeToken(cachedUser), 
          user: { _id: cachedUser._id, name: cachedUser.name, email: cachedUser.email, role: cachedUser.role }
        });
      }
    }
    
    const user = await User.findOne({ email })
      .select('_id name email password role')
      .hint({ email: 1 })
      .lean()
      .maxTimeMS(5000);
    
    if (!user) return res.status(401).json({ error: "Invalid credentials" });
    if (!user.password) {
      return res.status(401).json({ error: "This account uses Google Sign-In. Please click Continue with Google." });
    }
    
    const isMatch = await bcrypt.compare(password, user.password);
    
    if (!isMatch) return res.status(401).json({ error: "Invalid credentials" });
    
    // Cache successful login
    setCachedUser(email, user);
    
    res.json({ 
      message: "Login successful", 
      token: makeToken(user), 
      user: { _id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) { 
    res.status(500).json({ error: err.message }); 
  }
});

app.post("/api/auth/google", async (req, res) => {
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

    setCachedUser(email, user.toObject ? user.toObject() : user);
    res.json({
      message: "Google Sign-In successful",
      token: makeToken(user),
      user: { _id: user._id, name: user.name, email: user.email, role: user.role, avatar: user.avatar },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Products - No stale caching so admin edits reflect immediately
app.get("/api/products", async (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  try {
    const products = await Product.find().sort({ createdAt: -1 });
    res.json(products);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/products", protect, adminOnly, async (req, res) => {
  try {
    const products = await Product.find().sort({ createdAt: -1 });
    res.json(products);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/admin/products", protect, adminOnly, async (req, res) => {
  try {
    const product = await Product.create(req.body);
    res.status(201).json(product);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put("/api/admin/products/:id", protect, adminOnly, async (req, res) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true });
    res.json(product);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/products/:id", protect, adminOnly, async (req, res) => {
  try {
    await Product.findByIdAndDelete(req.params.id);
    res.json({ message: "Product deleted" });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Addresses
app.get("/api/checkout/addresses/:email", async (req, res) => {
  try {
    const data = await Address.find({ userEmail: req.params.email }).sort({ createdAt: -1 });
    res.json(data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/checkout/addresses", async (req, res) => {
  try {
    const address = await Address.create(req.body);
    res.json(address);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Orders - GET (supports both path and query param)
app.get("/api/checkout/orders/:email", async (req, res) => {
  try {
    const email = req.params.email || req.query.email;
    if (!email) return res.status(400).json({ error: "Email required" });
    const orders = await Order.find({ "user.email": email }).sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Orders - CREATE
app.post("/api/checkout/create-order", async (req, res) => {
  try {
    const { user, items = [], shippingAddress, paymentMethod = "cod" } = req.body;
    if (!items.length) return res.status(400).json({ error: "Cart is empty" });
    if (String(paymentMethod).trim().toLowerCase() === "upi") {
      return res.status(400).json({ error: "UPI payment is disabled. Please use Cash on Delivery (COD)." });
    }
    const totalAmount = items.reduce((sum, i) => sum + Number(i.price || 0) * Math.max(1, Number(i.quantity || i.count || 1)), 0);
    const cleanShipping = shippingAddress && typeof shippingAddress === "object"
      ? {
          ...shippingAddress,
          mapUrl:
            typeof shippingAddress.mapUrl === "string" && /^https?:\/\//i.test(shippingAddress.mapUrl.trim())
              ? shippingAddress.mapUrl.trim()
              : Number.isFinite(Number(shippingAddress.lat)) && Number.isFinite(Number(shippingAddress.lng))
                ? `https://www.google.com/maps?q=${Number(shippingAddress.lat)},${Number(shippingAddress.lng)}`
                : "",
        }
      : shippingAddress;
    const order = await Order.create({ user, items, shippingAddress: cleanShipping, totalAmount, paymentMethod: "cod", paymentStatus: "pending", orderStatus: "pending" });
    const orderObj = order.toObject();
    const resolveAdminEmail = async () => {
      const adminUser = await User.findOne({ role: "admin" }).select("email").lean();
      return adminUser?.email || "";
    };
    const fallbackContent = buildOrderNotificationContent(orderObj);
    const timeoutFallback = {
      pending: true,
      links: {
        adminWhatsappUrl: fallbackContent.adminWhatsappUrl,
        clientWhatsappUrl: fallbackContent.clientWhatsappUrl,
      },
    };
    const notifications = await Promise.race([
      notifyOrderCreated(orderObj, { resolveAdminEmail }).catch(() => timeoutFallback),
      new Promise((resolve) => setTimeout(() => resolve(timeoutFallback), 3500)),
    ]);
    res.json({ ...orderObj, notifications: notifications || timeoutFallback });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Orders - UPI discontinued
app.post("/api/checkout/confirm-upi", async (_req, res) => {
  res.status(410).json({ error: "UPI payment is discontinued. Please place orders using Cash on Delivery (COD)." });
});

// ✅ Orders - CANCEL
app.delete("/api/checkout/orders/:id", async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.orderStatus === "delivered") return res.status(400).json({ error: "Delivered orders cannot be cancelled" });
    if (order.orderStatus === "cancelled") return res.status(400).json({ error: "Order already cancelled" });
    order.orderStatus = "cancelled";
    order.paymentStatus = "cancelled";
    await order.save();
    res.json({ message: "Order cancelled successfully" });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ Admin routes - inline
app.get("/api/admin/bootstrap", protect, adminOnly, async (_req, res) => {
  try {
    const [usersCount, productsCount, ordersCount, revenueAgg, products, users, orders] = await Promise.all([
      User.estimatedDocumentCount(),
      Product.estimatedDocumentCount(),
      Order.estimatedDocumentCount(),
      Order.aggregate([
        { $match: { orderStatus: "delivered" } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } },
      ]),
      Product.find().sort({ createdAt: -1 }).lean(),
      User.find().select("-password").sort({ createdAt: -1 }).lean(),
      Order.find().select("-items.img").sort({ createdAt: -1 }).lean(),
    ]);
    res.json({
      summary: {
        users: usersCount,
        products: productsCount,
        orders: ordersCount,
        revenue: revenueAgg[0]?.total || 0,
      },
      products,
      users,
      orders,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/summary", protect, adminOnly, async (req, res) => {
  try {
    const [users, products, orders, revenue] = await Promise.all([
      User.estimatedDocumentCount(),
      Product.estimatedDocumentCount(),
      Order.estimatedDocumentCount(),
      Order.aggregate([
        { $match: { orderStatus: "delivered" } },
        { $group: { _id: null, total: { $sum: "$totalAmount" } } }
      ])
    ]);
    res.json({ users, products, orders, revenue: revenue[0]?.total || 0 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/users", protect, adminOnly, async (req, res) => {
  try {
    const users = await User.find().select("-password").sort({ createdAt: -1 });
    res.json(users);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.patch("/api/admin/users/:id/role", protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid user ID" });
    const { role } = req.body;
    if (!["user", "admin"].includes(role)) return res.status(400).json({ error: "Invalid role" });
    const user = await User.findByIdAndUpdate(req.params.id, { $set: { role } }, { new: true });
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/users/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid user ID" });
    if (String(req.user?.id) === String(req.params.id)) {
      return res.status(400).json({ error: "Cannot delete your own admin account" });
    }
    const deleted = await User.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: "User not found" });
    if (deleted.email) {
      await Address.deleteMany({ userEmail: deleted.email.trim().toLowerCase() }).catch(() => {});
    }
    res.json({ message: "User deleted", id: req.params.id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/products", protect, adminOnly, async (req, res) => {
  try { res.json(await Product.find().sort({ createdAt: -1 })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/orders", protect, adminOnly, async (req, res) => {
  try { res.json(await Order.find().sort({ createdAt: -1 })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/admin/addresses", protect, adminOnly, async (req, res) => {
  try {
    const addresses = await Address.find().sort({ createdAt: -1 });
    res.json(addresses || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.patch("/api/admin/orders/:id/status", protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid order ID" });
    const { paymentStatus, orderStatus } = req.body;
    const update = {};
    if (paymentStatus !== undefined) update.paymentStatus = paymentStatus;
    if (orderStatus !== undefined) update.orderStatus = orderStatus;
    const order = await Order.findByIdAndUpdate(req.params.id, { $set: update }, { new: true });
    if (!order) return res.status(404).json({ error: "Order not found" });
    res.json(order);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete("/api/admin/orders/:id", protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid order ID" });
    const deleted = await Order.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Order not found" });
    res.json({ message: "Order deleted", id: req.params.id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ✅ 404 catch-all
app.use((req, res) => {
  console.log(`❌ 404: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ 
    error: "Route not found", 
    method: req.method,
    path: req.path,
    fullUrl: req.originalUrl 
  });
});

const PORT = process.env.PORT || 5000;

// Cache database connection for serverless platforms
let cachedDb = null;

async function connectToDatabase() {
  if (cachedDb) {
    return cachedDb;
  }
  
  const opts = {
    maxPoolSize: 5,
    minPoolSize: 1,
    serverSelectionTimeoutMS: 3000,
    socketTimeoutMS: 30000,
    connectTimeoutMS: 5000,
  };
  
  cachedDb = await mongoose.connect(process.env.MONGO_URI, opts);
  return cachedDb;
}

// Keep-alive ping to prevent cold starts on serverless platforms
setInterval(() => {
  if (mongoose.connection.readyState === 1) {
    mongoose.connection.db.admin().ping().catch(() => {});
  }
}, 120000); // Ping every 2 minutes

connectToDatabase()
  .then(() => {
    app.listen(PORT, () => console.log(`🚀 Indian Garment server on port ${PORT}`));
  })
  .catch(err => { console.error("❌ DB connection failed:", err.message); process.exit(1); });