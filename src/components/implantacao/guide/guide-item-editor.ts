import type { GuideItemInput } from "../../../lib/api/guides";

export interface EditorValue extends GuideItemInput {
  enabled: boolean;
}

export const emptyItem = (category = "Cozinha"): EditorValue => ({
  category,
  name: "",
  recommended_quantity: 1,
  quantity_text: null,
  size_text: null,
  description: null,
  tip: null,
  purchase_url: null,
  image_path: null,
  classification: "recomendado",
  display_order: 0,
  enabled: true,
});
