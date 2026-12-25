const assert = require('node:assert/strict');

// Run on an optimized build. Dev navigation deliberately has different caching.
module.exports = async function testTabs(page, fixture, locale, requests) {
  const prefix = locale === 'en' ? '/en' : '';
  const href = tab => prefix + tab || '/';
  const tab = route => page.locator('.bottom-nav a[href="' + href(route) + '"]');
  const home = tab(''), items = tab('/items'), history = tab('/history');
  const readings = page.locator('.history-row');
  const ready = () => page.getByTestId('home-last-reading').waitFor();
  const original = await page.evaluateHandle(() =>
    ['.app-main', '.app-header', '.bottom-nav'].map(selector => document.querySelector(selector)));
  await page.waitForLoadState('networkidle');

  // Hold the real response to an uncached visit until the other route commits.
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const seen = new Promise(resolve => { started = resolve; });
  async function intercept(route) {
    const request = route.request();
    if (!request.headers().rsc || request.headers()['next-router-prefetch']) return route.fallback();
    const response = await route.fetch();
    started();
    await held;
    await route.fulfill({ response }).catch(() => {}); // The obsolete request can be cancelled.
  }
  const pattern = '**' + href('/items') + '?*';
  await page.route(pattern, intercept);
  try {
    await items.click();
    await Promise.race([seen, new Promise((_, reject) => setTimeout(() => reject(Error('Missing items request')), 8000))]);
    await history.click();
    await readings.first().waitFor();
  } finally {
    release();
    await page.unroute(pattern, intercept);
  }
  await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).pathname, href('/history'));
  await items.click();
  await page.locator('.add-item-section').waitFor();
  await home.click();
  await ready();
  const count = requests.length;
  await history.click();
  await readings.first().waitFor();
  await items.click();
  await page.locator('.add-item-section').waitFor();
  await home.click();
  await ready();
  assert.equal(requests.length, count, 'Warm tabs queried the provider');
  assert(await original.evaluate(nodes => nodes.every(node => node?.isConnected)), 'Shell was recreated');

  const before = await page.locator('.mileage-value').innerText();
  await page.locator('[data-add-mileage-trigger]').click();
  await page.locator('#mileageKm').fill('987654');
  await page.locator('.submit-button').evaluate(button => { button.click(); button.click(); });
  await page.locator('#mileageKm').waitFor({ state: 'detached' });
  assert.notEqual(await page.locator('.mileage-value').innerText(), before);
  assert.equal(requests.slice(count).filter(r => r.method === 'POST' && r.path.startsWith('/rest/v1/odometer_entries')).length, 1);
  await history.click();
  await page.waitForFunction(() => document.querySelector('.history-mileage')?.textContent.replace(/\D/g, '').startsWith('987654'));

  // Simulate an external change and a wake-up while an editor is open.
  fixture.setScenario('empty');
  await page.locator('[data-add-mileage-trigger]').click();
  await page.locator('#mileageKm').fill('999999');
  const start = requests.length;
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.waitForTimeout(200);
  assert.equal((await page.locator('#mileageKm').inputValue()).replace(/\D/g, ''), '999999');
  await page.locator('.cancel-button').click();
  await page.locator('.empty-state').waitFor();
  assert.equal(requests.slice(start).filter(r => r.path.startsWith('/rest/v1/odometer_entries')).length, 1);
  await home.click();
  await page.locator('[data-step=odometer]').waitFor();
  console.log('PASS', locale, 'late response, warm tabs, stable shell, single write, draft and resume freshness');
};
