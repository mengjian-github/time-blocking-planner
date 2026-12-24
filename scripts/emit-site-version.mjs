#!/usr/bin/env node
// Emits this build's measured version id for the analytics kit, and tells the
// Worker the same value so its server-created event rows (checkout_started and
// friends) carry props.site_version_id from the environment
// (SHIPSITE_EVENT_VERSION, owner-accounts.md > Events), never from visitor input.
//
// The value is a measurement the platform already hands this build:
//   SHIPSITE_VERSION_ID, set by the ShipSite build check workflow and by the
//   version this tree starts from (a commit whose message names it), else the
//   NEXT_PUBLIC_SHIPSITE_VERSION_ID already in the environment, else the
//   latest version commit reachable from HEAD.
// Nothing here invents a version from a timestamp: with none at all the page
// reports "unversioned" as it always did and the Worker reports nothing.
//
// Writes only when the bytes change (a rebuild of the same tree touches
// nothing):
//   - lib/shipsite-version.json, read by PageRenderer for the rendered
//     shipsite-version meta tag the browser kit reads back;
//   - wrangler.toml, so `wrangler deploy --env preview|production` carries
//     SHIPSITE_EVENT_VERSION with this build's version as its value.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

// The same shape versionFromBuild() keeps from the rendered meta tag.
const VALID_VERSION = /^[A-Za-z0-9._-]{8,128}$/;

/** Every version id named by this tree's history, newest first. */
export function versionIdFromLog(log) {
  for (const line of String(log ?? "").split("\n")) {
    const match = /^ShipSite: version (ver_[A-Za-z0-9._-]+)(?:,|$)/.exec(line.trim());
    if (match && VALID_VERSION.test(match[1])) return match[1];
  }
  return null;
}

/** The version this build measures: env first (the workflow's own value), then git. */
export async function measuredVersionId(root = ".") {
  const fromEnv = process.env.SHIPSITE_VERSION_ID || process.env.NEXT_PUBLIC_SHIPSITE_VERSION_ID;
  if (fromEnv && VALID_VERSION.test(fromEnv)) return fromEnv.trim();
  try {
    const log = execFileSync("git", ["log", "-200", "--format=%s"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 20 });
    const found = versionIdFromLog(log);
    if (found) return found;
  } catch { /* no git here: the build keeps reporting "unversioned" */ }
  return "unversioned";
}

const LIB_PATH = join("lib", "shipsite-version.json");
const TOML_PATH = "wrangler.toml";
const VAR_PREFIX = "SHIPSITE_EVENT_VERSION";

/** lib/shipsite-version.json's body for `versionId`. */
export function versionFileBody(versionId) {
  return `${JSON.stringify({ versionId }, null, 2)}\n`;
}

/** wrangler.toml with VAR_PREFIX set to `versionId` in every table that has vars. */
export function tomlWithVersion(source, versionId) {
  const lines = String(source).split("\n");
  const out = [];
  let table = "";
  let replaced = 0;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      table = header[1];
      out.push(line);
      continue;
    }
    const varLine = new RegExp(`^\\s*${VAR_PREFIX}\\s*=`).exec(line);
    if (varLine && (table === "vars" || /^env\.[^.]+\.vars$/.test(table))) {
      out.push(`${VAR_PREFIX} = ${JSON.stringify(versionId)}`);
      replaced += 1;
      continue;
    }
    out.push(line);
  }
  // The key the Worker reads must be declared before it can be replaced:
  // add it after [vars] and under each env's [env.<name>.vars] table
  // ([env.<name>.vars] inherits [vars], but the deploy contract records
  // what the Worker reads on each env explicitly).
  // The deploy contract (worker.mjs > the deploy agent) refuses to guess a
  // binding wrangler.toml does not record, so an undeclared var never
  // reaches production at all.
  if (replaced === 0) {
    const assignment = `${VAR_PREFIX} = ${JSON.stringify(versionId)}`;
    const envHeaders = [];
    for (const line of out) {
      const header = /^env\.([^.]+)$/.exec(line.trim().slice(1, -1));
      if (header) envHeaders.push(header[1]);
    }
    const anchors = [];
    let inVars = false;
    for (let i = 0; i < out.length; i += 1) {
      const name = /^\s*\[([^\]]+)\]\s*$/.exec(out[i])?.[1];
      if (name === "vars") inVars = true;
      else if (name) inVars = /^env\.[^.]+$/.test(name);
      else if (inVars) {
        anchors.push(i);
        inVars = false;
      }
    }
    if (anchors.length) {
      const wanted = new Map(anchors.map((index) => [index, `${VAR_PREFIX} = ${JSON.stringify(versionId)}`]));
      for (let index = out.length - 1; index >= 0; index -= 1) {
        const row = wanted.get(index);
        if (row) out.splice(index + 1, 0, row, "");
      }
      for (const name of envHeaders) {
        const index = out.findIndex((line) => line.trim() === `[env.${name}.vars]`);
        if (index >= 0) out.splice(index + 1, 0, assignment, "");
      }
      return out.join("\n");
    }
  }
  if (!replaced) throw new Error(`wrangler.toml declares no ${VAR_PREFIX} under [vars] or an env vars table`);
  return out.join("\n");
}

async function changed(path, body) {
  let current = null;
  try { current = await readFile(path, "utf8"); } catch { /* absent: write it */ }
  if (current === body) return false;
  await writeFile(path, body);
  return true;
}

export async function emitSiteVersion(root = ".") {
  const versionId = await measuredVersionId(root);
  const wrote = [];
  if (await changed(join(root, LIB_PATH), versionFileBody(versionId))) wrote.push(LIB_PATH);
  const tomlPath = join(root, TOML_PATH);
  const toml = await readFile(tomlPath, "utf8");
  const next = tomlWithVersion(toml, versionId);
  if (next !== toml) {
    await writeFile(tomlPath, next);
    wrote.push(TOML_PATH);
  }
  return { versionId, wrote };
}

if (process.argv[1] && /emit-site-version\.mjs$/.test(process.argv[1])) {
  try {
    const { versionId, wrote } = await emitSiteVersion(process.argv[2] ?? ".");
    console.log(`emit-site-version: ${versionId}${wrote.length ? ` (wrote ${wrote.join(", ")})` : ""}`);
  } catch (error) {
    // Never block a build: the pages report "unversioned" and the Worker
    // reports no version, exactly as before this script existed.
    console.warn(`emit-site-version: skipped (${error?.message ?? error})`);
  }
}
