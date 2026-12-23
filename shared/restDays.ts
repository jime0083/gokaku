/**
 * 勉強日の「休みの曜日」設定(requirements 11「9-3 の詳しい仕様」・9-3-0 の決定(案A))。
 *
 * データの形:
 * - 目標の restSchedule: Array<{ from: 日付(日本時間), weekdays: number[] }>
 *   (0=日〜6=土・重なりなし・昇順・0〜7個)。from の昇順に並ぶ(古い記録から新しい記録へ)
 * - ある日が休みかは「from がその日以前の最後の記録の weekdays にその日の曜日があるか」
 * - フィールドがない(restSchedule が undefined の)目標は休みなし
 *
 * 変更の反映:
 * - 変更は { from: 明日, weekdays } を末尾に足す。最後の記録の from がすでに明日なら置き換える
 *   (過去の記録は変えない)。変わらない(翌日時点の休みの曜日が変わらない)なら何も足さない
 * - 登録時に選んだ休みを「開始日」から効かせる処理(最初の記録の作成)は、このモジュールの範囲外
 *   (9-3e アプリの書き込みで行う)
 */

import { addDays, type DateKey, diffDays, isValidDateKey, JST_OFFSET_MS, jstStartOfDay } from './date';

/** 日本時間の曜日(0=日〜6=土) */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** ある日以降に適用する休みの曜日の設定 */
export type RestScheduleEntry = {
  /** この設定が効き始める日(日本時間)。この日を含めて以降の日に適用する */
  readonly from: DateKey;
  /** 休みの曜日(0=日〜6=土)。重なりなし・昇順・0〜7個。空配列は休みなし */
  readonly weekdays: readonly Weekday[];
};

/** 目標の restSchedule。from の昇順に並ぶ(古い記録から新しい記録へ) */
export type RestSchedule = readonly RestScheduleEntry[];

/**
 * restSchedule の配列長の上限(技術的な上限。メインエージェントの最終確認が必要)。
 * 1件あたりの大きさは 'YYYY-MM-DD'(10文字)+ 最大7個の0〜6の数値程度でごく小さく、
 * Firestore のドキュメント上限(1MiB)には遠く及ばない。この上限は「ドキュメントが大きくなりすぎない
 * こと」ではなく、バグや誤操作で無制限に追記され続けることを防ぐための歯止めとして設ける。
 * 変更は1日1回しか追記されない(同日中の複数回の変更は末尾の置き換えになる)ため、500件あれば
 * 毎日休みの曜日を変え続けても1年半以上は壊れずに保存できる、十分に余裕のある値として 500 とする。
 */
export const REST_SCHEDULE_MAX_ENTRIES = 500;

function isWeekday(value: unknown): value is Weekday {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
}

/** weekdays の検査: 0〜6 の整数・重なりなし・昇順・0〜7個 */
export function isValidWeekdays(value: unknown): value is readonly Weekday[] {
  if (!Array.isArray(value) || value.length > 7) return false;
  return value.every((item, index) => {
    if (!isWeekday(item)) return false;
    if (index === 0) return true;
    // 重なりなし・昇順(狭義単調増加であれば両方満たす)
    return item > (value[index - 1] as number);
  });
}

function isRestScheduleEntryShape(value: unknown): value is { from: unknown; weekdays: unknown } {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && Reflect.ownKeys(value).length === 2
    && Object.prototype.hasOwnProperty.call(value, 'from')
    && Object.prototype.hasOwnProperty.call(value, 'weekdays');
}

/** restSchedule の検査: from が日付として正しく昇順(重複不可)・件数の上限・各 weekdays の検査 */
export function isValidRestSchedule(value: unknown): value is RestSchedule {
  if (!Array.isArray(value) || value.length > REST_SCHEDULE_MAX_ENTRIES) return false;
  let previousFrom: DateKey | undefined;
  for (const candidate of value) {
    if (!isRestScheduleEntryShape(candidate)) return false;
    const { from, weekdays } = candidate;
    if (typeof from !== 'string' || !isValidDateKey(from)) return false;
    if (!isValidWeekdays(weekdays)) return false;
    if (previousFrom !== undefined && diffDays(previousFrom, from) <= 0) return false;
    previousFrom = from;
  }
  return true;
}

function assertDateKeyArg(date: DateKey, name: string): void {
  if (!isValidDateKey(date)) {
    throw new RangeError(`${name} は実在する 'YYYY-MM-DD' である必要があります: ${date}`);
  }
}

