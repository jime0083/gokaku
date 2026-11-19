// checkAccountRegistration(src/features/account/accountRegistrationCheck.ts)の判定を、
// Emulator 上の実際の Firestore ルールに対して確認する(3-5b-1。requirements 4-1)。
// @react-native-firebase/firestore(ネイティブ SDK)は Jest から直接呼べないため、
// CheckAccountRegistrationDeps を firebase/firestore(JS SDK)で満たし、Emulator(本人のルールが
// 有効な認証済みコンテキスト)に対して本番と同じ checkAccountRegistration() 関数を実行する。
// これにより「registered/not-registered の判定」と「他人のデータは読めない(ルールが拒否する)」を
// 同時に確認する(saveGoal.test.ts と同じ構成)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, setLogLevel } from 'firebase/firestore';

import {
  AccountRegistrationCheckFailedError,
  checkAccountRegistration,
  type CheckAccountRegistrationDeps,
} from '../../src/features/account/accountRegistrationCheck';

const PROJECT_ID = `demo-gokaku-accountreg-${process.pid}-${Date.now()}`;
const OWNER_UID = 'owner-uid';
const OTHER_UID = 'other-uid';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  setLogLevel('error');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
    await testEnv.cleanup();
  }
});

/**
 * CheckAccountRegistrationDeps を firebase/firestore(JS SDK)で満たす。
 * authUid で認証した Emulator のコンテキストを使う(ルールの isOwner は実際にこの uid で判定される)
 */
function depsFor(authUid: string): CheckAccountRegistrationDeps {
  const firestore = testEnv.authenticatedContext(authUid).firestore();
  return {
    readActiveGoalId: async (uid) => {
      const snapshot = await getDoc(doc(firestore, 'users', uid));
      const activeGoalId = snapshot.exists() ? snapshot.data()?.activeGoalId : null;
      return typeof activeGoalId === 'string' && activeGoalId.length > 0 ? activeGoalId : null;
    },
  };
}

describe('checkAccountRegistration(3-5b-1・Emulator)', () => {
  it('activeGoalId がある本人は registered と判定される', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER_UID), { activeGoalId: 'goal-1' });
    });

    await expect(checkAccountRegistration(depsFor(OWNER_UID), OWNER_UID)).resolves.toBe('registered');
  });

  it('users ドキュメントが無い本人は not-registered と判定される', async () => {
    await expect(checkAccountRegistration(depsFor(OWNER_UID), OWNER_UID)).resolves.toBe('not-registered');
  });

  it('users ドキュメントはあるが activeGoalId が無い本人は not-registered と判定される', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER_UID), { createdAt: 0 });
    });

    await expect(checkAccountRegistration(depsFor(OWNER_UID), OWNER_UID)).resolves.toBe('not-registered');
  });

  it('他人のデータは読めず、AccountRegistrationCheckFailedError になる(not-registered に畳まない)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER_UID), { activeGoalId: 'goal-1' });
    });

    // depsFor(OTHER_UID) は OTHER_UID として認証されたコンテキストで OWNER_UID のドキュメントを読もうとする
    // (呼び出し側の不具合を仮定した防御的な確認。ルールが拒否し、見つからないと取り違えない)
    await expect(checkAccountRegistration(depsFor(OTHER_UID), OWNER_UID))
      .rejects.toBeInstanceOf(AccountRegistrationCheckFailedError);
  });

  it('未ログインではアカウントの登録状況を確認できない', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER_UID), { activeGoalId: 'goal-1' });
    });
    const firestore = testEnv.unauthenticatedContext().firestore();
    const deps: CheckAccountRegistrationDeps = {
      readActiveGoalId: async (uid) => {
        const snapshot = await getDoc(doc(firestore, 'users', uid));
        const activeGoalId = snapshot.exists() ? snapshot.data()?.activeGoalId : null;
        return typeof activeGoalId === 'string' && activeGoalId.length > 0 ? activeGoalId : null;
      },
    };

    await expect(checkAccountRegistration(deps, OWNER_UID))
      .rejects.toBeInstanceOf(AccountRegistrationCheckFailedError);
  });
});
