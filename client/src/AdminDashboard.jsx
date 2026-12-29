import React, { useEffect, useState, useCallback, useMemo } from "react";
import "./AdminDashboard.css";
import {
  authApi,
  FALLBACK_GARMENT_IMAGE,
  resolveOrderItemImage,
  buildGoogleMapsUrl,
  buildOrderWhatsAppUrl,
  shareProductLink,
} from "./api";
import {
  SHOP_NAME,
  SHOP_ADDRESS,
  SHOP_ADDRESS_EN,
  SHOP_ADDRESS_GU,
  SHOP_PHONE,
  SHOP_HOURS,
  DELIVERY_AVAILABILITY_NOTE,
  getShopDirectionsUrl,
  isShopFieldConfigured,
} from "./shopConfig";

const ADMIN_CACHE_KEY = "ig_admin_cache_v1";
const LEGACY_SESSION_CACHE_KEY = "ig_admin_cache";
const STORE_PRODUCTS_CACHE_KEY = "ig_products_cache_v2";

const escapeCsvCell = (val) => {
  let str = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

const downloadCsvFile = (filename, headers, rows) => {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const readAdminCache = () => {
  try {
    const raw =
      localStorage.getItem(ADMIN_CACHE_KEY) ||
      sessionStorage.getItem(LEGACY_SESSION_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
    const storeProductsRaw = localStorage.getItem(STORE_PRODUCTS_CACHE_KEY);
    if (storeProductsRaw) {
      const storeProducts = JSON.parse(storeProductsRaw);
      if (Array.isArray(storeProducts) && storeProducts.length > 0) {
        return { products: storeProducts };
      }
    }
    return {};
  } catch {
    return {};
  }
};

function AdminDashboard({ user, onLogout, onSwitchToStore }) {
  const initialCache = useMemo(readAdminCache, []);
  const [tab, setTab] = useState("summary");
  const [summary, setSummary] = useState(initialCache.summary || {});
  const [users, setUsers] = useState(initialCache.users || []);
  const [products, setProducts] = useState(initialCache.products || []);
  const [orders, setOrders] = useState(initialCache.orders || []);
  const [visitRequests, setVisitRequests] = useState(initialCache.visitRequests || []);
  const [message, setMessage] = useState("");
  const [copiedProductId, setCopiedProductId] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [productCategoryFilter, setProductCategoryFilter] = useState("all");
  const [productStockFilter, setProductStockFilter] = useState("all");
  const [userSearch, setUserSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [productVisibleCount, setProductVisibleCount] = useState(() => {
    const saved = Number(localStorage.getItem("ig_admin_page_size") || 25);
    return Number.isFinite(saved) && saved >= 10 ? saved : 25;
  });
  const [orderVisibleCount, setOrderVisibleCount] = useState(() => {
    const saved = Number(localStorage.getItem("ig_admin_page_size") || 25);
    return Number.isFinite(saved) && saved >= 10 ? saved : 25;
  });
  const [adminPageSize, setAdminPageSize] = useState(() => {
    const saved = Number(localStorage.getItem("ig_admin_page_size") || 25);
    return Number.isFinite(saved) && saved >= 10 ? saved : 25;
  });
  const [previewImage, setPreviewImage] = useState(null);
  const [showShopModal, setShowShopModal] = useState(false);
  const bootstrappedRef = React.useRef(false);

  useEffect(() => {
    if (!previewImage && !showShopModal) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setPreviewImage(null);
        setShowShopModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage, showShopModal]);

  const openImagePreview = (src, title, subtitle = "") => {
    if (!src) return;
    const highResSrc =
      typeof src === "string" && src.includes("images.unsplash.com")
        ? src.replace(/([?&])w=\d+/i, "$1w=1200").replace(/([?&])q=\d+/i, "$1q=90")
        : src;
    setPreviewImage({ src: highResSrc, title: title || "Garment Preview", subtitle });
  };

  const categories = [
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

  const fabricPresets = ["Cotton", "Linen", "Pure Cotton", "Silk", "Chanderi", "Rayon", "Jacquard"];

  const standardSizes = ["S", "M", "L", "XL", "XXL", "3XL", "30", "32", "34", "36", "38", "Free Size"];

  const initialForm = {
    name: "",
    category: "Kurta",
    price: "",
    discountPrice: "",
    brand: "Indian Garment",
    fabric: "Pure Cotton",
    sizes: ["S", "M", "L", "XL"],
    img: "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=1000",
    images: ["https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=1000"],
    description: "",
    inStock: true,
  };

  const [form, setForm] = useState(initialForm);
  const [extraImageUrl, setExtraImageUrl] = useState("");

  const saveAdminCache = useCallback((patch) => {
    try {
      const current = readAdminCache();
      const sanitizeList = (list) =>
        Array.isArray(list)
          ? list.slice(0, 60).map((item) => {
              if (!item || typeof item !== "object") return item;
              const nextItem = { ...item };
              if (typeof nextItem.img === "string" && nextItem.img.startsWith("data:image/")) {
                nextItem.img = "";
              }
              if (Array.isArray(nextItem.images)) {
                nextItem.images = nextItem.images.filter(
                  (u) => typeof u === "string" && !u.startsWith("data:image/")
                );
              }
              return nextItem;
            })
          : list;
      const cleanPatch = { ...patch };
      if (cleanPatch.products) cleanPatch.products = sanitizeList(cleanPatch.products);
      localStorage.setItem(ADMIN_CACHE_KEY, JSON.stringify({ ...current, ...cleanPatch }));
    } catch {}
  }, []);

  const loadBootstrap = useCallback(async (showSpinner = false) => {
    try {
      if (showSpinner) setLoading(true);
      let data = null;
      const prefetched = window.__PREFETCH_ADMIN_BOOTSTRAP__;
      const prefetchedAt = window.__PREFETCH_ADMIN_BOOTSTRAP_AT__ || 0;
      if (prefetched && Date.now() - prefetchedAt < 10000) {
        window.__PREFETCH_ADMIN_BOOTSTRAP__ = null;
        data = await prefetched;
      }
      if (!data) {
        const res = await authApi.get(`/admin/bootstrap`);
        data = res.data;
      }
      if (data) {
        const nextSummary = data.summary || {};
        const nextUsers = Array.isArray(data.users) ? data.users : [];
        const nextProducts = Array.isArray(data.products) ? data.products : [];
        const nextOrders = Array.isArray(data.orders) ? data.orders : [];
        const nextVisits = Array.isArray(data.visitRequests) ? data.visitRequests : [];
        setSummary(nextSummary);
        setUsers(nextUsers);
        setProducts(nextProducts);
        setOrders(nextOrders);
        setVisitRequests(nextVisits);
        saveAdminCache({
          summary: nextSummary,
          users: nextUsers,
          products: nextProducts,
          orders: nextOrders,
          visitRequests: nextVisits,
        });
      }
    } catch (err) {
      // Fallback to individual endpoints if bootstrap is unavailable
      try {
        const [sRes, pRes, uRes, oRes, vRes] = await Promise.all([
          authApi.get(`/admin/summary`),
          authApi.get(`/admin/products`),
          authApi.get(`/admin/users`),
          authApi.get(`/admin/orders`),
          authApi.get(`/admin/visit-requests`).catch(() => ({ data: [] })),
        ]);
        const nextSummary = sRes.data || {};
        const nextProducts = Array.isArray(pRes.data) ? pRes.data : (pRes.data?.products || []);
        const nextUsers = Array.isArray(uRes.data) ? uRes.data : [];
        const nextOrders = Array.isArray(oRes.data) ? oRes.data : [];
        const nextVisits = Array.isArray(vRes.data) ? vRes.data : [];
        setSummary(nextSummary);
        setProducts(nextProducts);
        setUsers(nextUsers);
        setOrders(nextOrders);
        setVisitRequests(nextVisits);
        saveAdminCache({
          summary: nextSummary,
          users: nextUsers,
          products: nextProducts,
          orders: nextOrders,
          visitRequests: nextVisits,
        });
      } catch (err2) {
        setMessage("❌ " + (err2.response?.data?.error || err2.message));
      }
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [saveAdminCache]);

  const loadSummary = useCallback(async () => {
    try {
      const { data } = await authApi.get(`/admin/summary`);
      setSummary(data || {});
      saveAdminCache({ summary: data || {} });
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    }
  }, [saveAdminCache]);

  const loadUsers = useCallback(async () => {
    try {
      const { data } = await authApi.get(`/admin/users`);
      const list = Array.isArray(data) ? data : [];
      setUsers(list);
      saveAdminCache({ users: list });
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    }
  }, [saveAdminCache]);

  const loadProducts = useCallback(async () => {
    try {
      const { data } = await authApi.get(`/admin/products`);
      const list = Array.isArray(data) ? data : (data?.products || []);
      setProducts(list);
      saveAdminCache({ products: list });
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    }
  }, [saveAdminCache]);

  const loadOrders = useCallback(async () => {
    try {
      const { data } = await authApi.get(`/admin/orders`);
      const list = Array.isArray(data) ? data : [];
      setOrders(list);
      saveAdminCache({ orders: list });
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    }
  }, [saveAdminCache]);

  const loadVisitRequests = useCallback(async () => {
    try {
      const { data } = await authApi.get(`/admin/visit-requests`);
      const list = Array.isArray(data) ? data : [];
      setVisitRequests(list);
      saveAdminCache({ visitRequests: list });
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    }
  }, [saveAdminCache]);

  useEffect(() => {
    if (!bootstrappedRef.current) {
      bootstrappedRef.current = true;
      loadBootstrap(!initialCache.summary && !initialCache.products);
    }
  }, [loadBootstrap, initialCache.summary, initialCache.products]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
  };

  const toggleSize = (sizeOption) => {
    setForm((prev) => {
      const exists = prev.sizes.includes(sizeOption);
      const updated = exists
        ? prev.sizes.filter((s) => s !== sizeOption)
        : [...prev.sizes, sizeOption];
      return { ...prev, sizes: updated };
    });
  };

  const resetForm = () => {
    setEditingId("");
    setForm(initialForm);
    setExtraImageUrl("");
  };

  const handleEdit = (product) => {
    setEditingId(product._id);
    setExtraImageUrl("");
    let sizeArr = [];
    if (Array.isArray(product.size)) {
      sizeArr = product.size;
    } else if (Array.isArray(product.edition)) {
      sizeArr = product.edition;
    } else if (typeof product.size === "string") {
      sizeArr = product.size.split(",").map((s) => s.trim()).filter(Boolean);
    }

    const combinedImages = [];
    if (product.img) combinedImages.push(product.img);
    if (Array.isArray(product.images)) {
      for (const src of product.images) {
        if (typeof src === "string" && src.trim() && !combinedImages.includes(src.trim())) {
          combinedImages.push(src.trim());
        }
      }
    }

    setForm({
      name: product.name || "",
      category: product.category || "Kurta",
      price: product.price || "",
      discountPrice: product.discountPrice || "",
      brand: product.brand || "Indian Garment",
      fabric: product.fabric || product.platform || "Pure Cotton",
      sizes: sizeArr.length > 0 ? sizeArr : ["S", "M", "L", "XL"],
      img: combinedImages[0] || "",
      images: combinedImages,
      description: product.description || "",
      inStock: product.inStock !== false,
    });
    setTab("products");
    setTimeout(() => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }, 60);
  };

  const invalidateStorefrontCache = () => {
    if (typeof window !== "undefined") window.__PREFETCH_PRODUCTS__ = null;
    try {
      localStorage.removeItem("ig_products_cache_v2");
      localStorage.removeItem("ig_products_cache");
    } catch {}
  };

  const handleShareAdminProduct = async (product) => {
    const result = await shareProductLink(product);
    if (result.method === "cancelled") return;
    const pid = String(product?._id || "");
    setCopiedProductId(pid);
    setTimeout(() => {
      setCopiedProductId((prev) => (prev === pid ? "" : prev));
    }, 2500);
    setMessage(
      result.method === "copied"
        ? `✅ Product link copied: ${result.url}`
        : result.method === "shared"
          ? `✅ Product link shared: ${result.url}`
          : `🔗 Product link: ${result.url}`
    );
  };

  const submitProduct = async (e) => {
    if (e) e.preventDefault();
    if (!form.name || !form.price) {
      setMessage("❌ Product name and price are required");
      return;
    }
    if (Number(form.price) <= 0 || Number.isNaN(Number(form.price))) {
      setMessage("❌ Product price must be greater than ₹0");
      return;
    }

    try {
      setLoading(true);
      const fallbackImg =
        "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&q=80&w=1000";
      const normalizedImages = [];
      const currentMain = form.img.trim();
      if (currentMain) normalizedImages.push(currentMain);
      for (const src of Array.isArray(form.images) ? form.images : []) {
        const cleanSrc = String(src || "").trim();
        if (cleanSrc && !normalizedImages.includes(cleanSrc)) normalizedImages.push(cleanSrc);
      }
      const finalImages = normalizedImages.length > 0 ? normalizedImages.slice(0, 10) : [fallbackImg];

      const payload = {
        name: form.name.trim(),
        category: form.category,
        price: Number(form.price),
        discountPrice: form.discountPrice ? Number(form.discountPrice) : 0,
        brand: form.brand.trim() || "Indian Garment",
        fabric: form.fabric.trim(),
        size: form.sizes.length > 0 ? form.sizes : ["Free Size"],
        edition: form.sizes.length > 0 ? form.sizes : ["Free Size"],
        img: finalImages[0],
        images: finalImages,
        description: form.description.trim(),
        inStock: Boolean(form.inStock),
      };

      if (editingId && editingId !== "new") {
        await authApi.put(`/admin/products/${editingId}`, payload);
        setMessage("✅ Garment updated successfully! Changes are live on the storefront.");
      } else {
        await authApi.post(`/admin/products`, payload);
        setMessage("✅ New garment added to catalog! Changes are live on the storefront.");
      }

      invalidateStorefrontCache();
      await Promise.all([loadProducts(), loadSummary()]);
      resetForm();
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const addPhotosToForm = (incomingUrls) => {
    const valid = (Array.isArray(incomingUrls) ? incomingUrls : [incomingUrls])
      .map((u) => String(u || "").trim())
      .filter(Boolean);
    if (valid.length === 0) return;

    setForm((prev) => {
      const existing = Array.isArray(prev.images) ? prev.images.filter(Boolean) : [];
      const merged = [...existing];
      if (prev.img && prev.img.trim() && !merged.includes(prev.img.trim())) {
        merged.unshift(prev.img.trim());
      }
      for (const u of valid) {
        if (!merged.includes(u) && merged.length < 10) merged.push(u);
      }
      return {
        ...prev,
        img: merged[0] || prev.img,
        images: merged,
      };
    });
  };

  const setPrimaryPhoto = (idx) => {
    setForm((prev) => {
      const list = Array.isArray(prev.images) ? [...prev.images] : [];
      if (idx < 0 || idx >= list.length) return prev;
      const [chosen] = list.splice(idx, 1);
      const next = [chosen, ...list];
      return { ...prev, img: chosen, images: next };
    });
  };

  const removePhotoAt = (idx) => {
    setForm((prev) => {
      const list = Array.isArray(prev.images) ? prev.images.filter((_, i) => i !== idx) : [];
      return { ...prev, img: list[0] || "", images: list };
    });
  };

  const optimizeImageFile = (file) =>
    new Promise((resolve) => {
      const fallbackRead = () => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        reader.readAsDataURL(file);
      };

      const imgEl = new Image();
      const objectUrl = URL.createObjectURL(file);
      imgEl.onload = () => {
        try {
          const maxW = 900;
          const scale = imgEl.width > maxW ? maxW / imgEl.width : 1;
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(imgEl.width * scale);
          canvas.height = Math.round(imgEl.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
          const compressed = canvas.toDataURL("image/webp", 0.84);
          resolve(
            compressed.startsWith("data:image/webp")
              ? compressed
              : canvas.toDataURL("image/jpeg", 0.84)
          );
        } catch {
          fallbackRead();
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      imgEl.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        fallbackRead();
      };
      imgEl.src = objectUrl;
    });

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const oversized = files.find((f) => f.size > 15 * 1024 * 1024);
    if (oversized) {
      setMessage("❌ Each product image must be under 15MB");
      return;
    }

    try {
      setLoading(true);
      const processedUrls = [];
      for (const file of files.slice(0, 10)) {
        try {
          const formData = new FormData();
          formData.append("image", file);
          const { data } = await authApi.post("/admin/upload", formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
          const apiBase = process.env.REACT_APP_API_URL || "https://indian-garment-5dyf.onrender.com";
          const fullUrl = data.imageUrl?.startsWith("http")
            ? data.imageUrl
            : `${apiBase}${data.imageUrl}`;
          if (fullUrl) processedUrls.push(fullUrl);
        } catch {
          const dataUrl = await optimizeImageFile(file);
          if (dataUrl) processedUrls.push(dataUrl);
        }
      }
      if (processedUrls.length > 0) {
        addPhotosToForm(processedUrls);
        setMessage(`✅ Added ${processedUrls.length} garment photo${processedUrls.length > 1 ? "s" : ""}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const deleteProduct = async (id, name) => {
    if (!window.confirm(`Are you sure you want to delete "${name || "this garment"}" from the catalog?`)) return;
    try {
      setLoading(true);
      await authApi.delete(`/admin/products/${id}`);
      setMessage("✅ Garment removed from catalog");
      invalidateStorefrontCache();
      await Promise.all([loadProducts(), loadSummary()]);
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const updateUserRole = async (id, role) => {
    try {
      setLoading(true);
      await authApi.patch(`/admin/users/${id}/role`, { role });
      setMessage("✅ Customer role updated");
      await loadUsers();
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const deleteUser = async (id, label) => {
    if (!window.confirm(`Delete user "${label || "this account"}"? This action cannot be undone.`)) return;
    try {
      setLoading(true);
      await authApi.delete(`/admin/users/${id}`);
      setMessage("✅ Customer account deleted");
      await Promise.all([loadUsers(), loadSummary()]);
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const toggleStock = async (product) => {
    try {
      setLoading(true);
      const nextInStock = product.inStock === false;
      await authApi.put(`/admin/products/${product._id}`, { inStock: nextInStock });
      invalidateStorefrontCache();
      setMessage(`✅ "${product.name}" marked ${nextInStock ? "In Stock" : "Sold Out"}`);
      await Promise.all([loadProducts(), loadSummary()]);
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const filteredAdminProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = productCategoryFilter === "all" || p.category === productCategoryFilter;
      const isInStock = p.inStock !== false;
      const matchesStock =
        productStockFilter === "all" ||
        (productStockFilter === "in-stock" && isInStock) ||
        (productStockFilter === "out-of-stock" && !isInStock);
      const matchesQ =
        !q ||
        (p.name || "").toLowerCase().includes(q) ||
        (p.brand || "").toLowerCase().includes(q) ||
        (p.fabric || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q);
      return matchesCat && matchesStock && matchesQ;
    });
  }, [products, productSearch, productCategoryFilter, productStockFilter]);

  const customerOrderStats = useMemo(() => {
    const map = {};
    for (const o of orders) {
      const email = String(o?.user?.email || "").trim().toLowerCase();
      if (!email) continue;
      if (!map[email]) map[email] = { count: 0, spent: 0 };
      map[email].count += 1;
      if (String(o.orderStatus || "").toLowerCase() !== "cancelled") {
        map[email].spent += Number(o.totalAmount || 0);
      }
    }
    return map;
  }, [orders]);

  const filteredAdminUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name || "").toLowerCase().includes(q) ||
        (u.email || "").toLowerCase().includes(q) ||
        (u.role || "").toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const adminOverviewMetrics = useMemo(() => {
    const inStockCount = products.filter((p) => p.inStock !== false).length;
    const outOfStockProducts = products.filter((p) => p.inStock === false);
    const pendingOrders = orders.filter((o) => (o.orderStatus || "pending").toLowerCase() === "pending").length;
    const confirmedOrders = orders.filter((o) => (o.orderStatus || "").toLowerCase() === "confirmed").length;
    const deliveredOrders = orders.filter((o) => (o.orderStatus || "").toLowerCase() === "delivered").length;
    return {
      inStockCount,
      outOfStockCount: outOfStockProducts.length,
      outOfStockProducts,
      pendingOrders,
      confirmedOrders,
      deliveredOrders,
    };
  }, [products, orders]);

  const exportProductsCsv = () => {
    downloadCsvFile(
      `indian-fashion-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
      ["Product ID", "Name", "Category", "Brand", "Fabric", "Price (INR)", "MRP (INR)", "Stock", "Sizes"],
      filteredAdminProducts.map((p) => [
        p._id,
        p.name || "",
        p.category || "",
        p.brand || "Indian Garment",
        p.fabric || "",
        Number(p.price || 0),
        Number(p.discountPrice || 0),
        p.inStock !== false ? "In Stock" : "Sold Out",
        Array.isArray(p.size) ? p.size.join(" | ") : String(p.size || ""),
      ])
    );
    setMessage("✅ Inventory CSV exported");
  };

  const exportOrdersCsv = () => {
    downloadCsvFile(
      `indian-fashion-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ["Order ID", "Date", "Customer Name", "Email", "Phone", "City", "Pincode", "Items", "Payment", "Payment Status", "Order Status", "Total (INR)"],
      filteredAdminOrders.map((o) => [
        o._id,
        o.createdAt ? new Date(o.createdAt).toLocaleDateString("en-IN") : "",
        o.user?.name || o.shippingAddress?.fullName || "",
        o.user?.email || "",
        o.shippingAddress?.phone || "",
        o.shippingAddress?.city || "",
        o.shippingAddress?.pincode || "",
        (o.items || []).map((it) => `${it.name} (${it.size || "Std"} x ${it.quantity || 1})`).join("; "),
        (o.paymentMethod || "COD").toUpperCase(),
        o.paymentStatus || "pending",
        o.orderStatus || "pending",
        Number(o.totalAmount || 0),
      ])
    );
    setMessage("✅ Orders CSV exported");
  };

  const exportCustomersCsv = () => {
    downloadCsvFile(
      `indian-fashion-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      ["Customer ID", "Name", "Email", "Role", "Orders Count", "Total Order Value (INR)", "Joined Date"],
      filteredAdminUsers.map((u) => {
        const st = customerOrderStats[String(u.email || "").trim().toLowerCase()] || { count: 0, spent: 0 };
        return [
          u._id,
          u.name || "",
          u.email || "",
          u.role || "user",
          st.count,
          st.spent,
          u.createdAt ? new Date(u.createdAt).toLocaleDateString("en-IN") : "",
        ];
      })
    );
    setMessage("✅ Customers CSV exported");
  };

  const filteredAdminOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const status = (o.orderStatus || "pending").toLowerCase();
      const matchesStatus = orderStatusFilter === "all" || status === orderStatusFilter;
      const matchesQ =
        !q ||
        (o._id || "").toLowerCase().includes(q) ||
        (o.user?.name || "").toLowerCase().includes(q) ||
        (o.user?.email || "").toLowerCase().includes(q) ||
        (o.shippingAddress?.fullName || "").toLowerCase().includes(q) ||
        (o.shippingAddress?.phone || "").toLowerCase().includes(q);
      return matchesStatus && matchesQ;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const productImageById = useMemo(() => {
    const map = {};
    for (const p of products) {
      if (p?._id && p?.img) map[String(p._id)] = p.img;
    }
    return map;
  }, [products]);

  const updateOrderStatus = async (id, statusField, value) => {
    try {
      setLoading(true);
      await authApi.patch(`/admin/orders/${id}/status`, { [statusField]: value });
      setMessage("✅ Order updated");
      await Promise.all([loadOrders(), loadSummary()]);
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const deleteOrder = async (id) => {
    const shortId = String(id || "").slice(-8).toUpperCase();
    if (!window.confirm(`Permanently delete order #${shortId}? This action cannot be undone.`)) return;
    try {
      setLoading(true);
      await authApi.delete(`/admin/orders/${id}`);
      setMessage(`✅ Order #${shortId} deleted`);
      await Promise.all([loadOrders(), loadSummary()]);
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const updateVisitStatus = async (id, status) => {
    try {
      setLoading(true);
      await authApi.patch(`/admin/visit-requests/${id}/status`, { status });
      setMessage("✅ Visit request updated");
      await loadVisitRequests();
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const deleteVisitRequest = async (id) => {
    if (!window.confirm("Delete this visit request?")) return;
    try {
      setLoading(true);
      await authApi.delete(`/admin/visit-requests/${id}`);
      setMessage("✅ Visit request deleted");
      await loadVisitRequests();
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const testStoreEmail = async () => {
    try {
      setLoading(true);
      const { data } = await authApi.post("/admin/test-email");
      if (data?.result?.status === "sent") {
        setMessage(`✅ Test email sent to ${data.target} via ${data.result.provider}`);
      } else {
        setMessage(`⚠️ Email ${data?.result?.status || "failed"}: ${data?.result?.error || data?.result?.reason || "Check Render env vars"}`);
      }
    } catch (err) {
      setMessage("❌ " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-brand-header">
          <button
            type="button"
            className="admin-brand-identity admin-brand-btn"
            aria-label="Open Indian Garment shop logo and details"
            title="Click to view Shop Logo & Details"
            onClick={() => setShowShopModal(true)}
          >
            <img
              src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
              alt="Ramanlal Somachandas Patel - Indian Fashion"
              className="admin-brand-logo-img"
            />
            <div>
              <h1>Indian Garment</h1>
              <p className="admin-tagline">Store Management</p>
            </div>
          </button>
          <div className="sidebar-mobile-actions">
            {onSwitchToStore && (
              <button className="btn-storefront-mobile" onClick={onSwitchToStore}>
                Storefront →
              </button>
            )}
            <button className="btn-logout-mobile" onClick={onLogout}>
              Sign Out
            </button>
          </div>
        </div>

        <nav className="admin-nav">
          <button className={tab === "summary" ? "active" : ""} onClick={() => setTab("summary")}>
            <span className="nav-pill-dot" />
            <span>Analytics</span>
          </button>
          <button className={tab === "products" ? "active" : ""} onClick={() => setTab("products")}>
            <span className="nav-pill-dot" />
            <span>Garments ({products.length})</span>
          </button>
          <button className={tab === "customers" || tab === "users" ? "active" : ""} onClick={() => setTab("users")}>
            <span className="nav-pill-dot" />
            <span>Customers ({users.length})</span>
          </button>
          <button className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}>
            <span className="nav-pill-dot" />
            <span>Orders ({orders.length})</span>
          </button>
          <button className={tab === "visits" ? "active" : ""} onClick={() => setTab("visits")}>
            <span className="nav-pill-dot" />
            <span>Visits ({visitRequests.length})</span>
          </button>
          <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
            <span className="nav-pill-dot" />
            <span>Settings</span>
          </button>
          {onSwitchToStore && (
            <button className="view-store-sidebar-btn" onClick={onSwitchToStore}>
              <span>View Storefront →</span>
            </button>
          )}
        </nav>

        <button className="logout-btn" onClick={onLogout}>
          <span>Sign Out</span>
        </button>
      </aside>

      <main className="admin-content">
        <header className="admin-topbar">
          <div>
            <h2>Store Admin Dashboard</h2>
            <p className="admin-user-info">Logged in as {user?.name || "Admin"} ({user?.email || "admin@indiangarment.com"})</p>
          </div>
          <div className="topbar-actions-group">
            {onSwitchToStore && (
              <button className="btn-preview-store" onClick={onSwitchToStore}>
                View Live Storefront →
              </button>
            )}
            <div className="admin-badge">Admin Privileges Active</div>
          </div>
        </header>

        {message && <div className="admin-message">{message}</div>}
        {loading && <div className="admin-message loading">Syncing with cloud database...</div>}

        {/* SUMMARY / ANALYTICS TAB */}
        {tab === "summary" && (
          <div className="summary-tab">
            <div className="summary-grid">
              <div className="stat-card">
                <div className="stat-data">
                  <h3>Total Customers</h3>
                  <p>{summary.users || users.length || 0}</p>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-data">
                  <h3>Active Garments</h3>
                  <p>{summary.products || products.length || 0}</p>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-data">
                  <h3>Customer Orders</h3>
                  <p>{summary.orders || orders.length || 0}</p>
                </div>
              </div>
              <div className="stat-card highlight">
                <div className="stat-data">
                  <h3>Total Revenue</h3>
                  <p>₹{Number(summary.revenue || 0).toLocaleString("en-IN")}</p>
                </div>
              </div>
            </div>

            <div className="quick-actions-card">
              <h3>Quick Store Actions</h3>
              <div className="quick-action-buttons">
                <button
                  className="btn-gold"
                  onClick={() => {
                    resetForm();
                    setEditingId("new");
                    setTab("products");
                    setTimeout(() => {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }, 60);
                  }}
                >
                  + Add New Garment
                </button>
                <button className="btn-crimson" onClick={() => setTab("orders")}>
                  View Recent Orders ({orders.length})
                </button>
                <button className="btn-secondary" onClick={() => setTab("products")}>
                  Manage Inventory ({adminOverviewMetrics.inStockCount} In Stock)
                </button>
                <button type="button" className="btn-secondary" onClick={exportOrdersCsv}>
                  ↓ Export Orders CSV
                </button>
              </div>
            </div>

            <div className="admin-analytics-panels">
              <div className="quick-actions-card">
                <h3>Recent Customer Orders</h3>
                {orders.length === 0 ? (
                  <p className="admin-muted-note">No customer orders recorded yet.</p>
                ) : (
                  <div className="admin-mini-list">
                    {orders.slice(0, 5).map((o) => (
                      <div key={o._id} className="admin-mini-row">
                        <div>
                          <strong>#{String(o._id || "").slice(-6).toUpperCase()} — {o.user?.name || o.shippingAddress?.fullName || "Customer"}</strong>
                          <div className="sub-text">
                            {(o.items || []).length} item(s) • {o.shippingAddress?.pincode || "384355"} • {String(o.orderStatus || "pending").toUpperCase()}
                          </div>
                        </div>
                        <strong>₹{Number(o.totalAmount || 0).toLocaleString("en-IN")}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="quick-actions-card">
                <h3>Order &amp; Stock Health</h3>
                <div className="admin-health-metrics">
                  <div><span>Pending Orders:</span> <strong>{adminOverviewMetrics.pendingOrders}</strong></div>
                  <div><span>Confirmed Orders:</span> <strong>{adminOverviewMetrics.confirmedOrders}</strong></div>
                  <div><span>Delivered Orders:</span> <strong>{adminOverviewMetrics.deliveredOrders}</strong></div>
                  <div><span>In Stock Garments:</span> <strong>{adminOverviewMetrics.inStockCount}</strong></div>
                  <div><span>Sold Out Garments:</span> <strong>{adminOverviewMetrics.outOfStockCount}</strong></div>
                </div>
                {adminOverviewMetrics.outOfStockProducts.length > 0 && (
                  <div className="admin-low-stock-list">
                    <strong>Marked Sold Out:</strong>
                    {adminOverviewMetrics.outOfStockProducts.slice(0, 4).map((p) => (
                      <div key={p._id} className="admin-mini-row">
                        <span>{p.name}</span>
                        <button type="button" className="btn-edit" onClick={() => toggleStock(p)}>
                          Restock
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PRODUCTS / GARMENTS TAB */}
        {tab === "products" && (
          <div className="table-card">
            <div className="panel-header">
              <div>
                <h3>Garment Inventory & Catalog</h3>
                <p>Manage kurtas, cord sets, shirts, pants, t-shirts, track pants, shorts, pyjamas, cargo pants, fabrics, sizes, and pricing.</p>
              </div>
              <div className="topbar-actions-group">
                <button type="button" className="btn-secondary" onClick={exportProductsCsv}>
                  ↓ Export CSV
                </button>
                <button
                  className="btn-gold"
                  onClick={() => {
                    resetForm();
                    setEditingId("new");
                    setTimeout(() => {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }, 60);
                  }}
                >
                  + Add New Garment
                </button>
              </div>
            </div>

            {/* ADD / EDIT GARMENT MODAL FORM */}
            {editingId && (
              <div className="admin-edit-modal-box fade-in">
                <div className="modal-header-row">
                  <h4>{editingId === "new" ? "Add New Garment to Collection" : "Edit Garment Details"}</h4>
                  <button className="close-corner-btn" onClick={resetForm}>✕</button>
                </div>

                <form onSubmit={submitProduct} className="garment-form-grid">
                  <div className="input-group">
                    <label>Garment Title *</label>
                    <input
                      name="name"
                      placeholder="e.g. Royal Maroon Silk Kurta"
                      value={form.name}
                      onChange={handleChange}
                      required
                    />
                  </div>

                  <div className="input-group">
                    <label>Category</label>
                    <select name="category" value={form.category} onChange={handleChange}>
                      {categories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div className="input-group">
                    <label>Fabric</label>
                    <input
                      name="fabric"
                      list="admin-fabric-options"
                      placeholder="e.g. Cotton, Linen, Pure Cotton"
                      value={form.fabric}
                      onChange={handleChange}
                    />
                    <datalist id="admin-fabric-options">
                      {fabricPresets.map((f) => (
                        <option key={f} value={f} />
                      ))}
                    </datalist>
                    <div className="admin-fabric-presets">
                      {["Cotton", "Linen", "Silk", "Chanderi", "Rayon"].map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={`fabric-preset-pill ${String(form.fabric || "").toLowerCase() === f.toLowerCase() ? "active" : ""}`}
                          onClick={() => setForm((prev) => ({ ...prev, fabric: f }))}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="input-group">
                    <label>Brand / Artisan</label>
                    <input
                      name="brand"
                      placeholder="e.g. FabIndia, Manyavar, Indian Garment"
                      value={form.brand}
                      onChange={handleChange}
                    />
                  </div>

                  <div className="input-group">
                    <label>Price (₹) *</label>
                    <input
                      name="price"
                      type="number"
                      placeholder="e.g. 1999"
                      value={form.price}
                      onChange={handleChange}
                      required
                    />
                  </div>

                  <div className="input-group">
                    <label>Discount / Sale Price (₹)</label>
                    <input
                      name="discountPrice"
                      type="number"
                      placeholder="e.g. 1499 (optional)"
                      value={form.discountPrice}
                      onChange={handleChange}
                    />
                  </div>

                  {/* SIZES SELECTOR */}
                  <div className="input-group full">
                    <label>Available Sizes</label>
                    <div className="sizes-checkbox-grid">
                      {standardSizes.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`size-pill-btn ${form.sizes.includes(s) ? "selected" : ""}`}
                          onClick={() => toggleSize(s)}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* PRODUCT IMAGES SECTION (MULTI-PHOTO GALLERY) */}
                  <div className="input-group full cover-art-section">
                    <label>Garment Photographs ({Array.isArray(form.images) ? form.images.length : 0} / 10)</label>

                    {Array.isArray(form.images) && form.images.length > 0 && (
                      <div className="admin-photos-gallery">
                        {form.images.map((photoSrc, idx) => (
                          <div
                            key={`${idx}-${photoSrc.slice(0, 32)}`}
                            className={`admin-photo-item ${idx === 0 ? "is-cover" : ""}`}
                          >
                            <img
                              src={photoSrc}
                              alt={`Garment view ${idx + 1}`}
                              className="cover-preview-img"
                              onClick={() => openImagePreview(photoSrc, form.name || "Garment Photo", `Photo #${idx + 1}`)}
                              onError={(e) => {
                                e.target.src = FALLBACK_GARMENT_IMAGE;
                              }}
                            />
                            {idx === 0 && <span className="admin-photo-cover-tag">Main Cover</span>}
                            <div className="admin-photo-actions">
                              {idx > 0 && (
                                <button
                                  type="button"
                                  className="btn-photo-cover"
                                  onClick={() => setPrimaryPhoto(idx)}
                                >
                                  Set Main
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn-photo-remove"
                                aria-label={`Remove photo ${idx + 1}`}
                                onClick={() => removePhotoAt(idx)}
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="cover-art-inputs">
                      <input
                        name="img"
                        placeholder="Main photo URL (https://...)"
                        value={form.img}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => {
                            const rest = Array.isArray(prev.images) ? prev.images.slice(1) : [];
                            const nextImages = val.trim() ? [val, ...rest] : rest;
                            return { ...prev, img: val, images: nextImages };
                          });
                        }}
                      />
                      <div className="admin-photo-add-row">
                        <input
                          type="url"
                          placeholder="Add another photo URL (front, back, fabric zoom...)"
                          value={extraImageUrl}
                          onChange={(e) => setExtraImageUrl(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (extraImageUrl.trim()) {
                                addPhotosToForm(extraImageUrl);
                                setExtraImageUrl("");
                              }
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn-edit"
                          onClick={() => {
                            if (!extraImageUrl.trim()) return;
                            addPhotosToForm(extraImageUrl);
                            setExtraImageUrl("");
                          }}
                        >
                          + Add Photo URL
                        </button>
                      </div>
                      <div className="file-upload-row">
                        <label className="file-browse-btn">
                          📷 Upload Photos from Device (Select Multiple)
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={handleImageUpload}
                            style={{ display: "none" }}
                          />
                        </label>
                        <span className="file-hint">Select 1–10 images (JPG, PNG, WebP • Max 15 MB each)</span>
                      </div>
                    </div>
                  </div>

                  <div className="input-group full">
                    <label>Description & Styling Notes</label>
                    <textarea
                      name="description"
                      rows={3}
                      placeholder="Weave details, craftsmanship, embroidery, styling tips, wash care..."
                      value={form.description}
                      onChange={handleChange}
                    />
                  </div>

                  <div className="input-group full">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        name="inStock"
                        checked={form.inStock}
                        onChange={handleChange}
                      />
                      <span>Item is In Stock & Available for Order</span>
                    </label>
                  </div>

                  <div className="form-submit-row">
                    <button type="submit" className="btn-gold" disabled={loading}>
                      {editingId === "new" ? "Add to Catalog" : "Save Changes"}
                    </button>
                    <button type="button" className="btn-secondary" onClick={resetForm}>
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* GARMENT FILTERS */}
            <div className="admin-filter-bar">
              <input
                type="text"
                className="admin-search-input"
                placeholder="Search catalog by title, fabric, or brand..."
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
              />
              <select
                className="admin-filter-select"
                value={productCategoryFilter}
                onChange={(e) => setProductCategoryFilter(e.target.value)}
              >
                <option value="all">All Categories ({products.length})</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                aria-label="Filter inventory by stock status"
                className="admin-filter-select"
                value={productStockFilter}
                onChange={(e) => setProductStockFilter(e.target.value)}
              >
                <option value="all">All Stock ({products.length})</option>
                <option value="in-stock">In Stock ({adminOverviewMetrics.inStockCount})</option>
                <option value="out-of-stock">Sold Out ({adminOverviewMetrics.outOfStockCount})</option>
              </select>
            </div>

            {/* GARMENT PRODUCTS TABLE */}
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Garment</th>
                    <th>Category & Brand</th>
                    <th>Fabric</th>
                    <th>Sizes</th>
                    <th>Price</th>
                    <th>Stock</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAdminProducts.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: "center", padding: "40px" }}>
                        {products.length === 0
                          ? 'No garments in catalog yet. Click "+ Add New Garment" to create one.'
                          : "No garments match your search or category filter."}
                      </td>
                    </tr>
                  ) : (
                    filteredAdminProducts.slice(0, productVisibleCount).map((p) => {
                      const displaySizes = Array.isArray(p.size)
                        ? p.size
                        : Array.isArray(p.edition)
                          ? p.edition
                          : typeof p.size === "string"
                            ? p.size.split(",")
                            : ["Standard"];

                      return (
                        <tr key={p._id}>
                          <td data-label="Garment">
                            <div className="garment-cell">
                              <img
                                src={p.img}
                                alt={p.name}
                                className="admin-product-thumb admin-thumb-clickable"
                                title="Click to view full screen"
                                loading="eager"
                                decoding="async"
                                onClick={() =>
                                  openImagePreview(
                                    p.img,
                                    p.name,
                                    `${p.category || "Garment"} • ₹${Number(p.price || 0).toLocaleString("en-IN")}`
                                  )
                                }
                                onError={(e) => {
                                  e.target.src = FALLBACK_GARMENT_IMAGE;
                                }}
                              />
                              <div>
                                <strong>{p.name}</strong>
                                {Array.isArray(p.images) && p.images.length > 1 && (
                                  <span className="admin-photo-count-pill">{p.images.length} photos</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td data-label="Category">
                            <div className="cell-value">
                              <span className="garment-badge">{p.category || "Garment"}</span>
                              <span className="sub-text">{p.brand || "Indian Garment"}</span>
                            </div>
                          </td>
                          <td data-label="Fabric">
                            <div className="cell-value">
                              <span>{p.fabric || p.platform || "Handloom"}</span>
                            </div>
                          </td>
                          <td data-label="Sizes">
                            <div className="cell-value">
                              <div className="sizes-mini-list">
                                {displaySizes.slice(0, 4).map((s, idx) => (
                                  <span key={idx} className="size-badge-small">{String(s).trim()}</span>
                                ))}
                                {displaySizes.length > 4 && (
                                  <span className="size-badge-small">+{displaySizes.length - 4}</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td data-label="Price">
                            <div className="cell-value price-group">
                              <strong>₹{(p.discountPrice || p.price || 0).toLocaleString()}</strong>
                              {p.discountPrice && p.discountPrice < p.price && (
                                <span className="discount-strike">₹{p.price.toLocaleString()}</span>
                              )}
                            </div>
                          </td>
                          <td data-label="Stock">
                            <div className="cell-value">
                              <button
                                type="button"
                                className={`stock-status-btn ${p.inStock !== false ? "in" : "out"}`}
                                onClick={() => toggleStock(p)}
                                title="Click to toggle stock status"
                              >
                                {p.inStock !== false ? "In Stock" : "Sold Out"}
                              </button>
                            </div>
                          </td>
                          <td data-label="Actions">
                            <div className="table-btn-group">
                              <button
                                type="button"
                                className="btn-share-admin"
                                onClick={() => handleShareAdminProduct(p)}
                                title="Copy or share public garment link"
                              >
                                {copiedProductId === String(p._id) ? "Copied!" : "Share"}
                              </button>
                              <button className="btn-edit" onClick={() => handleEdit(p)}>Edit</button>
                              <button className="btn-del" onClick={() => deleteProduct(p._id, p.name)}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredAdminProducts.length > productVisibleCount && (
              <div className="admin-load-more-row">
                <span>
                  Showing {productVisibleCount} of {filteredAdminProducts.length} garments
                </span>
                <button
                  type="button"
                  className="admin-load-more-btn"
                  onClick={() => setProductVisibleCount((c) => c + 25)}
                >
                  Load 25 More Garments
                </button>
              </div>
            )}
          </div>
        )}

        {/* CUSTOMERS TAB */}
        {tab === "users" && (
          <div className="table-card">
            <div className="panel-header">
              <div>
                <h3>Registered Customers ({users.length})</h3>
                <p>View verified customer accounts, order activity, and admin permissions.</p>
              </div>
              <button type="button" className="btn-secondary" onClick={exportCustomersCsv}>
                ↓ Export Customers CSV
              </button>
            </div>
            <div className="admin-filter-bar">
              <input
                type="text"
                className="admin-search-input"
                placeholder="Search customers by name, email, or role..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              />
            </div>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Customer Name</th>
                    <th>Email Address</th>
                    <th>Orders / Spent</th>
                    <th>Account Role</th>
                    <th>Joined Date</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAdminUsers.length === 0 ? (
                    <tr>
                      <td colSpan="6" style={{ textAlign: "center", padding: "40px" }}>
                        {users.length === 0 ? "No registered customers found." : "No customers match your search."}
                      </td>
                    </tr>
                  ) : (
                    filteredAdminUsers.map((u) => {
                      const isCurrentAdmin =
                        (user?._id && u._id === user._id) ||
                        (user?.email && u.email?.toLowerCase() === user.email.toLowerCase());
                      const stats = customerOrderStats[String(u.email || "").trim().toLowerCase()] || {
                        count: 0,
                        spent: 0,
                      };
                      return (
                      <tr key={u._id}>
                        <td data-label="Name">
                          <strong>{u.name}</strong>
                        </td>
                        <td data-label="Email">
                          <div className="cell-value">
                            <span className="user-email-text">{u.email}</span>
                          </div>
                        </td>
                        <td data-label="Orders">
                          <div className="cell-value">
                            <strong>{stats.count} order{stats.count === 1 ? "" : "s"}</strong>
                            {stats.spent > 0 && (
                              <span className="sub-text">₹{stats.spent.toLocaleString("en-IN")}</span>
                            )}
                          </div>
                        </td>
                        <td data-label="Role">
                          <div className="cell-value">
                            <select
                              value={u.role || "user"}
                              onChange={(e) => updateUserRole(u._id, e.target.value)}
                              className={`role-select ${u.role === "admin" ? "role-admin" : "role-user"}`}
                            >
                              <option value="user">Customer (user)</option>
                              <option value="admin">Store Admin (admin)</option>
                            </select>
                          </div>
                        </td>
                        <td data-label="Joined">
                          <div className="cell-value">
                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString("en-IN") : "-"}
                          </div>
                        </td>
                        <td data-label="Actions">
                          <div className="table-btn-group">
                            <button
                              type="button"
                              className="btn-del"
                              disabled={isCurrentAdmin}
                              title={isCurrentAdmin ? "You cannot delete your active admin account" : "Delete user"}
                              onClick={() => deleteUser(u._id, u.email || u.name)}
                            >
                              {isCurrentAdmin ? "Active" : "Delete"}
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ORDERS TAB */}
        {tab === "orders" && (
          <div className="table-card">
            <div className="panel-header">
              <div>
                <h3>Customer Orders ({orders.length})</h3>
                <p>Track order dispatch, address details, and payment verification.</p>
              </div>
              <div className="topbar-actions-group">
                <button type="button" className="btn-secondary" onClick={exportOrdersCsv}>
                  ↓ Export Orders CSV
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={loading}
                  onClick={testStoreEmail}
                >
                  📧 Test Store Gmail
                </button>
              </div>
            </div>
            <div className="admin-filter-bar">
              <input
                type="text"
                className="admin-search-input"
                placeholder="Search orders by ID, customer name, email, or phone..."
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
              />
              <div className="admin-status-pills">
                {["all", "pending", "confirmed", "shipped", "delivered", "cancelled"].map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`admin-status-pill ${orderStatusFilter === st ? "active" : ""}`}
                    onClick={() => setOrderStatusFilter(st)}
                  >
                    {st.charAt(0).toUpperCase() + st.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Customer & Order ID</th>
                    <th>Items Ordered</th>
                    <th>Delivery Address</th>
                    <th>Payment</th>
                    <th>Order Status</th>
                    <th>Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAdminOrders.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: "center", padding: "40px" }}>
                        {orders.length === 0 ? "No orders placed yet." : "No orders match your filter."}
                      </td>
                    </tr>
                  ) : (
                    filteredAdminOrders.slice(0, orderVisibleCount).map((o) => (
                      <tr key={o._id} className="order-row">
                        <td data-label="Customer">
                          <div className="order-customer-header">
                            <div>
                              <strong>{o.user?.name || "Customer"}</strong>
                              <div className="order-user-email">{o.user?.email || "-"}</div>
                            </div>
                            <div className="order-id-label">ID: {o._id.slice(-8).toUpperCase()}</div>
                          </div>
                        </td>
                        <td data-label="Items">
                          <div className="order-items-mini">
                            {(o.items || []).map((item, idx) => {
                              const thumbSrc = resolveOrderItemImage(item, productImageById);
                              const itemSubtitle = `Size: ${item.size || item.edition || "Standard"} • Qty: ${item.quantity || 1}`;
                              return (
                                <div key={idx} className="admin-order-item">
                                  <img
                                    src={thumbSrc}
                                    alt={item.name || "Garment"}
                                    className="admin-order-thumb admin-thumb-clickable"
                                    title="Click to view full screen"
                                    loading="eager"
                                    decoding="async"
                                    onClick={() => openImagePreview(thumbSrc, item.name || "Ordered Garment", itemSubtitle)}
                                    onError={(e) => {
                                      e.currentTarget.onerror = null;
                                      e.currentTarget.src = FALLBACK_GARMENT_IMAGE;
                                    }}
                                  />
                                  <div className="admin-item-info">
                                    <b>{item.name}</b>
                                    <span className="admin-size-badge">
                                      Size: {item.size || item.edition || "Standard"} × {item.quantity || 1}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                        <td data-label="Address">
                          <div className="address-block">
                            <strong>{o.shippingAddress?.fullName || "-"}</strong>
                            <div>Ph: {o.shippingAddress?.phone}</div>
                            <div>{o.shippingAddress?.line1}</div>
                            <div>
                              {o.shippingAddress?.city}, {o.shippingAddress?.state} - {o.shippingAddress?.pincode}
                            </div>
                            {buildGoogleMapsUrl(o.shippingAddress) && (
                              <a
                                href={buildGoogleMapsUrl(o.shippingAddress)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="admin-map-link"
                              >
                                📍 View on Google Maps ↗
                              </a>
                            )}
                            <div className="admin-contact-links">
                              {buildOrderWhatsAppUrl(o, o.shippingAddress?.phone, "client") && (
                                <a
                                  href={buildOrderWhatsAppUrl(o, o.shippingAddress?.phone, "client")}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="admin-whatsapp-link"
                                >
                                  💬 WhatsApp Client
                                </a>
                              )}
                              {o.user?.email && (
                                <a
                                  href={`mailto:${o.user.email}?subject=${encodeURIComponent(`Indian Garment Order #${o._id.slice(-8).toUpperCase()} (${(o.orderStatus || "pending").toUpperCase()})`)}`}
                                  className="admin-email-link"
                                >
                                  📧 Email Client
                                </a>
                              )}
                            </div>
                          </div>
                        </td>
                        <td data-label="Payment">
                          <div className="cell-value">
                            <div className="payment-method-badge">{o.paymentMethod?.toUpperCase() || "COD"}</div>
                            <select
                              className="status-select"
                              value={o.paymentStatus || "pending"}
                              onChange={(e) => updateOrderStatus(o._id, "paymentStatus", e.target.value)}
                            >
                              <option value="pending">Pending</option>
                              <option value="paid">Paid</option>
                              <option value="failed">Failed</option>
                            </select>
                          </div>
                        </td>
                        <td data-label="Status">
                          <div className="cell-value">
                            <select
                              className={`status-select status-${o.orderStatus || "pending"}`}
                              value={o.orderStatus || "pending"}
                              onChange={(e) => updateOrderStatus(o._id, "orderStatus", e.target.value)}
                            >
                              <option value="pending">Pending</option>
                              <option value="confirmed">Confirmed</option>
                              <option value="shipped">Shipped</option>
                              <option value="delivered">Delivered</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                          </div>
                        </td>
                        <td data-label="Total">
                          <div className="cell-value order-total-value">
                            <strong>₹{(o.totalAmount || 0).toLocaleString("en-IN")}</strong>
                            {o.couponCode && Number(o.discountAmount || 0) > 0 && (
                              <span className="admin-coupon-tag">
                                {o.couponCode} (-₹{Number(o.discountAmount).toLocaleString("en-IN")})
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-label="Actions">
                          <div className="table-btn-group">
                            <button
                              type="button"
                              className="btn-del"
                              onClick={() => deleteOrder(o._id)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredAdminOrders.length > orderVisibleCount && (
              <div className="admin-load-more-row">
                <span>
                  Showing {orderVisibleCount} of {filteredAdminOrders.length} orders
                </span>
                <button
                  type="button"
                  className="admin-load-more-btn"
                  onClick={() => setOrderVisibleCount((c) => c + 25)}
                >
                  Load 25 More Orders
                </button>
              </div>
            )}
          </div>
        )}

        {/* SHOP VISIT REQUESTS TAB */}
        {tab === "visits" && (
          <div className="table-card">
            <div className="panel-header">
              <div>
                <h3>Shop Visit Requests ({visitRequests.length})</h3>
                <p>Track in-store try-on bookings, preferred dates, and email delivery status.</p>
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={loading}
                onClick={loadVisitRequests}
              >
                ↻ Refresh Visits
              </button>
            </div>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Visitor &amp; Mobile</th>
                    <th>Schedule</th>
                    <th>Category / Garment</th>
                    <th>Message</th>
                    <th>Email Alert</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visitRequests.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: "center", padding: "40px" }}>
                        No shop visit requests submitted yet.
                      </td>
                    </tr>
                  ) : (
                    visitRequests.map((v) => (
                      <tr key={v._id}>
                        <td data-label="Visitor">
                          <div>
                            <strong>{v.name}</strong>
                            <div>+91 {v.mobile}</div>
                            <div className="admin-contact-links">
                              <a
                                href={`https://wa.me/91${v.mobile}?text=${encodeURIComponent(
                                  `Namaste ${v.name}, confirming your Indian Garment store visit on ${v.preferredDate} at ${v.preferredTime}.`
                                )}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="admin-whatsapp-link"
                              >
                                💬 WhatsApp
                              </a>
                              <a href={`tel:+91${v.mobile}`} className="admin-email-link">
                                📞 Call
                              </a>
                            </div>
                          </div>
                        </td>
                        <td data-label="Schedule">
                          <div className="cell-value">
                            <strong>{v.preferredDate}</strong>
                            <div>{v.preferredTime}</div>
                          </div>
                        </td>
                        <td data-label="Category">
                          <div className="cell-value">
                            <strong>{v.category}</strong>
                            {v.productName && <div>Try: {v.productName}</div>}
                          </div>
                        </td>
                        <td data-label="Message">
                          <div className="cell-value">{v.message || "-"}</div>
                        </td>
                        <td data-label="Email Alert">
                          <div className="cell-value">
                            <span className={v.emailSent ? "admin-coupon-tag" : "payment-method-badge"}>
                              {v.emailSent ? "Sent ✓" : "Saved (Email Failed)"}
                            </span>
                            {!v.emailSent && v.emailError && (
                              <div className="order-user-email">{v.emailError}</div>
                            )}
                          </div>
                        </td>
                        <td data-label="Status">
                          <div className="cell-value">
                            <select
                              className={`status-select status-${v.status || "pending"}`}
                              value={v.status || "pending"}
                              onChange={(e) => updateVisitStatus(v._id, e.target.value)}
                            >
                              <option value="pending">Pending</option>
                              <option value="confirmed">Confirmed</option>
                              <option value="visited">Visited</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                          </div>
                        </td>
                        <td data-label="Actions">
                          <div className="table-btn-group">
                            <button
                              type="button"
                              className="btn-del"
                              onClick={() => deleteVisitRequest(v._id)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SETTINGS TAB */}
        {tab === "settings" && (
          <div className="admin-settings-tab">
            <div className="panel-header">
              <div>
                <h3>Store &amp; Admin Settings</h3>
                <p>Configure store identity, email diagnostics, inventory display, and cache controls.</p>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowShopModal(true)}
              >
                View Shop Logo &amp; Info
              </button>
            </div>

            <div className="admin-settings-grid">
              <div className="quick-actions-card">
                <h3>Store Identity &amp; Logo</h3>
                <div className="admin-settings-logo-row" onClick={() => setShowShopModal(true)}>
                  <img
                    src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                    alt="Ramanlal Somachandas Patel"
                    className="admin-settings-logo-thumb"
                  />
                  <div>
                    <strong>{SHOP_NAME} — Ramanlal Somachandas Patel</strong>
                    <p>{DELIVERY_AVAILABILITY_NOTE}</p>
                    <p>No change-of-mind returns; 2-day size/fit exchange (tags &amp; bill)</p>
                  </div>
                </div>
                {isShopFieldConfigured(SHOP_ADDRESS) && (
                  <p className="admin-settings-detail">{SHOP_ADDRESS_EN}</p>
                )}
                <p className="admin-settings-detail">Phone / WhatsApp: {SHOP_PHONE}</p>
              </div>

              <div className="quick-actions-card">
                <h3>Notification &amp; Dashboard Preferences</h3>
                <div className="input-group" style={{ marginBottom: "14px" }}>
                  <label htmlFor="admin-page-size-select">Rows Per Page (Inventory &amp; Orders)</label>
                  <select
                    id="admin-page-size-select"
                    value={adminPageSize}
                    onChange={(e) => {
                      const nextSize = Number(e.target.value) || 25;
                      setAdminPageSize(nextSize);
                      setProductVisibleCount(nextSize);
                      setOrderVisibleCount(nextSize);
                      try { localStorage.setItem("ig_admin_page_size", String(nextSize)); } catch {}
                      setMessage(`✅ Display density updated to ${nextSize} items per page`);
                    }}
                  >
                    {[15, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>{n} rows</option>
                    ))}
                  </select>
                </div>
                <div className="quick-action-buttons">
                  <button type="button" className="btn-gold" onClick={testStoreEmail}>
                    Test Admin Email Alert
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      try {
                        localStorage.removeItem(ADMIN_CACHE_KEY);
                        sessionStorage.removeItem(LEGACY_SESSION_CACHE_KEY);
                      } catch {}
                      setMessage("✅ Local admin cache cleared");
                    }}
                  >
                    Clear Admin Cache
                  </button>
                  {onSwitchToStore && (
                    <button type="button" className="btn-secondary" onClick={onSwitchToStore}>
                      Open Live Storefront →
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {showShopModal && (
        <div
          className="admin-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Shop Logo and Details"
          onClick={() => setShowShopModal(false)}
        >
          <div className="admin-lightbox-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="admin-lightbox-header">
              <div>
                <h4>{SHOP_NAME} — Ramanlal Somachandas Patel</h4>
                <span>Authentic Ethnic &amp; Modern Menswear • Style • Quality • Trust</span>
              </div>
              <button
                type="button"
                className="admin-lightbox-close"
                aria-label="Close shop details"
                onClick={() => setShowShopModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="admin-lightbox-body admin-shop-modal-body">
              <img
                src={`${process.env.PUBLIC_URL || ""}/brand-logo.png`}
                alt="Ramanlal Somachandas Patel - Indian Fashion Logo"
                className="admin-shop-modal-logo"
              />
              <div className="admin-shop-modal-info">
                <p><strong>Phone / WhatsApp:</strong> {SHOP_PHONE}</p>
                {isShopFieldConfigured(SHOP_ADDRESS) && (
                  <>
                    <p><strong>Address (EN):</strong> {SHOP_ADDRESS_EN}</p>
                    <p><strong>Address (GU):</strong> {SHOP_ADDRESS_GU}</p>
                  </>
                )}
                {isShopFieldConfigured(SHOP_HOURS) && <p><strong>Hours:</strong> {SHOP_HOURS}</p>}
                <p><strong>Delivery Area:</strong> {DELIVERY_AVAILABILITY_NOTE}</p>
                <p><strong>Return Policy:</strong> No change-of-mind returns. 2-day exchange for size/fit (unused, unwashed, unaltered with tags &amp; bill) or damaged/wrong item replacement.</p>
                {getShopDirectionsUrl() && (
                  <a
                    href={getShopDirectionsUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-gold"
                    style={{ display: "inline-block", marginTop: "8px", textDecoration: "none" }}
                  >
                    Get Directions on Google Maps ↗
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {previewImage && (
        <div
          className="admin-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={previewImage.title}
          onClick={() => setPreviewImage(null)}
        >
          <div className="admin-lightbox-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="admin-lightbox-header">
              <div>
                <h4>{previewImage.title}</h4>
                {previewImage.subtitle && <span>{previewImage.subtitle}</span>}
              </div>
              <button
                type="button"
                className="admin-lightbox-close"
                aria-label="Close full screen preview"
                onClick={() => setPreviewImage(null)}
              >
                ✕
              </button>
            </div>
            <div className="admin-lightbox-body">
              <img
                src={previewImage.src}
                alt={previewImage.title}
                className="admin-lightbox-img"
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = FALLBACK_GARMENT_IMAGE;
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminDashboard;
