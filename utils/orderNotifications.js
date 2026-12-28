import nodemailer from "nodemailer";

const DEFAULT_STORE_NAME = "Indian Garment";
const DEFAULT_ADMIN_EMAILS = ["dnsptl2004@gmail.com", "parth1821995@gmail.com"];
const DEFAULT_ADMIN_EMAIL = DEFAULT_ADMIN_EMAILS.join(",");
const DEFAULT_STORE_WHATSAPP = "918866398458";

export function normalizeEmailList(raw) {
  const items = Array.isArray(raw) ? raw : String(raw || "").split(/[,;\n]+/);
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const clean = String(item || "").trim().toLowerCase();
    if (clean && clean.includes("@") && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function resolveAdminEmails(explicitAdminEmail) {
  const primaryList = normalizeEmailList(
    explicitAdminEmail ||
      process.env.ADMIN_EMAIL ||
      process.env.STORE_ADMIN_EMAIL ||
      process.env.SMTP_USER ||
      process.env.EMAIL_USER ||
      process.env.GMAIL_USER ||
      DEFAULT_ADMIN_EMAIL
  );
  if (explicitAdminEmail) return primaryList;
  const extraList = normalizeEmailList(process.env.ADMIN_EMAILS || process.env.SECOND_ADMIN_EMAIL || "");
  const merged = normalizeEmailList([
    ...primaryList,
    ...extraList,
    ...(primaryList.includes("dnsptl2004@gmail.com") ? ["parth1821995@gmail.com"] : []),
  ]);
  return merged.length ? merged : [...DEFAULT_ADMIN_EMAILS];
}

export function normalizeWhatsAppPhone(raw, defaultCountryCode = "91") {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  return digits;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildOrderMapUrl(addr = {}) {
  if (!addr || typeof addr !== "object") return "";
  if (typeof addr.mapUrl === "string" && /^https?:\/\//i.test(addr.mapUrl.trim())) {
    return addr.mapUrl.trim();
  }
  const lat = Number(addr.lat);
  const lng = Number(addr.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }
  const q = [addr.line1, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ");
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : "";
}

function formatInr(amount) {
  return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
}

export function buildOrderNotificationContent(order = {}, config = {}) {
  const storeName = config.storeName || process.env.STORE_NAME || DEFAULT_STORE_NAME;
  const adminDigits = normalizeWhatsAppPhone(
    config.adminWhatsApp ||
      process.env.ADMIN_WHATSAPP_NUMBER ||
      process.env.STORE_WHATSAPP_NUMBER ||
      DEFAULT_STORE_WHATSAPP
  );
  const shipping = order.shippingAddress || {};
  const clientDigits = normalizeWhatsAppPhone(shipping.phone || "");
  const clientEmail = String(order.user?.email || "").trim().toLowerCase();
  const customerName = String(shipping.fullName || order.user?.name || "Customer").trim();
  const orderIdFull = String(order._id || "");
  const orderRef = orderIdFull ? orderIdFull.slice(-8).toUpperCase() : "NEW";
  const items = Array.isArray(order.items) ? order.items : [];
  const totalAmount = Number(order.totalAmount || 0);
  const discountAmount = Number(order.discountAmount || 0);
  const couponCode = String(order.couponCode || "").trim();
  const mapUrl = buildOrderMapUrl(shipping);

  const addressText = [
    shipping.fullName,
    shipping.line1,
    [shipping.city, shipping.state].filter(Boolean).join(", "),
    shipping.pincode ? `PIN: ${shipping.pincode}` : "",
    shipping.phone ? `Phone: ${shipping.phone}` : "",
  ]
    .filter(Boolean)
    .join(", ");

  const itemLinesText = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || item.count || 1));
      const size = item.size || item.edition || "Standard";
      const lineTotal = Number(item.price || 0) * qty;
      return `• ${item.name || "Garment"} (Size: ${size} × ${qty}) — ${formatInr(lineTotal)}`;
    })
    .join("\n");

  const itemRowsHtml = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || item.count || 1));
      const size = escapeHtml(item.size || item.edition || "Standard");
      const name = escapeHtml(item.name || "Garment");
      const lineTotal = formatInr(Number(item.price || 0) * qty);
      return `<tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e7e5e4;">${name}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e7e5e4;">${size}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e7e5e4;text-align:center;">${qty}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e7e5e4;text-align:right;">${escapeHtml(lineTotal)}</td>
      </tr>`;
    })
    .join("");

  const discountLineText =
    couponCode && discountAmount > 0 ? `Coupon (${couponCode}): -${formatInr(discountAmount)}\n` : "";

  const clientText = [
    `Namaste ${customerName},`,
    `Thank you for shopping with ${storeName}! Your Cash on Delivery (COD) order is confirmed.`,
    ``,
    `Order ID: #${orderRef}${orderIdFull ? ` (${orderIdFull})` : ""}`,
    `Items:`,
    itemLinesText || "• Garment Order",
    ``,
    `${discountLineText}Total Payable (COD): ${formatInr(totalAmount)}`,
    `Delivery Address: ${addressText}`,
    mapUrl ? `Delivery Pin: ${mapUrl}` : "",
    ``,
    `Return Policy: No change-of-mind returns. 2-day size/fit exchange (unused, unwashed, unaltered with tags & bill) or contact within 2 days for damaged/defective/wrong item.`,
    `Support / WhatsApp: +${adminDigits}`,
  ]
    .filter((line) => line !== "")
    .join("\n");

  const adminText = [
    `NEW ORDER ALERT — ${storeName}`,
    `Order ID: #${orderRef}${orderIdFull ? ` (${orderIdFull})` : ""}`,
    `Customer: ${customerName}`,
    clientEmail ? `Email: ${clientEmail}` : "",
    shipping.phone ? `Phone: ${shipping.phone}` : "",
    ``,
    `Items:`,
    itemLinesText || "• Garment Order",
    ``,
    `${discountLineText}Total COD: ${formatInr(totalAmount)}`,
    `Deliver To: ${addressText}`,
    mapUrl ? `Maps Pin: ${mapUrl}` : "",
  ]
    .filter((line) => line !== "")
    .join("\n");

  const clientWhatsAppText = [
    `*${storeName} — Order Confirmed (#${orderRef})*`,
    `Namaste ${customerName}! Your COD order is confirmed.`,
    ``,
    itemLinesText,
    `${discountLineText}*Total Payable (COD):* ${formatInr(totalAmount)}`,
    `*Delivery:* ${addressText}`,
    mapUrl ? `*Location:* ${mapUrl}` : "",
    `Policy: No change-of-mind returns. 2-day size/fit exchange (tags & bill intact).`,
  ]
    .filter(Boolean)
    .join("\n");

  const adminWhatsAppText = [
    `*New Order #${orderRef} — ${storeName}*`,
    `*Customer:* ${customerName}`,
    shipping.phone ? `*Phone:* ${shipping.phone}` : "",
    clientEmail ? `*Email:* ${clientEmail}` : "",
    itemLinesText,
    `${discountLineText}*Total COD:* ${formatInr(totalAmount)}`,
    `*Address:* ${addressText}`,
    mapUrl ? `*Maps:* ${mapUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const safeMapHtml = mapUrl
    ? `<p style="margin:8px 0;"><a href="${escapeHtml(mapUrl)}" style="color:#800020;font-weight:700;">View Delivery Location on Google Maps</a></p>`
    : "";

  const discountRowHtml =
    couponCode && discountAmount > 0
      ? `<p style="margin:4px 0;color:#15803d;"><strong>Coupon (${escapeHtml(couponCode)}):</strong> -${escapeHtml(formatInr(discountAmount))}</p>`
      : "";

  const wrapEmailHtml = (heading, introHtml, extraFooterHtml = "") => `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e7e5e4;border-radius:8px;overflow:hidden;background:#ffffff;color:#171717;">
      <div style="background:#800020;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:20px;letter-spacing:0.4px;">${escapeHtml(storeName)}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">${escapeHtml(heading)}</p>
      </div>
      <div style="padding:20px 24px;">
        ${introHtml}
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
          <thead>
            <tr style="background:#faf9f6;text-align:left;">
              <th style="padding:8px 10px;border-bottom:2px solid #d6d3d1;">Garment</th>
              <th style="padding:8px 10px;border-bottom:2px solid #d6d3d1;">Size</th>
              <th style="padding:8px 10px;border-bottom:2px solid #d6d3d1;text-align:center;">Qty</th>
              <th style="padding:8px 10px;border-bottom:2px solid #d6d3d1;text-align:right;">Price</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
        <div style="background:#faf9f6;border:1px solid #e7e5e4;border-radius:6px;padding:12px 16px;font-size:14px;">
          ${discountRowHtml}
          <p style="margin:4px 0;"><strong>Total Amount (Cash on Delivery):</strong> ${escapeHtml(formatInr(totalAmount))}</p>
          <p style="margin:6px 0 0;"><strong>Delivery Address:</strong> ${escapeHtml(addressText)}</p>
          ${safeMapHtml}
        </div>
        ${extraFooterHtml}
      </div>
    </div>`;

  const clientHtml = wrapEmailHtml(
    `Order Confirmed (#${orderRef})`,
    `<p style="margin:0 0 10px;">Namaste <strong>${escapeHtml(customerName)}</strong>,</p>
     <p style="margin:0;">Thank you for shopping with ${escapeHtml(storeName)}. Your order <strong>#${escapeHtml(orderRef)}</strong> has been confirmed.</p>`,
    `<p style="margin:14px 0 0;font-size:13px;color:#57534e;">Return Policy: No change-of-mind returns. 2-day size/fit exchange (unused, unwashed, unaltered with tags &amp; bill) or contact within 2 days for damaged/defective/wrong items.</p>
     <p style="margin:6px 0 0;font-size:13px;color:#57534e;">Need help? WhatsApp or Call +${escapeHtml(adminDigits)}.</p>`
  );

  const clientWaHref = clientDigits
    ? `https://wa.me/${clientDigits}?text=${encodeURIComponent(`Namaste ${customerName}, regarding your ${storeName} Order #${orderRef}`)}`
    : "";

  const adminHtml = wrapEmailHtml(
    `New Customer Order Alert (#${orderRef})`,
    `<p style="margin:0 0 8px;">A new order <strong>#${escapeHtml(orderRef)}</strong> was placed.</p>
     <p style="margin:0 0 4px;font-size:14px;"><strong>Customer:</strong> ${escapeHtml(customerName)}</p>
     <p style="margin:0 0 4px;font-size:14px;"><strong>Client Gmail / Email:</strong> ${
       clientEmail
         ? `<a href="mailto:${escapeHtml(clientEmail)}" style="color:#800020;font-weight:700;">${escapeHtml(clientEmail)}</a>`
         : "-"
     }</p>
     <p style="margin:0;font-size:14px;"><strong>Client Phone / WhatsApp:</strong> ${escapeHtml(shipping.phone || "-")}${
       clientWaHref
         ? ` — <a href="${escapeHtml(clientWaHref)}" style="color:#15803d;font-weight:700;">Chat on WhatsApp</a>`
         : ""
     }</p>`
  );

  return {
    orderRef,
    clientEmail,
    clientDigits,
    adminDigits,
    clientSubject: `${storeName} Order Confirmed (#${orderRef})`,
    adminSubject: `[New Order #${orderRef}] ${customerName}${clientEmail ? ` (${clientEmail})` : ""} — ${formatInr(totalAmount)}`,
    clientText,
    adminText,
    clientHtml,
    adminHtml,
    clientWhatsAppText,
    adminWhatsAppText,
    adminWhatsappUrl: adminDigits ? `https://wa.me/${adminDigits}?text=${encodeURIComponent(adminWhatsAppText)}` : "",
    clientWhatsappUrl: clientDigits ? `https://wa.me/${clientDigits}?text=${encodeURIComponent(clientWhatsAppText)}` : "",
  };
}

