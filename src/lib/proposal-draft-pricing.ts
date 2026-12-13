import { PRICING_LABELS, resolvePricing } from "./proposal-pricing";

type DraftPrice = Parameters<typeof resolvePricing>[0] & {
  description: string;
  included?: boolean;
};

// Na RPC versionada (0024 e 0062) não há pricing em items nem em
// draftItemOptions. Só a lista interna das opções preserva optional.
export function draftPricingIssue(items: readonly DraftPrice[]): string | null {
  for (const item of items) {
    const selected = resolvePricing(item);
    const stored = resolvePricing({
      ...item,
      pricing: null,
      optional: item.included === false && !!item.optional,
    });
    if (selected !== stored) {
      return `Revise o tipo de valor de “${item.description}” em Serviços. O sistema gravaria “${PRICING_LABELS[stored]}” em vez de “${PRICING_LABELS[selected]}”.`;
    }
  }
  return null;
}
