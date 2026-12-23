/**
 * 「先週のまとめ」ポップアップ(WeeklySummaryPopup)の見出しの下に出す Lottie アニメーション
 * (9-2d。requirements 11「見た目の修正」2026-12-23 決定)。
 * dog・bear・birds の3つから、出すたびにランダムに1つ選ぶ(表示している間は変えない。呼び出し側で
 * useState の遅延初期化に渡すことで、ポップアップが表示されている間は選び直されないようにする)。
 */

const dogAnimation = require('../../../assets/lottie/dog.json');
const bearAnimation = require('../../../assets/lottie/bear.json');
const birdsAnimation = require('../../../assets/lottie/birds.json');

/** 選べるアニメーションの一覧(w・h は assets/lottie/*.json の値から求めた自然な縦横比) */
export const WEEKLY_SUMMARY_ANIMATIONS = [
  { id: 'dog' as const, source: dogAnimation, natural: { width: dogAnimation.w, height: dogAnimation.h } },
  { id: 'bear' as const, source: bearAnimation, natural: { width: bearAnimation.w, height: bearAnimation.h } },
  { id: 'birds' as const, source: birdsAnimation, natural: { width: birdsAnimation.w, height: birdsAnimation.h } },
] as const;

export type WeeklySummaryAnimation = (typeof WEEKLY_SUMMARY_ANIMATIONS)[number];

/**
 * WEEKLY_SUMMARY_ANIMATIONS からランダムに1つ選ぶ。
 * random はテストで差し替えられるように引数にする(既定は Math.random)。
 */
export function pickWeeklySummaryAnimation(random: () => number = Math.random): WeeklySummaryAnimation {
  const rawIndex = Math.floor(random() * WEEKLY_SUMMARY_ANIMATIONS.length);
  const index = Math.min(Math.max(rawIndex, 0), WEEKLY_SUMMARY_ANIMATIONS.length - 1);
  return WEEKLY_SUMMARY_ANIMATIONS[index];
}
