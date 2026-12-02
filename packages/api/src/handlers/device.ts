import { ChoreId, type CredentialRole, FrameEventId, KidId, Sha256Hex } from "@kids-dash/core";
import type { APIGatewayProxyEventV2WithLambdaAuthorizer } from "aws-lambda";
import { ForbiddenError } from "../services/errors";
import {
  body,
  empty,
  errorResult,
  type HttpResult,
  json,
  param,
  type RouteHandler,
  router,
} from "./http";
import type { DeviceRoute } from "./routes";
import { type FamilyServices, lazyServices, type Services } from "./wiring";

export type DeviceEvent = APIGatewayProxyEventV2WithLambdaAuthorizer<{
  deviceId: string;
  role: CredentialRole;
  /** The frame's family, from its credential: the only family it reaches. */
  familyId: string;
}>;

/** Routes a frame calls with its device token (checked by the authorizer). */
export function deviceRoutes(
  s: Pick<Services, "forFamily" | "app" | "logger">,
): Record<DeviceRoute, RouteHandler<DeviceEvent>> {
  /** A route on the frame's own family's data. */
  const route =
    (handle: (f: FamilyServices, event: DeviceEvent) => Promise<HttpResult>) =>
    (event: DeviceEvent) =>
      handle(s.forFamily(event.requestContext.authorizer.lambda.familyId), event);

  return {
    "GET /v1/bundle": route(async (f, event) => {
      const deviceId = event.requestContext.authorizer.lambda.deviceId;
      const version = frameVersion(event.headers["x-frame-version"]);
      if (version !== null) {
        // Health reporting only: never worth failing the frame's poll over.
        await f.devices.reportVersion(deviceId, version).catch((error: unknown) => {
          s.logger.warn("version report failed", { deviceId, error: String(error) });
        });
      }
      const result = await f.bundle.signed(deviceId, event.headers["if-none-match"]);
      if (result.status === "not-modified") return empty(304, { etag: result.etag });
      return json(200, result.envelope, { etag: result.etag });
    }),

    "PUT /v1/chores/{kidId}/{choreId}": route(async (f, event) => {
      await f.completions.set(
        param(event, "kidId", KidId),
        param(event, "choreId", ChoreId),
        body(event),
      );
      return empty(204);
    }),

    "POST /v1/chores": route(async (f, event) => {
      const chore = await f.chores.addFromFrame(
        event.requestContext.authorizer.lambda.deviceId,
        body(event),
      );
      return json(201, { chore });
    }),

    "POST /v1/events": route(async (f, event) => {
      const added = await f.events.addFromFrame(
        event.requestContext.authorizer.lambda.deviceId,
        body(event),
      );
      return json(201, { event: added });
    }),

    "PUT /v1/events/{eventId}": route(async (f, event) => {
      const edited = await f.events.editFromFrame(
        event.requestContext.authorizer.lambda.deviceId,
        param(event, "eventId", FrameEventId),
        body(event),
      );
      return json(200, { event: edited });
    }),

    "DELETE /v1/events/{eventId}": route(async (f, event) => {
      await f.events.deleteFromFrame(
        event.requestContext.authorizer.lambda.deviceId,
        param(event, "eventId", FrameEventId),
        event.queryStringParameters?.scope,
      );
      return empty(204);
    }),

    "GET /v1/photos/{kidId}": route(async (f, event) => {
      const url = await f.photos.photoUrl(param(event, "kidId", KidId));
      return empty(302, { location: url });
    }),

    "GET /v1/slides/{sha256}": route(async (f, event) => {
      const url = await f.photos.slideUrl(
        param(event, "sha256", Sha256Hex),
        event.requestContext.authorizer.lambda.deviceId,
      );
      return empty(302, { location: url });
    }),

    "GET /v1/art/{sha256}": async (event) => {
      const url = await s.app.artUrl(param(event, "sha256", Sha256Hex));
      return empty(302, { location: url });
    },

    "GET /v1/app/{sha256}": async (event) => {
      const url = await s.app.downloadUrl(param(event, "sha256", Sha256Hex));
      return empty(302, { location: url });
    },

    "POST /v1/incidents": route(async (f, event) => {
      const incident = await f.incidents.record(
        event.requestContext.authorizer.lambda.deviceId,
        body(event),
      );
      return json(201, { incident: { id: incident.id } });
    }),
  };
}

/** The `X-Frame-Version` header: the app's versionCode, or null if absent or odd. */
function frameVersion(header: string | undefined): number | null {
  if (!header || !/^\d{1,9}$/.test(header.trim())) return null;
  const version = Number(header.trim());
  return version > 0 ? version : null;
}

export function createDeviceHandler(services: () => Services) {
  let handle: ((event: DeviceEvent) => Promise<HttpResult>) | undefined;
  return (event: DeviceEvent) => {
    const s = services();
    handle ??= router(deviceRoutes(s), s.logger);
    // The authorizer accepts any valid credential; only frames use these routes.
    if (event.requestContext.authorizer.lambda.role !== "device") {
      const forbidden = new ForbiddenError("Not a device credential");
      return Promise.resolve(errorResult(forbidden, s.logger, event.routeKey));
    }
    return handle(event);
  };
}

export const handler = createDeviceHandler(lazyServices);
