const { test, expect } = require('./extension-fixture');
const { verifyFeedReloadAndSearch, verifyPopupSearchDebounce, verifyChannelSorting, verifyChannelSortingRestored } = require('../fixtures/feed/runtime-regressions');

test('Channels supports five sorts in both directions and remembers the order across reloads', async ({ context }) => {
  const worker = context.serviceWorkers().find(item => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: item => item.url().includes('background.js') });
  const workerUrl = new URL(worker.url());
  const page = await context.newPage();
  await page.goto(`${workerUrl.protocol}//${workerUrl.host}/feed.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  expect(await page.evaluate(verifyChannelSorting)).toEqual({ orders: 10, field: 'activity', direction: 'asc' });
  await expect(page.locator('#channelsSort')).toBeVisible();
  await expect(page.locator('#channelsSortDirection')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  expect(await page.evaluate(verifyChannelSortingRestored)).toEqual({ restored: true });
  await page.close();
});

test('manual reload recovers subscription scanning and feed/popup searches debounce', async ({ context }) => {
  const worker = context.serviceWorkers().find(item => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: item => item.url().includes('background.js') });
  const workerUrl = new URL(worker.url());
  const extensionOrigin = `${workerUrl.protocol}//${workerUrl.host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  expect(await page.evaluate(verifyFeedReloadAndSearch)).toEqual({
    automaticScans: 1, manualScans: 31, failed: 1, deferred: 2, searchRenders: 3
  });
  await page.goto(`${extensionOrigin}/popup.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).not.toHaveClass(/loading-skeleton/);
  expect(await page.evaluate(verifyPopupSearchDebounce)).toEqual({ searches: ['reload', 'enter'] });
  await page.close();
});

test('packaged feed page exposes one live scheduler-status surface beside Refresh', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const workerUrl = new URL(worker.url());
  const extensionOrigin = `${workerUrl.protocol}//${workerUrl.host}`;
  const page = await context.newPage();

  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#refresh')).toBeVisible();
  await expect(page.locator('#feedSyncStatus')).toHaveCount(1);
  await expect(page.locator('#feedSyncStatus')).toHaveAttribute('aria-busy', /true|false/);
  await page.close();
});

test('packaged local search stays local and Show opens the chronological subscription inventory', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const workerUrl = new URL(worker.url());
  const extensionOrigin = `${workerUrl.protocol}//${workerUrl.host}`;
  const page = await context.newPage();
  const youtubeRequests = [];

  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  await page.evaluate(async () => {
    clearPageFeedWorkTimer();
    if (pageFeedWorkPromise) {
      await pageFeedWorkPromise.catch(() => {});
    }
    clearPageFeedWorkTimer();

    const channelId = 'UC1234567890abcdefghijkl';
    await ytvhtFeedViewData.persistHomeImpressions(ytIndexedDBStorage, [], Date.now());
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId, channelTitle: 'Fixture Channel', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putSubscriptionFeedVideo({
      videoId: 'fixture-local-video', channelId, title: 'Local fixture upload',
      thumbnailUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      publishedAt: 100, discoveredAt: 100, lastSeenInFeedAt: 100,
      durationSeconds: null, isShort: null, source: 'rss'
    });
    await loadData();
    subscriptionsChronological = false;
    showFeed();
    await ytIndexedDBStorage.putSubscriptionFeedVideo({
      videoId: 'fixture-new-video', channelId, title: 'New fixture upload',
      thumbnailUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      publishedAt: 200, discoveredAt: 200, lastSeenInFeedAt: 200,
      durationSeconds: null, isShort: null, source: 'rss'
    });
    await showNewFeedVideos(['fixture-new-video']);
  });

  await expect(page.locator('#status .btn', { hasText: 'Show' })).toBeVisible();
  await expect(page.locator('#grid')).not.toContainText('New fixture upload');
  await page.locator('#status .btn', { hasText: 'Show' }).click();
  await expect(page.locator('#grid')).toContainText('Local fixture upload');
  await expect(page.locator('#grid')).toContainText('New fixture upload');
  await expect.poll(() => page.evaluate(() => subscriptionsChronological)).toBe(true);

  context.on('request', (request) => {
    if (/youtube(?:i|\.com)/i.test(request.url())) youtubeRequests.push(request.url());
  });
  await page.locator('#search').fill('local fixture');
  await expect(page.locator('#localSearchResults')).toContainText('Local fixture upload');
  expect(youtubeRequests).toEqual([]);
  await page.close();
});