let cachedTransporter = null;
let cachedTransportKey = "";

function resolveSmtpConfig() {
  const user = (process.env.SMTP_USER || process.env.EMAIL_USER || process.env.GMAIL_USER || "").trim();
  const rawPass = (
    process.env.SMTP_PASS ||
    process.env.EMAIL_PASS ||
    process.env.GMAIL_APP_PASSWORD ||
    ""
  ).trim();
  const host = (process.env.SMTP_HOST || (user ? "smtp.gmail.com" : "")).trim();
  // Gmail App Passwords are often copied with spaces every 4 characters
  const pass = host.includes("gmail") ? rawPass.replace(/\s+/g, "") : rawPass;
  const port = Number(process.env.SMTP_PORT || 465);
  return { host, port, user, pass };
}

export function getEmailProviderName() {
  if ((process.env.BREVO_API_KEY || "").trim()) return "brevo";
  if ((process.env.GMAIL_WEBHOOK_URL || "").trim()) return "gmail-webhook";
  if ((process.env.EMAIL_RELAY_URL || "").trim()) return "vercel-relay";
  if ((process.env.RESEND_API_KEY || "").trim()) return "resend";
  const { host, user, pass } = resolveSmtpConfig();
  return host && user && pass ? "smtp" : "none";
}

export function isEmailConfigured() {
  return getEmailProviderName() !== "none";
}

