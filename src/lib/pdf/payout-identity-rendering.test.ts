import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFFont, PDFPage } from "pdf-lib";
import {
  generatePayoutPdf,
  payoutPdfBalance,
  payoutPdfDocument,
  type PayoutPdfInput,
  type PayoutPdfReservation,
} from "./payout-pdf";
import { generateAnnualPayoutPdf } from "./payout-annual-pdf";

// Synthetic identity only; no production reservation or personal document is used.
const reservation: PayoutPdfReservation = {
  reservation_code: "SYNTH-IDENTITY-001",
  channel: "direta",
  guest_name: "Titular sintético de teste",
  guest_cpf: "12345678909",
  guest_document: "TEST-PASS-0001",
  checkin_date: "2026-10-02",
  checkout_date: "2026-10-04",
  payout_flow: "stayo",
  gross_cents: 100000,
  cleaning_cents: 10000,
  platform_fee_cents: 0,
  owner_direct_cents: 0,
};
const input: PayoutPdfInput = {
  property: "Imóvel sintético",
  propertyCode: "TEST-IDENTITY",
  competence: "2026-10",
  adminFeePercent: 20,
  reservations: [reservation],
  expenses: [],
  transfers: [],
  issuedAt: new Date("2026-11-01T12:00:00Z"),
  palette: {
    navy: [0, 0, 0.2],
    cobalt: [0, 0, 0.6],
    coral: [0.7, 0, 0],
    gold: [0.5, 0.4, 0],
    paper: [1, 1, 1],
    ink: [0, 0, 0],
    muted: [0.4, 0.4, 0.4],
    border: [0.8, 0.8, 0.8],
    soft: [0.95, 0.95, 0.95],
    onSolid: [1, 1, 1],
  },
};

afterEach(() => vi.restoreAllMocks());

describe("documentos de titular com identidade pendente", () => {
  it("suprime CPF e documento estrangeiro retidos, preservando os demais estados", () => {
    expect(payoutPdfDocument({ ...reservation, missing_amounts: ["identity_pending"] })).toBe(
      "Identidade pendente",
    );
    expect(
      payoutPdfDocument({ ...reservation, guest_cpf: null, missing_amounts: ["identity_pending"] }),
    ).toBe("Identidade pendente");
    expect(payoutPdfDocument(reservation)).toBe("123.456.789-09");
    expect(payoutPdfDocument({ ...reservation, guest_cpf: null })).toBe(
      "Doc. estrangeiro TEST-PASS-0001",
    );
    expect(payoutPdfDocument({ ...reservation, guest_cpf: null, guest_document: null })).toBe(
      "Não informado",
    );
  });

  it("mantém valores e divisão, mas não apresenta o fechamento como definitivo", () => {
    const baseline = payoutPdfBalance(input);
    const pending = payoutPdfBalance({
      ...input,
      reservations: [{ ...reservation, missing_amounts: ["identity_pending"] }],
    });
    expect(pending.totalReservations).toBe(baseline.totalReservations);
    expect(pending.closingAmount).toBe(baseline.closingAmount);
    expect(pending.statement.balance).toBe(baseline.statement.balance);
    expect(pending.statement.ownerShare).toBe(baseline.statement.ownerShare);
    expect(pending.statement.isFinalBalance).toBe(false);
  });

  it("identifica a hipótese de taxa zero no PDF parcial e não exibe saldo se faltar o bruto", async () => {
    const draw = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(() => undefined);
    const data = {
      ...input,
      reservations: [{ ...reservation, missing_amounts: ["platform_fee", "identity_pending"] }],
    };
    await generatePayoutPdf(data);
    const captured = () =>
      draw.mock.calls
        .map(([value]) => value)
        .join(" ")
        .replace(/\s+/g, " ");
    expect(captured()).toContain("PARCIAL");
    expect(captured()).toContain("Estimativa com taxa de canal zero");
    expect(captured()).toContain("R$ 720,00");
    expect(captured()).not.toContain("123.456.789-09");
    draw.mockClear();
    await generatePayoutPdf({
      ...input,
      reservations: [{ ...reservation, missing_amounts: ["gross"] }],
    });
    expect(captured()).not.toContain("R$ 720,00");
    expect(captured()).toContain("VALOR EM APURAÇÃO");
  });

  it.each(["mensal", "anual"] as const)(
    "não entrega documento pendente ao renderizador do PDF %s",
    async (period) => {
      // Inspect the actual renderers at their text boundary; font assets/layout are not under test.
      const draw = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(() => undefined);
      vi.spyOn(PDFFont.prototype, "widthOfTextAtSize").mockImplementation(
        (value, size) => value.length * size * 0.45,
      );
      const pending = {
        ...input,
        reservations: [{ ...reservation, missing_amounts: ["identity_pending"] }],
      };
      if (period === "mensal") await generatePayoutPdf(pending);
      else
        await generateAnnualPayoutPdf({
          ...pending,
          year: 2026,
          includeFuture: true,
          lastClosed: "2026-12",
        });
      const rendered = draw.mock.calls.map(([value]) => value).join(" ");
      expect(rendered).toContain("PARCIAL");
      if (period === "mensal") {
        expect(rendered).toContain(reservation.reservation_code + " —");
        expect(rendered).not.toMatch(
          /Reserva em conferência|Identidade pendente|Registros pendentes|competência pela data/i,
        );
      } else expect(rendered).toContain("Reserva em conferência");
      expect(rendered).toContain(reservation.reservation_code);
      expect(rendered).not.toContain(reservation.guest_name);
      expect(rendered).not.toContain("123.456.789-09");
      expect(rendered).not.toContain("12345678909");
      expect(rendered).not.toContain("TEST-PASS-0001");
    },
  );
});
