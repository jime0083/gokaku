import type { AsyncStorageStatic } from '@react-native-async-storage/async-storage';
import { parseRelinkIntent, RELINK_INTENT_PREFIX } from '../xLink/relinkIntentData';
import { parseSubscriptionCache, SUBSCRIPTION_CACHE_PREFIX } from '../billing/subscriptionCache';
import { DEVICE_TOKEN_META_STORAGE_KEY } from '../deviceToken/deviceTokenStorage';
import { parseWeeklySummaryNotice, WEEKLY_SUMMARY_NOTICE_PREFIX } from '../home/weeklySummaryNoticeData';
import { ONBOARDING_DRAFT_STORAGE_KEY } from '../onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '../onboarding/types';
import { AUTO_STOP_NOTICE_STORAGE_KEY } from '../timer/autoStopNotice';
import { START_TOO_OLD_NOTICE_STORAGE_KEY } from '../timer/startTooOldNotice';
import { TIMER_SESSIONS_STORAGE_KEY } from '../timer/storage';
import { STUDY_EVENT_QUEUE_STORAGE_KEY } from '../timer/studyEventQueue';

export type RawEntry = readonly [key: string, raw: string | null];
export type LocalAccountStore = Pick<AsyncStorageStatic,
  'getAllKeys' | 'getItem' | 'setItem' | 'removeItem'>;
export type LocalAccountGuard = () => Promise<void>;
export type LocalAccountInspection = {
  ownership: 'known' | 'unknown';
  /** 端末共通の計測を守るため、他UIDの計測中も含む。 */
  measuring: boolean;
  /** 同期すべき送信待ちは対象UIDだけ。 */
  pendingRecords: boolean;
  unknownKeys: readonly string[];
};

// replacementStorageの既存キー形式。checkpoint・OS通知許可の要求履歴は含めない。
const REPLACEMENT_PREFIX = 'onboarding:replacement:v1:';
const SINGLE_KEYS = [ONBOARDING_DRAFT_STORAGE_KEY, AUTO_STOP_NOTICE_STORAGE_KEY,
  DEVICE_TOKEN_META_STORAGE_KEY, START_TOO_OLD_NOTICE_STORAGE_KEY];
const ARRAY_KEYS = [TIMER_SESSIONS_STORAGE_KEY, STUDY_EVENT_QUEUE_STORAGE_KEY];
/** 新しい単件保存だけが使用する形式。旧形式への所有UIDの追認は行わない。 */
export const LOCAL_ACCOUNT_ENVELOPE_VERSION = 2;

type RecordValue = Record<string, unknown>;
type Mutation = { key: string; raw: string | null };
const object = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const uidString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nullableString = (value: unknown): boolean => value === null || typeof value === 'string';
const nullableNumber = (value: unknown): boolean => value === null || finite(value);

/** 入力途中も保存するdraft。業務上の入力範囲・日付・必須入力の判定は行わない。 */
function validDraft(value: unknown): boolean {
  if (!object(value)) return false;
  // 既存draftの必須フィールドと型を再利用。補正や初期値へのフォールバックはしない。
  return Object.entries(INITIAL_ONBOARDING_DRAFT).every(([key, initial]) => {
    if (key === 'type') return value[key] === null || value[key] === 'exam' || value[key] === 'cert';
    if (key === 'certId' || key === 'autoFilledTargetHoursText' || key === 'examDate') {
      return nullableString(value[key]);
    }
    if (key === 'minDailyMinutes' || key === 'goalDailyMinutes') return nullableNumber(value[key]);
    return typeof initial === 'number' ? finite(value[key]) : typeof value[key] === typeof initial;
  });
}

function validSession(value: RecordValue): boolean {
  return uidString(value.sessionId) && finite(value.startAt) &&
    nullableNumber(value.stopAt) && typeof value.checkEnabled === 'boolean' &&
    Array.isArray(value.confirmations) && value.confirmations.every(finite);
}
function validEvent(value: RecordValue): boolean {
  return uidString(value.sessionId) && uidString(value.idempotencyKey) && finite(value.clientTimeMs) &&
    (value.action === 'start' || value.action === 'stop' || value.action === 'confirm') &&
    (value.action === 'start' ? typeof value.checkEnabled === 'boolean' :
      value.checkEnabled === undefined || typeof value.checkEnabled === 'boolean');
}
function validReplacement(key: string, value: RecordValue): boolean {
  // decodeURIComponentは壊れたキーでthrowする。呼出側でunknownとして扱う。
  return decodeURIComponent(key.slice(REPLACEMENT_PREFIX.length)) === value.uid &&
    uidString(value.expectedGoalId) && validDraft(value.draft) &&
    (value.committedGoalId === undefined || uidString(value.committedGoalId)) &&
    (value.oldSessionIds === undefined ||
      (Array.isArray(value.oldSessionIds) && value.oldSessionIds.every(uidString)));
}
function managedKey(key: string): boolean {
  return ARRAY_KEYS.includes(key) || SINGLE_KEYS.includes(key) ||
    key.startsWith(REPLACEMENT_PREFIX) || key.startsWith(SUBSCRIPTION_CACHE_PREFIX) ||
    key.startsWith(RELINK_INTENT_PREFIX) || key.startsWith(WEEKLY_SUMMARY_NOTICE_PREFIX);
}
function requireUid(uid: string): void {
  if (!uidString(uid)) throw new Error('local-account-invalid-uid');
}

