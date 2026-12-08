import { createRequire } from "module";

const require = createRequire(import.meta.url);

const nextVitals = require("eslint-config-next/core-web-vitals");
const nextTs = require("eslint-config-next/typescript");

const eslintConfig = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "portrait-data.js",
      "wallpaper.js",
      "tools/**",
      ".agent/**",
    ],
  },
];

export default eslintConfig;