test('packaged feed renders cached inventory before a controlled initialization scan reports progress', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  await expect(page.locator('#feedSyncStatus')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => requestPageActiveFeedWork());

  await page.evaluate(async () => {
    clearPageFeedWorkTimer();
    const channelId = 'UC1234567890abcdefghijkl';
    const thumbnailUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId, channelTitle: 'Progress fixture', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putSubscriptionFeedVideo({
      videoId: 'cached-progress-video', channelId, title: 'Cached fixture upload', thumbnailUrl,
      publishedAt: 100, discoveredAt: 100, lastSeenInFeedAt: 100, durationSeconds: null, isShort: null, source: 'rss'
    });
    await ytIndexedDBStorage.putChannelSyncState({ channelId, initializationState: 'pending', nextEligibleCheckAt: 0, scanLeaseUntil: null, scanRunId: null });
    await loadData();
    subscriptionsChronological = true;
    showFeed();
    const scheduler = ensureSharedFeedScheduler();
    scheduler.fetchChannelRss = () => new Promise((resolve) => { window.__releaseFixtureScan = resolve; });
    window.__fixtureRun = requestPageActiveFeedWork();
  });

  await expect(page.locator('#grid')).toContainText('Cached fixture upload');
  await expect(page.locator('#feedSyncStatus')).toContainText('Scanning channels');
  await expect.poll(() => page.evaluate(() => typeof window.__releaseFixtureScan)).toBe('function');
  await page.evaluate(() => window.__releaseFixtureScan(ytvhtFeedContracts.createRssScanResult({
    channelId: 'UC1234567890abcdefghijkl', fetchedAt: Date.now(), entries: [{
      videoId: 'scanned-progress-video', title: 'Scanned fixture upload', publishedAt: Date.now(),
      thumbnailUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
    }]
  })));
  await page.evaluate(() => window.__fixtureRun);
  await expect(page.locator('#status .btn', { hasText: 'Show' })).toBeVisible();
  await expect(page.locator('#grid')).not.toContainText('Scanned fixture upload');
  await page.close();
});

test('packaged RSS client uses credentials omitted without creating a consent cookie', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const originalFetch = window.fetch;
    let options;
    window.fetch = async (_url, requestOptions) => {
      options = requestOptions;
      return { ok: true, text: async () => '<feed xmlns="http://www.w3.org/2005/Atom"></feed>' };
    };
    const before = document.cookie;
    await ytvhtRssClient.fetchChannelRss('UC1234567890abcdefghijkl');
    const after = document.cookie;
    window.fetch = originalFetch;
    return { credentials: options.credentials, before, after };
  });
  expect(result).toEqual({ credentials: 'omit', before: '', after: '' });
  await page.close();
});

test('opening Home regenerates only local inventory and does not start a Home-owned request', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const channelId = 'UC1234567890abcdefghijkl';
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId, channelTitle: 'Home fixture', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putSubscriptionFeedVideo({
      videoId: 'home-fixture-video', channelId, title: 'Home fixture upload',
      thumbnailUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      publishedAt: 100, discoveredAt: 100, lastSeenInFeedAt: 100, durationSeconds: null, isShort: null, source: 'rss'
    });
    await loadData();
    let requestCount = 0;
    const originalFetch = window.fetch;
    window.fetch = (...args) => { requestCount += 1; return originalFetch(...args); };
    window.__homeRequestCount = () => requestCount;
    window.__resetHomeRequestCount = () => { requestCount = 0; };
    subscriptionsChronological = true;
    showFeed();
  });
  const requestsDuringHomeOpen = await page.evaluate(() => {
    window.__resetHomeRequestCount();
    document.querySelector('#navHome').click();
    return window.__homeRequestCount();
  });
  await expect(page.locator('#grid')).toContainText('Home fixture upload');
  expect(requestsDuringHomeOpen).toBe(0);
  await page.close();
});

