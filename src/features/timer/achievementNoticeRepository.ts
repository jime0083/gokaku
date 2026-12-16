/**
 * 「達成・未達成のお知らせ」の ON/OFF(users/{uid}.achievementNoticeEnabled)を読む
 * (9-1c。requirements 11「9-1 の詳しい仕様」「設定」)。checkEnabledRepository.ts と同じ理由
 * (expo-router が src/app/ 配下の全ファイルを起動時に読み込むため)で、@react-native-firebase/* は
 * 実際に呼び出す関数の中でだけ require する(型だけ import type で取る)
 */
import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBFirestore from '@react-native-firebase/firestore';

import { getCurrentUid } from '@/config/firebase';

/**
 * 値がない(未設定)・読めない(未ログイン・通信エラー等)場合は初期値の ON(true)を返す
 * (9-1b の parseSettings と同じ既定値)
 */
export async function fetchAchievementNoticeEnabled(): Promise<boolean> {
  const uid = getCurrentUid();
  if (!uid) {
    return true;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
    const { getFirestore, doc, getDoc } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-firebase/firestore') as typeof RNFBFirestore;

    const firestore = getFirestore(getApp());
    const snapshot = await getDoc(doc(firestore, 'users', uid));
    const value = snapshot.exists() ? (snapshot.data()?.achievementNoticeEnabled as unknown) : undefined;
    return typeof value === 'boolean' ? value : true;
  } catch {
    return true;
  }
}
