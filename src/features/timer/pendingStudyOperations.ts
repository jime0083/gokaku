/**
 * JS の送信待ち(studyEventQueue.ts。AsyncStorage)と Swift の溜め場所(StudySyncModule の
 * StudySyncQueue。App Group)の両方から、本人の未送信の操作(とくに停止)を横断して読むヘルパー
 * (10-2b。requirements 12「送れなかった計測の操作の溜め場所の一本化」案C: 溜め場所・送る経路は
 * それぞれ今のまま(JS→Callable recordStudyEvent、Swift→HTTPS nativeSync)変えず、
 * 読み方だけを1つにする。docs/design/10-2-pending-queue.md 2章・4章)。
 *
 * - 送信・削除・書き戻しは一切行わない(どちらの溜め場所も読み出すだけ)
 * - 既存の送る処理(studyEventSender.ts・StudySyncAPI)・6-3a(goalReplacementFlow.ts)・
 *   6-4(accountActionService.ts)は呼ばない・変えない
 * - Swift 側の読み出しが失敗した場合(ネイティブモジュール未登録・例外。Jest 環境を含む)は、
 *   JS 側の一覧だけを返す(lockscreenSync.ts の getStudySync と同じ方針: Swift 側の読み出し失敗で
 *   呼び出し側の処理を止めない)
 * - 同じ idempotencyKey が両方の溜め場所に含まれる場合(通常は起こらない想定外のケース)は
 *   1件にまとめる(二重に数えない)
 */
import { loadStudyEventQueue, type PendingStudyEvent } from './studyEventQueue';

// 型だけの import(値は参照しない)なので requireNativeModule は走らない
import type { PendingNativeStudyEvent } from '../../../modules/study-sync/src/StudySync.types';

export type PendingStudyOperationSource = 'app' | 'lockscreen';

/** JS・Swift のどちらの溜め場所から読んだ操作かを問わない、横断して見るための共通の形 */
export type PendingStudyOperation = {
  source: PendingStudyOperationSource;
  sessionId: string;
  action: 'start' | 'stop' | 'confirm';
  /** 端末時刻(epoch ミリ秒) */
  clientTimeMs: number;
  idempotencyKey: string;
  /**
   * 操作の時点の goalId(10-2c 差し戻し)。Swift 側(StudySyncQueue)の操作は、その操作を積んだ時点の
   * goalId を常に持つためそのまま入る。JS 側(studyEventQueue.ts の PendingStudyEvent)は goalId を
   * 持たない形のため常に undefined になる(6-3a は送信待ちの列が空になってから目標を切り替えるため、
   * JS 側は今の目標の操作しか残らない。ロック画面側は App Group に溜めるだけなので、目標を切り替えた
   * 後も古い goalId 宛ての操作が残り得る。docs/design/10-2-pending-queue.md 5章)
   */
  goalId?: string;
  /**
   * action が 'start' のときだけ値を持つ(10-2c。ホームの積み上げ(homeDataRepository.ts)が、
   * サーバー・端末のどちらにも記録がないロック画面発の計測を、この一覧の 'start'/'stop'/'confirm' から
   * 組み立て直すために使う)
   */
  checkEnabled?: boolean;
};

type StudySyncPendingEventsBridge = {
  getPendingStudyEvents(uid: string): PendingNativeStudyEvent[];
};

/** require に失敗(ネイティブモジュール未登録。Jest 環境を含む)した場合は null を返す */
function getStudySync(): StudySyncPendingEventsBridge | null {
  try {
    return (
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../../modules/study-sync/src/StudySyncModule') as {
        default: StudySyncPendingEventsBridge;
      }
    ).default;
  } catch {
    return null;
  }
}

/** Swift 側の形(goalId を持つ)かどうかを判定する(10-2c 差し戻し) */
function hasGoalId(
  event: PendingStudyEvent | PendingNativeStudyEvent,
): event is PendingNativeStudyEvent {
  return 'goalId' in event;
}

function toOperation(
  source: PendingStudyOperationSource,
  event: PendingStudyEvent | PendingNativeStudyEvent,
): PendingStudyOperation {
  return {
    source,
    sessionId: event.sessionId,
    action: event.action,
    clientTimeMs: event.clientTimeMs,
    idempotencyKey: event.idempotencyKey,
    // JS 側の形(PendingStudyEvent)は goalId を持たないため、フィールド自体を付けない(10-2c 差し戻し)
    ...(hasGoalId(event) ? { goalId: event.goalId } : {}),
    // 'start' 以外は checkEnabled を持たない(JS・Swift どちらの形も同じ)ため、フィールド自体を
    // 付けない(既存テストの toEqual が checkEnabled なしの形と完全一致することを壊さないため)
    ...(event.action === 'start' ? { checkEnabled: event.checkEnabled } : {}),
  };
}

/**
 * Swift 側の送信待ちキューから、指定した uid の操作を読む。
 * ネイティブモジュールが使えない・呼び出しが例外を投げた場合は空配列を返す(読み出し失敗を
 * 呼び出し側に伝播させない。上の方針を参照)
 */
function loadLockscreenOperations(uid: string): PendingStudyOperation[] {
  try {
    const studySync = getStudySync();
    if (!studySync) return [];
    return studySync.getPendingStudyEvents(uid).map((event) => toOperation('lockscreen', event));
  } catch {
    return [];
  }
}

/**
 * 指定した uid の、まだサーバーに届いていない操作を JS の送信待ちと Swift の溜め場所の両方から
 * 集め、古い順(clientTimeMs 昇順)の1本の一覧にして返す(10-2b)。
 *
 * 画面・既存の送る処理は呼ばない(読み出しのみ)。アプリ内タイマーの操作は JS 側、ロック画面
 * (ライブアクティビティ・通知アクション)の操作は Swift 側に、それぞれ今までどおり溜まる
 */
export async function loadPendingStudyOperations(uid: string): Promise<PendingStudyOperation[]> {
  const appQueue = await loadStudyEventQueue();
  const appOperations = appQueue
    .filter((event) => event.uid === uid)
    .map((event) => toOperation('app', event));
  const lockscreenOperations = loadLockscreenOperations(uid);

  const merged = new Map<string, PendingStudyOperation>();
  for (const operation of [...appOperations, ...lockscreenOperations]) {
    if (!merged.has(operation.idempotencyKey)) {
      merged.set(operation.idempotencyKey, operation);
    }
  }
  return [...merged.values()].sort((a, b) => a.clientTimeMs - b.clientTimeMs);
}