test('subscription import reports its local outcome and initialization handoff in Settings', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    showSettings();
    const { outcome, queuedChannelIds } = await ytvhtFeedSubscriptionImport.importCanonicalSubscriptions(ytIndexedDBStorage, [
      { channelId: 'UC1234567890abcdefghijkl', title: 'Imported fixture' },
      { channelId: 'not-a-channel', title: 'Invalid fixture' },
    ], { now: 100 });
    const scheduler = ensureSharedFeedScheduler();
    await scheduler.initializeSubscriptions(queuedChannelIds);
    const progress = await scheduler.getInitializationProgress();
    setFeedSettingsMessage(`Imported ${outcome.added} subscriptions; ${outcome.initializationQueued} queued. Preparing local feed: ${progress.completed} of ${progress.total} channels scanned; ${progress.pending} remaining.`);
  });
  await expect(page.locator('#feedSettingsMessage')).toContainText('Imported 1 subscriptions; 1 queued. Preparing local feed: 0 of 1 channels scanned; 1 remaining.');
  await page.close();
});

test('a reload reconstructs and resumes pending initialization from durable channel state', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  await context.route('https://www.youtube.com/feeds/videos.xml**', (route) => route.fulfill({
    status: 200, contentType: 'application/atom+xml', body: '<feed xmlns="http://www.w3.org/2005/Atom"></feed>'
  }));
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const completed = 'UC1234567890abcdefghijkl';
    const pending = 'UC9876543210abcdefghijkl';
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId: completed, channelTitle: 'Completed fixture', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId: pending, channelTitle: 'Pending fixture', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putChannelSyncState({ channelId: completed, initializationState: 'complete', lastAttemptAt: 1, lastSuccessfulCheckAt: 1, nextEligibleCheckAt: Date.now() + 86_400_000, scanLeaseUntil: null, scanRunId: null });
    await ytIndexedDBStorage.putChannelSyncState({ channelId: pending, initializationState: 'pending', nextEligibleCheckAt: 0, scanLeaseUntil: null, scanRunId: null });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(async () => {
    const state = await ytIndexedDBStorage.getChannelSyncState('UC9876543210abcdefghijkl');
    return state && state.initializationState;
  })).toBe('complete');
  await page.close();
});

test('page-active idle work runs eligible dormant maintenance only after foreground work is empty', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const channelId = 'UC5555555555abcdefghijkl';
    await ytIndexedDBStorage.putSubscriptionRecord({ channelId, channelTitle: 'Dormant fixture', source: 'manual', followedAt: 1 });
    await ytIndexedDBStorage.putChannelSyncState({
      channelId, initializationState: 'complete', lastAttemptAt: 1, lastSuccessfulCheckAt: 1,
      activityClass: 'dormant', nextEligibleCheckAt: 0, scanLeaseUntil: null, scanRunId: null
    });
    const scheduler = ensureSharedFeedScheduler();
    scheduler.fetchChannelRss = async (id) => ytvhtFeedContracts.createRssScanResult({ channelId: id, fetchedAt: Date.now(), entries: [] });
    await requestPageActiveFeedWork();
  });
  await expect.poll(() => page.evaluate(async () => Boolean((await ytIndexedDBStorage.getChannelSyncState('UC5555555555abcdefghijkl'))?.dormantMaintenanceAt))).toBe(true);
  await page.close();
});

