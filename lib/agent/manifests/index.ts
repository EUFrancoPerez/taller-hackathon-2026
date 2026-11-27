import semver from "semver";
import { XMLParser } from "fast-xml-parser";

/** OSV ecosystem names */
export type Ecosystem = "npm" | "Packagist" | "Go" | "Maven" | "PyPI" | "RubyGems" | "crates.io";

export interface ParsedDep {
  ecosystem: Ecosystem;
  name: string;
  version: string;
  direct: boolean;
}

/** Files we know how to parse, keyed by basename. Lockfiles listed first win over their manifests. */
export const MANIFEST_FILES: Record<string, { ecosystem: Ecosystem; lock: boolean; pairedManifest?: string }> = {
  "package-lock.json": { ecosystem: "npm", lock: true, pairedManifest: "package.json" },
  "package.json": { ecosystem: "npm", lock: false },
  "composer.lock": { ecosystem: "Packagist", lock: true, pairedManifest: "composer.json" },
  "composer.json": { ecosystem: "Packagist", lock: false },
  "go.mod": { ecosystem: "Go", lock: false },
  "pom.xml": { ecosystem: "Maven", lock: false },
  "requirements.txt": { ecosystem: "PyPI", lock: false },
  "Gemfile.lock": { ecosystem: "RubyGems", lock: true },
  "Cargo.lock": { ecosystem: "crates.io", lock: true },
  "uv.lock": { ecosystem: "PyPI", lock: true },
  "poetry.lock": { ecosystem: "PyPI", lock: true },
};

/** Maps a repo path to the parser key in MANIFEST_FILES (handles requirements variants). */
export function manifestKind(path: string): string | null {
  const base = path.split("/").pop()!;
  if (base in MANIFEST_FILES) return base;
  if (/^requirements[-_.\w]*\.txt$/i.test(base) || /(^|\/)requirements\/[^/]+\.txt$/i.test(path)) return "requirements.txt";
  return null;
}

/** Resolve a version spec ("^1.2.3", "~1.2", ">=2 <3", "v1.0.0") to a concrete minimum version. */
export function minVersion(spec: string): string | null {
  const s = spec.trim();
  if (!s || s === "*" || s === "latest") return null;
  if (/^(file|link|git|github|http|https|workspace|npm):/.test(s) || s.includes("/")) return null;
  const exact = semver.valid(s.replace(/^v/, ""));
  if (exact) return exact;
  try {
    const min = semver.minVersion(s.replace(/\|\|.*$/, "").trim(), { loose: true });
    if (min) return min.version;
  } catch {
    /* fall through */
  }
  const coerced = semver.coerce(s);
  return coerced ? coerced.version : null;
}

export function parseManifest(fileName: string, content: string): ParsedDep[] {
  switch (fileName) {
    case "package-lock.json":
      return parsePackageLock(content);
    case "package.json":
      return parsePackageJson(content);
    case "composer.lock":
      return parseComposerLock(content);
    case "composer.json":
      return parseComposerJson(content);
    case "go.mod":
      return parseGoMod(content);
    case "pom.xml":
      return parsePom(content);
    case "requirements.txt":
      return parseRequirements(content);
    case "Gemfile.lock":
      return parseGemfileLock(content);
    case "Cargo.lock":
      return parseCargoLock(content);
    case "uv.lock":
    case "poetry.lock":
      return parseTomlPackages(content, "PyPI");
    default:
      return [];
  }
}

function dedupe(deps: ParsedDep[]): ParsedDep[] {
  const seen = new Map<string, ParsedDep>();
  for (const d of deps) {
    const k = `${d.ecosystem}|${d.name}|${d.version}`;
    const prev = seen.get(k);
    if (!prev || (d.direct && !prev.direct)) seen.set(k, d);
  }
  return [...seen.values()];
}

// ---------- npm ----------
export function parsePackageJson(content: string): ParsedDep[] {
  const pkg = JSON.parse(content);
  const out: ParsedDep[] = [];
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    for (const [name, spec] of Object.entries<string>(pkg[field] ?? {})) {
      const v = minVersion(String(spec));
      if (v) out.push({ ecosystem: "npm", name, version: v, direct: true });
    }
  }
  return dedupe(out);
}

export function parsePackageLock(content: string): ParsedDep[] {
  const lock = JSON.parse(content);
  const out: ParsedDep[] = [];
  if (lock.packages) {
    const root = lock.packages[""] ?? {};
    const direct = new Set([
      ...Object.keys(root.dependencies ?? {}),
      ...Object.keys(root.devDependencies ?? {}),
      ...Object.keys(root.optionalDependencies ?? {}),
    ]);
    for (const [key, info] of Object.entries<any>(lock.packages)) {
      if (!key || !info?.version || info.link) continue;
      const idx = key.lastIndexOf("node_modules/");
      if (idx === -1) continue;
      const name = key.slice(idx + "node_modules/".length);
      const isTop = key === `node_modules/${name}`;
      out.push({ ecosystem: "npm", name, version: info.version, direct: isTop && direct.has(name) });
    }
  } else if (lock.dependencies) {
    const walk = (deps: Record<string, any>, top: boolean) => {
      for (const [name, info] of Object.entries<any>(deps)) {
        if (info?.version && semver.valid(info.version)) out.push({ ecosystem: "npm", name, version: info.version, direct: top });
        if (info?.dependencies) walk(info.dependencies, false);
      }
    };
    walk(lock.dependencies, true);
  }
  return dedupe(out);
}

// ---------- composer ----------
const isPlatformPkg = (name: string) => name === "php" || name.startsWith("ext-") || name.startsWith("lib-") || !name.includes("/");

