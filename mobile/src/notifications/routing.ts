/**
 * Où mène une notification touchée, et comment elle se présente application ouverte.
 *
 * Pur : `_layout.tsx` n'y passe que le `data` de la notification.
 */

export interface NotificationPresentation {
  shouldPlaySound: boolean;
  shouldSetBadge: boolean;
  shouldShowBanner: boolean;
  shouldShowList: boolean;
}

type Data = Record<string, unknown> | null | undefined;

function isTimerData(data: Data): data is { kind: 'timer'; sessionId: string; step: number } {
  return (
    !!data &&
    data.kind === 'timer' &&
    typeof data.sessionId === 'string' &&
    data.sessionId !== '' &&
    Number.isInteger(data.step) &&
    (data.step as number) >= 0
  );
}

/** `/cooking/<session>?step=<n>` pour un minuteur, `/item/<lot>` pour une alerte de péremption, `null` sinon. */
export function routeForNotification(data: Data): string | null {
  if (isTimerData(data)) return `/cooking/${encodeURIComponent(data.sessionId)}?step=${data.step}`;

  if (data && typeof data.stockItemId === 'string' && data.stockItemId !== '') {
    return `/item/${encodeURIComponent(data.stockItemId)}`;
  }

  return null;
}

/**
 * Un minuteur qui sonne doit s'entendre même application ouverte : on a les
 * mains dans la farine. Une alerte de péremption, elle, reste silencieuse à
 * l'écran : elle arrive souvent quand on regarde déjà son stock.
 */
export function presentationFor(data: Data): NotificationPresentation {
  return {
    shouldPlaySound: isTimerData(data),
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  };
}
