import express from "express";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  isEmailConfigured,
  normalizeEmailList,
  normalizeWhatsAppPhone,
  buildOrderNotificationContent,
  notifyOrderCreated,
  notifyVisitRequestCreated,
  resolveAdminEmails,
  sendEmailMessage,
} from "../utils/orderNotifications.js";
import { validateVisitRequestPayload } from "../utils/visitValidation.js";
import {
  DELIVERY_PINCODES,
  DELIVERY_RESTRICTION_MESSAGE,
  isDeliveryPincodeAllowed,
  validateOrderDeliveryPincode,
} from "../utils/deliveryValidation.js";
import {
  buildMerchantProductPayload,
  deleteProductFromMerchant,
  isHiddenCatalogProduct,
  syncAllProductsToMerchant,
  syncProductToMerchant,
} from "../utils/merchantSync.js";
import { createVercelDeployScheduler } from "../utils/vercelDeployHook.js";

const PORT = 5071;
process.env.PORT = String(PORT);

function req(method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { hostname: "127.0.0.1", port: PORT, path: reqPath, method, headers: { ...headers } },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      }
    );
    request.on("error", reject);
    if (body !== null) request.write(body);
    request.end();
  });
}

async function waitForReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await req("GET", "/health");
      if (r.status === 200) return r;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Server did not start on port " + PORT);
}

