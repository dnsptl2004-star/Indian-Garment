import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import Dashboard, {
  getProductSizes,
  getCartItemSizes,
  getProductImages,
  trackPurchaseEvent,
} from "./Dashboard";
import VisitShopPage from "./VisitShopPage";
import {
  authApi,
  buildGoogleMapsUrl,
  buildOrderMailtoUrl,
  buildOrderWhatsAppUrl,
  buildProductShareUrl,
  calculateDiscount,
  extractSharedProductId,
  normalizeWhatsAppDigits,
  resolveOrderItemImage,
  shareProductLink,
  API_BASE,
  PUBLIC_STORE_URL,
} from "./api";
import {
  DELIVERY_PINCODES,
  isDeliveryPincodeAllowed,
} from "./shopConfig";

beforeAll(() => {
  window.scrollTo = jest.fn();
  if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = jest.fn();
  }
});

test("renders Indian Fashion storefront brand and navigation", () => {
  render(<App />);
  expect(screen.getByRole("heading", { level: 1, name: /Indian Fashion/i })).toBeInTheDocument();
  expect(screen.getByLabelText(/Shopping Bag/i)).toBeInTheDocument();
  expect(screen.getByText(/Sign In/i)).toBeInTheDocument();
});

test("returns zero promo discount since promo offers are disabled", () => {
  expect(calculateDiscount("FIRST10", 1500)).toEqual({
    code: "",
    label: "",
    discount: 0,
  });
  expect(calculateDiscount("FESTIVE10", 2000).discount).toBe(0);
  expect(calculateDiscount("ROYAL500", 2000).discount).toBe(0);
  expect(calculateDiscount("INVALID", 5000).discount).toBe(0);
});

test("resolves Google Maps URLs from map link, coordinates, or address fallback", () => {
  expect(buildGoogleMapsUrl({ mapUrl: "https://maps.google.com/?q=23.02,72.57" })).toBe(
    "https://maps.google.com/?q=23.02,72.57"
  );
  expect(buildGoogleMapsUrl({ lat: 23.0225, lng: 72.5714 })).toBe(
    "https://www.google.com/maps?q=23.0225,72.5714"
  );
  expect(buildGoogleMapsUrl({ line1: "CG Road", city: "Ahmedabad", pincode: "380009" })).toContain(
    "https://www.google.com/maps/search/?api=1&query="
  );
});

test("resolves order item image thumbnails cleanly", () => {
  const map = { p1: "/api/products/p1/image?v=2" };
  expect(resolveOrderItemImage({ product: "p1" }, map)).toBe(`${API_BASE}/api/products/p1/image?v=2`);
  expect(resolveOrderItemImage({ product: "p2" }, map)).toBe(`${API_BASE}/api/products/p2/image`);
  expect(resolveOrderItemImage({ img: "http://example.com/kurta.jpg" }, {})).toBe(
    "https://example.com/kurta.jpg"
  );
});

test("restricts cart bag sizes to product created sizes", () => {
  const kurta = { _id: "k1", size: ["M", "XL"] };
  expect(getProductSizes(kurta)).toEqual(["M", "XL"]);
  expect(getCartItemSizes({ _id: "k1", size: "M", availableSizes: ["S", "M", "L"] }, [kurta])).toEqual([
    "M",
    "XL",
  ]);
  expect(getCartItemSizes({ _id: "k2", size: "Free Size" }, [kurta])).toEqual(["Free Size"]);
});

test("builds WhatsApp order links for both store admin and client", () => {
  expect(normalizeWhatsAppDigits("8866398458")).toBe("918866398458");
  const order = {
    _id: "67691234abcd5678ef901234",
    totalAmount: 1499,
    orderStatus: "confirmed",
    items: [{ name: "Silk Kurta", size: "L", quantity: 1 }],
    shippingAddress: { fullName: "Aarav", phone: "9876543210", line1: "CG Rd", city: "Ahmedabad", pincode: "380009" },
  };
  const adminUrl = buildOrderWhatsAppUrl(order, "8866398458", "admin");
  const clientUrl = buildOrderWhatsAppUrl(order, order.shippingAddress.phone, "client");
  expect(adminUrl).toContain("https://wa.me/918866398458?text=");
  expect(decodeURIComponent(adminUrl)).toContain("Silk Kurta");
  expect(clientUrl).toContain("https://wa.me/919876543210?text=");
  expect(decodeURIComponent(clientUrl)).toContain("CONFIRMED");
  const mailUrl = buildOrderMailtoUrl(order, "dnsptl2004@gmail.com,parth1821995@gmail.com");
  expect(mailUrl).toContain("mailto:dnsptl2004@gmail.com,parth1821995@gmail.com?subject=");
  expect(decodeURIComponent(mailUrl)).toContain("Silk Kurta");
});

test("renders shopping choice cards, /visit-shop page without placeholders, and product prefill", () => {
  window.history.pushState({}, "", "/");
  render(<App />);
  expect(screen.getByText(/How would you like to shop\?/i)).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /Visit Our Shop/i }).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByRole("button", { name: /Shop Online/i })).toBeInTheDocument();

  fireEvent.click(screen.getAllByRole("button", { name: /Visit Our Shop/i })[0]);
  expect(window.location.pathname).toBe("/visit-shop");
  expect(screen.getByText(/Book an In-Store Visit/i)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Call Now/i })).toHaveAttribute("href", "tel:+918866398458");
  expect(screen.getByRole("link", { name: /WhatsApp Us/i })).toHaveAttribute(
    "href",
    expect.stringContaining("https://wa.me/918866398458")
  );
  expect(screen.getByRole("link", { name: /Get Directions/i })).toHaveAttribute(
    "href",
    expect.stringContaining("https://www.google.com/maps/search/?api=1&query=")
  );
  expect(screen.queryByTitle(/Indian Fashion Store Location/i)).not.toBeInTheDocument();
  expect(screen.getAllByText(/Vadnagar, Gujarat - 384355/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/વડનગર, ગુજરાત - ૩૮૪૩૫૫/).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/Monday to Saturday: 9:00 AM to 7:30 PM/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/Sunday: Closed/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.queryByText(/PLACEHOLDER_/i)).not.toBeInTheDocument();
});

test("prefills VisitShopPage when opened via Try in Shop", () => {
  render(
    <VisitShopPage
      initialProduct="Royal Silk Kurta"
      initialCategory="Kurta"
      onBackToCatalog={() => {}}
    />
  );
  expect(screen.getByDisplayValue("Royal Silk Kurta")).toBeInTheDocument();
  expect(screen.getByDisplayValue(/I would like to try "Royal Silk Kurta"/i)).toBeInTheDocument();
});

