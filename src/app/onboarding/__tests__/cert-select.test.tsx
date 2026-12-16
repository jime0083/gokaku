import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import { OnboardingDraftProvider, useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import CertSelectScreen from '@/app/onboarding/cert-select';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace }),
}));

async function renderScreen() {
  const result = await render(
    <OnboardingDraftProvider>
      <CertSelectScreen />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('cert-search-input'));
  return result;
}

/**
 * 実際の流れ(前の画面で type: 'cert' を設定済み)を模してから CertSelectScreen を描画し、
 * draft.targetHoursText の変化を capture で受け取るためのラッパー
 * (資格を選んだ瞬間の目標勉強時間の自動入力は OnboardingDraftContext.updateDraft の中で
 * draft.type === 'cert' を前提に判定されるため。targetHoursAutoFill.ts 参照)
 */
function SetupWithCertType({ capture }: { capture: (targetHoursText: string) => void }) {
  const { draft, updateDraft } = useOnboardingDraft();
  const prepared = draft.type === 'cert';

  useEffect(() => {
    if (!prepared) {
      updateDraft({ type: 'cert' });
    }
  }, [prepared, updateDraft]);

  useEffect(() => {
    if (prepared) capture(draft.targetHoursText);
  }, [prepared, capture, draft.targetHoursText]);

  return prepared ? <CertSelectScreen /> : null;
}

async function renderScreenWithCertType(capture: (targetHoursText: string) => void) {
  const result = await render(
    <OnboardingDraftProvider>
      <SetupWithCertType capture={capture} />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('cert-search-input'));
  return result;
}

describe('CertSelectScreen(オンボーディング 2歩目・資格ルート。requirements 4-3)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('一覧は目安の上限が少ない順に表示され、「その他」が一番下にある', async () => {
    await renderScreen();
    // 最も上限が小さい資格(秘書検定2級。約30〜70時間)が、先頭固定4件の次にある
    expect(screen.getByTestId('cert-row-secretary-skill-2')).toBeOnTheScreen();
    expect(screen.getByTestId('cert-row-other')).toBeOnTheScreen();
  });

  it('先頭4件は ITパスポート・基本情報技術者・生成AIパスポート・情報セキュリティマネジメントの順で固定され、' +
    'その下は目安の上限が少ない順、一番下は「その他」(requirements 11「オンボーディングの修正」3、' +
    '2026-12-16 ユーザー決定)', async () => {
    await renderScreen();
    const rows = screen.getAllByTestId(/^cert-row-/);
    const ids = rows.map((row) => String(row.props.testID).replace('cert-row-', ''));

    expect(ids.slice(0, 4)).toEqual([
      'it-passport',
      'fundamental-information-technology-engineer',
      'generative-ai-passport',
      'information-security-management',
    ]);
    // 先頭4件の次は、残りの中で目安の上限が最も少ない秘書検定2級(約30〜70時間)
    expect(ids[4]).toBe('secretary-skill-2');
    // 「その他」は常に一番下
    expect(ids[ids.length - 1]).toBe('other');
    // 先頭4件・「その他」が重複して含まれていない
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('新しい2資格(生成AIパスポート・情報セキュリティマネジメント)が一覧に表示され、目安が「約30時間」「約150時間」', async () => {
    await renderScreen();
    expect(screen.getByTestId('cert-row-generative-ai-passport')).toHaveTextContent(
      '生成AIパスポート約30時間',
    );
    expect(screen.getByTestId('cert-row-information-security-management')).toHaveTextContent(
      '情報セキュリティマネジメント約150時間',
    );
  });

  it('生成AIパスポートを選ぶと、目標勉強時間の初期値が概算の上限(30)になる', async () => {
    let latest = '';
    await renderScreenWithCertType((text) => {
      latest = text;
    });
    await fireEvent.press(screen.getByTestId('cert-row-generative-ai-passport'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/target');
    expect(latest).toBe('30');
  });

  it('情報セキュリティマネジメントを選ぶと、目標勉強時間の初期値が概算の上限(150)になる', async () => {
    let latest = '';
    await renderScreenWithCertType((text) => {
      latest = text;
    });
    await fireEvent.press(screen.getByTestId('cert-row-information-security-management'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/target');
    expect(latest).toBe('150');
  });

  it('資格名で絞り込める(一部一致)', async () => {
    await renderScreen();
    await fireEvent.changeText(screen.getByTestId('cert-search-input'), '簿記');
    expect(screen.getByTestId('cert-row-bookkeeping-3')).toBeOnTheScreen();
    expect(screen.getByTestId('cert-row-bookkeeping-2')).toBeOnTheScreen();
    expect(screen.queryByTestId('cert-row-it-passport')).toBeNull();
    // 「その他」は絞り込み結果に関わらず常に表示される
    expect(screen.getByTestId('cert-row-other')).toBeOnTheScreen();
  });

  it('新しく足した資格も資格名で絞り込める(一部一致。既存の絞り込みに影響しない)', async () => {
    await renderScreen();
    await fireEvent.changeText(screen.getByTestId('cert-search-input'), '情報セキュリティ');
    expect(screen.getByTestId('cert-row-information-security-management')).toBeOnTheScreen();
    expect(screen.queryByTestId('cert-row-generative-ai-passport')).toBeNull();
    expect(screen.getByTestId('cert-row-other')).toBeOnTheScreen();
  });

  it('絞り込みで0件のときは案内文を表示し、「その他」は表示される', async () => {
    await renderScreen();
    await fireEvent.changeText(screen.getByTestId('cert-search-input'), '存在しない資格名');
    expect(screen.getByTestId('cert-search-no-results')).toBeOnTheScreen();
    expect(screen.getByTestId('cert-row-other')).toBeOnTheScreen();
  });

  it('資格をタップするとすぐ目標時間・試験日の画面へ進む(「次へ」ボタンなし。' +
    '9-0e: 概算のページを削除)', async () => {
    await renderScreen();
    expect(screen.queryByTestId('cert-select-next-button')).toBeNull();
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/target');
  });

  it('「その他」をタップすると資格名の入力欄が出て、未入力は次へが押せない', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('cert-row-other'));
    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    expect(screen.getByTestId('cert-select-next-button')).toBeDisabled();
    expect(screen.queryByTestId('cert-other-name-error')).toBeNull();
  });

  it('「その他」で51文字を超える入力はエラーを表示し、次へが押せない', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('cert-row-other'));
    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.changeText(screen.getByTestId('cert-other-name-input'), 'あ'.repeat(51));
    expect(screen.getByTestId('cert-other-name-error')).toBeOnTheScreen();
    expect(screen.getByTestId('cert-select-next-button')).toBeDisabled();
  });

  it('「その他」で有効な資格名を入力すると次へが押せて、目標時間・試験日の画面へ進む(概算はもともとない)', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('cert-row-other'));
    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.changeText(screen.getByTestId('cert-other-name-input'), '〇〇検定');
    expect(screen.queryByTestId('cert-other-name-error')).toBeNull();
    expect(screen.getByTestId('cert-select-next-button')).not.toBeDisabled();
    await fireEvent.press(screen.getByTestId('cert-select-next-button'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/target');
  });

  it('「その他」の入力欄から「一覧から選ぶ」で一覧表示に戻れる', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('cert-row-other'));
    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.press(screen.getByTestId('cert-other-back-to-list-button'));
    await waitFor(() => screen.getByTestId('cert-search-input'));
    expect(screen.getByTestId('cert-row-it-passport')).toBeOnTheScreen();
  });
});
