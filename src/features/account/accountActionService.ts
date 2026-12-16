import AsyncStorage from '@react-native-async-storage/async-storage';

import { connectFirebaseEmulatorsIfNeeded, getCurrentUid } from '@/config/firebase';

import type { AccountOperationBlock } from '../../../modules/study-sync/src/StudySync.types';
import { cancelAllAchievementAndMissedNotifications } from '../timer/achievementNotificationScheduler';
import { callAccountAction, checkAccountDeletionStatus } from './accountActionApi';
import {
  clearAccountActionCheckpoint,
  saveAccountActionCheckpoint,
} from './accountActionCheckpoint';
import {
  createAccountActionFlow,
  type AccountAction,
  type AccountActionCheckpoint,
  type AccountActionFlowResult,
} from './accountActionFlow';
import type { AccountOperationLease } from './accountOperationGate';
import * as accountRuntime from './accountOperationRuntime';
import { appleAccountAdapter } from './appleAccountAdapter';
import { googleAccountAdapter } from './googleAccountAdapter';
import {
  cleanupLocalAccountData,
  inspectLocalAccountData,
  type LocalAccountStore,
} from './localAccountData';

export type {
  AccountAction,
  AccountActionCheckpoint,
  AccountActionFlowResult,
} from './accountActionFlow';
export type { AccountOperationBlock } from '../../../modules/study-sync/src/StudySync.types';

export type AccountActionNativePort = Pick<
  (typeof import('../../../modules/study-sync/src/StudySyncModule'))['default'],
  | 'getAccountOperationBlock'
  | 'beginAccountOperation'
  | 'inspectAccountOperation'
  | 'drainAccountOperation'
  | 'cleanupAccountOperation'
  | 'finishAccountOperation'
  | 'cancelAccountOperation'
>;

export type AccountActionOptions = Readonly<{
  /** UI keeps its Stack and incomplete overlay mounted while replacing the route. */
  launch: () => Promise<void>;
  /**
   * requirements 4-1「Google と Apple の両方がつながったアカウントの削除」(2026-12-08。3-11e-2)。
   * 削除の本人確認で選んだ方法。単一の方法しかない場合・logout では使われない
   */
  identityMethod?: AccountSignInMethod | null;
}>;

export type AccountActionOutcome = Readonly<{
  result: AccountActionFlowResult;
  retryOnly: boolean;
}>;

export type AccountActionPending = Readonly<{
  checkpoint: AccountActionCheckpoint | null;
  nativeBlock: AccountOperationBlock | null;
  retryOnly: boolean;
}>;

/** Share the exported singleton across every public caller. */
export type AccountActionService = Readonly<{
  perform: (
    action: AccountAction,
    expectedUid: string,
    options: AccountActionOptions,
  ) => Promise<AccountActionOutcome>;
  resume: (options: AccountActionOptions) => Promise<AccountActionOutcome>;
  /** Strict read. Rejection means the caller must retain its incomplete overlay. */
  inspectPending: () => Promise<AccountActionPending>;
}>;

export type AccountActionServiceDeps = Readonly<{
  store: LocalAccountStore;
  getCurrentUid: () => string | null;
  getNative: () => AccountActionNativePort;
  runtime: Pick<
    typeof accountRuntime,
    | 'accountOperationGate'
    | 'loadPendingCheckpoint'
    | 'getAccountCompletionConfirmed'
    | 'rememberCloudSuccess'
    | 'clearCompletionAfterSuccessfulFinalization'
  >;
  flushPendingRecords: (
    expectedUid: string,
    accountPermit: AccountOperationLease,
  ) => Promise<boolean>;
  reauthenticateAndRevoke: (
    expectedUid: string,
    identityMethod?: AccountSignInMethod | null,
  ) => Promise<void>;
  /** Must resolve only after the actual Cloud API verifies UID/action success. */
  authAccountAction: (expectedUid: string, action: AccountAction) => Promise<void>;
  /** Must resolve only after the actual Cloud API verifies this exact UID's Auth state. */
  checkDeletionStatus: (expectedUid: string) => Promise<boolean>;
  signOut: (expectedUid: string) => Promise<void>;
}>;

