require('../../src/content-ai-labels');

describe('AI-label response parser', () => {
  const parser = () => window.YTVHTAiLabels.create({
    cache: { getAiLabelResult: jest.fn(), putAiLabelResult: jest.fn() }
  }).parse;

  test('recognizes YouTube metadata badge label AI', () => {
    expect(parser()({
      contents: { twoColumnWatchNextResults: { results: { results: { contents: [
        { videoPrimaryInfoRenderer: { badges: [{ metadataBadgeRenderer: { label: 'AI' } }] } }
      ] } } } }
    })).toBe('ai');
  });

  test('keeps a valid response with no disclosure distinct from a malformed response', () => {
    expect(parser()({
      contents: { twoColumnWatchNextResults: { results: { results: { contents: [
        { videoPrimaryInfoRenderer: { badges: [] } }
      ] } } } }
    })).toBe('unlabeled');
    expect(parser()({ contents: {} })).toBe('unknown');
    expect(parser()({
      contents: { twoColumnWatchNextResults: { results: { results: { contents: [
        { itemSectionRenderer: { contents: [] } }
      ] } } } }
    })).toBe('unknown');
  });

  test('does not treat generic information badges as AI labels', () => {
    expect(parser()({
      contents: { twoColumnWatchNextResults: { results: { results: { contents: [
        { videoPrimaryInfoRenderer: { badges: [{ metadataBadgeRenderer: { icon: { iconType: 'INFO' }, label: 'New' } }] } }
      ] } } } }
    })).toBe('unlabeled');
  });

  test('accepts the disclosure accessibility text as a renderer fallback', () => {
    expect(parser()({
      contents: { twoColumnWatchNextResults: { results: { results: { contents: [
        { videoPrimaryInfoRenderer: { badges: [{ metadataBadgeRenderer: {
          accessibilityData: { label: 'AI: Content was made with AI' }
        } }] } }
      ] } } } }
    })).toBe('ai');
  });

  test('keeps the explicit marker in Dim mode so dimming is explainable', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels.js'),
      'utf8'
    );

    expect(source).toContain("if (mode === 'badge' || mode === 'dim')");
  });

  test('retries indeterminate responses after six hours and uses the page-world request bridge', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels.js'),
      'utf8'
    );

    expect(source).toContain('unknown: 6 * 3600000');
    expect(source).toContain('racyCheckOk: true');
    expect(source).toContain('contentCheckOk: true');
    expect(source).toContain('cacheVersion: CACHE_VERSION');
    expect(source).toContain('pageWorldLookup');
    expect(source).not.toContain("fetch(new URL('/youtubei/");
    expect(source).toContain('log(`[YTVHT AI] ${message}`, data)');
    expect(source).not.toContain("console.info('[YTVHT AI]'");
  });

  test('keeps page-world request traces behind debug mode', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels-page.js'),
      'utf8'
    );

    expect(source).toContain('const debug = event.data.debug === true');
    expect(source).toContain("if (debug) console.info('[YTVHT AI] Page-world lookup started'");
    expect(source).toContain("if (debug) console.info('[YTVHT AI] Page-world lookup finished'");
  });

  test('keeps observing returned cards so virtualized YouTube DOM updates reapply cached results', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels.js'),
      'utf8'
    );

    expect(source).toContain('const resolvedStatuses = new Map()');
    expect(source).toContain('re-entry reapplies the cached');
    expect(source).not.toContain('observer.unobserve(entry.target)');
    expect(source).toContain("'.ytvht-viewed-label'");
    expect(source).toContain('OWN_OVERLAY_SELECTOR');
  });

  test('starts lookups once per second with at most two requests in flight', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels.js'),
      'utf8'
    );

    expect(source).toContain('const MAX_CONCURRENT_LOOKUPS = 2');
    expect(source).toContain('const LOOKUP_START_INTERVAL_MS = 1000');
    expect(source).toContain('activeLookups >= MAX_CONCURRENT_LOOKUPS');
  });

  test('does not restart unchanged AI handling during startup or a focus settings refresh', () => {
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', '..', 'src', 'content-ai-labels.js'),
      'utf8'
    );

    expect(source.match(/if \(!stopped && nextMode === mode\) \{/g)).toHaveLength(2);
    expect(source).toContain('Keep an in-flight scan instead of aborting');
    expect(source).toContain('debug = nextDebug');
    expect(source).toContain('return { start, stop, update, parse, TTL }');
  });

  test('accepts an extension-owned shared cache instead of requiring the page-origin database', () => {
    const cache = { getAiLabelResult: jest.fn(), putAiLabelResult: jest.fn() };
    const instance = window.YTVHTAiLabels.create({ cache });

    expect(instance).toBeDefined();
  });
});

