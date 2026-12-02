import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetFunctionConfigurationCommand, LambdaClient } from "@aws-sdk/client-lambda";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { FAMILY } from "../../test/fakes";
import { main, parseArgs } from "./cli";
import { isLegacyFamilyRow, type MigrationOptions, migrateToFamilies } from "./families";

const ddb = mockClient(DynamoDBDocumentClient);
const s3 = mockClient(S3Client);
const lambda = mockClient(LambdaClient);

type Row = { pk: string; sk: string; data?: unknown; expiresAt?: number };
const key = (pk: string, sk: string) => `${pk}\u0000${sk}`;
const failed = () => new ConditionalCheckFailedException({ message: "taken", $metadata: {} });

/**
 * Just enough DynamoDB and S3 to run the migration for real: the conditions
 * it relies on (put if absent, the claim and device-update conditions) hold.
 */
function memory(rows: Row[], objects: string[]) {
  const db = new Map(rows.map((r) => [key(r.pk, r.sk), structuredClone(r)]));
  const bucket = new Set(objects);
  ddb.on(ScanCommand).callsFake(() => ({ Items: [...db.values()].map((r) => structuredClone(r)) }));
  ddb.on(GetCommand).callsFake(({ Key }) => ({ Item: db.get(key(Key.pk, Key.sk)) }));
  ddb.on(QueryCommand).callsFake(({ ExpressionAttributeValues }) => ({
    Items: [...db.values()].filter((r) => r.pk === ExpressionAttributeValues[":pk"]),
  }));
  ddb.on(PutCommand).callsFake(({ Item, ConditionExpression, ExpressionAttributeValues }) => {
    const existing = db.get(key(Item.pk, Item.sk));
    if (existing && ConditionExpression === "attribute_not_exists(pk)") throw failed();
    if (
      existing &&
      ConditionExpression?.includes("#d.familyId = :family") &&
      (existing.data as { familyId: string }).familyId !== ExpressionAttributeValues[":family"]
    ) {
      throw failed();
    }
    db.set(key(Item.pk, Item.sk), Item);
    return {};
  });
  ddb.on(DeleteCommand).callsFake(({ Key }) => {
    db.delete(key(Key.pk, Key.sk));
    return {};
  });
  ddb.on(UpdateCommand).callsFake(({ Key, ExpressionAttributeValues }) => {
    const row = db.get(key(Key.pk, Key.sk));
    const data = row?.data as { familyId?: string };
    if (data.familyId) throw failed();
    data.familyId = ExpressionAttributeValues[":family"];
    return {};
  });
  s3.on(ListObjectsV2Command).callsFake(({ Prefix }) => ({
    Contents: [...bucket].filter((k) => k.startsWith(Prefix)).map((Key) => ({ Key })),
    IsTruncated: false,
  }));
  s3.on(HeadObjectCommand).callsFake(({ Key }) => {
    if (bucket.has(Key)) return {};
    throw Object.assign(new Error("NotFound"), { name: "NotFound" });
  });
  s3.on(CopyObjectCommand).callsFake(({ Key, CopySource }) => {
    expect(CopySource).toMatch(/^photos-bucket\//);
    bucket.add(Key);
    return {};
  });
  s3.on(DeleteObjectCommand).callsFake(({ Key }) => {
    bucket.delete(Key);
    return {};
  });
  return { db, bucket };
}

const frame = (id: string, extra: Record<string, unknown> = {}) => ({
  pk: "DEVICE",
  sk: id,
  data: {
    id,
    name: "Kitchen",
    role: "device",
    revokedAt: null,
    settings: { slideshowFolderId: "KitchenFolder1", greetingName: null },
    ...extra,
  },
});

const LEGACY: Row[] = [
  { pk: "SETTINGS", sk: "SETTINGS", data: { ...FAMILY, slideshowFolderId: "FamilyFolder01" } },
  { pk: "CHORE", sk: "maya#bed", data: { id: "bed" } },
  { pk: "NOTE", sk: "2026-11-20#book", data: { id: "book" }, expiresAt: 1 },
  { pk: "DONE#2026-11-24", sk: "maya#bed", data: { doneAt: "2026-11-24" } },
  { pk: "SNAPSHOT", sk: "CALENDAR", data: { events: [] } },
  { pk: "SNAPSHOT", sk: "SLIDES#FamilyFolder01", data: { slides: [] } },
  { pk: "SNAPSHOT", sk: "APP", data: { versionCode: 9 } },
  { pk: "SNAPSHOT", sk: "PLACES#country", data: { candidates: [] } },
  { pk: "COUNTER", sk: "events#x", data: {} },
  { pk: "INCIDENT", sk: "2026-11-20T00:00:00Z#abc", data: {} },
  { pk: "VIDEO", sk: "v#1", data: {} },
  { pk: "WATCH", sk: "OFFLINE", data: {} },
  frame("a".repeat(16)),
  frame("b".repeat(16), { familyId: "other", settings: { slideshowFolderId: "OtherFolder001" } }),
];
const OBJECTS = ["photos/maya/1.jpg", "slides/2.jpg", "app/3.apk", "art/4.webp"];

const options = (over: Partial<MigrationOptions> = {}): MigrationOptions => ({
  familyId: "li",
  name: "The Lis",
  dryRun: false,
  cleanup: false,
  ...over,
});

function deps(lines: string[] = []) {
  return {
    db: DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" })),
    tableName: "kids",
    s3: new S3Client({ region: "us-east-1" }),
    bucket: "photos-bucket",
    now: new Date("2026-11-25T12:00:00Z"),
    log: (line: string) => lines.push(line),
  };
}

beforeEach(() => {
  ddb.reset();
  s3.reset();
  lambda.reset();
});

describe("migrateToFamilies", () => {
  it("tells a family's rows from shared ones", () => {
    expect(isLegacyFamilyRow({ pk: "SETTINGS", sk: "SETTINGS" })).toBe(true);
    expect(isLegacyFamilyRow({ pk: "DONE#2026-11-24", sk: "a#b" })).toBe(true);
    expect(isLegacyFamilyRow({ pk: "SNAPSHOT", sk: "TRIVIA" })).toBe(true);
    expect(isLegacyFamilyRow({ pk: "SNAPSHOT", sk: "APP" })).toBe(false);
    expect(isLegacyFamilyRow({ pk: "SNAPSHOT", sk: "PLACES#city" })).toBe(false);
    expect(isLegacyFamilyRow({ pk: "DEVICE", sk: "x" })).toBe(false);
    expect(isLegacyFamilyRow({ pk: "COUNTER", sk: "x" })).toBe(false);
    expect(isLegacyFamilyRow({ pk: "FAM#li#SETTINGS", sk: "SETTINGS" })).toBe(false);
  });

  it("copies the family's data, adopts its frames and claims its resources", async () => {
    const { db, bucket } = memory(LEGACY, OBJECTS);
    const report = await migrateToFamilies(deps(), options());
    expect(report).toEqual({
      family: "created",
      rows: { copied: 9, present: 0, removed: 0 },
      devices: 1,
      claims: {
        claimed: [
          "calendar:maya@cal",
          "calendar:family@cal",
          "folder:FamilyFolder01",
          "folder:KitchenFolder1",
        ],
        conflicts: [],
      },
      objects: { copied: 2, present: 0, removed: 0 },
    });
    expect(db.get(key("FAM#li#NOTE", "2026-11-20#book"))).toEqual({
      pk: "FAM#li#NOTE",
      sk: "2026-11-20#book",
      data: { id: "book" },
      expiresAt: 1,
    });
    expect(db.has(key("FAM#li#SNAPSHOT", "APP"))).toBe(false);
    expect(db.has(key("FAM#li#COUNTER", "events#x"))).toBe(false);
    expect(db.get(key("FAMILY", "li"))?.data).toMatchObject({ id: "li", name: "The Lis" });
    expect(db.get(key("DEVICE", "a".repeat(16)))?.data).toMatchObject({ familyId: "li" });
    expect(db.get(key("DEVICE", "b".repeat(16)))?.data).toMatchObject({ familyId: "other" });
    expect([...bucket].sort()).toEqual(
      [...OBJECTS, "families/li/photos/maya/1.jpg", "families/li/slides/2.jpg"].sort(),
    );
    // The old rows stay until cleanup.
    expect(db.has(key("SETTINGS", "SETTINGS"))).toBe(true);
  });

  it("never overwrites on a second run, and fills in only what is new", async () => {
    const { db } = memory(LEGACY, OBJECTS);
    await migrateToFamilies(deps(), options());
    // The new version has written its own settings; the old one a late check-off.
    db.set(key("FAM#li#SETTINGS", "SETTINGS"), {
      pk: "FAM#li#SETTINGS",
      sk: "SETTINGS",
      data: { ...FAMILY, timezone: "UTC" },
    });
    db.set(key("DONE#2026-11-25", "maya#bed"), { pk: "DONE#2026-11-25", sk: "maya#bed" });
    const again = await migrateToFamilies(deps(), options());
    expect(again).toMatchObject({
      family: "exists",
      rows: { copied: 1, present: 9 },
      devices: 0,
      claims: { conflicts: [] },
      objects: { copied: 0, present: 2 },
    });
    expect(db.get(key("FAM#li#SETTINGS", "SETTINGS"))?.data).toMatchObject({ timezone: "UTC" });
  });

  it("writes nothing on a dry run", async () => {
    const { db, bucket } = memory(LEGACY, OBJECTS);
    const lines: string[] = [];
    const report = await migrateToFamilies(deps(lines), options({ dryRun: true }));
    expect(report.rows.copied).toBe(9);
    expect(report.family).toBe("created");
    expect(report.devices).toBe(1);
    expect(report.objects.copied).toBe(2);
    expect(db.size).toBe(LEGACY.length);
    expect(bucket.size).toBe(OBJECTS.length);
    expect(lines).toContain("copy SETTINGS SETTINGS -> FAM#li#SETTINGS");
    expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
    expect(s3.commandCalls(CopyObjectCommand)).toHaveLength(0);
  });

  it("reports a resource another family already holds", async () => {
    const { db } = memory(
      [...LEGACY, { pk: "CLAIM", sk: "calendar:maya@cal", data: { familyId: "other" } }],
      [],
    );
    const lines: string[] = [];
    const report = await migrateToFamilies(deps(lines), options());
    expect(report.claims.conflicts).toEqual(["calendar:maya@cal"]);
    expect(lines).toContain("CONFLICT: calendar:maya@cal is claimed by another family");
    expect(db.get(key("CLAIM", "calendar:maya@cal"))?.data).toMatchObject({ familyId: "other" });
  });

  it("cleans up only what has its copy", async () => {
    const { db, bucket } = memory(LEGACY, OBJECTS);
    await migrateToFamilies(deps(), options());
    // Written by the old code after the copy: kept, with a note.
    db.set(key("NOTE", "2026-11-26#late"), { pk: "NOTE", sk: "2026-11-26#late" });
    bucket.add("slides/late.jpg");
    const lines: string[] = [];
    const report = await migrateToFamilies(deps(lines), options({ cleanup: true }));
    expect(report.rows).toEqual({ copied: 0, present: 0, removed: 9 });
    expect(report.objects).toEqual({ copied: 0, present: 0, removed: 2 });
    expect(db.has(key("SETTINGS", "SETTINGS"))).toBe(false);
    expect(db.has(key("NOTE", "2026-11-26#late"))).toBe(true);
    expect(db.has(key("SNAPSHOT", "APP"))).toBe(true);
    expect(bucket.has("slides/late.jpg")).toBe(true);
    expect(bucket.has("app/3.apk")).toBe(true);
    expect(lines).toContain("keep NOTE 2026-11-26#late: no copy under FAM#li# yet");
    expect(lines).toContain("keep s3 slides/late.jpg: no copy yet");
  });

  it("refuses a bad family id and passes on unexpected errors", async () => {
    memory([], []);
    await expect(migrateToFamilies(deps(), options({ familyId: "Not Valid" }))).rejects.toThrow();
    memory(LEGACY, []);
    ddb.on(PutCommand).rejects(new Error("throttled"));
    await expect(migrateToFamilies(deps(), options())).rejects.toThrow("throttled");
    memory([], ["photos/x.jpg"]);
    s3.on(HeadObjectCommand).rejects(new Error("denied"));
    await expect(migrateToFamilies(deps(), options())).rejects.toThrow("denied");
  });

  it("pages through large tables and buckets", async () => {
    ddb
      .on(ScanCommand)
      .resolvesOnce({ Items: [LEGACY[1] as Row], LastEvaluatedKey: { pk: "x" } })
      .resolvesOnce({ Items: [] });
    ddb.on(GetCommand).resolves({});
    ddb.on(PutCommand).resolves({});
    ddb.on(QueryCommand).resolves({ Items: [] });
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: "photos/a.jpg" }, {}],
        IsTruncated: true,
        NextContinuationToken: "t",
      })
      .resolves({ Contents: [], IsTruncated: false });
    s3.on(HeadObjectCommand).rejects({ $metadata: { httpStatusCode: 404 } });
    s3.on(CopyObjectCommand).resolves({});
    const report = await migrateToFamilies(deps(), options());
    expect(report.rows.copied).toBe(1);
    expect(report.objects.copied).toBe(1);
    expect(ddb.commandCalls(ScanCommand)).toHaveLength(2);
  });
});

