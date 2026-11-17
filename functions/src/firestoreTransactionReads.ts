/**
 * Admin transaction内で複数の読み取りを並行実行する際、1件の失敗で
 * 残りの読み取りの完了を待たずに例外を外へ伝えないための共通ヘルパー。
 * 同じ例外を保持し、開始済みの読み取りがすべて終わるのを待ってから伝える
 * (historyReader.ts の既存のwaitForReadsと同じ形。P-159/P-177/P-178)。
 */
export function waitForReads<T extends readonly unknown[]>(reads: T): Promise<{
  -readonly [K in keyof T]: Awaited<T[K]>;
}> {
  return Promise.all(reads).catch(async (error: unknown) => {
    await Promise.allSettled(reads);
    throw error;
  });
}
