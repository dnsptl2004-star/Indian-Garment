import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dotenv from "dotenv";
import mongoose from "mongoose";
import Product from "../models/Product.js";
import {
  MERCHANT_API_BASE,
  MERCHANT_SCOPE,
  OAUTH_TOKEN_URL,
  buildMerchantProductPayload,
  getServiceAccountAccessToken,
  insertProductInput,
  isHiddenCatalogProduct,
  isMerchantSyncConfigured,
  resolveMerchantConfig,
} from "../utils/merchantSync.js";

dotenv.config({ path: ".env" });
dotenv.config({ path: ".env.local", override: true });

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_REDIRECT_URI = "http://localhost:3000/oauth2callback";
const TARGET_GCP_PROJECT_NUM = "839050487318";
const TARGET_GCP_PROJECT_ID = "indian-garment-519105";

function parseArgs(argv) {
  const opts = {
    dryRun: argv.includes("--dry-run"),
    checkUrls: argv.includes("--check-urls"),
    registerGcp: argv.includes("--register-gcp"),
    registerGcpOAuth: argv.includes("--register-gcp-oauth"),
    limit: null,
    id: null,
  };
  for (const arg of argv) {
    if (arg.startsWith("--limit=")) {
      const n = Number(arg.slice("--limit=".length));
      if (Number.isInteger(n) && n > 0) opts.limit = n;
    } else if (arg.startsWith("--id=")) {
      opts.id = arg.slice("--id=".length).trim() || null;
    }
  }
  return opts;
}

function readOAuthClientConfig(oauthJsonPath) {
  const resolved = path.resolve(oauthJsonPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`OAuth client JSON file not found at configured path: ${oauthJsonPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  const block = parsed.web || parsed.installed;
  if (!block?.client_id || !block?.client_secret) {
    throw new Error("OAuth client JSON must contain client_id and client_secret under 'web' or 'installed'.");
  }
  return {
    clientId: block.client_id,
    clientSecret: block.client_secret,
  };
}

async function getDeveloperRegistration(merchantId, accessToken) {
  const url = `${MERCHANT_API_BASE}/accounts/v1/accounts/${encodeURIComponent(merchantId)}/developerRegistration`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, data: json || text };
}

async function registerGcpProject(merchantId, accessToken, developerEmail) {
  const url = `${MERCHANT_API_BASE}/accounts/v1/accounts/${encodeURIComponent(merchantId)}/developerRegistration:registerGcp`;
  const payload = developerEmail ? { developerEmail } : {};
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    throw new Error(`registerGcp failed (${res.status}): ${json ? JSON.stringify(json) : text}`);
  }
  return json || text;
}

async function runOAuthRegisterGcp(merchantId, oauthJsonPath, developerEmail) {
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

  const { clientId, clientSecret } = readOAuthClientConfig(oauthJsonPath);
  const redirectUri = (process.env.GOOGLE_OAUTH_REDIRECT_URI || DEFAULT_REDIRECT_URI).trim();
  const parsedRedirect = new URL(redirectUri);
  const port = Number(parsedRedirect.port || 3000);
  const callbackPath = parsedRedirect.pathname || "/oauth2callback";
  const state = crypto.randomBytes(16).toString("hex");

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: MERCHANT_SCOPE,
    access_type: "online",
    prompt: "consent",
    state,
    ...(developerEmail ? { login_hint: developerEmail } : {}),
  });
  const consentUrl = `${AUTH_URL}?${authParams.toString()}`;

  const authCode = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url, `http://127.0.0.1:${port}`);
        if (reqUrl.pathname !== callbackPath) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const err = reqUrl.searchParams.get("error");
        const code = reqUrl.searchParams.get("code");
        const returnedState = reqUrl.searchParams.get("state");
        if (err) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end("<h2>Google OAuth cancelled or failed</h2><p>You can close this tab.</p>");
          server.close();
          reject(new Error(`OAuth authorization failed: ${err}`));
          return;
        }
        if (!code || returnedState !== state) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end(
            "<h2>Stale or mismatched login link</h2><p>Please open the latest login URL posted in chat instead of refreshing an older tab.</p>"
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          "<h2>Authorization received!</h2><p>Completing Google Cloud registration... You may close this browser tab.</p>"
        );
        server.close();
        resolve(code);
      } catch (e) {
        server.close();
        reject(e);
      }
    });

    const timeout = setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting 5 minutes for Google OAuth consent callback."));
    }, 300_000);
    timeout.unref();

    server.listen(port, "127.0.0.1", () => {
      console.log(`OAUTH_LISTENER_READY port=${port}`);
      console.log(`OAUTH_URL=${consentUrl}`);
    });
    server.on("error", (err) => reject(err));
  });

  const tokenRes = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: authCode,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      `Failed to exchange OAuth code (${tokenRes.status}): ${tokenJson.error_description || tokenJson.error || "Unknown"}`
    );
  }

  const userToken = tokenJson.access_token;
  const existing = await getDeveloperRegistration(merchantId, userToken);
  if (existing.ok && existing.data) {
    const gcpIds = Array.isArray(existing.data.gcpIds) ? existing.data.gcpIds : [];
    const alreadyRegistered = gcpIds.some(
      (id) => String(id) === TARGET_GCP_PROJECT_NUM || String(id) === TARGET_GCP_PROJECT_ID
    );
    console.log("Existing developerRegistration:", JSON.stringify(existing.data, null, 2));
    if (alreadyRegistered) {
      console.log("GCP project is already registered — skipping registerGcp.");
      return { alreadyRegistered: true, registration: existing.data };
    }
  }

  const regResult = await registerGcpProject(merchantId, userToken, developerEmail);
  console.log("GCP registration succeeded:", JSON.stringify(regResult, null, 2));
  return { alreadyRegistered: false, registration: regResult };
}

