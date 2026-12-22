import { act, cleanup, renderHook } from '@testing-library/react-native';

import {
  computeDesiredAnimationSize,
  fitAnimationSize,
  useFittedAnimationSize,
} from '../animationLayout';

describe('computeDesiredAnimationSize(9-0h: 画面幅の80%・元の縦横比)', () => {
  it('幅は画面幅の80%、高さは natural の縦横比のまま', () => {
    // relax.json 相当(1000x1000の正方形)
    const result = computeDesiredAnimationSize({ width: 1000, height: 1000 }, 390);
    expect(result.width).toBeCloseTo(390 * 0.8);
    expect(result.height).toBeCloseTo(390 * 0.8);
  });

  it('縦横比が正方形でない場合(work-from-home.json 相当: 1920x1080)も縦横比を保つ', () => {
    const result = computeDesiredAnimationSize({ width: 1920, height: 1080 }, 390);
    const expectedWidth = 390 * 0.8;
    expect(result.width).toBeCloseTo(expectedWidth);
    expect(result.height).toBeCloseTo(expectedWidth * (1080 / 1920));
  });
});

describe('fitAnimationSize(9-0h: 収まらないときに縮める)', () => {
  const desired = { width: 312, height: 312 };

  it('availableHeight が desired 以上なら、そのまま(拡大しない)', () => {
    expect(fitAnimationSize(desired, 400)).toEqual(desired);
    expect(fitAnimationSize(desired, 312)).toEqual(desired);
  });

  it('availableHeight が desired より小さいときは、縦横比を保ったまま縮める', () => {
    const result = fitAnimationSize(desired, 150);
    expect(result.height).toBe(150);
    // 元が正方形(1:1)なので幅も150になる
    expect(result.width).toBeCloseTo(150);
  });

  it('縦横比が異なる大きさでも比率を保ったまま縮める', () => {
    const wideDesired = { width: 312, height: 175.5 }; // 1920x1080 相当
    const result = fitAnimationSize(wideDesired, 100);
    expect(result.height).toBe(100);
    expect(result.width).toBeCloseTo(312 * (100 / 175.5));
  });

  it('availableHeight が null(未測定)のときは desired のまま', () => {
    expect(fitAnimationSize(desired, null)).toEqual(desired);
  });

  it('availableHeight が0以下(測り方が壊れている)のときも desired のまま', () => {
    expect(fitAnimationSize(desired, 0)).toEqual(desired);
    expect(fitAnimationSize(desired, -10)).toEqual(desired);
  });
});

describe('useFittedAnimationSize(9-0h: 画面に収まらないときだけアニメーションを縮める)', () => {
  const natural = { width: 1000, height: 1000 }; // 正方形

  afterEach(async () => {
    await cleanup();
  });

  function renderFittedAnimation(screenWidth: number) {
    return renderHook(
      ({ screenWidth: width }: { screenWidth: number }) => useFittedAnimationSize(natural, width),
      { initialProps: { screenWidth } },
    );
  }

  it('測定前は画面幅80%の大きさを返す', async () => {
    const { result } = await renderFittedAnimation(390);
    const expectedWidth = 390 * 0.8;
    expect(result.current.size.width).toBeCloseTo(expectedWidth);
    expect(result.current.size.height).toBeCloseTo(expectedWidth);
  });

  it('コンテンツ全体がビューポートに収まっているときは80%の大きさのまま', async () => {
    const { result } = await renderFittedAnimation(390);
    const desiredHeight = 390 * 0.8; // 312

    await act(() => {
      // 他の要素(見出し・入力欄・ボタン等)で200pt、アニメーションで312pt、合計512pt
      result.current.onScrollContentHeightChange(desiredHeight + 200);
      // ビューポート(実際に見える範囲)が600ptあり、512pt は収まる
      result.current.onScrollViewportHeightChange(600);
    });

    expect(result.current.size.height).toBeCloseTo(desiredHeight);
    expect(result.current.size.width).toBeCloseTo(desiredHeight);
  });

  it('コンテンツ全体がビューポートに収まらない(iPhone SE 等の小さい画面)ときはアニメーションだけ縮む', async () => {
    const { result } = await renderFittedAnimation(390);
    const desiredHeight = 390 * 0.8; // 312

    await act(() => {
      // 他の要素で200pt、アニメーションで312pt、合計512pt
      result.current.onScrollContentHeightChange(desiredHeight + 200);
      // ビューポートは400ptしかなく、512pt は収まらない
      result.current.onScrollViewportHeightChange(400);
    });

    // アニメーションに使える高さ = 400 - 200(他の要素) = 200
    expect(result.current.size.height).toBeCloseTo(200);
    expect(result.current.size.width).toBeCloseTo(200); // 正方形なので幅も200
    // 縮んだ結果、コンテンツ全体はビューポートに収まる大きさになっている
    expect(result.current.size.height + 200).toBeLessThanOrEqual(400);
  });

  it('画面幅が変わったら(回転・端末の違い)測り直し、80%幅から計算し直す', async () => {
    const { result, rerender } = await renderFittedAnimation(390);
    const desiredHeight = 390 * 0.8;

    await act(() => {
      result.current.onScrollContentHeightChange(desiredHeight + 200);
      result.current.onScrollViewportHeightChange(400);
    });
    expect(result.current.size.height).toBeCloseTo(200);

    await act(async () => {
      await rerender({ screenWidth: 320 }); // 別の端末幅
    });

    const newDesiredWidth = 320 * 0.8;
    expect(result.current.size.width).toBeCloseTo(newDesiredWidth);
    expect(result.current.size.height).toBeCloseTo(newDesiredWidth);
  });
});
