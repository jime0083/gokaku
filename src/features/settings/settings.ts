export type SettingsDraft = {
  checkEnabled: boolean;
  xPostEnabled: boolean;
  /** 「達成・未達成のお知らせ」ON/OFF(9-1b。requirements 11「9-1 の詳しい仕様」「設定」)。未設定ならON。 */
  achievementNoticeEnabled: boolean;
};
export type LoadedSettings = SettingsDraft & { uid: string };

export function parseSettings(data: Record<string, unknown>): SettingsDraft {
  const checkEnabled = data.checkEnabled === undefined ? true : data.checkEnabled;
  const xPostEnabled = data.xPostEnabled === undefined ? false : data.xPostEnabled;
  const achievementNoticeEnabled = data.achievementNoticeEnabled === undefined ? true : data.achievementNoticeEnabled;
  if (
    typeof checkEnabled !== 'boolean' || typeof xPostEnabled !== 'boolean'
    || typeof achievementNoticeEnabled !== 'boolean'
  ) {
    throw new Error('設定の形式が不正です');
  }
  return { checkEnabled, xPostEnabled, achievementNoticeEnabled };
}

/** Shared save boundary for the native repository and Emulator. Explicit three-field allowlist. */
export async function saveSettings(port: {
  update: (uid: string, patch: SettingsDraft) => Promise<void>;
  remember: (checkEnabled: boolean) => void;
}, expectedUid: string, getCurrentUid: () => string | null, draft: SettingsDraft): Promise<void> {
  if (!expectedUid || getCurrentUid() !== expectedUid) throw new Error('ログイン状態が変わりました');
  if (
    typeof draft.checkEnabled !== 'boolean' || typeof draft.xPostEnabled !== 'boolean'
    || typeof draft.achievementNoticeEnabled !== 'boolean'
  ) {
    throw new Error('設定の形式が不正です');
  }
  await port.update(expectedUid, {
    checkEnabled: draft.checkEnabled,
    xPostEnabled: draft.xPostEnabled,
    achievementNoticeEnabled: draft.achievementNoticeEnabled,
  });
  // Future lock-screen starts only. Never change an active session snapshot or confirmations.
  // An already accepted server write may finish after sign-out; do not apply its prefs to another user.
  if (getCurrentUid() === expectedUid) port.remember(draft.checkEnabled);
}
