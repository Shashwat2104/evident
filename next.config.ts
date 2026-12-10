import type { NextConfig } from "next";

// cacheComponents is off: every page except the landing page is private and dynamic,
// and the app uses no `use cache`.
const nextConfig: NextConfig = {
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
