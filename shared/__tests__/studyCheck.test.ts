import {
  aggregateEffectiveDailyStudyMinutes,
  aggregateEffectiveDailyStudyMs,
  type CheckedStudySession,
  findPendingCheckAt,
  nextUnansweredCheckAt,
  resolveSessionEnd,
  STUDY_CHECK_INTERVAL_MS,
  STUDY_CHECK_RESPONSE_WINDOW_MS,
  STUDY_TIME_LIMIT_MS,
  toEffectiveSession,
} from '../studyCheck';
import { aggregateDailyStudyMinutes } from '../studyTime';

const jst = (iso: string): number => Date.parse(`${iso}+09:00`);
const MIN = 60 * 1000;

const START = jst('2026-10-07T09:00:00');
/** k 回目の確認時刻(開始 + k × STUDY_CHECK_INTERVAL_MS。2026-12-09 に60分から120分へ変更。3-14) */
const checkAt = (k: number, startAt = START): number => startAt + k * STUDY_CHECK_INTERVAL_MS;

const session = (overrides: Partial<CheckedStudySession> = {}): CheckedStudySession => ({
  startAt: START,
  stopAt: null,
  checkEnabled: true,
  confirmations: [],
  ...overrides,
});

describe('確認の数値(requirements 3-2。2026-12-09 に間隔を60分から120分へ変更。3-14)', () => {
  it('確認は120分ごと、応答期限は10分', () => {
    expect(STUDY_CHECK_INTERVAL_MS).toBe(120 * MIN);
    expect(STUDY_CHECK_RESPONSE_WINDOW_MS).toBe(10 * MIN);
  });
});

describe('間隔・応答期限を引数で渡す場合(5-3e-2: 開発ビルドの短い値への切り替え)', () => {
  const SHORT_INTERVAL = 2 * MIN;
  const SHORT_WINDOW = 1 * MIN;
  const shortCheckAt = (k: number, startAt = START): number => startAt + k * SHORT_INTERVAL;

  it('resolveSessionEnd: 短い間隔・応答期限を渡すと、その値で無応答が確定し停止する', () => {
    const now = shortCheckAt(1) + SHORT_WINDOW + 1;
    expect(resolveSessionEnd(session(), now, SHORT_INTERVAL, SHORT_WINDOW)).toEqual({
      endAt: shortCheckAt(1),
      endReason: 'check_timeout',
    });
    // 引数を省略すると本番の値(120分)のままなので、この now ではまだ最初の確認にも達していない
    expect(resolveSessionEnd(session(), now)).toEqual({ endAt: now, endReason: 'running' });
  });

  it('findPendingCheckAt: 短い間隔での確認時刻〜応答期限(両端を含む)が応答待ちになる', () => {
    expect(findPendingCheckAt(session(), shortCheckAt(1), SHORT_INTERVAL, SHORT_WINDOW)).toBe(
      shortCheckAt(1),
    );
    expect(
      findPendingCheckAt(session(), shortCheckAt(1) + SHORT_WINDOW, SHORT_INTERVAL, SHORT_WINDOW),
    ).toBe(shortCheckAt(1));
    expect(
      findPendingCheckAt(session(), shortCheckAt(1) + SHORT_WINDOW + 1, SHORT_INTERVAL, SHORT_WINDOW),
    ).toBeNull();
    // 引数を省略すると本番の値(120分)のままなので、この時刻ではまだ確認が出ていない
    expect(findPendingCheckAt(session(), shortCheckAt(1))).toBeNull();
  });

  it('nextUnansweredCheckAt: 短い間隔で最初の確認時刻を返し、応答済みなら次の短い間隔の確認時刻を返す', () => {
    expect(nextUnansweredCheckAt(session(), SHORT_INTERVAL, SHORT_WINDOW)).toBe(shortCheckAt(1));
    expect(
      nextUnansweredCheckAt(
        session({ confirmations: [shortCheckAt(1) + 10 * 1000] }),
        SHORT_INTERVAL,
        SHORT_WINDOW,
      ),
    ).toBe(shortCheckAt(2));
    // 引数を省略すると本番の値(120分)のまま
    expect(nextUnansweredCheckAt(session())).toBe(checkAt(1));
  });
});

