import { MAX_SANDBOX_TEST_EXTENSION_UIDS, parseSandboxTestUids } from '../applePurchase/config';

/**
 * 9-P1: requirements 11「テスト用アカウントの購入の扱い」。
 * SANDBOX_TEST_EXTENSION_UIDS(カンマ区切りの文字列)の解析のテスト。
 * Firestore を使わない純粋な関数のため、Firebase Emulator は不要(直接 jest で実行できる)。
 */

describe('parseSandboxTestUids', () => {
  it('空文字列は空集合になる', () => {
    expect(parseSandboxTestUids('')).toEqual(new Set());
  });

  it('空白だけの要素・空の要素を捨てる', () => {
    const result = parseSandboxTestUids('  , uidA ,,  , uidB  ,');
    expect(result).toEqual(new Set(['uidA', 'uidB']));
  });

  it('重複は1つにまとめる', () => {
    const result = parseSandboxTestUids('uidA,uidA,uidB,uidA');
    expect(result).toEqual(new Set(['uidA', 'uidB']));
  });

  it('形の悪い値(パス区切りを含む)を捨てる', () => {
    const result = parseSandboxTestUids('uidA,uid/B,uidC');
    expect(result).toEqual(new Set(['uidA', 'uidC']));
  });

  it('形の悪い値("."・".."そのもの)を捨てる', () => {
    const result = parseSandboxTestUids('uidA,.,..,uidC');
    expect(result).toEqual(new Set(['uidA', 'uidC']));
  });

  it('形の悪い値(前後が"__"の予約語の形)を捨てる', () => {
    const result = parseSandboxTestUids('uidA,__proto__,uidC');
    expect(result).toEqual(new Set(['uidA', 'uidC']));
  });

  it('形の悪い値(制御文字を含む)を捨てる', () => {
    const result = parseSandboxTestUids('uidA,uid\u0000B,uidC');
    expect(result).toEqual(new Set(['uidA', 'uidC']));
  });

  it('形の悪い値(128文字を超える)を捨てる', () => {
    const tooLong = 'a'.repeat(129);
    const result = parseSandboxTestUids(`uidA,${tooLong},uidC`);
    expect(result).toEqual(new Set(['uidA', 'uidC']));
  });

  it('128文字ちょうどは捨てない', () => {
    const exactly128 = 'a'.repeat(128);
    const result = parseSandboxTestUids(exactly128);
    expect(result).toEqual(new Set([exactly128]));
  });

  it('件数の上限を超えた分は捨てる(先に現れた有効な値を優先する)', () => {
    const uids = Array.from({ length: MAX_SANDBOX_TEST_EXTENSION_UIDS + 5 }, (_, i) => `uid${i}`);
    const result = parseSandboxTestUids(uids.join(','));
    expect(result.size).toBe(MAX_SANDBOX_TEST_EXTENSION_UIDS);
    for (let i = 0; i < MAX_SANDBOX_TEST_EXTENSION_UIDS; i++) {
      expect(result.has(`uid${i}`)).toBe(true);
    }
    for (let i = MAX_SANDBOX_TEST_EXTENSION_UIDS; i < uids.length; i++) {
      expect(result.has(`uid${i}`)).toBe(false);
    }
  });

  it('上限ちょうどの件数は全部残る', () => {
    const uids = Array.from({ length: MAX_SANDBOX_TEST_EXTENSION_UIDS }, (_, i) => `uid${i}`);
    const result = parseSandboxTestUids(uids.join(','));
    expect(result.size).toBe(MAX_SANDBOX_TEST_EXTENSION_UIDS);
  });

  it('上限を超えた後ろにある重複値は、上限超過のカウントに影響しない', () => {
    const uids = Array.from({ length: MAX_SANDBOX_TEST_EXTENSION_UIDS }, (_, i) => `uid${i}`);
    // 上限ちょうどの件数 + 既出の重複を混ぜても、新規の有効な値は増えない
    const raw = [...uids, 'uid0', 'uid1'].join(',');
    const result = parseSandboxTestUids(raw);
    expect(result.size).toBe(MAX_SANDBOX_TEST_EXTENSION_UIDS);
  });
});
