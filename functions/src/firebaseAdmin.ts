import { getApp, initializeApp } from 'firebase-admin/app';

/**
 * firebase-admin の既定のアプリ(名前なし)の初期化(複数の Function から呼ばれても一度だけ初期化する)。
 *
 * P-217 原因1: `getApps().length === 0` で判定すると、firebase-functions が callable の
 * 認証トークン検証(checkAuthToken)で先に作る名前付きアプリ(`__FIREBASE_FUNCTIONS_SDK__`。
 * コールドスタート直後、defaultApp が無い状態で `firebase-admin/app` の `getApp()` が
 * `app/no-app` を投げたときに catch で作られる)があると `getApps().length` が 0 でなくなり、
 * 既定のアプリが作られないまま `getFirestore()`/`getAuth()`(いずれも引数なし→既定のアプリを要求)が
 * `app/no-app` で落ちる。既定のアプリ自体の有無で判定する(名前付きのアプリの有無に左右されない)
 */
export function ensureAdminApp(): void {
  try {
    getApp();
  } catch {
    initializeApp();
  }
}