test("builds and extracts shareable product links and handles native share / clipboard", async () => {
  const shareUrl = buildProductShareUrl({ _id: "6769abcd1234567890ef1234" });
  expect(shareUrl).toContain("/product/6769abcd1234567890ef1234");
  expect(extractSharedProductId("?product=6769abcd1234567890ef1234", "/")).toBe(
    "6769abcd1234567890ef1234"
  );
  expect(extractSharedProductId("", "/product/6769abcd1234567890ef9999")).toBe(
    "6769abcd1234567890ef9999"
  );

  // Capacitor native origin should always resolve to PUBLIC_STORE_URL
  const origCap = window.Capacitor;
  window.Capacitor = { isNativePlatform: () => true };
  expect(buildProductShareUrl({ _id: "prod99" })).toBe(`${PUBLIC_STORE_URL}/product/prod99`);
  window.Capacitor = origCap;

  // Fallback clipboard copy when navigator.share is unavailable
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  const res = await shareProductLink({ _id: "prod42", name: "Silk Kurta", price: 1499 });
  expect(res.method).toBe("copied");
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/product/prod42"));
});

test("displays Vadnagar (384355) delivery notice, checks product delivery pincode, blocks 380001 and allows 384355 checkout", async () => {
  expect(DELIVERY_PINCODES).toEqual(["384355"]);
  expect(isDeliveryPincodeAllowed("384355")).toBe(true);
  expect(isDeliveryPincodeAllowed("380001")).toBe(false);

  const sampleProduct = {
    _id: "6769abcd1234567890ef1234",
    name: "Royal Silk Kurta",
    category: "Kurta",
    price: 1499,
    fabric: "Silk",
    size: ["M", "L"],
    img: "https://example.com/kurta.jpg",
    inStock: true,
  };

  const getSpy = jest.spyOn(authApi, "get").mockImplementation((url) => {
    if (String(url).includes("/products")) {
      return Promise.resolve({ data: [sampleProduct] });
    }
    if (String(url).includes("/checkout/orders")) {
      return Promise.resolve({ data: [] });
    }
    if (String(url).includes("/checkout/addresses")) {
      return Promise.resolve({
        data: [
          {
            _id: "addr-bad",
            fullName: "Aarav Ahmedabad",
            phone: "9876543210",
            line1: "CG Road",
            city: "Ahmedabad",
            pincode: "380001",
          },
          {
            _id: "addr-ok",
            fullName: "Aarav Vadnagar",
            phone: "9876543210",
            line1: "Mator Bazar",
            city: "Vadnagar",
            pincode: "384355",
          },
        ],
      });
    }
    return Promise.resolve({ data: [] });
  });

  const postSpy = jest.spyOn(authApi, "post").mockImplementation((url, payload) => {
    if (String(url).includes("/checkout/create-order")) {
      return Promise.resolve({
        data: {
          _id: "6769abcd1234567890ef8888",
          totalAmount: payload.totalAmount,
          shippingAddress: payload.shippingAddress,
          user: payload.user,
          items: payload.items,
          notifications: { email: { admin: { status: "sent" } } },
        },
      });
    }
    return Promise.resolve({ data: {} });
  });

  localStorage.setItem(
    "ig_cart_v1",
    JSON.stringify([{ ...sampleProduct, size: "M", availableSizes: ["M", "L"], quantity: 1 }])
  );
  window.dataLayer = [];
  window.history.pushState({}, "", "/");

  try {
    render(
      <Dashboard
        user={{ name: "Aarav", email: "aarav@example.com" }}
        onLogout={() => {}}
        onLogin={() => {}}
      />
    );

    // Buy Online card & footer notice
    expect(
      screen.getAllByText(/Online delivery available only in Vadnagar \(384355\)/i).length
    ).toBeGreaterThanOrEqual(2);

    // Open product detail modal & check delivery pincode box
    const kurtaCardHeading = await screen.findByText("Royal Silk Kurta");
    expect(screen.queryByText(/Quick Add/i)).not.toBeInTheDocument();
    fireEvent.click(kurtaCardHeading);
    const dialog = await screen.findByRole("dialog", { name: "Royal Silk Kurta" });
    const pinCheckInput = within(dialog).getByLabelText("Check delivery pincode");
    const checkBtn = within(dialog).getByRole("button", { name: "Check" });

    fireEvent.change(pinCheckInput, { target: { value: "380001" } });
    fireEvent.click(checkBtn);
    expect(within(dialog).getByText(/Not available for 380001/i)).toBeInTheDocument();

    fireEvent.change(pinCheckInput, { target: { value: "384355" } });
    fireEvent.click(checkBtn);
    expect(
      within(dialog).getByText(/Available: Online delivery available in Vadnagar \(384355\)/i)
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByLabelText("Close"));

    // Go to Shopping Bag -> Delivery Details (confirm promo code input is removed)
    fireEvent.click(screen.getByLabelText("Shopping Bag"));
    expect(screen.queryByPlaceholderText(/Promo code/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Proceed to Delivery Details/i }));

    // Clicking saved address with 380001 disables Place Order and shows Vadnagar notice + Visit Shop button
    fireEvent.click(await screen.findByText(/Aarav Ahmedabad/i));
    const placeOrderBtn = screen.getByRole("button", { name: /Place Order/i });
    expect(placeOrderBtn).toBeDisabled();
    const deliveryAlert = screen.getByRole("alert");
    expect(
      within(deliveryAlert).getByText(
        /Sorry, we currently deliver only in Vadnagar \(384355\)\. You're welcome to visit our shop\./i
      )
    ).toBeInTheDocument();
    expect(within(deliveryAlert).getByRole("button", { name: "Visit Shop" })).toBeInTheDocument();

    // Selecting saved address with 384355 enables Place Order and completes order
    expect(window.dataLayer.filter((e) => e && e.event === "purchase")).toHaveLength(0);
    fireEvent.click(screen.getByText(/Aarav Vadnagar/i));
    expect(placeOrderBtn).toBeEnabled();
    fireEvent.click(placeOrderBtn);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/order-success");
    });
    expect(screen.getByText(/Order Confirmed/i)).toBeInTheDocument();
    expect(screen.getByText(/Thank you for shopping with Ramanlal Somachandas Patel, Indian Fashion/i)).toBeInTheDocument();
    expect(screen.getByText(/6769abcd1234567890ef8888/)).toBeInTheDocument();
    const purchaseEvents = window.dataLayer.filter((e) => e && e.event === "purchase");
    expect(purchaseEvents).toHaveLength(1);
    expect(purchaseEvents[0]).toEqual({
      event: "purchase",
      ecommerce: {
        transaction_id: "6769abcd1234567890ef8888",
        value: 1499,
        currency: "INR",
        items: [
          expect.objectContaining({
            item_id: "6769abcd1234567890ef1234",
            item_name: "Royal Silk Kurta",
            price: 1499,
            quantity: 1,
            item_variant: "M",
          }),
        ],
      },
    });
    const serializedEvent = JSON.stringify(purchaseEvents[0]);
    expect(serializedEvent).not.toContain("aarav@example.com");
    expect(serializedEvent).not.toContain("9876543210");
    expect(serializedEvent).not.toContain("Mator Bazar");

    // Duplicate guard: same transaction_id will never fire a second time
    const dedupSet = new Set(["6769abcd1234567890ef8888"]);
    expect(trackPurchaseEvent({ _id: "6769abcd1234567890ef8888", totalAmount: 1499 }, [], dedupSet)).toBe(false);
    expect(postSpy).toHaveBeenCalledWith(
      "/checkout/create-order",
      expect.objectContaining({
        shippingAddress: expect.objectContaining({ pincode: "384355" }),
      })
    );
  } finally {
    localStorage.removeItem("ig_cart_v1");
    sessionStorage.removeItem("ig_last_confirmed_order_v1");
    getSpy.mockRestore();
    postSpy.mockRestore();
  }
});

