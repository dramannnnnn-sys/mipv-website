import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, href, isLocale } from "@/lib/i18n";
import { breadcrumbJsonLd, buildMetadata } from "@/lib/seo";
import { courses, sessions, todayMY } from "@/content/trainings";
import { Container } from "@/components/ui/primitives";
import { PageHero } from "@/components/ui/PageHero";
import { TrainingCalendar } from "@/components/calendar/TrainingCalendar";
import { JsonLd } from "@/components/seo/JsonLd";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  return isLocale(lang) ? buildMetadata(lang, "calendar", "calendar") : {};
}

export default async function CalendarPage({ params }: Props) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = getDictionary(lang);
  const c = dict.calendar;

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd(lang, [
          { name: dict.common.home, path: href(lang) },
          { name: dict.meta.pages.calendar.title, path: href(lang, "calendar") },
        ])}
      />
      <PageHero
        heading={c.heading}
        subheading={c.subheading}
        intro={c.intro}
        breadcrumbLabel={dict.common.breadcrumbLabel}
        breadcrumb={{ home: { label: dict.common.home, href: href(lang) }, current: c.heading }}
      />
      <section className="py-14 md:py-20">
        <Container>
          <TrainingCalendar
            locale={lang}
            t={c}
            courses={courses}
            sessions={sessions}
            buildToday={todayMY()}
            privacyHref={href(lang, "privacy")}
          />
        </Container>
      </section>
    </>
  );
}
