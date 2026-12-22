/**
 * scripts/dev-state.js のテスト(タスク 9-T3)。
 * 純粋な関数(引数の検証・資格IDの解決・フローの選択・状態ファイルの読み書き)だけを対象にし、
 * Emulator・Metro・Maestro・シミュレータは使わない(それらは手元の iPhone SE での確認で検証済み)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseArgs,
  resolveCertById,
  resolveRegisterFlow,
  readState,
  writeState,
  removeState,
} = require('./dev-state');

describe('parseArgs', () => {
  it('stop は余分な引数がなければ受け付ける', () => {
    expect(parseArgs(['stop'])).toEqual({ command: 'stop' });
  });

  it('stop に余分な引数があれば Error', () => {
    expect(() => parseArgs(['stop', 'extra'])).toThrow(/余分な引数/);
  });

  it('home と stop 以外の最初の引数は Error', () => {
    expect(() => parseArgs(['other'])).toThrow(/home か stop/);
    expect(() => parseArgs([])).toThrow(/home か stop/);
  });

  it('home --device だけなら既定の route(exam)になる', () => {
    expect(parseArgs(['home', '--device', 'UDID-1'])).toEqual({
      command: 'home',
      device: 'UDID-1',
      route: 'exam',
      certId: null,
      otherName: null,
    });
  });

  it('home は --device がなければ Error', () => {
    expect(() => parseArgs(['home'])).toThrow(/--device/);
  });

  it('値が必要な引数の値が無ければ Error', () => {
    expect(() => parseArgs(['home', '--device'])).toThrow(/--device には値が必要/);
  });

  it('不明な引数は Error', () => {
    expect(() => parseArgs(['home', '--device', 'UDID-1', '--unknown', 'x'])).toThrow(/不明な引数/);
  });

  it('--route は exam か cert のみ', () => {
    expect(() => parseArgs(['home', '--device', 'UDID-1', '--route', 'other'])).toThrow(/exam か cert/);
  });

  it('--route exam のとき --cert・--other-name は指定できない', () => {
    expect(() =>
      parseArgs(['home', '--device', 'UDID-1', '--route', 'exam', '--cert', 'bookkeeping-3'])
    ).toThrow(/--route exam/);
    expect(() =>
      parseArgs(['home', '--device', 'UDID-1', '--route', 'exam', '--other-name', '合格検定'])
    ).toThrow(/--route exam/);
  });

  it('--route cert のとき --cert か --other-name のどちらかが必須', () => {
    expect(() => parseArgs(['home', '--device', 'UDID-1', '--route', 'cert'])).toThrow(/--cert <資格のid>/);
  });

  it('--route cert のとき --cert と --other-name を同時に指定できない', () => {
    expect(() =>
      parseArgs([
        'home', '--device', 'UDID-1', '--route', 'cert',
        '--cert', 'bookkeeping-3', '--other-name', '合格検定',
      ])
    ).toThrow(/同時に指定できません/);
  });

  it('--route cert --cert <id> で資格ルート(一覧)になる', () => {
    expect(parseArgs(['home', '--device', 'UDID-1', '--route', 'cert', '--cert', 'bookkeeping-3'])).toEqual({
      command: 'home',
      device: 'UDID-1',
      route: 'cert',
      certId: 'bookkeeping-3',
      otherName: null,
    });
  });

  it('--route cert --other-name <名前> で資格ルート(その他)になる', () => {
    expect(
      parseArgs(['home', '--device', 'UDID-1', '--route', 'cert', '--other-name', '合格検定'])
    ).toEqual({
      command: 'home',
      device: 'UDID-1',
      route: 'cert',
      certId: null,
      otherName: '合格検定',
    });
  });

  it('--other-name が空(トリムして空)なら Error', () => {
    expect(() =>
      parseArgs(['home', '--device', 'UDID-1', '--route', 'cert', '--other-name', '  '])
    ).toThrow(/空にできません/);
  });
});

describe('resolveCertById', () => {
  const certifications = [
    { id: 'it-passport', name: 'ITパスポート', upperHours: 100 },
    { id: 'bookkeeping-3', name: '日商簿記3級', upperHours: 100 },
  ];

  it('一覧にある id ならその資格データを返す', () => {
    expect(resolveCertById(certifications, 'bookkeeping-3')).toEqual(certifications[1]);
  });

  it('一覧にない id なら、一覧を含む Error', () => {
    expect(() => resolveCertById(certifications, 'nonexistent')).toThrow(
      /it-passport, bookkeeping-3/
    );
  });
});

describe('resolveRegisterFlow', () => {
  const cert = { id: 'bookkeeping-3', name: '日商簿記3級', upperHours: 100 };

  it('route=exam なら受験ルートのフロー・env なし', () => {
    const flow = resolveRegisterFlow({ route: 'exam', certId: null, otherName: null }, null);
    expect(flow.flowPath).toMatch(/register_exam_to_billing\.yaml$/);
    expect(flow.extraEnv).toEqual({});
  });

  it('route=cert かつ certId ありなら資格ルート(一覧)のフロー・資格名と id を env で渡す', () => {
    const flow = resolveRegisterFlow({ route: 'cert', certId: 'bookkeeping-3', otherName: null }, cert);
    expect(flow.flowPath).toMatch(/register_cert_list_to_billing\.yaml$/);
    expect(flow.extraEnv).toEqual({ CERT_SEARCH_TEXT: '日商簿記3級', CERT_ROW_ID: 'bookkeeping-3' });
  });

  it('route=cert かつ otherName ありなら資格ルート(その他)のフロー・名前を env で渡す', () => {
    const flow = resolveRegisterFlow({ route: 'cert', certId: null, otherName: '合格検定' }, null);
    expect(flow.flowPath).toMatch(/register_cert_other_to_billing\.yaml$/);
    expect(flow.extraEnv).toEqual({ CERT_OTHER_NAME: '合格検定' });
  });
});

describe('readState・writeState・removeState', () => {
  let stateFilePath;

  beforeEach(() => {
    stateFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gokaku-dev-state-test-')), 'state.json');
  });

  afterEach(() => {
    fs.rmSync(path.dirname(stateFilePath), { recursive: true, force: true });
  });

  it('ファイルが無ければ null', () => {
    expect(readState(stateFilePath)).toBeNull();
  });

  it('書いた内容をそのまま読み返せる', () => {
    const state = { emulatorPid: 111, metroPid: 222, projectId: 'demo-gokaku', startedAt: '2026-12-22T00:00:00Z' };
    writeState(state, stateFilePath);
    expect(readState(stateFilePath)).toEqual(state);
  });

  it('消した後は null に戻る', () => {
    writeState({ emulatorPid: 1, metroPid: 2, projectId: 'demo-gokaku', startedAt: 'x' }, stateFilePath);
    removeState(stateFilePath);
    expect(readState(stateFilePath)).toBeNull();
  });

  it('無い状態で消しても例外にならない', () => {
    expect(() => removeState(stateFilePath)).not.toThrow();
  });
});