/**
 * UID 欄の追加(f2ed71a、Phase 6)より前の形・onboarding:draft:v1 のように常に UID を
 * 持たない形(2026-11-29 ユーザー決定。problem P-179・P-194)の記録かどうか。
 * UID 欄が無い(undefined。空文字・別の型は含まない)うえ、UID 以外の形が正しいときだけ legacy とみなす。
 * legacy は「誰のものでもない」として ownership の判定・measuring・pendingRecords から外し、
 * ログアウト・削除の端末消去(cleanupLocalAccountData)を妨げない。端末からは消さない
 * (消去は purgeForeignLocalAccountData の役目)
 */
function isLegacyArrayItem(key: string, item: unknown): item is RecordValue {
  return object(item) && item.uid === undefined &&
    (key === TIMER_SESSIONS_STORAGE_KEY ? validSession(item) : validEvent(item));
}
/** autoStopNotice の reason(10-1c)。省略時は 'check_timeout' として扱う(過去の保存形式との互換) */
function validAutoStopNoticeReason(value: unknown): boolean {
  return value === undefined || value === 'check_timeout' || value === 'time_limit';
}
function isLegacySingleValue(key: string, value: RecordValue): boolean {
  if (value.uid !== undefined) return false;
  if (key === ONBOARDING_DRAFT_STORAGE_KEY) return validDraft(value);
  if (key === AUTO_STOP_NOTICE_STORAGE_KEY) {
    return finite(value.stoppedAt) && validAutoStopNoticeReason(value.reason);
  }
  return false;
}

/** 検査とcleanup計画は同じ純粋parserを通す。壊れ値を捨てる既存loaderは呼ばない。 */
function analyze(uid: string, entries: readonly RawEntry[]): {
  inspection: LocalAccountInspection;
  mutations: Mutation[];
} {
  requireUid(uid);
  const unknownKeys = new Set<string>();
  const seen = new Set<string>();
  const mutations: Mutation[] = [];
  let measuring = false;
  let pendingRecords = false;
  for (const [key, raw] of entries) {
    if (!managedKey(key)) continue;
    if (seen.has(key)) unknownKeys.add(key);
    seen.add(key);
    if (raw === null) continue;
    try {
      const value: unknown = JSON.parse(raw);
      if (ARRAY_KEYS.includes(key)) {
        if (!Array.isArray(value)) { unknownKeys.add(key); continue; }
        // legacy(UID 無し)は所有の判定から外す(他UIDの記録と同じく、本人の記録ではないため
        // 消さない。ただし unknown にはしない。problem P-179・P-194)
        const candidates = value.filter((item) => !isLegacyArrayItem(key, item));
        const valid = (item: unknown): item is RecordValue => object(item) && uidString(item.uid) &&
          (key === TIMER_SESSIONS_STORAGE_KEY ? validSession(item) : validEvent(item));
        if (!candidates.every(valid)) { unknownKeys.add(key); continue; }
        if (key === TIMER_SESSIONS_STORAGE_KEY) {
          measuring ||= candidates.some((item) => item.stopAt === null);
        } else {
          pendingRecords ||= candidates.some((item) => item.uid === uid);
        }
        const kept = value.filter((item) => isLegacyArrayItem(key, item) || item.uid !== uid);
        if (kept.length !== value.length) {
          mutations.push({ key, raw: kept.length ? JSON.stringify(kept) : null });
        }
        continue;
      }
      if (!object(value)) { unknownKeys.add(key); continue; }
      if (isLegacySingleValue(key, value)) continue;
      if (!uidString(value.uid)) { unknownKeys.add(key); continue; }
      let valid: boolean;
      if (key.startsWith(RELINK_INTENT_PREFIX)) {
        valid = parseRelinkIntent(key, raw) !== null;
      } else if (key.startsWith(SUBSCRIPTION_CACHE_PREFIX)) {
        valid = parseSubscriptionCache(key, raw) !== null;
      } else if (key.startsWith(WEEKLY_SUMMARY_NOTICE_PREFIX)) {
        valid = parseWeeklySummaryNotice(key, raw) !== null;
      } else if (key === DEVICE_TOKEN_META_STORAGE_KEY) {
        valid = finite(value.expiresAt);
      } else if (key === START_TOO_OLD_NOTICE_STORAGE_KEY) {
        // 10-1e: {uid} 以外のフィールドを持たない(uid は上の uidString(value.uid) で確認済み)
        valid = true;
      } else if (key.startsWith(REPLACEMENT_PREFIX)) {
        valid = validReplacement(key, value);
      } else {
        valid = value.version === LOCAL_ACCOUNT_ENVELOPE_VERSION &&
          (key === ONBOARDING_DRAFT_STORAGE_KEY ? validDraft(value.value) :
            object(value.value) && finite(value.value.stoppedAt) &&
              validAutoStopNoticeReason(value.value.reason));
      }
      if (!valid) { unknownKeys.add(key); continue; }
      if (value.uid === uid) mutations.push({ key, raw: null });
    } catch {
      unknownKeys.add(key);
    }
  }
  return {
    inspection: { ownership: unknownKeys.size ? 'unknown' : 'known', measuring,
      pendingRecords, unknownKeys: [...unknownKeys] },
    mutations,
  };
}

