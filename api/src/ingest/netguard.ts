import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { BlockList, isIP } from "node:net";
import { AppError } from "../errors.js";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96],
  ["100::", 64], ["2001:db8::", 32],
] as const) blocked.addSubnet(net, bits, "ipv6");

/** True for loopback, private, link-local, multicast, reserved and documentation addresses. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped?.[1]) return blocked.check(mapped[1], "ipv4");
    if (/^::ffff:/i.test(address)) return true; // hex-form mapped addresses: refuse rather than parse
    return blocked.check(address, "ipv6");
  }
  return true;
}

const unsafe = () => new AppError("LINK_UNSAFE", "That link points to a private or local network address, which is not allowed.");

/**
 * DNS lookup used for every outgoing connection. It refuses to connect if any resolved
 * address is private, so a public name cannot be pointed at internal hosts (including
 * after a redirect, since each hop resolves through here).
 */
export function safeLookup(
  hostname: string,
  options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) return callback(unsafe(), "");
    if (options.all) return callback(null, list);
    const first = list[0]!;
    callback(null, first.address, first.family);
  });
}

/** Validate a URL before any request: https, default port, no credentials, no literal private IP. */
export function assertSafeUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("LINK_INVALID", "That is not a valid link.");
  }
  if (url.protocol !== "https:") throw new AppError("LINK_NOT_HTTPS", "Only https:// links are accepted.");
  if (url.username || url.password) throw new AppError("LINK_INVALID", "Links with embedded credentials are not accepted.");
  if (url.port && url.port !== "443") throw new AppError("LINK_UNSAFE", "Links must use the standard https port.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw unsafe();
  if (isIP(host) && isBlockedAddress(host)) throw unsafe();
  return url;
}
