/**
 * scripts/wait-for-ports.js の waitForPortsFree のテスト(タスク 9-T2)。
 * ポートの確認(checkBusyPorts)・待つ処理(delayFn)・時刻(now)を差し替え、lsof・実時間を使わずに確かめる
 */

'use strict';

const { waitForPortsFree, DEFAULT_TIMEOUT_MS, DEFAULT_POLL_INTERVAL_MS } = require('./wait-for-ports');

const PORTS = [{ label: 'Emulator firestore', port: 8180 }];

/** now()・delayFn を単純化した偽の時計。delayFn を呼ぶたびに now() の戻り値を進める */
function createFakeClock(startMs = 0) {
  let current = startMs;
  return {
    now: () => current,
    delayFn: async (ms) => {
      current += ms;
    },
  };
}

describe('waitForPortsFree', () => {
  it('最初から空いていれば待たずに返る', async () => {
    const clock = createFakeClock();
    const checkBusyPorts = jest.fn().mockResolvedValue([]);
    const onWaiting = jest.fn();

    await expect(
      waitForPortsFree({ ports: PORTS, checkBusyPorts, onWaiting, now: clock.now, delayFn: clock.delayFn })
    ).resolves.toBeUndefined();

    expect(checkBusyPorts).toHaveBeenCalledTimes(1);
    expect(checkBusyPorts).toHaveBeenCalledWith(PORTS);
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it('使用中でも、途中から空けばそこで返る(待っている間は経過時間とともに表示する)', async () => {
    const clock = createFakeClock();
    const busy = [{ label: 'Emulator firestore', port: 8180, listeners: [{ pid: 123, command: 'node' }] }];
    const checkBusyPorts = jest
      .fn()
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce([]);
    const onWaiting = jest.fn();

    await expect(
      waitForPortsFree({
        ports: PORTS,
        checkBusyPorts,
        onWaiting,
        now: clock.now,
        delayFn: clock.delayFn,
        pollIntervalMs: 5_000,
        timeoutMs: 60_000,
      })
    ).resolves.toBeUndefined();

    expect(checkBusyPorts).toHaveBeenCalledTimes(3);
    expect(onWaiting).toHaveBeenCalledTimes(2);
    expect(onWaiting).toHaveBeenNthCalledWith(1, busy, 0);
    expect(onWaiting).toHaveBeenNthCalledWith(2, busy, 5_000);
  });

  it('上限時間を超えても空かなければ、使っているポート・PID・コマンドが分かるメッセージで例外を投げる', async () => {
    const clock = createFakeClock();
    const busy = [{ label: 'Emulator firestore', port: 8180, listeners: [{ pid: 123, command: 'node test.js' }] }];
    const checkBusyPorts = jest.fn().mockResolvedValue(busy);
    const formatBusyPorts = jest.fn().mockReturnValue('  Emulator firestore (8180):\n    PID 123: node test.js');

    await expect(
      waitForPortsFree({
        ports: PORTS,
        checkBusyPorts,
        formatBusyPorts,
        now: clock.now,
        delayFn: clock.delayFn,
        pollIntervalMs: 5_000,
        timeoutMs: 10_000,
      })
    ).rejects.toThrow(/PID 123: node test\.js/);

    expect(formatBusyPorts).toHaveBeenCalledWith(busy);
  });

  it('既定の上限時間は30分、間隔は数秒おきにしている', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(30 * 60 * 1000);
    expect(DEFAULT_POLL_INTERVAL_MS).toBeGreaterThan(0);
    expect(DEFAULT_POLL_INTERVAL_MS).toBeLessThanOrEqual(10_000);
  });
});
