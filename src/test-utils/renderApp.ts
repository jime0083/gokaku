import { act, renderRouter, type RenderRouterOptions } from 'expo-router/testing-library';

/**
 * 3-E2E-6a(problem P-194・P-188・P-189・P-192): 画面テストを「本物のつなぎ方」で書くための
 * 共通の土台(CLAUDE.md「テストの分担」2026-11-29 決定)。
 *
 * ## 何が「本物」か
 * `renderApp()` は `renderRouter('src/app', { initialUrl })` を呼ぶ。これは src/app/ 配下の
 * 実際のファイルベースルーティングをそのまま描画するため、src/app/_layout.tsx の RootLayout
 * (AccountActionBoundary → SubscriptionBoundary → Stack)を必ず通る。起動時の判定
 * (SubscriptionBoundary の check())・ログイン状態の通知(subscribeSubscriptionAuth)を
 * 「何もしない作り物」に置き換えてはならない。expo-router の Stack は既定で前の画面を
 * アンマウントしないため、画面をまたいだ入力・自動入力は前の画面が裏に残った状態で確かめられる
 * (src/app/onboarding/__tests__/targetHoursAutoFill.test.tsx を参照)。
 *
 * ## 使い方(テストファイル側で必ず自分で用意すること)
 * jest.mock() は呼び出したファイルの中だけで効く(hoisting はファイル単位)ため、
 * このファイルの中で代わりに jest.mock を呼ぶことはできない。このファイルを import する
 * テストファイルは、以下を自分で行う
 * (src/app/onboarding/__tests__/register.test.tsx・
 *  src/app/onboarding/__tests__/registrationIntegration.test.tsx が実例):
 *
 * 1. 到達する画面に応じて、次のモジュールを jest.mock する:
 *    - '@/config/firebase'(getCurrentUid を含む。jest.setup.ts の @react-native-firebase/auth の
 *      既定モックは getAuth().currentUser が常に null の固定値のため、ログインの切り替えを
 *      表すには、このモジュール自体を差し替えて getCurrentUid の戻り値を変えられるようにする必要がある)
 *    - '@/features/billing/subscriptionRepository'(loadSubscriptionSession・subscribeSubscriptionAuth)
 *    - '@/features/billing/recoverPendingPurchases'
 *    - '@/features/account/accountActionService'({ virtual: true }。何も保留していない既定値を返す)
 *    - スタディ計測のネイティブモジュール(例:
 *      '../../../../modules/study-sync/src/StudySyncModule'。相対パスはテストファイルの位置から)
 *    - 到達先の画面が必要とする依存(例: ホーム画面なら '@/features/home/homeDataRepository'、
 *      X連携画面なら '@/features/xLink/xLinkApi'・'@/features/xLink/openXAuthorization'・
 *      '@/features/xLink/relinkIntentStorage'・'@expo/vector-icons')
 * 2. beforeEach で、authListeners(Set)を使って subscribeSubscriptionAuth の mock 実装を
 *    `registerAuthListener(authListeners)` に差し替える
 * 3. `createAuthUidSwitcher(authListeners, (uid) => jest.mocked(getCurrentUid).mockReturnValue(uid))`
 *    で switchAuthUid を作り、signInWithApple 等の mock 実装の中で switchAuthUid(uid) を呼ぶことで、
 *    「Firebase Auth の現在のユーザーが変わり、それが onAuthStateChanged で伝わる」の2段を1つで模す
 * 4. `renderApp(url)` で画面を描画する(renderRouter の呼び出しを act で包む。await せずに
 *    renderRouter を直接呼ぶと、初期レンダリングの act() スコープが二重に開いた状態になり、
 *    以降の setState がコミットされなくなる。詳しくは targetHoursAutoFill.test.tsx 冒頭のコメントを参照)
 *
 * ## renderApp() の戻り値を直接 await・return してはいけない(重要な落とし穴)
 * `renderRouter()` の戻り値(getPathname 等を持つ Result)は、@testing-library/react-native 14 の
 * render() が返す thenable(then を持つ、Promise のように await できる値)に getPathname 等を
 * Object.assign で追加したものである。この値自体を async 関数の `return` 文でそのまま返す・
 * 別の `await` に渡すと、JavaScript の仕様(thenable の自動展開)により、Object.assign で
 * 追加した getPathname 等のプロパティが失われた「展開後の値」に化けてしまう(実機では気づかず、
 * `result.getPathname is not a function` のような実行時エラーになる)。
 * そのため `renderApp()` は Result を `{ result }` という普通のオブジェクト(thenable ではない)に
 * 包んで返す。呼び出し側は必ず `const { result } = await renderApp(url);` のように分解して使う
 * (`const result = await renderApp(url)` のように直接受け取ってはいけない)
 */

/** renderRouter('src/app', ...) の戻り値の型(expo-router/testing-library は型を export していない) */
export type RenderAppResult = ReturnType<typeof renderRouter>;

/** subscribeSubscriptionAuth(等)が通知する uid のリスナーの集合 */
export type AuthUidListeners = Set<(uid: string | null) => void>;

/**
 * src/app/ 配下の実際のルーティング(RootLayout・AccountActionBoundary・SubscriptionBoundary を含む)を
 * 描画する。renderRouter の呼び出し自体を act で包むことで、初期レンダリングの act() スコープを
 * 確実に閉じてから操作を始められるようにする。
 *
 * 戻り値は `{ result }`(普通のオブジェクト)。Result 自体が thenable のため、これを直接
 * `return result` すると JavaScript が thenable を自動展開し、getPathname 等のプロパティが
 * 失われる(上のコメント参照)。必ず `const { result } = await renderApp(url);` で受け取ること
 */
export async function renderApp(
  initialUrl: string,
  options: RenderRouterOptions = {},
): Promise<{ result: RenderAppResult }> {
  let result!: RenderAppResult;
  await act(async () => {
    result = renderRouter('src/app', { initialUrl, ...options });
  });
  return { result };
}

/**
 * subscribeSubscriptionAuth の mock 実装。authListeners に登録・解除するだけの、本物の
 * onAuthStateChanged の購読と同じ形(register.test.tsx・SubscriptionBoundary.test.tsx と同じ仕組み)。
 * 使い方: `jest.mocked(subscribeSubscriptionAuth).mockImplementation(registerAuthListener(authListeners))`
 */
export function registerAuthListener(
  authListeners: AuthUidListeners,
): (listener: (uid: string | null) => void) => () => void {
  return (listener) => {
    authListeners.add(listener);
    return () => { authListeners.delete(listener); };
  };
}

/**
 * uid を切り替え、authListeners(subscribeSubscriptionAuth)にも通知する関数を作る。
 * 本物の signInWithApple は Firebase Auth の現在のユーザーを変え、それが
 * onAuthStateChanged(subscribeSubscriptionAuth)で SubscriptionBoundary に伝わる。
 * ここではその2段を1つの関数(switchAuthUid)で模す
 */
export function createAuthUidSwitcher(
  authListeners: AuthUidListeners,
  setCurrentUid: (uid: string | null) => void,
): (uid: string | null) => void {
  return (uid) => {
    setCurrentUid(uid);
    for (const listener of authListeners) listener(uid);
  };
}
