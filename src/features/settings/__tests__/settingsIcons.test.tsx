import { render } from '@testing-library/react-native';
import { processColor } from 'react-native';
import type { ReactTestRendererJSON } from 'react-test-renderer';

import {
  ContactIcon, GoalNumbersIcon, GoalReplaceIcon, SettingsIcon,
} from '../settingsIcons';

/** react-native-svg の Path は host component "RNSVGPath" になる(d・fill を持つ) */
function collectByType(node: ReactTestRendererJSON | null, type: string): ReactTestRendererJSON[] {
  if (!node) return [];
  const self = node.type === type ? [node] : [];
  const children = (node.children ?? []).flatMap((child) =>
    typeof child === 'string' ? [] : collectByType(child, type));
  return [...self, ...children];
}

/**
 * 設定タブの4つのボタンのアイコン(9-0f。requirements 11「設定画面の修正」)。
 * ICOOON MONO から取得した path data の数(元の .svg の <path> の数)が崩れていないこと・
 * viewBox(0 0 512 512)・指定した色がすべての Path に渡ることを確かめる
 */
describe.each([
  ['GoalNumbersIcon', GoalNumbersIcon, 2],
  ['GoalReplaceIcon', GoalReplaceIcon, 5],
  ['SettingsIcon', SettingsIcon, 2],
  ['ContactIcon', ContactIcon, 1],
] as const)('%s', (_name, Icon, pathCount) => {
  it(`viewBox 0 0 512 512 で ${pathCount} 個の Path を指定した色で描く`, async () => {
    const { toJSON } = await render(<Icon size={40} color="#2563EB" />);
    const svg = toJSON();
    expect(svg?.type).toBe('RNSVGSvgView');
    expect(svg?.props.width).toBe(40);
    expect(svg?.props.height).toBe(40);
    expect(svg?.props.vbWidth).toBe(512);
    expect(svg?.props.vbHeight).toBe(512);
    expect(svg?.props.minX).toBe(0);
    expect(svg?.props.minY).toBe(0);
    const paths = collectByType(svg, 'RNSVGPath');
    expect(paths).toHaveLength(pathCount);
    // react-native-svg は fill を自前の色形式({type, payload})に変換する(processColor とは別)
    const expectedFill = { type: 0, payload: processColor('#2563EB') };
    for (const path of paths) {
      expect(path.props.fill).toEqual(expectedFill);
      expect(typeof path.props.d).toBe('string');
      expect(path.props.d.length).toBeGreaterThan(0);
    }
  });
});