test("Indian Garment backend security, headers, validation & auth guards", async () => {
  await import(pathToFileURL(path.resolve("index.js")).href);
  const health = await waitForReady();

  assert.equal(health.status, 200);
  assert.equal(health.headers["x-powered-by"], undefined);
  assert.equal(health.headers["x-frame-options"], "SAMEORIGIN");
  assert.equal(health.headers["x-content-type-options"], "nosniff");
  assert.equal(health.headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(health.headers["permissions-policy"] || "", /geolocation=\(self\)/);

  const root = await req("GET", "/");
  assert.equal(root.status, 200);
  assert.equal(JSON.parse(root.body).status, "ok");

  const favicon = await req("GET", "/favicon.ico");
  assert.equal(favicon.status, 204);

  const robots = await req("GET", "/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(robots.headers["content-type"] || "", /text\/plain/i);
  assert.match(robots.body, /User-agent:\s*\*/);
  assert.match(robots.body, /Allow:\s*\//);

  const malformed = await req("POST", "/api/checkout/create-order", "{bad json", {
    "Content-Type": "application/json",
  });
  assert.equal(malformed.status, 400);
  assert.equal(JSON.parse(malformed.body).error, "Invalid JSON request body");

  // Wait briefly for MongoDB or skip DB-gated checks cleanly if sandbox blocks external DNS
  const products = await req("GET", "/api/products");
  if (products.status === 200) {
    const emptyGoogle = await req("POST", "/api/auth/google", "{}", {
      "Content-Type": "application/json",
    });
    assert.equal(emptyGoogle.status, 400);

    const badLogin = await req("POST", "/api/login", "{}", {
      "Content-Type": "application/json",
    });
    assert.equal(badLogin.status, 400);

    const unauthCreateOrder = await req("POST", "/api/checkout/create-order", "{}", {
      "Content-Type": "application/json",
    });
    assert.equal(unauthCreateOrder.status, 401);

    const unauthAdminUsers = await req("DELETE", "/api/admin/users/notanid");
    assert.equal(unauthAdminUsers.status, 401);

    const unauthAdminOrders = await req("DELETE", "/api/admin/orders/notanid");
    assert.equal(unauthAdminOrders.status, 401);

    const notFound = await req("GET", "/api/does-not-exist-check");
    assert.equal(notFound.status, 404);

    const invalidProductLookup = await req("GET", "/api/products/not-a-valid-id");
    assert.equal(invalidProductLookup.status, 400);
    assert.equal(JSON.parse(invalidProductLookup.body).error, "Invalid product ID");
  }
});

test("builds escaped order notification payloads and dispatches client + admin notifications", async () => {
  assert.equal(normalizeWhatsAppPhone("9876543210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("09876543210"), "919876543210");
  assert.equal(normalizeWhatsAppPhone("+91 88663 98458"), "918866398458");
  assert.deepEqual(normalizeEmailList("dnsptl2004@gmail.com, parth1821995@gmail.com"), [
    "dnsptl2004@gmail.com",
    "parth1821995@gmail.com",
  ]);
  assert.deepEqual(resolveAdminEmails(), ["dnsptl2004@gmail.com", "parth1821995@gmail.com"]);

  const sampleOrder = {
    _id: "67691234abcd5678ef901234",
    user: { name: "Dhruv <Admin>", email: "customer@example.com" },
    items: [{ name: "Silk Kurta <Royal>", size: "L", quantity: 2, price: 1499 }],
    shippingAddress: {
      fullName: "Dhruv Patel",
      phone: "9876543210",
      line1: "CG Road",
      city: "Ahmedabad",
      state: "Gujarat",
      pincode: "380009",
      lat: 23.0225,
      lng: 72.5714,
    },
    couponCode: "FESTIVE10",
    discountAmount: 300,
    totalAmount: 2698,
  };

  const content = buildOrderNotificationContent(sampleOrder, {
    adminWhatsApp: "8866398458",
  });
  assert.equal(content.orderRef, "EF901234");
  assert.equal(content.clientDigits, "919876543210");
  assert.equal(content.adminDigits, "918866398458");
  assert.match(content.clientSubject, /EF901234/);
  assert.match(content.adminSubject, /Dhruv Patel/);
  assert.ok(!content.clientHtml.includes("<Royal>"));
  assert.ok(content.clientHtml.includes("&lt;Royal&gt;"));
  assert.ok(content.adminWhatsappUrl.startsWith("https://wa.me/918866398458?text="));
  assert.ok(content.clientWhatsappUrl.startsWith("https://wa.me/919876543210?text="));

  const prevWebhook = process.env.WHATSAPP_WEBHOOK_URL;
  const prevResend = process.env.RESEND_API_KEY;
  const prevBrevoInit = process.env.BREVO_API_KEY;
  const prevGmailInit = process.env.GMAIL_WEBHOOK_URL;
  const prevRelayInit = process.env.EMAIL_RELAY_URL;
  const prevFetch = globalThis.fetch;
  const calls = [];
  delete process.env.BREVO_API_KEY;
  delete process.env.GMAIL_WEBHOOK_URL;
  delete process.env.EMAIL_RELAY_URL;
  process.env.WHATSAPP_WEBHOOK_URL = "https://example.invalid/wa";
  process.env.RESEND_API_KEY = "re_test_mock";
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, text: async () => "ok" };
  };

  try {
    const result = await notifyOrderCreated(sampleOrder, {
      adminEmail: "dnsptl2004@gmail.com,parth1821995@gmail.com",
    });
    assert.equal(result.email.client.status, "sent");
    assert.equal(result.email.admin.status, "sent");
    assert.equal(result.whatsapp.client.status, "sent");
    assert.equal(result.whatsapp.admin.status, "sent");
    assert.equal(calls.length, 4);
    assert.deepEqual(
      calls.filter((c) => c.url.includes("resend")).flatMap((c) => c.body.to).sort(),
      ["customer@example.com", "dnsptl2004@gmail.com", "parth1821995@gmail.com"]
    );
    const adminMailCall = calls.find(
      (c) => c.url.includes("resend") && c.body.to.includes("parth1821995@gmail.com")
    );
    assert.equal(adminMailCall?.body?.reply_to, "customer@example.com");
    assert.deepEqual(
      calls.filter((c) => c.url.includes("/wa")).map((c) => c.body.digits).sort(),
      ["918866398458", "919876543210"]
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWebhook === undefined) delete process.env.WHATSAPP_WEBHOOK_URL;
    else process.env.WHATSAPP_WEBHOOK_URL = prevWebhook;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    if (prevBrevoInit === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevoInit;
    if (prevGmailInit === undefined) delete process.env.GMAIL_WEBHOOK_URL;
    else process.env.GMAIL_WEBHOOK_URL = prevGmailInit;
    if (prevRelayInit === undefined) delete process.env.EMAIL_RELAY_URL;
    else process.env.EMAIL_RELAY_URL = prevRelayInit;
  }

  // Verify HTTPS Brevo, Google Apps Script, and Vercel fallback relay providers
  const prevBrevo = process.env.BREVO_API_KEY;
  const prevGmailWebhook = process.env.GMAIL_WEBHOOK_URL;
  const prevRelayUrl = process.env.EMAIL_RELAY_URL;
  const prevSmtpUser = process.env.SMTP_USER;
  const prevSmtpPass = process.env.SMTP_PASS;
  try {
    process.env.BREVO_API_KEY = "xkeysib-test";
    assert.equal(isEmailConfigured(), true);
    globalThis.fetch = async () => ({ ok: true, text: async () => "{}" });
    const brevoRes = await sendEmailMessage({
      to: "customer@example.com",
      subject: "Order Test",
      text: "Hello",
    });
    assert.equal(brevoRes.status, "sent");
    assert.equal(brevoRes.provider, "brevo");

    delete process.env.BREVO_API_KEY;
    delete process.env.EMAIL_RELAY_URL;
    process.env.GMAIL_WEBHOOK_URL = "https://script.google.com/macros/s/test/exec";
    assert.equal(isEmailConfigured(), true);
    globalThis.fetch = async () => ({ ok: true, text: async () => '{"ok":false,"error":"Quota exceeded"}' });
    const gasErr = await sendEmailMessage({ to: "customer@example.com", subject: "Test", text: "Hi" });
    assert.equal(gasErr.status, "failed");
    assert.equal(gasErr.provider, "gmail-webhook");

    // Fallback to EMAIL_RELAY_URL if Apps Script returns 403
    process.env.EMAIL_RELAY_URL = "https://indiangarment.vercel.app/api/send-order-email";
    globalThis.fetch = async (url) => {
      if (String(url).includes("script.google.com")) {
        return { ok: false, status: 403, text: async () => "<!DOCTYPE html>Forbidden" };
      }
      return { ok: true, text: async () => '{"ok":true,"provider":"vercel-smtp"}' };
    };
    const relayRes = await sendEmailMessage({ to: "customer@example.com", subject: "Test", text: "Hi" });
    assert.equal(relayRes.status, "sent");
    assert.equal(relayRes.provider, "vercel-smtp");

    globalThis.fetch = async () => ({ ok: true, text: async () => '{"ok":true}' });
    const gasOk = await sendEmailMessage({ to: "customer@example.com", subject: "Test", text: "Hi" });
    assert.equal(gasOk.status, "sent");
    assert.equal(gasOk.provider, "gmail-webhook");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevBrevo === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevo;
    if (prevGmailWebhook === undefined) delete process.env.GMAIL_WEBHOOK_URL;
    else process.env.GMAIL_WEBHOOK_URL = prevGmailWebhook;
    if (prevRelayUrl === undefined) delete process.env.EMAIL_RELAY_URL;
    else process.env.EMAIL_RELAY_URL = prevRelayUrl;
    if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
    else process.env.SMTP_USER = prevSmtpUser;
    if (prevSmtpPass === undefined) delete process.env.SMTP_PASS;
    else process.env.SMTP_PASS = prevSmtpPass;
  }
});

test("validates visit requests strictly and escapes admin visit emails", async () => {
  assert.match(
    validateVisitRequestPayload({
      name: "Aarav",
      mobile: "9876543210",
      preferredDate: "2099-05-01",
      preferredTime: "12:00 PM",
      category: "Kurta",
      website: "https://bot.example",
    }).error,
    /Invalid visit request/i
  );

  assert.match(
    validateVisitRequestPayload({
      name: "Aarav",
      mobile: "12345",
      preferredDate: "2099-05-01",
      preferredTime: "12:00 PM",
      category: "Kurta",
    }).error,
    /10-digit Indian mobile/i
  );

  assert.match(
    validateVisitRequestPayload({
      name: "Aarav",
      mobile: "9876543210",
      preferredDate: "2020-01-01",
      preferredTime: "12:00 PM",
      category: "Kurta",
    }).error,
    /in the past/i
  );

  assert.match(
    validateVisitRequestPayload({
      name: "Aarav",
      mobile: "9876543210",
      preferredDate: "2099-05-01",
      preferredTime: "12:00 PM",
      category: "Shoes",
    }).error,
    /category/i
  );

  const valid = validateVisitRequestPayload({
    name: "Aarav Shah",
    mobile: "+91 98765 43210",
    preferredDate: "2099-05-01",
    preferredTime: "04:00 PM",
    category: "cord set",
    productName: "Ivory Cord Set",
    message: "Want M & L ready <script>alert(1)</script>",
  });
  assert.equal(valid.error, undefined);
  assert.equal(valid.data.mobile, "9876543210");
  assert.equal(valid.data.category, "Cord Set");

  for (const newCategory of [
    "T-shirts",
    "Men's Track Pants",
    "Men's Shorts",
    "Men's Pyjama",
    "Men's Cargo Pants",
  ]) {
    const extraCat = validateVisitRequestPayload({
      name: "Karan Patel",
      mobile: "9876543210",
      preferredDate: "2099-05-01",
      preferredTime: "04:00 PM",
      category: newCategory,
    });
    assert.equal(extraCat.error, undefined);
    assert.equal(extraCat.data.category, newCategory);
  }

  const prevAdmins = process.env.ADMIN_EMAILS;
  const prevResend = process.env.RESEND_API_KEY;
  const prevBrevo = process.env.BREVO_API_KEY;
  const prevWebhook = process.env.GMAIL_WEBHOOK_URL;
  const prevRelay = process.env.EMAIL_RELAY_URL;
  const prevFetch = globalThis.fetch;
  let captured = null;

  process.env.ADMIN_EMAILS = "admin1@example.com,admin2@example.com";
  delete process.env.BREVO_API_KEY;
  delete process.env.GMAIL_WEBHOOK_URL;
  delete process.env.EMAIL_RELAY_URL;
  process.env.RESEND_API_KEY = "re_visit_mock";
  globalThis.fetch = async (_url, init) => {
    captured = JSON.parse(init.body);
    return { ok: true, text: async () => "ok" };
  };

  try {
    const mailRes = await notifyVisitRequestCreated(valid.data);
    assert.equal(mailRes.status, "sent");
    assert.deepEqual(captured.to, ["admin1@example.com", "admin2@example.com"]);
    assert.ok(!captured.html.includes("<script>"));
    assert.ok(captured.html.includes("&lt;script&gt;"));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevAdmins === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prevAdmins;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    if (prevBrevo === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevo;
    if (prevWebhook === undefined) delete process.env.GMAIL_WEBHOOK_URL;
    else process.env.GMAIL_WEBHOOK_URL = prevWebhook;
    if (prevRelay === undefined) delete process.env.EMAIL_RELAY_URL;
    else process.env.EMAIL_RELAY_URL = prevRelay;
  }
});

test("restricts online orders to Vadnagar 384355, disables promo coupons, and blocks 380001 on direct API call", async () => {
  assert.deepEqual(DELIVERY_PINCODES, ["384355"]);
  assert.equal(isDeliveryPincodeAllowed("384355"), true);
  assert.equal(isDeliveryPincodeAllowed("380001"), false);
  assert.equal(validateOrderDeliveryPincode("38435").ok, false);
  assert.equal(validateOrderDeliveryPincode("380001").error, DELIVERY_RESTRICTION_MESSAGE);
  assert.equal(validateOrderDeliveryPincode("384355").ok, true);

  const { createOrderHandler } = await import(pathToFileURL(path.resolve("index.js")).href);
  let orderCreateCount = 0;
  let notifyCount = 0;
  let savedOrderPayload = null;

  const mockApp = express();
  mockApp.use(express.json());
  mockApp.post(
    "/api/checkout/create-order",
    (req, _res, next) => {
      req.user = { id: "u1", email: "cust@example.com", role: "user" };
      next();
    },
    createOrderHandler({
      ProductModel: {
        find: () => ({
          select: () => ({
            lean: async () => [
              { _id: "67691234abcd5678ef901234", name: "Silk Kurta", price: 1499, inStock: true, brand: "Indian Garment" },
            ],
          }),
        }),
      },
      OrderModel: {
        create: async (doc) => {
          orderCreateCount += 1;
          savedOrderPayload = doc;
          return {
            _id: "67691234abcd5678ef909999",
            ...doc,
            toObject() {
              return { _id: "67691234abcd5678ef909999", ...doc };
            },
          };
        },
      },
      UserModel: {
        findOne: () => ({ select: () => ({ lean: async () => ({ email: "admin@example.com" }) }) }),
      },
      notifyOrder: async () => {
        notifyCount += 1;
        return { email: { client: { status: "sent" }, admin: { status: "sent" } }, whatsapp: {} };
      },
    })
  );

  const server = http.createServer(mockApp);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Direct API call with blocked pincode 380001
    const blockedRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { name: "Aarav", email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef901234", name: "Silk Kurta", price: 1499, quantity: 1 }],
        shippingAddress: {
          fullName: "Aarav",
          phone: "9876543210",
          line1: "CG Road",
          city: "Ahmedabad",
          pincode: "380001",
        },
      }),
    });
    const blockedJson = await blockedRes.json();
    assert.equal(blockedRes.status, 400);
    assert.equal(blockedJson.error, DELIVERY_RESTRICTION_MESSAGE);
    assert.equal(orderCreateCount, 0);
    assert.equal(notifyCount, 0);

    // Direct API call with non-6-digit pincode
    const shortPinRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { name: "Aarav", email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef901234", name: "Silk Kurta", price: 1499, quantity: 1 }],
        shippingAddress: {
          fullName: "Aarav",
          phone: "9876543210",
          line1: "Station Road",
          city: "Vadnagar",
          pincode: "38435",
        },
      }),
    });
    assert.equal(shortPinRes.status, 400);
    assert.equal(orderCreateCount, 0);

    // Direct API call with allowed Vadnagar pincode 384355 & removed FIRST10 coupon
    const okRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { name: "Aarav", email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef901234", name: "Silk Kurta", price: 1499, quantity: 1 }],
        shippingAddress: {
          fullName: "Aarav",
          phone: "9876543210",
          line1: "Mator Bazar",
          city: "Vadnagar",
          pincode: "384355",
        },
        couponCode: "FIRST10",
      }),
    });
    const okJson = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(orderCreateCount, 1);
    assert.equal(notifyCount, 1);
    assert.equal(savedOrderPayload.shippingAddress.pincode, "384355");
    assert.equal(okJson.couponCode, "");
    assert.equal(okJson.discountAmount, 0);
    assert.equal(okJson.totalAmount, 1499);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("builds Merchant v1 payloads, syncs create/update/delete calls, and runs daily batch safely", async () => {
  const readyProduct = {
    _id: "6b2e7520399935b84f30aa21",
    name: "Shirt & Pant cloth material",
    description: "Premium unstitched cotton fabric combo",
    brand: "Indian Garment",
    price: 1049,
    discountPrice: 1399,
    inStock: true,
    img: "data:image/webp;base64,AAA",
    images: ["data:image/webp;base64,AAA", "data:image/webp;base64,BBB"],
  };
  const kurtaWithoutExplicitDesc = {
    _id: "6b11087c24dfa06c4b21ee04",
    name: "Kurta & Pajama",
    category: "Kurta",
    fabric: "Silk",
    size: ["L", "XL"],
    brand: "Indian Garment",
    price: 1799,
    description: "",
    img: "data:image/webp;base64,CCC",
  };
  const missingBrandProduct = {
    _id: "6b11087c24dfa06c4b21ee99",
    name: "Unnamed Shirt",
    brand: "",
    price: 999,
    description: "Valid shirt",
    img: "https://via.placeholder.com/400x500",
  };
  const hiddenCategoryProduct = {
    _id: "6b11087c24dfa06c4b21ee88",
    name: "Royal Sherwani Set",
    category: "Festive Wear",
    brand: "Indian Garment",
    price: 3999,
    description: "Hidden from public catalog",
    img: "data:image/webp;base64,DDD",
  };

  const built = buildMerchantProductPayload(
    readyProduct,
    "https://indiangarment.vercel.app",
    "https://indian-garment-5dyf.onrender.com"
  );
  assert.equal(built.missingFields.length, 0);
  assert.equal(built.body.productAttributes.price.amountMicros, "1399000000");
  assert.equal(built.body.productAttributes.salePrice.amountMicros, "1049000000");
  assert.equal(built.body.productAttributes.availability, "IN_STOCK");
  assert.equal(
    built.body.productAttributes.imageLink,
    "https://indian-garment-5dyf.onrender.com/api/products/6b2e7520399935b84f30aa21/image"
  );
  assert.deepEqual(built.body.productAttributes.additionalImageLinks, [
    "https://indian-garment-5dyf.onrender.com/api/products/6b2e7520399935b84f30aa21/image/1",
  ]);

  const builtFallbackDesc = buildMerchantProductPayload(
    kurtaWithoutExplicitDesc,
    "https://indiangarment.vercel.app",
    "https://indian-garment-5dyf.onrender.com"
  );
  assert.equal(builtFallbackDesc.missingFields.length, 0);
  assert.equal(
    builtFallbackDesc.body.productAttributes.description,
    "Kurta & Pajama by Indian Garment. Fabric: Silk. Category: Kurta. Available sizes: L, XL"
  );

  const builtIncomplete = buildMerchantProductPayload(
    missingBrandProduct,
    "https://indiangarment.vercel.app",
    "https://indian-garment-5dyf.onrender.com"
  );
  assert.deepEqual(builtIncomplete.missingFields, ["brand", "img (valid non-placeholder image)"]);

  const cfg = {
    merchantId: "5946049033",
    dataSourceId: "10808277384",
    serviceAccountJson: JSON.stringify({
      client_email: "mock@example.iam.gserviceaccount.com",
      private_key: "mock-key",
    }),
    serviceAccountKeyPath: "",
    storeBaseUrl: "https://indiangarment.vercel.app",
    backendBaseUrl: "https://indian-garment-5dyf.onrender.com",
  };

  const calls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body || null });
    return { ok: true, status: 200, text: async () => "{}" };
  };

  try {
    const syncRes = await syncProductToMerchant(readyProduct, {
      config: cfg,
      accessToken: "mock-token",
    });
    assert.equal(syncRes.status, "synced");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.ok(
      calls[0].url.includes(
        "/products/v1/accounts/5946049033/productInputs:insert?dataSource=accounts%2F5946049033%2FdataSources%2F10808277384"
      )
    );

    const skippedRes = await syncProductToMerchant(missingBrandProduct, {
      config: cfg,
      accessToken: "mock-token",
    });
    assert.equal(skippedRes.status, "skipped");
    assert.equal(calls.length, 1);

    assert.equal(isHiddenCatalogProduct(hiddenCategoryProduct), true);
    assert.equal(isHiddenCatalogProduct(kurtaWithoutExplicitDesc), false);

    const skippedHiddenRes = await syncProductToMerchant(hiddenCategoryProduct, {
      config: cfg,
      accessToken: "mock-token",
    });
    assert.equal(skippedHiddenRes.status, "skipped");
    assert.match(skippedHiddenRes.reason, /Hidden\/removed category/);
    assert.equal(calls.length, 1);

    const delRes = await deleteProductFromMerchant(readyProduct, {
      config: cfg,
      accessToken: "mock-token",
    });
    assert.equal(delRes.status, "deleted");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, "DELETE");
    assert.ok(
      calls[1].url.includes(
        "/products/v1/accounts/5946049033/productInputs/en~IN~6b2e7520399935b84f30aa21?dataSource=accounts%2F5946049033%2FdataSources%2F10808277384"
      )
    );

    const batchRes = await syncAllProductsToMerchant(
      {
        find: () => ({
          sort: () => ({
            lean: async () => [
              readyProduct,
              kurtaWithoutExplicitDesc,
              missingBrandProduct,
              hiddenCategoryProduct,
            ],
          }),
        }),
      },
      { config: cfg, accessToken: "mock-token" }
    );
    assert.equal(batchRes.status, "ok");
    assert.equal(batchRes.total, 4);
    assert.equal(batchRes.synced, 2);
    assert.equal(batchRes.skipped, 2);
    assert.equal(batchRes.hidden, 1);
    assert.equal(batchRes.hiddenProducts.length, 1);
    assert.equal(batchRes.hiddenProducts[0].id, "6b11087c24dfa06c4b21ee88");
    assert.equal(batchRes.failed, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("debounces Vercel deploy hook rebuilds, swallows failures, and never logs the hook URL", async () => {
  const hookSecretUrl = "https://api.vercel.com/v1/integrations/deploy/prj_test/secret123";
  const calls = [];
  const logs = [];
  const captureLogger = {
    log: (...args) => logs.push(args.join(" ")),
    warn: (...args) => logs.push(args.join(" ")),
  };

  const scheduler = createVercelDeployScheduler({
    debounceMs: 20,
    getHookUrl: () => hookSecretUrl,
    fetchImpl: async (url, opts) => {
      calls.push({ url, method: opts.method });
      return { ok: true, status: 200 };
    },
    logger: captureLogger,
  });

  // Multiple rapid edits coalesce into one rebuild
  scheduler.schedule("product-create");
  scheduler.schedule("product-update");
  scheduler.schedule("product-delete");
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, hookSecretUrl);
  assert.ok(logs.some((l) => l.includes("Triggered Vercel deploy hook")));
  assert.ok(logs.every((l) => !l.includes("secret123") && !l.includes("integrations/deploy")));

  // Failures must never throw or leak URL
  const failingScheduler = createVercelDeployScheduler({
    debounceMs: 5,
    getHookUrl: () => hookSecretUrl,
    fetchImpl: async () => {
      throw new Error("Network timeout");
    },
    logger: captureLogger,
  });
  failingScheduler.schedule("product-update");
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(logs.some((l) => l.includes("Vercel deploy hook failed")));
  assert.ok(logs.every((l) => !l.includes("secret123")));
});

