import { describe, expect, it, vi } from "vite-plus/test";
import {
  clerkFrontendDomain,
  displayNameFor,
  initialsFor,
  safeRedirectPath,
  withClerkLoadTimeout,
} from "./auth";

describe("safeRedirectPath", () => {
  it("keeps same-origin paths with query and hash", () => {
    expect(safeRedirectPath("/download?os=mac#top")).toBe("/download?os=mac#top");
  });

  it("falls back for absolute external URLs", () => {
    expect(safeRedirectPath("https://evil.example/phish")).toBe("/dashboard");
  });

  it("falls back for protocol-relative URLs", () => {
    expect(safeRedirectPath("//evil.example/phish")).toBe("/dashboard");
  });

  it("falls back when missing", () => {
    expect(safeRedirectPath(null)).toBe("/dashboard");
    expect(safeRedirectPath(undefined, "/")).toBe("/");
  });
});

describe("withClerkLoadTimeout", () => {
  it("rejects a load that never settles instead of hanging the click", async () => {
    vi.useFakeTimers();
    try {
      const pending = withClerkLoadTimeout(new Promise(() => {}));
      const assertion = expect(pending).rejects.toThrow("Timed out loading Clerk");
      await vi.advanceTimersByTimeAsync(15_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes through a load that settles in time", async () => {
    await expect(withClerkLoadTimeout(Promise.resolve("ok"))).resolves.toBe("ok");
  });
});

describe("clerkFrontendDomain", () => {
  it("decodes the domain from a publishable key", () => {
    const encoded = btoa("clerk.example.com$");
    expect(clerkFrontendDomain(`pk_live_${encoded}`)).toBe("clerk.example.com");
  });

  it("throws for malformed keys", () => {
    expect(() => clerkFrontendDomain("pk_live_")).toThrow("Malformed Clerk publishable key");
  });
});

describe("displayNameFor", () => {
  it("prefers the full name, then first name, then the email local part", () => {
    expect(displayNameFor({ fullName: "Ada Lovelace", firstName: "Ada", email: "ada@x.dev" })).toBe(
      "Ada Lovelace",
    );
    expect(displayNameFor({ fullName: "", firstName: "Ada", email: "ada@x.dev" })).toBe("Ada");
    expect(displayNameFor({ fullName: "", firstName: "", email: "ada@x.dev" })).toBe("ada");
    expect(displayNameFor({ fullName: "", firstName: "", email: "" })).toBe("Account");
  });
});

describe("initialsFor", () => {
  it("takes up to two initials", () => {
    expect(initialsFor("Ada Lovelace")).toBe("AL");
    expect(initialsFor("ada")).toBe("A");
    expect(initialsFor("")).toBe("DA");
  });
});
