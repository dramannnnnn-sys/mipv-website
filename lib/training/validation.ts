import { cleanLine } from "@/lib/contact/validation";

/** Shared training-registration validation (browser + server). */

export type RegField = "target" | "fullName" | "phone" | "email" | "organisation" | "consent";
export type RegError = "invalid" | "tooLong";
export type RegErrors = Partial<Record<RegField, RegError>>;

export const REG_LIMITS = {
  fullName: { min: 2, max: 120 },
  organisation: { min: 2, max: 160 },
  email: { max: 254 },
  phone: { max: 25 },
} as const;

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const PHONE_RE = /^\+?[0-9\s\-()]{7,25}$/;

export type Registration = { target: string; fullName: string; phone: string; email: string; organisation: string; consent: boolean };

export function normaliseRegistration(input: Record<string, unknown>): Registration {
  return {
    target: cleanLine(input.target).slice(0, 120),
    fullName: cleanLine(input.fullName),
    phone: cleanLine(input.phone),
    email: cleanLine(input.email).toLowerCase(),
    organisation: cleanLine(input.organisation),
    consent: input.consent === true || input.consent === "true",
  };
}

export function validateRegistration(r: Registration, targetOk: (t: string) => boolean): RegErrors {
  const e: RegErrors = {};
  if (!r.target || !targetOk(r.target)) e.target = "invalid";

  if (r.fullName.length < REG_LIMITS.fullName.min) e.fullName = "invalid";
  else if (r.fullName.length > REG_LIMITS.fullName.max) e.fullName = "tooLong";

  if (r.phone.length > REG_LIMITS.phone.max) e.phone = "tooLong";
  else if (!PHONE_RE.test(r.phone)) e.phone = "invalid";

  if (r.email.length > REG_LIMITS.email.max) e.email = "tooLong";
  else if (!EMAIL_RE.test(r.email)) e.email = "invalid";

  if (r.organisation.length < REG_LIMITS.organisation.min) e.organisation = "invalid";
  else if (r.organisation.length > REG_LIMITS.organisation.max) e.organisation = "tooLong";

  if (!r.consent) e.consent = "invalid";
  return e;
}
