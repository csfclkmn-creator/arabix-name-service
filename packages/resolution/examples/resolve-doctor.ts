/**
 * Resolves doctor.arabix and prints what it points at.
 *
 * Every value in the output is read from the chain at run time. Nothing is hardcoded: the
 * owner, the expiry, the records and the IPFS content all come from the registry, the resolver
 * and the content behind the CID.
 *
 * Usage:
 *   ARABIX_RPC_URL=http://127.0.0.1:8545 \
 *   ARABIX_REGISTRY=0x... ARABIX_RESOLVER=0x... \
 *   ARABIX_IPFS_GATEWAY=https://ipfs.example \
 *   ARABIX_METADATA_KEYS=clinic-id \
 *   node --import tsx examples/resolve-doctor.ts doctor.arabix
 *
 * Exit codes: 0 resolved, 2 name not resolvable (unregistered or expired), 1 failure.
 */

import {
  ArabixClient,
  HttpGatewayContentFetcher,
  configFromEnv,
  describeError,
  type ResolutionResult,
} from "../src/index.js";

const name = process.argv[2] ?? "doctor.arabix";

function titleOf(html: string): string | null {
  const match = /<title>([^<]*)<\/title>/i.exec(html);
  const value = match?.[1];
  return value === undefined ? null : value.trim();
}

function summary(result: ResolutionResult) {
  const targets = ArabixClient.targets(result);
  const base = {
    name: result.name,
    status: result.status,
    label: result.label,
    labelhash: result.labelhash,
    tokenId: result.tokenId.toString(),
    targets,
  };

  if (result.status === "unregistered") {
    return base;
  }

  const common = {
    ...base,
    owner: result.owner,
    expiry: result.expiry.toISOString(),
    graceEndsAt: result.graceEndsAt.toISOString(),
  };

  if (result.status === "expired") {
    return { ...common, inGrace: result.inGrace };
  }

  return {
    ...common,
    resolver: result.resolver,
    text: result.records.text,
    metadata: result.records.metadata,
    contenthash: result.records.contenthash,
  };
}

async function main(): Promise<number> {
  const chain = configFromEnv();
  const gateway = process.env["ARABIX_IPFS_GATEWAY"];
  const metadataKeys = (process.env["ARABIX_METADATA_KEYS"] ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key.length > 0);

  const client = new ArabixClient({
    chain,
    metadataKeys,
    ...(gateway === undefined || gateway.length === 0
      ? {}
      : { content: new HttpGatewayContentFetcher({ gatewayBase: gateway }) }),
  });

  const result = await client.resolve(name);
  const output: Record<string, unknown> = { ...summary(result) };

  if (result.status === "resolved" && result.records.content !== null) {
    if (client.contentFetcher === undefined) {
      output["website"] = { fetched: false, reason: "ARABIX_IPFS_GATEWAY is not set" };
    } else {
      try {
        const website = await client.fetchWebsite(result);
        output["website"] = {
          fetched: true,
          source: website.source,
          bytes: website.bytes.byteLength,
          verified: website.verified,
          title: website.text === null ? null : titleOf(website.text),
        };
      } catch (error) {
        output["website"] = { fetched: false, error: describeError(error) };
      }
    }
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);

  if (result.status === "resolved") return 0;
  return 2;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`${JSON.stringify({ error: describeError(error) })}\n`);
    process.exitCode = 1;
  });