describe('resolveSessionEnd: 応答あり', () => {
  it('各確認に応答していれば手動停止の時刻まで計測する', () => {
    const stopAt = checkAt(3) + 20 * MIN;
    expect(
      resolveSessionEnd(
        session({
          stopAt,
          confirmations: [checkAt(1) + 1 * MIN, checkAt(2) + 9 * MIN, checkAt(3)],
        }),
        stopAt,
      ),
    ).toEqual({ endAt: stopAt, endReason: 'manual' });
  });

  it('応答期限ちょうど(確認 + 10分)の応答は有効', () => {
    const stopAt = checkAt(1) + 30 * MIN;
    expect(
      resolveSessionEnd(session({ stopAt, confirmations: [checkAt(1) + 10 * MIN] }), stopAt),
    ).toEqual({ endAt: stopAt, endReason: 'manual' });
  });

  it('計測中で全ての確認に応答していれば now まで計測中', () => {
    const now = checkAt(2) + 30 * MIN;
    expect(
      resolveSessionEnd(
        session({ confirmations: [checkAt(2) + 2 * MIN, checkAt(1) + 5 * MIN] }),
        now,
      ),
    ).toEqual({ endAt: now, endReason: 'running' });
  });
});

describe('resolveSessionEnd: 応答なし', () => {
  it('無応答の確認があれば、その確認を出した時刻で停止する(無応答の10分は加算しない)', () => {
    const now = checkAt(1) + 11 * MIN;
    expect(resolveSessionEnd(session(), now)).toEqual({
      endAt: checkAt(1),
      endReason: 'check_timeout',
    });
  });

  it('1回目は応答・2回目は無応答なら2回目の確認時刻で停止する', () => {
    const now = checkAt(5);
    expect(resolveSessionEnd(session({ confirmations: [checkAt(1) + 3 * MIN] }), now)).toEqual({
      endAt: checkAt(2),
      endReason: 'check_timeout',
    });
  });

  it('応答期限を1ミリ秒でも過ぎた応答・確認前の応答は無視する', () => {
    const now = checkAt(3);
    const late = checkAt(1) + 10 * MIN + 1;
    const early = checkAt(1) - 1;
    expect(resolveSessionEnd(session({ confirmations: [early, late] }), now)).toEqual({
      endAt: checkAt(1),
      endReason: 'check_timeout',
    });
  });

  it('開始前・前回の確認への応答で次の確認を満たすことはない', () => {
    const now = checkAt(2) + 11 * MIN;
    // checkAt(1)+5分 は1回目への応答。2回目(checkAt(2))には応答していない
    expect(
      resolveSessionEnd(session({ confirmations: [START - MIN, checkAt(1) + 5 * MIN] }), now),
    ).toEqual({
      endAt: checkAt(2),
      endReason: 'check_timeout',
    });
  });

  it('計測中で now が応答期限を過ぎていなければ未確定とし、停止扱いにしない', () => {
    expect(resolveSessionEnd(session(), checkAt(1) + 5 * MIN)).toEqual({
      endAt: checkAt(1) + 5 * MIN,
      endReason: 'running',
    });
    // 応答期限ちょうどはまだ応答できるため未確定
    expect(resolveSessionEnd(session(), checkAt(1) + 10 * MIN)).toEqual({
      endAt: checkAt(1) + 10 * MIN,
      endReason: 'running',
    });
    // 応答期限を過ぎたら確定
    expect(resolveSessionEnd(session(), checkAt(1) + 10 * MIN + 1)).toEqual({
      endAt: checkAt(1),
      endReason: 'check_timeout',
    });
  });

  it('停止時刻より前に無応答が確定していれば、手動停止より check_timeout を優先する', () => {
    const stopAt = checkAt(3) + 15 * MIN;
    expect(
      resolveSessionEnd(session({ stopAt, confirmations: [checkAt(1) + MIN] }), stopAt + 60 * MIN),
    ).toEqual({
      endAt: checkAt(2),
      endReason: 'check_timeout',
    });
  });
});

