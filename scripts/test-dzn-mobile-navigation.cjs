// Browser regression for the header and quick navigation's actual positioning.
// Run with: node scripts/test-dzn-mobile-navigation.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright");

(async () => {
  const css = readFileSync("app/dzn-navigation.css", "utf8");
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 768]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.setContent(`<!doctype html><html><head><style>body { margin: 0 } ${css}</style></head><body>
        <header class="dzn-header-shell"><nav class="dzn-header-nav">DZN Network</nav>
          <nav class="dzn-mobile-quick-nav" aria-label="Quick navigation"><a href="#end">Network</a></nav>
        </header><main class="dzn-app-content" style="height:2400px"><div id="end">Content</div></main>
        </body></html>`);
      for (const scroll of [0, 600]) {
        await page.evaluate((y) => window.scrollTo(0, y), scroll);
        const dimensions = await page.evaluate(() => ({
          headerTop: document.querySelector(".dzn-header-shell").getBoundingClientRect().top,
          navBottom: document.querySelector(".dzn-mobile-quick-nav").getBoundingClientRect().bottom,
          viewportHeight: window.innerHeight,
          scrollY: window.scrollY,
        }));
        assert.ok(Math.abs(dimensions.headerTop) <= 1, `header must stick to the top at ${width}px: ${JSON.stringify(dimensions)}`);
        assert.ok(Math.abs(dimensions.navBottom - dimensions.viewportHeight) <= 1, `quick navigation must stay at the viewport bottom at ${width}px: ${JSON.stringify(dimensions)}`);
        if (scroll) assert.ok(dimensions.scrollY > 0, "fixture must actually scroll");
      }
      await page.close();
    }
    console.log("Mobile navigation remains anchored while scrolling.");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