type Operation = {
  uid: string;
  action: AccountAction;
  native: AccountActionNativePort;
  block: AccountOperationBlock | null;
  permit: AccountOperationLease | null;
  cloudStarted: boolean;
  nativeFinished: boolean;
  metadataOnly: boolean;
};

function checkedBlock(value: AccountOperationBlock | null): AccountOperationBlock | null {
  if (value === null) return null;
  if (
    !value || value.version !== 1 ||
    typeof value.uid !== 'string' || value.uid.trim().length === 0 ||
    (value.action !== 'logout' && value.action !== 'delete') ||
    typeof value.operationId !== 'string' || value.operationId.trim().length === 0
  ) {
    throw new Error('account-service-native-state-invalid');
  }
  return { ...value };
}

function assertExactBlock(
  actual: AccountOperationBlock | null,
  expected: AccountOperationBlock,
): void {
  if (
    actual === null || actual.version !== expected.version ||
    actual.uid !== expected.uid || actual.action !== expected.action ||
    actual.operationId !== expected.operationId
  ) {
    throw new Error('account-service-operation-changed');
  }
}

export function createAccountActionService(
  deps: AccountActionServiceDeps,
): AccountActionService {
  let operation: Operation | null = null;
  let executing = false;
  let launchCallback: AccountActionOptions['launch'] | null = null;
  let identityMethod: AccountSignInMethod | null = null;
  let explicitRequest: Pick<AccountActionCheckpoint, 'uid' | 'action'> | null = null;
  let cloudEvidence: Pick<AccountActionCheckpoint, 'uid' | 'action'> | null = null;
  // Volatile, existing checkpoint shape only. The flow also remembers launch.
  // Keep its binding available to UI and recovery after a post-remove failure.
  let launchEvidence: AccountActionCheckpoint | null = null;

  function sameIdentity(
    record: Pick<AccountActionCheckpoint, 'uid' | 'action'> | null,
    uid: string,
    action: AccountAction,
  ): boolean {
    return record !== null && record.uid === uid && record.action === action;
  }

  function assertUid(uid: string): void {
    const current = deps.getCurrentUid();
    if (
      current !== uid &&
      !(current === null && deps.runtime.getAccountCompletionConfirmed(uid))
    ) {
      throw new Error('uid-changed');
    }
  }

  function retainLaunchEvidence(checkpoint: AccountActionCheckpoint): void {
    const current = operation;
    if (
      checkpoint.phase !== 'launch' || !current || !current.permit ||
      !sameIdentity(checkpoint, current.uid, current.action) ||
      (launchEvidence !== null &&
        !sameIdentity(launchEvidence, current.uid, current.action)) ||
      (cloudEvidence !== null &&
        !sameIdentity(cloudEvidence, current.uid, current.action))
    ) {
      throw new Error('account-service-completion-conflict');
    }
    assertUid(current.uid);
    current.permit.assertCurrentUid();
    if (!deps.runtime.getAccountCompletionConfirmed(current.uid)) {
      throw new Error('account-service-completion-unconfirmed');
    }
    if (cloudEvidence === null) {
      // A strictly loaded launch checkpoint is already confirmed Cloud progress.
      // Preserve that validated proof before deleting its durable metadata.
      // Native-only metadata never reaches this path and is never proof.
      deps.runtime.rememberCloudSuccess(current.uid);
      cloudEvidence = { uid: current.uid, action: current.action };
    }
    launchEvidence = { ...checkpoint };
  }

  function bound(
    uid?: string,
    action?: AccountAction,
    allowReleased = false,
  ): Operation {
    const current = operation;
    if (
      !current ||
      (uid !== undefined && current.uid !== uid) ||
      (action !== undefined && current.action !== action) ||
      (current.block === null && !current.metadataOnly)
    ) {
      throw new Error('account-service-operation-missing');
    }
    if (
      current.metadataOnly &&
      (
        !current.nativeFinished ||
        !sameIdentity(launchEvidence, current.uid, current.action) ||
        !sameIdentity(cloudEvidence, current.uid, current.action) ||
        !deps.runtime.getAccountCompletionConfirmed(current.uid)
      )
    ) {
      throw new Error('account-service-completion-unconfirmed');
    }
    assertUid(current.uid);
    if (!allowReleased && current.permit === null) {
      throw new Error('account-service-permit-missing');
    }
    current.permit?.assertCurrentUid();
    const actual = checkedBlock(current.native.getAccountOperationBlock());
    if (current.nativeFinished) {
      if (actual !== null) throw new Error('account-service-operation-changed');
    } else {
      if (current.block === null) throw new Error('account-service-operation-missing');
      assertExactBlock(actual, current.block);
    }
    return current;
  }

  function nativeBound(
    uid?: string,
    action?: AccountAction,
    allowReleased = false,
  ): Operation & { block: AccountOperationBlock } {
    const current = bound(uid, action, allowReleased);
    if (current.block === null || current.metadataOnly || current.nativeFinished) {
      throw new Error('account-service-native-operation-required');
    }
    return current as Operation & { block: AccountOperationBlock };
  }

  function guard(uid: string, action?: AccountAction, allowReleased = false) {
    return async (): Promise<void> => {
      bound(uid, action, allowReleased);
    };
  }

  async function releaseOperationBlock(uid: string): Promise<void> {
    const current = operation;
    if (!current || current.uid !== uid || current.permit === null) {
      throw new Error('account-service-operation-missing');
    }
    try {
      const saved = await deps.runtime.loadPendingCheckpoint();
      if (saved === null && !current.cloudStarted && current.block !== null) {
        const held = nativeBound(uid, current.action);
        held.native.cancelAccountOperation(
          uid, held.action, held.block.operationId,
        );
        if (checkedBlock(held.native.getAccountOperationBlock()) !== null) {
          throw new Error('account-service-cancel-incomplete');
        }
      }
    } finally {
      try {
        await deps.runtime.accountOperationGate.releaseAccount(uid);
      } finally {
        current.permit = null;
      }
    }
  }

  async function acquireOperationBlock(
    uid: string,
    action: AccountAction,
  ): Promise<boolean> {
    // A null current UID retrying an already-persisted cloud-pending delete
    // checkpoint is treated as confirmed server-side deletion (P-187): the
    // Auth user's removal can force this cached session to sign out locally
    // before the actual success response is ever recorded. Record that
    // evidence here, strictly from durable checkpoint content, before
    // acquireAccount's own null-auth gate below (which already requires it;
    // accountOperationGate.ts: "Only account permits accept null auth with
    // current completion evidence"). The flow only ever calls this with a
    // null current UID for that exact, already-validated scenario.
    if (
      action === 'delete' && deps.getCurrentUid() === null &&
      !deps.runtime.getAccountCompletionConfirmed(uid)
    ) {
      const saved = await deps.runtime.loadPendingCheckpoint();
      if (saved !== null && sameIdentity(saved, uid, action) && saved.phase === 'cloud-pending') {
        deps.runtime.rememberCloudSuccess(uid);
        cloudEvidence = { uid, action };
      }
    }

    const permit = await deps.runtime.accountOperationGate.acquireAccount(uid);
    let native: AccountActionNativePort;
    try {
      native = deps.getNative();
    } catch (error) {
      await deps.runtime.accountOperationGate.releaseAccount(uid);
      throw error;
    }
    const previous = operation;
    const current: Operation = {
      uid, action, native, permit, block: null,
      cloudStarted: false, nativeFinished: false, metadataOnly: false,
    };
    operation = current;
    try {
      const saved = await deps.runtime.loadPendingCheckpoint();
      assertUid(uid);
      permit.assertCurrentUid();
      if (saved !== null && !sameIdentity(saved, uid, action)) {
        throw new Error('account-service-checkpoint-conflict');
      }
      const existing = checkedBlock(native.getAccountOperationBlock());

      if (existing === null) {
        const recovery = saved?.phase === 'launch'
          ? saved
          : saved === null && sameIdentity(launchEvidence, uid, action)
            ? launchEvidence
            : null;
        if (recovery !== null) {
          // No native begin/inspect/drain/cleanup/finish or SDK action.
          // The existing JS permit protects checkpoint restoration/finalization.
          current.metadataOnly = true;
          current.nativeFinished = true;
          retainLaunchEvidence(recovery);
          bound(uid, action);
          return true;
        }
        if (saved !== null || launchEvidence !== null || cloudEvidence !== null) {
          throw new Error('account-service-completion-unconfirmed');
        }
      } else {
        if (existing.uid !== uid || existing.action !== action) {
          throw new Error('account-service-operation-changed');
        }
        if (saved === null) {
          // Only the human's explicit same-auth UID/action request may restart
          // a native-only operation from precloud. Resume never infers success.
          if (
            !sameIdentity(explicitRequest, uid, action) ||
            deps.getCurrentUid() !== uid ||
            launchEvidence !== null || cloudEvidence !== null
          ) {
            throw new Error('account-service-explicit-recovery-required');
          }
        }
        if (launchEvidence !== null && previous !== null) {
          if (previous.nativeFinished) {
            throw new Error('account-service-operation-changed');
          }
          if (previous.block !== null) assertExactBlock(existing, previous.block);
        }
      }

      const started = checkedBlock(native.beginAccountOperation(uid, action));
      if (started === null || started.uid !== uid || started.action !== action) {
        throw new Error('account-service-operation-changed');
      }
      // A returned replacement ID is not adopted, cancelled or cleaned up.
      if (existing !== null) assertExactBlock(started, existing);
      current.block = started;
      nativeBound(uid, action);
      return true;
    } catch (error) {
      await releaseOperationBlock(uid);
      throw error;
    }
  }

  const flow = createAccountActionFlow({
    getCurrentUid: deps.getCurrentUid,
    acquireOperationBlock,
    releaseOperationBlock,
    loadCheckpoint: () => deps.runtime.loadPendingCheckpoint(),
    saveCheckpoint: async (checkpoint) => {
      bound(checkpoint.uid, checkpoint.action);
      if (checkpoint.phase === 'launch') retainLaunchEvidence(checkpoint);
      await saveAccountActionCheckpoint(
        checkpoint, deps.store, guard(checkpoint.uid, checkpoint.action),
      );
    },
    inspectLocalState: async (uid) => {
      const held = nativeBound(uid);
      const js = await inspectLocalAccountData(uid, deps.store, guard(uid));
      nativeBound(uid);
      const native = await held.native.inspectAccountOperation(
        uid, held.action, held.block.operationId,
      );
      nativeBound(uid);
      if (
        !native || typeof native.measuring !== 'boolean' ||
        typeof native.pendingRecords !== 'boolean' ||
        (native.ownership !== 'known' && native.ownership !== 'unknown')
      ) {
        throw new Error('account-service-native-state-invalid');
      }
      return {
        measuring: js.measuring || native.measuring,
        ownership: js.ownership === 'known' && native.ownership === 'known'
          ? 'known' : 'unknown',
        pendingRecords: js.pendingRecords || native.pendingRecords,
      };
    },
    syncPendingRecords: async (uid) => {
      const held = nativeBound(uid);
      const complete = await deps.flushPendingRecords(uid, held.permit!);
      nativeBound(uid);
      if (complete !== true) throw new Error('account-service-pending-records');
      await held.native.drainAccountOperation(
        uid, held.action, held.block.operationId,
      );
      nativeBound(uid);
    },
    reauthenticateAndRevoke: async (uid) => {
      nativeBound(uid, 'delete');
      await deps.reauthenticateAndRevoke(uid, identityMethod);
      nativeBound(uid, 'delete');
    },
    authAccountAction: async (uid, action) => {
      const held = nativeBound(uid, action);
      held.cloudStarted = true;
      await deps.authAccountAction(uid, action);
      // Keep actual verified API success before any fallible check or await.
      deps.runtime.rememberCloudSuccess(uid);
      cloudEvidence = { uid, action };
      nativeBound(uid, action);
    },
    checkDeletionStatus: async (uid) => {
      nativeBound(uid, 'delete');
      const deleted = await deps.checkDeletionStatus(uid);
      if (deleted === true) {
        // Keep actual verified API evidence before any fallible post-await
        // check, mirroring authAccountAction's own success-recording order.
        deps.runtime.rememberCloudSuccess(uid);
        cloudEvidence = { uid, action: 'delete' };
      }
      nativeBound(uid, 'delete');
      return deleted;
    },
    cleanupLocalData: async (uid) => {
      const held = nativeBound(uid);
      await cleanupLocalAccountData(uid, deps.store, guard(uid));
      nativeBound(uid);
      // ログアウト・アカウント削除では達成・未達成の通知の予約もすべて消す(9-1c。requirements 11
      // 「9-1 の詳しい仕様」)。予約は端末(OS)側の状態で特定のUIDに紐づかないため、uidの一致確認は不要。
      // 取り消し自体は何度行っても安全(べき等)なため、このステップが再試行されても問題ない
      await cancelAllAchievementAndMissedNotifications();
      await held.native.cleanupAccountOperation(
        uid, held.action, held.block.operationId,
      );
      nativeBound(uid);
    },
    signOut: async (uid) => {
      nativeBound(uid);
      await deps.signOut(uid);
      nativeBound(uid);
    },
    launch: async () => {
      const held = bound();
      const callback = launchCallback;
      if (callback === null) throw new Error('account-service-launch-missing');
      await callback();
      bound(held.uid, held.action);
    },
    clearCheckpoint: async (uid, action) => {
      const held = bound(uid, action, true);
      if (held.permit !== null) throw new Error('account-service-release-required');
      const saved = await deps.runtime.loadPendingCheckpoint();
      bound(uid, action, true);
      if (
        saved === null || !sameIdentity(saved, uid, action) ||
        saved.phase !== 'launch'
      ) {
        throw new Error('account-service-checkpoint-conflict');
      }
      if (!held.nativeFinished) {
        const active = nativeBound(uid, action, true);
        await active.native.finishAccountOperation(
          uid, action, active.block.operationId,
        );
        held.nativeFinished = true;
      }
      bound(uid, action, true);
      await clearAccountActionCheckpoint(
        uid, action, deps.store, guard(uid, action, true),
      );
      // Forget only after the flow's own final post-await UID check succeeds.
    },
  });

  async function inspectPending(): Promise<AccountActionPending> {
    const saved = await deps.runtime.loadPendingCheckpoint();
    if (
      launchEvidence !== null &&
      (
        (saved !== null &&
          !sameIdentity(saved, launchEvidence.uid, launchEvidence.action)) ||
        !deps.runtime.getAccountCompletionConfirmed(launchEvidence.uid)
      )
    ) {
      throw new Error('account-service-completion-conflict');
    }
    const nativeBlock = checkedBlock(deps.getNative().getAccountOperationBlock());
    // Strict durable read always comes first. If remove already succeeded but
    // finalization failed, expose this flow's bound confirmed launch metadata.
    // The always-mounted UI can retain identity and retry without a new format.
    const checkpoint = saved ?? (launchEvidence === null ? null : { ...launchEvidence });
    return {
      checkpoint,
      nativeBlock,
      retryOnly: checkpoint !== null || nativeBlock !== null,
    };
  }

  async function execute(
    task: () => Promise<AccountActionFlowResult>,
    options: AccountActionOptions,
    request?: Pick<AccountActionCheckpoint, 'uid' | 'action'>,
  ): Promise<AccountActionOutcome> {
    if (executing) {
      return { result: { status: 'incomplete', reason: 'busy' }, retryOnly: true };
    }
    executing = true;
    launchCallback = options.launch;
    identityMethod = options.identityMethod ?? null;
    explicitRequest = request ?? null;
    try {
      let result = await task();
      if (result.status === 'complete') {
        try {
          const completed = bound(undefined, undefined, true);
          if (!completed.nativeFinished || completed.permit !== null) {
            throw new Error('account-service-finalization-incomplete');
          }
          deps.runtime.clearCompletionAfterSuccessfulFinalization(completed.uid);
          launchEvidence = null;
          cloudEvidence = null;
        } catch {
          result = { status: 'incomplete', reason: 'retry-required' };
        }
      }
      let retryOnly = true;
      try {
        retryOnly = (await inspectPending()).retryOnly;
      } catch {
        // Strict read failure retains the retry-only overlay.
      }
      return { result, retryOnly };
    } finally {
      launchCallback = null;
      identityMethod = null;
      explicitRequest = null;
      executing = false;
    }
  }

  return Object.freeze({
    perform: (action, expectedUid, options) =>
      execute(() => flow.run(action, expectedUid), options, { uid: expectedUid, action }),
    resume: (options) => execute(() => flow.resume(), options),
    inspectPending,
  });
}

