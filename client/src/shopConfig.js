export const SHOP_NAME = "Indian Fashion";
export const SHOP_FULL_NAME = "Ramanlal Somachandas Patel, Indian Fashion";
export const SHOP_ADDRESS_EN =
  "Mator Bazar, Near Vadnagar Nagrik Sahakari Bank, Vadnagar, Gujarat - 384355";
export const SHOP_ADDRESS_GU =
  "માતોર બજાર, વડનગર નાગરિક સહકારી બેંક પાસે, વડનગર, ગુજરાત - ૩૮૪૩૫૫";
export const SHOP_ADDRESS = `${SHOP_ADDRESS_EN}\n${SHOP_ADDRESS_GU}`;
export const SHOP_PHONE = "+918866398458";
export const WHATSAPP_NUMBER = "918866398458";
export const SHOP_HOURS = "Monday to Saturday: 9:00 AM to 7:30 PM | Sunday: Closed";
export const DELIVERY_PINCODES = ["384355"];
export const DELIVERY_RESTRICTION_MESSAGE =
  "Sorry, we currently deliver only in Vadnagar (384355). You're welcome to visit our shop.";
export const DELIVERY_AVAILABILITY_NOTE =
  "Online delivery available only in Vadnagar (384355)";

export const isValidSixDigitPincode = (pincode) => /^\d{6}$/.test(String(pincode || "").trim());

export const isDeliveryPincodeAllowed = (pincode) => {
  const clean = String(pincode || "").trim();
  return isValidSixDigitPincode(clean) && DELIVERY_PINCODES.includes(clean);
};
export const MAP_EMBED_URL =
  "https://maps.google.com/maps?q=" +
  encodeURIComponent(SHOP_ADDRESS_EN) +
  "&z=16&output=embed";

export const isShopFieldConfigured = (value) => {
  const clean = String(value || "").trim();
  if (!clean) return false;
  if (/^PLACEHOLDER_/i.test(clean)) return false;
  if (/^YOUR_/i.test(clean)) return false;
  return true;
};

export const getShopDirectionsUrl = () => {
  if (isShopFieldConfigured(SHOP_ADDRESS_EN)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(SHOP_ADDRESS_EN)}`;
  }
  if (isShopFieldConfigured(MAP_EMBED_URL) && /^https?:\/\//i.test(MAP_EMBED_URL)) {
    try {
      const parsed = new URL(MAP_EMBED_URL);
      const q = parsed.searchParams.get("q") || parsed.searchParams.get("query");
      if (q) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
    } catch {}
  }
  if (isShopFieldConfigured(SHOP_ADDRESS)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(SHOP_ADDRESS)}`;
  }
  return "";
};
