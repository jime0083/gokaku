/**
 * src/app/_layout.tsx の RootLayout が、最初の描画で assertProductionFirebaseConfigured
 * (src/config/firebase.ts)を直接呼ぶことで、Release 相当(__DEV__ false)かつ Firebase の
 * projectId が Emulator 専用のダミー値(demo- で始まる)のときに、try/catch に握りつぶされずに
 * 描画が止まる(例外が伝わる)ことを確かめる(problem P-185。3-5b-4。2回目の修正)。
 *
 * release-routes.test.tsx と同じ理由で、AccountActionBoundary・SubscriptionBoundary・
 * useDeviceTokenSync は境界・native副作用を隔離するために置き換える。@react-native-firebase/app は
 * jest.setup.ts の既定モック(getApp が projectId を持たない `{}` を返す)を、このテストファイル内で
 * projectId を制御できるモックに上書きする
 */
import {
  act, cleanup, renderRouter, screen,
} from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import RootLayout from '../_layout';

const mockGetApp = jest.fn();

jest.mock('@react-native-firebase/app', () => ({
  getApp: mockGetApp,
}));

jest.mock('@/features/account/AccountActionBoundary', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AccountActionBoundary: ({ children }: { children: ReactNode }) =>
      React.createElement(Native.View, { testID: 'guard-account-boundary' }, children),
  };
});

jest.mock('@/features/billing/SubscriptionBoundary', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SubscriptionBoundary: ({ children }: { children: ReactNode }) =>
      React.createElement(Native.View, { testID: 'guard-subscription-boundary' }, children),
  };
});

jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({
  useDeviceTokenSync: jest.fn(),
}));

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

function setDev(isDev: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
  Object.defineProperty(globalThis, '__DEV__', { configurable: true, writable: true, value: isDev });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, '__DEV__', original);
    } else {
      Reflect.deleteProperty(globalThis, '__DEV__');
    }
  };
}

async function openRoot() {
  await act(async () => {
    renderRouter({
      _layout: RootLayout,
      index: () => <Text testID="guard-index">index</Text>,
    }, { initialUrl: '/' });
  });
}

describe('RootLayout の起動時 Firebase 本番設定チェック(problem P-185)', () => {
  afterEach(async () => {
    await cleanup();
    jest.clearAllMocks();
  });

  it('Release相当(__DEV__=false)でprojectIdがdemo-のとき、描画が例外になる(握りつぶされない)', async () => {
    const restore = setDev(false);
    mockGetApp.mockReturnValue({ options: { projectId: 'demo-gokaku' } });
    try {
      await expect(openRoot()).rejects.toThrow(/demo-gokaku/);
    } finally {
      restore();
    }
  });

  it('Release相当(__DEV__=false)で本番のprojectIdなら普通に描画される', async () => {
    const restore = setDev(false);
    mockGetApp.mockReturnValue({ options: { projectId: 'gokaku-watch-prod' } });
    try {
      await openRoot();
      expect(screen.getByTestId('guard-index')).toBeTruthy();
    } finally {
      restore();
    }
  });

  it('開発ビルド(__DEV__=true)ではprojectIdがdemo-でも普通に描画される', async () => {
    const restore = setDev(true);
    mockGetApp.mockReturnValue({ options: { projectId: 'demo-gokaku' } });
    try {
      await openRoot();
      expect(screen.getByTestId('guard-index')).toBeTruthy();
    } finally {
      restore();
    }
  });
});