/**
 * schedule を受け取る公開関数の入口で呼ぶ(dailyJudgement.ts の assertGoal と同じ設計)。
 * undefined(フィールドなし=休みなし)はそのまま許すが、それ以外は isValidRestSchedule を
 * 通らない値(from の並びが壊れている・重複・不正な weekdays 等)を RangeError にする。
 * 呼び出し側が検査を怠った値を黙って使う(末尾の要素を無条件に信用する等)と、
 * 並びが壊れた restSchedule で判定・投稿を逃れられてしまうため、ここで必ず止める。
 */
function assertRestSchedule(schedule: RestSchedule | undefined, name: string): void {
  if (schedule === undefined) return;
  if (!isValidRestSchedule(schedule)) {
    throw new RangeError(`${name} は undefined か、正しい restSchedule である必要があります: ${JSON.stringify(schedule)}`);
  }
}

/** 日本時間の曜日(0=日〜6=土)。weeklySummary.ts の mondayOfWeek と同じ手法 */
export function jstWeekday(date: DateKey): Weekday {
  assertDateKeyArg(date, 'date');
  return new Date(jstStartOfDay(date) + JST_OFFSET_MS).getUTCDay() as Weekday;
}

/** ある日に適用される休みの曜日(from がその日以前の最後の記録の weekdays)。該当する記録がなければ空配列(休みなし) */
export function restWeekdaysOn(schedule: RestSchedule | undefined, date: DateKey): readonly Weekday[] {
  assertDateKeyArg(date, 'date');
  assertRestSchedule(schedule, 'schedule');
  if (!schedule || schedule.length === 0) return [];
  let applicable: RestScheduleEntry | undefined;
  for (const candidate of schedule) {
    if (diffDays(candidate.from, date) >= 0) {
      applicable = candidate;
    }
  }
  return applicable ? applicable.weekdays : [];
}

/** その日(日本時間)が休みの日か */
export function isRestDay(schedule: RestSchedule | undefined, date: DateKey): boolean {
  assertRestSchedule(schedule, 'schedule');
  const weekday = jstWeekday(date);
  return restWeekdaysOn(schedule, date).includes(weekday);
}

/** from〜to(両端含む・日本時間)のうち、休みの日ではない日数。to が from より前なら 0 */
export function countNonRestDays(schedule: RestSchedule | undefined, from: DateKey, to: DateKey): number {
  assertDateKeyArg(from, 'from');
  assertDateKeyArg(to, 'to');
  assertRestSchedule(schedule, 'schedule');
  const totalDays = diffDays(from, to) + 1;
  if (totalDays <= 0) return 0;
  let count = 0;
  for (let index = 0; index < totalDays; index += 1) {
    if (!isRestDay(schedule, addDays(from, index))) {
      count += 1;
    }
  }
  return count;
}

function sameWeekdays(a: readonly Weekday[], b: readonly Weekday[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * 休みの曜日の変更を追加する(翌日から効く)。
 * today(日本時間の今日)の翌日を from として { from, weekdays } を末尾に足す。
 * 最後の記録の from がすでに翌日なら(同日中の複数回の変更)その記録を置き換える(過去の記録は変えない)。
 * 翌日時点で適用される休みの曜日が変更後も変わらないなら、何も足さず元の schedule をそのまま返す。
 */
export function appendRestScheduleChange(
  schedule: RestSchedule | undefined,
  today: DateKey,
  weekdays: readonly Weekday[],
): RestSchedule {
  assertDateKeyArg(today, 'today');
  assertRestSchedule(schedule, 'schedule');
  if (!isValidWeekdays(weekdays)) {
    throw new RangeError(`weekdays が不正です: ${JSON.stringify(weekdays)}`);
  }
  const current = schedule ?? [];
  const tomorrow = addDays(today, 1);
  const normalized: readonly Weekday[] = [...weekdays];

  if (sameWeekdays(restWeekdaysOn(current, tomorrow), normalized)) {
    return current;
  }

  const last = current[current.length - 1];
  if (last && last.from === tomorrow) {
    return [...current.slice(0, -1), { from: tomorrow, weekdays: normalized }];
  }
  if (last && diffDays(last.from, tomorrow) < 0) {
    // today が最後の記録の from より前(呼び出し側の時刻の扱いの誤り)。過去の記録を壊さない。
    throw new RangeError(
      `today(${today})の翌日(${tomorrow})が、既存の最後の記録(${last.from})より前です`,
    );
  }
  return [...current, { from: tomorrow, weekdays: normalized }];
}
