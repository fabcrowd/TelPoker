import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("next.config", () => {
  // The app never uses next/image. Without this, Next serves /_next/image for any local path and query string, resizing and
  // caching each distinct URL, so anyone can make the web server work and fill its disk.
  it("keeps the image-resizing endpoint closed", () => {
    expect(nextConfig.images?.unoptimized).toBe(true);
  });
});
