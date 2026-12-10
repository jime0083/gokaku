/**
 * @jest-environment node
 */
/**
 * 「勉強中？」確認の間隔(3-14)が、アプリ(shared/studyCheck.ts の STUDY_CHECK_INTERVAL_MS)と
 * ロック画面から始めたときの通知予約(targets/_shared/StudySyncCore.swift の
 * StudySyncCheckNotification.productionIntervalSeconds)でそろっていることを確かめる。
 *
 * Swift は Jest から直接実行できないため、ソースをテキストとして読み、
 * `productionIntervalSeconds: TimeInterval = <数値> * <数値>` の宣言を正規表現で取り出して、
 * STUDY_CHECK_INTERVAL_MS(ミリ秒)と一致するかを比較する(tests/lint/releaseRouteInventory.test.ts と
 * 同じ「ソースを読んで実際の値を突き合わせる」方式)。この突き合わせがないと、shared 側だけ間隔を
 * 変えて Swift 側を変え忘れても、どちらのテストも単独では気づけない
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { STUDY_CHECK_INTERVAL_MS } from '@shared/studyCheck';

it('StudySyncCore.swift の productionIntervalSeconds(秒)が shared の STUDY_CHECK_INTERVAL_MS(ミリ秒)と一致する', () => {
  const swiftPath = resolve(__dirname, '../../targets/_shared/StudySyncCore.swift');
  const source = readFileSync(swiftPath, 'utf8');
  const match = source.match(
    /static let productionIntervalSeconds: TimeInterval = (\d+) \* (\d+)/,
  );
  if (!match) {
    throw new Error(
      'StudySyncCore.swift に static let productionIntervalSeconds: TimeInterval = <数値> * <数値> の形の宣言が見つからない',
    );
  }
  const [, factorA, factorB] = match;
  const productionIntervalSeconds = Number(factorA) * Number(factorB);
  expect(productionIntervalSeconds * 1000).toBe(STUDY_CHECK_INTERVAL_MS);
});
