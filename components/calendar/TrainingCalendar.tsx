"use client";

import Link from "next/link";
import Script from "next/script";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  Info,
  Languages,
  LoaderCircle,
  MonitorPlay,
  Send,
  Users,
} from "lucide-react";
import type { Dictionary } from "@/content/types";
import type { Locale } from "@/lib/i18n";
import { TRAINING_RULES, todayMY, type Course, type Session } from "@/content/trainings";
import { REG_LIMITS, normaliseRegistration, validateRegistration, type RegErrors, type RegField } from "@/lib/training/validation";
import { cx } from "@/components/ui/primitives";

type T = Dictionary["calendar"];
type Status = "idle" | "submitting" | "success" | "error";
type ServerError = keyof T["form"]["server"];

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const empty = { target: "", regType: "", participants: "", fullName: "", phone: "", email: "", organisation: "", quotation: false, consent: false };

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const asDate = (s: string) => new Date(`${s}T00:00:00Z`);
const isWeekend = (s: string) => [0, 6].includes(asDate(s).getUTCDay());

/** Every date covered by a session (start to end inclusive). */
function sessionDays(s: Session) {
  const out: string[] = [];
  const end = s.endDate && s.endDate > s.date ? s.endDate : s.date;
  for (let d = asDate(s.date); d <= asDate(end) && out.length < 31; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

export function TrainingCalendar({
  locale,
  t,
  courses,
  sessions,
  buildToday,
  privacyHref,
}: {
  locale: Locale;
  t: T;
  courses: Course[];
  sessions: Session[];
  buildToday: string;
  privacyHref: string;
}) {
  const lang = locale === "bm" ? "bm" : "en";
  const intlLocale = locale === "bm" ? "ms-MY" : "en-MY";

  // The page is pre-rendered; refresh "today" in the browser so past sessions drop off.
  const [today, setToday] = useState(buildToday);
  useEffect(() => setToday(todayMY()), []);

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const upcoming = useMemo(
    () => sessions.filter((s) => (s.endDate || s.date) >= today && courseMap.has(s.courseId)).sort((a, b) => a.date.localeCompare(b.date)),
    [sessions, today, courseMap],
  );
  const open = (s: Session) => s.date > today;
  const tbaCourses = courses.filter((c) => !upcoming.some((s) => s.courseId === c.id));

  const dayMap = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of upcoming) for (const d of sessionDays(s)) m.set(d, [...(m.get(d) || []), s]);
    return m;
  }, [upcoming]);

  // Month shown in the calendar: first upcoming session's month, else this month.
  const start = upcoming[0]?.date || today;
  const [month, setMonth] = useState({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 });
  const [highlight, setHighlight] = useState<string | null>(null);

  const fmtDate = (s: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale, { timeZone: "UTC", ...opts }).format(asDate(s));
  const monthLabel = new Intl.DateTimeFormat(intlLocale, { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(Date.UTC(month.y, month.m, 1)));
  // Malay short month names ("Ogos", not Intl's "Ogo").
  const BM_MONTHS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogos", "Sep", "Okt", "Nov", "Dis"];
  const shortMonth = (d: string) => (lang === "bm" ? BM_MONTHS[Number(d.slice(5, 7)) - 1] : fmtDate(d, { month: "short" }));
  const rm = (n: number) => `RM ${n.toLocaleString("en-MY")}`;

  const grid = useMemo(() => {
    const first = new Date(Date.UTC(month.y, month.m, 1));
    const lead = (first.getUTCDay() + 6) % 7; // Monday first
    const days = new Date(Date.UTC(month.y, month.m + 1, 0)).getUTCDate();
    const cells: Array<string | null> = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) cells.push(iso(month.y, month.m, d));
    while (cells.length % 7) cells.push(null);
    return cells;
  }, [month]);

  const shiftMonth = (delta: number) =>
    setMonth(({ y, m }) => {
      const d = new Date(Date.UTC(y, m + delta, 1));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
    });

  /* ---------------- registration form ---------------- */
  const uid = useId();
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<RegErrors>({});
  const [captchaError, setCaptchaError] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [serverError, setServerError] = useState<ServerError | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [token, setToken] = useState("");
  const honeypotRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);

  const targets = [
    ...upcoming.filter(open).map((s) => {
      const c = courseMap.get(s.courseId)!;
      const long = { day: "numeric", month: "long", year: "numeric" } as const;
      const date = !s.endDate
        ? fmtDate(s.date, long)
        : s.endDate.slice(0, 7) === s.date.slice(0, 7)
          ? `${Number(s.date.slice(8))}–${fmtDate(s.endDate, long)}`
          : `${fmtDate(s.date, { day: "numeric", month: "long" })} – ${fmtDate(s.endDate, long)}`;
      return { value: s.id, label: `${c.title[lang]} – ${date} (${isWeekend(s.date) ? t.weekendSeries : t.weekdaySeries})` };
    }),
    ...tbaCourses.map((c) => ({ value: `interest:${c.id}`, label: `${c.title[lang]} – ${t.form.interestSuffix}` })),
  ];
  const targetOk = (v: string) => targets.some((x) => x.value === v);
  const selectedCourse = values.target.startsWith("interest:")
    ? courseMap.get(values.target.slice("interest:".length))
    : courseMap.get(sessions.find((s) => s.id === values.target)?.courseId ?? "");
  const groupInfo = (selectedCourse ?? courses.find((c) => c.group))?.group;
  const groupHint = groupInfo
    ? fill(t.form.participantsHint, { price: groupInfo.price.toLocaleString("en-MY"), max: groupInfo.maxParticipants })
    : null;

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
    if (errors[field as RegField]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const chooseTarget = (value: string) => {
    if (status === "success") {
      widgetId.current = undefined;
      setStartedAt(Date.now());
      setStatus("idle");
    }
    set("target", value);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById(`${uid}-fullName`)?.focus({ preventScroll: true });
    });
  };

  const jumpToSession = (s: Session) => {
    setHighlight(s.id);
    document.getElementById(`session-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => setHighlight(null), 2200);
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setServerError(null);
    const normalised = normaliseRegistration(values);
    const v = validateRegistration(normalised, targetOk);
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
      const res = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...normalised, locale, startedAt, website: honeypotRef.current?.value || "", turnstileToken: token }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true }
        | { ok: false; error: string; fields?: RegErrors; field?: string }
        | null;
      if (res.ok && data && data.ok === true) {
        setStatus("success");
        setValues(empty);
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

  const ids = (f: string) => ({ id: `${uid}-${f}`, errorId: `${uid}-${f}-error` });
  const hasFieldErrors = Object.values(errors).some(Boolean) || captchaError;
  const inputCls = (invalid: boolean) =>
    cx(
      "mt-2 block w-full border-2 bg-white px-4 py-3 text-[1.0625rem] text-ink placeholder:text-muted/70 transition-colors",
      "focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15",
      invalid ? "border-crimson bg-rose-mist/40" : "border-line hover:border-bar-1",
    );
  const label = (f: RegField, text: string) => (
    <label htmlFor={ids(f).id} className="block font-heading text-[0.9375rem] font-bold text-ink">
      {text}
      <span aria-hidden="true" className="ml-1 text-crimson">
        *
      </span>
    </label>
  );
  const errorText = (f: RegField) => {
    const code = errors[f];
    if (!code) return null;
    return (
      <p id={ids(f).errorId} className="mt-2 flex items-start gap-1.5 text-[0.9375rem] font-semibold text-crimson">
        <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
        {code === "tooLong" ? t.form.errors.tooLong : t.form.errors[f]}
      </p>
    );
  };
  const a11y = (f: RegField) => ({
    id: ids(f).id,
    name: f,
    "aria-invalid": errors[f] ? true : undefined,
    "aria-describedby": errors[f] ? ids(f).errorId : undefined,
  });

  const notice = t.notice.map((n) => fill(n, { min: TRAINING_RULES.minParticipants, days: TRAINING_RULES.confirmDaysBefore }));

  const CourseFacts = ({ c, s }: { c: Course; s?: Session }) => (
    <>
    {c.note && (
      <p className="mt-3 flex items-start gap-2 border-l-4 border-[#c9a24a] bg-paper px-3 py-2 text-[0.9375rem] font-semibold text-ink">
        <Info aria-hidden="true" size={17} className="mt-0.5 shrink-0 text-brand" />
        {c.note[lang]}
      </p>
    )}
    <dl className="mt-4 grid gap-x-6 gap-y-2 text-[0.9375rem] sm:grid-cols-2">
      <div className="flex items-center gap-2">
        <MonitorPlay aria-hidden="true" size={17} className="shrink-0 text-brand" />
        <dt className="sr-only">{t.mode}</dt>
        <dd>{c.mode[lang]}</dd>
      </div>
      <div className="flex items-center gap-2">
        <CalendarDays aria-hidden="true" size={17} className="shrink-0 text-brand" />
        <dt className="sr-only">{t.duration}</dt>
        <dd>{c.duration[lang]}</dd>
      </div>
      {s?.time && (
        <div className="flex items-center gap-2">
          <Clock aria-hidden="true" size={17} className="shrink-0 text-brand" />
          <dt className="sr-only">{t.time}</dt>
          <dd>{s.time[lang]}</dd>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Languages aria-hidden="true" size={17} className="shrink-0 text-brand" />
        <dt className="sr-only">{t.language}</dt>
        <dd>{c.language[lang]}</dd>
      </div>
    </dl>
    </>
  );

  const Fees = ({ c }: { c: Course }) => (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      <p>
        <span className="font-heading text-2xl font-extrabold text-brand">{rm(c.fee)}</span>{" "}
        <span className="text-[0.9375rem] text-muted">{t.perParticipant}</span>
      </p>
      {c.group && (
        <p className="flex items-center gap-2 text-[0.9375rem]">
          <Users aria-hidden="true" size={17} className="shrink-0 text-brand" />
          <span>
            <span className="font-semibold">{t.groupLabel}:</span>{" "}
            {fill(t.groupValue, { price: c.group.price.toLocaleString("en-MY"), max: c.group.maxParticipants })}
          </span>
        </p>
      )}
    </div>
  );

  return (
    <>
      {/* Calendar + notice */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-14">
        <section aria-label={t.calendarLabel} className="lg:col-span-6">
          <div className="border border-line bg-white">
            <div className="flex items-center justify-between border-b border-line px-4 py-2 sm:px-5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label={t.prevMonth}
                className="flex h-11 w-11 items-center justify-center text-brand hover:bg-rose-mist"
              >
                <ChevronLeft aria-hidden="true" size={22} />
              </button>
              <h2 aria-live="polite" className="font-heading text-base font-extrabold uppercase tracking-[0.1em] text-ink">
                {monthLabel}
              </h2>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label={t.nextMonth}
                className="flex h-11 w-11 items-center justify-center text-brand hover:bg-rose-mist"
              >
                <ChevronRight aria-hidden="true" size={22} />
              </button>
            </div>
            <div className="p-3 sm:p-4">
              <div className="grid grid-cols-7 text-center font-heading text-[0.75rem] font-extrabold uppercase tracking-[0.08em] text-muted sm:text-[0.8125rem]">
                {t.weekdays.map((w) => (
                  <div key={w} className="py-1.5">
                    {w}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {grid.map((d, i) => {
                  if (!d) return <div key={`e${i}`} aria-hidden="true" />;
                  const list = dayMap.get(d);
                  const isToday = d === today;
                  const dayNum = Number(d.slice(8));
                  if (!list)
                    return (
                      <div
                        key={d}
                        className={cx(
                          "flex h-10 items-center justify-center text-[0.9375rem] sm:h-11",
                          d < today ? "text-muted/50" : "text-ink",
                          isToday && "border-2 border-brand font-bold",
                        )}
                      >
                        {dayNum}
                      </div>
                    );
                  const names = list.map((s) => courseMap.get(s.courseId)!.title[lang]).join(", ");
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => jumpToSession(list[0])}
                      title={names}
                      aria-label={`${fmtDate(d, { day: "numeric", month: "long", year: "numeric" })}: ${names}`}
                      className="relative flex h-10 items-center justify-center bg-brand text-[0.9375rem] font-extrabold text-white transition-colors hover:bg-brand-deep sm:h-11"
                    >
                      {dayNum}
                      {list.length > 1 && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 flex items-center gap-2 text-[0.8125rem] text-muted">
                <span aria-hidden="true" className="inline-block h-3.5 w-3.5 bg-brand" />
                {t.legend}
              </p>
            </div>
          </div>
        </section>

        <aside className="lg:col-span-6">
          <div className="border-l-[6px] border-brand bg-rose-mist/60 p-6 sm:p-8">
            <h2 className="flex items-center gap-2 font-heading text-[0.9375rem] font-extrabold tracking-[0.14em] text-brand">
              <Info aria-hidden="true" size={20} />
              {t.noticeHeading}
            </h2>
            <ul className="mt-5 space-y-4">
              {notice.map((n) => (
                <li key={n} className="flex gap-3 text-[1.0625rem] leading-relaxed text-ink">
                  <span aria-hidden="true" className="mt-2.5 h-2 w-2 shrink-0 rotate-45 bg-brand" />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {/* Upcoming sessions */}
      <section aria-labelledby="upcoming" className="mt-14 md:mt-16">
        <h2 id="upcoming" className="font-heading text-[0.9375rem] font-extrabold tracking-[0.14em] text-brand">
          {t.listHeading}
        </h2>
        {upcoming.length === 0 ? (
          <p className="mt-5 border border-line bg-paper p-6 text-ink/85">{t.noneScheduled}</p>
        ) : (
          <ul className="mt-5 max-w-5xl space-y-3">
            {upcoming.map((s) => {
              const c = courseMap.get(s.courseId)!;
              const isOpen = open(s);
              const weekend = isWeekend(s.date);
              const facts = [c.mode[lang], c.duration[lang], s.time?.[lang], c.language[lang]].filter(Boolean).join(" · ");
              return (
                <li
                  key={s.id}
                  id={`session-${s.id}`}
                  className={cx(
                    "grid scroll-mt-28 grid-cols-[4.75rem_1fr] border bg-white transition-colors sm:grid-cols-[5.5rem_1fr] md:h-36",
                    highlight === s.id ? "border-brand bg-rose-mist/60" : "border-line",
                  )}
                >
                  <div className="flex flex-col items-center justify-center bg-brand px-2 py-3 text-center text-white">
                    <span className="font-heading text-[0.6875rem] font-extrabold uppercase tracking-[0.12em] text-white/80">
                      {fmtDate(s.date, { weekday: "short" })}
                    </span>
                    <span className="whitespace-nowrap font-heading text-[1.5rem] font-extrabold leading-none sm:text-[1.75rem]">
                      {fmtDate(s.date, { day: "numeric" })}
                      {s.endDate && <span className="text-sm sm:text-base">–{fmtDate(s.endDate, { day: "numeric" })}</span>}
                    </span>
                    <span className="mt-0.5 font-heading text-[0.6875rem] font-extrabold uppercase tracking-[0.08em]">
                      {shortMonth(s.date)} {s.date.slice(0, 4)}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-6 md:px-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 md:flex-nowrap">
                        <h3 className="font-heading text-[1.0625rem] font-extrabold leading-snug text-ink md:truncate">{c.title[lang]}</h3>
                        <span
                          className={cx(
                            "shrink-0 px-2 py-0.5 font-heading text-[0.6875rem] font-extrabold uppercase tracking-[0.08em]",
                            weekend ? "bg-[#c9a24a] text-brand-deep" : "bg-rose-mist text-brand",
                          )}
                        >
                          {weekend ? t.weekendSeries : t.weekdaySeries}
                        </span>
                      </div>
                      <p className="mt-0.5 hidden text-[0.875rem] leading-snug text-ink/80 sm:block md:line-clamp-2" title={c.subtitle[lang]}>{c.subtitle[lang]}</p>
                      <p className="mt-1 text-[0.8125rem] text-muted md:truncate">{facts}</p>
                      {c.note && (
                        <p className="mt-1 flex items-start gap-1.5 text-[0.8125rem] font-semibold text-brand md:items-center" title={c.note[lang]}>
                          <Info aria-hidden="true" size={14} className="mt-0.5 shrink-0 md:mt-0" />
                          <span className="md:truncate">{c.note[lang]}</span>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 md:shrink-0 md:flex-nowrap md:justify-end">
                      <div className="md:text-right">
                        <p className="whitespace-nowrap">
                          <span className="font-heading text-lg font-extrabold text-brand">{rm(c.fee)}</span>{" "}
                          <span className="text-[0.8125rem] text-muted">{t.perParticipant}</span>
                        </p>
                        {c.group && (
                          <p className="text-[0.75rem] text-muted md:whitespace-nowrap">
                            {t.groupLabel}: {rm(c.group.price)} / {c.group.maxParticipants} pax
                          </p>
                        )}
                      </div>
                      {isOpen ? (
                        <button type="button" onClick={() => chooseTarget(s.id)} className="btn btn-primary min-h-10 shrink-0 px-4 text-[0.8125rem]">
                          {t.register}
                        </button>
                      ) : (
                        <span className="shrink-0 text-[0.875rem] font-semibold text-muted">{t.closed}</span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Courses without dates */}
      {tbaCourses.length > 0 && (
        <section aria-labelledby="tba" className="mt-14 md:mt-16">
          <h2 id="tba" className="font-heading text-[0.9375rem] font-extrabold tracking-[0.14em] text-brand">
            {t.coursesHeading}
          </h2>
          <ul className="mt-5 grid gap-5 md:grid-cols-2">
            {tbaCourses.map((c) => (
              <li key={c.id} className="flex flex-col border border-line border-t-[6px] border-t-brand bg-white p-6 sm:p-7">
                <p className="font-heading text-[0.8125rem] font-extrabold uppercase tracking-[0.14em] text-muted">{t.tba}</p>
                <h3 className="mt-2 font-heading text-xl font-extrabold text-ink">{c.title[lang]}</h3>
                <p className="mt-1 text-ink/85">{c.subtitle[lang]}</p>
                <CourseFacts c={c} />
                <div className="mt-auto pt-5">
                  <div className="flex flex-col gap-4 border-t border-line pt-5">
                    <Fees c={c} />
                    <button type="button" onClick={() => chooseTarget(`interest:${c.id}`)} className="btn btn-outline self-start">
                      {t.registerInterest}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Registration form */}
      <section aria-labelledby="register-heading" className="mt-14 scroll-mt-24 md:mt-16" ref={formRef} id="register">
        <div className="border-t-[6px] border-brand bg-white pt-7 lg:border lg:border-t-[6px] lg:border-line lg:border-t-brand lg:p-10">
          <h2 id="register-heading" className="type-card">
            {t.form.heading}
          </h2>

          {status === "success" ? (
            <div ref={successRef} tabIndex={-1} role="status" className="mt-6 bg-paper p-8 focus:outline-none md:p-10">
              <CircleCheck aria-hidden="true" size={44} className="text-brand" />
              <h3 className="mt-5 font-heading text-2xl font-extrabold leading-tight text-ink">{t.form.successHeading}</h3>
              <p className="mt-3 text-ink/85">{fill(t.form.successText, { min: TRAINING_RULES.minParticipants })}</p>
              <button
                type="button"
                className="btn btn-outline mt-8"
                onClick={() => {
                  widgetId.current = undefined;
                  setStartedAt(Date.now());
                  setStatus("idle");
                }}
              >
                {t.form.sendAnother}
              </button>
            </div>
          ) : (
            <form noValidate onSubmit={onSubmit} className="mt-6 space-y-6" aria-describedby={`${uid}-required`}>
              {TURNSTILE_SITE_KEY && (
                <Script
                  src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
                  strategy="afterInteractive"
                  onReady={renderTurnstile}
                />
              )}
              <p id={`${uid}-required`} className="text-[0.9375rem] text-muted">
                {t.form.requiredNote}
              </p>

              {status === "error" && (hasFieldErrors || serverError) && (
                <div ref={summaryRef} tabIndex={-1} role="alert" className="flex gap-3 border-l-4 border-crimson bg-rose-mist/60 p-4 focus:outline-none">
                  <CircleAlert aria-hidden="true" size={22} className="mt-0.5 shrink-0 text-crimson" />
                  <p className="font-semibold text-ink">{serverError ? t.form.server[serverError] : t.form.errorSummary}</p>
                </div>
              )}

              <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label htmlFor={`${uid}-website`}>Website</label>
                <input ref={honeypotRef} id={`${uid}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" />
              </div>

              <div>
                {label("target", t.form.target)}
                <select
                  {...a11y("target")}
                  required
                  value={values.target}
                  onChange={(e) => set("target", e.target.value)}
                  className={cx(inputCls(!!errors.target), "appearance-none bg-[length:20px] bg-[right_1rem_center] bg-no-repeat pr-12")}
                  style={{
                    backgroundImage:
                      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%235f0718' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
                  }}
                >
                  <option value="" disabled>
                    {t.form.targetPlaceholder}
                  </option>
                  {targets.map((x) => (
                    <option key={x.value} value={x.value}>
                      {x.label}
                    </option>
                  ))}
                </select>
                {errorText("target")}
              </div>

              <fieldset aria-describedby={errors.regType ? ids("regType").errorId : undefined}>
                <legend className="font-heading text-[0.9375rem] font-bold text-ink">
                  {t.form.regType}
                  <span aria-hidden="true" className="ml-1 text-crimson">
                    *
                  </span>
                </legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  {(["individual", "group"] as const).map((kind) => {
                    const checked = values.regType === kind;
                    return (
                      <label
                        key={kind}
                        className={cx(
                          "flex cursor-pointer items-start gap-3 border-2 p-4 transition-colors focus-within:ring-4 focus-within:ring-brand/15",
                          checked ? "border-brand bg-rose-mist/50" : errors.regType ? "border-crimson" : "border-line hover:border-bar-1",
                        )}
                      >
                        <input
                          type="radio"
                          name="regType"
                          value={kind}
                          checked={checked}
                          onChange={() => {
                            set("regType", kind);
                            if (errors.participants) setErrors((e) => ({ ...e, participants: undefined }));
                          }}
                          className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-brand)]"
                        />
                        <span>
                          <span className="flex items-center gap-2 font-heading font-extrabold text-ink">
                            {kind === "group" && <Users aria-hidden="true" size={18} className="text-brand" />}
                            {kind === "individual" ? t.form.individual : t.form.group}
                          </span>
                          <span className="mt-0.5 block text-[0.9375rem] text-muted">
                            {kind === "individual" ? t.form.individualHint : t.form.groupHint}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {errorText("regType")}
              </fieldset>

              {values.regType === "group" && (
                <div>
                  {label("participants", t.form.participants)}
                  {groupHint && (
                    <p id={`${uid}-participants-hint`} className="mt-1 text-[0.9375rem] text-muted">
                      {groupHint}
                    </p>
                  )}
                  <input
                    {...a11y("participants")}
                    aria-describedby={cx(errors.participants && ids("participants").errorId, groupHint && `${uid}-participants-hint`) || undefined}
                    type="number"
                    inputMode="numeric"
                    min={REG_LIMITS.participants.min}
                    max={REG_LIMITS.participants.max}
                    step={1}
                    required
                    value={values.participants}
                    onChange={(e) => set("participants", e.target.value)}
                    className={cx(inputCls(!!errors.participants), "sm:max-w-xs")}
                  />
                  {errorText("participants")}
                </div>
              )}

              <div className="grid gap-6 sm:grid-cols-2">
                <div>
                  {label("fullName", values.regType === "group" ? t.form.contactName : t.form.fullName)}
                  <input
                    {...a11y("fullName")}
                    type="text"
                    autoComplete="name"
                    required
                    maxLength={REG_LIMITS.fullName.max}
                    value={values.fullName}
                    onChange={(e) => set("fullName", e.target.value)}
                    className={inputCls(!!errors.fullName)}
                  />
                  {errorText("fullName")}
                </div>
                <div>
                  {label("phone", t.form.phone)}
                  <input
                    {...a11y("phone")}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    maxLength={REG_LIMITS.phone.max}
                    value={values.phone}
                    onChange={(e) => set("phone", e.target.value)}
                    className={inputCls(!!errors.phone)}
                  />
                  {errorText("phone")}
                </div>
                <div>
                  {label("email", t.form.email)}
                  <input
                    {...a11y("email")}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    required
                    maxLength={REG_LIMITS.email.max}
                    value={values.email}
                    onChange={(e) => set("email", e.target.value)}
                    className={inputCls(!!errors.email)}
                  />
                  {errorText("email")}
                </div>
                <div>
                  {label("organisation", t.form.organisation)}
                  <input
                    {...a11y("organisation")}
                    type="text"
                    autoComplete="organization"
                    required
                    maxLength={REG_LIMITS.organisation.max}
                    value={values.organisation}
                    onChange={(e) => set("organisation", e.target.value)}
                    className={inputCls(!!errors.organisation)}
                  />
                  {errorText("organisation")}
                </div>
              </div>

              <div className="border-2 border-line bg-paper p-4">
                <div className="flex items-start gap-3">
                  <input
                    id={`${uid}-quotation`}
                    name="quotation"
                    type="checkbox"
                    checked={values.quotation}
                    onChange={(e) => set("quotation", e.target.checked)}
                    aria-describedby={`${uid}-quotation-hint`}
                    className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-brand)]"
                  />
                  <label htmlFor={`${uid}-quotation`} className="cursor-pointer">
                    <span className="block font-heading font-extrabold text-ink">{t.form.quotation}</span>
                    <span id={`${uid}-quotation-hint`} className="mt-0.5 block text-[0.9375rem] text-muted">
                      {t.form.quotationHint}
                    </span>
                  </label>
                </div>
              </div>

              <p className="flex gap-2 text-[0.9375rem] text-ink/85">
                <Info aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-brand" />
                <span>{notice.join(" ")}</span>
              </p>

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
                    {t.form.consent}{" "}
                    <Link href={privacyHref} className="font-semibold text-brand underline underline-offset-4" target="_blank">
                      {t.form.consentLink}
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
                      {t.form.errors.captcha}
                    </p>
                  )}
                </div>
              )}

              <button type="submit" disabled={status === "submitting"} className="btn btn-primary w-full disabled:cursor-wait disabled:opacity-80 sm:w-auto">
                {status === "submitting" ? (
                  <>
                    <LoaderCircle aria-hidden="true" size={18} className="animate-spin" />
                    <span>{t.form.submitting}</span>
                  </>
                ) : (
                  <>
                    <span>{t.form.submit}</span>
                    <Send aria-hidden="true" size={18} />
                  </>
                )}
              </button>
              <p aria-live="polite" className="sr-only">
                {status === "submitting" ? t.form.submitting : ""}
              </p>
            </form>
          )}
        </div>
      </section>
    </>
  );
}
