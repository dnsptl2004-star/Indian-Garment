export const ALLOWED_VISIT_CATEGORIES = [
  "Kurta",
  "Cord Set",
  "Shirt",
  "T-shirts",
  "Men's Track Pants",
  "Men's Shorts",
  "Men's Pyjama",
  "Men's Cargo Pants",
];

export function normalizeIndianMobile(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

export function getTodayIsoIst(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function validateVisitRequestPayload(body = {}, now = new Date()) {
  if (!body || typeof body !== "object") {
    return { error: "Invalid request payload" };
  }

  // Honeypot trap for automated spam bots
  if (String(body.website || body.company || "").trim()) {
    return { error: "Invalid visit request" };
  }

  const name = String(body.name || "").trim();
  if (name.length < 2 || name.length > 80) {
    return { error: "Please enter a valid name (2–80 characters)" };
  }

  const mobile = normalizeIndianMobile(body.mobile);
  if (!/^[6-9]\d{9}$/.test(mobile)) {
    return { error: "Please enter a valid 10-digit Indian mobile number" };
  }

  const preferredDate = String(body.preferredDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) {
    return { error: "Please choose a valid preferred visit date (YYYY-MM-DD)" };
  }
  const [y, m, d] = preferredDate.split("-").map(Number);
  const utcCheck = new Date(Date.UTC(y, m - 1, d));
  if (
    utcCheck.getUTCFullYear() !== y ||
    utcCheck.getUTCMonth() !== m - 1 ||
    utcCheck.getUTCDate() !== d
  ) {
    return { error: "Please choose a valid calendar date" };
  }
  if (preferredDate < getTodayIsoIst(now)) {
    return { error: "Preferred visit date cannot be in the past" };
  }

  const preferredTime = String(body.preferredTime || "").trim();
  if (!preferredTime || preferredTime.length > 30) {
    return { error: "Please select a valid preferred visit time (max 30 characters)" };
  }

  const rawCategory = String(body.category || "").trim().toLowerCase();
  const matchedCategory = ALLOWED_VISIT_CATEGORIES.find((c) => c.toLowerCase() === rawCategory);
  if (!matchedCategory) {
    return { error: "Please choose a category: Kurta, Cord Set, or Shirt" };
  }

  const productName = String(body.productName || "").trim();
  if (productName.length > 120) {
    return { error: "Product name cannot exceed 120 characters" };
  }

  const message = String(body.message || "").trim();
  if (message.length > 500) {
    return { error: "Message cannot exceed 500 characters" };
  }

  return {
    data: {
      name,
      mobile,
      preferredDate,
      preferredTime,
      category: matchedCategory,
      productName,
      message,
    },
  };
}
