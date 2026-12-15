import { describe, it, expect } from 'vitest';
import { ownerMonthProjection, ownerReservationProjection } from "./owner-workspace";

const row = { id: 'r1', reservation_code: 'RSV-1', channel: 'direta', guest_name: 'Hóspede', guest_cpf: '12345678901', checkin_date: '2026-10-02', checkout_date: '2026-10-05', payout_flow: 'stayo' as const, gross_cents: 245000, cleaning_cents: 25000, platform_fee_cents: 0, owner_direct_cents: 0 };
describe('owner workspace publication', () => {
  it("preserva a divisão do PDF sem publicar a limpeza ou a identidade", () => {
    const r = ownerReservationProjection(row, 20);
    expect([r.total, r.stayo, r.owner]).toEqual([220000, 44000, 176000]);
    expect(r).not.toHaveProperty("guestName");
    expect(r).not.toHaveProperty("cpfMasked");
    expect(r).not.toHaveProperty("identityPending");
    expect(JSON.stringify(r)).not.toContain('12345678901');
    expect(r).not.toHaveProperty('cleaning_cents');
  });
  it('uses each contract percentage', () => {
    const r = ownerReservationProjection(row, 15);
    expect([r.stayo, r.owner]).toEqual([33000, 187000]);
  });
  it("não publica identificação pendente nem modifica os valores da reserva", () => {
    const pending = ownerReservationProjection(
      { ...row, guest_name: "Titular sintético pendente", missing_amounts: ["identity_pending"] },
      20,
    );
    const complete = ownerReservationProjection(row, 20);
    expect(pending).toEqual(complete);
    expect(JSON.stringify(pending)).not.toContain("Titular sintético pendente");
    expect([pending.total, pending.stayo, pending.owner]).toEqual([
      complete.total,
      complete.stayo,
      complete.owner,
    ]);
    expect(JSON.stringify(pending)).not.toContain(row.guest_cpf);
  });
  it('does not infer a payment from the Airbnb channel', () => {
    expect(ownerReservationProjection({ ...row, channel: 'airbnb' }, 20).directConfirmed).toBe(false);
    expect(ownerReservationProjection({ ...row, channel: 'airbnb', payout_flow: 'platform_auto', missing_amounts: ['owner_direct'] }, 20).directReceipt).toBeNull();
  });
  it('preserves a legitimate zero but marks missing amounts', () => {
    expect(ownerReservationProjection({ ...row, gross_cents: 0, cleaning_cents: 0 }, 20).total).toBe(0);
    expect(ownerReservationProjection({ ...row, missing_amounts: ['gross'] }, 20).total).toBeNull();
  });
  it('preserves closing amount after payment', () => {
    const m = ownerMonthProjection('2026-10', 20, [row], [], [{ competence: '2026-10', amount_cents: 176000 }]);
    expect(m.closingAmount).toBe(176000); expect(m.balance).toBe(0); expect(m.transferred).toBe(176000);
  });
  it("descarta dados pessoais e texto livre da reserva sem depender do papel do leitor", () => {
    const mixed = {
      ...row,
      reservation_code: "PERSONAL-MARKER",
      channel: "PERSONAL-MARKER",
      guest_name: "PERSONAL-MARKER",
      guest_document: "PERSONAL-MARKER",
      guest_cpf: "PERSONAL-MARKER",
    };
    const published = ownerMonthProjection("2026-10", 20, [mixed], [], []);
    expect(JSON.stringify(published)).not.toContain("PERSONAL-MARKER");
    expect(published.reservations[0]).toMatchObject({ code: "Reserva", channel: "outro" });
    expect(ownerReservationProjection(row, 20).code).toBe("RSV-1");
  });
});
