/**
 * 「OK、登録する」の流れで使う、users/{uid} の初回作成(3-5c-2a。requirements 4-1
 * 「ログイン後のデータの作成とデバイストークン」)。Sign in with Apple の後・目標の保存(saveGoal)の前に呼ぶ。
 *
 * 作成そのものはサーバー(Cloud Functions の ensureUserAccount Callable)が行う(2026-11-23 作り直し。
 * problem P-184: アプリから直接 users/{uid} を作れるルールだと、削除済みの uid でも発行済みの
 * ID トークンの有効期限内であれば文書を作り直せてしまうため)。サーバーは本人の uid について
 * Firebase Auth のアカウントが存在する(削除されていない)ことを確かめてから、文書がなければ作る
 * (既にあれば何もしない。項目は createdAt のみ)。
 *
 * この関数自身は Callable の呼び出しを deps に委ねる(本番の依存は ensureUserDocumentDeps.ts。
 * @react-native-firebase/functions で満たす)。既存の依存注入の流儀(ensureUserDocumentDeps.ts のような
 * 本番用アダプタを分け、このファイル自身は @react-native-firebase/* や `@/` の alias import を持たない)を保つ
 */
export type EnsureUserAccountStatus = 'created' | 'existing';

export type EnsureUserAccountResult = {
  status: EnsureUserAccountStatus;
};

export type EnsureUserDocumentDeps = {
  /** ensureUserAccount(Callable)を呼ぶ。失敗はそのまま例外として伝える(呼び出し元が通常の失敗として扱う) */
  callEnsureUserAccount: () => Promise<EnsureUserAccountResult>;
};

/**
 * users/{uid} が無ければサーバーが作る(あれば何もしない)。uid はサーバーが ID トークンから決めるため、
 * この関数はクライアントから uid を渡さない(なりすましの防止)
 */
export async function ensureUserDocument(deps: EnsureUserDocumentDeps): Promise<EnsureUserAccountResult> {
  return deps.callEnsureUserAccount();
}
