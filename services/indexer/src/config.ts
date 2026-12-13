import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  BASE_SEPOLIA_RPC_URL: z.string().url().default("https://sepolia.base.org"),
  REGISTRY_ADDRESS: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .optional(),
  REGISTRY_DEPLOY_BLOCK: z.coerce.bigint().default(0n),
  INDEXER_CONFIRMATIONS: z.coerce.number().int().min(1).max(200).default(12),
  INDEXER_POLL_INTERVAL_MS: z.coerce.number().int().min(500).default(4000),
});

export type IndexerConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): IndexerConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid indexer configuration:\n${issues.join("\n")}`);
  }
  return parsed.data;
}
