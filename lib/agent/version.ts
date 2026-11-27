import semver from "semver";

/** Loose semver coercion; used only where a major version number is needed. */
export function coerce(v: string | null | undefined): semver.SemVer | null {
  if (!v) return null;
  const clean = v.trim().replace(/^v/i, "");
  return semver.parse(clean, { loose: true }) ?? semver.coerce(clean);
}

interface Tok {
  nums: number[];
  pre: string;
}

/**
 * Split an ecosystem version into numeric segments + a pre-release tail. Handles 4+ segment Maven versions
 * (2.9.10.4), Maven qualifiers (2.2.13.Final), Go pseudo-versions (v0.0.0-2021…), build metadata (+incompatible)
 * and PEP 440-ish suffixes (1.0rc1).
 */
function tokenize(v: string): Tok {
  const s = v.trim().replace(/^v/i, "").replace(/\+.*$/, "");
  const m = s.match(/^(\d+(?:\.\d+)*)(.*)$/);
  if (!m) return { nums: [], pre: s };
  let rest = m[2].replace(/^[.\-_]/, "");
  if (/^(final|release|ga|sp\d*)$/i.test(rest)) rest = "";
  return { nums: m[1].split(".").map(Number), pre: rest };
}

export function compareVersions(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  const len = Math.max(ta.nums.length, tb.nums.length);
  for (let i = 0; i < len; i++) {
    const d = (ta.nums[i] ?? 0) - (tb.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (ta.pre === tb.pre) return 0;
  if (!ta.pre) return 1; // release > pre-release
  if (!tb.pre) return -1;
  return ta.pre.localeCompare(tb.pre, undefined, { numeric: true, sensitivity: "base" }) < 0 ? -1 : 1;
}

/**
 * GitHub advisory ranges look like ">= 2.0.0, < 2.15.0", "< 4.17.21" or "= 1.0.0".
 * Returns true when `version` falls inside the range.
 */
export function inGithubRange(version: string, range: string | null | undefined): boolean {
  if (!range || !version) return false;
  const parts = range.split(",").map((p) => p.trim().replace(/\s+/g, ""));
  return parts.every((p) => {
    const m = p.match(/^(>=|<=|>|<|=)?(.+)$/);
    if (!m) return false;
    const cmp = compareVersions(version, m[2]);
    switch (m[1]) {
      case ">=":
        return cmp >= 0;
      case "<=":
        return cmp <= 0;
      case ">":
        return cmp > 0;
      case "<":
        return cmp < 0;
      default:
        return cmp === 0;
    }
  });
}
