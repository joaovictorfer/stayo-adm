import blackLogo from "@/assets/stayo-logo-black.png.asset.json";
import greenLogo from "@/assets/stayo-logo-green.png.asset.json";
import sandLogo from "@/assets/stayo-logo-sand.png.asset.json";
import squareGreenLogo from "@/assets/stayo-logo-square-green.png.asset.json";
import squareWhiteLogo from "@/assets/stayo-logo-square-white.png.asset.json";
import whiteLogo from "@/assets/stayo-logo-white.png.asset.json";

export type StayoLogoVariant =
  "green" | "white" | "black" | "sand" | "square-green" | "square-white";

const sources: Record<StayoLogoVariant, string> = {
  green: greenLogo.url,
  white: whiteLogo.url,
  black: blackLogo.url,
  sand: sandLogo.url,
  "square-green": squareGreenLogo.url,
  "square-white": squareWhiteLogo.url,
};

export const stayoLogoUrl = (variant: StayoLogoVariant = "green") => sources[variant];
