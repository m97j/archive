import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import {
  documentDraftInput,
  draftReceipt,
  interactiveDraftInput,
  maxRequestBytes,
  statusInput,
} from "./contract.mjs";

const productionOrigin = "https://m97j-archive-core.hf.space";
const draftPath = "/v1/agent/drafts";
const tokenPattern = /^[A-Za-z0-9_.~-]+$/;
const maximumReceiptBytes = 16_384;

export class DraftClientError extends Error {}

function readToken(env, name) {
  const token = env[name];
  if (!token || token.length > 16_384 || !tokenPattern.test(token)) {
    throw new DraftClientError(name + " is missing or invalid.");
  }
  return "Bearer " + token;
}

function getConnection(env) {
  if (env.ARCHIVE_AGENT_TARGET === "production") {
    return {
      origin: productionOrigin,
      headers: {
        Authorization: readToken(env, "ARCHIVE_AGENT_HF_TOKEN"),
        "X-Archive-User-Authorization": readToken(env, "ARCHIVE_AGENT_DRAFT_JWT"),
      },
    };
  }

  if (env.ARCHIVE_AGENT_TARGET === "local") {
    const address = env.ARCHIVE_AGENT_LOCAL_ORIGIN;
    if (!address || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(address)) {
      throw new DraftClientError(
        "ARCHIVE_AGENT_LOCAL_ORIGIN must be an HTTP origin with an explicit 127.0.0.1 port.",
      );
    }

    let origin;
    try {
      origin = new URL(address).origin;
    } catch {
      throw new DraftClientError("ARCHIVE_AGENT_LOCAL_ORIGIN has an invalid port.");
    }

    return {
      origin,
      headers: {
        "X-Archive-User-Authorization": readToken(env, "ARCHIVE_AGENT_LOCAL_DRAFT_JWT"),
      },
    };
  }

  throw new DraftClientError("Set ARCHIVE_AGENT_TARGET to local or production explicitly.");
}

const rejectionMessages = new Map([
  [400, "Archive rejected the draft fields."],
  [401, "Archive authentication failed. Check the current draft-writer session and Space access."],
  [403, "Archive denied draft access. Check the draft-writer role and Space access."],
  [404, "The receipt or draft API is unavailable to this identity."],
  [
    409,
    "The content key or request ID is already in use. Retry only with the original request ID and identical fields.",
  ],
  [413, "The draft exceeds the Archive API size limit."],
  [
    429,
    "Archive is limiting requests. Wait and retry the identical submission with the same request ID.",
  ],
  [
    503,
    "The Archive draft API is unavailable. Retry the identical submission with the same request ID.",
  ],
]);

export async function readJson(stream, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > limit) {
      throw new DraftClientError("JSON input exceeds the allowed size.");
    }
    chunks.push(bytes);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new DraftClientError("A valid JSON value is required.");
  }
}

export function clientErrorMessage(error) {
  return error instanceof DraftClientError ? error.message : "The Archive draft operation failed.";
}

export function createDraftClient(env = process.env, fetchResponse = globalThis.fetch) {
  const { origin, headers } = getConnection(env);

  async function request(path, { body, status = 200, kind, signal } = {}) {
    const timeout = globalThis.AbortSignal.timeout(15_000);
    const options = {
      headers: { ...headers, Accept: "application/json" },
      redirect: "error",
      signal: signal ? globalThis.AbortSignal.any([signal, timeout]) : timeout,
    };

    if (body) {
      options.method = "POST";
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
      if (Buffer.byteLength(options.body) > maxRequestBytes) {
        throw new DraftClientError("The draft exceeds the Archive API size limit.");
      }
    }

    let response;
    try {
      response = await fetchResponse(origin + draftPath + path, options);
    } catch {
      throw new DraftClientError(
        "Archive could not be reached. For a submission, retry the same request ID with identical fields.",
      );
    }
    if (response.status !== status) {
      await response.body?.cancel().catch(() => {});
      throw new DraftClientError(
        rejectionMessages.get(response.status) ?? "Archive returned an unexpected response.",
      );
    }

    let result;
    try {
      const raw = await readJson(response.body, maximumReceiptBytes);
      result = draftReceipt.safeParse(raw);
    } catch {
      throw new DraftClientError("Archive did not return a valid draft receipt.");
    }
    if (
      !result.success ||
      (kind && result.data.kind !== kind) ||
      (body && result.data.key !== (body.key ?? body.canonicalKey))
    ) {
      throw new DraftClientError("Archive did not return a matching draft receipt.");
    }
    return result.data;
  }

  return {
    async createDocument(input, signal) {
      const body = documentDraftInput.safeParse(input);
      if (!body.success) {
        throw new DraftClientError(
          "Supply requestId, canonicalKey, locale, slug, title and sourceMarkdown. Description is optional.",
        );
      }
      return request("/documents", { body: body.data, status: 201, kind: "document", signal });
    },
    async createInteractive(input, signal) {
      const body = interactiveDraftInput.safeParse(input);
      if (!body.success) {
        throw new DraftClientError(
          "Supply requestId, key, title, html and presets. Named CSS and JS files are optional.",
        );
      }
      return request("/interactives", {
        body: body.data,
        status: 201,
        kind: "interactive",
        signal,
      });
    },
    async getStatus(input, signal) {
      const parsed = statusInput.safeParse(input);
      if (!parsed.success) {
        throw new DraftClientError("Supply a valid draft receipt UUID.");
      }
      const result = await request("/" + parsed.data.receiptId, { signal });
      if (result.receiptId.toLowerCase() !== parsed.data.receiptId.toLowerCase()) {
        throw new DraftClientError("Archive did not return a matching draft receipt.");
      }
      return result;
    },
  };
}