test("supports new menswear categories in cotton/linen, clickable logo shop modal, and Settings page", () => {
  window.history.pushState({}, "", "/");
  render(<App />);

  // New categories & Cotton/Linen fabric pills on storefront
  for (const label of [
    "T-shirts",
    "Men's Track Pants",
    "Men's Shorts",
    "Men's Pyjama",
    "Men's Cargo Pants",
    "Cotton",
    "Linen",
  ]) {
    expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1);
  }

  // Click brand logo -> opens Shop Logo & Details modal
  fireEvent.click(screen.getByLabelText(/Open Indian Fashion shop logo and details/i));
  const shopModal = screen.getByRole("dialog", { name: /Shop Logo and Details/i });
  expect(within(shopModal).getByAltText(/Ramanlal Somachandas Patel/i)).toBeInTheDocument();
  expect(within(shopModal).getByText(/Vadnagar, Gujarat - 384355/i)).toBeInTheDocument();
  fireEvent.click(within(shopModal).getByLabelText(/Close Shop Details/i));

  // Open Settings page & update default size preference
  const settingsBtns = screen.getAllByRole("button", { name: "Settings" });
  fireEvent.click(settingsBtns[0]);
  expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toBeInTheDocument();
  const sizeSelect = screen.getByLabelText(/Default Garment Size/i);
  fireEvent.change(sizeSelect, { target: { value: "XL" } });
  expect(sizeSelect).toHaveValue("XL");
});

test("always opens website with All Garments and All Fabrics active instead of Linen", () => {
  localStorage.setItem(
    "ig_user_prefs_v1",
    JSON.stringify({ defaultSize: "M", preferredFabric: "Linen" })
  );
  window.history.pushState({}, "", "/");
  try {
    render(<App />);
    const allCatsBtn = screen.getByRole("button", { name: "All Garments" });
    const allFabricsBtn = screen.getByRole("button", { name: "All" });
    const linenBtn = screen.getByRole("button", { name: "Linen" });
    expect(allCatsBtn).toHaveClass("active");
    expect(allFabricsBtn).toHaveClass("active");
    expect(linenBtn).not.toHaveClass("active");
  } finally {
    localStorage.removeItem("ig_user_prefs_v1");
  }
});

test("renders bilingual Shooting & Shirting Collection with instant EN/GU toggle and persistent language across navigation", () => {
  localStorage.removeItem("ig_fabric_lang_v1");
  window.history.pushState({}, "", "/");
  render(<App />);

  // Default English content
  expect(
    screen.getByRole("heading", { level: 2, name: "Premium Shooting & Shirting Collection" })
  ).toBeInTheDocument();
  expect(screen.getByText("Starting from ₹300 to ₹1,200")).toBeInTheDocument();
  expect(screen.getByText("Starting Price: ₹300")).toBeInTheDocument();
  expect(screen.getByText("Premium Collection: Up to ₹1,200")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 3, name: "Shop Information" })).not.toBeInTheDocument();

  // Switch to Gujarati instantly without reload
  fireEvent.click(screen.getByRole("button", { name: "ગુજરાતી" }));
  expect(
    screen.getByRole("heading", { level: 2, name: "પ્રીમિયમ શૂટિંગ અને શર્ટિંગ કલેક્શન" })
  ).toBeInTheDocument();
  expect(screen.getByText("માત્ર ₹300 થી ₹1,200 સુધી")).toBeInTheDocument();
  expect(screen.getByText("શરૂઆતની કિંમત: ₹300")).toBeInTheDocument();
  expect(screen.getByText("પ્રીમિયમ કલેક્શન: ₹1,200 સુધી")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "અમારી દુકાનની મુલાકાત લો" })).toBeInTheDocument();
  expect(localStorage.getItem("ig_fabric_lang_v1")).toBe("gu");

  // Navigate to Settings and back -> selected Gujarati language is remembered
  const settingsBtns = screen.getAllByRole("button", { name: "Settings" });
  fireEvent.click(settingsBtns[0]);
  expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Back to Shop/i }));
  expect(
    screen.getByRole("heading", { level: 2, name: "પ્રીમિયમ શૂટિંગ અને શર્ટિંગ કલેક્શન" })
  ).toBeInTheDocument();

  localStorage.removeItem("ig_fabric_lang_v1");
});

test("supports multiple photos per garment on cards and interactive modal gallery", async () => {
  expect(
    getProductImages({
      img: "https://example.com/photo-1.jpg",
      images: [
        "https://example.com/photo-2.jpg",
        "https://example.com/photo-1.jpg",
        "https://example.com/photo-3.jpg",
      ],
    })
  ).toEqual([
    "https://example.com/photo-1.jpg",
    "https://example.com/photo-2.jpg",
    "https://example.com/photo-3.jpg",
  ]);

  const multiPhotoProducts = [
    {
      _id: "67691234abcd5678ef902222",
      name: "Linen Bandhgala Kurta",
      brand: "Indian Garment",
      category: "Kurta",
      fabric: "Linen",
      sizes: ["M", "L", "XL"],
      price: 1899,
      originalPrice: 2399,
      img: "https://example.com/kurta-front.jpg",
      images: [
        "https://example.com/kurta-front.jpg",
        "https://example.com/kurta-side.jpg",
        "https://example.com/kurta-back.jpg",
      ],
      inStock: true,
      description: "Three-angle Linen Kurta.",
    },
  ];

  const getSpy = jest.spyOn(authApi, "get").mockImplementation((url) => {
    if (String(url).includes("/products")) {
      return Promise.resolve({ data: multiPhotoProducts });
    }
    return Promise.resolve({ data: [] });
  });

  window.history.pushState({}, "", "/");

  try {
    render(
      <Dashboard
        user={null}
        onLogout={() => {}}
        onLogin={() => {}}
      />
    );

    expect(await screen.findByText(/📷 3/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Linen Bandhgala Kurta"));
    const dialog = await screen.findByRole("dialog", { name: "Linen Bandhgala Kurta" });
    const mainImg = within(dialog).getByAltText("Linen Bandhgala Kurta — view 1");
    expect(mainImg).toHaveAttribute("src", "https://example.com/kurta-front.jpg");
    expect(within(dialog).getByText("1 / 3")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Next photo" }));
    expect(within(dialog).getByAltText("Linen Bandhgala Kurta — view 2")).toHaveAttribute(
      "src",
      "https://example.com/kurta-side.jpg"
    );
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "View photo 3" }));
    expect(within(dialog).getByAltText("Linen Bandhgala Kurta — view 3")).toHaveAttribute(
      "src",
      "https://example.com/kurta-back.jpg"
    );
    expect(within(dialog).getByText("3 / 3")).toBeInTheDocument();
  } finally {
    getSpy.mockRestore();
  }
});