describe('resolveSessionEnd: 途中で停止', () => {
  it('最初の確認より前に停止した場合は確認なしで手動停止', () => {
    const stopAt = START + 59 * MIN;
    expect(resolveSessionEnd(session({ stopAt }), stopAt)).toEqual({
      endAt: stopAt,
      endReason: 'manual',
    });
  });

  it('確認時刻ちょうどに停止した場合、その確認は出ていないので手動停止', () => {
    const stopAt = checkAt(1);
    expect(resolveSessionEnd(session({ stopAt }), stopAt + 30 * MIN)).toEqual({
      endAt: stopAt,
      endReason: 'manual',
    });
  });

  it('確認の応答期限内(期限ちょうどを含む)に、応答せず手動停止した場合は手動停止の時刻', () => {
    const during = checkAt(1) + 5 * MIN;
    expect(resolveSessionEnd(session({ stopAt: during }), during + 60 * MIN)).toEqual({
      endAt: during,
      endReason: 'manual',
    });
    const atDeadline = checkAt(1) + 10 * MIN;
    expect(resolveSessionEnd(session({ stopAt: atDeadline }), atDeadline)).toEqual({
      endAt: atDeadline,
      endReason: 'manual',
    });
  });

  it('アプリが記録した自動停止(stopAt = 確認時刻)を再計算しても終了時刻は変わらない', () => {
    const recorded = toEffectiveSession(session(), checkAt(1) + 11 * MIN);
    expect(recorded).toEqual({ startAt: START, stopAt: checkAt(1) });
    expect(resolveSessionEnd(session({ stopAt: recorded.stopAt }), checkAt(5)).endAt).toBe(
      checkAt(1),
    );
  });
});

describe('resolveSessionEnd: 確認OFF', () => {
  it('確認なし・16時間未満は上限なし(応答がなくても停止しない)', () => {
    const now = START + 10 * 60 * MIN; // 10時間
    expect(resolveSessionEnd(session({ checkEnabled: false }), now)).toEqual({
      endAt: now,
      endReason: 'running',
    });
    const stopAt = START + 10 * 60 * MIN;
    expect(resolveSessionEnd(session({ checkEnabled: false, stopAt }), now + MIN)).toEqual({
      endAt: stopAt,
      endReason: 'manual',
    });
  });
});

