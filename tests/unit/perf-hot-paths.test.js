// @vitest-environment jsdom
/** Perf audit 2026-12-14: no shader re-warm for stats writes, an idle bag thumbnailer lets its context go. */
import { lookFlagsChanged } from '../../src/render/warmup.js';

const thumbnailers = [];
vi.mock('../../src/themes/thumbnailer.js', () => ({
  createThumbnailer: vi.fn(() => {
    const made = { thumbnail: vi.fn(async () => 'blob:x'), dispose: vi.fn() };
    thumbnailers.push(made);
    return made;
  }),
}));
vi.mock('../../src/themes/thumb-store.js', () => ({ thumbStore: () => ({}) }));

describe('lookFlagsChanged', () => {
  it('ignores the roll stats every d20 roll writes', () => {
    expect(lookFlagsChanged({ flags: { dicer: { stats: { recent: [] } } } })).toBe(false);
    expect(lookFlagsChanged({ flags: { dicer: { '-=stats': null } } })).toBe(false);
  });
  it('sees a look change, alone or beside the stats', () => {
    expect(lookFlagsChanged({ flags: { dicer: { appearance: {} } } })).toBe(true);
    expect(lookFlagsChanged({ flags: { dicer: { stats: {}, looks: {} } } })).toBe(true);
  });
  it('is false for no dicer flags at all', () => {
    expect(lookFlagsChanged({ name: 'x' })).toBe(false);
    expect(lookFlagsChanged(undefined)).toBe(false);
  });
});

describe('bag thumbnails', () => {
  let mod;
  beforeAll(async () => {
    class FakeApp {
      static DEFAULT_OPTIONS = {};
      async close() {}
    }
    vi.stubGlobal('foundry', {
      applications: { api: { ApplicationV2: FakeApp, HandlebarsApplicationMixin: (B) => class extends B {} } },
      utils: {},
      data: { operators: {} },
    });
    vi.stubGlobal('game', { dice3d: { _themeContext: () => ({ atlas: {}, fonts: null }) } });
    mod = await import('../../src/ui/theme-browser.js');
  });
  afterEach(() => vi.useRealTimers());

  it('disposes the thumbnailer once idle and makes a fresh one on the next request', async () => {
    vi.useFakeTimers();
    await mod.bagThumbnail({ id: 't' }, 'd20');
    await mod.bagThumbnail({ id: 't' }, 'd6');
    expect(thumbnailers).toHaveLength(1);

    vi.advanceTimersByTime(mod.BAG_IDLE_MS - 1);
    expect(thumbnailers[0].dispose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(thumbnailers[0].dispose).toHaveBeenCalledTimes(1);

    await mod.bagThumbnail({ id: 't' }, 'd20');
    expect(thumbnailers).toHaveLength(2);
  });
});
