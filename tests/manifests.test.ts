import { describe, expect, it } from "vitest";
import {
  parseCargoLock,
  parseComposerJson,
  parseComposerLock,
  parseGemfileLock,
  parseGoMod,
  parsePackageJson,
  parsePackageLock,
  parsePom,
  parseRequirements,
  minVersion,
} from "../lib/agent/manifests";
import { compareVersions, inGithubRange } from "../lib/agent/version";
import { extractJiraKeys } from "../lib/agent/linker";
import { toColumn } from "../lib/agent/jira";

describe("minVersion", () => {
  it("resolves common specs", () => {
    expect(minVersion("^4.17.15")).toBe("4.17.15");
    expect(minVersion("~1.2")).toBe("1.2.0");
    expect(minVersion(">=2.0.0 <3")).toBe("2.0.0");
    expect(minVersion("v1.6.0")).toBe("1.6.0");
    expect(minVersion("github:foo/bar")).toBeNull();
    expect(minVersion("*")).toBeNull();
  });
});

describe("npm", () => {
  it("parses package.json", () => {
    const deps = parsePackageJson(JSON.stringify({ dependencies: { lodash: "^4.17.15" }, devDependencies: { jest: "~29.0.0" } }));
    expect(deps).toContainEqual({ ecosystem: "npm", name: "lodash", version: "4.17.15", direct: true });
    expect(deps).toContainEqual({ ecosystem: "npm", name: "jest", version: "29.0.0", direct: true });
  });
  it("parses package-lock v3 with transitive deps", () => {
    const lock = {
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { axios: "^0.21.0" } },
        "node_modules/axios": { version: "0.21.0" },
        "node_modules/follow-redirects": { version: "1.13.0" },
        "node_modules/axios/node_modules/follow-redirects": { version: "1.10.0" },
      },
    };
    const deps = parsePackageLock(JSON.stringify(lock));
    expect(deps).toContainEqual({ ecosystem: "npm", name: "axios", version: "0.21.0", direct: true });
    expect(deps).toContainEqual({ ecosystem: "npm", name: "follow-redirects", version: "1.13.0", direct: false });
    expect(deps).toContainEqual({ ecosystem: "npm", name: "follow-redirects", version: "1.10.0", direct: false });
  });
});

describe("composer", () => {
  it("parses composer.json skipping platform packages", () => {
    const deps = parseComposerJson(JSON.stringify({ require: { php: "^8.0", "ext-json": "*", "guzzlehttp/guzzle": "^7.4.0" } }));
    expect(deps).toEqual([{ ecosystem: "Packagist", name: "guzzlehttp/guzzle", version: "7.4.0", direct: true }]);
  });
  it("parses composer.lock", () => {
    const deps = parseComposerLock(JSON.stringify({ packages: [{ name: "laravel/framework", version: "v8.0.0" }], "packages-dev": [] }));
    expect(deps[0]).toMatchObject({ name: "laravel/framework", version: "8.0.0" });
  });
});

describe("go.mod", () => {
  it("parses block and single requires", () => {
    const deps = parseGoMod(`module x\n\ngo 1.20\n\nrequire github.com/gin-gonic/gin v1.6.0\n\nrequire (\n\tgolang.org/x/net v0.0.0-20200822124328-c89045814202 // indirect\n\tgithub.com/stretchr/testify v1.8.0\n)\n`);
    expect(deps).toContainEqual({ ecosystem: "Go", name: "github.com/gin-gonic/gin", version: "v1.6.0", direct: true });
    expect(deps).toContainEqual({ ecosystem: "Go", name: "golang.org/x/net", version: "v0.0.0-20200822124328-c89045814202", direct: false });
  });
});

describe("maven", () => {
  it("resolves property versions", () => {
    const pom = `<project><properties><log4j.version>2.14.1</log4j.version></properties>
      <dependencies>
        <dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>\${log4j.version}</version></dependency>
        <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>2.9.8</version></dependency>
      </dependencies></project>`;
    const deps = parsePom(pom);
    expect(deps).toContainEqual({ ecosystem: "Maven", name: "org.apache.logging.log4j:log4j-core", version: "2.14.1", direct: true });
    expect(deps).toContainEqual({ ecosystem: "Maven", name: "com.fasterxml.jackson.core:jackson-databind", version: "2.9.8", direct: true });
  });
});

describe("pypi / rubygems / cargo", () => {
  it("parses requirements.txt", () => {
    expect(parseRequirements("requests==2.19.0\nPyYAML>=5.3 # yaml\n-e .\n")).toEqual([
      { ecosystem: "PyPI", name: "requests", version: "2.19.0", direct: true },
      { ecosystem: "PyPI", name: "pyyaml", version: "5.3", direct: true },
    ]);
  });
  it("parses Gemfile.lock", () => {
    const deps = parseGemfileLock(`GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (2.0.1)\n    rails (5.2.0)\n      rack (>= 2.0)\n\nDEPENDENCIES\n  rails\n`);
    expect(deps).toContainEqual({ ecosystem: "RubyGems", name: "rails", version: "5.2.0", direct: true });
    expect(deps).toContainEqual({ ecosystem: "RubyGems", name: "rack", version: "2.0.1", direct: false });
  });
  it("parses Cargo.lock", () => {
    const deps = parseCargoLock(`[[package]]\nname = "smallvec"\nversion = "1.6.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "local"\nversion = "0.1.0"\n`);
    expect(deps).toEqual([{ ecosystem: "crates.io", name: "smallvec", version: "1.6.0", direct: false }]);
  });
});

describe("helpers", () => {
  it("matches GitHub advisory ranges", () => {
    expect(inGithubRange("2.14.1", ">= 2.0.0, < 2.15.0")).toBe(true);
    expect(inGithubRange("2.17.1", ">= 2.0.0, < 2.15.0")).toBe(false);
    expect(inGithubRange("4.17.15", "< 4.17.21")).toBe(true);
    expect(inGithubRange("1.0.0", "= 1.0.0")).toBe(true);
  });
  it("compares ecosystem versions", () => {
    expect(compareVersions("2.9.8", "2.9.10.4")).toBe(-1);
    expect(compareVersions("2.9.10.4", "2.9.10")).toBe(1);
    expect(compareVersions("2.2.13.Final", "2.2.13")).toBe(0);
    expect(compareVersions("v0.0.0-20210226172049-e18ecbb05110", "0.7.0")).toBe(-1);
    expect(compareVersions("v3.2.0+incompatible", "3.2.0")).toBe(0);
    expect(compareVersions("1.0rc1", "1.0")).toBe(-1);
    expect(compareVersions("2023.7.22", "2024.2.2")).toBe(-1);
    expect(compareVersions("1.75.1", "1.79.3")).toBe(-1);
  });
  it("extracts only known Jira keys", () => {
    const known = new Set(["SHOP", "BILL"]);
    expect(extractJiraKeys("SHOP-12: add cart; relates to bill-7 and UTF-8", known)).toEqual(["SHOP-12", "BILL-7"]);
  });
  it("maps statuses to columns", () => {
    expect(toColumn("Code Review", "indeterminate")).toBe("In Review");
    expect(toColumn("En revisión", "indeterminate")).toBe("In Review");
    expect(toColumn("En curso", "indeterminate")).toBe("In Progress");
    expect(toColumn("In Progress", "indeterminate")).toBe("In Progress");
    expect(toColumn("Backlog", "new")).toBe("Backlog");
    expect(toColumn("Selected for Development", "new")).toBe("To Do");
    expect(toColumn("Closed", "done")).toBe("Done");
  });
});
