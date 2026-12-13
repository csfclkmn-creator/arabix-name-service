/**
 * The resolution SDK is consumed as TypeScript source from the workspace (`@arabix/resolution`
 * exports `src/index.ts`), and its internal imports carry the `.js` extensions Node's ESM
 * resolver requires. Webpack needs `extensionAlias` to map those back to `.ts`, which is why
 * the app builds with webpack rather than Turbopack. Turbopack has no equivalent remap for an
 * explicit extension.
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@arabix/resolution"],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js", ".jsx"],
    };
    return config;
  },
};

export default nextConfig;
