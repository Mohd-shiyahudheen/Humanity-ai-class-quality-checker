import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const api = path.join(import.meta.dirname, "..", "src", "schemas.ts");
const web = path.join(import.meta.dirname, "..", "..", "web", "src", "lib", "schemas.ts");

// The web copy is absent inside the API Docker image, where this check is skipped.
describe.skipIf(!existsSync(web))("API contract", () => {
  it("web/src/lib/schemas.ts matches api/src/schemas.ts (run `npm run sync-schemas`)", () => {
    expect(readFileSync(web, "utf8")).toBe(readFileSync(api, "utf8"));
  });
});
