// The command-line install: a bundle of the terminal tools (bulk-read,
// code-write, lessusage, the Claude Code plugin) with the site address built
// in, and a short /install.sh that downloads it, checks its checksum and runs
// its installer:
//
//   curl -fsSL https://<site>/install.sh | bash
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = new URL("..", import.meta.url).pathname;
export const CLI_BUNDLE = "lessusage-cli.tar.gz";

const BOOTSTRAP = `#!/usr/bin/env bash
# Less Usage for the terminal: Mac, Linux, and Windows with Git Bash.
#
#   curl -fsSL __SITE__/install.sh | bash
#
# Downloads the Less Usage tools, checks them against the checksum below, and
# runs their installer. Nothing here needs your password.
set -eo pipefail

main() {
  local site="__SITE__" want="__SHA256__" dir got
  for tool in curl tar; do
    command -v "$tool" >/dev/null 2>&1 || { echo "Less Usage needs $tool, which isn't on this computer." >&2; exit 1; }
  done
  dir="$(mktemp -d 2>/dev/null || mktemp -d -t lessusage)"
  trap 'rm -rf "$dir"' EXIT
  echo "Downloading Less Usage from $site"
  curl --fail --silent --show-error --location --max-time 120 -o "$dir/lu.tar.gz" "$site/downloads/${CLI_BUNDLE}"
  if command -v sha256sum >/dev/null 2>&1; then got="$(sha256sum "$dir/lu.tar.gz" | awk '{print $1}')";
  elif command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$dir/lu.tar.gz" | awk '{print $1}')";
  else got="$(openssl dgst -sha256 "$dir/lu.tar.gz" | awk '{print $NF}')"; fi
  if [ "$got" != "$want" ]; then
    echo "The download didn't match its checksum, so nothing was installed. Please try again in a minute." >&2
    exit 1
  fi
  tar -xzf "$dir/lu.tar.gz" -C "$dir"
  bash "$dir/lessusage/install.sh"
}

# Run only once the whole script has arrived.
main "$@"
`;

/** Builds dist/downloads/lessusage-cli.tar.gz and dist/install.sh. Returns the bundle's checksum. */
export function buildCli({ outDir = join(ROOT, "dist"), site } = {}) {
  const siteUrl = (site || process.env.LESSUSAGE_SITE_URL || process.env.URL || "https://lessusage.netlify.app").replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(siteUrl)) throw new Error(`Bad site address: ${siteUrl}`);
  const stage = mkdtempSync(join(tmpdir(), "lu-cli-"));
  try {
    const top = join(stage, "lessusage");
    mkdirSync(top);
    cpSync(join(ROOT, "client/install.sh"), join(top, "install.sh"));
    cpSync(join(ROOT, "client/.claude-plugin"), join(top, ".claude-plugin"), { recursive: true });
    cpSync(join(ROOT, "client/plugin"), join(top, "plugin"), { recursive: true });
    const common = join(top, "plugin/lib/common.sh");
    const text = readFileSync(common, "utf8");
    const next = text.replace(/^LU_DEFAULT_ENDPOINT="[^"]*"$/m, `LU_DEFAULT_ENDPOINT="${siteUrl}"`);
    if (next === text && !text.includes(`LU_DEFAULT_ENDPOINT="${siteUrl}"`)) throw new Error("common.sh: LU_DEFAULT_ENDPOINT not found");
    writeFileSync(common, next);
    // Same bytes for the same files: sorted, fixed owner and time, gzip without a timestamp.
    const tar = execFileSync("tar", ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mtime=@0", "--mode=u+rw,go+r", "-C", stage, "-cf", "-", "lessusage"], {
      maxBuffer: 64 * 1024 * 1024,
    });
    const gz = gzipSync(tar, { level: 9 });
    const sha = createHash("sha256").update(gz).digest("hex");
    mkdirSync(join(outDir, "downloads"), { recursive: true });
    writeFileSync(join(outDir, "downloads", CLI_BUNDLE), gz);
    writeFileSync(join(outDir, "install.sh"), BOOTSTRAP.replaceAll("__SITE__", siteUrl).replace("__SHA256__", sha), { mode: 0o644 });
    return { sha, siteUrl };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { sha, siteUrl } = buildCli();
  console.log(`Command-line bundle for ${siteUrl}: ${sha}`);
}
