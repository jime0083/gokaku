import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, toJstDateKey } from '@shared/index';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import { OnboardingDraftProvider, useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import type { OnboardingDraft } from '@/features/onboarding/types';
import PaceScreen from '@/app/onboarding/pace';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace }),
}));

const todayKey = toJstDateKey(Date.now());

type SetupPatch = Partial<OnboardingDraft>;

/** テスト用: マウント時に draft をセットしてからペース確認画面を描画する(estimate.test.tsx と同じ考え方) */
function Setup({ patch }: { patch: SetupPatch }) {
  const { draft, updateDraft } = useOnboardingDraft();
  const prepared = draft.examDate === patch.examDate && draft.targetHoursText === patch.targetHoursText;

  useEffect(() => {
    if (!prepared) {
      updateDraft(patch);
    }
  }, [prepared, patch, updateDraft]);

  return prepared ? <PaceScreen /> : null;
}

async function renderScreen(patch: SetupPatch) {
  const result = await render(
    <OnboardingDraftProvider>
      <Setup patch={patch} />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('pace-question-text'));
  return result;
}

describe('PaceScreen(オンボーディング 8歩目。9-3f で rest-days を追加。requirements 4-4, mokuhyo.txt 3)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('届くケース(最低ペースの合計 = 目標。警告なし)', async () => {
    // 目標10時間(600分)、D=5日、最低2時間0分 → 合計10時間0分(100.0%。ちょうど届く)
    await renderScreen({
      type: 'exam',
      targetHoursText: '10',
      examDate: addDays(todayKey, 5),
      minDailyMinutes: 120,
      goalDailyMinutes: 180,
    });

    expect(screen.getByTestId('pace-exam-date-text').props.children).toContain('あと5日');
    expect(screen.getByTestId('pace-target-hours-text').props.children.join('')).toBe(
      '目標勉強時間: 10時間',
    );
    expect(screen.getByTestId('pace-min-line-text').props.children).toBe(
      '1日2時間0分 × 5日 = 10時間0分(目標の100.0%)',
    );
    expect(screen.getByTestId('pace-goal-line-text').props.children).toBe(
      '1日3時間0分 × 5日 = 15時間0分(目標の150.0%)',
    );
    expect(screen.queryByTestId('pace-warning-text')).toBeNull();
    // 休みの曜日を選んでいないときは「勉強する日: …」を出さない(requirements 4-4, problem P-240)
    expect(screen.queryByTestId('pace-study-days-text')).toBeNull();
  });

  it('届かないケース(最低ペースの合計 < 目標。警告と必要な1日時間を表示)', async () => {
    // 目標20時間(1200分)、D=5日、最低2時間0分 → 合計10時間0分(50.0%。届かない)
    // 必要な1日の時間 = 1200 ÷ 5 を10分単位に切り上げ = 240分 = 4時間0分
    await renderScreen({
      type: 'exam',
      targetHoursText: '20',
      examDate: addDays(todayKey, 5),
      minDailyMinutes: 120,
      goalDailyMinutes: 240,
    });

    expect(screen.getByTestId('pace-target-hours-text').props.children.join('')).toBe(
      '目標勉強時間: 20時間',
    );
    expect(screen.getByTestId('pace-min-line-text').props.children).toBe(
      '1日2時間0分 × 5日 = 10時間0分(目標の50.0%)',
    );
    expect(screen.getByTestId('pace-warning-text')).toHaveTextContent(
      '目標達成には1日4時間0分必要です',
    );
  });

  it('「修正する」を押すと休みの曜日の画面(1つ前。9-3f で rest-days を追加)に戻る', async () => {
    await renderScreen({
      type: 'exam',
      targetHoursText: '10',
      examDate: addDays(todayKey, 5),
      minDailyMinutes: 120,
      goalDailyMinutes: 180,
    });

    await fireEvent.press(screen.getByTestId('pace-fix-button'));
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/rest-days');
  });

  it('戻る(StepScreen)も休みの曜日の画面に戻る', async () => {
    await renderScreen({
      type: 'exam',
      targetHoursText: '10',
      examDate: addDays(todayKey, 5),
      minDailyMinutes: 120,
      goalDailyMinutes: 180,
    });

    await fireEvent.press(screen.getByTestId('pace-back-button'));
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/rest-days');
  });

  // 「OK、登録する」の登録処理(Sign in with Apple → users作成 → 保存 → デバイストークン → 課金画面)は
  // 3-5c-2 で実装した(registerGoalFlow.ts)。このファイルは OnboardingDraftProvider だけを使う軽量な
  // 画面テストのため、Apple・Firebase 呼び出しをモックしていない。登録の流れのテストは
  // register.test.tsx(renderRouter でアプリ全体を起動するテスト)・registerGoalFlow.test.ts
  // (ユニットテスト)で行う
});

describe('PaceScreen の休みの曜日の反映(9-3f。requirements 11「9-3 の詳しい仕様」・mokuhyo.txt 3)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('休みの曜日を選ぶと、ペースの D(日数)がその分だけ減る', async () => {
    // D(今日から試験日の前日まで)を7日間にすると、どの曜日も今日の実際の曜日に関わらず
    // ちょうど1回だけ含まれる。月曜(1)を休みにすると D=6日になる
    await renderScreen({
      type: 'exam',
      targetHoursText: '10',
      examDate: addDays(todayKey, 7),
      minDailyMinutes: 120,
      goalDailyMinutes: 180,
      restWeekdays: [1],
    });

    // 「あと○日」は暦の日数のまま(休みの曜日で減らさない)
    expect(screen.getByTestId('pace-exam-date-text').props.children).toContain('あと7日');
    expect(screen.getByTestId('pace-min-line-text').props.children).toBe(
      '1日2時間0分 × 6日 = 12時間0分(目標の120.0%)',
    );
    expect(screen.queryByTestId('pace-no-study-days-text')).toBeNull();
    // 「勉強する日: ○日(休みの曜日 ○日を除く)」(D=6日、暦7日のうち休み1日。requirements 4-4, problem P-240)
    expect(screen.getByTestId('pace-study-days-text').props.children).toBe(
      '勉強する日: 6日(休みの曜日 1日を除く)',
    );
  });

  it('7曜日すべてを休みにすると「勉強する曜日がありません」と出て、ペースの計算は出さない(登録は今どおりできる)', async () => {
    await renderScreen({
      type: 'exam',
      targetHoursText: '10',
      examDate: addDays(todayKey, 5),
      minDailyMinutes: 120,
      goalDailyMinutes: 180,
      restWeekdays: [0, 1, 2, 3, 4, 5, 6],
    });

    // 「あと○日」は暦の日数のまま(休みの曜日で減らさない。requirements 629 と同じ考え方)
    expect(screen.getByTestId('pace-exam-date-text').props.children).toContain('あと5日');
    expect(screen.getByTestId('pace-no-study-days-text')).toHaveTextContent(
      '勉強する曜日がありません。判定・X への投稿は行われません。',
    );
    expect(screen.queryByTestId('pace-min-line-text')).toBeNull();
    expect(screen.queryByTestId('pace-goal-line-text')).toBeNull();
    expect(screen.queryByTestId('pace-warning-text')).toBeNull();
    expect(screen.getByTestId('pace-register-button')).not.toBeDisabled();
    // 7曜日すべて休みでも「勉強する日: 0日(休みの曜日 ○日を除く)」を出す(D=0。requirements 4-4, problem P-240)
    expect(screen.getByTestId('pace-study-days-text').props.children).toBe(
      '勉強する日: 0日(休みの曜日 5日を除く)',
    );
  });
});