export type AccountSignInMethod = 'google' | 'apple';
/**
 * requirements 4-1「Google と Apple の両方がつながったアカウントの削除」(2026-12-08。3-11e-2。
 * problem P-203)。両方のプロバイダがつながっている場合は 'both'
 */
export type AccountSignInMethodDetection = AccountSignInMethod | 'both';

/**
 * requirements 4-1「Google でログインした人のアカウント削除」(3-11e)・「Google と Apple の両方が
 * つながったアカウントの削除」(3-11e-2。problem P-203)。ログインに使った方法を Firebase のユーザーの
 * providerData から判断する。両方つながっている場合(providerData に google.com と apple.com の
 * 両方がある)は 'both' を返す(3-11e では今までどおり Apple 扱いだったが、3-11e-2 で区別する)。
 */
export function detectAccountSignInMethod(
  user: { providerData: readonly { providerId: string }[] },
): AccountSignInMethodDetection {
  const providerIds = user.providerData.map((info) => info.providerId);
  const hasGoogle = providerIds.includes('google.com');
  const hasApple = providerIds.includes('apple.com');
  if (hasGoogle && hasApple) return 'both';
  return hasGoogle ? 'google' : 'apple';
}

/**
 * requirements 4-1「Google と Apple の両方がつながったアカウントの削除」(2026-12-08。3-11e-2)。
 * 削除の確認画面が本人確認の方法を選ばせる「本人確認」の重ね表示を出す必要があるか(= 'both')を
 * 同期的に判定する。currentUser が expectedUid と一致しない場合は null(表示しない。安全側の既定)
 */
