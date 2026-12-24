/**
 * @jest-environment node
 */
/**
 * 1回の計測の16時間の上限(STUDY_TIME_LIMIT_MS。10-1d。requirements 12, problem P-027)で、
 * 自動停止を知らせるローカル通知の予約間隔が、アプリ(shared/studyCheck.ts の STUDY_TIME_LIMIT_MS)と
 * ロック画面・ControlWidget から始めたときの通知予約(targets/_shared/StudySyncCore.swift の
 * StudySyncTimeLimitNotification.timeLimitIntervalSeconds)でそろっていることを確かめる。
 * tests/lint/studyCheckIntervalCrosscheck.test.ts と同じ「ソースを読んで実際の値を突き合わせる」方式
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { STUDY_TIME_LIMIT_MS } from '@shared/studyCheck';

it('StudySyncCore.swift の timeLimitIntervalSeconds(秒)が shared の STUDY_TIME_LIMIT_MS(ミリ秒)と一致する', () => {
  const swiftPath = resolve(__dirname, '../../targets/_shared/StudySyncCore.swift');
  const source = readFileSync(swiftPath, 'utf8');
  const match = source.match(
    /static let timeLimitIntervalSeconds: TimeInterval = (\d+) \* (\d+) \* (\d+)/,
  );
  if (!match) {
    throw new Error(
      'StudySyncCore.swift に static let timeLimitIntervalSeconds: TimeInterval = <数値> * <数値> * <数値> の形の宣言が見つからない',
    );
  }
  const [, factorA, factorB, factorC] = match;
  const timeLimitIntervalSeconds = Number(factorA) * Number(factorB) * Number(factorC);
  expect(timeLimitIntervalSeconds * 1000).toBe(STUDY_TIME_LIMIT_MS);
});
