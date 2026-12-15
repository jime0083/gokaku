import { Animated, Easing } from 'react-native';

import {
  createHorizontalSlideSceneStyleInterpolator,
  horizontalSlideOutputRange,
  horizontalSlideTransitionSpec,
} from '../tabSceneTransition';
import { TAB_SWITCH_DURATION_MS } from '../tabBarGeometry';

/**
 * タブを切り替えたときの画面の横滑りの設定(8-16c。requirements 4-6)。
 * expo-router の Tabs が渡す current.progress(-1/0/1)から translateX への対応づけが、
 * 並び順どおりの向き(右のタブへは右から入り、今の画面は左へ出る)になっていることと、
 * 選ばれている画面(progress 0)は動かない(初回表示で滑って入ってこない)ことを確かめる。
 * 所要時間・easing は 8-16b の丸・へこみの動き(TAB_SWITCH_DURATION_MS)とそろっていることも確かめる
 */
describe('tabSceneTransition', () => {
  describe('horizontalSlideOutputRange', () => {
    it('progress -1/0/1 に対応する translateX(-width/0/+width)を返す', () => {
      expect(horizontalSlideOutputRange(390)).toEqual([-390, 0, 390]);
    });

    it('progress 0 の translateX は常に 0', () => {
      const [, zero] = horizontalSlideOutputRange(390);
      expect(zero).toBe(0);
    });
  });

  describe('createHorizontalSlideSceneStyleInterpolator', () => {
    const width = 390;
    const interpolator = createHorizontalSlideSceneStyleInterpolator(width);

    function translateXFor(progress: number): number {
      const value = new Animated.Value(progress);
      const { sceneStyle } = interpolator({ current: { progress: value } });
      const style = sceneStyle as { transform: { translateX: Animated.AnimatedInterpolation<number> }[] };
      const interpolation = style.transform[0].translateX;
      // @ts-expect-error -- Animated.AnimatedInterpolation の内部実装の値取得(react-native)
      return interpolation.__getValue() as number;
    }

    it('選ばれているタブ(progress 0)は translateX 0 のまま(初回表示で滑って入ってこない)', () => {
      expect(translateXFor(0)).toBe(0);
    });

    it('並び順が後ろのタブへ移るとき(progress 1)は画面幅ぶん右から入る/右へ出る', () => {
      expect(translateXFor(1)).toBe(width);
    });

    it('並び順が前のタブへ移るとき(progress -1)は画面幅ぶん左から入る/左へ出る', () => {
      expect(translateXFor(-1)).toBe(-width);
    });

    it('画面幅が変わっても同じ対応づけ(progress 1 で +width)になる', () => {
      const otherWidth = 844;
      const otherInterpolator = createHorizontalSlideSceneStyleInterpolator(otherWidth);
      const value = new Animated.Value(1);
      const { sceneStyle } = otherInterpolator({ current: { progress: value } });
      const style = sceneStyle as { transform: { translateX: Animated.AnimatedInterpolation<number> }[] };
      // @ts-expect-error -- 同上
      expect(style.transform[0].translateX.__getValue()).toBe(otherWidth);
    });
  });

  describe('horizontalSlideTransitionSpec', () => {
    it('所要時間は 8-16b の丸・へこみの動き(TAB_SWITCH_DURATION_MS)と揃っている', () => {
      expect(horizontalSlideTransitionSpec.animation).toBe('timing');
      expect(horizontalSlideTransitionSpec.config.duration).toBe(TAB_SWITCH_DURATION_MS);
    });

    it('easing は Easing.inOut(Easing.quad)(丸・へこみと同じ)', () => {
      const expected = Easing.inOut(Easing.quad);
      // Easing の関数は同じ式なら同じ入力に対して同じ値を返すことで一致を確かめる
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        expect(horizontalSlideTransitionSpec.config.easing?.(t)).toBeCloseTo(expected(t));
      }
    });
  });
});
