#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const LOCAL_CONFIG = "wrangler.local.jsonc";
const TRACKED_CONFIG = "wrangler.jsonc";
const PLACEHOLDER_D1_DATABASE_ID = "00000000-0000-0000-0000-000000000001";

function stripJsonc(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function loadConfig(path) {
  return JSON.parse(stripJsonc(readFileSync(path, "utf8")));
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
if (!args.length) {
  fail("Usage: node scripts/wrangler.mjs <wrangler args>");
}

const remote = args[0] === "deploy" || args.includes("--remote");
const configPath = existsSync(LOCAL_CONFIG) ? LOCAL_CONFIG : TRACKED_CONFIG;

if (remote && configPath !== LOCAL_CONFIG) {
  fail(
    "Remote deploy and migrations need wrangler.local.jsonc with your D1 database_id, R2 bucket, and domain vars.\nRun: npm run setup",
  );
}

const config = loadConfig(configPath);
const database = config.d1_databases?.[0] ?? {};
const databaseName = database.database_name || "d1-notes";
const databaseId = database.database_id || "";

if (remote && (!databaseId || databaseId === PLACEHOLDER_D1_DATABASE_ID)) {
  fail(`${configPath} still uses the placeholder D1 database_id. Paste the id from \`npx wrangler d1 create\`.`);
}

const forwarded = [...args];
if (forwarded[0] === "d1" && forwarded[1] === "migrations" && forwarded[2] === "apply") {
  forwarded[3] = databaseName;
}

if (!forwarded.includes("--config")) {
  forwarded.push("--config", configPath);
}

const child = spawn("npx", ["wrangler", ...forwarded], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));