async function sendViaEmailWebhook(url, secret, { to, subject, text, html, replyTo }, providerName) {
  try {
    const headers = { "Content-Type": "application/json" };
    if (secret) headers["x-relay-secret"] = secret;
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        secret: secret || undefined,
        to,
        subject,
        text,
        html,
        replyTo: replyTo || undefined,
      }),
    });
    const rawText = await res.text();
    if (!res.ok) {
      return { status: "failed", provider: providerName, error: rawText.slice(0, 200) || `HTTP ${res.status}` };
    }
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && parsed.ok === false) {
        return {
          status: "failed",
          provider: providerName,
          error: parsed.error || "Webhook returned ok:false",
        };
      }
      return { status: "sent", provider: parsed?.provider || providerName };
    } catch {
      return { status: "sent", provider: providerName };
    }
  } catch (err) {
    return { status: "failed", provider: providerName, error: err.message };
  }
}

function getEmailTransporter(portOverride) {
  const { host, port: configuredPort, user, pass } = resolveSmtpConfig();
  const port = portOverride || configuredPort;

  if (!host || !user || !pass) return null;

  const key = `${host}:${port}:${user}:${pass.length}`;
  if (cachedTransporter && cachedTransportKey === key) return cachedTransporter;

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    family: 4, // Avoid IPv6 hangs on cloud containers (Render/Docker)
    auth: { user, pass },
    connectionTimeout: 3000,
    greetingTimeout: 3000,
    socketTimeout: 5000,
  });
  cachedTransportKey = key;
  return cachedTransporter;
}

