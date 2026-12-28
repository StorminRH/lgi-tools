import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config } from "./proxy";

describe("proxy matcher", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

  it.each([
    "/logo.png", "/eve-sso-login-black-large.png", "/next.svg", "/favicon.ico",
    "/backdrops/dark.avif", "/backdrops/grain.webp", "/icons/ccp/ship.png",
    "/robots.txt", "/sitemap.xml", "/api/auth/token", "/_next/static/app.js",
  ])("skips %s", (path) => {
    expect(matches(path)).toBe(false);
  });

  it.each(["/", "/atlas", "/sites/3", "/sites/invalid.png", "/sites/1.5"])(
    "still handles %s", (path) => {
      expect(matches(path)).toBe(true);
    },
  );
});
