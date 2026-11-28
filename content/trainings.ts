/**
 * MIPV training calendar data.
 *
 * HOW TO UPDATE
 * - `courses`: the training programmes MIPV offers (title, fees, format).
 * - `sessions`: scheduled dates for a course. Add one entry per run:
 *     { id: "iso9001-2027-01-15", courseId: "iso9001-2026", date: "2027-01-15" }
 *   `id` must be unique; `date` / `endDate` use YYYY-MM-DD (Malaysia time).
 *   Past sessions are hidden automatically and registration closes the day
 *   before the session starts.
 * - A course with no upcoming session still appears, marked "dates to be
 *   announced", and visitors can register their interest.
 */

export type Bilingual = { en: string; bm: string };

export type Course = {
  id: string;
  title: Bilingual; // e.g. the standard: "MS ISO 9001:2026"
  subtitle: Bilingual;
  mode: Bilingual;
  duration: Bilingual;
  language: Bilingual;
  /** Fee per participant in RM. */
  fee: number;
  /** Optional group bundle. */
  group?: { price: number; maxParticipants: number };
};

export type Session = {
  id: string;
  courseId: string;
  date: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD, for multi-day courses
  time?: Bilingual; // e.g. { en: "9.00 am – 5.00 pm", bm: "9.00 pagi – 5.00 petang" }
};

export const courses: Course[] = [
  {
    id: "iso9001-2026",
    title: { en: "MS ISO 9001:2026", bm: "MS ISO 9001:2026" },
    subtitle: {
      en: "Introduction and Understanding of Quality Management System (QMS)",
      bm: "Pengenalan dan Pemahaman Sistem Pengurusan Kualiti (QMS)",
    },
    mode: { en: "Live online", bm: "Dalam talian secara langsung" },
    duration: { en: "1 day", bm: "1 hari" },
    language: { en: "English / Bahasa Melayu", bm: "Bahasa Melayu / Inggeris" },
    fee: 325,
    group: { price: 3000, maxParticipants: 20 },
  },
  {
    id: "iso45001-2018",
    title: { en: "MS ISO 45001:2018", bm: "MS ISO 45001:2018" },
    subtitle: {
      en: "Introduction and Understanding of Occupational Health and Safety Management System (OH&SMS)",
      bm: "Pengenalan dan Pemahaman Sistem Pengurusan Keselamatan dan Kesihatan Pekerjaan (OH&SMS)",
    },
    mode: { en: "Live online", bm: "Dalam talian secara langsung" },
    duration: { en: "1 day", bm: "1 hari" },
    language: { en: "English / Bahasa Melayu", bm: "Bahasa Melayu / Inggeris" },
    fee: 325,
    group: { price: 3000, maxParticipants: 20 },
  },
];

const FULL_DAY: Bilingual = { en: "9.00 am – 5.00 pm", bm: "9.00 pagi – 5.00 petang" };

/**
 * Scheduled sessions.
 * ISO 9001: every 3 months from February 2027, two series per month —
 * a weekday (Wednesday) and a weekend (Saturday) — chosen away from
 * Malaysian public holidays and long weekends.
 */
export const sessions: Session[] = [
  { id: "iso9001-2027-02-17", courseId: "iso9001-2026", date: "2027-02-17", time: FULL_DAY }, // Wednesday (weekday series)
  { id: "iso9001-2027-02-20", courseId: "iso9001-2026", date: "2027-02-20", time: FULL_DAY }, // Saturday (weekend series)
  { id: "iso9001-2027-05-05", courseId: "iso9001-2026", date: "2027-05-05", time: FULL_DAY }, // Wednesday (weekday series)
  { id: "iso9001-2027-05-08", courseId: "iso9001-2026", date: "2027-05-08", time: FULL_DAY }, // Saturday (weekend series)
  { id: "iso9001-2027-08-04", courseId: "iso9001-2026", date: "2027-08-04", time: FULL_DAY }, // Wednesday (weekday series)
  { id: "iso9001-2027-08-07", courseId: "iso9001-2026", date: "2027-08-07", time: FULL_DAY }, // Saturday (weekend series)
  { id: "iso9001-2027-11-10", courseId: "iso9001-2026", date: "2027-11-10", time: FULL_DAY }, // Wednesday (weekday series)
  { id: "iso9001-2027-11-13", courseId: "iso9001-2026", date: "2027-11-13", time: FULL_DAY }, // Saturday (weekend series)
];

/** Minimum participants for a session to run, and when it is confirmed. */
export const TRAINING_RULES = { minParticipants: 5, confirmDaysBefore: 7 } as const;

/* ---------- helpers (shared by the page and the registration API) ---------- */

export function todayMY(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(now);
}

export function courseById(id: string) {
  return courses.find((c) => c.id === id);
}

/** Registration is open until the day before the session starts. */
export function isOpen(s: Session, today = todayMY()) {
  return s.date > today;
}

export function upcomingSessions(today = todayMY()) {
  return sessions
    .filter((s) => (s.endDate || s.date) >= today && courseById(s.courseId))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Value used by the registration form: a session id, or "interest:<courseId>". */
export type RegistrationTarget = { kind: "session"; session: Session; course: Course } | { kind: "interest"; course: Course };

export function resolveTarget(value: string, today = todayMY()): RegistrationTarget | null {
  if (value.startsWith("interest:")) {
    const course = courseById(value.slice("interest:".length));
    return course ? { kind: "interest", course } : null;
  }
  const session = sessions.find((s) => s.id === value);
  const course = session && courseById(session.courseId);
  if (!session || !course || !isOpen(session, today)) return null;
  return { kind: "session", session, course };
}
