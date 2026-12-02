import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetFunctionConfigurationCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { migrateToFamilies } from "./families";

/**
 * Operator entry point (packages/api/scripts/migrate-families.mjs builds and
 * runs it with the caller's AWS credentials):
 *
 *   migrate-families --family <id> --name "<name>" --function <AdminFunctionName>
 *       [--dry-run] [--cleanup]
 *
 * The table and bucket are read from the admin function's configuration
 * (or given with --table and --bucket).
 */
export interface CliArgs {
  familyId: string;
  name: string;
  functionName: string | null;
  table: string | null;
  bucket: string | null;
  dryRun: boolean;
  cleanup: boolean;
}

export const USAGE =
  'usage: migrate-families --family <id> --name "<family name>" (--function <AdminFunctionName> | --table <t> --bucket <b>) [--dry-run] [--cleanup]';

export function parseArgs(argv: string[]): CliArgs | null {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    const v = i >= 0 ? argv[i + 1] : undefined;
    return v && !v.startsWith("--") ? v : null;
  };
  const familyId = value("--family");
  const name = value("--name");
  const functionName = value("--function");
  const table = value("--table");
  const bucket = value("--bucket");
  if (!familyId || !name || (!functionName && !(table && bucket))) return null;
  return {
    familyId,
    name,
    functionName,
    table,
    bucket,
    dryRun: argv.includes("--dry-run"),
    cleanup: argv.includes("--cleanup"),
  };
}

export async function main(argv: string[], log: (line: string) => void): Promise<number> {
  const args = parseArgs(argv);
  if (!args) {
    log(USAGE);
    return 2;
  }
  let { table, bucket } = args;
  if (args.functionName) {
    const config = await new LambdaClient({}).send(
      new GetFunctionConfigurationCommand({ FunctionName: args.functionName }),
    );
    table ??= config.Environment?.Variables?.TABLE_NAME ?? null;
    bucket ??= config.Environment?.Variables?.PHOTOS_BUCKET ?? null;
  }
  if (!table || !bucket) {
    log("Could not find the table and bucket; pass --table and --bucket");
    return 2;
  }
  log(
    `${args.dryRun ? "DRY RUN: " : ""}${args.cleanup ? "cleaning up after" : "migrating"} family ${args.familyId} in ${table} / ${bucket}`,
  );
  const report = await migrateToFamilies(
    {
      db: DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      }),
      tableName: table,
      s3: new S3Client({}),
      bucket,
      now: new Date(),
      log,
    },
    args,
  );
  log(JSON.stringify(report, null, 2));
  return report.claims.conflicts.length ? 1 : 0;
}
