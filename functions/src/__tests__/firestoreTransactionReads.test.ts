/**
 * waitForReads の恒久的な回帰テスト(Emulator不要・制御Promiseのみ)。
 * P-159・P-177・P-178: トランザクション内の並行読み取りでPromise.allを使うと、
 * 1件の失敗時に残りの読み取りの完了を待たずに例外が伝わってしまう(早期エラー伝播)。
 * これを直すwaitForReadsの挙動を、Promise.allへの差し戻しが検出できる形で固定する。
 */
import { waitForReads } from '../firestoreTransactionReads';

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('waitForReads', () => {
  test('1件が失敗しても、兄弟の読み取りが解決するまで結果が確定しない', async () => {
    const failing = deferred<never>();
    const sibling = deferred<string>();
    let siblingSettled = false;
    sibling.promise.then(
      () => { siblingSettled = true; },
      () => { siblingSettled = true; },
    );

    let settled = false;
    const result = waitForReads([failing.promise, sibling.promise] as const);
    result.then(
      () => { settled = true; },
      () => { settled = true; },
    );

    const injectedError = new Error('simulated read failure');
    failing.reject(injectedError);
    await delay(20);
    // 兄弟(sibling)がまだ未解決のうちは、waitForReadsの結果も確定していないこと。
    expect(siblingSettled).toBe(false);
    expect(settled).toBe(false);

    sibling.resolve('ok');
    await delay(20);
    expect(siblingSettled).toBe(true);
    expect(settled).toBe(true);
    // 最終的に伝わる例外は、注入した元の例外と参照一致(種類・メッセージを変えない)。
    await expect(result).rejects.toBe(injectedError);
  });

  test('最終的に伝わる例外は元の例外と参照一致する', async () => {
    const injectedError = new Error('boom');
    const reads = [Promise.reject(injectedError), Promise.resolve('sibling-value')] as const;
    await expect(waitForReads(reads)).rejects.toBe(injectedError);
  });

  test('全件成功時はPromise.allと同じ順序の配列を返す', async () => {
    const reads = [
      Promise.resolve(1),
      Promise.resolve('two'),
      Promise.resolve(true),
    ] as const;
    const result = await waitForReads(reads);
    expect(result).toEqual([1, 'two', true]);
  });
});
