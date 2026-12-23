import { cleanup, render, screen, within } from '@testing-library/react-native';

import type { WeeklySummaryOk } from '@shared/index';

import { WeeklySummaryPopup } from '../WeeklySummaryPopup';
import { WEEKLY_SUMMARY_ANIMATIONS, pickWeeklySummaryAnimation } from '../weeklySummaryAnimations';

function flattenStyle(style: unknown): Record<string, unknown> {
  return (Array.isArray(style) ? Object.assign({}, ...style) : style) as Record<string, unknown>;
}

const onClose = jest.fn();

const SUMMARY: WeeklySummaryOk = {
  status: 'ok',
  weekStart: '2026-12-08',
  weekEnd: '2026-12-14',
  totalMinutes: 920,
  total: { hours: 15, minutes: 20 },
  metMinDays: 5,
  metMinDenominator: 7,
  metGoalDays: 3,
  metGoalDenominator: 7,
  comparison: { status: 'increased', diffMinutes: 90, diff: { hours: 1, minutes: 30 } },
  excludedSessions: [],
};

afterEach(async () => {
  jest.clearAllMocks();
  await cleanup();
});

describe('WeeklySummaryPopup(9-2d: 見た目の修正)', () => {
  it('見出しは「先週の頑張り」、2つの達成の文言、合計の文字が150%', async () => {
    await render(<WeeklySummaryPopup summary={SUMMARY} onClose={onClose} />);

    expect(screen.getByText('先週の頑張り')).toBeTruthy();
    expect(screen.getByText('最低勉強時間達成')).toBeTruthy();
    expect(screen.getByText('努力目標達成')).toBeTruthy();
    expect(screen.getByTestId('weekly-summary-met-min-days')).toHaveTextContent('5日/7日');
    expect(screen.getByTestId('weekly-summary-met-goal-days')).toHaveTextContent('3日/7日');

    const totalNode = screen.getByTestId('weekly-summary-total');
    expect(flattenStyle(totalNode.props.style).fontSize).toBe(18 * 1.5);
  });

  it('最低勉強時間達成・努力目標達成が1つの横並びのまとまりの中にある', async () => {
    await render(<WeeklySummaryPopup summary={SUMMARY} onClose={onClose} />);

    const row = screen.getByTestId('weekly-summary-achievements');
    expect(flattenStyle(row.props.style).flexDirection).toBe('row');
    const scoped = within(row);
    expect(scoped.getByTestId('weekly-summary-met-min-days')).toBeTruthy();
    expect(scoped.getByTestId('weekly-summary-met-goal-days')).toBeTruthy();
  });

  it('アニメーションは dog・bear・birds の3つのどれか(既定の選び方)', async () => {
    await render(<WeeklySummaryPopup summary={SUMMARY} onClose={onClose} />);

    const animationNode = screen.getByTestId('weekly-summary-animation');
    const sources = WEEKLY_SUMMARY_ANIMATIONS.map((a) => a.source);
    expect(sources).toContain(animationNode.props.source);
  });

  it('pickAnimation でどれが出るかをテストから差し替えられる', async () => {
    const bear = WEEKLY_SUMMARY_ANIMATIONS.find((a) => a.id === 'bear')!;
    await render(<WeeklySummaryPopup summary={SUMMARY} onClose={onClose} pickAnimation={() => bear} />);

    expect(screen.getByTestId('weekly-summary-animation').props.source).toBe(bear.source);
  });

  it('9-3h: 分母(metMinDenominator)が0(先週の期間の日がすべて休み)なら、達成の行を出さず合計・比較だけ出す', async () => {
    const allRestSummary = { ...SUMMARY, metMinDenominator: 0, metGoalDenominator: 0 };
    await render(<WeeklySummaryPopup summary={allRestSummary} onClose={onClose} />);

    expect(screen.queryByTestId('weekly-summary-achievements')).toBeNull();
    expect(screen.queryByText('最低勉強時間達成')).toBeNull();
    expect(screen.queryByText('努力目標達成')).toBeNull();
    expect(screen.getByTestId('weekly-summary-total')).toBeTruthy();
    expect(screen.getByTestId('weekly-summary-comparison')).toBeTruthy();
  });
});

describe('pickWeeklySummaryAnimation(ランダムの選び方。random を差し替えて検証)', () => {
  it('random が0に近いとき dog、中間で bear、1に近いとき birds を選ぶ', () => {
    expect(pickWeeklySummaryAnimation(() => 0)).toBe(WEEKLY_SUMMARY_ANIMATIONS[0]);
    expect(pickWeeklySummaryAnimation(() => 0.4)).toBe(WEEKLY_SUMMARY_ANIMATIONS[1]);
    expect(pickWeeklySummaryAnimation(() => 0.9999)).toBe(WEEKLY_SUMMARY_ANIMATIONS[2]);
  });

  it('random が1を返しても範囲外にならない', () => {
    expect(pickWeeklySummaryAnimation(() => 1)).toBe(WEEKLY_SUMMARY_ANIMATIONS[2]);
  });
});