export async function sendEmailMessage({ to, subject, text, html, replyTo }) {
  const recipients = normalizeEmailList(to);
  if (!recipients.length) {
    return { status: "skipped", reason: "Missing recipient email" };
  }
  const recipient = recipients.join(", ");

  const cleanReplyTo = String(replyTo || "").trim();
  const { host, port, user } = resolveSmtpConfig();
  const senderEmail = (
    process.env.EMAIL_FROM_ADDRESS ||
    user ||
    resolveAdminEmails()[0] ||
    "dnsptl2004@gmail.com"
  ).trim();
  const fromAddress = (
    process.env.EMAIL_FROM ||
    process.env.SMTP_FROM ||
    user ||
    "Indian Garment <onboarding@resend.dev>"
  ).trim();

  // Option 1 (HTTPS port 443 — never blocked on Render Free Tier): Brevo API
  const brevoKey = (process.env.BREVO_API_KEY || "").trim();
  if (brevoKey) {
    try {
      const brevoPayload = {
        sender: { name: process.env.STORE_NAME || DEFAULT_STORE_NAME, email: senderEmail },
        to: recipients.map((email) => ({ email })),
        subject,
        textContent: text,
        htmlContent: html || undefined,
      };
      if (cleanReplyTo) brevoPayload.replyTo = { email: cleanReplyTo };
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(brevoPayload),
      });
      if (!res.ok) {
        const errBody = await res.text();
        return { status: "failed", provider: "brevo", error: errBody.slice(0, 200) };
      }
      return { status: "sent", provider: "brevo" };
    } catch (err) {
      return { status: "failed", provider: "brevo", error: err.message };
    }
  }

  const emailRelayUrl = (process.env.EMAIL_RELAY_URL || "").trim();
  const emailRelaySecret = (process.env.EMAIL_RELAY_SECRET || process.env.RELAY_SECRET || "").trim();

  // Option 2 (HTTPS port 443): Apps Script / Webhook, falling back to EMAIL_RELAY_URL if unauthorized/unavailable
  const gmailWebhookUrl = (process.env.GMAIL_WEBHOOK_URL || "").trim();
  if (gmailWebhookUrl) {
    const webhookSecret = (process.env.GMAIL_WEBHOOK_SECRET || emailRelaySecret || "").trim();
    const webhookRes = await sendViaEmailWebhook(
      gmailWebhookUrl,
      webhookSecret,
      { to: recipient, subject, text, html, replyTo: cleanReplyTo },
      "gmail-webhook"
    );
    if (webhookRes.status === "sent") return webhookRes;
    if (emailRelayUrl && emailRelayUrl !== gmailWebhookUrl) {
      return sendViaEmailWebhook(
        emailRelayUrl,
        emailRelaySecret,
        { to: recipient, subject, text, html, replyTo: cleanReplyTo },
        "vercel-relay"
      );
    }
    return webhookRes;
  }

  // Option 2b (HTTPS port 443): Vercel SMTP Relay
  if (emailRelayUrl) {
    return sendViaEmailWebhook(
      emailRelayUrl,
      emailRelaySecret,
      { to: recipient, subject, text, html, replyTo: cleanReplyTo },
      "vercel-relay"
    );
  }

  // Option 3 (HTTPS port 443): Resend API
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    try {
      const payload = { from: fromAddress, to: recipients, subject, text, html };
      if (cleanReplyTo) payload.reply_to = cleanReplyTo;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = await res.text();
        return { status: "failed", provider: "resend", error: errBody.slice(0, 200) };
      }
      return { status: "sent", provider: "resend" };
    } catch (err) {
      return { status: "failed", provider: "resend", error: err.message };
    }
  }

  // Option 4: Direct SMTP (works locally & on paid servers; Render free tier blocks ports 465/587)
  const transporter = getEmailTransporter();
  if (!transporter) {
    return {
      status: "skipped",
      reason: "Configure BREVO_API_KEY, GMAIL_WEBHOOK_URL, RESEND_API_KEY, or SMTP_USER/SMTP_PASS",
    };
  }

  const mailOptions = { from: fromAddress, to: recipient, subject, text, html };
  if (cleanReplyTo) mailOptions.replyTo = cleanReplyTo;

  try {
    await transporter.sendMail(mailOptions);
    return { status: "sent", provider: "smtp" };
  } catch (err) {
    if (host.includes("gmail") && port === 465) {
      try {
        const fallbackTransporter = getEmailTransporter(587);
        if (fallbackTransporter) {
          await fallbackTransporter.sendMail(mailOptions);
          return { status: "sent", provider: "smtp-587" };
        }
      } catch (fallbackErr) {
        const msg = String(fallbackErr.message || err.message || "SMTP connection failed");
        const hint = /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH/i.test(msg)
          ? `${msg} (Note: Render free tier blocks outbound SMTP ports 465/587 — set GMAIL_WEBHOOK_URL or BREVO_API_KEY on port 443)`
          : msg;
        return { status: "failed", provider: "smtp", error: hint };
      }
    }
    const msg = String(err.message || "SMTP connection failed");
    const hint = /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH/i.test(msg)
      ? `${msg} (Note: Render free tier blocks outbound SMTP ports 465/587 — set GMAIL_WEBHOOK_URL or BREVO_API_KEY on port 443)`
      : msg;
    return { status: "failed", provider: "smtp", error: hint };
  }
}

