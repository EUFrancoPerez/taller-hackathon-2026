/**
 * Deterministic manifest edits that move a dependency to a fixed version.
 * Each bumper returns the new file content, or null when it can't safely edit the file.
 */

export interface BumpTarget {
  /** File to edit, relative to repo root */
  path: string;
  /** Lockfile that must be regenerated after merging */
  lockfileHint?: string;
}

/** Which manifest to edit for a dependency found at `manifestPath`. */
export function bumpTargetFor(ecosystem: string, manifestPath: string): BumpTarget | null {
  const dir = manifestPath.includes("/") ? manifestPath.slice(0, manifestPath.lastIndexOf("/") + 1) : "";
  const base = manifestPath.split("/").pop()!;
  switch (ecosystem) {
    case "npm":
      return { path: `${dir}package.json`, lockfileHint: base === "package-lock.json" ? "npm install" : undefined };
    case "Packagist":
      return { path: `${dir}composer.json`, lockfileHint: "composer update" };
    case "Go":
      return base === "go.mod" ? { path: manifestPath, lockfileHint: "go mod tidy" } : null;
    case "Maven":
      return base === "pom.xml" ? { path: manifestPath } : null;
    case "PyPI":
      return base === "requirements.txt" ? { path: manifestPath } : null;
    default:
      return null;
  }
}

function detectIndent(text: string): string | number {
  const m = text.match(/^[ \t]+(?=")/m);
  return m ? m[0] : 2;
}

function keepPrefix(oldSpec: string, fixed: string): string {
  const m = oldSpec.match(/^(\^|~|>=|=)?/);
  const prefix = m?.[1] ?? "";
  return `${prefix === "=" ? "" : prefix}${fixed}`;
}

export function bumpPackageJson(content: string, name: string, fixed: string): string | null {
  const pkg = JSON.parse(content);
  let changed = false;
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (pkg[field]?.[name] !== undefined) {
      pkg[field][name] = keepPrefix(String(pkg[field][name]), fixed);
      changed = true;
    }
  }
  if (!changed) {
    // transitive dependency → force it with npm overrides
    pkg.overrides = { ...(pkg.overrides ?? {}), [name]: `^${fixed}` };
  }
  return JSON.stringify(pkg, null, detectIndent(content)) + (content.endsWith("\n") ? "\n" : "");
}

export function bumpComposerJson(content: string, name: string, fixed: string): string | null {
  const pkg = JSON.parse(content);
  let changed = false;
  for (const field of ["require", "require-dev"]) {
    if (pkg[field]?.[name] !== undefined) {
      pkg[field][name] = `^${fixed.replace(/^v/, "")}`;
      changed = true;
    }
  }
  if (!changed) return null;
  return JSON.stringify(pkg, null, detectIndent(content)).replace(/\\\//g, "/") + (content.endsWith("\n") ? "\n" : "");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function bumpGoMod(content: string, name: string, fixed: string): string | null {
  const v = fixed.startsWith("v") ? fixed : `v${fixed}`;
  const re = new RegExp(`^(\\s*(?:require\\s+)?${escapeRe(name)}\\s+)v\\S+`, "m");
  if (re.test(content)) return content.replace(re, `$1${v}`);
  return content.trimEnd() + `\n\nrequire ${name} ${v}\n`;
}

export function bumpPom(content: string, name: string, fixed: string): string | null {
  const [groupId, artifactId] = name.split(":");
  const depRe = /<dependency>[\s\S]*?<\/dependency>/g;
  let result: string | null = null;
  for (const m of content.matchAll(depRe)) {
    const block = m[0];
    if (!block.includes(`<artifactId>${artifactId}</artifactId>`) || !block.includes(`<groupId>${groupId}</groupId>`)) continue;
    const ver = block.match(/<version>\s*([^<]+?)\s*<\/version>/);
    if (!ver) continue;
    const prop = ver[1].match(/^\$\{([^}]+)\}$/);
    if (prop) {
      const propRe = new RegExp(`(<${escapeRe(prop[1])}>)\\s*[^<]+?\\s*(</${escapeRe(prop[1])}>)`);
      if (!propRe.test(content)) return null;
      return content.replace(propRe, `$1${fixed}$2`);
    }
    const newBlock = block.replace(ver[0], `<version>${fixed}</version>`);
    result = (result ?? content).replace(block, newBlock);
  }
  return result;
}

export function bumpRequirements(content: string, name: string, fixed: string): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[-_.]+/g, "-");
  let changed = false;
  const lines = content.split(/(\r?\n)/).map((line) => {
    const m = line.match(/^([A-Za-z0-9_.\-]+)(\[[^\]]*\])?\s*(==|>=|~=)\s*([^\s;#,]+)(.*)$/);
    if (m && norm(m[1]) === norm(name)) {
      changed = true;
      return `${m[1]}${m[2] ?? ""}==${fixed}${m[5]}`;
    }
    return line;
  });
  return changed ? lines.join("") : null;
}

export function applyBump(ecosystem: string, path: string, content: string, name: string, fixed: string): string | null {
  const base = path.split("/").pop();
  if (ecosystem === "npm" && base === "package.json") return bumpPackageJson(content, name, fixed);
  if (ecosystem === "Packagist" && base === "composer.json") return bumpComposerJson(content, name, fixed);
  if (ecosystem === "Go" && base === "go.mod") return bumpGoMod(content, name, fixed);
  if (ecosystem === "Maven" && base === "pom.xml") return bumpPom(content, name, fixed);
  if (ecosystem === "PyPI" && base === "requirements.txt") return bumpRequirements(content, name, fixed);
  return null;
}

/** LCS line diff with 2 lines of context, for the confirm modal (manifests are small). */
export function lineDiff(before: string, after: string, context = 2): string {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: { t: " " | "-" | "+"; s: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ t: " ", s: a[i++] });
      j++;
    } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) ops.push({ t: "-", s: a[i++] });
    else ops.push({ t: "+", s: b[j++] });
  }
  const show = ops.map(() => false);
  ops.forEach((o, k) => {
    if (o.t !== " ") for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c++) show[c] = true;
  });
  const out: string[] = [];
  ops.forEach((o, k) => {
    if (show[k]) out.push(`${o.t} ${o.s}`);
    else if (k > 0 && show[k - 1]) out.push("  …");
  });
  return out.join("\n");
}
