import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  type CredentialRole,
  DeviceInput,
  DeviceSettings,
  type DeviceSummary,
} from "@kids-dash/core";
import { NotFoundError } from "./errors";
import { type FamilyClaims, familyResources } from "./family-scope";
import type { Clock, DeviceRecord, DeviceStore, SettingsStore } from "./ports";

/** Writing lastSeenAt on every request would be one write per poll; this is plenty. */
export const LAST_SEEN_RESOLUTION_MS = 10 * 60 * 1000;

const TOKEN_PATTERN = /^([0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;

export interface DeviceServiceDeps {
  clock: Clock;
  devices: DeviceStore;
  /**
   * The family whose frames these are, with its settings and claims. Absent
   * only for the instance that checks tokens across families (authenticate).
   */
  family?: { claims: FamilyClaims; settings: SettingsStore };
}

/**
 * Device credentials. A token is `<id>.<secret>` with a 256-bit secret; only the
 * secret's sha256 is stored, so the table never holds a usable credential.
 */
export class DeviceService {
  constructor(private readonly deps: DeviceServiceDeps) {}

  async register(input: unknown): Promise<{ device: DeviceSummary; token: string }> {
    const { name, role } = DeviceInput.parse(input);
    const familyId = this.family().claims.familyId;
    const id = randomBytes(8).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const record: DeviceRecord = {
      id,
      familyId,
      name,
      role,
      secretHash: hashSecret(secret),
      createdAt: this.deps.clock.now().toISOString(),
      lastSeenAt: null,
      revokedAt: null,
      settings: DeviceSettings.parse({}),
      appVersion: null,
      appVersionAt: null,
    };
    await this.deps.devices.put(record);
    return { device: summary(record), token: `${id}.${secret}` };
  }

  async list(): Promise<DeviceSummary[]> {
    return (await this.deps.devices.list()).map(summary);
  }

  async revoke(id: string): Promise<DeviceSummary> {
    const record = await this.deps.devices.get(id);
    if (!record) throw new NotFoundError(`No device ${id}`);
    if (record.revokedAt) return summary(record);
    const revoked = { ...record, revokedAt: this.deps.clock.now().toISOString() };
    await this.deps.devices.put(revoked);
    return summary(revoked);
  }

  /** Replaces a frame's own settings (null fields fall back to the family's). */
  async updateSettings(id: string, input: unknown): Promise<DeviceSummary> {
    const settings = DeviceSettings.parse(input);
    const record = await this.deps.devices.get(id);
    if (!record || record.revokedAt) throw new NotFoundError(`No device ${id}`);
    const updated = { ...record, settings };
    // Another frame's folder override is a resource too: claim it before saving.
    const { claims, settings: familySettings } = this.family();
    const others = (await this.deps.devices.list()).filter((d) => d.id !== id);
    const resources = familyResources(await familySettings.get(), [...others, updated]);
    await claims.acquire(resources);
    await this.deps.devices.put(updated);
    await claims.releaseExcept(resources);
    return summary(updated);
  }

  /** Records the app build a frame says it runs; written only when it changes. */
  async reportVersion(id: string, versionCode: number): Promise<void> {
    const record = await this.deps.devices.get(id);
    if (!record || record.appVersion === versionCode) return;
    await this.deps.devices.put({
      ...record,
      appVersion: versionCode,
      appVersionAt: this.deps.clock.now().toISOString(),
    });
  }

  /** Who a valid, unrevoked token belongs to; null otherwise. */
  async authenticate(
    token: string | undefined,
  ): Promise<{ id: string; role: CredentialRole; familyId: string } | null> {
    const match = TOKEN_PATTERN.exec(token?.replace(/^Bearer\s+/i, "") ?? "");
    if (!match) return null;
    const [, id = "", secret = ""] = match;
    const record = await this.deps.devices.get(id);
    // A credential belongs to a family; one without (not yet migrated) works nowhere.
    if (!record || record.revokedAt || !record.familyId) return null;

    const expected = Buffer.from(record.secretHash, "hex");
    const actual = Buffer.from(hashSecret(secret), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    const now = this.deps.clock.now();
    const lastSeen = record.lastSeenAt ? Date.parse(record.lastSeenAt) : 0;
    if (now.getTime() - lastSeen >= LAST_SEEN_RESOLUTION_MS) {
      await this.deps.devices.put({ ...record, lastSeenAt: now.toISOString() });
    }
    return { id, role: record.role, familyId: record.familyId };
  }

  private family(): NonNullable<DeviceServiceDeps["family"]> {
    if (!this.deps.family) throw new Error("DeviceService needs a family for this");
    return this.deps.family;
  }
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function summary({ secretHash: _secret, familyId: _family, ...rest }: DeviceRecord): DeviceSummary {
  return rest;
}
