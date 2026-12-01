import { describe, expect, it } from "vitest";
import { normaliseLink } from "../src/ingest/link.js";
import { assertSafeUrl, isBlockedAddress } from "../src/ingest/netguard.js";

describe("private address guard", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "100.64.0.1"])(
    "blocks %s",
    (ip) => expect(isBlockedAddress(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "142.250.72.14", "2606:4700:4700::1111"])("allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));

  it.each([
    ["http://example.com/a.mp4", "LINK_NOT_HTTPS"],
    ["https://localhost/a.mp4", "LINK_UNSAFE"],
    ["https://127.0.0.1/a.mp4", "LINK_UNSAFE"],
    ["https://[::1]/a.mp4", "LINK_UNSAFE"],
    ["https://10.0.0.5/a.mp4", "LINK_UNSAFE"],
    ["https://169.254.169.254/latest", "LINK_UNSAFE"],
    ["https://user:pw@example.com/a.mp4", "LINK_INVALID"],
    ["https://example.com:8443/a.mp4", "LINK_UNSAFE"],
    ["ftp://example.com/a.mp4", "LINK_NOT_HTTPS"],
    ["not a url", "LINK_INVALID"],
  ])("rejects %s", (url, code) => {
    expect(() => assertSafeUrl(url)).toThrow(expect.objectContaining({ code }));
  });

  it("rewrites Google Drive share links to direct downloads", () => {
    const u = normaliseLink("https://drive.google.com/file/d/AbC_123-x/view?usp=sharing");
    expect(u.hostname).toBe("drive.usercontent.google.com");
    expect(u.searchParams.get("id")).toBe("AbC_123-x");
  });

  it("rejects Google Drive folders", () => {
    expect(() => normaliseLink("https://drive.google.com/drive/folders/xyz")).toThrow(expect.objectContaining({ code: "LINK_FOLDER" }));
  });
});
