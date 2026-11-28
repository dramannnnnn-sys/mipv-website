"use client";

import Link from "next/link";
import Script from "next/script";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleAlert, CircleCheck, FileText, LoaderCircle, Send, Upload, X } from "lucide-react";
import type { Dictionary } from "@/content/types";
import type { Locale } from "@/lib/i18n";
import { JOIN_LIMITS, RESUME_ACCEPT, normaliseJoin, validateJoin, type JoinErrors, type JoinField } from "@/lib/join/validation";
import { cx } from "@/components/ui/primitives";

type Status = "idle" | "submitting" | "success" | "error";
type ServerError = keyof Dictionary["join"]["form"]["server"];

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const empty = { fullName: "", email: "", phone: "", pitch: "", consent: false };

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function JoinForm({ locale, t, privacyHref }: { locale: Locale; t: Dictionary["join"]["form"]; privacyHref: string }) {
  const uid = useId();
  const [values, setValues] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<JoinErrors>({});
  const [captchaError, setCaptchaError] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [serverError, setServerError] = useState<ServerError | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [token, setToken] = useState("");
  const honeypotRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);

  const renderTurnstile = useCallback(() => {
    if (!TURNSTILE_SITE_KEY || !window.turnstile || !turnstileRef.current || widgetId.current) return;
    widgetId.current = window.turnstile.render(turnstileRef.current, {
      sitekey: TURNSTILE_SITE_KEY,
      language: locale === "bm" ? "ms" : "en",
      theme: "light",
      callback: (tok: string) => {
        setToken(tok);
        setCaptchaError(false);
      },
      "expired-callback": () => setToken(""),
      "error-callback": () => setToken(""),
    });
  }, [locale]);

  useEffect(() => {
    renderTurnstile();
  }, [renderTurnstile, status]);

  const set = (field: keyof typeof empty, value: string | boolean) => {
    setValues((v) => ({ ...v, [field]: value }));
    if (errors[field as JoinField]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const pickFile = (f: File | null) => {
    setFile(f);
    setErrors((e) => ({ ...e, resume: undefined }));
    if (f) {
      const v = validateJoin(normaliseJoin(values), { name: f.name, size: f.size });
      if (v.resume) setErrors((e) => ({ ...e, resume: v.resume }));
    }
  };

  const msg = (field: JoinField) => {
    const code = errors[field];
    if (!code) return null;
    if (code === "tooLong") return t.errors.tooLong;
    if (code === "size") return t.errors.resumeSize;
    return t.errors[field];
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setServerError(null);
    const normalised = normaliseJoin(values);
    const v = validateJoin(normalised, file ? { name: file.name, size: file.size } : null);
    const needsCaptcha = Boolean(TURNSTILE_SITE_KEY) && !token;
    setErrors(v);
    setCaptchaError(needsCaptcha);
    if (Object.keys(v).length > 0 || needsCaptcha) {
      setStatus("error");
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }

    setStatus("submitting");
    try {
      const body = new FormData();
      body.set("fullName", normalised.fullName);
      body.set("email", normalised.email);
      body.set("phone", normalised.phone);
      body.set("pitch", normalised.pitch);
      body.set("consent", normalised.consent ? "true" : "false");
      body.set("resume", file!, file!.name);
      body.set("locale", locale);
      body.set("startedAt", String(startedAt));
      body.set("website", honeypotRef.current?.value || "");
      body.set("turnstileToken", token);

      const res = await fetch("/api/join", { method: "POST", body });
      const data = (await res.json().catch(() => null)) as
        | { ok: true }
        | { ok: false; error: string; fields?: JoinErrors; field?: string }
        | null;

      // Show success ONLY when the server confirms the email was accepted.
      if (res.ok && data && data.ok === true) {
        setStatus("success");
        setValues(empty);
        setFile(null);
        setErrors({});
        requestAnimationFrame(() => successRef.current?.focus());
        return;
      }

      const code = data && data.ok === false ? data.error : "";
      if (code === "validation" && data && "fields" in data && data.fields) setErrors(data.fields);
      if (data && "field" in data && data.field === "captcha") setCaptchaError(true);
      setServerError(
        code === "validation"
          ? null
          : code === "not_configured"
            ? "notConfigured"
            : code === "rate_limited"
              ? "rateLimited"
              : code === "rejected"
                ? "rejected"
                : "failed",
      );
      setStatus("error");
      requestAnimationFrame(() => summaryRef.current?.focus());
    } catch {
      setServerError("network");
      setStatus("error");
      requestAnimationFrame(() => summaryRef.current?.focus());
    } finally {
      if (TURNSTILE_SITE_KEY && window.turnstile) {
        window.turnstile.reset(widgetId.current);
        setToken("");
      }
    }
  }

  if (status === "success") {
    return (
      <div ref={successRef} tabIndex={-1} role="status" className="border-t-[6px] border-brand bg-paper p-8 focus:outline-none md:p-10">
        <CircleCheck aria-hidden="true" size={44} className="text-brand" />
        <h3 className="mt-5 font-heading text-2xl font-extrabold leading-tight text-ink">{t.successHeading}</h3>
        <p className="mt-3 text-ink/85">{t.successText}</p>
        <button
          type="button"
          className="btn btn-outline mt-8"
          onClick={() => {
            widgetId.current = undefined;
            setStartedAt(Date.now());
            setStatus("idle");
          }}
        >
          {t.sendAnother}
        </button>
      </div>
    );
  }

  const ids = (f: string) => ({ id: `${uid}-${f}`, errorId: `${uid}-${f}-error`, hintId: `${uid}-${f}-hint` });
  const hasFieldErrors = Object.values(errors).some(Boolean) || captchaError;

  const inputCls = (invalid: boolean) =>
    cx(
      "mt-2 block w-full border-2 bg-white px-4 py-3 text-[1.0625rem] text-ink placeholder:text-muted/70 transition-colors",
      "focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15",
      invalid ? "border-crimson bg-rose-mist/40" : "border-line hover:border-bar-1",
    );

  const label = (f: JoinField, text: string) => (
    <label htmlFor={ids(f).id} className="block font-heading text-[0.9375rem] font-bold text-ink">
      {text}
      <span aria-hidden="true" className="ml-1 text-crimson">
        *
      </span>
    </label>
  );

  const errorText = (f: JoinField) => {
    const m = msg(f);
    return m ? (
      <p id={ids(f).errorId} className="mt-2 flex items-start gap-1.5 text-[0.9375rem] font-semibold text-crimson">
        <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
        {m}
      </p>
    ) : null;
  };

  const a11y = (f: JoinField, hint = false) => ({
    id: ids(f).id,
    name: f,
    "aria-invalid": errors[f] ? true : undefined,
    "aria-describedby": cx(errors[f] && ids(f).errorId, hint && ids(f).hintId) || undefined,
  });

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-6" aria-describedby={`${uid}-required`}>
      {TURNSTILE_SITE_KEY && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
          onReady={renderTurnstile}
        />
      )}

      <p id={`${uid}-required`} className="text-[0.9375rem] text-muted">
        {t.requiredNote}
      </p>

      {status === "error" && (hasFieldErrors || serverError) && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="flex gap-3 border-l-4 border-crimson bg-rose-mist/60 p-4 focus:outline-none">
          <CircleAlert aria-hidden="true" size={22} className="mt-0.5 shrink-0 text-crimson" />
          <p className="font-semibold text-ink">{serverError ? t.server[serverError] : t.errorSummary}</p>
        </div>
      )}

      {/* Honeypot: hidden from people and assistive technology; bots tend to fill it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor={`${uid}-website`}>Website</label>
        <input ref={honeypotRef} id={`${uid}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div>
        {label("fullName", t.fullName)}
        <input
          {...a11y("fullName")}
          type="text"
          autoComplete="name"
          required
          maxLength={JOIN_LIMITS.fullName.max}
          value={values.fullName}
          onChange={(e) => set("fullName", e.target.value)}
          className={inputCls(!!errors.fullName)}
        />
        {errorText("fullName")}
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          {label("email", t.email)}
          <input
            {...a11y("email")}
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            maxLength={JOIN_LIMITS.email.max}
            value={values.email}
            onChange={(e) => set("email", e.target.value)}
            className={inputCls(!!errors.email)}
          />
          {errorText("email")}
        </div>
        <div>
          {label("phone", t.phone)}
          <input
            {...a11y("phone")}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            maxLength={JOIN_LIMITS.phone.max}
            value={values.phone}
            onChange={(e) => set("phone", e.target.value)}
            className={inputCls(!!errors.phone)}
          />
          {errorText("phone")}
        </div>
      </div>

      {/* Resume upload */}
      <div>
        {label("resume", t.resume)}
        <p id={ids("resume").hintId} className="mt-1 text-[0.9375rem] text-muted">
          {t.resumeHint}
        </p>
        <div
          className={cx(
            "mt-2 flex flex-col gap-3 border-2 border-dashed p-4 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/15 sm:flex-row sm:items-center",
            errors.resume ? "border-crimson bg-rose-mist/40" : "border-line bg-paper",
          )}
        >
          <input
            ref={fileRef}
            {...a11y("resume", true)}
            type="file"
            accept={RESUME_ACCEPT}
            required
            className="sr-only"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          />
          <label htmlFor={ids("resume").id} className="btn btn-outline shrink-0 cursor-pointer">
            <Upload aria-hidden="true" size={18} />
            {t.resumeChoose}
          </label>
          {file ? (
            <span className="flex min-w-0 flex-1 items-center gap-2 text-ink">
              <FileText aria-hidden="true" size={20} className="shrink-0 text-brand" />
              <span className="min-w-0 truncate font-semibold">{file.name}</span>
              <span className="shrink-0 text-[0.875rem] text-muted">({formatSize(file.size)})</span>
              <button
                type="button"
                onClick={() => {
                  pickFile(null);
                  if (fileRef.current) fileRef.current.value = "";
                }}
                className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center text-muted hover:text-crimson"
                aria-label={`${t.resumeNone}: ${file.name}`}
              >
                <X aria-hidden="true" size={18} />
              </button>
            </span>
          ) : (
            <span className="text-muted">{t.resumeNone}</span>
          )}
        </div>
        {errorText("resume")}
      </div>

      <div>
        {label("pitch", t.pitch)}
        <p id={ids("pitch").hintId} className="mt-1 text-[0.9375rem] text-muted">
          {t.pitchHint}
        </p>
        <textarea
          {...a11y("pitch", true)}
          required
          rows={7}
          maxLength={JOIN_LIMITS.pitch.max}
          value={values.pitch}
          onChange={(e) => set("pitch", e.target.value)}
          className={cx(inputCls(!!errors.pitch), "min-h-44 resize-y")}
        />
        <div className="flex items-start justify-between gap-4">
          {errorText("pitch") || <span />}
          <span aria-hidden="true" className="mt-2 text-[0.8125rem] tabular-nums text-muted">
            {values.pitch.length}/{JOIN_LIMITS.pitch.max}
          </span>
        </div>
      </div>

      <div>
        <div className="flex items-start gap-3">
          <input
            id={ids("consent").id}
            name="consent"
            type="checkbox"
            checked={values.consent}
            onChange={(e) => set("consent", e.target.checked)}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? ids("consent").errorId : undefined}
            className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-brand)]"
          />
          <label htmlFor={ids("consent").id} className="text-[1rem] leading-relaxed text-ink">
            {t.consent}{" "}
            <Link href={privacyHref} className="font-semibold text-brand underline underline-offset-4" target="_blank">
              {t.consentLink}
            </Link>
            .
          </label>
        </div>
        {errorText("consent")}
      </div>

      {TURNSTILE_SITE_KEY && (
        <div>
          <div ref={turnstileRef} />
          {captchaError && (
            <p className="mt-2 flex items-start gap-1.5 text-[0.9375rem] font-semibold text-crimson">
              <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
              {t.errors.captcha}
            </p>
          )}
        </div>
      )}

      <button type="submit" disabled={status === "submitting"} className="btn btn-primary w-full disabled:cursor-wait disabled:opacity-80 sm:w-auto">
        {status === "submitting" ? (
          <>
            <LoaderCircle aria-hidden="true" size={18} className="animate-spin" />
            <span>{t.submitting}</span>
          </>
        ) : (
          <>
            <span>{t.submit}</span>
            <Send aria-hidden="true" size={18} />
          </>
        )}
      </button>
      <p aria-live="polite" className="sr-only">
        {status === "submitting" ? t.submitting : ""}
      </p>
    </form>
  );
}