export function getCurrentAccountSignInMethod(
  expectedUid: string,
): AccountSignInMethodDetection | null {
  connectFirebaseEmulatorsIfNeeded();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as
    typeof import('@react-native-firebase/auth');
  const user = authSdk.getAuth().currentUser;
  if (!user || user.uid !== expectedUid) return null;
  return detectAccountSignInMethod(user);
}

/**
 * アカウント削除の本人確認・連携の解除を、ログインに使った方法に振り分ける(3-11e・3-11e-2)。
 * currentUser が expectedUid と一致しない(すでにログアウト済み等)場合は、これまでと同じく
 * appleAccountAdapter に委ね、adapter 自身の UID 確認で失敗させる(defaultDeps の挙動を変えない)。
 *
 * 両方つながっている場合(requirements 4-1 の 2026-12-08 決定。3-11e-2): identityMethod は画面の
 * 「本人確認」で選んだ方法。
 * - Google を選んだ場合: Google の本人確認・解除のあと、続けて Apple のサインイン・解除も行う
 *   (Apple の revokeToken には毎回その場のサインインで受け取るコードが要るため、常に行う)。
 * - Apple を選んだ場合: Apple の本人確認・解除のあと、Google のログインが端末に残っていれば
 *   (googleAccountAdapter.revokeIfLinked。GoogleSignin.hasPreviousSignIn())解除する。
 *   残っていない場合は解除せずに進める(requirements 4-1 の決定どおり、これは失敗に含めない)。
 * - identityMethod が無い(画面は必ず選ばせるため本来起きない)場合は安全側で失敗にする。
 */
