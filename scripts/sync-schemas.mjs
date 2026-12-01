// Copy the API contract into the web app. api/src/schemas.ts is the single source of truth.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const src = path.join(root, "api", "src", "schemas.ts");
const dest = path.join(root, "web", "src", "lib", "schemas.ts");
writeFileSync(dest, readFileSync(src, "utf8"));
console.log("synced web/src/lib/schemas.ts");
