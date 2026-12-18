/**
 * What a failed request means for the session — pure rules, testable without Expo.
 *
 * `status` is read on any object rather than through `ApiError`: `client.ts`
 * imports Expo modules, and this file must stay loadable by `node --test`.
 */

/**
 * Why the household could not be reopened at startup.
 *
 * - `refused`: the server answered and the code no longer opens this household
 *   (regenerated elsewhere, household deleted). Back to setup is right.
 * - `unreachable`: anything else — no network, a 5xx, a timeout, even a secure
 *   storage failure. The stored household is kept: a transport error is not
 *   missing data.
 */
export type StartupFailure = 'refused' | 'unreachable';

export function classifyStartupFailure(error: unknown): StartupFailure {
  const status = typeof error === 'object' && error !== null ? (error as { status?: unknown }).status : undefined;

  return status === 401 || status === 404 ? 'refused' : 'unreachable';
}

/** A 401 on a household request means the stored code is dead; an anonymous one says nothing about it. */
export function shouldSignOut(status: number, anonymous: boolean): boolean {
  return status === 401 && !anonymous;
}
