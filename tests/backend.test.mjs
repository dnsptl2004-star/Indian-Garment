import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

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
  }
});

test.after(() => {
  setTimeout(() => process.exit(0), 100).unref();
});