test("renders public /return-policy directly without login and links from footer, product modal, and checkout", async () => {
  localStorage.removeItem("user");
  localStorage.removeItem("token");
  window.history.pushState({}, "", "/return-policy");

  const { unmount } = render(<App />);

  expect(
    screen.getByRole("heading", { level: 1, name: "Return and Exchange Policy" })
  ).toBeInTheDocument();
  expect(screen.getByText("We do not accept returns for change of mind.")).toBeInTheDocument();
  expect(
    screen.getByText(
      /Exchange for size or fit is available within 2 days of delivery\. The item must be unused, unwashed and unaltered, with its tags and bill\./i
    )
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      /If you receive a damaged, defective or wrong item, contact us within 2 days of delivery\. We will replace it, or refund you if a replacement is not available\./i
    )
  ).toBeInTheDocument();
  expect(
    screen.getByText("Delivery is available only in Vadnagar, pincode 384355.")
  ).toBeInTheDocument();
  expect(
    screen.getByText(/or visit our shop near Nagrik Bank, Mator Bajaar, Vadnagar 384355\./i)
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "+918866398458" })).toHaveAttribute(
    "href",
    "tel:+918866398458"
  );

  unmount();

  const sampleProduct = {
    _id: "6769abcd1234567890ef7777",
    name: "Vadnagar Cotton Kurta",
    category: "Kurta",
    price: 1299,
    fabric: "Cotton",
    size: ["M", "L"],
    img: "https://example.com/cotton-kurta.jpg",
    inStock: true,
  };
  const getSpy = jest.spyOn(authApi, "get").mockImplementation((url) => {
    if (String(url).includes("/products")) {
      return Promise.resolve({ data: [sampleProduct] });
    }
    return Promise.resolve({ data: [] });
  });

  localStorage.setItem(
    "ig_cart_v1",
    JSON.stringify([{ ...sampleProduct, size: "M", availableSizes: ["M", "L"], quantity: 1 }])
  );
  window.dataLayer = [];
  window.history.pushState({}, "", "/");

  try {
    render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);

    // Footer link
    const footer = screen.getByRole("contentinfo");
    const footerReturnLink = within(footer).getByRole("link", { name: "Return Policy" });
    expect(footerReturnLink).toHaveAttribute("href", "/return-policy");

    // Product detail modal Return Policy link (and no contradictory text)
    fireEvent.click(await screen.findByText("Vadnagar Cotton Kurta"));
    const dialog = await screen.findByRole("dialog", { name: "Vadnagar Cotton Kurta" });
    expect(within(dialog).queryByText(/2-Day Return for fit test only/i)).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("link", { name: "Return Policy" }).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(dialog).getByLabelText("Close"));

    // Checkout / Bag Return Policy link (and no contradictory text)
    fireEvent.click(screen.getByLabelText("Shopping Bag"));
    const summaryHeading = await screen.findByRole("heading", { level: 4, name: "Order Summary" });
    const checkoutLinks = screen.getAllByRole("link", { name: "Return Policy" });
    expect(summaryHeading).toBeInTheDocument();
    expect(screen.queryByText(/2-Day Return for fit test only/i)).not.toBeInTheDocument();
    fireEvent.click(checkoutLinks[0]);

    expect(window.location.pathname).toBe("/return-policy");
    expect(
      screen.getByRole("heading", { level: 1, name: "Return and Exchange Policy" })
    ).toBeInTheDocument();
  } finally {
    localStorage.removeItem("ig_cart_v1");
    getSpy.mockRestore();
  }
});

test("configures Google indexing files, single main domain canonicals, title, and ClothingStore schema", () => {
  const fs = require("fs");
  const path = require("path");
  const publicDir = path.resolve(__dirname, "..", "public");

  expect(PUBLIC_STORE_URL).toBe("https://indiangarment.vercel.app");

  const indexHtml = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  expect(indexHtml).not.toMatch(/noindex/i);
  expect(indexHtml).toContain(
    "<title>Indian Fashion | Men's Clothing Shop in Vadnagar</title>"
  );
  expect(indexHtml).toContain(
    '<meta property="og:title" content="Indian Fashion | Men\'s Clothing Shop in Vadnagar" />'
  );
  expect(indexHtml).toContain('<meta property="og:site_name" content="Indian Fashion" />');
  expect(indexHtml).toContain('"@type": "WebSite"');
  expect(indexHtml).toContain('"name": "Indian Fashion"');
  expect(indexHtml).toContain('"https://indiangarment.vercel.app/"');
  expect(indexHtml).toContain('"logo": "https://indiangarment.vercel.app/brand-logo.png"');
  expect(indexHtml).toContain('href="%PUBLIC_URL%/favicon-48x48.png"');
  expect(indexHtml).toContain('href="%PUBLIC_URL%/favicon-96x96.png"');
  expect(indexHtml).toContain('href="%PUBLIC_URL%/favicon-192x192.png"');
  expect(indexHtml).toContain('rel="apple-touch-icon"');
  expect(fs.existsSync(path.join(publicDir, "favicon.ico"))).toBe(true);
  expect(fs.existsSync(path.join(publicDir, "favicon-48x48.png"))).toBe(true);
  expect(fs.existsSync(path.join(publicDir, "favicon-96x96.png"))).toBe(true);
  expect(fs.existsSync(path.join(publicDir, "favicon-192x192.png"))).toBe(true);
  expect(indexHtml).toContain(
    "Ramanlal Somachandas Patel, Indian Fashion: men's kurtas, shirts, t-shirts, cord sets &amp; track pants in Mator Bazar, Vadnagar. Visit or order."
  );
  expect(indexHtml).toContain('<link rel="canonical" href="https://indiangarment.vercel.app/" />');
  expect(indexHtml).toContain('"@type": "ClothingStore"');
  expect(indexHtml).toContain('"name": "Ramanlal Somachandas Patel, Indian Fashion"');
  expect(indexHtml).toContain('"+918866398458"');
  expect(indexHtml).toContain('"postalCode": "384355"');
  expect(indexHtml).toContain('"openingHoursSpecification"');
  expect(indexHtml).toContain('"opens": "09:00"');
  expect(indexHtml).toContain('"closes": "19:30"');
  expect(indexHtml).toContain('"Indian Kapad"');
  expect(indexHtml).toContain('"ઇન્ડિયન કાપડ"');

  const robotsTxt = fs.readFileSync(path.join(publicDir, "robots.txt"), "utf8");
  expect(robotsTxt).toContain("User-agent: *");
  expect(robotsTxt).toContain("Allow: /");
  expect(robotsTxt).toContain("Allow: /catalog-img/");
  expect(robotsTxt).toContain("Allow: /product/");
  expect(robotsTxt).not.toMatch(/Disallow:\s*\//i);
  expect(robotsTxt).toContain("Sitemap: https://indiangarment.vercel.app/sitemap.xml");

  const sitemapXml = fs.readFileSync(path.join(publicDir, "sitemap.xml"), "utf8");
  expect(sitemapXml).toContain("<loc>https://indiangarment.vercel.app/</loc>");
  expect(sitemapXml).toContain("<loc>https://indiangarment.vercel.app/visit-shop</loc>");
  expect(sitemapXml).toContain("<loc>https://indiangarment.vercel.app/return-policy</loc>");

  window.history.pushState({}, "", "/visit-shop");
  const { unmount } = render(<App />);
  // eslint-disable-next-line testing-library/no-node-access
  expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
    "https://indiangarment.vercel.app/visit-shop"
  );
  // eslint-disable-next-line testing-library/no-node-access
  expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toMatch(
    /Visit Indian Fashion near Nagrik Bank/i
  );
  unmount();

  window.history.pushState({}, "", "/return-policy");
  render(<App />);
  // eslint-disable-next-line testing-library/no-node-access
  expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
    "https://indiangarment.vercel.app/return-policy"
  );
  // eslint-disable-next-line testing-library/no-node-access
  expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toMatch(
    /No change-of-mind returns/i
  );
});

