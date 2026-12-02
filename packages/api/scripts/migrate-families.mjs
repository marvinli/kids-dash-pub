// Moves a single-family deployment's data into one family (see
// src/migrate/families.ts). Builds the TypeScript with esbuild, then runs it
// with your AWS credentials:
//
//   AWS_PROFILE=<profile> AWS_REGION=<region> node packages/api/scripts/migrate-families.mjs \
//     --family <id> --name "<name>" --function <AdminFunctionName> [--dry-run] [--cleanup]
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const outfile = join(await mkdtemp(join(tmpdir(), "kids-dash-migrate-")), "migrate.mjs");
await build({
  entryPoints: [join(here, "../src/migrate/cli.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  logLevel: "warning",
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
const { main } = await import(pathToFileURL(outfile).href);
process.exitCode = await main(process.argv.slice(2), (line) => console.log(line));