async function probeUrl(url) {
  try {
    let res = await fetch(url, { method: "HEAD", redirect: "follow" });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, { method: "GET", redirect: "follow" });
    }
    return {
      url,
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get("content-type") || "",
    };
  } catch (err) {
    return { url, ok: false, status: 0, error: err.message };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = resolveMerchantConfig();
  const oauthClientPath = (process.env.GOOGLE_OAUTH_CLIENT_JSON_PATH || "").trim();
  const developerEmail = (process.env.GOOGLE_DEVELOPER_EMAIL || "").trim();
  const mongoUri = (process.env.MONGO_URI || process.env.MONGO_URL || "").trim();

  if (opts.registerGcpOAuth) {
    if (!cfg.merchantId || !oauthClientPath) {
      console.error("Missing GOOGLE_MERCHANT_ID or GOOGLE_OAUTH_CLIENT_JSON_PATH in .env");
      process.exit(1);
    }
    await runOAuthRegisterGcp(cfg.merchantId, oauthClientPath, developerEmail);
    return;
  }

  if (opts.registerGcp) {
    if (!cfg.merchantId || (!cfg.serviceAccountJson && !cfg.serviceAccountKeyPath)) {
      console.error("Missing GOOGLE_MERCHANT_ID or service account credentials in .env");
      process.exit(1);
    }
    const token = await getServiceAccountAccessToken(cfg);
    const result = await registerGcpProject(cfg.merchantId, token, developerEmail);
    console.log("GCP registration succeeded:", JSON.stringify(result, null, 2));
    return;
  }

  if (!mongoUri) {
    console.error("Missing MONGO_URI in .env");
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  try {
    const query = opts.id ? { _id: opts.id } : {};
    const products = await Product.find(query).sort({ createdAt: -1 }).lean();

    const hidden = products.filter((p) => isHiddenCatalogProduct(p));
    const visibleProducts = products.filter((p) => !isHiddenCatalogProduct(p));

    const mapped = visibleProducts.map((p) =>
      buildMerchantProductPayload(p, cfg.storeBaseUrl, cfg.backendBaseUrl)
    );
    const incomplete = mapped.filter((item) => item.missingFields.length > 0);
    const valid = mapped.filter((item) => item.missingFields.length === 0);

    if (opts.dryRun) {
      let authCheck = "skipped (missing service account credentials)";
      if (cfg.serviceAccountJson || cfg.serviceAccountKeyPath) {
        await getServiceAccountAccessToken(cfg);
        authCheck = "service account OAuth token verified";
      }

      console.log(`=== DRY RUN REPORT ===`);
      console.log(`Service Account Auth: ${authCheck}`);
      console.log(`Total products: ${products.length}`);
      console.log(`Ready to upload: ${valid.length}`);
      console.log(`Skipped (hidden/removed category): ${hidden.length}`);
      console.log(`Skipped (missing fields): ${incomplete.length}`);

      if (hidden.length > 0) {
        console.log(`\nSkipped products in removed/hidden categories (not uploaded):`);
        for (const item of hidden) {
          console.log(`- [${item._id}] "${item.name || "(unnamed)"}" | category="${item.category || ""}"`);
        }
      }

      if (incomplete.length > 0) {
        console.log(`\nSkipped products with missing fields:`);
        for (const item of incomplete) {
          console.log(`- [${item.id}] "${item.name}" -> missing: ${item.missingFields.join(", ")}`);
        }
      }

      console.log(`\nReady products summary:`);
      for (const item of valid) {
        const a = item.body.productAttributes;
        const mrpInr = a.salePrice ? Number(a.price.amountMicros) / 1e6 : null;
        const sellInr = Number((a.salePrice || a.price).amountMicros) / 1e6;
        let urlStatus = "";
        if (opts.checkUrls) {
          const [linkProbe, imgProbe] = await Promise.all([probeUrl(a.link), probeUrl(a.imageLink)]);
          urlStatus = ` | link:${linkProbe.status} img:${imgProbe.status}(${imgProbe.contentType.split(";")[0] || "err"})`;
        }
        console.log(
          `- [${item.id}] "${item.name}" | ₹${sellInr}${mrpInr ? ` (MRP ₹${mrpInr})` : ""} | ${a.availability} | brand="${a.brand}" | photos=${1 + (a.additionalImageLinks?.length || 0)}${urlStatus}`
        );
      }
      return;
    }

    if (!isMerchantSyncConfigured(cfg)) {
      console.error(
        "Missing GOOGLE_MERCHANT_ID, GOOGLE_MERCHANT_DATA_SOURCE_ID, or service account credentials in .env"
      );
      process.exit(1);
    }

    if (valid.length === 0) {
      console.error("No valid products with all required fields found. Run with --dry-run first.");
      process.exit(1);
    }

    const targets = opts.limit ? valid.slice(0, opts.limit) : valid;
    const token = await getServiceAccountAccessToken(cfg);

    let successCount = 0;
    let failCount = 0;
    for (const item of targets) {
      const res = await insertProductInput(cfg.merchantId, cfg.dataSourceId, token, item.body);
      if (res.ok) {
        successCount += 1;
        console.log(`✅ Uploaded [${item.id}] "${item.name}" -> HTTP ${res.status}`);
      } else {
        failCount += 1;
        console.error(
          `❌ Failed [${item.id}] "${item.name}" -> HTTP ${res.status}:`,
          typeof res.data === "string" ? res.data : JSON.stringify(res.data, null, 2)
        );
      }
    }

    if (hidden.length > 0) {
      console.log(`Skipped ${hidden.length} hidden/removed-category product(s) without deleting:`);
      for (const item of hidden) {
        console.log(`- [${item._id}] "${item.name || "(unnamed)"}" | category="${item.category || ""}"`);
      }
    }

    console.log(
      `\nSync complete: ${successCount} uploaded, ${failCount} failed, ${incomplete.length} skipped (missing fields), ${hidden.length} skipped (hidden category).`
    );
    if (failCount > 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Sync error:", err.message || err);
  process.exit(1);
});
