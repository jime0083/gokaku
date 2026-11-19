#!/usr/bin/env node
/**
 * `npm run test:swift` の後片付け(problem P-183)。
 *
 * native-tests/gokaku-shared-tests の StudySyncQueueTests は CFPreferences に
 * テスト専用の一時識別子(`gokaku-shared-tests.StudySyncQueue.<UUID>`)で書き込む。
 * テスト自身の tearDown で値を nil にして同期しても、macOS の cfprefsd は
 * `swift test` プロセスが終了した後も非同期にディスクへ書き戻すため、
 * ~/Library/Preferences に中身が空(42バイト)の
 * `gokaku-shared-tests.*.plist` が実行ごとに残ってしまう(手元の検証では、
 * プロセス終了から最大で数十秒後に書き戻しが起きることを確認した)。
 *
 * このスクリプトは、その書き戻しを待ちながら ~/Library/Preferences 直下の
 * `gokaku-shared-tests.` で始まり `.plist` で終わるファイルだけを数回に分けて
 * 削除する。削除対象をファイル名の前方一致・後方一致だけで絞っているため、
 * 本番の識別子(group.com.jime0083.gokakuwatch)や無関係なファイルには触れない。
 * 削除に失敗しても警告を出すだけで、このプロセスの終了コードは常に 0 にする
 * (npm スクリプト側で `swift test` の終了コードを別途保持して使うため、
 * この後片付けの成否がテスト結果の終了コードに影響してはならない)。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const PREFERENCES_DIR = path.join(os.homedir(), 'Library', 'Preferences');
const TARGET_PREFIX = 'gokaku-shared-tests.';
const TARGET_SUFFIX = '.plist';

// cfprefsd の書き戻しのタイミングは実行ごとに揺れる(手元の検証では、1回目の
// 削除直後は何も無く、その後 5〜25 秒ほど経ってから書き戻されるケースがあった)。
// 一度の待ちでは取り切れないことがあるため、短い間隔で何度か削除を試みる
// (5秒間隔 x 6回 = 合計30秒。3回連続で検証し、残存0件を確認済み)
const RETRY_COUNT = 6;
const RETRY_INTERVAL_MS = 5_000;

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isTargetFileName(name) {
  return name.startsWith(TARGET_PREFIX) && name.endsWith(TARGET_SUFFIX);
}

/** ~/Library/Preferences 直下の対象ファイルだけを削除し、削除したファイル名を返す */
function removeMatchingFiles() {
  let entries;
  try {
    entries = fs.readdirSync(PREFERENCES_DIR, { withFileTypes: true });
  } catch (err) {
    console.warn(
      `[cleanup-swift-test-prefs] ${PREFERENCES_DIR} を読めませんでした(後片付けをスキップします): ${err.message}`
    );
    return [];
  }

  const removed = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isTargetFileName(entry.name)) {
      continue;
    }
    const fullPath = path.join(PREFERENCES_DIR, entry.name);
    try {
      fs.unlinkSync(fullPath);
      removed.push(entry.name);
    } catch (err) {
      console.warn(`[cleanup-swift-test-prefs] ${entry.name} を削除できませんでした: ${err.message}`);
    }
  }
  return removed;
}

async function main() {
  let totalRemoved = 0;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt += 1) {
    await sleep(RETRY_INTERVAL_MS);
    const removed = removeMatchingFiles();
    totalRemoved += removed.length;
  }
  console.log(
    `[cleanup-swift-test-prefs] gokaku-shared-tests.*.plist を ${totalRemoved} 件削除しました(${PREFERENCES_DIR})`
  );
}

main().catch((err) => {
  // 後片付けの失敗が npm run test:swift の終了コードに影響してはならない(P-183 完了条件3)
  console.warn(`[cleanup-swift-test-prefs] 後片付け中にエラーが発生しました: ${err.message}`);
});
