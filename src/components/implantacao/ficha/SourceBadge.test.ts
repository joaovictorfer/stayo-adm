import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DivergenceBox } from "./SourceBadge";

vi.mock("../../ui/button", () => ({ Button: "button" }));

it("mantém a conferência da divergência sem oferecer um aceite indisponível", () => {
  const props = {
    label: "Nome",
    official: "Atual",
    submitted: "Proposto",
    checking: false,
    onOfficial: vi.fn(),
    onCheck: vi.fn(),
  };
  const render = (onSubmitted?: () => void) =>
    renderToStaticMarkup(createElement(DivergenceBox, { ...props, onSubmitted }));
  const readOnly = render();
  expect(readOnly).toContain("Atual");
  expect(readOnly).toContain("Proposto");
  expect(readOnly).toContain("Usar oficial");
  expect(readOnly).toContain("Conferir no local");
  expect(readOnly).not.toContain("Aceitar enviado");
  expect(render(vi.fn())).toContain("Aceitar enviado");
});
