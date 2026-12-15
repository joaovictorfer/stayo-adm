import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertNotUnderReview,
  isUnderReview,
  readReviewScope,
  REVIEW_MESSAGE,
  REVIEW_UNAVAILABLE,
  type ReviewScope,
} from "./c1-review";
import { checkReviewSelection } from "./c1-review-client";
import { withReviewLease } from "./c1-upload.server";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("./api/supabase-client", () => ({ getSupabaseBrowserClient: () => ({ rpc }) }));

const id = (n: number) => `dddddddd-aaaa-4111-8111-${String(n).padStart(12, "0")}`;
const active: ReviewScope = {
  active: true,
  implementation_ids: [id(1), id(2)],
  core_property_ids: [id(3), id(4)],
  reservation_ids: [id(5)],
  central_reservation_ids: [id(6)],
  task_ids: [id(7)],
};
const inactive: ReviewScope = {
  active: false,
  implementation_ids: [],
  core_property_ids: [],
  reservation_ids: [],
  central_reservation_ids: [],
  task_ids: [],
};
const ok = (data: unknown) => ({ data, error: null });

beforeEach(() => {
  rpc.mockReset();
});

describe("C1 · identidade e disponibilidade", () => {
  it.each([
    { implementationId: id(1), corePropertyId: null },
    { implementationId: id(2), corePropertyId: id(8) },
    { corePropertyId: id(3), implementationId: id(8) },
    { corePropertyId: id(4).toUpperCase() },
    { reservationId: id(5) },
    { centralReservationId: id(6) },
    { taskId: id(7) },
  ])("reconhece cada origem separadamente %o", (target) => {
    expect(isUnderReview(active, target)).toBe(true);
    expect(() => assertNotUnderReview(active, target)).toThrow(REVIEW_MESSAGE);
    expect(isUnderReview(inactive, target)).toBe(false);
  });

  it("revalida o lote completo antes do efeito, mesmo se estava liberado ao abrir a tela", async () => {
    rpc.mockResolvedValueOnce(ok(inactive)).mockResolvedValueOnce(ok(active));
    const targets = [{ implementationId: id(42) }, { implementationId: id(2) }];
    await checkReviewSelection(targets);
    await expect(checkReviewSelection(targets)).rejects.toThrow(REVIEW_MESSAGE);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    { data: active, error: { message: "privado" } },
    ok(null),
    ok({ active: false }),
    ok({ ...active, active: false }),
    ok({ ...active, task_ids: null }),
    ok({ ...active, core_property_ids: [id(3), id(3)] }),
    ok({ ...active, implementation_ids: [] }),
    ok({ ...active, implementation_ids: [id(1), id(1)] }),
    ok({ ...active, implementation_ids: [id(1), id(2), id(3)] }),
    ok({ ...active, implementation_ids: [id(1), id(2), id(3), id(4)] }),
    ok({ ...active, core_property_ids: [id(3), id(4), id(3)] }),
  ])("recusa resultado indisponível ou inválido %#", async (answer) => {
    rpc.mockResolvedValue(answer);
    await expect(readReviewScope({ rpc })).rejects.toThrow(REVIEW_UNAVAILABLE);
  });

  it("não propaga o conteúdo de erros da origem", async () => {
    rpc.mockRejectedValue(new Error("conteúdo interno"));
    await expect(readReviewScope({ rpc })).rejects.toThrow(REVIEW_UNAVAILABLE);
  });
});

describe("C1 · fronteira com Storage e provedor", () => {
  it("nega antes do efeito se a operação estiver bloqueada", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: REVIEW_MESSAGE } });
    const effect = vi.fn();
    await expect(withReviewLease("receipt", id(9), effect)).rejects.toThrow(REVIEW_MESSAGE);
    expect(effect).not.toHaveBeenCalled();
  });

  it("confere o ID da operação e libera só depois da conclusão", async () => {
    rpc.mockResolvedValueOnce(ok(id(8))).mockResolvedValueOnce(ok(null));
    const result = await withReviewLease("checklist", id(7), async () => {
      expect(rpc).toHaveBeenCalledTimes(1);
      return "ok";
    });
    expect(result).toBe("ok");
    expect(rpc).toHaveBeenNthCalledWith(1, "c1_begin_upload", { p_kind: "checklist", p_id: id(7) });
    expect(rpc).toHaveBeenNthCalledWith(2, "c1_end_upload", { p_lease: id(8) });
  });

  it("preserva a pendência quando o resultado do provedor é incerto", async () => {
    rpc.mockResolvedValueOnce(ok(id(8)));
    await expect(
      withReviewLease("charge", id(9), async () => {
        throw new Error("resposta perdida");
      }),
    ).rejects.toThrow("resposta perdida");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("não cria pendência para os outros imóveis", async () => {
    rpc.mockResolvedValueOnce(ok(null));
    await expect(withReviewLease("project", id(42), async () => true)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
