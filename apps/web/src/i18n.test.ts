import { describe, expect, it } from "vite-plus/test";

import { t } from "./i18n";

describe("t", () => {
  it("picks the plural form that matches a numeric count", () => {
    expect(t("workspace:canvasPageCount", { count: 1 })).toBe("1 page");
    expect(t("workspace:canvasPageCount", { count: 3 })).toBe("3 pages");
    expect(t("workspace:canvasPageCount", { count: 0 })).toBe("0 pages");
  });

  it("prefers an exact key over a plural form", () => {
    expect(t("workspace:canvasNew", { count: 2 })).toBe("New design");
  });

  it("returns an unknown key as is", () => {
    expect(t("workspace:noSuchKey", { count: 2 })).toBe("workspace:noSuchKey");
  });
});
