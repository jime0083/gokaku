import { useState } from 'react';

/** Lottie JSON の自然な大きさ(w・h。縦横比を求めるためだけに使う) */
export type NaturalSize = { width: number; height: number };

/** 実際に表示する大きさ(pt) */
export type AnimationSize = { width: number; height: number };

/**
 * 画面幅の80%を基準の幅にし、Lottie JSON の w・h(natural)の縦横比のまま高さを決める
 * (requirements 11「アニメーションの大きさ」9-0h)
 */
export function computeDesiredAnimationSize(natural: NaturalSize, screenWidth: number): AnimationSize {
  const width = screenWidth * 0.8;
  const height = (width * natural.height) / natural.width;
  return { width, height };
}

/**
 * 80%幅で求めた大きさ(desired)が、アニメーションに使える高さ(availableHeight)に収まるかを判定し、
 * 収まらなければ縦横比を保ったまま縮めた大きさを返す。
 * availableHeight が null(まだ測れていない)・0以下(測り方が壊れている)のときは desired をそのまま返す
 */
export function fitAnimationSize(desired: AnimationSize, availableHeight: number | null): AnimationSize {
  if (availableHeight === null || availableHeight <= 0 || desired.height <= availableHeight) {
    return desired;
  }
  const height = availableHeight;
  const width = (height * desired.width) / desired.height;
  return { width, height };
}

/** 大きさの変化が無視できるくらい小さいとみなす誤差(pt)。無限ループの再計算を避けるため */
const SIZE_EPSILON = 0.5;

function sizesAreClose(a: AnimationSize, b: AnimationSize): boolean {
  return Math.abs(a.width - b.width) < SIZE_EPSILON && Math.abs(a.height - b.height) < SIZE_EPSILON;
}

/**
 * オンボーディングの画面上部のアニメーション(目標の種類を選ぶ画面の Relax・1日の時間を入力する
 * 画面の work from home)の大きさを決めるフック(9-0h)。
 *
 * 決め方: 画面幅の80%を基準の高さ・幅にし、StepScreen の ScrollView に実際に描画された
 * 「ビューポートの高さ(viewportHeight。画面の高さから安全領域・戻る・次へボタン等を引いた
 * 実際に見える範囲)」と「コンテンツ全体の高さ(contentHeight。見出し・アニメーション・本文の
 * 実際の高さ)」を測り、その差からアニメーション以外の要素が使っている高さ(restHeight)を求める。
 * アニメーションに使える高さ(viewportHeight - restHeight)に80%幅の大きさが収まらない端末では、
 * 縦横比を保ったままアニメーションだけを縮める(スクロールにはしない)。
 *
 * 文字の大きさ・言語・入力内容によるエラー表示の有無など「ほかの要素の高さ」を固定値で
 * 見積もらず、実際に描画された高さから計算するため、端末の大きさや表示内容の違いに崩れにくい。
 *
 * screenWidth は呼び出し側(画面)の useWindowDimensions から渡す(このフック自体は
 * react-native に依存しない純粋な計算・状態管理にして、ユニットテストしやすくする)。
 *
 * 画面幅が変わったとき・測った高さから大きさを決め直すときは、useEffect ではなく
 * レンダー中に前回の値と比較してその場で setState する(React が公式に認める
 * 「前回の値と比較して state を直す」書き方。外部からの測定イベント(onScroll*)を
 * 受けたときの setState はハンドラの中で行う。参考: react.dev「you-might-not-need-an-effect」)
 */
export function useFittedAnimationSize(natural: NaturalSize, screenWidth: number) {
  const desired = computeDesiredAnimationSize(natural, screenWidth);

  const [prevDesired, setPrevDesired] = useState<AnimationSize>(desired);
  const [size, setSize] = useState<AnimationSize>(desired);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [restHeight, setRestHeight] = useState<number | null>(null);

  const desiredChanged = prevDesired.width !== desired.width || prevDesired.height !== desired.height;
  // この描画で実際に使う大きさ(setState は次の描画に反映されるため、今の描画でも
  // 同じ値を返せるように effectiveSize に計算結果を入れておく)
  let effectiveSize = size;

  if (desiredChanged) {
    setPrevDesired(desired);
    setSize(desired);
    setViewportHeight(null);
    setRestHeight(null);
    effectiveSize = desired;
  } else if (viewportHeight !== null && restHeight !== null) {
    const availableForAnimation = viewportHeight - restHeight;
    const fitted = fitAnimationSize(desired, availableForAnimation);
    if (!sizesAreClose(size, fitted)) {
      setSize(fitted);
      effectiveSize = fitted;
    }
  }

  const onScrollViewportHeightChange = (height: number) => {
    setViewportHeight(height);
  };
  const onScrollContentHeightChange = (height: number) => {
    setRestHeight(height - effectiveSize.height);
  };

  return { size: effectiveSize, onScrollViewportHeightChange, onScrollContentHeightChange };
}
