import {
  appendRestScheduleChange,
  countNonRestDays,
  isRestDay,
  isValidRestSchedule,
  isValidWeekdays,
  jstWeekday,
  restWeekdaysOn,
  REST_SCHEDULE_MAX_ENTRIES,
  type RestSchedule,
} from '../restDays';

describe('jstWeekday: 日本時間の曜日(0=日〜6=土)', () => {
  it.each([
    ['2026-01-01', 4], // 木曜
    ['2026-01-31', 6], // 土曜(月末)
    ['2026-02-01', 0], // 日曜(月またぎの翌日)
    ['2024-02-28', 3], // 水曜
    ['2024-02-29', 4], // 木曜(うるう年の2/29)
    ['2024-03-01', 5], // 金曜(うるう年の2/29の翌日)
    ['2026-12-31', 4], // 木曜(年末)
    ['2027-01-01', 5], // 金曜(年またぎの翌日)
  ])('%s の曜日は %i', (date, expected) => {
    expect(jstWeekday(date)).toBe(expected);
  });

  it('実在しない日付は RangeError', () => {
    expect(() => jstWeekday('2026-02-30')).toThrow(RangeError);
    expect(() => jstWeekday('invalid')).toThrow(RangeError);
  });
});

describe('isValidWeekdays: 0〜6・重なりなし・昇順・0〜7個', () => {
  it.each([
    [[]],
    [[0]],
    [[0, 1, 2, 3, 4, 5, 6]],
    [[1, 3, 5]],
  ])('正しい値を受理する: %p', (value) => {
    expect(isValidWeekdays(value)).toBe(true);
  });

  it.each([
    [[6, 0]], // 昇順でない
    [[0, 0]], // 重なり(重複)
    [[-1]], // 範囲外
    [[7]], // 範囲外
    [[0, 1, 2, 3, 4, 5, 6, 0]], // 8個(範囲外の重複)
    [[0.5]], // 整数でない
    ['0,1'],
    [null],
    [undefined],
    [{}],
  ])('不正な値を拒否する: %p', (value) => {
    expect(isValidWeekdays(value)).toBe(false);
  });
});

describe('isValidRestSchedule: from が日付として正しく昇順・件数の上限', () => {
  it('空配列・正しい配列を受理する', () => {
    expect(isValidRestSchedule([])).toBe(true);
    expect(isValidRestSchedule([
      { from: '2026-10-01', weekdays: [0, 6] },
      { from: '2026-11-01', weekdays: [] },
    ])).toBe(true);
  });

  it.each([
    [null],
    [undefined],
    [{}],
    ['not-an-array'],
    [[{ from: '2026-02-30', weekdays: [0] }]], // 実在しない日付
    [[{ from: 'invalid', weekdays: [0] }]],
    [[{ from: '2026-10-01', weekdays: [7] }]], // weekdays 不正
    [[{ from: '2026-10-01', weekdays: [0], extra: 1 }]], // 余分な項目
    [[{ from: '2026-10-01' }]], // weekdays 欠落
    [[{ weekdays: [0] }]], // from 欠落
    [[
      { from: '2026-11-01', weekdays: [0] },
      { from: '2026-10-01', weekdays: [1] },
    ]], // 昇順でない
    [[
      { from: '2026-10-01', weekdays: [0] },
      { from: '2026-10-01', weekdays: [1] },
    ]], // from の重複
  ])('不正な値を拒否する: %p', (value) => {
    expect(isValidRestSchedule(value)).toBe(false);
  });

  it('件数が上限を超えると拒否する', () => {
    const base = '2020-01-01';
    const tooMany = Array.from({ length: REST_SCHEDULE_MAX_ENTRIES + 1 }, (_unused, index) => ({
      from: new Date(Date.UTC(2020, 0, 1) + index * 86400000).toISOString().slice(0, 10),
      weekdays: [] as number[],
    }));
    expect(isValidRestSchedule(tooMany)).toBe(false);
    expect(isValidRestSchedule(tooMany.slice(0, REST_SCHEDULE_MAX_ENTRIES))).toBe(true);
    expect(base).toBe('2020-01-01');
  });
});