export async function reauthenticateAndRevokeByMethod(
  expectedUid: string,
  identityMethod?: AccountSignInMethod | null,
): Promise<void> {
  connectFirebaseEmulatorsIfNeeded();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as
    typeof import('@react-native-firebase/auth');
  const user = authSdk.getAuth().currentUser;
  const detected: AccountSignInMethodDetection =
    user && user.uid === expectedUid ? detectAccountSignInMethod(user) : 'apple';

  if (detected === 'google') {
    await googleAccountAdapter.reauthenticateAndRevoke(expectedUid);
    return;
  }
  if (detected === 'apple') {
    await appleAccountAdapter.reauthenticateAndRevoke(expectedUid);
    return;
  }
  if (identityMethod === 'google') {
    await googleAccountAdapter.reauthenticateAndRevoke(expectedUid);
    await appleAccountAdapter.reauthenticateAndRevoke(expectedUid);
    return;
  }
  if (identityMethod === 'apple') {
    await appleAccountAdapter.reauthenticateAndRevoke(expectedUid);
    await googleAccountAdapter.revokeIfLinked(expectedUid);
    return;
  }
  throw new Error('account-action-identity-method-missing');
}

/**
 * ログアウト・削除時のサインアウト(3-11e)。requirements 3-2「1台の端末で使うアカウントは1つ」のため、
 * ログインに使った方法(Google のみ・Apple のみ・両方)に関わらず常に GoogleSignin.signOut() も行う
 * (ログアウト後に Google のログインが端末に残る理由がない)。
 * GoogleSignin.signOut()(ネイティブの GIDSignIn.signOut)はログインしていなくても常に成功し、
 * 端末のローカル状態を消すだけ(3-11e 調査済み。ios/Pods/GoogleSignIn/.../GIDSignIn.m)。
 * 万一失敗しても、Firebase からのサインアウトは止めない(先に Google、続けて Firebase の順で行い、
 * Google 側の失敗は無視して Firebase のサインアウトへ進む)。
 */
