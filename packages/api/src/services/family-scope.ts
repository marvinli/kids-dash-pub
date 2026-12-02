import type { Settings } from "@kids-dash/core";
import { ConflictError } from "./errors";
import type { ClaimStore, DeviceRecord, DeviceStore, Logger, PhotoStore } from "./ports";

/**
 * Keeps one family's services inside that family. Every store a family's
 * services get is either partitioned by family in the adapter (DynamoDB keys
 * under `FAM#<id>#`) or wrapped here, so a service cannot reach another
 * family's data even by mistake: it simply has no handle on it.
 */

/** Where a family's objects live in the photo bucket. */
export function familyPrefix(familyId: string): string {
  return `families/${familyId}/`;
}

/** The photo store seen from one family: every key is under its prefix. */
export function familyPhotos(store: PhotoStore, familyId: string): PhotoStore {
  const prefix = familyPrefix(familyId);
  const at = (key: string) => `${prefix}${key}`;
  return {
    put: (key, bytes, contentType) => store.put(at(key), bytes, contentType),
    delete: (key) => store.delete(at(key)),
    presign: (key, ttl) => store.presign(at(key), ttl),
    presignPut: (key, contentType, sha256, ttl) =>
      store.presignPut(at(key), contentType, sha256, ttl),
    get: (key) => store.get(at(key)),
    exists: (key) => store.exists(at(key)),
  };
}

/**
 * The credentials seen from one family: others' are invisible, and a write
 * can neither create one elsewhere nor take over another family's id.
 */
export function familyDevices(store: DeviceStore, familyId: string): DeviceStore {
  return {
    async get(id) {
      const record = await store.get(id);
      return record?.familyId === familyId ? record : null;
    },
    async list() {
      return (await store.list()).filter((d) => d.familyId === familyId);
    },
    async put(device) {
      if (device.familyId !== familyId) {
        throw new Error(`device ${device.id} belongs to another family`);
      }
      const existing = await store.get(device.id);
      if (existing && existing.familyId !== familyId) {
        throw new Error(`device ${device.id} belongs to another family`);
      }
      await store.put(device);
    },
  };
}

/** Every line a family's services log names the family. */
export function familyLogger(logger: Logger, familyId: string): Logger {
  return {
    info: (message, fields) => logger.info(message, { familyId, ...fields }),
    warn: (message, fields) => logger.warn(message, { familyId, ...fields }),
    error: (message, fields) => logger.error(message, { familyId, ...fields }),
  };
}

/** The Google calendars and Drive folders a family's dashboard reads. */
export function familyResources(settings: Settings | null, devices: DeviceRecord[]): string[] {
  const calendars = [
    ...(settings?.kids.flatMap((k) => (k.calendarId ? [k.calendarId] : [])) ?? []),
    ...(settings?.sharedCalendarIds ?? []),
  ];
  const folders = [
    settings?.slideshowFolderId ?? null,
    ...devices
      .filter((d) => d.role === "device" && !d.revokedAt)
      .map((d) => d.settings.slideshowFolderId),
  ].filter((f): f is string => f !== null);
  return [
    ...new Set([...calendars.map((c) => `calendar:${c}`), ...folders.map((f) => `folder:${f}`)]),
  ];
}

/**
 * One family's claims on Google resources. Settings that name a resource are
 * saved only after `acquire` succeeds; `releaseExcept` afterwards frees what
 * the family no longer uses, so another family may take it.
 */
export class FamilyClaims {
  constructor(
    private readonly claims: ClaimStore,
    readonly familyId: string,
  ) {}

  /** Claims every resource; throws ConflictError (claiming none) if another family has one. */
  async acquire(resources: string[]): Promise<void> {
    const held = new Set(await this.claims.listFor(this.familyId));
    const added: string[] = [];
    for (const resource of resources) {
      if (held.has(resource)) continue;
      if (!(await this.claims.claim(resource, this.familyId))) {
        await Promise.all(added.map((r) => this.claims.release(r, this.familyId)));
        throw new ConflictError(`${describe(resource)} is already used by another family`);
      }
      added.push(resource);
    }
  }

  async releaseExcept(resources: string[]): Promise<void> {
    const keep = new Set(resources);
    const held = await this.claims.listFor(this.familyId);
    await Promise.all(
      held.filter((r) => !keep.has(r)).map((r) => this.claims.release(r, this.familyId)),
    );
  }
}

function describe(resource: string): string {
  const [kind, ...rest] = resource.split(":");
  const id = rest.join(":");
  return kind === "folder" ? `Drive folder ${id}` : `Google calendar ${id}`;
}
