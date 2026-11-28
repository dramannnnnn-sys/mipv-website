import "server-only";
import { deliveryConfig, type DeliveryResult } from "@/lib/contact/delivery";
import type { JoinText } from "./validation";

/**
 * Emails a "Join Us" submission (with the resume attached) using the same
 * provider settings as the enquiry form. Goes to JOIN_TO_EMAIL if set,
 * otherwise to CONTACT_TO_EMAIL / enquiry@mipv.com.my.
 */

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function deliverJoin(
  v: JoinText,
  resume: { filename: string; contentType: string; bytes: Buffer },
  meta: { locale: string; ip: string; userAgent: string },
): Promise<DeliveryResult> {
  const cfg = deliveryConfig();
  if (!cfg.configured || !cfg.provider) {
    console.error(`[join] Email delivery is not configured. Missing: ${cfg.missing.join(", ")}`);
    return { ok: false, reason: "not_configured" };
  }
  const to = (process.env.JOIN_TO_EMAIL || cfg.to).split(",").map((s) => s.trim()).filter(Boolean);
  const submitted = new Date().toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "full", timeStyle: "short" });
  const subject = `[MIPV Join Us] ${v.fullName}`.slice(0, 200);
  const sizeKb = Math.round(resume.bytes.length / 1024);
  const rows: Array<[string, string]> = [
    ["Full name", v.fullName],
    ["Email", v.email],
    ["Contact number", v.phone],
    ["Resume", `${resume.filename} (${sizeKb} KB, attached)`],
    ["Site language", meta.locale.toUpperCase()],
    ["Privacy consent", v.consent ? "Given" : "Not given"],
  ];

  const text = [
    "New Join Us submission received through mipv.com.my",
    "",
    ...rows.map(([k, val]) => `${k}: ${val}`),
    "",
    "Pitch:",
    v.pitch,
    "",
    "—",
    `Submitted: ${submitted} (MYT)`,
    `IP: ${meta.ip} · User agent: ${meta.userAgent}`,
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f8f6f5;font-family:Arial,Helvetica,sans-serif;color:#262326">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f6f5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-top:6px solid #5f0718">
<tr><td style="padding:28px 32px 8px"><div style="font-size:13px;letter-spacing:2px;font-weight:bold;color:#5f0718">MIPV · JOIN US</div>
<h1 style="margin:10px 0 0;font-size:22px;line-height:1.3;color:#262326">${escapeHtml(v.fullName)}</h1></td></tr>
<tr><td style="padding:16px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">
${rows
  .map(
    ([k, val]) =>
      `<tr><td style="padding:8px 0;border-bottom:1px solid #e5dedd;color:#625d60;width:170px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e5dedd;font-weight:bold">${escapeHtml(val)}</td></tr>`,
  )
  .join("")}
</table></td></tr>
<tr><td style="padding:8px 32px 24px"><div style="font-size:13px;letter-spacing:2px;font-weight:bold;color:#5f0718;margin-bottom:8px">PITCH</div>
<div style="font-size:15px;line-height:1.6;white-space:pre-wrap">${escapeHtml(v.pitch)}</div></td></tr>
<tr><td style="padding:16px 32px;background:#f8f6f5;font-size:12px;color:#625d60">Submitted ${escapeHtml(submitted)} (MYT). The resume is attached. Reply directly to this email to respond to the applicant.</td></tr>
</table></td></tr></table></body></html>`;

  try {
    if (cfg.provider === "resend") {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: cfg.from,
          to,
          reply_to: v.email,
          subject,
          text,
          html,
          attachments: [{ filename: resume.filename, content: resume.bytes.toString("base64") }],
        }),
        signal: AbortSignal.timeout(20000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !body.id) {
        console.error("[join] Resend rejected the message", res.status, body?.message);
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
      socketTimeout: 30000,
    });
    const info = await transporter.sendMail({
      from: cfg.from,
      to,
      replyTo: v.email,
      subject,
      text,
      html,
      attachments: [{ filename: resume.filename, content: resume.bytes, contentType: resume.contentType }],
    });
    if (!info.accepted || info.accepted.length === 0) {
      console.error("[join] SMTP server did not accept any recipient", info.rejected);
      return { ok: false, reason: "provider_error", detail: "smtp rejected" };
    }
    return { ok: true, provider: "smtp", id: info.messageId };
  } catch (err) {
    console.error("[join] Delivery failed", err instanceof Error ? err.message : err);
    return { ok: false, reason: "provider_error" };
  }
}
