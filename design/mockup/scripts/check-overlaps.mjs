// Automated overlap regression check for the layout mockup.
// Run the dev server first (`npm run dev`), then: node scripts/check-overlaps.mjs
// Fails (exit 1) if any guarded pair overlaps at 1280x800, 1440x900, 390x844 x light/dark.
import { createRequire } from "node:module";

const req = createRequire(
  "C:/Users/ayyesu/Desktop/Project/DAK-redesign/node_modules/.pnpm/playwright-core@1.60.0/node_modules/playwright-core/package.json",
);
const { chromium } = req("playwright-core");

const BASE = process.env.MOCKUP_URL ?? "http://localhost:5199";
const VIEWPORTS = [
  [1280, 800],
  [1440, 900],
  [390, 844],
];
const SCREENS = ["home", "thread", "providers"];
const THEMES = ["light", "dark"];

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
});

let failures = 0;
function report(ok, label, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

for (const [w, h] of VIEWPORTS) {
  for (const theme of THEMES) {
    for (const screen of SCREENS) {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
      await page.goto(`${BASE}/?dir=A&theme=${theme}&screen=${screen}`, { waitUntil: "commit" });
      await page.waitForTimeout(1500);
      const tag = `${w}x${h} ${theme} ${screen}`;

      // Hover the first tinted row so quick actions render (desktop widths only).
      if (w >= 768) {
        const row = page.locator(".thread-row.tint").first();
        if ((await row.count()) > 0) await row.hover().catch(() => {});
        await page.waitForTimeout(400);
      }

      const res = await page.evaluate(() => {
        const rect = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom };
        };
        const R = (sel, root = document) => rect(root.querySelector(sel));
        const inter = (a, b) =>
          a && b
            ? Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) *
              Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y))
            : 0;
        const out = {};

        const island = R(".island");
        const caption = [...document.querySelectorAll(".win-caption span")].map((s) => rect(s));
        out.islandVsCaption = Math.max(0, ...caption.map((c) => inter(island, c)));
        out.islandVsTitle = inter(island, R(".thead-title"));

        const toast = R(".toast");
        out.toastVsStrip = inter(toast, R(".status-strip"));
        out.toastVsComposer = inter(toast, R(".composer"));
        out.toastVsScrollEnd = inter(toast, R("#scroll-end"));

        const row = document.querySelector(".thread-row.tint");
        out.quickVsReview = row ? inter(rect(row.querySelector(".quick")), rect(row.querySelector(".review-btn"))) : 0;

        const scrollEnd = R("#scroll-end");
        out.scrollEndVsStrip = inter(scrollEnd, R(".status-strip"));
        out.scrollEndVsComposer = inter(scrollEnd, R(".composer"));
        out.scrollEndVsDiffNums = Math.max(
          0,
          ...[...document.querySelectorAll(".file-row .num")].map((n) => inter(scrollEnd, rect(n))),
        );

        const composer = R(".composer");
        const send = R(".composer .send");
        out.toolbarOverflow =
          composer && send ? Math.max(0, send.r - composer.r) + Math.max(0, send.b - composer.b) : 0;

        out.hOverflow = document.documentElement.scrollWidth - window.innerWidth;

        const upd = R("#update-btn");
        const side = R(".sidebar");
        out.updateOutsideSidebar =
          upd && side ? Math.max(0, side.x - upd.x) + Math.max(0, upd.r - side.r) : 0;
        return out;
      });

      const checks = [
        ["island vs window buttons", res.islandVsCaption <= 2, res.islandVsCaption],
        ["island vs thread title", res.islandVsTitle <= 2, res.islandVsTitle],
        ["toast vs approval strip", res.toastVsStrip <= 2, res.toastVsStrip],
        ["toast vs composer", res.toastVsComposer <= 2, res.toastVsComposer],
        ["toast vs scroll-to-end", res.toastVsScrollEnd <= 2, res.toastVsScrollEnd],
        ["row actions vs Review", res.quickVsReview <= 2, res.quickVsReview],
        ["scroll-to-end vs strip/composer", Math.max(res.scrollEndVsStrip, res.scrollEndVsComposer) <= 2, `${res.scrollEndVsStrip}/${res.scrollEndVsComposer}`],
        ["scroll-to-end vs diff numbers", res.scrollEndVsDiffNums <= 2, res.scrollEndVsDiffNums],
        ["composer toolbar fits", res.toolbarOverflow <= 2, res.toolbarOverflow],
        ["no horizontal overflow", res.hOverflow <= 1, res.hOverflow],
        ["update button inside sidebar", res.updateOutsideSidebar <= 2, res.updateOutsideSidebar],
      ];
      for (const [label, ok, detail] of checks) report(ok, `${tag} — ${label}`, String(detail));
      if (errors.length) report(false, `${tag} — page errors`, errors[0]);
      await page.close();
    }
  }
}

await browser.close();
console.log(failures === 0 ? "\nALL OVERLAP CHECKS PASSED" : `\n${failures} OVERLAP CHECK(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