describe("migrate-families CLI", () => {
  it("parses its arguments", () => {
    expect(parseArgs(["--family", "li", "--name", "Lis", "--function", "Admin"])).toEqual({
      familyId: "li",
      name: "Lis",
      functionName: "Admin",
      table: null,
      bucket: null,
      dryRun: false,
      cleanup: false,
    });
    expect(
      parseArgs(["--family", "li", "--name", "Lis", "--table", "t", "--bucket", "b", "--dry-run"]),
    ).toMatchObject({ table: "t", bucket: "b", dryRun: true });
    expect(parseArgs(["--family", "li", "--name", "Lis"])).toBeNull();
    expect(parseArgs(["--family", "--name", "Lis", "--function", "f"])).toBeNull();
  });

  it("finds the table and bucket from the admin function and runs", async () => {
    memory(LEGACY, OBJECTS);
    lambda.on(GetFunctionConfigurationCommand).resolves({
      Environment: { Variables: { TABLE_NAME: "kids", PHOTOS_BUCKET: "photos-bucket" } },
    });
    const lines: string[] = [];
    const args = ["--family", "li", "--name", "Lis", "--function", "Admin", "--dry-run"];
    expect(await main(args, (l) => lines.push(l))).toBe(0);
    expect(lines[0]).toBe("DRY RUN: migrating family li in kids / photos-bucket");
    expect(JSON.parse(lines.at(-1) ?? "{}")).toMatchObject({ family: "created" });
  });

  it("exits non-zero on bad usage, a missing table, or a conflict", async () => {
    const lines: string[] = [];
    expect(await main([], (l) => lines.push(l))).toBe(2);
    expect(lines[0]).toMatch(/^usage:/);
    lambda.on(GetFunctionConfigurationCommand).resolves({});
    expect(
      await main(["--family", "li", "--name", "Lis", "--function", "Admin"], (l) => lines.push(l)),
    ).toBe(2);
    memory([...LEGACY, { pk: "CLAIM", sk: "folder:FamilyFolder01", data: { familyId: "x" } }], []);
    expect(
      await main(
        [
          "--family",
          "li",
          "--name",
          "Lis",
          "--table",
          "kids",
          "--bucket",
          "photos-bucket",
          "--cleanup",
        ],
        () => {},
      ),
    ).toBe(0);
    expect(
      await main(
        ["--family", "li", "--name", "Lis", "--table", "kids", "--bucket", "photos-bucket"],
        () => {},
      ),
    ).toBe(1);
  });
});
