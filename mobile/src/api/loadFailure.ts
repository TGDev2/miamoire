/**
 * What to say when a screen could not be loaded. Status 0 is « no answer read »
 * (`ApiError`): its own message names the server address, which helps whoever
 * runs the server and nobody at the table.
 */
export function loadFailureText(exception: unknown): string {
  const failure = exception as { status?: unknown; message?: unknown } | null | undefined;

  if (0 !== failure?.status && 'string' === typeof failure?.message && '' !== failure.message) {
    return failure.message;
  }

  return "Le réseau ne répond pas. Rien n'est perdu.";
}