describe('resolveSessionEnd: 16時間の上限(確認の ON/OFF に関係なく効く。2026-12-23 ユーザー決定)', () => {
  it('確認OFF・計測中・16時間ちょうどは time_limit(開始+16時間が停止時刻)', () => {
    const now = START + STUDY_TIME_LIMIT_MS;
    expect(resolveSessionEnd(session({ checkEnabled: false }), now)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS,
      endReason: 'time_limit',
    });
  });

  it('確認OFF・計測中・16時間を超えても停止時刻は開始+16時間に固定(now ではない)', () => {
    const now = START + STUDY_TIME_LIMIT_MS + 60 * MIN;
    expect(resolveSessionEnd(session({ checkEnabled: false }), now)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS,
      endReason: 'time_limit',
    });
  });

  it('確認OFF・16時間より前に手動停止したものは今どおり manual(上限の影響を受けない)', () => {
    const stopAt = START + (16 * 60 - 1) * MIN; // 16時間の1分前(15時間59分)
    const now = START + 20 * 60 * MIN;
    expect(resolveSessionEnd(session({ checkEnabled: false, stopAt }), now)).toEqual({
      endAt: stopAt,
      endReason: 'manual',
    });
  });

  it('確認OFF・16時間より後に手動停止したものは time_limit に置き換わる(実際には起きなかった延長分は数えない)', () => {
    const stopAt = START + 20 * 60 * MIN; // 20時間後に手動停止
    expect(resolveSessionEnd(session({ checkEnabled: false, stopAt }), stopAt)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS,
      endReason: 'time_limit',
    });
  });

  it('確認ON・すべての確認に応答し続けても16時間で time_limit になる', () => {
    // 120分ごとの確認(1〜8回目 = 2h,4h,...,16h)すべてに応答し、17時間経過時点で計測中
    const confirmations = Array.from({ length: 8 }, (_unused, index) => checkAt(index + 1) + MIN);
    const now = START + 17 * 60 * MIN;
    expect(resolveSessionEnd(session({ confirmations }), now)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS,
      endReason: 'time_limit',
    });
  });

  it('確認の時間切れが16時間より前にある場合は、それが優先する(今どおり check_timeout)', () => {
    // 1回目(2時間)の確認に無応答のまま、18時間後に手動停止(応答期限内の2時間10分より後)
    const stopAt = START + 18 * 60 * MIN;
    expect(resolveSessionEnd(session({ stopAt }), stopAt)).toEqual({
      endAt: checkAt(1),
      endReason: 'check_timeout',
    });
  });

  it('確認の時間切れの時刻がちょうど16時間に重なる場合は time_limit を優先する(10-1bのレビューの申し送り。境界)', () => {
    // 8回目(16時間ちょうど)より前の7回はすべて応答し、8回目だけ無応答のまま18時間後に手動停止
    // (8回目の応答期限 = 16時間10分 より後)。8回目の check_timeout の時刻は startAt+16時間と
    // ちょうど一致するため、time_limit に置き換わる(check_timeout にはならない)
    const confirmations = Array.from({ length: 7 }, (_unused, index) => checkAt(index + 1) + MIN);
    const stopAt = START + 18 * 60 * MIN;
    expect(resolveSessionEnd(session({ confirmations, stopAt }), stopAt)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS,
      endReason: 'time_limit',
    });
    // 念のため: 8回目の check_timeout の時刻そのものが startAt+16時間と一致することを確かめる
    expect(checkAt(8)).toBe(START + STUDY_TIME_LIMIT_MS);
  });

  it('確認の時間切れの時刻が16時間の1ミリ秒前なら check_timeout のまま(境界の反対側)', () => {
    // 間隔を16時間より1ミリ秒短くし、1回目(唯一の)確認の時刻が16時間の1ミリ秒前になるようにする
    const intervalMs = STUDY_TIME_LIMIT_MS - 1;
    const stopAt = START + 20 * 60 * MIN;
    expect(resolveSessionEnd(session({ stopAt }), stopAt, intervalMs)).toEqual({
      endAt: START + STUDY_TIME_LIMIT_MS - 1,
      endReason: 'check_timeout',
    });
  });
});

describe('resolveSessionEnd: 入力チェック', () => {
  it('不正な時刻・停止が開始より前・計測中で now が開始より前は RangeError', () => {
    expect(() => resolveSessionEnd(session({ startAt: NaN }), START)).toThrow(RangeError);
    expect(() => resolveSessionEnd(session(), Infinity)).toThrow(RangeError);
    expect(() => resolveSessionEnd(session({ stopAt: START - 1 }), START)).toThrow(RangeError);
    expect(() => resolveSessionEnd(session(), START - 1)).toThrow(RangeError);
    expect(() => resolveSessionEnd(session({ confirmations: [NaN] }), START)).toThrow(RangeError);
  });

  it('入力を変更しない', () => {
    const input = session({ confirmations: [checkAt(1) + MIN] });
    const snapshot = JSON.parse(JSON.stringify(input));
    resolveSessionEnd(input, checkAt(3));
    toEffectiveSession(input, checkAt(3));
    expect(input).toEqual(snapshot);
  });
});

