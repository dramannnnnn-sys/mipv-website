import { cleanLine, cleanText } from "@/lib/contact/validation";

/**
 * Shared "Join Us" validation — used in the browser for instant feedback and
 * re-run on the server, which is the authority.
 */

export type JoinField = "fullName" | "email" | "phone" | "resume" | "pitch" | "consent";
export type JoinError = "invalid" | "tooLong" | "size";
export type JoinErrors = Partial<Record<JoinField, JoinError>>;

export const JOIN_LIMITS = {
  fullName: { min: 2, max: 120 },
  email: { max: 254 },
  phone: { max: 25 },
  pitch: { min: 50, max: 3000 },
  resumeBytes: 4 * 1024 * 1024,
} as const;

export const RESUME_TYPES = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type ResumeExt = keyof typeof RESUME_TYPES;
export const RESUME_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const PHONE_RE = /^\+?[0-9\s\-()]{7,25}$/;

export type JoinText = { fullName: string; email: string; phone: string; pitch: string; consent: boolean };

export function normaliseJoin(input: Record<string, unknown>): JoinText {
  return {
    fullName: cleanLine(input.fullName),
    email: cleanLine(input.email).toLowerCase(),
    phone: cleanLine(input.phone),
    pitch: cleanText(input.pitch),
    consent: input.consent === true || input.consent === "true" || input.consent === "on",
  };
}

export function resumeExt(name: string): ResumeExt | null {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  const ext = m?.[1]?.toLowerCase();
  return ext === "pdf" || ext === "doc" || ext === "docx" ? ext : null;
}

export function validateJoin(v: JoinText, file: { name: string; size: number } | null): JoinErrors {
  const e: JoinErrors = {};
  if (v.fullName.length < JOIN_LIMITS.fullName.min) e.fullName = "invalid";
  else if (v.fullName.length > JOIN_LIMITS.fullName.max) e.fullName = "tooLong";

  if (v.email.length > JOIN_LIMITS.email.max) e.email = "tooLong";
  else if (!EMAIL_RE.test(v.email)) e.email = "invalid";

  if (v.phone.length > JOIN_LIMITS.phone.max) e.phone = "tooLong";
  else if (!PHONE_RE.test(v.phone)) e.phone = "invalid";

  if (!file || file.size === 0 || !resumeExt(file.name)) e.resume = "invalid";
  else if (file.size > JOIN_LIMITS.resumeBytes) e.resume = "size";

  if (v.pitch.length < JOIN_LIMITS.pitch.min) e.pitch = "invalid";
  else if (v.pitch.length > JOIN_LIMITS.pitch.max) e.pitch = "tooLong";

  if (!v.consent) e.consent = "invalid";
  return e;
}

/** Check the file's first bytes really are a PDF or Word document (server side). */
export function matchesSignature(ext: ResumeExt, bytes: Uint8Array): boolean {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (ext === "pdf") return starts([0x25, 0x50, 0x44, 0x46]); // %PDF
  if (ext === "docx") return starts([0x50, 0x4b, 0x03, 0x04]); // ZIP container
  return starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // legacy .doc (OLE)
}

/** Safe attachment file name: "Resume - Full Name.pdf". */
export function attachmentName(fullName: string, ext: ResumeExt) {
  const base = fullName.replace(/[^\p{L}\p{N} .'-]+/gu, "").replace(/\s+/g, " ").trim().slice(0, 80) || "Applicant";
  return `Resume - ${base}.${ext}`;
}
