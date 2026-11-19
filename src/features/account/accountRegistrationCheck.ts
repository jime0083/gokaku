/**
 * ログインした Apple アカウント(uid)に登録済みの目標があるか調べる(3-5b-1。requirements 4-1)。
 * users/{uid}.activeGoalId が設定されているかどうかで判定する(saveGoal.ts の
 * ActiveGoalAlreadyExistsError 判定と同じ基準)。
 *
 * saveGoal.ts と同じ理由(Emulator(tests/rules)で実際のセキュリティルールに対して実行するため)で、
 * Firestore への依存は呼び出し側から注入する(CheckAccountRegistrationDeps)。
 * 本番の依存は accountRegistrationCheckDeps.ts(@react-native-firebase/firestore)で満たす。
 * このファイル自身は @react-native-firebase/* や `@/` の alias import を一切持たない
 * (jest.rules.config.js には `@/` の alias 解決がないため)。
 *
 * この関数は呼び出し側が渡した uid の users/{uid} だけを読む。本人以外は Firestore のルールで
 * 読めない(tests/rules/users.rules.test.ts の「他人はユーザードキュメントを読めない」で確認済み)。
 * 読み取りに失敗した場合(通信エラー・ルール拒否等)は「見つからない」と取り違えないよう、
 * AccountRegistrationCheckFailedError を投げて呼び出し側(3-5b-2)に区別させる
 */
export type AccountRegistrationStatus = 'registered' | 'not-registered';

/** 登録状況を確認できなかった(通信エラー・予期しない拒否等) */
export class AccountRegistrationCheckFailedError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('アカウントの登録状況を確認できませんでした');
    this.name = 'AccountRegistrationCheckFailedError';
    this.cause = cause;
  }
}

export type CheckAccountRegistrationDeps = {
  /** 本人の users/{uid}.activeGoalId を読む(ドキュメントが無い・値が無ければ null) */
  readActiveGoalId: (uid: string) => Promise<string | null>;
};

export async function checkAccountRegistration(
  deps: CheckAccountRegistrationDeps,
  uid: string,
): Promise<AccountRegistrationStatus> {
  if (typeof uid !== 'string' || uid.length === 0) {
    throw new AccountRegistrationCheckFailedError();
  }

  try {
    const activeGoalId = await deps.readActiveGoalId(uid);
    return activeGoalId !== null ? 'registered' : 'not-registered';
  } catch (error) {
    throw new AccountRegistrationCheckFailedError(error);
  }
}
