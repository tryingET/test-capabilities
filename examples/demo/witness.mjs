// Example adapter for one caller-owned, network-isolated Chromium about:blank page.
// Set its content before calling. Only public disposable fixtures. No writing or replay.
import { beginBrowserWitness } from "test-capabilities";

// page: Playwright-style evaluateHandle; clickOnce: separately authorized, non-retrying
// primary mouse click on Open, including the owner's bounded observation wait.
export async function observeOpen(page, declared, clickOnce) {
  const run = beginBrowserWitness({
    declared,
    button: "Open",
    requested: "Panel",
    companions: ["Hint"],
  });
  const handle = await page.evaluateHandle(run.expression);
  try {
    if (await handle.evaluate((probe) => probe.ready)) await clickOnce();
    return run.finish(await handle.evaluate((probe) => probe.finish()));
  } finally {
    // On any failure, stop and dispose of the entire fixture. Never retry an uncertain act.
    await handle.dispose();
  }
}
