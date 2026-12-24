import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 計測の開始時刻が24時間以上前だったため、サーバーに記録できなかったことを知らせる印
 * (10-1e。requirements 3-2, 12。problem P-027)。
 *
 * アプリ(studyEventSender.ts。recordStudyEvent が HttpsError('invalid-argument',
 * {reason: 'start-too-old'}) を返したとき)・ロック画面(Swift の
 * StudySyncSharedState.startTooOldNoticeUid。nativeSync が 400 start_too_old を返したとき)の
 * どちらで拒否された記録も対象にする。次にホーム画面を開いたときに一度だけ表示し、「閉じる」を押すと
 * 端末から消して二度と表示しない(次に別の拒否が起きるまで)。
 *
 * 自動停止のお知らせ(autoStopNotice.ts)と同じ見た目・同じ「一度だけ表示」の形で表示するが
 * (requirements 12 の決定)、表示する場所(ホーム画面。autoStopNotice はタイマー画面)・
 * 起きるきっかけ(サーバーが開始の記録自体を拒否すること)が違うため、別のモジュールにする。
 *
 * modules/study-sync/src/StudySyncModule は import すると requireNativeModule が即座に実行されるため
 * (lockscreenSync.ts と同じ理由)、実際に呼ぶ関数の中でだけ require する。
 */
export const START_TOO_OLD_NOTICE_STORAGE_KEY = 'timer:startTooOldNotice:v1';

export type StartTooOldNotice = { uid: string };

type StartTooOldNoticeNativeBridge = {
  getStartTooOldNoticeUid(): string | null;
  clearStartTooOldNotice(): void;
};

/** require に失敗(ネイティブモジュール未登録。Jest 環境を含む)した場合は null を返す */
function getStudySync(): StartTooOldNoticeNativeBridge | null {
  try {
    return (
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../../modules/study-sync/src/StudySyncModule') as { default: StartTooOldNoticeNativeBridge }
    ).default;
  } catch {
    return null;
  }
}

function isValidNotice(value: unknown): value is StartTooOldNotice {
  if (typeof value !== 'object' || value === null) return false;
  const uid = (value as Record<string, unknown>).uid;
  return typeof uid === 'string' && uid.trim().length > 0;
}

/** 保存されている印を読む(保存がない・壊れている場合は null) */
export async function loadStartTooOldNotice(): Promise<StartTooOldNotice | null> {
  const raw = await AsyncStorage.getItem(START_TOO_OLD_NOTICE_STORAGE_KEY);
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return isValidNotice(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 開始時刻が古すぎるとしてサーバーに拒否され、記録を諦めて捨てたときに呼ぶ
 * (studyEventSender.ts・下の adoptNativeStartTooOldNotice から)
 */
export async function writeStartTooOldNotice(uid: string): Promise<void> {
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new Error('start-too-old-notice-invalid-uid');
  }
  await AsyncStorage.setItem(START_TOO_OLD_NOTICE_STORAGE_KEY, JSON.stringify({ uid }));
}

/** 「閉じる」が押されたときに呼ぶ(以後、同じ印は表示しない) */
export async function clearStartTooOldNotice(): Promise<void> {
  await AsyncStorage.removeItem(START_TOO_OLD_NOTICE_STORAGE_KEY);
}

/**
 * ロック画面から送って24時間以上前の開始として拒否された記録があれば、端末の印(上の
 * AsyncStorage。loadStartTooOldNotice で読む)に取り込む。取り込んだら native 側の印は消す。
 * uid が一致するときだけ取り込む(別アカウントの印は取り込まず native 側に残す。
 * データを失わない側に倒す)。
 * StudySync の呼び出しが例外を投げても無視する(他の native 連携(lockscreenSync.ts)と同じ)
 */
export async function adoptNativeStartTooOldNotice(expectedUid: string): Promise<void> {
  try {
    const studySync = getStudySync();
    if (!studySync) return;
    const uid = studySync.getStartTooOldNoticeUid();
    if (!uid || uid !== expectedUid) return;
    await writeStartTooOldNotice(uid);
    studySync.clearStartTooOldNotice();
  } catch {
    // 無視する
  }
}
