import AsyncStorage from '@react-native-async-storage/async-storage';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import { AccountLinkFailedError, linkPendingCredential, verifyAccountLinkSafety } from '@/features/account/accountLink';
import { getCurrentUid } from '@/config/firebase';
import {
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '@/features/account/appleSignIn';
import { ensureUserDocument } from '@/features/account/ensureUserDocument';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import {
  GoogleSignInCancelledError,
  GoogleSignInFailedError,
  GoogleSignInNetworkError,
  signInWithGoogle,
} from '@/features/account/googleSignIn';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { clearOnboardingDraft, ONBOARDING_DRAFT_STORAGE_KEY } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';
import type { GoalReplacementDraft } from '@/features/onboarding/replacementStorage';

import { createGoalFirestoreDeps } from '../goalFirestoreDeps';
import { ReplacementMeasuringError, submitGoalReplacement } from '../goalReplacementFlow';
import {
  REGISTER_COMMUNICATION_ERROR,
  REGISTER_DATE_ERROR,
  REGISTER_OTHER_ERROR,
  RegisterGoalError,
  confirmAccountLinkAndRegister,
  keepExistingGoal,
  registerGoal,
  replaceGoalOnConflict,
} from '../registerGoalFlow';
import { ActiveGoalAlreadyExistsError, GoalRejectedByServerError, saveGoal } from '../saveGoal';

jest.mock('@/config/firebase', () => ({ getCurrentUid: jest.fn() }));
jest.mock('@/features/account/accountLink', () => ({
  ...jest.requireActual('@/features/account/accountLink'),
  verifyAccountLinkSafety: jest.fn(),
  linkPendingCredential: jest.fn(),
}));
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/googleSignIn', () => ({
  ...jest.requireActual('@/features/account/googleSignIn'),
  signInWithGoogle: jest.fn(),
}));
jest.mock('@/features/account/ensureUserDocument', () => ({ ensureUserDocument: jest.fn() }));
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));
jest.mock('@/features/onboarding/storage', () => ({
  ...jest.requireActual('@/features/onboarding/storage'),
  clearOnboardingDraft: jest.fn(),
}));
jest.mock('../goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('../goalReplacementFlow', () => {
  const actual = jest.requireActual('../goalReplacementFlow');
  return { ...actual, submitGoalReplacement: jest.fn() };
});
jest.mock('../saveGoal', () => {
  const actual = jest.requireActual('../saveGoal');
  return { ...actual, saveGoal: jest.fn() };
});
jest.mock('../../../../modules/study-sync/src/StudySyncModule');

const UID = 'new-user';
const NOW = Date.parse('2027-01-01T10:00:00+09:00');
const draft = { ...INITIAL_ONBOARDING_DRAFT, type: 'exam' as const, university: '合格大学', targetDeviationText: '60.0', currentDeviationText: '50.0', subjectCount: 3, targetHoursText: '100', examDate: '2027-02-01' as const, minDailyMinutes: 60, goalDailyMinutes: 120 };
const fakeFirestoreDeps = { kind: 'fake-firestore-deps' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCurrentUid).mockReturnValue(null);
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({ callEnsureUserAccount: jest.fn() });
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeFirestoreDeps as never);
  jest.mocked(ensureUserDocument).mockResolvedValue({ status: 'created' });
  jest.mocked(saveGoal).mockResolvedValue({ goalId: 'goal-1', goal: {} as never });
  jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);
  jest.mocked(verifyAccountLinkSafety).mockResolvedValue(undefined);
  jest.mocked(linkPendingCredential).mockResolvedValue(undefined);
});

afterEach(async () => {
  await AsyncStorage.clear();
});

