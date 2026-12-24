/**
 * startTooOldNotice(10-1e。requirements 3-2, 12)のユニットテスト。
 * lockscreenSync.test.ts と同じ理由で、テスト対象を require で読み込む(jest.mock の factory が
 * 未初期化の mock 変数を参照してしまうのを避けるため)。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseLocalAccountData } from '../../account/localAccountData';

const mockGetStartTooOldNoticeUid = jest.fn<string | null, []>();
const mockClearStartTooOldNotice = jest.fn();

jest.mock('../../../../modules/study-sync/src/StudySyncModule', () => ({
  __esModule: true,
  default: {
    getStartTooOldNoticeUid: mockGetStartTooOldNoticeUid,
    clearStartTooOldNotice: mockClearStartTooOldNotice,
  },
}));

const {
  START_TOO_OLD_NOTICE_STORAGE_KEY,
  loadStartTooOldNotice,
  writeStartTooOldNotice,
  clearStartTooOldNotice,
  adoptNativeStartTooOldNotice,
} =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/timer/startTooOldNotice') as typeof import('@/features/timer/startTooOldNotice');

describe('startTooOldNotice(10-1e: 24時間以上前の開始で記録できなかったお知らせ)', () => {
  beforeEach(() => {
    mockGetStartTooOldNoticeUid.mockReset().mockReturnValue(null);
    mockClearStartTooOldNotice.mockReset();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  describe('保存・読み込み・消去', () => {
    it('保存がない場合は null', async () => {
      expect(await loadStartTooOldNotice()).toBeNull();
    });

    it('書き込んだ値をそのまま読める', async () => {
      await writeStartTooOldNotice('user-a');
      expect(await loadStartTooOldNotice()).toEqual({ uid: 'user-a' });
    });

    it('後から書き込むと上書きされる(最新の拒否を表す)', async () => {
      await writeStartTooOldNotice('user-a');
      await writeStartTooOldNotice('user-b');
      expect(await loadStartTooOldNotice()).toEqual({ uid: 'user-b' });
    });

    it('閉じる(clearStartTooOldNotice)と消え、以後 null', async () => {
      await writeStartTooOldNotice('user-a');
      await clearStartTooOldNotice();
      expect(await loadStartTooOldNotice()).toBeNull();
    });

    it.each(['', '  ', '\t\n'])('不正なUID(%p)は書込前にrejectする', async (uid) => {
      await expect(writeStartTooOldNotice(uid)).rejects.toThrow();
      expect(await loadStartTooOldNotice()).toBeNull();
    });

    it('壊れたデータ(JSON でない)の場合は null にフォールバックする', async () => {
      await AsyncStorage.setItem(START_TOO_OLD_NOTICE_STORAGE_KEY, '{不正なJSON');
      expect(await loadStartTooOldNotice()).toBeNull();
    });

    it.each([
      { uid: '' },
      { uid: '  ' },
      {},
      { uid: 42 },
      null,
      ['user-a'],
    ])('壊れた値(%p)は null', async (value) => {
      await AsyncStorage.setItem(START_TOO_OLD_NOTICE_STORAGE_KEY, JSON.stringify(value));
      expect(await loadStartTooOldNotice()).toBeNull();
    });

    it('cleanup parser(parseLocalAccountData)は known ownership として認識する', async () => {
      await writeStartTooOldNotice('user-a');
      const raw = await AsyncStorage.getItem(START_TOO_OLD_NOTICE_STORAGE_KEY);
      expect(JSON.parse(raw!)).toEqual({ uid: 'user-a' });
      expect(parseLocalAccountData('user-a', [[START_TOO_OLD_NOTICE_STORAGE_KEY, raw]]).ownership).toBe('known');
    });
  });

  describe('adoptNativeStartTooOldNotice(ロック画面からの印の取り込み)', () => {
    it('native の印の uid が一致すれば、端末の印に取り込み native 側は消す', async () => {
      mockGetStartTooOldNoticeUid.mockReturnValue('user-a');

      await adoptNativeStartTooOldNotice('user-a');

      expect(await loadStartTooOldNotice()).toEqual({ uid: 'user-a' });
      expect(mockClearStartTooOldNotice).toHaveBeenCalledTimes(1);
    });

    it('native の印が無ければ何もしない', async () => {
      mockGetStartTooOldNoticeUid.mockReturnValue(null);

      await adoptNativeStartTooOldNotice('user-a');

      expect(await loadStartTooOldNotice()).toBeNull();
      expect(mockClearStartTooOldNotice).not.toHaveBeenCalled();
    });

    it('native の印が別アカウントのものなら取り込まず、native 側にも残す(データを失わない側に倒す)', async () => {
      mockGetStartTooOldNoticeUid.mockReturnValue('user-other');

      await adoptNativeStartTooOldNotice('user-a');

      expect(await loadStartTooOldNotice()).toBeNull();
      expect(mockClearStartTooOldNotice).not.toHaveBeenCalled();
    });

    it('StudySync の呼び出しが例外を投げても無視する', async () => {
      mockGetStartTooOldNoticeUid.mockImplementation(() => { throw new Error('native-failure'); });

      await expect(adoptNativeStartTooOldNotice('user-a')).resolves.toBeUndefined();
      expect(await loadStartTooOldNotice()).toBeNull();
    });
  });
});
