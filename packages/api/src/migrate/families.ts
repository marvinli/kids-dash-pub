import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { DeviceSettings, FamilyId, Settings } from "@kids-dash/core";
import { DynamoClaimStore, DynamoFamilyStore, familyPartition, Table } from "../adapters/dynamo";
import { familyPrefix, familyResources } from "../services/family-scope";
import type { DeviceRecord } from "../services/ports";

/**
 * One-time move of a single-family deployment's data into a family, for the
 * switch to multiple families. Safe to run again: copies never overwrite what
 * is already there, so a second run after deploying only fills in rows the
 * old code wrote in between. Removing the old copies is a separate, later
 * step (`cleanup`), once the new version is serving from the family.
 *
 * Moves: settings, chores, notes, check-offs, snapshots (not the app release
 * or place lists, which stay shared), incidents, video conversions and the
 * watch state into `FAM#<id>#…`; kid photos and slides to
 * `families/<id>/…` in the bucket. Gives every credential without a family
 * this one, adds the family, and claims its calendars and folders.
 * Counters (hourly) are left to expire.
 */

export interface MigrationOptions {
  familyId: string;
  name: string;
  /** Report what would happen without writing anything. */
  dryRun: boolean;
  /** Delete the old rows and objects that have their copy (run after the deploy). */
  cleanup: boolean;
}

export interface MigrationDeps {
  db: Pick<DynamoDBDocumentClient, "send">;
  tableName: string;
  s3: Pick<S3Client, "send">;
  bucket: string;
  now: Date;
  log: (line: string) => void;
}

export interface MigrationReport {
  family: "created" | "exists" | "skipped";
  rows: { copied: number; present: number; removed: number };
  devices: number;
  claims: { claimed: string[]; conflicts: string[] };
  objects: { copied: number; present: number; removed: number };
}

/** Old partitions that are one family's data; SNAPSHOT is per row (see isFamilySnapshot). */
const FAMILY_PARTITIONS = new Set(["SETTINGS", "CHORE", "NOTE", "INCIDENT", "VIDEO", "WATCH"]);
/** Bucket prefixes that are one family's objects; app/ and art/ stay shared. */
const FAMILY_OBJECTS = ["photos/", "slides/"];

type Item = Record<string, unknown> & { pk: string; sk: string };

export function isLegacyFamilyRow(item: { pk: string; sk: string }): boolean {
  if (item.pk.startsWith("FAM#")) return false;
  if (FAMILY_PARTITIONS.has(item.pk) || item.pk.startsWith("DONE#")) return true;
  return item.pk === "SNAPSHOT" && item.sk !== "APP" && !item.sk.startsWith("PLACES#");
}