export function parseComposerLock(content: string): ParsedDep[] {
  const lock = JSON.parse(content);
  const out: ParsedDep[] = [];
  for (const field of ["packages", "packages-dev"]) {
    for (const p of lock[field] ?? []) {
      if (!p?.name || !p?.version || isPlatformPkg(p.name)) continue;
      out.push({ ecosystem: "Packagist", name: p.name, version: String(p.version).replace(/^v/, ""), direct: false });
    }
  }
  return dedupe(out);
}

export function parseComposerJson(content: string): ParsedDep[] {
  const pkg = JSON.parse(content);
  const out: ParsedDep[] = [];
  for (const field of ["require", "require-dev"]) {
    for (const [name, spec] of Object.entries<string>(pkg[field] ?? {})) {
      if (isPlatformPkg(name)) continue;
      const v = minVersion(String(spec).split("|")[0]);
      if (v) out.push({ ecosystem: "Packagist", name, version: v, direct: true });
    }
  }
  return dedupe(out);
}

// ---------- Go ----------
export function parseGoMod(content: string): ParsedDep[] {
  const out: ParsedDep[] = [];
  let inBlock = false;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    if (line.startsWith("require (")) {
      inBlock = true;
      continue;
    }
    if (inBlock && line === ")") {
      inBlock = false;
      continue;
    }
    const m = inBlock ? line.match(/^(\S+)\s+(v\S+)/) : line.match(/^require\s+(\S+)\s+(v\S+)/);
    if (m) {
      const indirect = raw.includes("// indirect");
      out.push({ ecosystem: "Go", name: m[1], version: m[2], direct: !indirect });
    }
  }
  return dedupe(out);
}

// ---------- Maven ----------
export function parsePom(content: string): ParsedDep[] {
  const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });
  const doc = parser.parse(content);
  const project = doc.project ?? {};
  const props: Record<string, string> = {};
  for (const [k, v] of Object.entries<any>(project.properties ?? {})) props[k] = String(v);
  if (project.version) props["project.version"] = String(project.version);
  const resolve = (v: string | undefined) =>
    v ? String(v).replace(/\$\{([^}]+)\}/g, (_, k) => props[k] ?? `\${${k}}`) : undefined;
  const toArr = (x: any) => (Array.isArray(x) ? x : x ? [x] : []);
  const managed = new Map<string, string>();
  for (const d of toArr(project.dependencyManagement?.dependencies?.dependency)) {
    const v = resolve(d.version);
    if (d.groupId && d.artifactId && v) managed.set(`${d.groupId}:${d.artifactId}`, v);
  }
  const out: ParsedDep[] = [];
  const all = [...toArr(project.dependencies?.dependency), ...toArr(project.dependencyManagement?.dependencies?.dependency)];
  for (const d of all) {
    if (!d.groupId || !d.artifactId) continue;
    const name = `${d.groupId}:${d.artifactId}`;
    const v = resolve(d.version) ?? managed.get(name);
    if (!v || v.includes("${")) continue;
    out.push({ ecosystem: "Maven", name, version: v.replace(/^\[|\]$/g, ""), direct: true });
  }
  return dedupe(out);
}

// ---------- PyPI ----------
export function parseRequirements(content: string): ParsedDep[] {
  const out: ParsedDep[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line || line.startsWith("-")) continue;
    const m = line.match(/^([A-Za-z0-9_.\-]+)(?:\[[^\]]*\])?\s*(==|>=|~=)\s*([0-9][^\s;,]*)/);
    if (m) out.push({ ecosystem: "PyPI", name: m[1].toLowerCase(), version: m[3], direct: true });
  }
  return dedupe(out);
}

// ---------- RubyGems ----------
export function parseGemfileLock(content: string): ParsedDep[] {
  const out: ParsedDep[] = [];
  const directNames = new Set<string>();
  let section = "";
  for (const line of content.split(/\r?\n/)) {
    if (/^[A-Z]/.test(line)) section = line.trim();
    if (section === "GEM") {
      const m = line.match(/^ {4}([a-zA-Z0-9_.\-]+) \(([^)]+)\)$/);
      if (m) out.push({ ecosystem: "RubyGems", name: m[1], version: m[2].split("-")[0], direct: false });
    } else if (section === "DEPENDENCIES") {
      const m = line.match(/^ {2}([a-zA-Z0-9_.\-]+)/);
      if (m) directNames.add(m[1]);
    }
  }
  return dedupe(out.map((d) => ({ ...d, direct: directNames.has(d.name) })));
}

// ---------- crates.io ----------
export function parseCargoLock(content: string): ParsedDep[] {
  const out: ParsedDep[] = [];
  for (const block of content.split("[[package]]").slice(1)) {
    const name = block.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    const version = block.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
    const source = block.match(/^source\s*=\s*"([^"]+)"/m)?.[1];
    if (name && version && source?.includes("crates.io")) out.push({ ecosystem: "crates.io", name, version, direct: false });
  }
  return dedupe(out);
}

// ---------- uv.lock / poetry.lock ----------
export function parseTomlPackages(content: string, ecosystem: Ecosystem): ParsedDep[] {
  const out: ParsedDep[] = [];
  for (const block of content.split("[[package]]").slice(1)) {
    const name = block.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    const version = block.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
    if (/^source\s*=\s*\{\s*(editable|virtual|directory|path)\s*=/m.test(block)) continue;
    if (name && version) out.push({ ecosystem, name: name.toLowerCase(), version, direct: false });
  }
  return dedupe(out);
}
