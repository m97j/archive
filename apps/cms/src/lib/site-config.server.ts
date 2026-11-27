import type { AdminSiteConfiguration, Locale } from "@archive/contracts";

import { archiveApiRequest } from "@/lib/archive-api.server";

export const siteRevisionId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function getAdminSiteConfiguration(
  locale: Locale,
  accessToken: string,
  revisionId?: string,
): Promise<AdminSiteConfiguration> {
  const query = revisionId ? "?" + new URLSearchParams({ revisionId }).toString() : "";
  return archiveApiRequest(`/v1/admin/site-config/${locale}${query}`, { accessToken });
}
