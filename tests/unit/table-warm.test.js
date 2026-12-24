import { createTableWarm, warmOnTable, warmWhenIdle, TABLE_WARM_MS } from '../../src/ui/table-warm.js';

afterEach(() => vi.useRealTimers());

test('warmOnTable compiles the look on the table, skipping while dice roll; never throws', async () => {
  const api = { _warmLook: vi.fn(async () => {}) };
  const theme = { id: 't' };
  await warmOnTable(theme, api);
  expect(api._warmLook).toHaveBeenCalledWith(theme, { idle: true });
  await expect(warmOnTable(theme, null)).resolves.toBeUndefined();
  const bad = {
    _warmLook: () => {
      throw new Error('x');
    },
  };
  await expect(warmOnTable(theme, bad)).resolves.toBeUndefined();
});

test('the editor warm-up waits for edits to pause, compiles only the latest theme, and the same one once', () => {
  vi.useFakeTimers();
  const api = { _warmLook: vi.fn() };
  const warm = createTableWarm({ api: () => api });
  warm.schedule({ body: 1 });
  vi.advanceTimersByTime(TABLE_WARM_MS - 1);
  warm.schedule({ body: 2 });
  vi.advanceTimersByTime(TABLE_WARM_MS - 1);
  expect(api._warmLook).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(api._warmLook).toHaveBeenCalledTimes(1);
  expect(api._warmLook.mock.calls[0][0]).toEqual({ body: 2 });
  warm.schedule({ body: 2 }); // a colour-free re-render: nothing new
  vi.advanceTimersByTime(TABLE_WARM_MS);
  expect(api._warmLook).toHaveBeenCalledTimes(1);
  warm.schedule({ body: 3 });
  warm.cancel(); // the editor closed
  vi.advanceTimersByTime(TABLE_WARM_MS);
  expect(api._warmLook).toHaveBeenCalledTimes(1);
});

test('the browser warms an entry in an idle moment, and a closed panel cancels it', () => {
  const api = { _warmLook: vi.fn() };
  let run;
  const idle = vi.fn((fn) => ((run = fn), 7));
  const cancelIdle = vi.fn();
  const cancel = warmWhenIdle({ id: 'x' }, { api: () => api, idle, cancelIdle });
  expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 2000 });
  expect(api._warmLook).not.toHaveBeenCalled();
  run();
  expect(api._warmLook).toHaveBeenCalledWith({ id: 'x' }, { idle: true });
  cancel();
  expect(cancelIdle).toHaveBeenCalledWith(7);
  vi.useFakeTimers();
  const late = warmWhenIdle({ id: 'y' }, { api: () => api, idle: null });
  late();
  vi.advanceTimersByTime(1000);
  expect(api._warmLook).toHaveBeenCalledTimes(1);
});