test("generates sitemap.xml with /product/<id> URLs and pre-rendered HTML with unique meta tags and product text", () => {
  const fs = require("fs");
  const path = require("path");
  const {
    buildProductMetaDescription,
    buildProductTitle,
    buildSeoHtml,
    buildSitemapXml,
    filterPublicCatalog,
  } = require("../scripts/generate-seo-pages");

  const seedProducts = filterPublicCatalog(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "public", "catalog-seed.json"), "utf8"))
  );
  expect(seedProducts.length).toBeGreaterThanOrEqual(10);
  for (const p of seedProducts) {
    const t = buildProductTitle(p);
    const d = buildProductMetaDescription(p);
    expect(t.length).toBeLessThan(60);
    expect(d.length).toBeGreaterThanOrEqual(120);
    expect(d.length).toBeLessThanOrEqual(160);
  }

  const xml = buildSitemapXml(seedProducts);
  expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
  expect(xml).toContain("<loc>https://indiangarment.vercel.app/</loc>");
  expect(xml).toContain("<loc>https://indiangarment.vercel.app/visit-shop</loc>");
  expect(xml).toContain("<loc>https://indiangarment.vercel.app/return-policy</loc>");
  expect(xml).toContain("<loc>https://indiangarment.vercel.app/privacy-policy</loc>");
  expect(xml).toContain(`/product/${seedProducts[0]._id}</loc>`);
  expect(xml).toContain("<image:image>");
  expect(xml).toContain(`<image:loc>https://indian-garment-5dyf.onrender.com/api/products/${seedProducts[0]._id}/image`);
  expect(xml).not.toContain("?product=");

  const baseHtml = fs.readFileSync(path.resolve(__dirname, "..", "public", "index.html"), "utf8");
  expect(baseHtml).toContain('<meta name="robots" content="max-image-preview:large" />');
  const sample = seedProducts[0];
  const productHtml = buildSeoHtml(baseHtml, {
    title: `${sample.name} | Indian Fashion Vadnagar`,
    description: buildProductMetaDescription(sample),
    canonicalUrl: `https://indiangarment.vercel.app/product/${sample._id}`,
    ogType: "product",
    ogImage: `https://indian-garment-5dyf.onrender.com/api/products/${sample._id}/image`,
    initialBodyHtml: `<main><h1>${sample.name}</h1><p>₹${sample.price}</p></main>`,
  });
  expect(productHtml).toContain('<meta name="robots" content="max-image-preview:large" />');
  expect(productHtml).toContain('<meta property="og:type" content="product" />');
  expect(productHtml).toContain(`<meta property="og:image" content="https://indian-garment-5dyf.onrender.com/api/products/${sample._id}/image" />`);
  expect(productHtml).toContain(`<meta property="og:image:secure_url" content="https://indian-garment-5dyf.onrender.com/api/products/${sample._id}/image" />`);
  expect(productHtml).toContain('<meta property="og:image:type" content="image/webp" />');
  expect(productHtml).toContain("<title>Shirt &amp; Pant cloth material | Indian Fashion Vadnagar</title>");
  expect(productHtml).toContain('<meta property="og:title" content="Shirt &amp; Pant cloth material | Indian Fashion Vadnagar" />');
  expect(productHtml).toContain(
    `<link rel="canonical" href="https://indiangarment.vercel.app/product/${sample._id}" />`
  );
  expect(productHtml).toContain(`<h1>${sample.name}</h1>`);

  const tmpBuildDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ig-seo-css-"));
  try {
    fs.mkdirSync(path.join(tmpBuildDir, "static", "css"), { recursive: true });
    fs.writeFileSync(path.join(tmpBuildDir, "static", "css", "main.abc123.css"), "body{color:#800020}", "utf8");
    const htmlWithCssLink = baseHtml.replace(
      "</head>",
      '<link href="/static/css/main.abc123.css" rel="stylesheet"></head>'
    );
    const inlinedHtml = buildSeoHtml(htmlWithCssLink, {
      title: "Test | Indian Garment",
      description: "Desc",
      canonicalUrl: "https://indiangarment.vercel.app/",
      buildDir: tmpBuildDir,
    });
    expect(inlinedHtml).toContain('<style data-inline-main="/static/css/main.abc123.css">body{color:#800020}</style>');
    expect(inlinedHtml).not.toContain('href="/static/css/main.abc123.css"');
  } finally {
    fs.rmSync(tmpBuildDir, { recursive: true, force: true });
  }
});

test("renders /order-success directly without 404 or counting purchase when no real order exists", () => {
  sessionStorage.removeItem("ig_last_confirmed_order_v1");
  window.dataLayer = [];
  window.history.pushState({}, "", "/order-success");

  render(<App />);
  expect(screen.getByRole("heading", { level: 3, name: "No Completed Order Found" })).toBeInTheDocument();
  expect(screen.getByText(/No purchase was recorded/i)).toBeInTheDocument();
  expect(window.dataLayer.filter((e) => e && e.event === "purchase")).toHaveLength(0);
});

