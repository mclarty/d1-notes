#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { spawnSync } from "node:child_process";

const LOCAL_CONFIG = "wrangler.local.jsonc";

function arg(name, fallback = "") {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) return process.argv[index + 1] || fallback;
  return fallback;
}

function flag(name) {
  return process.argv.includes(`--${name}`);
}

function parseCreatedDatabaseId(text) {
  const match = text.match(/database_id\s*[:=]\s*"?([0-9a-f-]{36})"?/i) || text.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match?.[1] ?? "";
}

async function prompt(rl, label, fallback) {
  const suffix = fallback ? ` [${fallback}]` : "";
  const answer = (await rl.question(`${label}${suffix}: `)).trim();
  return answer || fallback;
}

function writeLocalConfig(values) {
  const config = {
    $schema: "./node_modules/wrangler/config-schema.json",
    name: values.workerName,
    main: "src/worker/index.ts",
    compatibility_date: "2026-12-23",
    compatibility_flags: ["nodejs_compat"],
    upload_source_maps: true,
    observability: { enabled: true, traces: { enabled: true } },
    assets: {
      directory: "./dist/client",
      binding: "ASSETS",
      not_found_handling: "single-page-application",
      run_worker_first: true,
    },
    vars: {
      APP_NAME: values.appName,
      APP_HOSTNAME: values.appHostname,
      BASE_DOMAIN: values.baseDomain,
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: values.databaseName,
        database_id: values.databaseId,
        migrations_dir: "migrations",
      },
    ],
    r2_buckets: [
      {
        binding: "ATTACHMENTS",
        bucket_name: values.bucketName,
      },
    ],
  };
  writeFileSync(LOCAL_CONFIG, `${JSON.stringify(config, null, 2)}\n`);
}

async function main() {
  const interactive = !flag("yes") && process.stdin.isTTY;
  const rl = interactive ? createInterface({ input, output }) : null;

  const workerName = arg("worker-name") || (rl ? await prompt(rl, "Worker name", "d1-notes") : "d1-notes");
  const appName = arg("app-name") || (rl ? await prompt(rl, "App name", "D1 Notes") : "D1 Notes");
  const appHostname = arg("app-hostname") || (rl ? await prompt(rl, "App hostname", "notes.example.com") : "notes.example.com");
  const baseDomain = arg("base-domain") || (rl ? await prompt(rl, "Base domain", "example.com") : "example.com");
  const databaseName = arg("database-name") || (rl ? await prompt(rl, "D1 database name", "d1-notes") : "d1-notes");
  let databaseId = arg("database-id");
  const bucketName = arg("bucket-name") || (rl ? await prompt(rl, "R2 bucket name", "d1-notes-attachments") : "d1-notes-attachments");
  const createResources = flag("create") || (rl ? (await prompt(rl, "Create the D1 database and R2 bucket now? (y/N)", "N")).toLowerCase() === "y" : false);

  if (createResources) {
    const d1 = spawnSync("npx", ["wrangler", "d1", "create", databaseName], { encoding: "utf8" });
    process.stdout.write(d1.stdout || "");
    process.stderr.write(d1.stderr || "");
    if (d1.status !== 0) process.exit(d1.status ?? 1);
    databaseId = databaseId || parseCreatedDatabaseId(`${d1.stdout}\n${d1.stderr}`);
    const r2 = spawnSync("npx", ["wrangler", "r2", "bucket", "create", bucketName], { encoding: "utf8" });
    process.stdout.write(r2.stdout || "");
    process.stderr.write(r2.stderr || "");
    if (r2.status !== 0) process.exit(r2.status ?? 1);
  }

  if (!databaseId && rl) {
    databaseId = await prompt(rl, "D1 database_id", "");
  }
  rl?.close();

  if (!databaseId) {
    console.error("A D1 database_id is required. Run `npx wrangler d1 create <name>` and pass --database-id, or use --create.");
    process.exit(1);
  }

  if (existsSync(LOCAL_CONFIG) && !flag("force")) {
    console.error(`${LOCAL_CONFIG} already exists. Re-run with --force to overwrite it.`);
    process.exit(1);
  }

  writeLocalConfig({
    workerName,
    appName,
    appHostname: appHostname.toLowerCase(),
    baseDomain: baseDomain.toLowerCase(),
    databaseName,
    databaseId,
    bucketName,
  });

  console.log(`Wrote ${LOCAL_CONFIG}`);
  console.log("Next:");
  console.log(`  npx wrangler d1 migrations apply ${databaseName} --remote --config ${LOCAL_CONFIG}`);
  console.log("  npm run deploy");
  console.log(`  npx wrangler domains add ${appHostname} --config ${LOCAL_CONFIG}`);
  console.log(`Then add a Worker route *.${baseDomain}/* so public collection subdomains reach this Worker.`);
}

await main();
