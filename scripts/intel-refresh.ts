/** Refresh threat intel (CISA KEV, EPSS, KEV → package mapping) without a full crawl: npm run intel */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

(async () => {
  const { refreshIntel } = await import("../lib/agent/intel");
  const t0 = Date.now();
  await refreshIntel((m) => console.log(`[intel] ${m}`));
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
})();
