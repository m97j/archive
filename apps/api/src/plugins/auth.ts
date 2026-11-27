import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

import { AuthenticationError, AuthorizationError, type BuildAppOptions } from "../app.js";

const draftWriterRole = "archive_draft_writer";
const defaultPublisherRole = "archive_admin";

export const uuidPattern = "^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$";
const uuid = new RegExp(uuidPattern);

export interface JwtAuthenticatorOptions {
  jwksUrl: string;
  issuer?: string;
  audience?: string;
  requiredRole?: string;
}

interface DraftWriterAuthenticatorOptions {
  jwksUrl: string;
  issuer: string;
  audience: string;
  publisherRole?: string;
}

interface AuthorizationHeaders {
  authorization?: string | undefined;
  "x-archive-user-authorization"?: string | string[] | undefined;
}

export function resolveUserAuthorization(headers: AuthorizationHeaders): string | undefined {
  const forwarded = headers["x-archive-user-authorization"];
  return typeof forwarded === "string" ? forwarded : headers.authorization;
}

function metadataRoles(payload: JWTPayload): string[] {
  const metadata = payload.app_metadata;
  if (typeof metadata !== "object" || metadata === null || !("roles" in metadata)) return [];
  if (!Array.isArray(metadata.roles)) return [];
  return metadata.roles.filter((role): role is string => typeof role === "string");
}

function tokenRoles(payload: JWTPayload): Set<string> {
  const roles = new Set(metadataRoles(payload));
  if (typeof payload.role === "string") roles.add(payload.role);
  if (Array.isArray(payload.roles)) {
    for (const role of payload.roles) if (typeof role === "string") roles.add(role);
  }
  return roles;
}

function createAuthenticator(
  options: Omit<JwtAuthenticatorOptions, "requiredRole">,
  authorize: (payload: JWTPayload, subject: string) => void,
  requireExpiry = false,
): BuildAppOptions["authenticate"] {
  const jwks = createRemoteJWKSet(new URL(options.jwksUrl));

  return async (request) => {
    // A private gateway can consume Authorization before the app sees the request.
    const authorization = resolveUserAuthorization(request.headers);
    if (authorization === undefined || !authorization.startsWith("Bearer ")) {
      throw new AuthenticationError("A bearer token is required");
    }
    const token = authorization.slice("Bearer ".length).trim();
    if (token === "") throw new AuthenticationError("A bearer token is required");

    try {
      const { payload } = await jwtVerify(token, jwks, {
        ...(options.issuer === undefined ? {} : { issuer: options.issuer }),
        ...(options.audience === undefined ? {} : { audience: options.audience }),
        ...(requireExpiry ? { requiredClaims: ["exp"] } : {}),
      });
      const subject = payload.sub;
      if (subject === undefined || subject.trim() === "") {
        throw new AuthenticationError("Token subject is missing");
      }
      authorize(payload, subject);
      return { id: subject };
    } catch (error) {
      if (error instanceof AuthenticationError || error instanceof AuthorizationError) throw error;
      throw new AuthenticationError("Bearer token is invalid");
    }
  };
}

export function createJwtAuthenticator(
  options: JwtAuthenticatorOptions,
): BuildAppOptions["authenticate"] {
  const { requiredRole } = options;
  if (requiredRole === draftWriterRole) throw new Error("The draft writer role cannot publish");
  return createAuthenticator(options, (payload) => {
    if (
      requiredRole !== undefined &&
      (!tokenRoles(payload).has(requiredRole) || metadataRoles(payload).includes(draftWriterRole))
    ) {
      throw new AuthorizationError("Publisher role is required");
    }
  });
}

export function createDraftWriterAuthenticator(
  options: DraftWriterAuthenticatorOptions,
): BuildAppOptions["authenticate"] {
  if (!options.issuer.trim() || !options.audience.trim()) {
    throw new Error("Draft writer authentication requires an issuer and audience");
  }
  return createAuthenticator(
    options,
    (payload, subject) => {
      if (!uuid.test(subject)) throw new AuthenticationError("Token subject is invalid");
      const roles = tokenRoles(payload);
      if (
        !metadataRoles(payload).includes(draftWriterRole) ||
        roles.has(defaultPublisherRole) ||
        (options.publisherRole !== undefined && roles.has(options.publisherRole))
      ) {
        throw new AuthorizationError("A dedicated draft writer role is required");
      }
    },
    true,
  );
}
