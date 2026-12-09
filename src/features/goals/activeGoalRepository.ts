/**
 * 有効な目標(users/{uid}.activeGoalId が指す goal)を読む(5-1a・5-1b-2)。
 * タイマー画面(src/app/(tabs)/timer.tsx)・送信層(src/features/timer/studyEventSender.ts)は
 * このモジュールの関数だけを呼び、@react-native-firebase/firestore を直接呼ばない
 * (テストで jest.mock に差し替えられるようにする)。
 *
 * src/config/firebase.ts と同じ理由(expo-router が src/app/ 配下の全ファイルを起動時に読み込むため)で、
 * @react-native-firebase/* は実際に呼び出す関数の中でだけ require する(型だけ import type で取る)
 */
import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBFirestore from '@react-native-firebase/firestore';

import { getCurrentUid } from '@/config/firebase';

import { parseEditableGoal } from './editGoalRepository';
import type { GoalDocument } from './types';

export type ActiveGoalDailyTargets = {
  minDailyMinutes: number;
  goalDailyMinutes: number;
};

export type ActiveGoalForEditing = {
  goalId: string;
  goal: GoalDocument;
};

/**
 * users/{uid}.activeGoalId の生の読み取り(3-5b-1 で追加)。エラーはそのまま呼び出し側に伝える
 * (ここでは「見つからない」と「読めなかった」を区別せず、呼び出し側がそれぞれの事情で扱う)。
 * fetchActiveGoalId(未ログイン・エラー時は null に畳む)が使う
 * (3-10 で、この生の読み取りを共有していた accountRegistrationCheckDeps.ts は削除した。
 * problem P-202。初回起動画面からのログイン導線の廃止でしか使われなくなったため)
 */
export async function readRawActiveGoalId(uid: string): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
  const { getFirestore, doc, getDoc } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-firebase/firestore') as typeof RNFBFirestore;

  const firestore = getFirestore(getApp());
  const userSnapshot = await getDoc(doc(firestore, 'users', uid));
  const activeGoalId = userSnapshot.exists()
    ? (userSnapshot.data()?.activeGoalId as unknown)
    : null;
  if (typeof activeGoalId !== 'string' || activeGoalId.length === 0) {
    return null;
  }
  return activeGoalId;
}

/**
 * ログインしていない・users/{uid}.activeGoalId が設定されていない場合は null を返す。
 * 送信層(studyEventSender.ts)が recordStudyEvent に渡す goalId を得るために使う
 * (実際のユーザーには起きない。未ログイン・目標なしのときは送信せず列に残す)
 */
export async function fetchActiveGoalId(): Promise<string | null> {
  const uid = getCurrentUid();
  if (!uid) {
    return null;
  }

  try {
    return await readRawActiveGoalId(uid);
  } catch {
    return null;
  }
}

/**
 * ログインしていない・有効な目標がない・目標ドキュメントが読めない(値の形が不正)・
 * 通信エラー等で読み込みに失敗した場合は null を返す。
 * 実際のユーザーには起きない(オンボーディングと課金の後にしかタイマー画面に来ないため)。
 * 開発用のフォールバックとして、呼び出し側(タイマー画面)は null のとき「目標未設定」と表示する
 * (未処理の Promise rejection でアプリの開発ビルドにエラー表示が出ないよう、ここで catch する)
 */
export async function fetchActiveGoalDailyTargets(): Promise<ActiveGoalDailyTargets | null> {
  const uid = getCurrentUid();
  if (!uid) {
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
    const { getFirestore, doc, getDoc } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-firebase/firestore') as typeof RNFBFirestore;

    const firestore = getFirestore(getApp());

    const userSnapshot = await getDoc(doc(firestore, 'users', uid));
    const activeGoalId = userSnapshot.exists()
      ? (userSnapshot.data()?.activeGoalId as unknown)
      : null;
    if (typeof activeGoalId !== 'string' || activeGoalId.length === 0) {
      return null;
    }

    const goalSnapshot = await getDoc(doc(firestore, 'users', uid, 'goals', activeGoalId));
    if (!goalSnapshot.exists()) {
      return null;
    }
    const data = goalSnapshot.data();
    const minDailyMinutes = data?.minDailyMinutes;
    const goalDailyMinutes = data?.goalDailyMinutes;
    if (typeof minDailyMinutes !== 'number' || typeof goalDailyMinutes !== 'number') {
      return null;
    }
    return { minDailyMinutes, goalDailyMinutes };
  } catch {
    return null;
  }
}

/**
 * 設定タブ(3-15。requirements 4-6, 4-7)の「目標の数値」「目標そのものを変更」に必要な、
 * 有効な目標の読み取り専用コピー。ホームの読み込み(homeDataRepository.fetchHomeData)は
 * 積み上げ時間の計算に使う dailyResults・sessions・お知らせまで読む重い読み込みのため、
 * この画面専用に共有しない(タイマー画面の fetchActiveGoalDailyTargets と同じく、画面ごとに
 * 必要な分だけ読む既存の作りに合わせる)。
 * ログインしていない・有効な目標がない・目標ドキュメントが読めない・通信エラー時は null を返す
 * (実際のユーザーには起きない開発用フォールバック。呼び出し側は「目標未設定」として扱う)
 */
export async function fetchActiveGoalForEditing(): Promise<ActiveGoalForEditing | null> {
  const uid = getCurrentUid();
  if (!uid) {
    return null;
  }

  try {
    const goalId = await readRawActiveGoalId(uid);
    if (!goalId) {
      return null;
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
    const { getFirestore, doc, getDoc } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-firebase/firestore') as typeof RNFBFirestore;

    const firestore = getFirestore(getApp());
    const goalSnapshot = await getDoc(doc(firestore, 'users', uid, 'goals', goalId));
    if (!goalSnapshot.exists()) {
      return null;
    }
    const goal = parseEditableGoal(goalSnapshot.data());
    if (!goal) {
      return null;
    }
    return { goalId, goal };
  } catch {
    return null;
  }
}
