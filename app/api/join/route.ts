import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/contact/rate-limit";
import { verifyTurnstile, turnstileEnabled } from "@/lib/contact/turnstile";
import { site } from "@/lib/site";
import {
  JOIN_LIMITS,
  RESUME_TYPES,
  attachmentName,
  matchesSignature,
  normaliseJoin,
  resumeExt,
  validateJoin,
} from "@/lib/join/validation";
import { deliverJoin } from "@/lib/join/delivery";

/**
 * "Join Us" submissions: name, email, phone, pitch and a resume (PDF/Word,
 * max 4 MB) sent as multipart/form-data and emailed to MIPV with the resume
 * attached. Same protections as the enquiry form. Success is returned only
 * after the email provider has accepted the message.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = JOIN_LIMITS.resumeBytes + 64 * 1024;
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
  if (!(req.headers.get("content-type") || "").includes("multipart/form-data")) return fail("rejected", 415);
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_REQUEST_BYTES) return fail("validation", 413, { fields: { resume: "size" } });

  const ip = clientIp(req);
  const limit = rateLimit(`join:${ip}`);
  if (!limit.allowed) return fail("rate_limited", 429, {}, { "Retry-After": String(limit.retryAfterSeconds) });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("rejected", 400);
  }

  // Spam signals: hidden honeypot field and an implausibly fast submission.
  const honeypot = String(form.get("website") ?? "");
  const startedAt = Number(form.get("startedAt"));
  if (honeypot.trim() !== "" || !Number.isFinite(startedAt) || Date.now() - startedAt < MIN_FILL_TIME_MS) {
    return fail("rejected", 400);
  }

  if (turnstileEnabled()) {
    const token = String(form.get("turnstileToken") ?? "");
    if (!(await verifyTurnstile(token, ip))) return fail("rejected", 400, { field: "captcha" });
  }

  const text = normaliseJoin({
    fullName: form.get("fullName"),
    email: form.get("email"),
    phone: form.get("phone"),
    pitch: form.get("pitch"),
    consent: form.get("consent"),
  });
  const fileEntry = form.get("resume");
  const file = fileEntry instanceof File ? fileEntry : null;
  const errors = validateJoin(text, file ? { name: file.name, size: file.size } : null);
  if (Object.keys(errors).length > 0) return fail("validation", 422, { fields: errors });

  const ext = resumeExt(file!.name)!;
  const bytes = Buffer.from(await file!.arrayBuffer());
  if (bytes.length > JOIN_LIMITS.resumeBytes) return fail("validation", 422, { fields: { resume: "size" } });
  if (!matchesSignature(ext, bytes)) return fail("validation", 422, { fields: { resume: "invalid" } });

  const locale = form.get("locale") === "bm" ? "bm" : "en";
  const result = await deliverJoin(
    text,
    { filename: attachmentName(text.fullName, ext), contentType: RESUME_TYPES[ext], bytes },
    { locale, ip, userAgent: (req.headers.get("user-agent") || "unknown").slice(0, 300) },
  );

  if (!result.ok) return result.reason === "not_configured" ? fail("not_configured", 503) : fail("failed", 502);
  return NextResponse.json({ ok: true }, { status: 200 });
}

export function GET() {
  return NextResponse.json({ ok: false, error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
}
