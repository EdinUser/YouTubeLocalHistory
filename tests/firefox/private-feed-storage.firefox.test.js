const assert = require('node:assert/strict');
const { By } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');
const { launchFirefoxWithExtension, openFirefoxExtensionPage } = require('./firefox-fixture');

const channelId = 'UCprivatefeedfixture00000001';

async function allowPrivateWindows(session) {
  const { driver, extensionId } = session;
  await driver.setContext(firefox.Context.CHROME);
  const result = await driver.executeAsyncScript((id, done) => {
    (async () => {
      try {
        const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
        const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
        await ExtensionPermissions.add(id, { permissions: ['internal:privateBrowsingAllowed'], origins: [] });
        await (await AddonManager.getAddonByID(id)).reload();
        done(null);
      } catch (error) { done(String(error)); }
    })();
  }, extensionId);
  await driver.setContext(firefox.Context.CONTENT);
  assert.equal(result, null);
}

async function run(permanentPrivate) {
  const session = await launchFirefoxWithExtension({ permanentPrivate });
  try {
    await allowPrivateWindows(session);
    await openFirefoxExtensionPage(session, 'feed.html');
    const driver = session.driver;
    assert.equal(await driver.executeAsyncScript(done => browser.extension.isAllowedIncognitoAccess().then(done)), true);
    if (!permanentPrivate) {
      const seeded = await driver.executeAsyncScript((id, done) => {
        ytIndexedDBStorage.putSubscriptionRecord({ channelId: id, channelTitle: 'Private feed fixture', source: 'manual', followedAt: 1 })
          .then(() => ytIndexedDBStorage.putChannelSyncState({ channelId: id, initializationState: 'complete', nextEligibleCheckAt: 4102444800000 }))
          .then(() => done(true), error => done(String(error)));
      }, channelId);
      assert.equal(seeded, true);
    }
    const original = await driver.getWindowHandle();
    const handles = await driver.getAllWindowHandles();
    await driver.executeAsyncScript(done => browser.windows.create({ url: browser.runtime.getURL('feed.html'), incognito: true }).then(() => done(true), error => done(String(error))));
    await driver.wait(async () => (await driver.getAllWindowHandles()).length > handles.length, 10000);
    const privateHandle = (await driver.getAllWindowHandles()).find(handle => !handles.includes(handle));
    await driver.switchTo().window(privateHandle);
    await driver.wait(async () => driver.executeScript(() => typeof ytIndexedDBStorage !== 'undefined'), 10000);
    const outcome = await driver.executeAsyncScript((id, done) => {
      (async () => {
        try {
          const before = await ytIndexedDBStorage.getSubscriptionRecord(id);
          await ytIndexedDBStorage.putSubscriptionRecord({ channelId: id, channelTitle: 'Changed in private', source: 'manual', followedAt: 1 });
          done({ private: browser.extension.inIncognitoContext, before: before?.channelTitle });
        } catch (error) { done({ private: browser.extension.inIncognitoContext, error: error.name, message: error.message }); }
      })();
    }, channelId);
    assert.equal(outcome.private, true);
    if (permanentPrivate) {
      assert.equal(outcome.error, 'InvalidStateError');
    } else {
      assert.equal(outcome.before, 'Private feed fixture');
      await driver.wait(async () => driver.executeScript(() => !document.documentElement.classList.contains('app-loading')), 15000);
      await driver.findElement(By.css('#manage')).click();
      await driver.wait(async () => driver.executeScript(() => document.body.textContent.includes('Changed in private')), 10000,
        'Channels should show the shared subscription in the private feed');
      await driver.switchTo().window(original);
      const saved = await driver.executeAsyncScript((id, done) => ytIndexedDBStorage.getSubscriptionRecord(id).then(done), channelId);
      assert.equal(saved.channelTitle, 'Changed in private');
    }
  } finally { await session.cleanup(); }
}

(async () => {
  await run(false);
  await run(true);
  console.log('Firefox private feed database routing passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