export function parseLocalAccountData(uid: string, entries: readonly RawEntry[]): LocalAccountInspection {
  return analyze(uid, entries).inspection;
}

/** 呼出側は全通常writerの停止と進行中書込の完了を保証し、blockを終了まで保持する。 */
async function readEntries(store: LocalAccountStore, guard: LocalAccountGuard): Promise<RawEntry[]> {
  await guard();
  const keys = await store.getAllKeys();
  await guard();
  const entries: RawEntry[] = [];
  for (const key of keys) {
    if (!managedKey(key)) continue;
    await guard();
    const raw = await store.getItem(key);
    await guard();
    entries.push([key, raw]);
  }
  return entries;
}

/** cloud処理より前に実行。unknownなら同期・cloud処理へ進まない。 */
export async function inspectLocalAccountData(
  uid: string, store: LocalAccountStore, guard: LocalAccountGuard,
): Promise<LocalAccountInspection> {
  requireUid(uid);
  const entries = await readEntries(store, guard);
  await guard();
  return parseLocalAccountData(uid, entries);
}

/**
 * acquireOperationBlock済みが前提。guardは対象UIDとblockの有効性を検証する。
 * 保存形式の移行・UIDの追認・同期・block取得は行わない。
 * 毎回再読込し、全対象の検査後に対象UIDだけ消去。失敗は伝播し再実行可能。
 * pendingRecordsの同期完了確認はcloud処理前の呼出側の責務。
 */
export async function cleanupLocalAccountData(
  uid: string, store: LocalAccountStore, guard: LocalAccountGuard,
): Promise<void> {
  requireUid(uid);
  const entries = await readEntries(store, guard);
  await guard();
  const { inspection, mutations } = analyze(uid, entries);
  if (inspection.ownership === 'unknown') throw new Error('local-account-data-unknown');
  if (inspection.measuring) throw new Error('local-account-data-measuring');
  for (const { key, raw } of mutations) {
    await guard();
    if (raw === null) await store.removeItem(key);
    else await store.setItem(key, raw);
    await guard();
  }
}

/**
 * ログインしたとき、ログイン中のアカウント(uid)以外の端末の記録を使う前に消す
 * (requirements 3-2「端末内の記録の持ち主」2026-11-29 決定。problem P-179・P-194)。
 * 対象は他アカウントの記録と、UID の無い legacy 記録(計測中・送信待ちを含む)。
 * 壊れていて持ち主を確認できない値も、本人のものと確認できないため消す。
 * 何も表示せず・ブロックせず、常に進む(cleanupLocalAccountData の「不明なら止める」とは逆の方針)。
 *
 * onboarding:draft:v1(ONBOARDING_DRAFT_STORAGE_KEY)は対象にしない: この保存は登録前の
 * 入力で、現在の実装(saveOnboardingDraft)は常に UID を持たない(特定のアカウントに属さない)。
 * 対象にすると「OK、登録する」の途中失敗時に一時保存を残す既存要件(requirements 4-5。
 * 2026-11-23 決定「入力(一時保存)は消さず」)を壊すおそれがある
 */
export async function purgeForeignLocalAccountData(
  uid: string, store: LocalAccountStore, guard: LocalAccountGuard,
): Promise<void> {
  requireUid(uid);
  await guard();
  const keys = await store.getAllKeys();
  await guard();
  for (const key of keys) {
    if (!managedKey(key) || key === ONBOARDING_DRAFT_STORAGE_KEY) continue;
    await guard();
    const raw = await store.getItem(key);
    await guard();
    if (raw === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      value = undefined;
    }
    if (ARRAY_KEYS.includes(key)) {
      if (!Array.isArray(value)) {
        await guard();
        await store.removeItem(key);
        await guard();
        continue;
      }
      const kept = value.filter((item) => object(item) && item.uid === uid);
      if (kept.length !== value.length) {
        await guard();
        if (kept.length) await store.setItem(key, JSON.stringify(kept));
        else await store.removeItem(key);
        await guard();
      }
      continue;
    }
    const owned = object(value) && (value as RecordValue).uid === uid;
    if (!owned) {
      await guard();
      await store.removeItem(key);
      await guard();
    }
  }
}