describe('registerGoal(3-5c-2。requirements 4-1・4-5)', () => {
  it('未ログインなら Sign in with Apple → users作成 → 保存 → デバイストークンの順に呼ぶ', async () => {
    // 本物の signInWithApple は Firebase Auth の現在のユーザーを切り替える(getCurrentUid が
    // 以後このUIDを返す)。3-7 の消去の guard がこれを前提にするため、ここでも模す
    jest.mocked(signInWithApple).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: null };
    });

    await registerGoal(draft, NOW, 'apple');

    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect(ensureUserDocument).toHaveBeenCalledTimes(1);
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: UID, draft, now: NOW },
    );
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  });

  it('未ログインなら Sign in with Google → users作成 → 保存 → デバイストークンの順に呼ぶ(method=google)', async () => {
    jest.mocked(signInWithGoogle).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: null };
    });

    await registerGoal(draft, NOW, 'google');

    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(signInWithApple).not.toHaveBeenCalled();
    expect(ensureUserDocument).toHaveBeenCalledTimes(1);
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: UID, draft, now: NOW },
    );
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  });

  it('すでにログイン中(getCurrentUid がある)なら Sign in with Apple を飛ばす(保存の失敗の後のやり直し)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);

    await registerGoal(draft, NOW, 'apple');

    expect(signInWithApple).not.toHaveBeenCalled();
    expect(signInWithGoogle).not.toHaveBeenCalled();
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: UID, draft, now: NOW },
    );
  });

  it('Apple のキャンセルはそのまま投げる(画面側が無表示にする)', async () => {
    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toBeInstanceOf(AppleSignInCancelledError);
    expect(ensureUserDocument).not.toHaveBeenCalled();
  });

  it('Google のキャンセルはそのまま投げる(画面側が無表示にする)', async () => {
    jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInCancelledError());

    await expect(registerGoal(draft, NOW, 'google')).rejects.toBeInstanceOf(GoogleSignInCancelledError);
    expect(ensureUserDocument).not.toHaveBeenCalled();
  });

  it('Apple の失敗はそのまま投げる(message は requirements 4-1 の文言)', async () => {
    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInFailedError(new Error('native')));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: AppleSignInFailedError,
      message: 'ログインできませんでした。時間をおいてもう一度お試しください',
    });
  });

  it('Google の失敗はそのまま投げる(message は requirements 4-1 の文言)', async () => {
    jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInFailedError(new Error('native')));

    await expect(registerGoal(draft, NOW, 'google')).rejects.toMatchObject({
      constructor: GoogleSignInFailedError,
      message: 'ログインできませんでした。時間をおいてもう一度お試しください',
    });
  });

  it('Apple の通信不可はそのまま投げる(message は requirements 4-1 の文言)', async () => {
    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInNetworkError(new Error('offline')));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: AppleSignInNetworkError,
      message: '通信できませんでした。電波の良い場所で再度お試しください',
    });
  });

  it('Google の通信不可はそのまま投げる(message は requirements 4-1 の文言)', async () => {
    jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInNetworkError(new Error('offline')));

    await expect(registerGoal(draft, NOW, 'google')).rejects.toMatchObject({
      constructor: GoogleSignInNetworkError,
      message: '通信できませんでした。電波の良い場所で再度お試しください',
    });
  });

  it.each(['unavailable', 'deadline-exceeded'])(
    'users作成(ensureUserDocument)の失敗(Functions の HttpsError。code=%s。通信できなかった)は通信できないの文言にする',
    async (code) => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      // @react-native-firebase/functions の HttpsError.code は接頭辞なし(node_modules/@react-native-firebase/
      // functions/ios/RNFBFunctions/RNFBFunctionsCallHandler.swift の mapFunctionsErrorCode で確認)
      jest.mocked(ensureUserDocument).mockRejectedValue(Object.assign(new Error('offline'), { code }));

      await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
        constructor: RegisterGoalError,
        message: REGISTER_COMMUNICATION_ERROR,
      });
      expect(saveGoal).not.toHaveBeenCalled();
    },
  );

  it('users作成(ensureUserDocument)の失敗(code=unknown。iOS機内モード等の非タイムアウトの通信断)は通信できないの文言にする', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    // ensureUserAccountCallable.ts の publicError は 'unknown' を返さないため、この呼び出しで
    // 'unknown' を受け取るのはクライアント側の通信の失敗だけ(firebase-ios-sdk の Functions.swift の
    // processedError はタイムアウト以外の NSURLErrorDomain をそのまま返し、RNFBFunctionsCallHandler.swift
    // の getErrorCodeName が domain 不一致で UNKNOWN にするため。registerGoalFlow.ts 冒頭コメント参照)
    jest.mocked(ensureUserDocument).mockRejectedValue(Object.assign(new Error('offline'), { code: 'unknown' }));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_COMMUNICATION_ERROR,
    });
    expect(saveGoal).not.toHaveBeenCalled();
  });

  it.each(['failed-precondition', 'resource-exhausted', 'unauthenticated', 'internal'])(
    'users作成(ensureUserDocument)の失敗(サーバーの業務上の拒否。code=%s)はそのほかの文言にする(電波では直らない)',
    async (code) => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      jest.mocked(ensureUserDocument).mockRejectedValue(Object.assign(new Error('rejected'), { code }));

      await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
        constructor: RegisterGoalError,
        message: REGISTER_OTHER_ERROR,
      });
      expect(saveGoal).not.toHaveBeenCalled();
    },
  );

  it('users作成(ensureUserDocument)の失敗(code を持たない想定外のエラー)はそのほかの文言にする', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(ensureUserDocument).mockRejectedValue(new Error('unexpected'));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_OTHER_ERROR,
    });
    expect(saveGoal).not.toHaveBeenCalled();
  });

  it('保存の失敗(GoalRejectedByServerError)は端末時計の文言にする', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(saveGoal).mockRejectedValue(new GoalRejectedByServerError(new Error('permission-denied')));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_DATE_ERROR,
    });
  });

  it('保存の失敗(既存の目標がある。ActiveGoalAlreadyExistsError)はラップせずそのまま投げる(画面側が確認を表示する。3-5c-3)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(saveGoal).mockRejectedValue(new ActiveGoalAlreadyExistsError('existing-goal'));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: ActiveGoalAlreadyExistsError,
      existingGoalId: 'existing-goal',
    });
  });

  it.each(['firestore/unavailable', 'firestore/deadline-exceeded'])(
    '保存の失敗(Firestore のトランザクション。code=%s。通信できなかった)は通信できないの文言にする',
    async (code) => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      // @react-native-firebase/firestore のエラーは `${namespace}/${code}` 形式(node_modules/
      // @react-native-firebase/firestore/ios/RNFBFirestore/RNFBFirestoreCommon.m の getCodeAndMessage で確認)
      jest.mocked(saveGoal).mockRejectedValue(Object.assign(new Error('offline'), { code }));

      await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
        constructor: RegisterGoalError,
        message: REGISTER_COMMUNICATION_ERROR,
      });
    },
  );

  it('保存の失敗(firestore/unknown)はそのほかの文言にする(ensureUserDocumentとは違いunknownを通信できないに含めない)', async () => {
    // saveGoal(Firestore)側は ensureUserDocument(Functions)側と違い、サーバーが 'unknown' を
    // 返さないことを確認できていないため、isCommunicationFailureCode に 'unknown' を含めない
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(saveGoal).mockRejectedValue(Object.assign(new Error('offline'), { code: 'firestore/unknown' }));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_OTHER_ERROR,
    });
  });

  it('保存の失敗(code を持たない想定外のエラー)はそのほかの文言にする', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(saveGoal).mockRejectedValue(new Error('unexpected'));

    await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_OTHER_ERROR,
    });
  });

  it('デバイストークンの発行(ensureDeviceToken)が失敗しても例外を外に出さない(ensureDeviceToken自身の仕様)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);

    await expect(registerGoal(draft, NOW, 'apple')).resolves.toBeUndefined();
  });

  describe('ログイン中のアカウント以外の端末の記録の消去(3-7。problem P-179・P-194)', () => {
    const FOREIGN_UID = 'other-account-on-device';
    const session = (uid?: string) => ({
      sessionId: 's', startAt: 1, stopAt: 2, checkEnabled: true, confirmations: [],
      ...(uid === undefined ? {} : { uid }),
    });

    it('Sign in with Apple(未ログイン)の後、保存の前に他アカウント・legacy の記録を消す', async () => {
      jest.mocked(signInWithApple).mockImplementation(async () => {
        jest.mocked(getCurrentUid).mockReturnValue(UID);
        return { uid: UID, email: null };
      });
      await AsyncStorage.setItem('timer:sessions:v1', JSON.stringify([
        session(FOREIGN_UID), session(), session(UID),
      ]));
      await AsyncStorage.setItem('deviceToken:meta:v1', JSON.stringify({ uid: FOREIGN_UID, expiresAt: 999 }));

      let storedDuringSave: unknown;
      jest.mocked(saveGoal).mockImplementation(async () => {
        storedDuringSave = JSON.parse((await AsyncStorage.getItem('timer:sessions:v1'))!);
        return { goalId: 'goal-1', goal: {} as never };
      });

      await registerGoal(draft, NOW, 'apple');

      expect(storedDuringSave).toEqual([session(UID)]);
      expect(await AsyncStorage.getItem('deviceToken:meta:v1')).toBeNull();
    });

    it('すでにログイン中でも、保存の前に他アカウント・legacy の記録を消す(やり直しも同じ)', async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      await AsyncStorage.setItem('timer:sessions:v1', JSON.stringify([session(FOREIGN_UID), session()]));

      await registerGoal(draft, NOW, 'apple');

      expect(await AsyncStorage.getItem('timer:sessions:v1')).toBeNull();
    });

    it('登録前の入力の一時保存(onboarding:draft:v1)は消さない', async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      await AsyncStorage.setItem(ONBOARDING_DRAFT_STORAGE_KEY, JSON.stringify(INITIAL_ONBOARDING_DRAFT));

      await registerGoal(draft, NOW, 'apple');

      expect(await AsyncStorage.getItem(ONBOARDING_DRAFT_STORAGE_KEY))
        .toBe(JSON.stringify(INITIAL_ONBOARDING_DRAFT));
    });

    it('消去に失敗したら、そのほかの文言で保存を進めない', async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      jest.spyOn(AsyncStorage, 'getAllKeys').mockRejectedValueOnce(new Error('storage-failed'));

      await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
        constructor: RegisterGoalError,
        message: REGISTER_OTHER_ERROR,
      });
      expect(ensureUserDocument).not.toHaveBeenCalled();
      expect(saveGoal).not.toHaveBeenCalled();
    });

    describe('ネイティブ側(App Group・Keychain・通知・ライブアクティビティ)の消去(problem P-196。3-7e)', () => {
      it('JS の消去と同じ地点で、ログイン直後に確定した uid を渡して呼ぶ', async () => {
        jest.mocked(signInWithApple).mockImplementation(async () => {
          jest.mocked(getCurrentUid).mockReturnValue(UID);
          return { uid: UID, email: null };
        });
        const callOrder: string[] = [];
        jest.mocked(StudySync.purgeForeignAccountData).mockImplementation(async () => {
          callOrder.push('native-purge');
        });
        jest.mocked(ensureUserDocument).mockImplementation(async () => {
          callOrder.push('ensure-user-document');
          return { status: 'created' };
        });

        await registerGoal(draft, NOW, 'apple');

        expect(StudySync.purgeForeignAccountData).toHaveBeenCalledTimes(1);
        expect(StudySync.purgeForeignAccountData).toHaveBeenCalledWith(UID);
        expect(callOrder).toEqual(['native-purge', 'ensure-user-document']);
      });

      it('ネイティブの消去に失敗したら、そのほかの文言で保存を進めない', async () => {
        jest.mocked(getCurrentUid).mockReturnValue(UID);
        jest.mocked(StudySync.purgeForeignAccountData).mockRejectedValueOnce(new Error('native-purge-failed'));

        await expect(registerGoal(draft, NOW, 'apple')).rejects.toMatchObject({
          constructor: RegisterGoalError,
          message: REGISTER_OTHER_ERROR,
        });
        expect(ensureUserDocument).not.toHaveBeenCalled();
        expect(saveGoal).not.toHaveBeenCalled();
      });
    });
  });
});

