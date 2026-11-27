import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { interactiveKeyPattern, type InteractiveRevision } from "@archive/contracts";

import { InteractiveEditor } from "@/components/interactive-editor";
import { getAdminSession } from "@/lib/admin-auth.server";
import {
  ArchiveApiError,
  getAdminInteractiveRevision,
  listAdminInteractives,
} from "@/lib/archive-api.server";
import { interactiveCopy } from "@/lib/interactive-copy";
import { requireLocale } from "@/lib/routing";

export const dynamic = "force-dynamic";

export default async function InteractivesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ key?: string; revision?: string }>;
}) {
  const locale = requireLocale((await params).locale);
  const session = await getAdminSession();
  if (!session) redirect("/" + locale + "/admin/login");
  const copy = interactiveCopy(locale);
  const page = "/" + locale + "/admin/interactives";
  const { key, revision } = await searchParams;
  if (
    (key || revision) &&
    (!key ||
      !new RegExp(interactiveKeyPattern).test(key) ||
      !revision ||
      !/^[1-9]\d*$/.test(revision))
  )
    notFound();

  const getRevision = async (): Promise<InteractiveRevision | undefined> => {
    if (!key || !revision) return undefined;
    try {
      return await getAdminInteractiveRevision(session.accessToken, key, revision);
    } catch (error) {
      if (error instanceof ArchiveApiError && error.status === 404) notFound();
      throw error;
    }
  };

  const [selected, { items }] = await Promise.all([
    getRevision(),
    listAdminInteractives(session.accessToken),
  ]);

  const publicBase = (
    process.env.ARCHIVE_PUBLIC_SITE_URL || "https://marchivej.vercel.app"
  ).replace(/\/+$/, "");
  const standaloneUrl = selected?.standalone
    ? publicBase + "/" + locale + "/labs/" + encodeURIComponent(selected.key)
    : undefined;

  return (
    <section className="admin-page">
      <header className="admin-heading">
        <h1>{copy.library}</h1>
        <p>{copy.titleHint}</p>
      </header>
      <div className="interactive-studio">
        <aside className="interactive-revisions" aria-label={copy.library}>
          <Link href={page}>{copy.newDraft}</Link>
          {items.length === 0 ? <p>{copy.empty}</p> : null}
          <ul>
            {items.map((item) => {
              const query = new URLSearchParams({ key: item.key, revision: String(item.revision) });
              return (
                <li key={item.id}>
                  <Link
                    href={page + "?" + query.toString()}
                    aria-current={selected?.id === item.id ? "page" : undefined}
                  >
                    {item.title} · {copy.revision} {item.revision}
                  </Link>
                </li>
              );
            })}
          </ul>
        </aside>
        <InteractiveEditor
          key={selected?.id ?? "new"}
          locale={locale}
          {...(selected ? { selected } : {})}
          {...(standaloneUrl ? { standaloneUrl } : {})}
        />
      </div>
    </section>
  );
}
