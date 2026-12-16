import { useState } from "react";
import { cn } from "@/lib/utils";
import { stayoLogoUrl, type StayoLogoVariant } from "./stayo-logo";

export type { StayoLogoVariant } from "./stayo-logo";

/**
 * Logos oficiais STAYO Gramado — use sempre este componente, nunca o nome em texto.
 * - green: fundos claros (padrão)
 * - white: fundos escuros/navy/fotos
 * - black: impressão monocromática
 * - sand: marca d'água sobre fundos escuros ou areia
 * - square-green / square-white: selos quadrados (ícone de app, avatar, capas)
 */
export function StayoLogo({
  variant = "green",
  className,
  decorative = false,
}: {
  variant?: StayoLogoVariant;
  className?: string;
  decorative?: boolean;
}) {
  const [unavailable, setUnavailable] = useState<StayoLogoVariant>();
  const fallback = unavailable === variant;
  return (
    <img
      ref={(img) => {
        // O erro de rede pode ocorrer antes de o React hidratar a imagem.
        if (!fallback && img?.complete && !img.naturalWidth) setUnavailable(variant);
      }}
      src={fallback ? "/apple-touch-icon.png" : stayoLogoUrl(variant)}
      onError={fallback ? undefined : () => setUnavailable(variant)}
      style={fallback ? { maxHeight: "4rem", maxWidth: "4rem", borderRadius: "0.5rem" } : undefined}
      alt={decorative ? "" : "Stayo Gramado"}
      aria-hidden={decorative || undefined}
      className={cn("block object-contain", className)}
    />
  );
}
