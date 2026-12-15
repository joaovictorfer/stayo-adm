import { isUnderReview, type ReviewScope } from "./c1-review";

type PayoutProperty = {
  id: string;
  code: string;
  core_property_id?: string | null;
};

export function payoutTarget(property: PayoutProperty) {
  return { implementationId: property.id, corePropertyId: property.core_property_id ?? null };
}

export function payoutReviewBlockers(
  scope: ReviewScope | undefined,
  selection: readonly PayoutProperty[],
) {
  return selection.filter((item) => isUnderReview(scope, payoutTarget(item)));
}

/** Em um lote de relatórios, nenhuma seção pode desaparecer por filtro ou troca de seleção. */
export function assertPayoutSelectionComplete(
  ids: readonly string[],
  sections: readonly { id: string }[],
) {
  const expected = new Set(ids);
  if (
    !ids.length ||
    expected.size !== ids.length ||
    sections.length !== ids.length ||
    sections.some((section) => !expected.delete(section.id))
  ) {
    throw new Error("A seleção de imóveis mudou. Confira os imóveis antes de emitir.");
  }
}
