/**
 * src/config/firebase.ts の assertProductionFirebaseConfigured が、Release ビルド(__DEV__ false)で
 * Firebase アプリの projectId が Emulator 専用のダミー値(demo- で始まる)のまま呼ばれたら
 * 例外を投げることを確かめる(problem P-185。3-5b-4)。
 *
 * 実際の起動の経路(src/app/_layout.tsx の RootLayout が描画の中で直接呼ぶ)で例外が握りつぶされずに
 * 伝わることは src/app/__tests__/firebase-production-guard.test.tsx(renderRouter)で確かめる。
 * 本ファイルは assertProductionFirebaseConfigured 自体の挙動(Emulator への接続を試みないこと含む)を
 * studyEventSender.test.ts と同じ理由(jest.mock の factory が未初期化の mock 変数を参照するのを
 * 避けるため)でテスト対象を require で読み込んで確かめる。@/config/firebase 自体は jest.mock しない
 */
const mockGetApp = jest.fn();
const mockGetAuth = jest.fn(() => ({}));
const mockConnectAuthEmulator = jest.fn();
const mockGetFirestore = jest.fn(() => ({}));
const mockConnectFirestoreEmulator = jest.fn();
const mockGetFunctions = jest.fn(() => ({}));
const mockConnectFunctionsEmulator = jest.fn();

jest.mock('@react-native-firebase/app', () => ({
  getApp: mockGetApp,
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: mockGetAuth,
  connectAuthEmulator: mockConnectAuthEmulator,
  signOut: jest.fn(),
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: mockGetFirestore,
  connectFirestoreEmulator: mockConnectFirestoreEmulator,
}));
jest.mock('@react-native-firebase/functions', () => ({
  getFunctions: mockGetFunctions,
  connectFunctionsEmulator: mockConnectFunctionsEmulator,
}));

const { assertProductionFirebaseConfigured, connectFirebaseEmulatorsIfNeeded } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/config/firebase') as typeof import('@/config/firebase');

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

describe('assertProductionFirebaseConfigured の本番projectIdチェック(problem P-185)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('Release相当(__DEV__=false)でprojectIdがdemo-で始まるなら例外を投げる', () => {
    const restore = setDev(false);
    mockGetApp.mockReturnValue({ options: { projectId: 'demo-gokaku' } });
    try {
      expect(() => assertProductionFirebaseConfigured()).toThrow(/demo-gokaku/);
    } finally {
      restore();
    }
  });

  it('Release相当(__DEV__=false)で本番のprojectIdなら止まらない', () => {
    const restore = setDev(false);
    mockGetApp.mockReturnValue({ options: { projectId: 'gokaku-watch-prod' } });
    try {
      expect(() => assertProductionFirebaseConfigured()).not.toThrow();
    } finally {
      restore();
    }
  });

  it('開発ビルド(__DEV__=true)ではprojectIdがdemo-で始まっても止まらない', () => {
    const restore = setDev(true);
    mockGetApp.mockReturnValue({ options: { projectId: 'demo-gokaku' } });
    try {
      expect(() => assertProductionFirebaseConfigured()).not.toThrow();
    } finally {
      restore();
    }
  });
});

describe('connectFirebaseEmulatorsIfNeeded は本番projectIdチェックを行わない(problem P-185の1回目の実装から変更)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('Release相当(__DEV__=false)ではEmulatorの設定を取得しない(getFirebaseEmulatorConfigがnullを返すため早期return)ため、projectIdがdemo-でも例外を投げない', () => {
    const restore = setDev(false);
    mockGetApp.mockReturnValue({ options: { projectId: 'demo-gokaku' } });
    try {
      expect(() => connectFirebaseEmulatorsIfNeeded()).not.toThrow();
      expect(mockConnectAuthEmulator).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
