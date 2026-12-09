/**
 * ensureUserDocument(ensureUserDocument.ts)が必要とする EnsureUserDocumentDeps を、
 * 実機で使う @react-native-firebase/functions(ネイティブ SDK)で満たすアダプタ
 * (deviceTokenApi.ts・verifyPurchase.ts と同じ構成。3-5c-2 で画面から呼ぶ)。
 *
 * firebase.ts と同じ理由で、@react-native-firebase/* はこの関数の内側でだけ require する
 * (モジュールの先頭で import すると、ネイティブモジュール未搭載のビルドでも
 * 「Native module ... is not registered」で即クラッシュするため)
 */
import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBFunctions from '@react-native-firebase/functions';
import { FUNCTIONS_REGION } from '@shared/index';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

import type { EnsureUserAccountResult, EnsureUserAccountStatus, EnsureUserDocumentDeps } from './ensureUserDocument';

function isEnsureUserAccountResult(data: unknown): data is EnsureUserAccountResult {
  if (typeof data !== 'object' || data === null) return false;
  const status: unknown = (data as Record<string, unknown>).status;
  return status === 'created' || status === 'existing';
}

/** 本番・開発ビルドで使う EnsureUserDocumentDeps(Emulator 接続は firebase.ts が別途行う) */
export function createEnsureUserDocumentDeps(): EnsureUserDocumentDeps {
  return {
    callEnsureUserAccount: async () => {
      connectFirebaseEmulatorsIfNeeded();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getFunctions, httpsCallable } = require('@react-native-firebase/functions') as typeof RNFBFunctions;

      const callable = httpsCallable(getFunctions(getApp(), FUNCTIONS_REGION), 'ensureUserAccount');
      // 中身は送らない。サーバーは認証済みの uid だけでアカウントの作成・確認を行う
      // (initializeJudgementHistory・checkAccountDeletionStatus と同じ。problem P-208: 引数なしで呼ぶと
      // React Native Firebase が data を null にして送り、サーバーの isEmptyPayload が拒む)
      const response = await callable({});
      if (!isEnsureUserAccountResult(response.data)) {
        throw new Error('ensureUserAccount から想定外の応答を受け取りました');
      }
      return { status: response.data.status as EnsureUserAccountStatus };
    },
  };
}
