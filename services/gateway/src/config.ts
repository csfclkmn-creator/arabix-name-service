import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  GATEWAY_BASE_DOMAIN: z.string().min(1).default("arabix.domains"),
  IPFS_GATEWAY_URL: z.string().url().default("https://ipfs.io/ipfs/"),
  // Grace no longer gates resolution: the gateway stops at expiry, like the contracts. Kept for
  // the renewal notice page (roadmap phase 4).
  GRACE_PERIOD_DAYS: z.coerce.number().int().min(0).default(30),
});

export type GatewayConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid gateway configuration:\n${issues.join("\n")}`);
  }
  return parsed.data;
}
