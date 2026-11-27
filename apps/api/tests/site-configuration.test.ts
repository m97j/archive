import { defaultSiteConfiguration } from "@archive/contracts";
import { SiteConfigurationError } from "@archive/db";
import { expect, it, vi } from "vitest";

import { AuthenticationError, AuthorizationError, buildApp } from "../src/app.js";
import type { SiteConfigurationService } from "../src/services/site-configuration.js";

it("returns only the public snapshot without credentials and checks administrator writes", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const contentId = "00000000-0000-4000-8000-000000000002";
  const config = defaultSiteConfiguration("en");
  const draft = { ...config, hero: { ...config.hero, first: "unpublished copy" } };
  const published = { config, contentPaths: { [contentId]: "/en/content" }, revisionId: id };
  const workspace = {
    config: draft,
    contentPaths: {},
    draftRevisionId: id,
    publishedRevisionId: id,
    revisions: [{ id, number: 1, createdAt: "2026-11-27T00:00:00Z" }],
    pendingPublications: [],
  };
  const siteConfiguration: SiteConfigurationService = {
    getPublic: vi.fn(async () => published),
    getAdmin: vi.fn(async () => workspace),
    saveDraft: vi.fn(async () => workspace),
    publish: vi.fn(async () => {
      throw new SiteConfigurationError("SITE_CONFIG_STALE", "Reload before publishing");
    }),
  };
  const app = buildApp({
    siteConfiguration,
    publisher: { publish: vi.fn() },
    authenticate: async (request) => {
      if (!request.headers.authorization) throw new AuthenticationError("Missing session");
      if (request.headers.authorization !== "Bearer owner")
        throw new AuthorizationError("Owner required");
      return { id };
    },
  });
  const admin = "/v1/admin/site-config/en";
  const auth = { authorization: "Bearer owner" };
  try {
    const result = await app.inject({ url: "/v1/public/site-config/en" });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual(published);
    expect(result.body).not.toContain("unpublished copy");
    expect((await app.inject({ url: "/v1/public/site-config/xx" })).statusCode).toBe(400);
    expect((await app.inject({ url: admin })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: admin, headers: { authorization: "Bearer writer" } })).statusCode,
    ).toBe(403);
    const preview = await app.inject({ url: admin + "?revisionId=" + id, headers: auth });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["cache-control"]).toBe("private, no-store");
    expect(preview.json()).toEqual(workspace);
    expect(siteConfiguration.getAdmin).toHaveBeenCalledWith("en", id);
    const save = {
      method: "POST" as const,
      url: admin + "/drafts",
      payload: { config: draft, expectedDraftRevisionId: null },
    };
    expect((await app.inject(save)).statusCode).toBe(401);
    expect((await app.inject({ ...save, headers: auth })).statusCode).toBe(201);
    const invalid = await app.inject({
      ...save,
      headers: auth,
      payload: {
        ...save.payload,
        config: {
          ...draft,
          header: [{ label: "Private", target: { kind: "system", name: "admin" }, mobile: true }],
        },
      },
    });
    expect(invalid.statusCode).toBe(400);
    expect(siteConfiguration.saveDraft).toHaveBeenCalledTimes(1);
    const release = await app.inject({
      method: "POST",
      url: admin + "/publish",
      headers: auth,
      payload: {
        revisionId: id,
        expectedDraftRevisionId: id,
        expectedPublishedRevisionId: null,
      },
    });
    expect(release.statusCode).toBe(409);
    expect(release.json()).toMatchObject({ error: "SITE_CONFIG_STALE" });
    vi.mocked(siteConfiguration.publish).mockRejectedValueOnce(
      new SiteConfigurationError("SITE_CONFIG_UNPUBLISHED_TARGET", "Publish the target first"),
    );
    const unpublished = await app.inject({
      method: "POST",
      url: admin + "/publish",
      headers: auth,
      payload: { revisionId: id, expectedDraftRevisionId: id, expectedPublishedRevisionId: null },
    });
    expect(unpublished.statusCode).toBe(422);
    expect(unpublished.json()).toMatchObject({ error: "SITE_CONFIG_UNPUBLISHED_TARGET" });
  } finally {
    await app.close();
  }
});
