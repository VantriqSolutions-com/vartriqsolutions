import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";

const ALLOWED_ORIGINS = new Set([
  "https://vantriqsolutions.com",
  "https://www.vantriqsolutions.com",
]);
const RATE_LIMIT = 5;
const RATE_WINDOW_SECONDS = 600;
const FORM_TYPES = new Set(["quote", "consultation", "newsletter"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9\s().-]+$/;
// Increment and set the expiry atomically so concurrent requests cannot extend the window.
const RATE_LIMIT_SCRIPT = `
  local count = redis.call("INCR", KEYS[1])
  if count == 1 then
    redis.call("EXPIRE", KEYS[1], ARGV[1])
  end
  return {count, redis.call("TTL", KEYS[1])}
`;

function response(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
    body: body === "" ? "" : JSON.stringify(body),
  };
}

function logStep(requestId, step, outcome, details = {}) {
  const entry = { event: "submitform", requestId, step, outcome, ...details };
  const logger =
    outcome === "error" ? console.error : outcome === "rejected" ? console.warn : console.info;
  logger(JSON.stringify(entry));
}

function escapeHtml(value) {
  // User-controlled values are interpolated only after escaping all HTML metacharacters.
  return value.replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function getClientIp(headers, context) {
  const forwardedIp =
    headers["x-nf-client-connection-ip"] ||
    (typeof headers["x-forwarded-for"] === "string"
      ? headers["x-forwarded-for"].split(",")[0].trim()
      : "");
  const ip = forwardedIp || context?.ip || "";
  return isIP(ip) ? ip : null;
}

function parsePayload(event) {
  if (typeof event.body !== "string") return { error: "missing_body" };
  if (event.body.length > 16_384) return { error: "body_too_large" };

  try {
    const body = event.isBase64Encoded
      ? Buffer.from(event.body, "base64").toString("utf8")
      : event.body;
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "payload_must_be_an_object" };
    }
    return { payload: parsed };
  } catch {
    return { error: "invalid_json" };
  }
}

function validatePayload(payload) {
  const allowedFields = new Set([
    "formType",
    "name",
    "email",
    "phone",
    "service",
    "message",
    "website",
    "cf-turnstile-response",
  ]);
  if (Object.keys(payload).some((key) => !allowedFields.has(key))) {
    return { error: "unexpected_field" };
  }
  if (typeof payload.formType !== "string" || !FORM_TYPES.has(payload.formType)) {
    return { error: "invalid_form_type" };
  }
  if (typeof payload.website !== "string" || payload.website.length > 200) {
    return { error: "invalid_website_field" };
  }
  if (typeof payload.email !== "string") return { error: "invalid_email_field" };
  for (const field of ["name", "phone", "service", "message", "cf-turnstile-response"]) {
    if (payload[field] !== undefined && typeof payload[field] !== "string") {
      return { error: `invalid_${field}_field` };
    }
  }

  const email = payload.email.trim();
  if (email.length > 150 || !EMAIL_PATTERN.test(email)) return { error: "invalid_email" };

  if (payload.formType === "newsletter") {
    if (["name", "phone", "service", "message"].some((field) => field in payload)) {
      return { error: "unexpected_newsletter_fields" };
    }
    return { form: { formType: payload.formType, email } };
  }

  if (
    typeof payload.name !== "string" ||
    payload.name.trim().length < 2 ||
    payload.name.trim().length > 100 ||
    typeof payload.message !== "string" ||
    payload.message.trim().length < 10 ||
    payload.message.trim().length > 2000 ||
    typeof payload.service !== "string" ||
    payload.service.trim().length < 1 ||
    payload.service.trim().length > 100
  ) {
    return { error: "invalid_required_fields" };
  }

  let phone = "";
  if (payload.phone !== undefined) {
    if (
      typeof payload.phone !== "string" ||
      payload.phone.length > 30 ||
      (payload.phone.trim() !== "" &&
        (!PHONE_PATTERN.test(payload.phone.trim()) ||
          payload.phone.replace(/\D/g, "").length < 7 ||
          payload.phone.replace(/\D/g, "").length > 15))
    ) {
      return { error: "invalid_phone" };
    }
    phone = payload.phone.trim();
  }

  return {
    form: {
      formType: payload.formType,
      name: payload.name.trim(),
      email,
      phone,
      service: payload.service.trim(),
      message: payload.message.trim(),
    },
  };
}

async function checkRateLimit(ip) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Rate limiter is not configured.");

  const key = `form-limit:${createHash("sha256").update(ip).digest("hex")}`;
  const result = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["EVAL", RATE_LIMIT_SCRIPT, 1, key, RATE_WINDOW_SECONDS]),
  });
  if (!result.ok) throw new Error(`Rate limiter returned HTTP ${result.status}.`);

  const data = await result.json();
  if (data.error || !Array.isArray(data.result) || data.result.length !== 2) {
    throw new Error("Rate limiter returned an invalid response.");
  }

  const [count, ttl] = data.result.map(Number);
  return { exceeded: count > RATE_LIMIT, retryAfter: Math.max(1, ttl) };
}

async function verifyTurnstile(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) throw new Error("Turnstile is not configured.");

  const body = new URLSearchParams({ secret, response: token, remoteip: ip });
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!result.ok) throw new Error(`Turnstile returned HTTP ${result.status}.`);

  const data = await result.json();
  return data.success === true;
}

