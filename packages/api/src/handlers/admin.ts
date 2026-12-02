import {
  ChoreId,
  ChoreInput,
  FamilyId,
  IsoDate,
  KidId,
  NoteId,
  NoteInput,
  PhotoInput,
} from "@kids-dash/core";
import type { APIGatewayProxyEventV2WithIAMAuthorizer } from "aws-lambda";
import { z } from "zod";
import {
  body,
  empty,
  type HttpResult,
  json,
  param,
  query,
  type RouteHandler,
  router,
} from "./http";
import type { AdminRoute } from "./routes";
import { type FamilyServices, lazyServices, type Services } from "./wiring";

export type AdminEvent = APIGatewayProxyEventV2WithIAMAuthorizer;

const DeviceId = z.string().regex(/^[0-9a-f]{16}$/);
const IncidentId = z.string().regex(/^[0-9a-f]{16}$/);
const Limit = z.coerce.number().int().min(1).max(100);

/** Routes for agents and people, behind IAM auth. The MCP is the main caller. */
export function adminRoutes(s: Services): Record<AdminRoute, RouteHandler<AdminEvent>> {
  /** A route on one family's data: the family must exist, and only its services are used. */
  const family =
    (handle: (f: FamilyServices, e: AdminEvent) => Promise<HttpResult>) =>
    async (e: AdminEvent) => {
      const familyId = param(e, "familyId", FamilyId);
      await s.families.require(familyId);
      return handle(s.forFamily(familyId), e);
    };

  return {
    "GET /admin/families": async () => json(200, { families: await s.families.list() }),
    "POST /admin/families": async (e) => json(201, { family: await s.families.create(body(e)) }),

    "GET /admin/families/{familyId}/settings": family(async (f) =>
      json(200, { settings: await f.family.getSettings() }),
    ),
    "PUT /admin/families/{familyId}/settings": family(async (f, e) =>
      json(200, { settings: await f.family.updateSettings(body(e)) }),
    ),

    "GET /admin/families/{familyId}/chores": family(async (f, e) =>
      json(200, { chores: await f.family.listChores(query(e, "kidId", KidId.optional())) }),
    ),
    "PUT /admin/families/{familyId}/chores/{kidId}/{choreId}": family(async (f, e) =>
      json(200, {
        chore: await f.family.putChore(
          param(e, "kidId", KidId),
          param(e, "choreId", ChoreId),
          ChoreInput.parse(body(e)),
        ),
      }),
    ),
    "DELETE /admin/families/{familyId}/chores/{kidId}/{choreId}": family(async (f, e) => {
      await f.family.deleteChore(param(e, "kidId", KidId), param(e, "choreId", ChoreId));
      return empty(204);
    }),

    "GET /admin/families/{familyId}/notes": family(async (f, e) =>
      json(200, {
        notes: await f.family.listNotes(query(e, "from", IsoDate), query(e, "to", IsoDate)),
      }),
    ),
    "PUT /admin/families/{familyId}/notes/{date}/{noteId}": family(async (f, e) =>
      json(200, {
        note: await f.family.putNote(
          param(e, "date", IsoDate),
          param(e, "noteId", NoteId),
          NoteInput.parse(body(e)),
        ),
      }),
    ),
    "DELETE /admin/families/{familyId}/notes/{date}/{noteId}": family(async (f, e) => {
      await f.family.deleteNote(param(e, "date", IsoDate), param(e, "noteId", NoteId));
      return empty(204);
    }),

    "GET /admin/families/{familyId}/events": family(async (f, e) =>
      json(200, {
        events: await f.family.listEvents(query(e, "from", IsoDate), query(e, "to", IsoDate)),
      }),
    ),

    "PUT /admin/families/{familyId}/kids/{kidId}/photo": family(async (f, e) =>
      json(200, {
        photo: await f.photos.setPhoto(param(e, "kidId", KidId), PhotoInput.parse(body(e))),
      }),
    ),
    "DELETE /admin/families/{familyId}/kids/{kidId}/photo": family(async (f, e) => {
      await f.photos.removePhoto(param(e, "kidId", KidId));
      return empty(204);
    }),

    "GET /admin/families/{familyId}/devices": family(async (f) =>
      json(200, { devices: await f.devices.list() }),
    ),
    "POST /admin/families/{familyId}/devices": family(async (f, e) =>
      json(201, await f.devices.register(body(e))),
    ),
    "DELETE /admin/families/{familyId}/devices/{deviceId}": family(async (f, e) =>
      json(200, { device: await f.devices.revoke(param(e, "deviceId", DeviceId)) }),
    ),
    "PUT /admin/families/{familyId}/devices/{deviceId}/settings": family(async (f, e) =>
      json(200, {
        device: await f.devices.updateSettings(param(e, "deviceId", DeviceId), body(e)),
      }),
    ),

    "GET /admin/families/{familyId}/incidents": family(async (f, e) =>
      json(200, {
        incidents: await f.incidents.list({
          deviceId: query(e, "deviceId", DeviceId.optional()),
          limit: query(e, "limit", Limit.optional()),
        }),
      }),
    ),
    "GET /admin/families/{familyId}/incidents/{incidentId}": family(async (f, e) =>
      json(200, { incident: await f.incidents.get(param(e, "incidentId", IncidentId)) }),
    ),

    "POST /admin/families/{familyId}/sync": family(async (f) => json(200, await f.sync.run())),
    "GET /admin/families/{familyId}/bundle": family(async (f, e) =>
      json(200, { bundle: await f.bundle.build(query(e, "deviceId", DeviceId.optional())) }),
    ),

    "GET /admin/app": async () => json(200, { release: await s.app.current() }),
    "PUT /admin/app": async (e) => json(200, { release: await s.app.publish(body(e)) }),
    "POST /admin/app/upload": async (e) => json(200, await s.app.uploadUrl(body(e))),
    "POST /admin/art/upload": async (e) => json(200, await s.app.artUploads(body(e))),
    "GET /admin/signing-key": async () =>
      json(200, { keyId: s.signer.keyId, publicKeyPem: await s.signer.publicKeyPem() }),
  };
}

export function createAdminHandler(services: () => Services) {
  let handle: ((event: AdminEvent) => Promise<HttpResult>) | undefined;
  return (event: AdminEvent) => {
    const s = services();
    handle ??= router(adminRoutes(s), s.logger);
    return handle(event);
  };
}

export const handler = createAdminHandler(lazyServices);
