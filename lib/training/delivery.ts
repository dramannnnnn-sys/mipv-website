import "server-only";
import { deliveryConfig, type DeliveryResult } from "@/lib/contact/delivery";
import { TRAINING_RULES, type RegistrationTarget } from "@/content/trainings";
import type { Registration } from "./validation";

/**
 * Emails a training registration to MIPV (TRAINING_TO_EMAIL if set, otherwise
 * CONTACT_TO_EMAIL / enquiry@mipv.com.my) using the enquiry form's provider.
 */

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-MY", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

export async function deliverRegistration(
  r: Registration,
  target: RegistrationTarget,
  meta: { locale: string; ip: string; userAgent: string },
): Promise<DeliveryResult> {
  const cfg = deliveryConfig();
  if (!cfg.configured || !cfg.provider) {
    console.error(`[register] Email delivery is not configured. Missing: ${cfg.missing.join(", ")}`);
    return { ok: false, reason: "not_configured" };
  }
  const to = (process.env.TRAINING_TO_EMAIL || cfg.to).split(",").map((s) => s.trim()).filter(Boolean);
  const course = target.course;
  const when =
    target.kind === "session"
      ? `${formatDate(target.session.date)}${target.session.endDate ? ` – ${formatDate(target.session.endDate)}` : ""}${target.session.time ? `, ${target.session.time.en}` : ""}`
      : "Dates to be announced (registration of interest)";
  const submitted = new Date().toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "full", timeStyle: "short" });
  const who = r.regType === "group" ? `Group ${r.participants} pax – ${r.organisation}` : r.fullName;
  const subject = `[MIPV Training] ${course.title.en} – ${target.kind === "session" ? target.session.date : "Interest"} – ${who}${r.quotation ? " – QUOTATION" : ""}`.slice(0, 200);

  const rows: Array<[string, string]> = [
    ["Training", `${course.title.en} – ${course.subtitle.en}`],
    ["Date", when],
    ["Session ID", target.kind === "session" ? target.session.id : "—"],
    ["Registration type", r.regType === "group" ? `Group – ${r.participants} participants` : "Individual"],
    [r.regType === "group" ? "Contact person" : "Full name", r.fullName],
    ["Contact number", r.phone],
    ["Email", r.email],
    ["Organisation", r.organisation],
    ["Quotation needed", r.quotation ? "YES – please send a quotation" : "No"],
    ["Fee", `RM ${course.fee} per participant${course.group ? ` · Group RM ${course.group.price.toLocaleString("en-MY")} up to ${course.group.maxParticipants}` : ""}`],
    ["Site language", meta.locale.toUpperCase()],
    ["Privacy consent", r.consent ? "Given" : "Not given"],
  ];
  const note = `Reminder: each session needs at least ${TRAINING_RULES.minParticipants} participants and is confirmed ${TRAINING_RULES.confirmDaysBefore} days before the date.`;

  const text = [
    "New training registration received through mipv.com.my",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    note,
    "",
    "—",
    `Submitted: ${submitted} (MYT)`,
    `IP: ${meta.ip} · User agent: ${meta.userAgent}`,
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f8f6f5;font-family:Arial,Helvetica,sans-serif;color:#262326">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f6f5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-top:6px solid #5f0718">
<tr><td style="padding:28px 32px 8px"><div style="font-size:13px;letter-spacing:2px;font-weight:bold;color:#5f0718">MIPV · TRAINING REGISTRATION</div>
<h1 style="margin:10px 0 0;font-size:22px;line-height:1.3;color:#262326">${escapeHtml(course.title.en)} – ${escapeHtml(r.fullName)}</h1></td></tr>
<tr><td style="padding:16px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:8px 0;border-bottom:1px solid #e5dedd;color:#625d60;width:170px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e5dedd;font-weight:bold">${escapeHtml(v)}</td></tr>`,
  )
  .join("")}
</table></td></tr>
<tr><td style="padding:0 32px 20px;font-size:14px;color:#5f0718">${escapeHtml(note)}</td></tr>
<tr><td style="padding:16px 32px;background:#f8f6f5;font-size:12px;color:#625d60">Submitted ${escapeHtml(submitted)} (MYT). Reply directly to this email to respond to the participant.</td></tr>
</table></td></tr></table></body></html>`;

  try {
    if (cfg.provider === "resend") {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: cfg.from, to, reply_to: r.email, subject, text, html }),
        signal: AbortSignal.timeout(15000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !body.id) {
        console.error("[register] Resend rejected the message", res.status, body?.message);
        return { ok: false, reason: "provider_error", detail: `resend ${res.status}` };
      }
      return { ok: true, provider: "resend", id: body.id };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod: any = await import("nodemailer");
    const nodemailer = mod.default ?? mod;
    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    const info = await transporter.sendMail({ from: cfg.from, to, replyTo: r.email, subject, text, html });
    if (!info.accepted || info.accepted.length === 0) {
      console.error("[register] SMTP server did not accept any recipient", info.rejected);
      return { ok: false, reason: "provider_error", detail: "smtp rejected" };
    }
    return { ok: true, provider: "smtp", id: info.messageId };
  } catch (err) {
    console.error("[register] Delivery failed", err instanceof Error ? err.message : err);
    return { ok: false, reason: "provider_error" };
  }
}
