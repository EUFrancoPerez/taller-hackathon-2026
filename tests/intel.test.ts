import { describe, expect, it } from "vitest";
import { PLATFORM_KEYWORDS } from "../lib/agent/intel";

const stackOf = (text: string) => PLATFORM_KEYWORDS.find((p) => p.re.test(text))?.label ?? null;
const isRuntime = (vendorProduct: string) => PLATFORM_KEYWORDS.some((p) => p.re.test(vendorProduct) && p.runtime.test(vendorProduct));

describe("threat intel stack matching", () => {
  it("assigns KEV entries to stacks", () => {
    expect(stackOf("Apache Log4j2 Apache Log4j2 Remote Code Execution")).toBe("Java");
    expect(stackOf("PHP Group PHP PHP Memory Corruption")).toBe("PHP");
    expect(stackOf("Drupal Core Drupal Core RCE")).toBe("PHP");
    expect(stackOf("IETF HTTP/2 HTTP/2 Rapid Reset")).toBe("Go");
    expect(stackOf("Microsoft Windows Win32k")).toBeNull();
  });
  it("only treats language runtimes as platform-wide exposure", () => {
    expect(isRuntime("PHP Group PHP")).toBe(true);
    expect(isRuntime("Oracle Java SE")).toBe(true);
    expect(isRuntime("Node.js Node.js")).toBe(true);
    expect(isRuntime("WordPress WordPress Core")).toBe(false);
    expect(isRuntime("Adobe Commerce and Magento")).toBe(false);
    expect(isRuntime("Oracle HTTP Server and Oracle Weblogic Server Proxy Plug-in")).toBe(false);
  });
});
