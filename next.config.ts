import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "1";
const rawBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim();
const normalizedBasePath =
  isStaticExport && rawBasePath && rawBasePath !== "/"
    ? rawBasePath.startsWith("/")
      ? rawBasePath.replace(/\/+$/, "")
      : `/${rawBasePath.replace(/\/+$/, "")}`
    : "";

const nextConfig: NextConfig = isStaticExport
  ? {
      output: "export",
      trailingSlash: true,
      typescript: {
        tsconfigPath: "tsconfig.pages.json",
      },
      images: {
        unoptimized: true,
      },
      ...(normalizedBasePath
        ? {
            basePath: normalizedBasePath,
            assetPrefix: `${normalizedBasePath}/`,
          }
        : {}),
      turbopack: {
        rules: {
          "*.css": {
            loaders: ["@tailwindcss/turbopack"],
            as: "*.css",
          },
        },
      },
    }
  : {
      output: "standalone",
      cacheComponents: true,
      partialPrefetching: true,
      serverExternalPackages: ["node-ical", "pizzip", "docxtemplater", "mammoth"],
      outputFileTracingExcludes: {
        "/*": [
          "./raw-corpus/**/*",
          "./raw-templates/**/*",
          "./local-data/**/*",
          "./data/local/**/*",
          "./skills/physio-writing/SKILL.md.draft",
          "./skills/**/flagged-terms.txt",
          "./office-bundle.zip",
          "./physiodoc-assets.zip",
          "./tests/**/*",
          "./test-fixtures/**/*",
          "./scripts/**/*",
          "./docs/**/*",
        ],
      },
      turbopack: {
        rules: {
          "*.css": {
            loaders: ["@tailwindcss/turbopack"],
            as: "*.css",
          },
        },
      },
    };

export default nextConfig;