export async function sendWhatsAppMessage({ toDigits, text, recipientRole, orderId }) {
  const cleanDigits = normalizeWhatsAppPhone(toDigits);
  if (!cleanDigits) {
    return { status: "skipped", reason: "Missing recipient WhatsApp number" };
  }

  const metaToken = (process.env.WHATSAPP_TOKEN || process.env.META_WHATSAPP_TOKEN || "").trim();
  const metaPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  if (metaToken && metaPhoneId) {
    try {
      const templateName = (process.env.WHATSAPP_TEMPLATE_NAME || "").trim();
      const bodyPayload = templateName
        ? {
            messaging_product: "whatsapp",
            to: cleanDigits,
            type: "template",
            template: {
              name: templateName,
              language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "en" },
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: cleanDigits,
            type: "text",
            text: { preview_url: false, body: text },
          };

      const res = await fetch(`https://graph.facebook.com/v21.0/${metaPhoneId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${metaToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
      });
      if (!res.ok) {
        const errBody = await res.text();
        return { status: "failed", provider: "meta-cloud-api", error: errBody.slice(0, 200) };
      }
      return { status: "sent", provider: "meta-cloud-api" };
    } catch (err) {
      return { status: "failed", provider: "meta-cloud-api", error: err.message };
    }
  }

  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || "").trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const twilioFrom = (process.env.TWILIO_WHATSAPP_FROM || "whatsapp:+14155238886").trim();
  if (twilioSid && twilioToken) {
    try {
      const form = new URLSearchParams({
        From: twilioFrom.startsWith("whatsapp:") ? twilioFrom : `whatsapp:${twilioFrom}`,
        To: `whatsapp:+${cleanDigits}`,
        Body: text,
      });
      const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString("base64");
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${authHeader}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
        }
      );
      if (!res.ok) {
        const errBody = await res.text();
        return { status: "failed", provider: "twilio", error: errBody.slice(0, 200) };
      }
      return { status: "sent", provider: "twilio" };
    } catch (err) {
      return { status: "failed", provider: "twilio", error: err.message };
    }
  }

  const webhookUrl = (process.env.WHATSAPP_WEBHOOK_URL || "").trim();
  if (webhookUrl) {
    try {
      const headers = { "Content-Type": "application/json" };
      const webhookSecret = (process.env.WHATSAPP_WEBHOOK_SECRET || "").trim();
      if (webhookSecret) headers.Authorization = `Bearer ${webhookSecret}`;
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          to: `+${cleanDigits}`,
          digits: cleanDigits,
          recipientRole,
          orderId: String(orderId || ""),
          text,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        return { status: "failed", provider: "webhook", error: errBody.slice(0, 200) };
      }
      return { status: "sent", provider: "webhook" };
    } catch (err) {
      return { status: "failed", provider: "webhook", error: err.message };
    }
  }

  return {
    status: "skipped",
    reason: "Configure WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID, TWILIO_*, or WHATSAPP_WEBHOOK_URL on the server",
  };
}

export async function notifyOrderCreated(order, options = {}) {
  let adminEmails = resolveAdminEmails(options.adminEmail);

  if (!adminEmails.length && typeof options.resolveAdminEmail === "function") {
    try {
      adminEmails = normalizeEmailList(await options.resolveAdminEmail());
    } catch {
      adminEmails = [...DEFAULT_ADMIN_EMAILS];
    }
  }
  const adminEmailHeader = adminEmails.join(",");

  const content = buildOrderNotificationContent(order, options);

  const [clientEmailRes, adminEmailRes, clientWaRes, adminWaRes] = await Promise.all([
    sendEmailMessage({
      to: content.clientEmail,
      subject: content.clientSubject,
      text: content.clientText,
      html: content.clientHtml,
      replyTo: adminEmails[0] || "",
    }),
    sendEmailMessage({
      to: adminEmails,
      subject: content.adminSubject,
      text: content.adminText,
      html: content.adminHtml,
      replyTo: content.clientEmail,
    }),
    sendWhatsAppMessage({
      toDigits: content.clientDigits,
      text: content.clientWhatsAppText,
      recipientRole: "client",
      orderId: order._id,
    }),
    sendWhatsAppMessage({
      toDigits: content.adminDigits,
      text: content.adminWhatsAppText,
      recipientRole: "admin",
      orderId: order._id,
    }),
  ]);

  return {
    email: { client: clientEmailRes, admin: adminEmailRes },
    whatsapp: { client: clientWaRes, admin: adminWaRes },
    links: {
      adminWhatsappUrl: content.adminWhatsappUrl,
      clientWhatsappUrl: content.clientWhatsappUrl,
      adminMailtoUrl: adminEmailHeader
        ? `mailto:${adminEmailHeader}?subject=${encodeURIComponent(content.adminSubject)}&body=${encodeURIComponent(content.adminText)}`
        : "",
    },
  };
}

export async function notifyVisitRequestCreated(visit = {}) {
  const adminEmails = normalizeEmailList(
    process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || process.env.STORE_ADMIN_EMAIL || ""
  );
  if (!adminEmails.length) {
    return { status: "skipped", reason: "ADMIN_EMAILS is not configured on the server" };
  }

  const storeName = (process.env.STORE_NAME || DEFAULT_STORE_NAME).trim();
  const safeName = escapeHtml(visit.name || "");
  const safeMobile = escapeHtml(visit.mobile || "");
  const safeDate = escapeHtml(visit.preferredDate || "");
  const safeTime = escapeHtml(visit.preferredTime || "");
  const safeCategory = escapeHtml(visit.category || "");
  const safeProduct = escapeHtml(visit.productName || "");
  const safeMessage = escapeHtml(visit.message || "");
  const waDigits = normalizeWhatsAppPhone(visit.mobile || "");

  const subject = `[Shop Visit Request] ${visit.name || "Customer"} — ${visit.category || "Garment"} (${visit.preferredDate || ""})`;
  const text = [
    `NEW SHOP VISIT REQUEST — ${storeName}`,
    `Name: ${visit.name || "-"}`,
    `Mobile: +91${visit.mobile || "-"}`,
    `Preferred Date: ${visit.preferredDate || "-"}`,
    `Preferred Time: ${visit.preferredTime || "-"}`,
    `Category: ${visit.category || "-"}`,
    visit.productName ? `Product to Try: ${visit.productName}` : "",
    visit.message ? `Message: ${visit.message}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e7e5e4;border-radius:8px;overflow:hidden;background:#ffffff;color:#171717;">
      <div style="background:#800020;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:20px;">${escapeHtml(storeName)}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">New Shop Visit Request</p>
      </div>
      <div style="padding:20px 24px;font-size:14px;line-height:1.6;">
        <p style="margin:0 0 8px;"><strong>Customer Name:</strong> ${safeName}</p>
        <p style="margin:0 0 8px;"><strong>Mobile Number:</strong> <a href="tel:+91${safeMobile}" style="color:#800020;font-weight:700;">+91 ${safeMobile}</a>${
          waDigits ? ` • <a href="https://wa.me/${escapeHtml(waDigits)}" style="color:#15803d;font-weight:700;">Chat on WhatsApp</a>` : ""
        }</p>
        <p style="margin:0 0 8px;"><strong>Preferred Date &amp; Time:</strong> ${safeDate} at ${safeTime}</p>
        <p style="margin:0 0 8px;"><strong>Category:</strong> ${safeCategory}</p>
        ${safeProduct ? `<p style="margin:0 0 8px;"><strong>Product to Try:</strong> ${safeProduct}</p>` : ""}
        ${safeMessage ? `<div style="margin-top:12px;padding:12px;background:#faf9f6;border:1px solid #e7e5e4;border-radius:6px;"><strong>Message:</strong><br/>${safeMessage.replace(/\n/g, "<br/>")}</div>` : ""}
      </div>
    </div>`;

  return sendEmailMessage({ to: adminEmails, subject, text, html });
}