export async function migrateToFamilies(
  deps: MigrationDeps,
  options: MigrationOptions,
): Promise<MigrationReport> {
  const familyId = FamilyId.parse(options.familyId);
  const write = !options.dryRun;
  const { log } = deps;
  const report: MigrationReport = {
    family: "skipped",
    rows: { copied: 0, present: 0, removed: 0 },
    devices: 0,
    claims: { claimed: [], conflicts: [] },
    objects: { copied: 0, present: 0, removed: 0 },
  };
  const table = new Table(deps.db as DynamoDBDocumentClient, deps.tableName);
  const prefix = familyPartition(familyId);
  const items = await scan(deps);
  const legacy = items.filter(isLegacyFamilyRow);

  // The family's rows.
  for (const item of legacy) {
    const target = { ...item, pk: `${prefix}${item.pk}` };
    if (options.cleanup) {
      if (!(await exists(deps, target))) {
        log(`keep ${item.pk} ${item.sk}: no copy under ${prefix} yet`);
        continue;
      }
      log(`remove ${item.pk} ${item.sk}`);
      if (write) {
        await deps.db.send(
          new DeleteCommand({ TableName: deps.tableName, Key: { pk: item.pk, sk: item.sk } }),
        );
      }
      report.rows.removed++;
      continue;
    }
    if (await putIfAbsent(deps, target, write)) {
      log(`copy ${item.pk} ${item.sk} -> ${target.pk}`);
      report.rows.copied++;
    } else {
      report.rows.present++;
    }
  }

  if (!options.cleanup) {
    // The family itself.
    const families = new DynamoFamilyStore(table);
    if (await families.get(familyId)) {
      report.family = "exists";
    } else {
      log(`add family ${familyId} (${options.name})`);
      if (write) {
        await families.create({
          id: familyId,
          name: options.name,
          createdAt: deps.now.toISOString(),
        });
      }
      report.family = "created";
    }

    // Credentials from before families become this family's.
    const devices = items.filter((i) => i.pk === "DEVICE");
    for (const device of devices) {
      const data = (device.data ?? {}) as Record<string, unknown>;
      if (typeof data.familyId === "string" && data.familyId) continue;
      log(`give device ${device.sk} (${String(data.name)}) to ${familyId}`);
      if (write) {
        await deps.db.send(
          new UpdateCommand({
            TableName: deps.tableName,
            Key: { pk: "DEVICE", sk: device.sk },
            UpdateExpression: "SET #d.familyId = :family",
            ConditionExpression: "attribute_not_exists(#d.familyId) OR #d.familyId = :empty",
            ExpressionAttributeNames: { "#d": "data" },
            ExpressionAttributeValues: { ":family": familyId, ":empty": "" },
          }),
        );
      }
      report.devices++;
    }

    // Its calendars and folders, so no other family can name them.
    const settingsRow =
      legacy.find((i) => i.pk === "SETTINGS") ?? items.find((i) => i.pk === `${prefix}SETTINGS`);
    const settings = settingsRow ? Settings.parse(settingsRow.data) : null;
    const frames = devices
      .map((d) => d.data as Record<string, unknown>)
      .filter((d) => !d.familyId || d.familyId === familyId)
      .map((d) => frameOf(d));
    const claims = new DynamoClaimStore(table);
    for (const resource of familyResources(settings, frames)) {
      const held = (await claims.listFor(familyId)).includes(resource);
      if (held || !write || (await claims.claim(resource, familyId))) {
        if (!held) log(`claim ${resource}`);
        report.claims.claimed.push(resource);
      } else {
        log(`CONFLICT: ${resource} is claimed by another family`);
        report.claims.conflicts.push(resource);
      }
    }
  }

  // Kid photos and slides.
  for (const from of FAMILY_OBJECTS) {
    for (const key of await listKeys(deps, from)) {
      const target = `${familyPrefix(familyId)}${key}`;
      const there = await objectExists(deps, target);
      if (options.cleanup) {
        if (!there) {
          log(`keep s3 ${key}: no copy yet`);
          continue;
        }
        log(`remove s3 ${key}`);
        if (write) await deps.s3.send(new DeleteObjectCommand({ Bucket: deps.bucket, Key: key }));
        report.objects.removed++;
      } else if (there) {
        report.objects.present++;
      } else {
        log(`copy s3 ${key} -> ${target}`);
        if (write) {
          await deps.s3.send(
            new CopyObjectCommand({
              Bucket: deps.bucket,
              Key: target,
              CopySource: `${deps.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`,
            }),
          );
        }
        report.objects.copied++;
      }
    }
  }
  return report;
}

/** Enough of a stored credential for familyResources (its folder override). */
function frameOf(data: Record<string, unknown>): DeviceRecord {
  return {
    id: String(data.id),
    familyId: "",
    name: String(data.name),
    role: data.role === "agent" ? "agent" : "device",
    secretHash: "",
    createdAt: "",
    lastSeenAt: null,
    revokedAt: typeof data.revokedAt === "string" ? data.revokedAt : null,
    settings: DeviceSettings.parse(data.settings ?? {}),
    appVersion: null,
    appVersionAt: null,
  };
}

async function scan(deps: MigrationDeps): Promise<Item[]> {
  const items: Item[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const out = await deps.db.send(
      new ScanCommand({ TableName: deps.tableName, ExclusiveStartKey: start }),
    );
    items.push(...((out.Items ?? []) as Item[]));
    start = out.LastEvaluatedKey;
  } while (start);
  return items;
}

async function exists(deps: MigrationDeps, key: { pk: string; sk: string }): Promise<boolean> {
  const out = await deps.db.send(
    new GetCommand({ TableName: deps.tableName, Key: { pk: key.pk, sk: key.sk } }),
  );
  return out.Item !== undefined;
}

/** Writes the item unless its key is taken; whether it was (or, dry, would be) written. */
async function putIfAbsent(deps: MigrationDeps, item: Item, write: boolean): Promise<boolean> {
  if (!write) return !(await exists(deps, item));
  try {
    await deps.db.send(
      new PutCommand({
        TableName: deps.tableName,
        Item: item,
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

async function listKeys(deps: MigrationDeps, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const out = await deps.s3.send(
      new ListObjectsV2Command({ Bucket: deps.bucket, Prefix: prefix, ContinuationToken: token }),
    );
    keys.push(...(out.Contents ?? []).flatMap((o) => (o.Key ? [o.Key] : [])));
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

async function objectExists(deps: MigrationDeps, key: string): Promise<boolean> {
  try {
    await deps.s3.send(new HeadObjectCommand({ Bucket: deps.bucket, Key: key }));
    return true;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (error as Error).name === "NotFound") return false;
    throw error;
  }
}
