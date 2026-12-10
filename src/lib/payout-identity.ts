/** Pendência persistida no conjunto existente; não certifica identidade civil. */
export const IDENTITY_PENDING = "identity_pending";

export function hasPendingIdentity(row: { missing_amounts?: readonly string[] | null }): boolean {
  return row.missing_amounts?.includes(IDENTITY_PENDING) ?? false;
}

/** Reconcilia só identidade, preservando todos os marcadores de outros domínios. */
export function identityPendingMarkers(
  markers: readonly string[] | null | undefined,
  complete: boolean,
): string[] {
  const next = (markers ?? []).filter((marker) => marker !== IDENTITY_PENDING);
  if (!complete) next.push(IDENTITY_PENDING);
  return [...new Set(next)];
}
