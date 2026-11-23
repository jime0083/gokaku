import { FUNCTIONS_REGION } from '@shared/index';

/**
 * Firebase Emulator Suite の接続先(開発ビルド専用)。
 * 値は firebase.json の emulators 設定と一致させること。
 * Firebase SDK の導入と接続処理は別タスクで行う。本番ビルドでは使わない(`getFirebaseEmulatorConfig` が null を返す)。
 */
export type FirebaseEmulatorConfig = {
  readonly host: string;
  readonly authPort: number;
  readonly firestorePort: number;
  readonly functionsPort: number;
  /** Cloud Functions のデプロイ先リージョン(shared/functionsRegion.ts の FUNCTIONS_REGION と同じ値) */
  readonly functionsRegion: string;
};

/** iOS シミュレータからは Mac の localhost に到達できるため 127.0.0.1 を使う */
export const FIREBASE_EMULATOR_CONFIG: FirebaseEmulatorConfig = Object.freeze({
  host: '127.0.0.1',
  authPort: 9099,
  firestorePort: 8080,
  functionsPort: 5001,
  functionsRegion: FUNCTIONS_REGION,
});

/** 開発ビルド(__DEV__ が true)の場合のみ Emulator の接続先を返す。それ以外は null */
export function getFirebaseEmulatorConfig(
  isDev: boolean = __DEV__,
): FirebaseEmulatorConfig | null {
  return isDev ? FIREBASE_EMULATOR_CONFIG : null;
}

/**
 * Firebase Local Emulator Suite が公式に定める、Emulator 専用プロジェクトの projectId の接頭辞
 * (https://firebase.google.com/docs/emulator-suite/connect_auth#project_setup のとおり、
 * `demo-` で始まる projectId は Auth Emulator が「本物の Google の認証情報を要求しないオフライン
 * モード」として扱う)。config/GoogleService-Info.emulator.plist の PROJECT_ID(demo-gokaku)もこれに従う
 */
export const EMULATOR_PROJECT_ID_PREFIX = 'demo-';

/**
 * Release ビルド(isDev=false。本番は __DEV__ が false)なのに、Firebase アプリの projectId が
 * Emulator 専用のダミー値(`demo-` で始まる。例: demo-gokaku)のままなら例外を投げて起動を止める
 * (problem P-185)。
 *
 * app.config.js は環境変数 APP_ENV=production のときだけ本番の GoogleService-Info.plist に
 * 差し替える(3-5b-3)。APP_ENV=production を付け忘れて Release ビルド/Archive を作ると、
 * app.json の既定値(config/GoogleService-Info.emulator.plist。projectId=demo-gokaku)のまま
 * 配布でき、ログイン・保存がすべて失敗する事故につながる。この関数はその事故を起動時に検知するための
 * 小さな純粋関数で、呼び出し側(src/config/firebase.ts の assertProductionFirebaseConfigured)が
 * 実際の Firebase アプリの projectId を渡して呼ぶ。
 *
 * この関数自体は例外を投げるだけで何かを握りつぶさない。呼び出し側は「失敗を握ってよい処理」
 * (try/catch で例外を飲み込む既存の処理。例: ensureDeviceToken)の外、かつ try/catch に包まれない
 * 場所(src/app/_layout.tsx の RootLayout の最初の描画)で呼ぶこと(問題 P-185 の1回目の修正で、
 * connectFirebaseEmulatorsIfNeeded 経由だと ensureDeviceToken の catch で握りつぶされ、
 * 止まらないことが分かったため)
 *
 * 開発ビルド(isDev=true)では何もチェックしない(Emulator 用の projectId が正しい状態のため)
 */
export function assertFirebaseProjectIsNotEmulatorInProduction(
  isDev: boolean,
  projectId: string,
): void {
  if (isDev) {
    return;
  }
  if (projectId.startsWith(EMULATOR_PROJECT_ID_PREFIX)) {
    throw new Error(
      '[firebase] Release ビルドなのに Emulator 専用の Firebase 設定のままです' +
        `(projectId: ${projectId})。APP_ENV=production を指定せずに` +
        ' Release ビルド/Archive を作った可能性があります。' +
        ' manual-work.txt の手順で本番用の GoogleService-Info.plist を配置し、' +
        ' APP_ENV=production を指定して prebuild/ビルドし直してください。',
    );
  }
}
