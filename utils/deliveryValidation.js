export const DELIVERY_PINCODES = ["384355"];

export const DELIVERY_RESTRICTION_MESSAGE =
  "Sorry, we currently deliver only in Vadnagar (384355). You're welcome to visit our shop.";

export const isValidSixDigitPincode = (pincode) => /^\d{6}$/.test(String(pincode || "").trim());

export const isDeliveryPincodeAllowed = (pincode) => {
  const clean = String(pincode || "").trim();
  return isValidSixDigitPincode(clean) && DELIVERY_PINCODES.includes(clean);
};

export const validateOrderDeliveryPincode = (pincode) => {
  const clean = String(pincode || "").trim();
  if (!isValidSixDigitPincode(clean)) {
    return {
      ok: false,
      pincode: clean,
      error: "Please enter a valid 6-digit pincode.",
    };
  }
  if (!isDeliveryPincodeAllowed(clean)) {
    return {
      ok: false,
      pincode: clean,
      error: DELIVERY_RESTRICTION_MESSAGE,
    };
  }
  return { ok: true, pincode: clean, error: "" };
};
