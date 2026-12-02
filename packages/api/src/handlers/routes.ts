/**
 * Every route each API serves, as API Gateway route keys. The routers are typed
 * against these lists (a missing handler is a compile error) and infra creates
 * exactly these routes, so the two cannot drift. Dependency-free on purpose:
 * infra imports this file.
 */
export const DEVICE_ROUTES = [
  "GET /v1/bundle",
  "PUT /v1/chores/{kidId}/{choreId}",
  "POST /v1/chores",
  "POST /v1/events",
  "PUT /v1/events/{eventId}",
  "DELETE /v1/events/{eventId}",
  "GET /v1/photos/{kidId}",
  "GET /v1/slides/{sha256}",
  "GET /v1/app/{sha256}",
  "GET /v1/art/{sha256}",
  "POST /v1/incidents",
] as const;

/** Where a family's admin routes live; the MCP's family transport adds it. */
export const FAMILY_ROUTE_BASE = "/admin/families/{familyId}";

/**
 * Admin routes. Each family's own data is under FAMILY_ROUTE_BASE; the rest
 * (the family registry, the app release, backdrop art and the signing key)
 * are the same for every family and are for the operator only.
 */
export const ADMIN_ROUTES = [
  "GET /admin/families",
  "POST /admin/families",
  "GET /admin/families/{familyId}/settings",
  "PUT /admin/families/{familyId}/settings",
  "GET /admin/families/{familyId}/chores",
  "PUT /admin/families/{familyId}/chores/{kidId}/{choreId}",
  "DELETE /admin/families/{familyId}/chores/{kidId}/{choreId}",
  "GET /admin/families/{familyId}/notes",
  "PUT /admin/families/{familyId}/notes/{date}/{noteId}",
  "DELETE /admin/families/{familyId}/notes/{date}/{noteId}",
  "GET /admin/families/{familyId}/events",
  "PUT /admin/families/{familyId}/kids/{kidId}/photo",
  "DELETE /admin/families/{familyId}/kids/{kidId}/photo",
  "GET /admin/families/{familyId}/devices",
  "POST /admin/families/{familyId}/devices",
  "DELETE /admin/families/{familyId}/devices/{deviceId}",
  "PUT /admin/families/{familyId}/devices/{deviceId}/settings",
  "GET /admin/families/{familyId}/incidents",
  "GET /admin/families/{familyId}/incidents/{incidentId}",
  "POST /admin/families/{familyId}/sync",
  "GET /admin/families/{familyId}/bundle",
  "GET /admin/app",
  "PUT /admin/app",
  "POST /admin/app/upload",
  "POST /admin/art/upload",
  "GET /admin/signing-key",
] as const;

/**
 * The hosted MCP endpoint (Streamable HTTP, stateless). Only POST carries
 * messages; GET and DELETE exist so they answer 405 as the spec asks rather
 * than API Gateway's 404.
 */
export const MCP_ROUTES = ["POST /mcp", "GET /mcp", "DELETE /mcp"] as const;

/**
 * OAuth for the hosted MCP (see OAuthService): discovery metadata and dynamic
 * client registration. Public by design; sign-in itself is Cognito's.
 */
export const OAUTH_ROUTES = [
  "GET /.well-known/oauth-protected-resource",
  "GET /.well-known/oauth-protected-resource/mcp",
  "GET /.well-known/oauth-authorization-server",
  "GET /.well-known/openid-configuration",
  "POST /oauth/register",
] as const;

export type DeviceRoute = (typeof DEVICE_ROUTES)[number];
export type AdminRoute = (typeof ADMIN_ROUTES)[number];
