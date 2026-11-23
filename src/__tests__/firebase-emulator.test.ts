import firebaseJson from '../../firebase.json';

import {
  assertFirebaseProjectIsNotEmulatorInProduction,
  FIREBASE_EMULATOR_CONFIG,
  getFirebaseEmulatorConfig,
} from '@/config/firebase-emulator';

describe('getFirebaseEmulatorConfig', () => {
  it('開発ビルドでは Emulator の接続先を返す', () => {
    expect(getFirebaseEmulatorConfig(true)).toBe(FIREBASE_EMULATOR_CONFIG);
  });

  it('本番ビルドでは null を返す', () => {
    expect(getFirebaseEmulatorConfig(false)).toBeNull();
  });

  it('接続先が firebase.json の Emulator 設定と一致する', () => {
    const { emulators } = firebaseJson;

    expect(FIREBASE_EMULATOR_CONFIG).toEqual({
      host: emulators.auth.host,
      authPort: emulators.auth.port,
      firestorePort: emulators.firestore.port,
      functionsPort: emulators.functions.port,
      // functions/src/config.ts の FUNCTIONS_REGION と一致させる(app/functions は別ワークスペースのため値を直書き)
      functionsRegion: 'asia-northeast1',
    });
    expect(emulators.firestore.host).toBe(FIREBASE_EMULATOR_CONFIG.host);
    expect(emulators.functions.host).toBe(FIREBASE_EMULATOR_CONFIG.host);
  });
});

describe('assertFirebaseProjectIsNotEmulatorInProduction(problem P-185)', () => {
  it('Release相当(isDev=false)でprojectIdがdemo-で始まるなら例外を投げて止まる', () => {
    expect(() => assertFirebaseProjectIsNotEmulatorInProduction(false, 'demo-gokaku')).toThrow(
      /demo-gokaku/,
    );
  });

  it('Release相当(isDev=false)でも本番のprojectId(demo-で始まらない)なら止まらない', () => {
    expect(() =>
      assertFirebaseProjectIsNotEmulatorInProduction(false, 'gokaku-watch-prod'),
    ).not.toThrow();
  });

  it('開発ビルド(isDev=true)ではprojectIdがdemo-で始まっても止まらない', () => {
    expect(() =>
      assertFirebaseProjectIsNotEmulatorInProduction(true, 'demo-gokaku'),
    ).not.toThrow();
  });
});
