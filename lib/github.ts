import { Octokit } from "@octokit/rest";
import { throttling } from "@octokit/plugin-throttling";
import { retry } from "@octokit/plugin-retry";
import { execSync } from "node:child_process";

const ChironOctokit = Octokit.plugin(throttling, retry);
export type GH = InstanceType<typeof ChironOctokit>;

let cachedToken: string | null = null;

export function githubToken(): string {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (cachedToken) return cachedToken;
  try {
    cachedToken = execSync("gh auth token", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    throw new Error("No GitHub token: set GITHUB_TOKEN or run `gh auth login`.");
  }
  return cachedToken;
}

let client: GH | null = null;

export function gh(): GH {
  if (client) return client;
  client = new ChironOctokit({
    auth: githubToken(),
    userAgent: "chiron-cvs-agent/0.1",
    log: {
      debug: () => {},
      info: () => {},
      // GitHub flags REST endpoints scheduled for removal in a future API version; not actionable here
      warn: (msg: string) => {
        if (!/is deprecated/.test(msg)) console.warn(msg);
      },
      error: console.error,
    },
    throttle: {
      onRateLimit: (retryAfter: number, options: any, _o: unknown, retryCount: number) => {
        console.warn(`[github] rate limit on ${options.method} ${options.url}, retry in ${retryAfter}s`);
        return retryCount < 2;
      },
      onSecondaryRateLimit: (retryAfter: number, options: any) => {
        console.warn(`[github] secondary rate limit on ${options.method} ${options.url}`);
        return true;
      },
    },
  });
  return client;
}
