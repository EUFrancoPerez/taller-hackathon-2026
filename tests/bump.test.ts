import { describe, expect, it } from "vitest";
import { applyBump, bumpTargetFor, lineDiff } from "../lib/actions/bump";

describe("bumpTargetFor", () => {
  it("maps lockfiles to their manifest", () => {
    expect(bumpTargetFor("npm", "api/package-lock.json")).toEqual({ path: "api/package.json", lockfileHint: "npm install" });
    expect(bumpTargetFor("Packagist", "composer.lock")?.path).toBe("composer.json");
    expect(bumpTargetFor("RubyGems", "Gemfile.lock")).toBeNull();
  });
});

describe("applyBump", () => {
  it("bumps direct npm deps keeping prefix and indentation", () => {
    const before = `{\n    "dependencies": {\n        "lodash": "^4.17.15"\n    }\n}\n`;
    const after = applyBump("npm", "package.json", before, "lodash", "4.17.21")!;
    expect(after).toBe(`{\n    "dependencies": {\n        "lodash": "^4.17.21"\n    }\n}\n`);
  });
  it("adds npm overrides for transitive deps", () => {
    const after = applyBump("npm", "package.json", `{"dependencies":{"axios":"0.21.0"}}`, "follow-redirects", "1.15.6")!;
    expect(JSON.parse(after).overrides).toEqual({ "follow-redirects": "^1.15.6" });
  });
  it("bumps composer.json", () => {
    const after = applyBump("Packagist", "composer.json", `{"require":{"guzzlehttp/guzzle":"^7.4.0"}}`, "guzzlehttp/guzzle", "7.4.5")!;
    expect(JSON.parse(after).require["guzzlehttp/guzzle"]).toBe("^7.4.5");
  });
  it("bumps go.mod in a require block", () => {
    const before = "module x\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.6.0\n)\n";
    expect(applyBump("Go", "go.mod", before, "github.com/gin-gonic/gin", "1.9.1")).toBe("module x\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n");
  });
  it("bumps maven property and inline versions", () => {
    const pom = `<project><properties><log4j.version>2.14.1</log4j.version></properties><dependencies>
<dependency><groupId>org.apache.logging.log4j</groupId><artifactId>log4j-core</artifactId><version>\${log4j.version}</version></dependency>
<dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>2.9.8</version></dependency>
</dependencies></project>`;
    const a = applyBump("Maven", "pom.xml", pom, "org.apache.logging.log4j:log4j-core", "2.17.1")!;
    expect(a).toContain("<log4j.version>2.17.1</log4j.version>");
    const b = applyBump("Maven", "pom.xml", pom, "com.fasterxml.jackson.core:jackson-databind", "2.12.7.1")!;
    expect(b).toContain("<version>2.12.7.1</version>");
    expect(b).toContain("<log4j.version>2.14.1</log4j.version>");
  });
  it("bumps requirements.txt", () => {
    expect(applyBump("PyPI", "requirements.txt", "requests==2.19.0\nPyYAML==5.3\n", "pyyaml", "5.4")).toBe("requests==2.19.0\nPyYAML==5.4\n");
  });
});

describe("lineDiff", () => {
  it("shows changed lines", () => {
    const d = lineDiff("a\nb\nc", "a\nB\nc");
    expect(d).toContain("- b");
    expect(d).toContain("+ B");
  });
});
