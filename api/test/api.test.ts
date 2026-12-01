import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const cfg = { ...loadConfig({}), accessCode: "test-code", allowedOrigins: ["https://app.example.com"] };
const app = createApp(cfg);

describe("API guards", () => {
  it("health needs no access code", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("rejects a wrong access code", async () => {
    const res = await request(app).get("/analyses/job_x").set("x-access-code", "nope");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("BAD_ACCESS_CODE");
  });

  it("rejects a missing access code", async () => {
    const res = await request(app).post("/analyses").send({ link: "https://example.com/a.mp4" });
    expect(res.status).toBe(401);
  });

  it("rejects a disallowed origin", async () => {
    const res = await request(app).get("/health").set("origin", "https://evil.example.net");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("allows the configured origin and localhost", async () => {
    for (const origin of ["https://app.example.com", "http://localhost:3000"]) {
      const res = await request(app).get("/health").set("origin", origin);
      expect(res.status).toBe(200);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
    }
  });

  it.each([
    ["http://example.com/a.mp4", "LINK_NOT_HTTPS"],
    ["https://localhost/a.mp4", "LINK_UNSAFE"],
    ["https://192.168.0.10/a.mp4", "LINK_UNSAFE"],
    ["https://[::1]/a.mp4", "LINK_UNSAFE"],
  ])("rejects unsafe link %s", async (link, code) => {
    const res = await request(app).post("/analyses").set("x-access-code", "test-code").send({ link });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });

  it("reports unknown jobs clearly", async () => {
    const res = await request(app).get("/analyses/job_missing").set("x-access-code", "test-code");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("JOB_NOT_FOUND");
  });

  it("refuses everything when no access code is configured", async () => {
    const open = createApp({ ...cfg, accessCode: "" });
    const res = await request(open).get("/analyses/job_x").set("x-access-code", "");
    expect(res.status).toBe(503);
  });
});
