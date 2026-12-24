import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 計測の自動停止のお知らせ(requirements 3-2, 12。2026-10-10 追記・2026-12-24 に16時間の上限(10-1c)を追加)。
 * タイマー画面の上部に一度だけ表示し、「閉じる」を押すと端末から消して二度と表示しない
 * (次に別の自動停止が起きるまで)。理由(reason)で表示文を分ける:
 * - 'check_timeout'(既定。省略時もこれとして扱う): 「勉強中？」への無応答による自動停止(5-2b)
 * - 'time_limit': 1回の計測が16時間(STUDY_TIME_LIMIT_MS)に達したことによる自動停止(requirements 12。
 *   problem P-027)。確認の時間切れのお知らせとは画面上で区別して出す(別のお知らせとして表示する)
 */
export const AUTO_STOP_NOTICE_STORAGE_KEY = 'timer:autoStopNotice:v1';

// localAccountData.tsの単件envelope契約。循環importを避け、このwriter内に保持する。
const AUTO_STOP_NOTICE_ENVELOPE_VERSION = 2;

/** 自動停止の理由。省略時(過去の保存形式を含む)は 'check_timeout' として扱う */
export type AutoStopNoticeReason = 'check_timeout' | 'time_limit';

export type AutoStopNotice = {
  uid?: string;
  /** 自動停止が確定した時刻(check_timeout: t_k。time_limit: 開始+16時間。epoch ミリ秒) */
  stoppedAt: number;
  /** 自動停止の理由。省略時は 'check_timeout'(過去の保存形式との互換) */
  reason?: AutoStopNoticeReason;
};

function isValidReason(value: unknown): value is AutoStopNoticeReason {
  return value === 'check_timeout' || value === 'time_limit';
}

function isValidNotice(value: unknown): value is AutoStopNotice {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.stoppedAt !== 'number' || !Number.isFinite(record.stoppedAt)) return false;
  return record.reason === undefined || isValidReason(record.reason);
}

/**
 * 保存・状態に使う値を組み立てる。reason が既定('check_timeout')のときは過去の保存形式と同じ
 * 形(reasonを含めない)にする(互換のため)。'time_limit' のときだけ reason を含める
 */
function noticeValue(stoppedAt: number, reason: AutoStopNoticeReason): { stoppedAt: number; reason?: AutoStopNoticeReason } {
  return reason === 'time_limit' ? { stoppedAt, reason } : { stoppedAt };
}

/** 保存されているお知らせを読む(保存がない・壊れている場合は null) */
export async function loadAutoStopNotice(): Promise<AutoStopNotice | null> {
  const raw = await AsyncStorage.getItem(AUTO_STOP_NOTICE_STORAGE_KEY);
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      if (parsed.version !== AUTO_STOP_NOTICE_ENVELOPE_VERSION ||
          typeof parsed.uid !== 'string' || parsed.uid.trim().length === 0 ||
          !isValidNotice(parsed.value)) return null;
      return parsed.value.reason === undefined
        ? { stoppedAt: parsed.value.stoppedAt, uid: parsed.uid }
        : { stoppedAt: parsed.value.stoppedAt, uid: parsed.uid, reason: parsed.value.reason };
    }
    return isValidNotice(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 自動停止(無応答・16時間の上限)が確定したときに呼ぶ(次にタイマー画面を開いたときに表示するため保存する)。
 * reason を省略すると 'check_timeout'(今までどおりの無応答の自動停止)として保存する
 */
export async function writeAutoStopNotice(
  stoppedAt: number,
  ownerUid?: string,
  reason: AutoStopNoticeReason = 'check_timeout',
): Promise<void> {
  if (ownerUid !== undefined && (typeof ownerUid !== 'string' || ownerUid.trim().length === 0)) {
    throw new Error('auto-stop-notice-invalid-uid');
  }
  const value = noticeValue(stoppedAt, reason);
  const notice = ownerUid === undefined ? value : {
    version: AUTO_STOP_NOTICE_ENVELOPE_VERSION, uid: ownerUid, value,
  };
  await AsyncStorage.setItem(AUTO_STOP_NOTICE_STORAGE_KEY, JSON.stringify(notice));
}

/** 「閉じる」が押されたときに呼ぶ(以後、同じお知らせは表示しない) */
export async function clearAutoStopNotice(): Promise<void> {
  await AsyncStorage.removeItem(AUTO_STOP_NOTICE_STORAGE_KEY);
}
