import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { handler } from "./submit-form.js";

const ENV_KEYS = [
  "TURNSTILE_SECRET_KEY",
  "RESEND_API_KEY",
  "FORM_RECIPIENT_EMAIL",
  "FORM_FROM_EMAIL",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
];
let originalFetch;
let originalEnv;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    RESEND_API_KEY: "test-resend-key",
    FORM_RECIPIENT_EMAIL: "leads@example.com",
    FORM_FROM_EMAIL: "Vantriq <forms@vantriqsolutions.com>",
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-redis-token",
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function request(body, method = "POST", headers = {}) {
  return {
    httpMethod: method,
    headers: {
      origin: "https://vantriqsolutions.com",
      "x-nf-client-connection-ip": "203.0.113.8",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function validQuote(overrides = {}) {
  return {
    formType: "quote",
    name: "Alex Client",
    email: "alex@example.com",
    phone: "+1 555 123 4567",
    service: "Web Development",
    message: "I would like to discuss a new website.",
    website: "",
    "cf-turnstile-response": "valid-turnstile-token",
    ...overrides,
  };
}

test("preflight permits only the configured site origin", async () => {
  const allowed = await handler(request("", "OPTIONS"));
  const denied = await handler(request("", "OPTIONS", { origin: "https://attacker.example" }));

  assert.equal(allowed.statusCode, 204);
  assert.equal(allowed.headers["Access-Control-Allow-Origin"], "https://vantriqsolutions.com");
  assert.equal(allowed.headers["Access-Control-Allow-Methods"], "POST, OPTIONS");
  assert.equal(denied.statusCode, 403);
});

test("rejects non-POST requests and silently accepts the honeypot", async () => {
  const method = await handler(request("", "GET"));
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("Honeypot submissions must not trigger downstream requests.");
  };
  const trap = await handler(request(validQuote({ website: "bot-filled-this" })));

  assert.equal(method.statusCode, 405);
  assert.equal(trap.statusCode, 200);
  assert.equal(fetchCalls, 0);
});

test("validates submissions and escapes user input in Resend HTML", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("siteverify")) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (String(url).includes("redis.example.com")) {
      return new Response(JSON.stringify({ result: [1, 600] }), { status: 200 });
    }
    return new Response(null, { status: 200 });
  };

  const invalid = await handler(request(validQuote({ email: "bad-email" })));
  const submitted = await handler(
    request(validQuote({ name: '<img src=x onerror="alert(1)">' }), "POST", {
      "x-nf-client-connection-ip": "203.0.113.8",
    }),
  );
  const emailRequest = calls.find(({ url }) => url.includes("api.resend.com"));
  const emailBody = JSON.parse(emailRequest.options.body);

  assert.equal(invalid.statusCode, 400);
  assert.equal(submitted.statusCode, 200);
  assert.match(emailBody.html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(emailBody.html, /<img src=x/);
});

test("returns 429 with Retry-After when the IP limit is reached", async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes("redis.example.com")) {
      return new Response(JSON.stringify({ result: [6, 321] }), { status: 200 });
    }
    throw new Error("CAPTCHA and email must not run after the limit is exceeded.");
  };

  const result = await handler(request(validQuote()));

  assert.equal(result.statusCode, 429);
  assert.equal(result.headers["Retry-After"], "321");
});
