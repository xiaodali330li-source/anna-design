// `pnpm dev:anna` launcher.
//
// Prefers a local anna-app-cli checkout (ANNA_APP_CLI=/path/to/cli.js) and runs
// the Python bridge from a matrix-nexus checkout when one is present
// (ANNA_NEXUS_ROOT=/path/to/matrix-nexus); otherwise falls back to the
// installed `anna-app` on PATH.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const siblings = resolve(appDir, "..", "..", "..");

const nexusRoot = process.env.ANNA_NEXUS_ROOT || resolve(siblings, "matrix-nexus");
const localCli = process.env.ANNA_APP_CLI || resolve(siblings, "anna-app-cli", "dist", "cli.js");

// In-memory (legacy) storage + `--no-llm` by default so the harness starts
// without `anna-app login` (this app's v0 uses neither APS nor the LLM bridge).
// Pass `--storage aps` / drop `--no-llm` yourself to exercise those paths.
const args = ["dev", "--storage", "legacy", "--no-llm", ...process.argv.slice(2)];
if (existsSync(resolve(nexusRoot, "packages/anna-app-runtime-local/pyproject.toml"))) {
  args.push("--matrix-nexus-root", nexusRoot);
}

let cmd;
let cmdArgs;
if (existsSync(localCli)) {
  console.log(`[dev-anna] using local anna-app-cli: ${localCli}`);
  cmd = process.execPath;
  cmdArgs = [localCli, ...args];
} else {
  console.log("[dev-anna] using the installed `anna-app` CLI on PATH");
  cmd = "anna-app";
  cmdArgs = args;
}

const child = spawn(cmd, cmdArgs, { stdio: "inherit", cwd: appDir, shell: cmd === "anna-app" });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
