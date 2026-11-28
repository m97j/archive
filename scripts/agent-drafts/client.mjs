import { Buffer } from "node:buffer";
import { URL, URLSearchParams } from "node:url";
import { TextDecoder } from "node:util";
import {
  documentDraftInput,
  documentRevisionInput,
  documentSource,
  draftReceipt,
  interactiveDraftInput,
  maxRequestBytes,
  readDocumentInput,
  statusInput,
} from "./contract.mjs";

const productionOrigin = "https://m97j-archive-core.hf.space";
const draftPath = "/v1/agent/drafts";
const tokenPattern = /^[A-Za-z0-9_.~-]+$/;
const grantTokenPattern = /^arc_job_[A-Za-z0-9_-]{43}$/;
const maximumReceiptBytes = 16_384;
const maximumSourceBytes = maxRequestBytes + maximumReceiptBytes;

export class DraftClientError extends Error {}

function readToken(env, name) {
  const token = env[name];
  if (!token || token.length > 16_384 || !tokenPattern.test(token)) {
    throw new DraftClientError(name + " is missing or invalid.");
  }
  return "Bearer " + token;
}

function readAgentToken(env, legacyName) {
  const token = env.ARCHIVE_AGENT_GRANT_TOKEN;
  if (token !== undefined) {
    if (!grantTokenPattern.test(token)) {
      throw new DraftClientError("ARCHIVE_AGENT_GRANT_TOKEN is invalid.");
    }
    return "Bearer " + token;
  }
  // Older Archive deployments still accept the dedicated writer JWT during rollout.
  if (env[legacyName] !== undefined) return readToken(env, legacyName);
  throw new DraftClientError("Set ARCHIVE_AGENT_GRANT_TOKEN to the token issued by the CMS.");
}

function getConnection(env) {
  if (env.ARCHIVE_AGENT_TARGET === "production") {
    return {
      origin: productionOrigin,
      headers: {
        Authorization: readToken(env, "ARCHIVE_AGENT_HF_TOKEN"),
        "X-Archive-User-Authorization": readAgentToken(env, "ARCHIVE_AGENT_DRAFT_JWT"),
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
        "X-Archive-User-Authorization": readAgentToken(env, "ARCHIVE_AGENT_LOCAL_DRAFT_JWT"),
      },
    };
  }

  throw new DraftClientError("Set ARCHIVE_AGENT_TARGET to local or production explicitly.");
}

const rejectionMessages = new Map([
  [400, "Archive rejected the draft fields."],
  [
    401,
    "Archive authentication failed. Check the CMS grant token, its expiration, and Space access.",
  ],
  [403, "Archive denied access to this task or document. Check the scope of the CMS grant."],
  [404, "The document, receipt, or draft API is unavailable to this grant."],
  [
    409,
    "The content key, request ID, or source revision conflicts with Archive. Reuse the original request ID only for an identical retry.",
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

function sameId(left, right) {
  return left?.toLowerCase() === right.toLowerCase();
}

export function createDraftClient(env = process.env, fetchResponse = globalThis.fetch) {
  const { origin, headers } = getConnection(env);

  async function request(
    path,
    { body, status = 200, signal, schema = draftReceipt, limit = maximumReceiptBytes } = {},
  ) {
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

    try {
      return schema.parse(await readJson(response.body, limit));
    } catch {
      throw new DraftClientError(
        schema === draftReceipt
          ? "Archive did not return a valid draft receipt."
          : "Archive did not return valid document source.",
      );
    }
  }

  async function submit(path, body, matches, signal) {
    const result = await request(path, { body, status: 201, signal });
    if (!matches(result))
      throw new DraftClientError("Archive did not return a matching draft receipt.");
    return result;
  }

  return {
    async createDocument(input, signal) {
      const body = documentDraftInput.safeParse(input);
      if (!body.success) {
        throw new DraftClientError(
          "Supply requestId, canonicalKey, locale, slug, title and sourceMarkdown. Description is optional.",
        );
      }
      const { canonicalKey, locale } = body.data;
      return submit(
        "/documents",
        body.data,
        (result) =>
          result.kind === "document" && result.key === canonicalKey && result.locale === locale,
        signal,
      );
    },
    async reviseDocument(input, signal) {
      const body = documentRevisionInput.safeParse(input);
      if (!body.success) {
        throw new DraftClientError(
          "Supply requestId, contentId, sourceRevisionId, locale, slug, title and sourceMarkdown. Description is optional.",
        );
      }
      const { contentId, locale } = body.data;
      return submit(
        "/revisions",
        body.data,
        (result) =>
          result.kind === "document" &&
          sameId(result.contentId, contentId) &&
          result.locale === locale,
        signal,
      );
    },
    async readDocument(input, signal) {
      const parsed = readDocumentInput.safeParse(input);
      if (!parsed.success) {
        throw new DraftClientError("Supply a valid content UUID and document locale.");
      }
      const { contentId, locale } = parsed.data;
      const result = await request(
        "/documents/" + contentId + "?" + new URLSearchParams({ locale }),
        {
          signal,
          schema: documentSource,
          limit: maximumSourceBytes,
        },
      );
      if (!sameId(result.contentId, contentId) || result.locale !== locale) {
        throw new DraftClientError("Archive did not return the requested document source.");
      }
      return result;
    },
    async createInteractive(input, signal) {
      const body = interactiveDraftInput.safeParse(input);
      if (!body.success) {
        throw new DraftClientError(
          "Supply requestId, key, title, html and presets. Named CSS and JS files are optional.",
        );
      }
      return submit(
        "/interactives",
        body.data,
        (result) => result.kind === "interactive" && result.key === body.data.key,
        signal,
      );
    },
    async getStatus(input, signal) {
      const parsed = statusInput.safeParse(input);
      if (!parsed.success) {
        throw new DraftClientError("Supply a valid draft receipt UUID.");
      }
      const result = await request("/" + parsed.data.receiptId, { signal });
      if (!sameId(result.receiptId, parsed.data.receiptId)) {
        throw new DraftClientError("Archive did not return a matching draft receipt.");
      }
      return result;
    },
  };
}