test("renders public /privacy-policy directly without login and links from footer", () => {
  window.history.pushState({}, "", "/privacy-policy");

  render(<App />);
  expect(screen.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeInTheDocument();
  expect(screen.getByText(/Vadnagar \(384355\) delivery address/i)).toBeInTheDocument();
  const footerPrivacyLink = screen.getByRole("link", { name: "Privacy Policy" });
  expect(footerPrivacyLink).toHaveAttribute("href", "/privacy-policy");
});

test("keeps public snapshot strict, warns with snapshot age on API offline fallback, and handles blocked/slow/empty/deleted API", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { authApi } = require("./api");
  const {
    fetchCatalogSnapshot,
    serializeSnapshotScript,
    toPublicCatalogProduct,
  } = require("../scripts/generate-seo-pages");

  // 1. Public fields only — strip cost/admin/customer fields
  const sanitized = toPublicCatalogProduct({
    _id: "676911112222333344445555",
    name: "Mator Kurta",
    category: "Kurta",
    price: 999,
    discountPrice: 1299,
    inStock: true,
    brand: "Indian Garment",
    fabric: "Cotton",
    size: ["M", "L"],
    img: "data:image/png;base64,AAAA",
    costPrice: 450,
    adminNotes: "internal margin",
    customerEmail: "secret@example.com",
    customerPhone: "9999999999",
  });
  expect(sanitized.costPrice).toBeUndefined();
  expect(sanitized.adminNotes).toBeUndefined();
  expect(sanitized.customerEmail).toBeUndefined();
  expect(sanitized.customerPhone).toBeUndefined();
  expect(sanitized.img).toBe("https://indian-garment-5dyf.onrender.com/api/products/676911112222333344445555/image");
  const scriptHtml = serializeSnapshotScript([sanitized]);
  expect(scriptHtml).not.toContain("costPrice");
  expect(scriptHtml).not.toContain("secret@example.com");
  expect(scriptHtml).toContain("window.__CATALOG_SNAPSHOT__=");

  // 2. Build warns with snapshot age when live API fails
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ig-seed-age-"));
  const tmpSeed = path.join(tmpDir, "catalog-seed.json");
  fs.writeFileSync(tmpSeed, JSON.stringify([sanitized]), "utf8");
  const warnLogs = [];
  try {
    const snapResult = await fetchCatalogSnapshot(tmpSeed, {
      retryDelayMs: 0,
      fetchImpl: async () => {
        throw new Error("ETIMEDOUT");
      },
      logger: { warn: (msg) => warnLogs.push(msg), log: () => {} },
    });
    expect(snapResult.source).toBe("seed");
    expect(snapResult.products).toHaveLength(1);
    expect(warnLogs.some((m) => /catalog-seed\.json snapshot from .*old\)/i.test(m))).toBe(true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const snapKurta = {
    _id: "67691111222233334444aaaa",
    name: "Snapshot Kurta",
    category: "Kurta",
    fabric: "Cotton",
    price: 899,
    discountPrice: 1199,
    size: ["M", "L"],
    brand: "Indian Garment",
    inStock: true,
    img: "https://indiangarment.vercel.app/brand-logo.png",
    images: ["https://indiangarment.vercel.app/brand-logo.png"],
    description: "Snapshot cotton kurta",
  };
  const snapShirt = {
    _id: "67691111222233334444bbbb",
    name: "Snapshot Linen Shirt",
    category: "Shirt",
    fabric: "Linen",
    price: 1099,
    discountPrice: 1399,
    size: ["L"],
    brand: "Indian Garment",
    inStock: true,
    img: "https://indiangarment.vercel.app/brand-logo.png",
    images: ["https://indiangarment.vercel.app/brand-logo.png"],
    description: "Snapshot linen shirt",
  };

  localStorage.removeItem("ig_products_cache_v2");
  window.__CATALOG_SNAPSHOT__ = [snapKurta, snapShirt];

  // 3. Blocked API on "/" and "/product/<id>" still shows snapshot without connection error
  const blockedSpy = jest.spyOn(authApi, "get").mockRejectedValue(new Error("Network blocked"));
  try {
    window.history.pushState({}, "", "/");
    const { unmount } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    expect(await screen.findByText("Snapshot Kurta")).toBeInTheDocument();
    expect(screen.getByText("2 items available")).toBeInTheDocument();
    await waitFor(() => expect(blockedSpy.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(/Unable to load products/i)).not.toBeInTheDocument();
    unmount();

    window.history.pushState({}, "", `/product/${snapKurta._id}`);
    const { unmount: unmountProd } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "Snapshot Kurta" })).toBeInTheDocument();
    unmountProd();
  } finally {
    blockedSpy.mockRestore();
    localStorage.removeItem("ig_products_cache_v2");
  }

  // 4. Slow (pending) API still shows products immediately on "/" and "/product/<id>"
  const slowSpy = jest.spyOn(authApi, "get").mockImplementation(() => new Promise(() => {}));
  try {
    window.history.pushState({}, "", "/");
    const { unmount } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    expect(screen.getByText("Snapshot Kurta")).toBeInTheDocument();
    expect(screen.getByText("Snapshot Linen Shirt")).toBeInTheDocument();
    expect(screen.getByText("2 items available")).toBeInTheDocument();
    unmount();

    window.history.pushState({}, "", `/product/${snapShirt._id}`);
    const { unmount: unmountSlowProd } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "Snapshot Linen Shirt" })).toBeInTheDocument();
    unmountSlowProd();
  } finally {
    slowSpy.mockRestore();
    localStorage.removeItem("ig_products_cache_v2");
  }

  // 5. Deleted product from live HTTP 200 removes stale snapshot item
  const deleteSpy = jest.spyOn(authApi, "get").mockResolvedValue({ data: [snapShirt] });
  try {
    window.history.pushState({}, "", "/");
    const { unmount } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    await waitFor(() => expect(screen.queryByText("Snapshot Kurta")).not.toBeInTheDocument());
    expect(screen.getByText("Snapshot Linen Shirt")).toBeInTheDocument();
    expect(screen.getByText("1 items available")).toBeInTheDocument();
    unmount();
  } finally {
    deleteSpy.mockRestore();
    localStorage.removeItem("ig_products_cache_v2");
  }

  // 6. Deliberately empty live catalog ([]) clears snapshot items
  const emptySpy = jest.spyOn(authApi, "get").mockResolvedValue({ data: [] });
  try {
    window.history.pushState({}, "", "/");
    const { unmount } = render(<Dashboard user={null} onLogout={() => {}} onLogin={() => {}} />);
    await waitFor(() => expect(screen.queryByText("Snapshot Kurta")).not.toBeInTheDocument());
    expect(screen.getByText("0 items available")).toBeInTheDocument();
    unmount();
  } finally {
    emptySpy.mockRestore();
    localStorage.removeItem("ig_products_cache_v2");
    delete window.__CATALOG_SNAPSHOT__;
  }
});