test('subscription sort selection and ordering survive a packaged feed reload', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  const page = await context.newPage();

  await page.goto(`${extensionOrigin}/feed.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    clearPageFeedWorkTimer();
    const channelId = 'UCsortreloadfixture000001';
    const thumbnailUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    await ytIndexedDBStorage.putSubscriptionRecord({
      channelId,
      channelTitle: 'Sort reload fixture',
      source: 'manual',
      followedAt: 1
    });
    await ytIndexedDBStorage.putChannelSyncState({
      channelId,
      initializationState: 'complete',
      lastSuccessfulCheckAt: Date.now(),
      nextEligibleCheckAt: 4102444800000
    });
    const now = Date.now();
    for (const [videoId, title, publishedAt] of [
      ['sortnewest01', 'Sort newest', now - 1000],
      ['sortmiddle01', 'Sort middle', now - 2000],
      ['sortoldest01', 'Sort oldest', now - 3000]
    ]) {
      await ytIndexedDBStorage.putSubscriptionFeedVideo({
        videoId, channelId, title, thumbnailUrl,
        publishedAt, discoveredAt: now,
        lastSeenInFeedAt: publishedAt, durationSeconds: null, isShort: null, source: 'rss'
      });
    }
    await loadData();
    subscriptionsChronological = true;
    showFeed();
    const sort = document.querySelector('#subscriptionSort');
    sort.value = 'published_asc';
    sort.dispatchEvent(new Event('change', { bubbles: true }));
  });

  const titles = page.locator('#grid .ytvht-card-title');
  await expect(titles).toHaveText(['Sort oldest', 'Sort middle', 'Sort newest']);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveClass(/app-loading/);
  await page.evaluate(async () => {
    await loadData();
    subscriptionsChronological = true;
    showFeed();
  });

  await expect(page.locator('#subscriptionSort')).toHaveValue('published_asc');
  await expect(titles).toHaveText(['Sort oldest', 'Sort middle', 'Sort newest']);
  await page.close();
});

test('popup reopening renders stable content without pulse animations', async ({ context }) => {
  const worker = context.serviceWorkers().find((item) => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: (item) => item.url().includes('background.js') });
  const extensionOrigin = `${new URL(worker.url()).protocol}//${new URL(worker.url()).host}`;
  await worker.evaluate(async () => {
    await chrome.storage.local.set({
      video_popupstable: {
        videoId: 'popupstable',
        title: 'Stable popup fixture',
        channelName: 'Popup fixture channel',
        url: 'https://www.youtube.com/watch?v=popupstable',
        thumbnail: 'https://i.ytimg.com/vi/popupstable/mqdefault.jpg',
        time: 30,
        duration: 120,
        timestamp: Date.now()
      }
    });
  });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const popup = await context.newPage();
    await popup.goto(`${extensionOrigin}/popup.html`, { waitUntil: 'domcontentloaded' });
    await expect(popup.locator('#ytvhtHistoryTable .video-cell')).toHaveCount(1);
    await expect(popup.locator('#ytvhtHeaderVersion')).toHaveText(/^v\d+\.\d+\.\d+/);
    await expect(popup.locator('.popup-title-icon')).toHaveJSProperty('complete', true);

    const samples = await popup.evaluate(async () => {
      const values = [];
      for (let index = 0; index < 12; index += 1) {
        const cell = document.querySelector('.video-cell');
        values.push({
          bodySkeleton: document.body.classList.contains('loading-skeleton'),
          opacity: cell ? getComputedStyle(cell).opacity : null,
          pulseAnimations: document.getAnimations().filter((animation) =>
            String(animation.animationName || '').toLowerCase().includes('pulse')
          ).length
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return values;
    });

    expect(samples.every((sample) => !sample.bodySkeleton)).toBe(true);
    expect(samples.every((sample) => sample.opacity === '1')).toBe(true);
    expect(samples.every((sample) => sample.pulseAnimations === 0)).toBe(true);
    await popup.close();
  }
});

test('feed database messaging reads and writes the shared repository and rejects unsafe calls', async ({ context }) => {
  const worker = context.serviceWorkers().find(item => item.url().includes('background.js'))
    || await context.waitForEvent('serviceworker', { predicate: item => item.url().includes('background.js') });
  const workerUrl = new URL(worker.url());
  const origin = `${workerUrl.protocol}//${workerUrl.host}`;
  const page = await context.newPage();
  await page.goto(`${origin}/feed.html`, { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const channelId = 'UCbackgroundfixture00000001';
    const call = (method, args) => chrome.runtime.sendMessage({ type: 'feedIndexedDBCall', method, args });
    await call('putSubscriptionRecord', [{ channelId, channelTitle: 'Background fixture', source: 'manual', followedAt: 1 }]);
    const direct = await ytIndexedDBStorage.getSubscriptionRecord(channelId);
    const denied = await call('_getDB', []);
    return { title: direct.channelTitle, denied: denied.error?.message };
  });
  expect(result).toEqual({ title: 'Background fixture', denied: 'Invalid feed database request.' });
  await page.goto(`${origin}/popup.html`, { waitUntil: 'domcontentloaded' });
  const deniedPage = await page.evaluate(() => chrome.runtime.sendMessage({
    type: 'feedIndexedDBCall', method: 'listSubscriptionRecords', args: []
  }));
  expect(deniedPage.error.message).toBe('Invalid feed database request.');
  await page.close();
});
