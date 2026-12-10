#!/usr/bin/env node
// Run from any directory. Validates every value before atomically updating only links.json.
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { releaseHosts, validateReleaseLink } from "../assets/release-links.mjs";

const configPath = fileURLToPath(new URL("../assets/links.json", import.meta.url));
const args = process.argv.slice(2);
const help = `Usage: node tools/set-links.mjs [--SERVICE HTTPS_URL ...] [--dry-run]
Services: ${Object.keys(releaseHosts).join(", ")}
Unspecified services keep their existing value. Use --SERVICE "" to hide one.
--dry-run validates and prints the resulting config without writing.
No deployment, Git commit or network request is performed.
`;

try {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(help);
  } else {
    if (!args.length) throw new Error(help);
    const config = JSON.parse(await readFile(configPath, "utf8"));
    const updates = new Map();
    let dryRun = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--dry-run") { dryRun = true; continue; }
      const service = arg.startsWith("--") ? arg.slice(2) : "";
      if (!Object.hasOwn(releaseHosts, service)) throw new Error("Unknown option: " + arg);
      if (updates.has(service)) throw new Error("Repeated option: " + arg);
      if (i + 1 >= args.length || args[i + 1].startsWith("--")) throw new Error("Missing URL for " + arg);
      updates.set(service, validateReleaseLink(service, args[++i]));
    }
    if (!updates.size) throw new Error("Supply at least one service URL.\n" + help);
    const next = { ...config, ...Object.fromEntries(updates) };
    for (const [service, value] of Object.entries(next)) {
      next[service] = validateReleaseLink(service, value);
    }
    const content = JSON.stringify(next, null, 2) + "\n";
    if (!dryRun) {
      const temporaryPath = configPath + "." + process.pid + ".tmp";
      try {
        await writeFile(temporaryPath, content, { flag: "wx" });
        await rename(temporaryPath, configPath);
      } finally {
        await rm(temporaryPath, { force: true });
      }
    }
    console.log(dryRun ? "Validated only; no file changed." : "Updated assets/links.json; not deployed.");
    console.log(content);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
