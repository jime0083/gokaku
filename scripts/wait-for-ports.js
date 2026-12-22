#!/usr/bin/env node
/**
 * Emulator(と Metro)のポートが空くまで待つ(タスク 9-T2・problem P-182・P-190)。
 *
 * - `npm run test:functions`・`test:rules`・`test:e2e-login` の前に付ける(`node scripts/wait-for-ports.js`)。
 *   対象は Firebase Emulator のポート(scripts/e2e-env.js の listEmulatorPorts。8180・5101・9199・4100・4410・4510・9250)
 * - `npm run e2e`(scripts/e2e.js)は Metro(8181)も必要なので、e2e.js がこのスクリプトの
 *   waitUntilPortsFree を直接呼ぶ(package.json 側には付けない)
 * - 数秒おき(DEFAULT_POLL_INTERVAL_MS)に lsof で確かめ、上限時間(DEFAULT_TIMEOUT_MS。30分)を超えても
 *   空かなければ、どのポートを何が(PID・コマンド)使っているかが分かるメッセージで例外を投げて止まる
 * - 待っている間は何を待っているか(経過時間・使っているプロセス)を表示する
 * - ポートの確認(checkBusyPorts)・待つ処理(delayFn)・時刻(now)は引数で差し替えられるようにしてあり、
 *   waitForPortsFree 単体はこれらを注入してテストする(lsof・実時間を使わない)
 */

'use strict';

const env = require('./e2e-env');

/** 上限時間(30分)。これを超えてもポートが空かなければ諦めて止まる */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
/** 確かめる間隔(数秒おき) */
const DEFAULT_POLL_INTERVAL_MS = 5_000;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * ports が空くまで待つ。
 *
 * - checkBusyPorts(ports): 使われているポートの一覧(env.findBusyPorts と同じ形。空なら空配列)を返す
 *   (async でも同期でもよい)
 * - onWaiting(busyPorts, elapsedMs): まだ使われているときに呼ぶ(表示用。既定は何もしない)
 * - formatBusyPorts(busyPorts): 上限時間を超えたときのメッセージに使う整形(既定は env.formatBusyPorts)
 * - now()・delayFn(ms): 時刻・待つ処理(テストで実時間を使わずに進められるよう差し替え可能にしてある)
 *
 * 空いていれば何も待たずに返る。上限時間(timeoutMs)を超えてもまだ使われていれば Error を投げる
 */
async function waitForPortsFree({
  ports,
  checkBusyPorts,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  onWaiting = () => {},
  formatBusyPorts = env.formatBusyPorts,
  delayFn = delay,
  now = Date.now,
}) {
  const startedAt = now();
  const deadline = startedAt + timeoutMs;
  for (;;) {
    const busy = await checkBusyPorts(ports);
    if (busy.length === 0) {
      return;
    }
    const elapsedMs = now() - startedAt;
    if (now() >= deadline) {
      throw new Error(
        `ポートが ${Math.round(timeoutMs / 60_000)} 分待っても空きませんでした。使っているプロセスを確かめて止めてください:\n` +
          formatBusyPorts(busy)
      );
    }
    onWaiting(busy, elapsedMs);
    await delayFn(pollIntervalMs);
  }
}

/** 実際の lsof(env.findBusyPorts)で確かめ、待っている間は進捗を表示する(CLI・scripts/e2e.js 共通) */
function waitUntilPortsFree(ports, overrides = {}) {
  return waitForPortsFree({
    ports,
    checkBusyPorts: (targetPorts) => env.findBusyPorts(targetPorts),
    onWaiting: (busy, elapsedMs) => {
      console.log(
        `ポートが空くのを待っています(経過 ${Math.round(elapsedMs / 1000)} 秒):\n${env.formatBusyPorts(busy)}`
      );
    },
    ...overrides,
  });
}

async function main() {
  await waitUntilPortsFree(env.listEmulatorPorts());
  console.log('ポートが空いていることを確認しました');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_POLL_INTERVAL_MS,
  waitForPortsFree,
  waitUntilPortsFree,
};
