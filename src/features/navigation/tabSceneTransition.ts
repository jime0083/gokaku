import { Easing } from 'react-native';
import type { BottomTabNavigationOptions } from 'expo-router/tabs';

import { TAB_SWITCH_DURATION_MS } from './tabBarGeometry';

/**
 * タブを切り替えたときに画面を横に滑らせる設定(requirements 4-6「下部タブの見た目と動き
 * (2026-12-15 ユーザー決定)」、8-16c)。
 *
 * expo-router(内部は React Navigation の bottom-tabs)の Tabs は、画面ごとに
 * `current.progress`(Animated.Value)を渡してくる。値は並び順だけで決まる
 * (https://github.com/react-navigation/react-navigation の BottomTabView 実装どおり):
 * - 選ばれているタブの画面は 0
 * - 選ばれているタブより右(並び順が後)の画面は 1
 * - 選ばれているタブより左(並び順が前)の画面は -1
 *
 * これをそのまま画面幅ぶんの translateX(-width/0/+width)に対応づけると、向きが
 * 「右のタブへ移るときは右から入り、今の画面は左へ出る」になる。例えばホーム(0)→タイマー(1)に
 * 移るとき: ホームは 0→1(+width、右へ出る)、タイマーは 1→0(+width→0、右から入る)。
 * 逆方向(左のタブへ移る)は符号が反転するだけで、同じ対応づけで向きが揃う。8-16a の検証(e)で
 * sceneStyleInterpolator から画面幅ぶんの translateX を作れることを確認済み。
 *
 * 型は BottomTabNavigationOptions から取り出す(expo-router/tabs が公開していない内部の型
 * (BottomTabSceneStyleInterpolator 等)を直接 import しないため)
 */
export type TabSceneStyleInterpolator = NonNullable<BottomTabNavigationOptions['sceneStyleInterpolator']>;
export type TabTransitionSpec = NonNullable<BottomTabNavigationOptions['transitionSpec']>;

/**
 * 進捗(-1/0/1)に対応する translateX(px)の組。テスト・本体の両方でこの対応づけを使う。
 * progress 0 は常に 0(選ばれている画面は動かない=初回表示で滑って入ってこない)
 */
export function horizontalSlideOutputRange(width: number): [number, number, number] {
  return [-width, 0, width];
}

/**
 * 画面幅 width に合わせた、横滑りの sceneStyleInterpolator を作る。
 * width は呼び出し側(TabsLayout)で useWindowDimensions から渡す
 */
export function createHorizontalSlideSceneStyleInterpolator(width: number): TabSceneStyleInterpolator {
  return ({ current }) => ({
    sceneStyle: {
      transform: [
        {
          translateX: current.progress.interpolate({
            inputRange: [-1, 0, 1],
            outputRange: horizontalSlideOutputRange(width),
          }),
        },
      ],
    },
  });
}

/**
 * 横滑りの所要時間・easing。8-16b の下部タブの丸・へこみの動き(tabBarGeometry.ts の
 * TAB_SWITCH_DURATION_MS)とそろえ、丸・へこみ・画面が同じ速さで動くようにする
 */
export const horizontalSlideTransitionSpec = {
  animation: 'timing',
  config: {
    duration: TAB_SWITCH_DURATION_MS,
    easing: Easing.inOut(Easing.quad),
  },
} satisfies TabTransitionSpec;