describe('restWeekdaysOn / isRestDay: ある日の休みの曜日・休みの判断', () => {
  const schedule: RestSchedule = [
    { from: '2026-10-01', weekdays: [0, 6] }, // 日・土が休み
    { from: '2026-11-15', weekdays: [1] }, // 以降は月曜のみ休み
  ];

  it('フィールドなし(undefined)は常に休みなし', () => {
    expect(restWeekdaysOn(undefined, '2026-10-10')).toEqual([]);
    expect(isRestDay(undefined, '2026-10-10')).toBe(false); // 2026-10-10は土曜
  });

  it('最初の記録の from より前の日は休みなし', () => {
    expect(restWeekdaysOn(schedule, '2026-09-30')).toEqual([]);
    expect(isRestDay(schedule, '2026-09-26')).toBe(false); // 土曜だが記録適用前
  });

  it('最初の記録が適用される期間は日・土が休み', () => {
    expect(restWeekdaysOn(schedule, '2026-10-03')).toEqual([0, 6]);
    expect(isRestDay(schedule, '2026-10-03')).toBe(true); // 土曜
    expect(isRestDay(schedule, '2026-10-04')).toBe(true); // 日曜
    expect(isRestDay(schedule, '2026-10-05')).toBe(false); // 月曜
  });

  it('2件目の記録の from 当日から切り替わる', () => {
    expect(restWeekdaysOn(schedule, '2026-11-14')).toEqual([0, 6]);
    expect(restWeekdaysOn(schedule, '2026-11-15')).toEqual([1]);
    expect(isRestDay(schedule, '2026-11-14')).toBe(true); // 土曜・旧設定
    expect(isRestDay(schedule, '2026-11-15')).toBe(false); // 日曜だが新設定は月曜のみ
    expect(isRestDay(schedule, '2026-11-16')).toBe(true); // 月曜・新設定
  });

  it('全曜日休み(7個)も扱える', () => {
    const allRest: RestSchedule = [{ from: '2026-10-01', weekdays: [0, 1, 2, 3, 4, 5, 6] }];
    for (const date of ['2026-10-05', '2026-10-06', '2026-10-11']) {
      expect(isRestDay(allRest, date)).toBe(true);
    }
  });
});

describe('countNonRestDays: 期間の休みでない日数', () => {
  it('休みの設定がなければ日数そのもの', () => {
    expect(countNonRestDays(undefined, '2026-10-01', '2026-10-07')).toBe(7);
  });

  it('休みの曜日の分だけ引かれる(1週間・土日休み)', () => {
    const schedule: RestSchedule = [{ from: '2026-10-01', weekdays: [0, 6] }];
    // 2026-10-01(木)〜2026-10-07(水): 休みは 10/3(土)・10/4(日) の2日
    expect(countNonRestDays(schedule, '2026-10-01', '2026-10-07')).toBe(5);
  });

  it('期間の途中で休みの曜日が変わる場合も反映する', () => {
    const schedule: RestSchedule = [
      { from: '2026-10-01', weekdays: [0, 6] },
      { from: '2026-11-15', weekdays: [] }, // 以降は休みなし
    ];
    // 10/1〜11/30の全日数のうち、11/15より前の土日だけが休み
    const total = countNonRestDays(schedule, '2026-10-01', '2026-11-30');
    const restCountBefore1115 = ['2026-10-03', '2026-10-04', '2026-10-10', '2026-10-11',
      '2026-10-17', '2026-10-18', '2026-10-24', '2026-10-25', '2026-10-31', '2026-11-01',
      '2026-11-07', '2026-11-08', '2026-11-14'].length;
    const totalDays = 61; // 10月31日+11月30日
    expect(total).toBe(totalDays - restCountBefore1115);
  });

  it('to が from より前なら 0', () => {
    expect(countNonRestDays(undefined, '2026-10-07', '2026-10-01')).toBe(0);
  });

  it('同じ日(from===to)は1日として数える', () => {
    expect(countNonRestDays(undefined, '2026-10-01', '2026-10-01')).toBe(1);
    const allRest: RestSchedule = [{ from: '2026-10-01', weekdays: [0, 1, 2, 3, 4, 5, 6] }];
    expect(countNonRestDays(allRest, '2026-10-01', '2026-10-01')).toBe(0);
  });
});

