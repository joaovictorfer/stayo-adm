import assert from "node:assert/strict";

// Exerce as políticas 0084 sem conceder sequer SELECT adicional à equipe.
// Cenários sintéticos fora do piloto, com restauração dos dados ao sair.
export async function checkSettledMonth(db, as) {
  await concurrentSettlement(db, as);
  const rollback = new Error("rollback do cenário liquidado");
  await assert.rejects(
    as(db, "finance", async (tx) => {
      await tx`insert into payout_reservations
        (id,implementation_id,channel,guest_name,checkin_date,checkout_date,gross_cents)
        values (fixture_id('settled-row'),fixture_id('ok5'),'direta','Teste','2026-11-08','2026-11-09',1000),
               (fixture_id('free-row'),fixture_id('ok5'),'direta','Teste','2026-12-01','2026-12-02',800)`;
      await tx`insert into property_expenses(id,implementation_id,occurred_on,description,amount_cents)
        values(fixture_id('settled-expense'),fixture_id('ok5'),'2026-11-09','Teste',100)`;
      await tx`insert into payout_transfers(implementation_id,competence,paid_on,amount_cents)
        values(fixture_id('ok5'),'2026-11',current_date,500)`;
      const transferCount = async () =>
        (
          await tx`select count(*)::int as n from payout_transfers
        where implementation_id=fixture_id('ok5') and competence='2026-11'`
        )[0].n;
      assert.equal(await transferCount(), 1);
      await tx`select set_config('request.jwt.claim.sub',fixture_id('operations')::text,true)`;
      assert.equal(await transferCount(), 0);
      // A antiga consulta de sync enxerga zero baixas. O trigger não aceita isso como prova.
      for (const query of [
        "update payout_reservations set gross_cents=0 where id=fixture_id('settled-row')",
        "update payout_reservations set implementation_id=fixture_id('ok6') where id=fixture_id('settled-row')",
        "update payout_reservations set checkin_date='2026-11-10' where id=fixture_id('free-row')",
        "delete from payout_reservations where id=fixture_id('settled-row')",
        `insert into payout_reservations(implementation_id,channel,guest_name,checkin_date,checkout_date)
           values(fixture_id('ok5'),'direta','Teste','2026-11-29','2026-12-01')`,
        "delete from property_expenses where id=fixture_id('settled-expense')",
      ]) {
        await assert.rejects(
          tx.savepoint((q) => q.unsafe(query)),
          { code: "PT409", message: "Competência indisponível" },
        );
      }
      const open = await tx`update payout_reservations set gross_cents=850
        where id=fixture_id('free-row') returning id`;
      assert.equal(open.length, 1);
      assert.equal(
        (
          await tx`select gross_cents::int as gross from payout_reservations
        where id=fixture_id('settled-row')`
        )[0].gross,
        1000,
      );
      assert.equal(await transferCount(), 0);
      throw rollback;
    }),
    (e) => e === rollback,
  );
  console.log(
    "ok - settled period hidden from operations, concurrent settlement blocks new reservation",
  );
}

// Uma baixa confirmada durante o INSERT precisa ser observada mesmo que a
// instrução de operations tenha começado antes do COMMIT de finance.
async function concurrentSettlement(db, as) {
  let attempted;
  await as(db, "finance", async (finance) => {
    await finance`insert into payout_transfers(id,implementation_id,competence,paid_on,amount_cents)
      values(fixture_id('concurrent-settlement'),fixture_id('ok6'),'2026-11',current_date,100)`;
    attempted = as(
      db,
      "operations",
      (op) =>
        op`insert into payout_reservations(implementation_id,channel,guest_name,checkin_date,checkout_date)
        values(fixture_id('ok6'),'direta','Teste','2026-11-29','2026-11-30')`,
    ).then(
      () => "unexpected success",
      (e) => e.code,
    );
    // Observar o bloqueador exato no catálogo, sem depender de um tempo presumido.
    for (let i = 0; i < 100; i++) {
      const [state] = await finance`select exists (
        select from pg_locks where not granted and locktype='advisory'
          and pg_backend_pid()=any(pg_blocking_pids(pid))) as waiting`;
      if (state.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("A reserva não aguardou a baixa da mesma competência");
  });
  assert.equal(await attempted, "PT409");
  // O runner usa exclusivamente um cluster efêmero. Remover só a baixa sintética
  // recém-criada para manter a comparação de integridade entre os grupos.
  const reset = await as(
    db,
    "finance",
    (tx) => tx`delete from payout_transfers
    where id=fixture_id('concurrent-settlement') and implementation_id=fixture_id('ok6') returning id`,
  );
  assert.equal(reset.length, 1);
}
