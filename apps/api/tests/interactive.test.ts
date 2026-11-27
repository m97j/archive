import { expect, it, vi } from "vitest";

import { AuthenticationError, buildApp } from "../src/app.js";
import type { InteractiveService } from "../src/services/interactive.js";

it("authorizes draft writes and preserves numeric and boolean preset values", async () => {
  const actorId = "00000000-0000-4000-8000-000000000001";
  const create = vi.fn<InteractiveService["create"]>(async (input) => ({
    ...input,
    id: "00000000-0000-4000-8000-000000000002",
    revision: 1,
    status: "PENDING",
  }));
  const publish = vi.fn<InteractiveService["publish"]>();
  const resolveStandalone = vi.fn<InteractiveService["resolveStandalone"]>();
  const app = buildApp({
    authenticate: async (request) => {
      if (request.headers.authorization !== "Bearer test")
        throw new AuthenticationError("Missing token");
      return { id: actorId };
    },
    publisher: { publish: vi.fn() },
    interactive: {
      create,
      get: vi.fn(),
      list: vi.fn(),
      publish,
      resolve: vi.fn(),
      resolveStandalone,
    },
  });

  try {
    const input = {
      key: "delta-lab",
      title: "Delta",
      html: "<h1>Delta</h1>",
      files: { "math.js": "export const step = 1;" },
      presets: { trial: { rate: 0.2, active: false, label: "trial" } },
    };
    const request = {
      method: "POST",
      url: "/v1/admin/interactives",
      payload: input,
    } as const;
    expect((await app.inject(request)).statusCode).toBe(401);
    expect(create).not.toHaveBeenCalled();

    const authorizedRequest = { ...request, headers: { authorization: "Bearer test" } };
    const response = await app.inject(authorizedRequest);
    expect(response.statusCode).toBe(201);
    expect(response.json().presets).toEqual(input.presets);
    expect(create).toHaveBeenCalledWith(input, actorId);

    const invalid = await app.inject({
      ...authorizedRequest,
      payload: { ...input, presets: { trial: { rate: null } } },
    });
    expect(invalid.statusCode).toBe(400);
    expect(create).toHaveBeenCalledTimes(1);
    expect(response.json().files).toEqual(input.files);
    const publishRequest = {
      method: "POST",
      url: "/v1/admin/interactives/delta-lab/revisions/1/publish",
      headers: authorizedRequest.headers,
    } as const;
    expect((await app.inject(publishRequest)).statusCode).toBe(404);
    expect(publish).toHaveBeenLastCalledWith("delta-lab", 1, actorId, undefined);
    await app.inject({ ...publishRequest, payload: { standalone: true } });
    expect(publish).toHaveBeenLastCalledWith("delta-lab", 1, actorId, true);
    expect(
      (await app.inject({ ...publishRequest, payload: { standalone: "true" } })).statusCode,
    ).toBe(400);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(
      (await app.inject({ url: "/v1/public/interactive/standalone?key=delta-lab" })).statusCode,
    ).toBe(404);
    expect(resolveStandalone).toHaveBeenCalledWith("delta-lab");
  } finally {
    await app.close();
  }
});
