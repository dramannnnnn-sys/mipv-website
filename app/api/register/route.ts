import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/contact/rate-limit";
import { verifyTurnstile, turnstileEnabled } from "@/lib/contact/turnstile";
import { site } from "@/lib/site";
import { resolveTarget } from "@/content/trainings";
import { normaliseRegistration, validateRegistration } from "@/lib/training/validation";
import { deliverRegistration } from "@/lib/training/delivery";

/**
 * Training registration from the "Our Calendar" page. Emails MIPV the
 * participant's name, phone, email and organisation for the chosen session
 * (or a registration of interest when dates are not yet announced).
 * Success is returned only after the email provider has accepted the message.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 10_000;
const MIN_FILL_TIME_MS = 3_000;

type ErrorCode = "validation" | "rejected" | "rate_limited" | "not_configured" | "failed";

function fail(code: ErrorCode, status: number, extra: Record<string, unknown> = {}, headers?: HeadersInit) {
  return NextResponse.json({ ok: false, error: code, ...extra }, { status, headers });
}

function clientIp(req: NextRequest) {
  const nf = req.headers.get("x-nf-client-connection-ip");
  if (nf) return nf.trim().slice(0, 64);
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0] : req.headers.get("x-real-ip") || "unknown").trim().slice(0, 64);
}

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const o = new URL(origin).host;
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    const main = new URL(site.url).host;
    return o === host || o === main || o === `www.${main}`;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail("rejected", 403);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return fail("rejected", 415);
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return fail("rejected", 413);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("bad body");
  } catch {
    return fail("rejected", 400);
  }

  const ip = clientIp(req);
  const limit = rateLimit(`register:${ip}`);
  if (!limit.allowed) return fail("rate_limited", 429, {}, { "Retry-After": String(limit.retryAfterSeconds) });

  const honeypot = typeof body.website === "string" ? body.website : "";
  const startedAt = Number(body.startedAt);
  if (honeypot.trim() !== "" || !Number.isFinite(startedAt) || Date.now() - startedAt < MIN_FILL_TIME_MS) {
    return fail("rejected", 400);
  }

  if (turnstileEnabled()) {
    const token = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!(await verifyTurnstile(token, ip))) return fail("rejected", 400, { field: "captcha" });
  }

  const reg = normaliseRegistration(body);
  const errors = validateRegistration(reg, (t) => resolveTarget(t) !== null);
  if (Object.keys(errors).length > 0) return fail("validation", 422, { fields: errors });

  const locale = body.locale === "bm" ? "bm" : "en";
  const result = await deliverRegistration(reg, resolveTarget(reg.target)!, {
    locale,
    ip,
    userAgent: (req.headers.get("user-agent") || "unknown").slice(0, 300),
  });

  if (!result.ok) return result.reason === "not_configured" ? fail("not_configured", 503) : fail("failed", 502);
  return NextResponse.json({ ok: true }, { status: 200 });
}

export function GET() {
  return NextResponse.json({ ok: false, error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
}
