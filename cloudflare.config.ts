import { bindings, defineConfig, defineWorker, exports } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: defineWorker({
    name: "black-box",
    entrypoint,
    compatibilityDate: "2026-12-29",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      HYPERDRIVE: bindings.hyperdrive({ id: "97a895fb8f7f4cfcb71e2eaa427b4fe2" }),
      OWNER_TOKEN: bindings.secret(),
      ANTHROPIC_API_KEY: bindings.secret(),
    },
    exports: {
      BackgroundJob: exports.workflow({ name: "black-box-background-job" }),
    },
  }),
});