describe('0:00 またぎ', () => {
  // 間隔120分(2026-12-09 に60分から変更。3-14)なので、22:00 開始で確認が 0:00 ちょうどになる
  const start = jst('2026-10-07T22:00:00');
  const midnight = jst('2026-10-08T00:00:00');

  it('確認に応答して 0:00 をまたいだ計測は 0:00 で分割して各日に加算する', () => {
    const stopAt = jst('2026-10-08T00:30:00');
    const s = session({ startAt: start, stopAt, confirmations: [jst('2026-10-08T00:02:00')] });
    expect(resolveSessionEnd(s, stopAt)).toEqual({ endAt: stopAt, endReason: 'manual' });
    expect(aggregateEffectiveDailyStudyMinutes([s], stopAt)).toEqual({
      '2026-10-07': 120,
      '2026-10-08': 30,
    });
  });

  it('0:00 の確認(22:00開始)に無応答なら 0:00 で停止し、当日分は加算しない', () => {
    const now = jst('2026-10-08T01:00:00');
    const s = session({ startAt: start });
    expect(resolveSessionEnd(s, now)).toEqual({ endAt: midnight, endReason: 'check_timeout' });
    expect(aggregateEffectiveDailyStudyMinutes([s], now)).toEqual({ '2026-10-07': 120 });
  });

  describe('0:00 判定(now = 0:00)で 23:55 の確認の応答期限(0:05)が来ていない場合', () => {
    // 間隔120分なので、21:55 開始で確認が 23:55 になる
    const startForCheckAt2355 = jst('2026-10-07T21:55:00'); // 確認は 23:55、期限は 0:05

    it('0:00 時点では未確定のため計測中とみなし、前日分は 0:00 まで加算する', () => {
      const s = session({ startAt: startForCheckAt2355 });
      expect(resolveSessionEnd(s, midnight)).toEqual({ endAt: midnight, endReason: 'running' });
      expect(aggregateEffectiveDailyStudyMinutes([s], midnight)).toEqual({ '2026-10-07': 125 });
    });

    it('後で無応答が確定すると停止時刻は 23:55 になり、再計算すると前日分は 120分・当日分は 0', () => {
      const s = session({ startAt: startForCheckAt2355 });
      const later = jst('2026-10-08T00:06:00');
      expect(resolveSessionEnd(s, later)).toEqual({
        endAt: jst('2026-10-07T23:55:00'),
        endReason: 'check_timeout',
      });
      expect(aggregateEffectiveDailyStudyMinutes([s], later)).toEqual({ '2026-10-07': 120 });
    });

    it('後で応答があれば計測は継続し、当日分にも加算される', () => {
      const s = session({ startAt: startForCheckAt2355, confirmations: [jst('2026-10-08T00:03:00')] });
      const later = jst('2026-10-08T00:20:00');
      expect(resolveSessionEnd(s, later)).toEqual({ endAt: later, endReason: 'running' });
      expect(aggregateEffectiveDailyStudyMinutes([s], later)).toEqual({
        '2026-10-07': 125,
        '2026-10-08': 20,
      });
    });
  });
});

