const nodemailer = require("nodemailer");

function createTransporter(port) {
  const user = (process.env.SMTP_USER || "dnsptl2004@gmail.com").trim();
  const pass = (process.env.SMTP_PASS || "").replace(/\s+/g, "").trim();
  const host = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
  if (!user || !pass) return null;

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    family: 4,
    auth: { user, pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 7000,
  });
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    const user = (process.env.SMTP_USER || "").trim();
    const pass = (process.env.SMTP_PASS || "").trim();
    return res.status(200).json({ ok: true, smtpConfigured: Boolean(user && pass) });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const expectedSecret = (process.env.RELAY_SECRET || process.env.WEBHOOK_SECRET || "").trim();
  const providedSecret = String(req.headers["x-relay-secret"] || (req.body && req.body.secret) || "").trim();
  if (expectedSecret && providedSecret !== expectedSecret) {
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }

  const { to, subject, text, html, replyTo } = req.body || {};
  const toList = (Array.isArray(to) ? to : String(to || "").split(/[,;\n]+/))
    .map((item) => String(item || "").trim())
    .filter((item) => item.includes("@"));
  if (!toList.length || !subject) {
    return res.status(400).json({ ok: false, error: "Missing to or subject" });
  }

  const from = (
    process.env.EMAIL_FROM ||
    `Indian Garment <${process.env.SMTP_USER || "dnsptl2004@gmail.com"}>`
  ).trim();

  const mail = {
    from,
    to: toList.join(", "),
    subject: String(subject),
    text: text ? String(text) : undefined,
    html: html ? String(html) : undefined,
    replyTo: replyTo ? String(replyTo).trim() : undefined,
  };

  const t465 = createTransporter(465);
  if (!t465) {
    return res.status(503).json({ ok: false, error: "SMTP_USER / SMTP_PASS not configured on relay" });
  }

  try {
    await t465.sendMail(mail);
    return res.status(200).json({ ok: true, provider: "vercel-smtp" });
  } catch (err465) {
    try {
      const t587 = createTransporter(587);
      await t587.sendMail(mail);
      return res.status(200).json({ ok: true, provider: "vercel-smtp-587" });
    } catch (err587) {
      return res.status(500).json({ ok: false, error: err587.message || err465.message || "SMTP send failed" });
    }
  }
};
