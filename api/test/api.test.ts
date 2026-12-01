import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const cfg = { ...loadConfig({}), allowedOrigins: ["https://app.example.com"] };
const app = createApp(cfg);

describe("API guards", () => {
  it("health answers", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("rejects a disallowed origin", async () => {
    const res = await request(app).get("/health").set("origin", "https://evil.example.net");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("rejects analysis requests from a disallowed origin", async () => {
    const res = await request(app).post("/analyses").set("origin", "https://evil.example.net").send({ link: "https://example.com/a.mp4" });
    expect(res.status).toBe(403);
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
    const res = await request(app).post("/analyses").send({ link });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });

  it("rejects a malformed link request", async () => {
    const res = await request(app).post("/analyses").set("content-type", "application/json").send("{not json");
    expect(res.status).toBe(400);
  });

  it("reports unknown jobs clearly", async () => {
    const res = await request(app).get("/analyses/job_missing");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("JOB_NOT_FOUND");
  });

  it("rate-limits job creation", async () => {
    const limited = createApp(cfg);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await request(limited).post("/analyses").send({ link: "http://x.example/a.mp4" })).status;
    expect(last).toBe(429);
  });
});