describe('aggregateEffectiveDailyStudyMs / Minutes', () => {
  it('確認による停止を反映し、確認OFF・停止済みのセッションと合わせて日ごとに集計する', () => {
    const now = jst('2026-10-07T23:00:00');
    const sessions: CheckedStudySession[] = [
      // 確認ON・無応答: 9:00〜11:00 の120分のみ(本来の停止 12:00 ではなく 11:00 で停止)
      session({ startAt: START, stopAt: jst('2026-10-07T12:00:00') }),
      // 確認OFF: 13:00〜16:00 の180分
      session({
        startAt: jst('2026-10-07T13:00:00'),
        stopAt: jst('2026-10-07T16:00:00'),
        checkEnabled: false,
      }),
      // 確認ON・計測中で応答期限前: 20:00〜23:00(now) の180分(22:00 の確認に 22:05 で応答)
      session({ startAt: jst('2026-10-07T20:00:00'), confirmations: [jst('2026-10-07T22:05:00')] }),
    ];
    expect(aggregateEffectiveDailyStudyMs(sessions, now)).toEqual({ '2026-10-07': 480 * MIN });
    expect(aggregateEffectiveDailyStudyMinutes(sessions, now)).toEqual({ '2026-10-07': 480 });
  });

  it('確認OFFのみなら 2-1 の集計と同じ結果', () => {
    const now = jst('2026-10-08T02:00:00');
    const sessions: CheckedStudySession[] = [
      session({ startAt: jst('2026-10-07T20:00:00'), checkEnabled: false }),
    ];
    expect(aggregateEffectiveDailyStudyMinutes(sessions, now)).toEqual(
      aggregateDailyStudyMinutes(sessions, now),
    );
  });

  it('セッションなしは空', () => {
    expect(aggregateEffectiveDailyStudyMinutes([], START)).toEqual({});
  });
});

describe('境界の追加ケース(レビュー追加)', () => {
  it('無応答のまま応答期限 + 1ms に停止した場合は check_timeout(確認時刻で停止)', () => {
    const stopAt = checkAt(1) + 10 * MIN + 1;
    expect(resolveSessionEnd(session({ stopAt }), stopAt)).toEqual({
      endAt: checkAt(1),
      endReason: 'check_timeout',
    });
  });

  it('確認時刻ちょうどの応答は有効(計測中)', () => {
    const now = checkAt(1) + 30 * MIN;
    expect(resolveSessionEnd(session({ confirmations: [checkAt(1)] }), now)).toEqual({
      endAt: now,
      endReason: 'running',
    });
  });

  it('now = 0:00 ちょうどに確認が出る場合(22:00開始)は未確定で、前日分は 0:00 まで(120分)', () => {
    const start = jst('2026-10-07T22:00:00');
    const midnight = jst('2026-10-08T00:00:00');
    const s = session({ startAt: start });
    expect(resolveSessionEnd(s, midnight)).toEqual({ endAt: midnight, endReason: 'running' });
    expect(aggregateEffectiveDailyStudyMinutes([s], midnight)).toEqual({ '2026-10-07': 120 });
  });

  it('23:55 の確認に応答せず 0:03 に手動停止した場合は 0:03 まで記録(前日125分・当日3分)', () => {
    const s = session({
      startAt: jst('2026-10-07T21:55:00'),
      stopAt: jst('2026-10-08T00:03:00'),
    });
    const later = jst('2026-10-08T01:00:00');
    expect(resolveSessionEnd(s, later)).toEqual({
      endAt: jst('2026-10-08T00:03:00'),
      endReason: 'manual',
    });
    expect(aggregateEffectiveDailyStudyMinutes([s], later)).toEqual({
      '2026-10-07': 125,
      '2026-10-08': 3,
    });
  });

  it('確認OFFは日をまたぐ計測(16時間未満)でも停止せず、0:00 で分割して加算する', () => {
    const s = session({ startAt: jst('2026-10-07T20:00:00'), checkEnabled: false });
    const now = jst('2026-10-08T06:00:00'); // 10時間後(16時間未満)
    expect(resolveSessionEnd(s, now)).toEqual({ endAt: now, endReason: 'running' });
    expect(aggregateEffectiveDailyStudyMinutes([s], now)).toEqual({
      '2026-10-07': 240,
      '2026-10-08': 360,
    });
  });

  it('確認OFFで16時間を超えて日をまたいだ場合、超えた分は数えない(前日分+当日分 = 16時間ちょうど)', () => {
    const s = session({ startAt: jst('2026-10-07T20:00:00'), checkEnabled: false });
    const now = jst('2026-10-09T02:00:00'); // 30時間後(停止していなくても16時間で time_limit)
    expect(resolveSessionEnd(s, now)).toEqual({
      endAt: jst('2026-10-08T12:00:00'), // 開始(10-07 20:00) + 16時間
      endReason: 'time_limit',
    });
    expect(aggregateEffectiveDailyStudyMinutes([s], now)).toEqual({
      '2026-10-07': 240, // 20:00〜24:00
      '2026-10-08': 720, // 00:00〜12:00(time_limit)。10-09 分は数えない
    });
  });
});

