/**
 * Server-only best-effort revoke of one previously active X credential pair.
 * Decrypts the stored envelopes and calls POST /2/oauth2/revoke once per
 * token (access and refresh; see revokeTransport.ts for why both are sent
 * independently). Never throws: a revoke failure must not block account
 * deletion or re-linking (requirements 4-7, problem P-174, 2026-11-17
 * decision). Failures are recorded with a fixed, token-free log event only.
 */
import { warn } from 'firebase-functions/logger';

import { decrypt } from './crypto';
import { revokeToken } from './revokeTransport';
import type { TokenCredentials, TokenFetch } from './tokenTransport';

const FAILURE_EVENT = 'x_token_revoke_failed';

export interface ReplacedCredentialEnvelope {
  readonly encryptedAccessToken: string;
  readonly encryptedRefreshToken: string;
}

export interface RevokeCredentialDeps {
  readonly fetch: TokenFetch;
  readonly credentials: TokenCredentials;
  readonly encryptionKey: string;
}

/** Logging must never throw or extend this best-effort operation's failure. */
function safeWarn(): void {
  try {
    warn(FAILURE_EVENT);
  } catch {
    // Logging failures are discarded.
  }
}

export async function revokeReplacedCredential(
  uid: string,
  envelope: ReplacedCredentialEnvelope,
  deps: RevokeCredentialDeps,
): Promise<void> {
  try {
    const accessToken = decrypt(envelope.encryptedAccessToken, deps.encryptionKey, {
      uid, purpose: 'accessToken',
    });
    const refreshToken = decrypt(envelope.encryptedRefreshToken, deps.encryptionKey, {
      uid, purpose: 'refreshToken',
    });
    const [accessOutcome, refreshOutcome] = await Promise.all([
      revokeToken(deps.fetch, deps.credentials, accessToken),
      revokeToken(deps.fetch, deps.credentials, refreshToken),
    ]);
    if (accessOutcome !== 'revoked' || refreshOutcome !== 'revoked') safeWarn();
  } catch {
    safeWarn();
  }
}