export async function signOutCurrentUser(expectedUid: string): Promise<void> {
  connectFirebaseEmulatorsIfNeeded();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as
    typeof import('@react-native-firebase/auth');
  const auth = authSdk.getAuth();
  if (auth.currentUser?.uid !== expectedUid) throw new Error('uid-changed');

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const googleSdk = require('@react-native-google-signin/google-signin') as
    typeof import('@react-native-google-signin/google-signin');
  try {
    await googleSdk.GoogleSignin.signOut();
  } catch {
    // Google 側のサインアウト失敗は Firebase のサインアウトを止めない(端末のローカル状態の掃除のため)。
  }
  if (authSdk.getAuth().currentUser?.uid !== expectedUid) {
    throw new Error('uid-changed');
  }

  await authSdk.signOut(auth);
}

const defaultDeps: AccountActionServiceDeps = {
  store: AsyncStorage,
  getCurrentUid,
  runtime: accountRuntime,
  getNative: () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../../../modules/study-sync/src/StudySyncModule') as
      typeof import('../../../modules/study-sync/src/StudySyncModule')).default;
  },
  flushPendingRecords: async (uid, permit) => {
    // Dedicated account sender; never pass the account permit to runNormal.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sender = require('../timer/studyEventSender') as
      typeof import('../timer/studyEventSender');
    return sender.flushStudyEventQueueForAccount(uid, permit);
  },
  reauthenticateAndRevoke: reauthenticateAndRevokeByMethod,
  authAccountAction: callAccountAction,
  checkDeletionStatus: checkAccountDeletionStatus,
  signOut: signOutCurrentUser,
};

/** Construction/import does not load native SDKs or perform production actions. */
export const accountActionService: AccountActionService =
  createAccountActionService(defaultDeps);