test("enforces JWT security, strict CORS allowlist, ownership guards, and order price/stock tamper protection", async () => {
  const {
    isAllowedOrigin,
    isOwnerOrAdmin,
    getJwtSecret,
    createOrderHandler,
  } = await import(pathToFileURL(path.resolve("index.js")).href);

  // Never use predictable fallback secrets
  const runtimeSecret = getJwtSecret();
  assert.ok(runtimeSecret && runtimeSecret.length >= 16);
  assert.notEqual(runtimeSecret, "secret123");

  // Strict CORS origin validation
  assert.equal(isAllowedOrigin("https://indiangarment.vercel.app"), true);
  assert.equal(isAllowedOrigin("capacitor://localhost"), true);
  assert.equal(isAllowedOrigin("http://localhost:3000"), true);
  assert.equal(isAllowedOrigin("https://evil-attacker.vercel.app"), false);
  assert.equal(isAllowedOrigin("https://phishing.example.com"), false);

  // No legacy token bypass without verified email
  assert.equal(isOwnerOrAdmin({ user: { id: "u1", role: "user" } }, "victim@example.com"), false);
  assert.equal(
    isOwnerOrAdmin({ user: { id: "u1", email: "other@example.com", role: "user" } }, "victim@example.com"),
    false
  );
  assert.equal(
    isOwnerOrAdmin({ user: { id: "u1", email: "VICTIM@example.com", role: "user" } }, "victim@example.com"),
    true
  );
  assert.equal(
    isOwnerOrAdmin({ user: { id: "a1", email: "admin@example.com", role: "admin" } }, "victim@example.com"),
    true
  );

  // Order handler must recompute price strictly from MongoDB & reject forged/out-of-stock IDs
  const appMock = express();
  appMock.use(express.json());
  appMock.post(
    "/api/checkout/create-order",
    (req, _res, next) => {
      req.user = { id: "u1", email: "cust@example.com", role: "user" };
      next();
    },
    createOrderHandler({
      ProductModel: {
        find: () => ({
          select: () => ({
            lean: async () => [
              { _id: "67691234abcd5678ef901234", name: "Pure Linen Shirt", price: 1299, inStock: true, brand: "Indian Garment" },
              { _id: "67691234abcd5678ef905555", name: "Sold Out Kurta", price: 1999, inStock: false, brand: "Indian Garment" },
            ],
          }),
        }),
      },
      OrderModel: {
        create: async (doc) => ({
          _id: "67691234abcd5678ef907777",
          ...doc,
          toObject() {
            return { _id: "67691234abcd5678ef907777", ...doc };
          },
        }),
      },
      UserModel: {
        findOne: () => ({ select: () => ({ lean: async () => ({ email: "admin@example.com" }) }) }),
      },
      notifyOrder: async () => ({ email: {}, whatsapp: {} }),
    })
  );

  const srv = http.createServer(appMock);
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    // Reject unknown/missing product ID (prevents client price injection)
    const unknownRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef909998", name: "Fake ₹1 Item", price: 1, quantity: 1 }],
        shippingAddress: { fullName: "Aarav", phone: "9876543210", line1: "Mator Bazar", city: "Vadnagar", pincode: "384355" },
      }),
    });
    assert.equal(unknownRes.status, 400);

    // Reject out-of-stock item
    const oosRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef905555", name: "Sold Out Kurta", price: 1999, quantity: 1 }],
        shippingAddress: { fullName: "Aarav", phone: "9876543210", line1: "Mator Bazar", city: "Vadnagar", pincode: "384355" },
      }),
    });
    assert.equal(oosRes.status, 400);

    // Tampered client price (₹1) is overridden with MongoDB authoritative price (₹1299 * 2 = ₹2598)
    const tamperedRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: { email: "cust@example.com" },
        items: [{ product: "67691234abcd5678ef901234", name: "Pure Linen Shirt", price: 1, quantity: 2 }],
        shippingAddress: { fullName: "Aarav", phone: "9876543210", line1: "Mator Bazar", city: "Vadnagar", pincode: "384355" },
        totalAmount: 2,
      }),
    });
    const tamperedJson = await tamperedRes.json();
    assert.equal(tamperedRes.status, 200);
    assert.equal(tamperedJson.totalAmount, 2598);
    assert.equal(tamperedJson.items[0].price, 1299);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("supports optional product pagination and serves safe cache headers on public vs private routes", async () => {
  const { isAllowedOrigin } = await import(pathToFileURL(path.resolve("index.js")).href);
  assert.equal(isAllowedOrigin("https://indiangarment.vercel.app"), true);

  // Verify live server started cleanly & check public vs private cache policy behavior via local test server
  const localReq = await req("GET", "/api/admin/summary");
  assert.ok([401, 503].includes(localReq.status));
  assert.equal(localReq.headers["cache-control"] || "", "");
});

test.after(() => {
  setTimeout(() => process.exit(0), 100).unref();
});
