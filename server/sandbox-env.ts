import fs from "node:fs";
import path from "node:path";
import { getProjectDir } from "./sandbox-fs";

const RESERVED_PROJECT_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "TMP",
  "TEMP",
  "TMPDIR",
  "NODE_OPTIONS",
  "NODE_PATH",
  "BASH_ENV",
  "ENV",
  "IFS",
  "SHELLOPTS",
  "CDPATH",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "DYLD_INSERT_LIBRARIES",
]);

function copyProjectVariables(target: Record<string, string>, variables: Record<string, string> = {}) {
  for (const [key, rawValue] of Object.entries(variables)) {
    const normalizedKey = String(key || "").trim();
    if (
      !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(normalizedKey)
      || RESERVED_PROJECT_ENV_KEYS.has(normalizedKey.toUpperCase())
      || /^(LD_|DYLD_|NPM_CONFIG_|npm_config_|GIT_CONFIG_)/i.test(normalizedKey)
    ) continue;
    target[normalizedKey] = String(rawValue ?? "");
  }
}

/**
 * Give a workspace process only a minimal runtime environment plus that
 * workspace's own configured variables. Host credentials are never inherited.
 */
export function createSandboxEnvironment(
  projectId: string,
  projectVariables: Record<string, string> = {},
  overrides: Record<string, string> = {},
  hostEnvironment: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const projectDir = getProjectDir(projectId);
  const home = path.join(projectDir, ".qirox-home");
  const temp = path.join(projectDir, ".qirox-tmp");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(temp, { recursive: true });

  const safe: Record<string, string> = {
    PATH: hostEnvironment.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    LANG: hostEnvironment.LANG || "C.UTF-8",
    CI: "true",
  };
  copyProjectVariables(safe, projectVariables);
  copyProjectVariables(safe, overrides);
  safe.PATH = hostEnvironment.PATH || "/usr/local/bin:/usr/bin:/bin";
  safe.HOME = home;
  safe.TMPDIR = temp;
  safe.TEMP = temp;
  safe.TMP = temp;
  return safe;
}
