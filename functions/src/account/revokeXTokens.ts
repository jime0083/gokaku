/**
 * Server-only: best-effort revoke of the X credential stored for uid, before
 * account deletion removes xTokens/{uid} (requirements 4-7, problem P-174,
 * 2026-11-17 decision). Never throws: a revoke failure must not block
 * deletion, and the server token is deleted either way by deleteRelatedData.
 */
import { getFirestore } from 'firebase-admin/firestore';

import { ensureAdminApp } from '../firebaseAdmin';
import { AuthorizationConfigError, readAuthorizationConfig } from '../xAuth/config';
import { revokeReplacedCredential } from '../xAuth/revokeCredential';
import { runXRequest } from '../xUsage';

function activeEnvelope(data: Record<string, unknown> | undefined): {
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
} | null {
  if (data === undefined) return null;
  const { encryptedAccessToken, encryptedRefreshToken } = data;
  if (typeof encryptedAccessToken !== 'string' || typeof encryptedRefreshToken !== 'string') {
    return null;
  }
  return { encryptedAccessToken, encryptedRefreshToken };
}

export async function revokeXTokens(uid: string): Promise<void> {
  try {
    ensureAdminApp();
    const snapshot = await getFirestore().doc(`xTokens/${uid}`).get();
    const envelope = activeEnvelope(snapshot.data());
    if (envelope === null) return;
    let config;
    try {
      config = readAuthorizationConfig();
    } catch (error) {
      if (error instanceof AuthorizationConfigError) return;
      throw error;
    }
    await revokeReplacedCredential(uid, envelope, {
      fetch: (url, init) => runXRequest('revoke', () => globalThis.fetch(url, init)),
      credentials: config.credentials,
      encryptionKey: config.encryptionKey,
    });
  } catch {
    // Best effort; account deletion proceeds regardless (problem P-174).
  }
}
