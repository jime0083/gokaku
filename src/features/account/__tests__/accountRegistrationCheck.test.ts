import {
  AccountRegistrationCheckFailedError,
  checkAccountRegistration,
  type CheckAccountRegistrationDeps,
} from '../accountRegistrationCheck';

const UID = 'signed-in-uid';

function depsReturning(value: string | null): CheckAccountRegistrationDeps {
  return { readActiveGoalId: jest.fn().mockResolvedValue(value) };
}

function depsRejecting(error: unknown): CheckAccountRegistrationDeps {
  return { readActiveGoalId: jest.fn().mockRejectedValue(error) };
}

describe('checkAccountRegistration(3-5b-1)', () => {
  it('activeGoalId があれば registered を返す', async () => {
    const deps = depsReturning('goal-1');

    await expect(checkAccountRegistration(deps, UID)).resolves.toBe('registered');
    expect(deps.readActiveGoalId).toHaveBeenCalledWith(UID);
  });

  it('activeGoalId がなければ not-registered を返す', async () => {
    await expect(checkAccountRegistration(depsReturning(null), UID)).resolves.toBe('not-registered');
  });

  it('読み取りに失敗したら AccountRegistrationCheckFailedError を投げる(not-registered に畳まない)', async () => {
    await expect(checkAccountRegistration(depsRejecting(new Error('network error')), UID))
      .rejects.toBeInstanceOf(AccountRegistrationCheckFailedError);
  });

  it.each(['', null, undefined, 42])('uid が空・不正(%j)なら読み取りを行わず例外を投げる', async (uid) => {
    const deps = depsReturning('goal-1');

    await expect(checkAccountRegistration(deps, uid as never))
      .rejects.toBeInstanceOf(AccountRegistrationCheckFailedError);
    expect(deps.readActiveGoalId).not.toHaveBeenCalled();
  });
});