describe('AI-label lookup queue', () => {
  const PAGE_CHANNEL = 'ytvht-ai-labels-page-v1';
  const idFor = (index) => `vid${String(index).padStart(8, '0')}`;
  let db, cache, requests, log, labels, original;

  function saved(id, status = 'ai', expiresAt = Date.now() + 86400000) {
    db.set(id, { videoId: id, status, expiresAt, failureCount: 0, cacheVersion: 2 });
  }

  function addCards(count) {
    document.head.innerHTML = '<script type="text/plain">"INNERTUBE_CLIENT_VERSION":"2.1"</script>';
    document.body.innerHTML = Array.from({ length: count }, (_, index) =>
      `<ytd-rich-item-renderer video-id="${idFor(index)}"><p></p></ytd-rich-item-renderer>`).join('');
  }

  function answer(request, isAi = false) {
    window.dispatchEvent(new MessageEvent('message', {
      source: window,
      origin: window.location.origin,
      data: { ...request, type: 'result', ok: true, response: {
        contents: { twoColumnWatchNextResults: { results: { results: { contents: [
          { videoPrimaryInfoRenderer: { badges: isAi ? [{ metadataBadgeRenderer: { label: 'AI' } }] : [] } }
        ] } } } }
      } }
    }));
  }

  // Runs the promise chain between a card, the cache and the page request
  // without moving the clock.
  const settle = async () => {
    for (let step = 0; step < 20; step += 1) await jest.advanceTimersByTimeAsync(0);
  };
  const start = (mode = 'badge') => labels.start({ aiLabeledVideoHandling: mode });
  const statusOf = (index) => document.querySelector(`[video-id="${idFor(index)}"]`).dataset.ytvhtAiStatus;

  beforeEach(() => {
    jest.useFakeTimers();
    original = {
      IntersectionObserver: window.IntersectionObserver,
      getURL: global.chrome?.runtime?.getURL,
      chrome: global.chrome,
      crypto: Object.getOwnPropertyDescriptor(window, 'crypto')
    };
    window.IntersectionObserver = class { observe() {} disconnect() {} };
    global.chrome = { ...original.chrome, runtime: { ...original.chrome?.runtime, getURL: (path) => path } };
    Object.defineProperty(window, 'crypto', { value: require('crypto').webcrypto, configurable: true });
    jest.spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: 1, left: 1, bottom: 9, right: 9, width: 8, height: 8 });
    const appendChild = Node.prototype.appendChild;
    jest.spyOn(Node.prototype, 'appendChild').mockImplementation(function (node) {
      if (node.src?.includes('content-ai-labels-page.js')) {
        Promise.resolve().then(() => node.onload());
        return node;
      }
      return appendChild.call(this, node);
    });
    requests = [];
    jest.spyOn(window, 'postMessage').mockImplementation((message) => {
      if (message.channel === PAGE_CHANNEL && message.type === 'lookup') requests.push(message);
    });
    db = new Map();
    log = jest.fn();
    cache = {
      getAiLabelResult: jest.fn(async (id) => db.get(id) || null),
      getAiLabelResults: jest.fn(async (ids) => ids.map((id) => db.get(id)).filter(Boolean)),
      putAiLabelResult: jest.fn(async (record) => { db.set(record.videoId, record); })
    };
    labels = window.YTVHTAiLabels.create({ log, cache });
  });

  afterEach(() => {
    labels.stop();
    jest.restoreAllMocks();
    jest.useRealTimers();
    window.IntersectionObserver = original.IntersectionObserver;
    global.chrome = original.chrome;
    if (original.crypto) Object.defineProperty(window, 'crypto', original.crypto);
    else delete window.crypto;
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  test('applies every saved result at once from a single read, without a request', async () => {
    addCards(12);
    for (let index = 0; index < 12; index += 1) saved(idFor(index));
    start();
    await settle();

    expect(document.querySelectorAll('.ytvht-ai-label')).toHaveLength(12);
    expect(cache.getAiLabelResults).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);
  });

  test('sends only missing and expired videos to the rate-limited queue', async () => {
    addCards(4);
    saved(idFor(0));
    saved(idFor(1), 'ai', Date.now() - 1);
    saved(idFor(2), 'unlabeled');
    start();
    await settle();

    expect(requests.map((request) => request.payload.videoId)).toEqual([idFor(1)]);
    await jest.advanceTimersByTimeAsync(999);
    expect(requests).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(requests.map((request) => request.payload.videoId)).toEqual([idFor(1), idFor(3)]);
  });

  test('does not repeat a read or a request when the page keeps updating a card', async () => {
    addCards(1);
    start();
    await settle();
    const touch = async () => {
      document.querySelector('p').appendChild(document.createElement('i'));
      await jest.advanceTimersByTimeAsync(1500);
    };
    await touch();
    await touch();
    expect(requests).toHaveLength(1);

    answer(requests[0], true);
    await settle();
    await touch();
    expect(statusOf(0)).toBe('ai');
    expect(requests).toHaveLength(1);
    expect(cache.getAiLabelResults).toHaveBeenCalledTimes(1);
    expect(cache.putAiLabelResult).toHaveBeenCalledTimes(1);
  });

  test('does not save a request cancelled by a mode change, and checks the video again', async () => {
    addCards(1);
    start('badge');
    await settle();
    labels.update({ aiLabeledVideoHandling: 'dim' });
    await jest.advanceTimersByTimeAsync(1000);

    expect(cache.putAiLabelResult).not.toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    answer(requests[1], true);
    await settle();
    expect(db.get(idFor(0)).status).toBe('ai');
    expect(document.querySelector('.ytvht-ai-dimmed')).not.toBeNull();
  });

  test('logs a failed cache read and still checks the video', async () => {
    addCards(1);
    const error = new Error('cache unavailable');
    cache.getAiLabelResults.mockRejectedValue(error);
    start();
    await settle();

    expect(log).toHaveBeenCalledWith('[AI labels] Cache read failed', error);
    expect(requests).toHaveLength(1);
  });
});