const pending = (overrides: Partial<Parameters<typeof confirmAccountLinkAndRegister>[0]> = {}) => ({
  attemptedMethod: 'google' as const,
  confirmMethod: 'apple' as const,
  email: 'shared@example.com',
  credential: { providerId: 'google.com' } as never,
  ...overrides,
});

describe('confirmAccountLinkAndRegister(3-11d。requirements 4-1「同じ人が Google と Apple の両方で' +
  'ログインした場合」・problem P-203)', () => {
  it('Google → 案内 → Apple の本人確認 → 安全確認 → つなぐ → 今までの登録の流れ', async () => {
    jest.mocked(signInWithApple).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: 'shared@example.com' };
    });

    await confirmAccountLinkAndRegister(pending(), draft, NOW);

    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect(signInWithGoogle).not.toHaveBeenCalled();
    expect(verifyAccountLinkSafety).toHaveBeenCalledWith(
      pending(),
      { uid: UID, email: 'shared@example.com' },
    );
    expect(linkPendingCredential).toHaveBeenCalledWith(pending().credential);
    expect(ensureUserDocument).toHaveBeenCalledTimes(1);
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: UID, draft, now: NOW },
    );
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  });

  it('逆向き(Apple → 案内 → Google の本人確認)も同じ流れで進む', async () => {
    jest.mocked(signInWithGoogle).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: 'shared@example.com' };
    });

    await confirmAccountLinkAndRegister(
      pending({ attemptedMethod: 'apple', confirmMethod: 'google' }),
      draft,
      NOW,
    );

    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(signInWithApple).not.toHaveBeenCalled();
    expect(linkPendingCredential).toHaveBeenCalledWith(pending().credential);
    expect(saveGoal).toHaveBeenCalledTimes(1);
  });

  it('本人確認のキャンセルはそのまま投げる(通常のログインと同じ扱い)', async () => {
    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());

    await expect(confirmAccountLinkAndRegister(pending(), draft, NOW))
      .rejects.toBeInstanceOf(AppleSignInCancelledError);
    expect(verifyAccountLinkSafety).not.toHaveBeenCalled();
    expect(linkPendingCredential).not.toHaveBeenCalled();
  });

  it('本人確認の失敗・通信できないもそのまま投げる(通常のログインと同じ扱い)', async () => {
    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInNetworkError(new Error('offline')));

    await expect(confirmAccountLinkAndRegister(pending(), draft, NOW))
      .rejects.toMatchObject({
        constructor: AppleSignInNetworkError,
        message: '通信できませんでした。電波の良い場所で再度お試しください',
      });
  });

  it('本人確認の結果が安全確認で弾かれた(別人のメール・uid)場合は、つながず登録も進めない', async () => {
    jest.mocked(signInWithApple).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: 'someone-else@example.com' };
    });
    jest.mocked(verifyAccountLinkSafety).mockRejectedValue(new AccountLinkFailedError());

    await expect(confirmAccountLinkAndRegister(pending(), draft, NOW))
      .rejects.toBeInstanceOf(AccountLinkFailedError);
    expect(linkPendingCredential).not.toHaveBeenCalled();
    expect(ensureUserDocument).not.toHaveBeenCalled();
    expect(saveGoal).not.toHaveBeenCalled();
  });

  it('つなぐこと自体に失敗したら、そのまま投げて登録を進めない', async () => {
    jest.mocked(signInWithApple).mockImplementation(async () => {
      jest.mocked(getCurrentUid).mockReturnValue(UID);
      return { uid: UID, email: 'shared@example.com' };
    });
    jest.mocked(linkPendingCredential).mockRejectedValue(new AccountLinkFailedError());

    await expect(confirmAccountLinkAndRegister(pending(), draft, NOW))
      .rejects.toBeInstanceOf(AccountLinkFailedError);
    expect(ensureUserDocument).not.toHaveBeenCalled();
    expect(saveGoal).not.toHaveBeenCalled();
  });

  it('すでにログイン中(本人確認・つなぐより後の処理が失敗した後のやり直し)なら本人確認をやり直さないが、' +
    'つなぐことは毎回やり直す', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);

    await confirmAccountLinkAndRegister(pending(), draft, NOW);

    expect(signInWithApple).not.toHaveBeenCalled();
    expect(signInWithGoogle).not.toHaveBeenCalled();
    expect(verifyAccountLinkSafety).not.toHaveBeenCalled();
    expect(linkPendingCredential).toHaveBeenCalledWith(pending().credential);
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: UID, draft, now: NOW },
    );
  });
});

