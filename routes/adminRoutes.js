import express from "express";
import multer from "multer";
import User from "../models/User.js";
import Product from "../models/Product.js";
import Order from "../models/Order.js";
import Address from "../models/Address.js";

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(String(file?.mimetype || "").toLowerCase())) {
      return cb(new Error("Only JPEG, PNG, and WebP images are allowed"));
    }
    return cb(null, true);
  },
});

export function createAdminRouter({ protect, adminOnly } = {}) {
  const router = express.Router();

  const requireAdmin = [
    typeof protect === "function"
      ? protect
      : (_req, res) => res.status(401).json({ error: "Authentication middleware required" }),
    typeof adminOnly === "function"
      ? adminOnly
      : (_req, res) => res.status(403).json({ error: "Admin authorization required" }),
  ];

  router.use(...requireAdmin);

  router.get("/summary", async (_req, res) => {
    try {
      const [users, products, orders, revenueAgg] = await Promise.all([
        User.countDocuments(),
        Product.countDocuments(),
        Order.countDocuments(),
        Order.aggregate([
          { $match: { orderStatus: "delivered" } },
          { $group: { _id: null, total: { $sum: "$totalAmount" } } },
        ]),
      ]);
      res.json({ users, products, orders, revenue: revenueAgg[0]?.total || 0 });
    } catch {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/users", async (_req, res) => {
    try {
      const users = await User.find().select("-password").sort({ createdAt: -1 }).lean();
      res.json(users);
    } catch {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/products", async (_req, res) => {
    try {
      const products = await Product.find().sort({ createdAt: -1 }).lean();
      res.json(products);
    } catch {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/orders", async (_req, res) => {
    try {
      const orders = await Order.find().sort({ createdAt: -1 }).lean();
      res.json(orders);
    } catch {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.get("/addresses", async (_req, res) => {
    try {
      const addresses = await Address.find().sort({ createdAt: -1 }).lean();
      res.json(addresses);
    } catch {
      res.status(500).json({ error: "Internal server error" });
    }
  });

  router.post("/upload", upload.single("image"), (req, res) => {
    if (!req.file?.buffer) {
      return res.status(400).json({ error: "No image uploaded" });
    }
    const dataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    return res.json({ imageUrl: dataUrl });
  });

  return router;
}

export default createAdminRouter();
