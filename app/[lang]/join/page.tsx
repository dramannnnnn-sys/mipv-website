import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Mail } from "lucide-react";
import { getDictionary, href, isLocale } from "@/lib/i18n";
import { breadcrumbJsonLd, buildMetadata } from "@/lib/seo";
import { site, mailtoHref } from "@/lib/site";
import { Container } from "@/components/ui/primitives";
import { PageHero } from "@/components/ui/PageHero";
import { Logo } from "@/components/ui/Logo";
import { JoinForm } from "@/components/join/JoinForm";
import { JsonLd } from "@/components/seo/JsonLd";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  return isLocale(lang) ? buildMetadata(lang, "join", "join") : {};
}

export default async function JoinPage({ params }: Props) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = getDictionary(lang);
  const j = dict.join;

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd(lang, [
          { name: dict.common.home, path: href(lang) },
          { name: dict.meta.pages.join.title, path: href(lang, "join") },
        ])}
      />
      <PageHero
        heading={j.heading}
        subheading={j.subheading}
        intro={j.intro}
        breadcrumbLabel={dict.common.breadcrumbLabel}
        breadcrumb={{ home: { label: dict.common.home, href: href(lang) }, current: dict.nav.join }}
      />

      <section className="py-14 md:py-20">
        <Container>
          <div className="grid gap-12 lg:grid-cols-12 lg:gap-14">
            <aside aria-labelledby="join-next" className="order-2 lg:order-1 lg:col-span-5">
              <div className="border border-line bg-white">
                <div className="border-b border-line p-7 lg:p-8">
                  <Logo alt="MIPV" className="h-10 w-auto" />
                  <h2 id="join-next" className="mt-6 font-heading text-[0.9375rem] font-extrabold tracking-[0.14em] text-brand">
                    {j.stepsHeading}
                  </h2>
                </div>
                <ol className="divide-y divide-line">
                  {j.steps.map((step, i) => (
                    <li key={step} className="flex items-start gap-4 px-7 py-5 lg:px-8">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-brand font-heading text-[0.9375rem] font-extrabold text-white">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="pt-2 text-ink">{step}</span>
                    </li>
                  ))}
                </ol>
                <a
                  href={mailtoHref}
                  className="group flex items-center gap-3 border-t border-line bg-paper px-7 py-5 font-semibold text-ink transition-colors hover:text-brand lg:px-8"
                >
                  <Mail aria-hidden="true" size={20} className="shrink-0 text-brand" />
                  <span className="break-all">{site.email}</span>
                </a>
              </div>
            </aside>

            <div className="order-1 lg:order-2 lg:col-span-7">
              <div className="border-t-[6px] border-brand bg-white pt-7 lg:border lg:border-t-[6px] lg:border-line lg:border-t-brand lg:p-10">
                <h2 className="type-card">{j.form.heading}</h2>
                <div className="mt-6">
                  <JoinForm locale={lang} t={j.form} privacyHref={href(lang, "privacy")} />
                </div>
              </div>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
