import { beforeEach, describe, expect, it } from "vitest";

import {
  clearSessionToken,
  readSessionToken,
  resolveSafeRedirectPath,
  writeSessionToken,
} from "./tokenStorage";

describe("tokenStorage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_persist_and_clear_token_when_stored_in_session_storage", () => {
    expect(readSessionToken()).toBeNull();

    writeSessionToken("signed-jwt-token");
    expect(readSessionToken()).toBe("signed-jwt-token");

    clearSessionToken();
    expect(readSessionToken()).toBeNull();
  });

  it("should_allow_safe_relative_paths_and_reject_unsafe_urls_when_resolving_redirect", () => {
    expect(resolveSafeRedirectPath("/games/catan?tab=qa")).toBe("/games/catan?tab=qa");
    expect(resolveSafeRedirectPath("/history")).toBe("/history");

    expect(resolveSafeRedirectPath("https://evil.example/phish")).toBe("/games");
    expect(resolveSafeRedirectPath("//evil.example/phish")).toBe("/games");
    expect(resolveSafeRedirectPath("/\\evil.example")).toBe("/games");
    expect(resolveSafeRedirectPath("/\t/evil.example")).toBe("/games");
    expect(resolveSafeRedirectPath("/\n/evil.example")).toBe("/games");
    expect(resolveSafeRedirectPath("/\r/evil.example")).toBe("/games");
    expect(resolveSafeRedirectPath("/.//evil.example")).toBe("/games");
    expect(resolveSafeRedirectPath("/login")).toBe("/games");
    expect(resolveSafeRedirectPath("/login/")).toBe("/games");
    expect(resolveSafeRedirectPath("/login?next=/games")).toBe("/games");
    expect(resolveSafeRedirectPath(null)).toBe("/games");
  });
});
