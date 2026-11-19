/**
 * checkAccountRegistration(accountRegistrationCheck.ts)が必要とする Firestore 操作を、実機で使う
 * @react-native-firebase/firestore(ネイティブ SDK。readRawActiveGoalId 経由)で満たすアダプタ
 * (goalFirestoreDeps.ts と同じ構成。3-5b-2 で画面から呼ぶ)
 */
import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';
import { readRawActiveGoalId } from '@/features/goals/activeGoalRepository';

import type { CheckAccountRegistrationDeps } from './accountRegistrationCheck';

export function createAccountRegistrationCheckDeps(): CheckAccountRegistrationDeps {
  return {
    readActiveGoalId: async (uid) => {
      connectFirebaseEmulatorsIfNeeded();
      return readRawActiveGoalId(uid);
    },
  };
}
