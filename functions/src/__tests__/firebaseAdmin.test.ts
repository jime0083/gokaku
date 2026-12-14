import { deleteApp, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

import { ensureAdminApp } from '../firebaseAdmin';

/**
 * 8-9: P-217 原因1(ensureAdminApp が名前付きのアプリに騙されて既定のアプリを作り損ねる)の回帰テスト。
 */

// Emulator未設定をskipへ変えない。本番への接続前に必ず停止する。
if (
  process.env.GCLOUD_PROJECT !== 'demo-gokaku'
  || !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST ?? '',
  )
) {
  throw new Error('firebaseAdmin tests require local demo-gokaku Firestore Emulator');
}

afterEach(async () => {
  await Promise.all(getApps().map((app) => deleteApp(app)));
});

describe('ensureAdminApp', () => {
  it('既定のアプリが無い状態から呼ぶと、既定のアプリを作る', () => {
    expect(getApps()).toEqual([]);

    ensureAdminApp();

    expect(getApp().name).toBe('[DEFAULT]');
  });

  it(
    '名前付きのアプリ(firebase-functions が callable の認証検証で作る __FIREBASE_FUNCTIONS_SDK__ を模す)が'
      + '先にあっても、既定のアプリが作られ getFirestore が使える',
    async () => {
      expect(getApps()).toEqual([]);
      // firebase-functions の common/app.ts (checkAuthToken) がコールドスタート直後に作る
      // 名前付きアプリを模す。既定のアプリはまだ無い状態にする
      initializeApp({ projectId: 'demo-gokaku' }, '__FIREBASE_FUNCTIONS_SDK__');
      expect(getApps().map((app) => app.name)).toEqual(['__FIREBASE_FUNCTIONS_SDK__']);
      expect(() => getApp()).toThrow();

      ensureAdminApp();

      expect(getApp().name).toBe('[DEFAULT]');
      expect(getApps().map((app) => app.name).sort()).toEqual(
        ['[DEFAULT]', '__FIREBASE_FUNCTIONS_SDK__'].sort(),
      );
      await expect(
        getFirestore().doc('firebaseAdminTest/ping').get(),
      ).resolves.toBeDefined();
    },
  );

  it('既定のアプリが既にある状態で呼んでも、重複初期化エラーにならない', () => {
    ensureAdminApp();
    expect(getApps().length).toBe(1);

    expect(() => ensureAdminApp()).not.toThrow();

    expect(getApps().length).toBe(1);
  });
});