test("supports quantity selector, image zoom, related products, price filter, and saved address deletion", async () => {
  const kurta = {
    _id: "67691111222233334444cc01",
    name: "Mator Festive Kurta",
    category: "Kurta",
    fabric: "Cotton",
    price: 1200,
    size: ["M", "L"],
    brand: "Indian Garment",
    inStock: true,
    img: "https://indiangarment.vercel.app/brand-logo.png",
    images: ["https://indiangarment.vercel.app/brand-logo.png"],
  };
  const relatedKurta = {
    _id: "67691111222233334444cc02",
    name: "Linen Plain Kurta",
    category: "Kurta",
    fabric: "Linen",
    price: 850,
    size: ["M", "XL"],
    brand: "Indian Garment",
    inStock: true,
    img: "https://indiangarment.vercel.app/brand-logo.png",
    images: ["https://indiangarment.vercel.app/brand-logo.png"],
  };

  localStorage.removeItem("ig_cart_v1");
  localStorage.setItem("ig_products_cache_v2", JSON.stringify([kurta, relatedKurta]));
  window.history.pushState({}, "", "/");

  const getSpy = jest.spyOn(authApi, "get").mockImplementation((url) => {
    if (String(url).includes("/products")) return Promise.resolve({ data: [kurta, relatedKurta] });
    if (String(url).includes("/checkout/orders")) return Promise.resolve({ data: [] });
    if (String(url).includes("/checkout/addresses")) {
      return Promise.resolve({
        data: [
          { _id: "addr-1", fullName: "Dhruv", phone: "9876543210", line1: "Mator Bazar", city: "Vadnagar", pincode: "384355" },
        ],
      });
    }
    return Promise.resolve({ data: [] });
  });
  const delSpy = jest.spyOn(authApi, "delete").mockResolvedValue({ data: { message: "Address deleted" } });

  try {
    render(
      <Dashboard
        user={{ name: "Dhruv", email: "dhruv@example.com" }}
        onLogout={() => {}}
        onLogin={() => {}}
      />
    );

    // Price filter narrows catalog accurately
    const priceSelect = screen.getByLabelText("Filter by price range");
    fireEvent.change(priceSelect, { target: { value: "under-1000" } });
    expect(screen.getByText("1 items available")).toBeInTheDocument();
    expect(screen.queryByText("Mator Festive Kurta")).not.toBeInTheDocument();
    fireEvent.change(priceSelect, { target: { value: "all" } });

    // Open product modal: test zoom, quantity selector, and related product
    fireEvent.click(screen.getByText("Mator Festive Kurta"));
    const dialog = await screen.findByRole("dialog", { name: "Mator Festive Kurta" });
    expect(within(dialog).getByText(/In Stock • Ready for Vadnagar Delivery/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom product image" }));
    expect(within(dialog).getByRole("button", { name: "Reset image zoom" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Increase quantity" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to Bag" }));
    expect(screen.getByLabelText("Shopping Bag")).toHaveTextContent("Bag (2)");

    // Related product appears inside modal
    expect(within(dialog).getByText("You May Also Like")).toBeInTheDocument();
    expect(within(dialog).getByText("Linen Plain Kurta")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText("Close"));

    // Navigate to Settings -> remove saved address calls DELETE /api/checkout/addresses/addr-1
    fireEvent.click(screen.getAllByRole("button", { name: "Settings" })[0]);
    const removeAddrBtn = await screen.findByRole("button", { name: /Remove address Mator Bazar/i });
    fireEvent.click(removeAddrBtn);
    await waitFor(() => expect(delSpy).toHaveBeenCalledWith("/checkout/addresses/addr-1"));
  } finally {
    getSpy.mockRestore();
    delSpy.mockRestore();
    localStorage.removeItem("ig_products_cache_v2");
    localStorage.removeItem("ig_cart_v1");
  }
});

test("renders AdminDashboard analytics, customer search, inventory stock filter, and CSV export controls", async () => {
  const AdminDashboard = require("./AdminDashboard").default;
  const getSpy = jest.spyOn(authApi, "get").mockResolvedValue({
    data: {
      summary: { users: 1, products: 1, orders: 1, revenue: 1200 },
      products: [
        { _id: "p1", name: "Pure Cotton Kurta", category: "Kurta", fabric: "Cotton", price: 1200, inStock: true, size: ["M"] },
      ],
      users: [{ _id: "u1", name: "Aarav", email: "aarav@example.com", role: "user", createdAt: "2026-12-20T00:00:00Z" }],
      orders: [
        {
          _id: "6769abcd1234567890ef1111",
          user: { name: "Aarav", email: "aarav@example.com" },
          items: [{ name: "Pure Cotton Kurta", size: "M", quantity: 1 }],
          shippingAddress: { fullName: "Aarav", phone: "9876543210", line1: "Mator Bazar", city: "Vadnagar", pincode: "384355" },
          totalAmount: 1200,
          orderStatus: "delivered",
        },
      ],
      visitRequests: [],
    },
  });

  try {
    render(<AdminDashboard user={{ name: "Admin", email: "dnsptl2004@gmail.com", role: "admin" }} onLogout={() => {}} />);
    expect(await screen.findByText("Recent Customer Orders")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Export Orders CSV/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Garments/i }));
    expect(screen.getByLabelText("Filter inventory by stock status")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Customers/i }));
    expect(screen.getByPlaceholderText(/Search customers/i)).toBeInTheDocument();
    expect(screen.getByText(/1 order$/i)).toBeInTheDocument();
  } finally {
    getSpy.mockRestore();
  }
});