describe('appendRestScheduleChange: 変更の追加・置き換え', () => {
  it('フィールドなしから最初の変更を翌日からの記録として足す', () => {
    const result = appendRestScheduleChange(undefined, '2026-10-10', [0, 6]);
    expect(result).toEqual([{ from: '2026-10-11', weekdays: [0, 6] }]);
  });

  it('同じ日に2回変更すると、最後の記録(翌日分)を置き換える(過去の記録は変えない)', () => {
    const first = appendRestScheduleChange(undefined, '2026-10-10', [0, 6]);
    const second = appendRestScheduleChange(first, '2026-10-10', [1]);
    expect(second).toEqual([{ from: '2026-10-11', weekdays: [1] }]);
  });

  it('別の日の変更は新しい記録として末尾に足す。過去の記録はそのまま残る', () => {
    const first = appendRestScheduleChange(undefined, '2026-10-01', [0, 6]);
    const second = appendRestScheduleChange(first, '2026-11-14', [1]);
    expect(second).toEqual([
      { from: '2026-10-02', weekdays: [0, 6] },
      { from: '2026-11-15', weekdays: [1] },
    ]);
    // 過去の記録(1件目)は変わらない
    expect(second[0]).toEqual(first[0]);
  });

  it('翌日時点の休みの曜日が変わらないなら何も足さない(同じ配列を返す)', () => {
    const base: RestSchedule = [{ from: '2026-10-02', weekdays: [0, 6] }];
    const result = appendRestScheduleChange(base, '2026-10-10', [0, 6]);
    expect(result).toBe(base);
  });

  it('休みなしの状態で休みなしを選んでも何も足さない', () => {
    const result = appendRestScheduleChange(undefined, '2026-10-10', []);
    expect(result).toEqual([]);
  });

  it('不正な weekdays は RangeError', () => {
    const invalidA = [7] as unknown as RestSchedule[number]['weekdays'];
    const invalidB = [1, 0] as unknown as RestSchedule[number]['weekdays'];
    expect(() => appendRestScheduleChange(undefined, '2026-10-10', invalidA)).toThrow(RangeError);
    expect(() => appendRestScheduleChange(undefined, '2026-10-10', invalidB)).toThrow(RangeError);
  });

  it('不正な today は RangeError', () => {
    expect(() => appendRestScheduleChange(undefined, '2026-02-30', [0])).toThrow(RangeError);
  });

  it('today の翌日が既存の最後の記録より前なら RangeError(過去の記録を壊さない)', () => {
    const schedule: RestSchedule = [{ from: '2026-11-15', weekdays: [1] }];
    expect(() => appendRestScheduleChange(schedule, '2026-10-10', [2])).toThrow(RangeError);
  });
});

describe('検査(isValidRestSchedule)を通っていない schedule を信用しない', () => {
  // from の並びが壊れている(末尾が過去・全曜日休み)。末尾を無条件に信用すると
  // どの日も休みと判定され、判定・投稿を逃れられてしまう(セキュリティ確認での指摘)。
  const outOfOrder = [
    { from: '2026-11-15', weekdays: [2] },
    { from: '2000-01-01', weekdays: [0, 1, 2, 3, 4, 5, 6] },
  ] as unknown as RestSchedule;
  const duplicateFrom = [
    { from: '2026-10-01', weekdays: [0] },
    { from: '2026-10-01', weekdays: [1] },
  ] as unknown as RestSchedule;
  const invalidWeekdaysInEntry = [
    { from: '2026-10-01', weekdays: [7] },
  ] as unknown as RestSchedule;

  it.each([
    ['from の並びが壊れている(末尾が過去)', outOfOrder],
    ['from が重複している', duplicateFrom],
    ['エントリの weekdays が不正', invalidWeekdaysInEntry],
  ])('%s: restWeekdaysOn は RangeError', (_label, schedule) => {
    expect(() => restWeekdaysOn(schedule, '2026-12-01')).toThrow(RangeError);
  });

  it.each([
    ['from の並びが壊れている(末尾が過去)', outOfOrder],
    ['from が重複している', duplicateFrom],
    ['エントリの weekdays が不正', invalidWeekdaysInEntry],
  ])('%s: isRestDay は RangeError', (_label, schedule) => {
    expect(() => isRestDay(schedule, '2026-12-01')).toThrow(RangeError);
  });

  it.each([
    ['from の並びが壊れている(末尾が過去)', outOfOrder],
    ['from が重複している', duplicateFrom],
    ['エントリの weekdays が不正', invalidWeekdaysInEntry],
  ])('%s: countNonRestDays は RangeError', (_label, schedule) => {
    expect(() => countNonRestDays(schedule, '2026-12-01', '2026-12-07')).toThrow(RangeError);
  });

  it.each([
    ['from の並びが壊れている(末尾が過去)', outOfOrder],
    ['from が重複している', duplicateFrom],
    ['エントリの weekdays が不正', invalidWeekdaysInEntry],
  ])('%s: appendRestScheduleChange は RangeError', (_label, schedule) => {
    expect(() => appendRestScheduleChange(schedule, '2026-12-01', [0])).toThrow(RangeError);
  });

  it('末尾(壊れた「大昔・全曜日休み」)が採用されてどの日も休みになることはない', () => {
    // 修正前の再現手順そのもの: 末尾を無条件に信用すると isRestDay が常に true になっていた
    expect(() => isRestDay(outOfOrder, '2026-12-25')).toThrow(RangeError);
  });

  it('undefined(フィールドなし)はそのまま休みなしとして扱える(回帰確認)', () => {
    expect(() => restWeekdaysOn(undefined, '2026-12-01')).not.toThrow();
    expect(isRestDay(undefined, '2026-12-01')).toBe(false);
    expect(countNonRestDays(undefined, '2026-12-01', '2026-12-07')).toBe(7);
  });
});
