import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { log } from "./log.js";

const cfg = loadConfig();

// Anything left in runtime/ is from a crashed or restarted process: delete it.
await mkdir(cfg.runtimeDir, { recursive: true });
for (const entry of await readdir(cfg.runtimeDir)) {
  await rm(path.join(cfg.runtimeDir, entry), { recursive: true, force: true });
}

createApp(cfg).listen(cfg.port, () => {
  log("listening", { port: cfg.port, cloudAi: cfg.allowCloudAi, accessCodeSet: Boolean(cfg.accessCode) });
});
