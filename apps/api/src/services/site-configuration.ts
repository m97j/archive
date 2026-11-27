import {
  AdminSiteConfigurationSchema,
  LocaleSchema,
  PublicSiteConfigurationSchema,
  PublishSiteConfigurationInputSchema,
  SaveSiteConfigurationInputSchema,
  type Locale,
  type PublishSiteConfigurationInput,
  type SaveSiteConfigurationInput,
} from "@archive/contracts";
import {
  getAdminSiteConfiguration,
  getPublicSiteConfiguration,
  publishSiteConfiguration,
  saveSiteConfigurationDraft,
  type ArchiveDatabase,
} from "@archive/db";
import { Type } from "@sinclair/typebox";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { BuildAppOptions } from "../app.js";

export function siteConfigurationService(db: ArchiveDatabase) {
  return {
    getPublic: (locale: Locale) => getPublicSiteConfiguration(db, locale),
    getAdmin: (locale: Locale, revisionId?: string) =>
      getAdminSiteConfiguration(db, locale, revisionId),
    saveDraft: (locale: Locale, body: SaveSiteConfigurationInput, actorId: string) =>
      saveSiteConfigurationDraft(db, locale, body, actorId),
    publish: (locale: Locale, body: PublishSiteConfigurationInput, actorId: string) =>
      publishSiteConfiguration(db, locale, body, actorId),
  };
}

export type SiteConfigurationService = ReturnType<typeof siteConfigurationService>;

const localeParams = Type.Object({ locale: LocaleSchema });
const revisionQuery = Type.Object({
  revisionId: Type.Optional(Type.String({ format: "uuid" })),
});
const noStore = async (_request: unknown, reply: FastifyReply) => {
  reply.header("Cache-Control", "private, no-store");
};

export function registerSiteConfigurationRoutes(
  app: FastifyInstance,
  site: SiteConfigurationService,
  authenticate: BuildAppOptions["authenticate"],
) {
  app.get<{ Params: { locale: Locale } }>(
    "/v1/public/site-config/:locale",
    { schema: { params: localeParams, response: { 200: PublicSiteConfigurationSchema } } },
    async ({ params }) => site.getPublic(params.locale),
  );

  const adminPath = "/v1/admin/site-config/:locale";
  app.get<{ Params: { locale: Locale }; Querystring: { revisionId?: string } }>(
    adminPath,
    {
      onRequest: noStore,
      schema: {
        params: localeParams,
        querystring: revisionQuery,
        response: { 200: AdminSiteConfigurationSchema },
      },
    },
    async (request) => {
      await authenticate(request);
      return site.getAdmin(request.params.locale, request.query.revisionId);
    },
  );
  app.post<{ Params: { locale: Locale }; Body: SaveSiteConfigurationInput }>(
    adminPath + "/drafts",
    {
      onRequest: noStore,
      bodyLimit: 128_000,
      schema: {
        params: localeParams,
        body: SaveSiteConfigurationInputSchema,
        response: { 201: AdminSiteConfigurationSchema },
      },
    },
    async (request, reply) => {
      const actor = await authenticate(request);
      const saved = await site.saveDraft(request.params.locale, request.body, actor.id);
      return reply.code(201).send(saved);
    },
  );
  app.post<{ Params: { locale: Locale }; Body: PublishSiteConfigurationInput }>(
    adminPath + "/publish",
    {
      onRequest: noStore,
      schema: {
        params: localeParams,
        body: PublishSiteConfigurationInputSchema,
        response: { 200: AdminSiteConfigurationSchema },
      },
    },
    async (request) => {
      const actor = await authenticate(request);
      return site.publish(request.params.locale, request.body, actor.id);
    },
  );
}
