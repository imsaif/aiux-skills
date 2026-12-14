#!/usr/bin/env node
// Builds the copy of this plugin that Anthropic's plugin directory reads.
//
// The directory refuses plugin text that contains web addresses, package
// manager names, agent file names and similar (see the BANNED list below).
// Every skill here ends with a reference link to aiuxdesign.guide, which is
// right for people installing from this repo and wrong for the directory.
// So the directory gets its own copy, on the `directory` branch, rebuilt by
// .github/workflows/directory-branch.yml on every push to main. Main stays as
// the aiex sync writes it.
//
// Usage: node scripts/build-directory-copy.mjs <empty output folder>
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = process.argv[2];
if (!out) {
  console.error("Usage: node scripts/build-directory-copy.mjs <output folder>");
  process.exit(1);
}

const skills = readdirSync(root).filter((n) => n.startsWith("aiux-") && statSync(join(root, n)).isDirectory());
for (const name of [...skills, ".claude-plugin", "icon.png", "LICENSE", "README.md"]) {
  cpSync(join(root, name), join(out, name), { recursive: true });
}

// Each skill ends "Reference: <link>". Drop that line and the blank line before it.
const REFERENCE = /\n+Reference: https?:\/\/\S+\s*$/;
for (const name of skills) {
  const file = join(out, name, "SKILL.md");
  const text = readFileSync(file, "utf8");
  if (!REFERENCE.test(text)) {
    console.error(`✗ ${name}/SKILL.md does not end with a Reference line; update this script`);
    process.exit(1);
  }
  writeFileSync(file, text.replace(REFERENCE, "\n"));
}

// The marketplace description names the site. Links belong in the link fields.
const marketPath = join(out, ".claude-plugin/marketplace.json");
const market = JSON.parse(readFileSync(marketPath, "utf8"));
market.metadata.description = "38 AI UX design patterns as Claude Code skills, one per pattern.";
writeFileSync(marketPath, JSON.stringify(market, null, 2) + "\n");

// Without these the directory takes the privacy link from the README, where the
// first match is the "privacy-first design" pattern page, not a policy.
const pluginPath = join(out, ".claude-plugin/plugin.json");
const plugin = JSON.parse(readFileSync(pluginPath, "utf8"));
plugin.privacyPolicyUrl = "https://www.aiuxdesign.guide/privacy";
plugin.termsOfServiceUrl = "https://www.aiuxdesign.guide/terms";
writeFileSync(pluginPath, JSON.stringify(plugin, null, 2) + "\n");

// Scan everything except the top-level README and LICENSE, which the directory
// allows. In JSON, link fields (homepage, repository, url, policy links) are allowed too.
const BANNED = [
  [/\bnpx\b|\bnpm\b|\byarn\b|\bpnpm\b|\bpip\b|\bbrew\b|\bcurl\b|\bwget\b/, "package manager or download command"],
  [/https?:\/\/|www\./, "web address"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "email address"],
  [/\$\{?[A-Z_]{3,}\}?/, "variable"],
  [/CLAUDE\.md|AGENTS\.md|\.mcp\.json|settings(\.local)?\.json|(^|[\s`(])\.env\b/, "agent or settings file name"],
  [/SessionStart|PreToolUse|PostToolUse|UserPromptSubmit/, "hook name"],
  [/(^|[\s`(])--[a-z][a-z-]+/, "command-line option"],
  [/&#\d+;|&[a-z]+;|\\u[0-9a-f]{4}|\\x[0-9a-f]{2}/i, "character code"],
];
const ALLOWED_VARIABLES = new Set(["$ARGUMENTS"]);
// Any dotted name whose last part is a real domain ending reads as an address.
// Markdown file names passed the directory's check, so .md is allowed.
const TLDS = new Set(
  readFileSync(join(root, "scripts/directory-tlds.txt"), "utf8").split("\n").map((s) => s.trim().toLowerCase()).filter(Boolean),
);
TLDS.delete("md");
const DOTTED = /\b[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\b/g;
const LINK_FIELDS = new Set(["homepage", "repository", "url", "privacyPolicyUrl", "termsOfServiceUrl"]);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const problems = [];
for (const file of walk(out)) {
  const rel = relative(out, file);
  if (rel === "README.md" || rel === "LICENSE") continue;
  if (!/\.(md|json|txt|ya?ml|png|jpe?g|gif|webp|ico)$/i.test(rel)) {
    problems.push(`${rel}: file type the directory does not accept`);
    continue;
  }
  if (/\.(png|jpe?g|gif|webp|ico)$/i.test(rel)) continue;
  let text = readFileSync(file, "utf8");
  if (rel.endsWith(".json")) {
    const strip = (v) =>
      Array.isArray(v) ? v.map(strip) : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).filter(([k]) => !LINK_FIELDS.has(k)).map(([k, x]) => [k, strip(x)]))
        : v;
    text = JSON.stringify(strip(JSON.parse(text)), null, 2);
  }
  text.split("\n").forEach((line, i) => {
    for (const [re, what] of BANNED) {
      const m = line.match(re);
      if (!m) continue;
      if (what === "variable" && ALLOWED_VARIABLES.has(m[0])) continue;
      problems.push(`${rel}:${i + 1}: ${what} (${m[0].trim()})`);
    }
    for (const tok of line.match(DOTTED) ?? []) {
      if (/^\d+(\.\d+)+$/.test(tok)) continue; // version numbers
      if (TLDS.has(tok.split(".").at(-1).toLowerCase())) problems.push(`${rel}:${i + 1}: looks like a web address (${tok})`);
    }
  });
}

if (problems.length) {
  console.error(`✗ ${problems.length} line(s) the directory would refuse:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`✓ directory copy built in ${out}: ${skills.length} skills, nothing the directory refuses`);