test("shows loading photo indicator, retries backend images on cold-start error, and caches local thumbs at build time", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const {
    buildSeoHtml,
    cacheLocalProductImages,
    fetchCatalogSnapshot,
  } = require("../scripts/generate-seo-pages");

  // Security check: server/seedProducts.js must not contain hardcoded MongoDB credentials
  const seedScriptText = fs.readFileSync(
    path.resolve(__dirname, "..", "..", "server", "seedProducts.js"),
    "utf8"
  );
  expect(seedScriptText).not.toMatch(/mongodb\+srv:\/\//i);
  expect(seedScriptText).toContain("process.env.MONGO_URI");

  // 1a. API retry up to 3 times on 502/503 before succeeding
  let apiAttempts = 0;
  const retryResult = await fetchCatalogSnapshot(
    path.resolve(__dirname, "..", "public", "catalog-seed.json"),
    {
      retryDelayMs: 0,
      logger: { warn: () => {}, log: () => {} },
      fetchImpl: async () => {
        apiAttempts += 1;
        if (apiAttempts <= 3) {
          return { ok: false, status: apiAttempts === 1 ? 502 : 503 };
        }
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              _id: "6769aaaa1111222233334444",
              name: "Awake Kurta",
              category: "Kurta",
              price: 1299,
            },
          ],
        };
      },
    }
  );
  expect(apiAttempts).toBe(4);
  expect(retryResult.source).toBe("api");
  expect(retryResult.products).toHaveLength(1);

  // 1b. Build-time thumbnail cache writes card + gallery WebPs, retries photo downloads twice, and logs failing product IDs
  const tmpBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), "ig-local-thumbs-"));
  const imageWarnLogs = [];
  const photoAttempts = new Map();
  try {
    const sampleProducts = [
      {
        _id: "6769aaaa1111222233334444",
        name: "Classic Silk Kurta",
        category: "Kurta",
        price: 1499,
        img: "https://indian-garment-5dyf.onrender.com/api/products/6769aaaa1111222233334444/image?v=555",
        images: [
          "https://indian-garment-5dyf.onrender.com/api/products/6769aaaa1111222233334444/image?v=555",
          "https://indian-garment-5dyf.onrender.com/api/products/6769aaaa1111222233334444/image/1?v=555",
        ],
      },
      {
        _id: "6769cccc1111222233334444",
        name: "Broken Photo Kurta",
        category: "Kurta",
        price: 999,
        img: "https://indian-garment-5dyf.onrender.com/api/products/6769cccc1111222233334444/image?v=888",
      },
    ];
    const localThumbs = await cacheLocalProductImages(sampleProducts, tmpBuildDir, {
      retryDelayMs: 0,
      logger: { warn: (m) => imageWarnLogs.push(m) },
      fetchImpl: async (url) => {
        const count = (photoAttempts.get(url) || 0) + 1;
        photoAttempts.set(url, count);
        if (url.includes("6769cccc1111222233334444")) {
          return { ok: false, status: 503 };
        }
        // Fail first attempt on gallery URL, succeed on retry
        if (url.includes("6769aaaa1111222233334444") && !url.includes("w=480") && count === 1) {
          return { ok: false, status: 502 };
        }
        return {
          ok: true,
          headers: { get: () => "image/webp" },
          arrayBuffer: async () => Buffer.from("RIFFxxxxWEBPVP8 "),
        };
      },
    });

    const expectedGalleryKey =
      "https://indian-garment-5dyf.onrender.com/api/products/6769aaaa1111222233334444/image?v=555";
    const expectedCardKey = `${expectedGalleryKey}&w=480`;
    const expectedSecondGalleryKey =
      "https://indian-garment-5dyf.onrender.com/api/products/6769aaaa1111222233334444/image/1?v=555";
    expect(localThumbs[expectedGalleryKey]).toBe(
      "/catalog-img/products/classic-silk-kurta-6769aaaa1111222233334444-555-0.webp"
    );
    expect(localThumbs[expectedCardKey]).toBe(
      "/catalog-img/products/classic-silk-kurta-6769aaaa1111222233334444-555-0-w480.webp"
    );
    expect(localThumbs[expectedSecondGalleryKey]).toBe(
      "/catalog-img/products/classic-silk-kurta-6769aaaa1111222233334444-555-1.webp"
    );
    // Failed product downloads were retried twice (3 total attempts each) and logged with product ID
    expect(
      photoAttempts.get(
        "https://indian-garment-5dyf.onrender.com/api/products/6769cccc1111222233334444/image?v=888"
      )
    ).toBe(3);
    expect(imageWarnLogs.some((m) => m.includes("6769cccc1111222233334444"))).toBe(true);

    const baseHtml = fs.readFileSync(path.resolve(__dirname, "..", "public", "index.html"), "utf8");
    const htmlWithThumbs = buildSeoHtml(baseHtml, {
      title: "Test | Indian Fashion",
      description: "Test description",
      canonicalUrl: "https://indiangarment.vercel.app/",
      catalogSnapshot: [sampleProducts[0]],
      localThumbs,
    });
    expect(htmlWithThumbs).toContain("window.__LOCAL_THUMBS__=");
    expect(htmlWithThumbs).toContain(
      "/catalog-img/products/classic-silk-kurta-6769aaaa1111222233334444-555-0-w480.webp"
    );
  } finally {
    fs.rmSync(tmpBuildDir, { recursive: true, force: true });
  }

  // 2. Card photos match cached local thumbs even from legacy unversioned cache, first two are eager, third is lazy
  window.history.pushState({}, "", "/");
  window.__LOCAL_THUMBS__ = {
    "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000001/image?v=101&w=480":
      "/catalog-img/products/676911110000000000000001-101-0-w480.webp",
    "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000002/image?v=102&w=480":
      "/catalog-img/products/676911110000000000000002-102-0-w480.webp",
    "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000003/image?v=103&w=480":
      "/catalog-img/products/676911110000000000000003-103-0-w480.webp",
  };
  const legacyCachedList = [
    {
      _id: "676911110000000000000001",
      name: "Card One Kurta",
      category: "Kurta",
      price: 999,
      inStock: true,
      size: ["M"],
      img: "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000001/image",
    },
    {
      _id: "676911110000000000000002",
      name: "Card Two Kurta",
      category: "Kurta",
      price: 1099,
      inStock: true,
      size: ["L"],
      img: "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000002/image?v=102",
    },
    {
      _id: "676911110000000000000003",
      name: "Card Three Kurta",
      category: "Kurta",
      price: 1199,
      inStock: true,
      size: ["XL"],
      img: "https://indian-garment-5dyf.onrender.com/api/products/676911110000000000000003/image?v=103",
    },
  ];
  localStorage.setItem("ig_products_cache_v2", JSON.stringify(legacyCachedList));
  const thumbSpy = jest.spyOn(authApi, "get").mockResolvedValue({ data: legacyCachedList });

  try {
    const { unmount } = render(<App />);
    const img1 = await screen.findByAltText("Card One Kurta — Kurta");
    const img2 = screen.getByAltText("Card Two Kurta — Kurta");
    const img3 = screen.getByAltText("Card Three Kurta — Kurta");
    expect(img1).toHaveAttribute("src", "/catalog-img/products/676911110000000000000001-101-0-w480.webp");
    expect(img1).toHaveAttribute("loading", "eager");
    expect(img2).toHaveAttribute("src", "/catalog-img/products/676911110000000000000002-102-0-w480.webp");
    expect(img2).toHaveAttribute("loading", "eager");
    expect(img3).toHaveAttribute("src", "/catalog-img/products/676911110000000000000003-103-0-w480.webp");
    expect(img3).toHaveAttribute("loading", "lazy");
    unmount();
  } finally {
    thumbSpy.mockRestore();
    delete window.__LOCAL_THUMBS__;
    localStorage.removeItem("ig_products_cache_v2");
  }

  // 3. Runtime SmartProductImg shows loading state and auto-retries Render API images on cold-start errors
  window.history.pushState({}, "", "/");
  const coldStartProduct = {
    _id: "6769bbbb1111222233334444",
    name: "Cold Start Kurta",
    category: "Kurta",
    price: 1299,
    inStock: true,
    size: ["L"],
    img: "https://indian-garment-5dyf.onrender.com/api/products/6769bbbb1111222233334444/image?v=777",
  };
  window.__CATALOG_SNAPSHOT__ = [coldStartProduct];
  delete window.__LOCAL_THUMBS__;
  const getSpy = jest.spyOn(authApi, "get").mockResolvedValue({ data: [coldStartProduct] });

  try {
    render(<App />);
    const imgEl = await screen.findByAltText("Cold Start Kurta — Kurta");
    expect(screen.getByText(/Loading photo\.\.\./i)).toBeInTheDocument();

    jest.useFakeTimers();
    fireEvent.error(imgEl);
    expect(screen.getByText(/Waking server, loading\.\.\./i)).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(1600);
    });
    expect(imgEl.getAttribute("src")).toContain("_r=1");

    fireEvent.load(imgEl);
    expect(screen.queryByText(/Waking server, loading\.\.\./i)).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
    getSpy.mockRestore();
    delete window.__CATALOG_SNAPSHOT__;
    localStorage.removeItem("ig_products_cache_v2");
  }
});
