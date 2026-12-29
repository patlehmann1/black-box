import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

const inWorker = (file: string) => fileURLToPath(new URL(`./worker/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\/lib\/db$/, replacement: inWorker("db.ts") },
      { find: /^@\/lib\/background$/, replacement: inWorker("background.ts") },
    ],
  },
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