function createEmail(form) {
  const title =
    form.formType === "newsletter"
      ? "Newsletter subscription"
      : form.formType === "consultation"
        ? "Consultation request"
        : "Quote request";
  const rows =
    form.formType === "newsletter"
      ? `<p>Email: ${escapeHtml(form.email)}</p>`
      : [
          `<p>Name: ${escapeHtml(form.name)}</p>`,
          `<p>Email: ${escapeHtml(form.email)}</p>`,
          `<p>Phone: ${escapeHtml(form.phone || "Not provided")}</p>`,
          `<p>Service: ${escapeHtml(form.service)}</p>`,
          `<p>Message:<br>${escapeHtml(form.message).replace(/\r?\n/g, "<br>")}</p>`,
        ].join("");

  return {
    subject: `${title} from ${form.email}`,
    html: `<h2>${title}</h2>${rows}`,
    text:
      form.formType === "newsletter"
        ? `Newsletter subscription\nEmail: ${form.email}`
        : `${title}\nName: ${form.name}\nEmail: ${form.email}\nPhone: ${form.phone || "Not provided"}\nService: ${form.service}\nMessage:\n${form.message}`,
  };
}

async function sendEmail(form) {
  const apiKey = process.env.RESEND_API_KEY;
  const recipient = process.env.FORM_RECIPIENT_EMAIL;
  const sender = process.env.FORM_FROM_EMAIL;
  if (!apiKey || !recipient || !sender) throw new Error("Email delivery is not configured.");

  const email = createEmail(form);
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: sender,
      to: [recipient],
      ...(form.formType === "newsletter" ? {} : { reply_to: form.email }),
      ...email,
    }),
  });
  if (!result.ok) throw new Error(`Resend returned HTTP ${result.status}.`);
}

export async function handler(event, context) {
  const requestId = context?.awsRequestId || context?.requestId || randomUUID();
  const origin = event.headers?.origin;
  logStep(requestId, "request", "started", { method: event.httpMethod });
  const corsHeaders = {
    Vary: "Origin",
    ...(origin && ALLOWED_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
  };

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    logStep(requestId, "origin_check", "rejected", { reason: "origin_not_allowed" });
    return response(403, { error: "Origin not allowed." }, corsHeaders);
  }
  logStep(requestId, "origin_check", "success", { hasOrigin: Boolean(origin) });
  if (event.httpMethod === "OPTIONS") {
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
      logStep(requestId, "preflight", "rejected", { reason: "origin_not_allowed" });
      return response(403, { error: "Origin not allowed." }, corsHeaders);
    }
    logStep(requestId, "preflight", "success");
    return response(204, "", {
      ...corsHeaders,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
    });
  }
  if (event.httpMethod !== "POST") {
    logStep(requestId, "method_check", "rejected", { reason: "method_not_allowed" });
    return response(
      405,
      { error: "Method not allowed." },
      { ...corsHeaders, Allow: "POST, OPTIONS" },
    );
  }
  logStep(requestId, "method_check", "success");

  const parsedPayload = parsePayload(event);
  if (parsedPayload.error) {
    logStep(requestId, "payload_parsing", "rejected", { reason: parsedPayload.error });
    return response(400, { error: "Invalid request." }, corsHeaders);
  }
  const rawPayload = parsedPayload.payload;
  logStep(requestId, "payload_parsing", "success");

  if (typeof rawPayload.website === "string" && rawPayload.website.trim() !== "") {
    // Keep honeypot rejection indistinguishable from success and skip all downstream work.
    logStep(requestId, "honeypot", "rejected", { reason: "field_filled" });
    return response(200, { ok: true }, corsHeaders);
  }
  logStep(requestId, "honeypot", "success");

  const validation = validatePayload(rawPayload);
  if (validation.error) {
    logStep(requestId, "form_validation", "rejected", { reason: validation.error });
    return response(400, { error: "Invalid form details." }, corsHeaders);
  }
  const form = validation.form;
  logStep(requestId, "form_validation", "success", { formType: form.formType });

  const token = rawPayload["cf-turnstile-response"];
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    logStep(requestId, "turnstile_token_check", "rejected", { reason: "invalid_token" });
    return response(400, { error: "Security verification is required." }, corsHeaders);
  }
  logStep(requestId, "turnstile_token_check", "success");

  const ip = getClientIp(event.headers || {}, context);
  if (!ip) {
    logStep(requestId, "client_ip_check", "rejected", { reason: "invalid_client_address" });
    return response(400, { error: "Unable to verify client address." }, corsHeaders);
  }
  logStep(requestId, "client_ip_check", "success");

  let currentStep = "rate_limit";
  try {
    logStep(requestId, currentStep, "started");
    const limit = await checkRateLimit(ip);
    if (limit.exceeded) {
      logStep(requestId, currentStep, "rejected", { reason: "rate_limit_exceeded" });
      return response(
        429,
        { error: "Too many submissions. Please try again later." },
        { ...corsHeaders, "Retry-After": String(limit.retryAfter) },
      );
    }
    logStep(requestId, currentStep, "success");

    currentStep = "turnstile_verification";
    logStep(requestId, currentStep, "started");
    if (!(await verifyTurnstile(token, ip))) {
      logStep(requestId, currentStep, "rejected", { reason: "verification_failed" });
      return response(400, { error: "Security verification failed." }, corsHeaders);
    }
    logStep(requestId, currentStep, "success");

    currentStep = "email_delivery";
    logStep(requestId, currentStep, "started");
    await sendEmail(form);
    logStep(requestId, currentStep, "success");
    logStep(requestId, "request", "success");
    return response(200, { ok: true }, corsHeaders);
  } catch (error) {
    logStep(requestId, currentStep, "error", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return response(500, { error: "Unable to process your request right now." }, corsHeaders);
  }
}