describe('nextUnansweredCheckAt(5-2c: 通知を予約する確認の時刻を決める)', () => {
  it('応答がなければ1回目の確認時刻', () => {
    expect(nextUnansweredCheckAt(session())).toBe(checkAt(1));
  });

  it('確認OFFは null', () => {
    expect(nextUnansweredCheckAt(session({ checkEnabled: false }))).toBeNull();
  });

  it('1回目に応答していれば2回目の確認時刻(まだ先でもよい)', () => {
    expect(
      nextUnansweredCheckAt(session({ confirmations: [checkAt(1) + 2 * MIN] })),
    ).toBe(checkAt(2));
  });

  it('複数回応答していれば、その次の未応答の確認時刻', () => {
    expect(
      nextUnansweredCheckAt(
        session({ confirmations: [checkAt(1) + 1 * MIN, checkAt(2), checkAt(3) + 10 * MIN] }),
      ),
    ).toBe(checkAt(4));
  });

  it('無関係な時刻の応答(前回への応答・確認前)は数えない', () => {
    expect(
      nextUnansweredCheckAt(session({ confirmations: [START - MIN, checkAt(1) + 5 * MIN] })),
    ).toBe(checkAt(2));
  });
});

describe('findPendingCheckAt(5-2b: どのタブでも画面の上に重ねて「勉強中？」を表示する判定)', () => {
  it('確認時刻より前は null', () => {
    expect(findPendingCheckAt(session(), checkAt(1) - 1)).toBeNull();
  });

  it('確認時刻ちょうどから応答期限ちょうどまで(両端を含む)は応答待ち', () => {
    expect(findPendingCheckAt(session(), checkAt(1))).toBe(checkAt(1));
    expect(findPendingCheckAt(session(), checkAt(1) + 5 * MIN)).toBe(checkAt(1));
    expect(findPendingCheckAt(session(), checkAt(1) + 10 * MIN)).toBe(checkAt(1));
  });

  it('応答期限を過ぎたら応答待ちではない(resolveSessionEnd が check_timeout にする対象)', () => {
    expect(findPendingCheckAt(session(), checkAt(1) + 10 * MIN + 1)).toBeNull();
  });

  it('その確認に応答済みなら null', () => {
    expect(findPendingCheckAt(session({ confirmations: [checkAt(1) + 2 * MIN] }), checkAt(1) + 5 * MIN)).toBeNull();
  });

  it('前回の確認への応答は次の確認を満たさない(2回目は応答待ちのまま)', () => {
    expect(
      findPendingCheckAt(session({ confirmations: [checkAt(1) + 2 * MIN] }), checkAt(2) + 1 * MIN),
    ).toBe(checkAt(2));
  });

  it('確認OFFは常に null', () => {
    expect(findPendingCheckAt(session({ checkEnabled: false }), checkAt(1) + 5 * MIN)).toBeNull();
  });

  it('1回目に応答し2回目の応答待ちの最中は2回目の確認時刻を返す', () => {
    const confirmations = [checkAt(1) + 1 * MIN];
    expect(findPendingCheckAt(session({ confirmations }), checkAt(2) + 3 * MIN)).toBe(checkAt(2));
  });
});