const replacementRecord: GoalReplacementDraft = { uid: UID, expectedGoalId: 'existing-goal', draft };

describe('replaceGoalOnConflict(3-5c-3。requirements 4-5「入れ替える」)', () => {
  beforeEach(() => {
    jest.mocked(submitGoalReplacement).mockResolvedValue(undefined);
  });

  it('成功したら一時保存を消し、デバイストークンを発行する', async () => {
    await replaceGoalOnConflict(replacementRecord, NOW);

    expect(submitGoalReplacement).toHaveBeenCalledWith(replacementRecord, NOW);
    expect(clearOnboardingDraft).toHaveBeenCalledTimes(1);
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  });

  it('計測中(ReplacementMeasuringError)はそのまま投げ、一時保存を消さない', async () => {
    jest.mocked(submitGoalReplacement).mockRejectedValue(new ReplacementMeasuringError());

    await expect(replaceGoalOnConflict(replacementRecord, NOW)).rejects.toBeInstanceOf(ReplacementMeasuringError);
    expect(clearOnboardingDraft).not.toHaveBeenCalled();
  });

  it('端末の日付・時刻のずれ(GoalRejectedByServerError)は専用の文言にする', async () => {
    jest.mocked(submitGoalReplacement).mockRejectedValue(new GoalRejectedByServerError(new Error('permission-denied')));

    await expect(replaceGoalOnConflict(replacementRecord, NOW)).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_DATE_ERROR,
    });
  });

  it.each(['firestore/unavailable', 'firestore/deadline-exceeded'])(
    '通信できない(code=%s)は通信できないの文言にする',
    async (code) => {
      jest.mocked(submitGoalReplacement).mockRejectedValue(Object.assign(new Error('offline'), { code }));

      await expect(replaceGoalOnConflict(replacementRecord, NOW)).rejects.toMatchObject({
        constructor: RegisterGoalError,
        message: REGISTER_COMMUNICATION_ERROR,
      });
    },
  );

  it('それ以外(code を持たない想定外のエラー)はそのほかの文言にする', async () => {
    jest.mocked(submitGoalReplacement).mockRejectedValue(new Error('unexpected'));

    await expect(replaceGoalOnConflict(replacementRecord, NOW)).rejects.toMatchObject({
      constructor: RegisterGoalError,
      message: REGISTER_OTHER_ERROR,
    });
  });
});

describe('keepExistingGoal(3-5c-3。requirements 4-5「今の目標のまま続ける」)', () => {
  it('一時保存を消し、デバイストークンを発行する', async () => {
    await keepExistingGoal();

    expect(clearOnboardingDraft).toHaveBeenCalledTimes(1);
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  });
});
