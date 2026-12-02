/**
 * ログイン時、ログイン中の uid 以外(他アカウント・legacy)のネイティブ側の記録
 * (App Group の計測中・送信待ち・scalar、Keychain の端末トークン、「勉強中？」確認の通知、
 * ライブアクティビティ)を使う前に消す(requirements 3-2「端末内の記録の持ち主」2026-11-29 決定。
 * problem P-196。3-7e)。JS の purgeForeignLocalAccountData(localAccountData.ts)と同じ地点
 * (初回起動画面のログイン・「OK、登録する」)で呼ぶ薄い層。消去そのものは
 * modules/study-sync(Expo Module。ios/StudySyncModule.swift)の purgeForeignAccountData が、
 * targets/_shared/StudySyncAccountOperations.swift の purgeForeignAccountData(3-7d・3-7e)を呼ぶ。
 *
 * 渡す uid はログイン直後に確定した値であること(3-7d の review の申し送り)。ネイティブ側は
 * 渡された uid をそのまま信じるため、呼び出し直前に getCurrentUid() と一致するかを確かめる
 * (古い uid・空の uid・途中で変わった uid が入らないようにする。JS の purgeForeignLocalAccountData に
 * 渡す guard と同じ考え方)。
 *
 * modules/study-sync/src/StudySyncModule は import すると requireNativeModule が即座に実行され、
 * @react-native-firebase/* と違って呼び出し時まで遅延しない。このファイルを呼ぶ src/app/index.tsx・
 * src/features/goals/registerGoalFlow.ts は expo-router のファイルベースルーティング経由で多くの
 * テストファイルから読み込まれるため、import した時点では走らないよう、実際に呼ぶこの関数の中でだけ
 * require する(src/features/deviceToken/studySyncAuthContext.ts と同じ理由)
 */
import { getCurrentUid } from '@/config/firebase';

type NativeForeignAccountPurgeBridge = {
  purgeForeignAccountData(uid: string): Promise<void>;
};

export async function purgeForeignNativeAccountData(uid: string): Promise<void> {
  if (!uid || getCurrentUid() !== uid) {
    throw new Error('uid-changed');
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const StudySync = (require('../../../modules/study-sync/src/StudySyncModule') as
    { default: NativeForeignAccountPurgeBridge }).default;
  await StudySync.purgeForeignAccountData(uid);
}
