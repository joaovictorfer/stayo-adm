// Apenas cluster descartável. Sem importação de titulares, cliente HTTP ou provedor.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, isolated, reconcileFixture } from "./c1.mjs";

const file = (name) =>
  readFileSync(new URL("../../docs/proposals/c1/" + name, import.meta.url), "utf8");

await isolated(async (db) => {
  await fixture(db);
  // A base do ensaio carrega 0071/0075. Reproduzir também a revisão da ação de vínculo.
  await db
    .unsafe(
      readFileSync(
        new URL("../../drizzle/migrations/0072_charge_revision_guard.sql", import.meta.url),
        "utf8",
      ),
    )
    .simple();
  const profile = (name, action) =>
    db.begin(async (tx) => {
      const role = ["anon", "service_role"].includes(name) ? name : "authenticated";
      await tx`set local role ${tx(role)}`;
      if (role === "authenticated") {
        await tx`select set_config('request.jwt.claim.sub',fixture_id(${name})::text,true)`;
      }
      return action(tx);
    });
  const investigate = (tx) => tx.unsafe(file("preflight-charges13.sql"));
  const digest = async () =>
    (
      await db`select md5(jsonb_agg(to_jsonb(c) order by c.id)::text) as hash
    from stayo_charges c`
    )[0].hash;
  const action = (id, what, destination = null) =>
    profile(
      "finance",
      (tx) => tx`select admin_action_stayo_charge(
      id,revision,${what},fixture_id(${destination}),repeat('9',64)) is not null as ok
      from stayo_charges where id=fixture_id(${id})`,
    );
  const read = (who, letter) =>
    profile(
      who,
      (tx) => tx`select public_stayo_charge(repeat(${letter},64)) is not null as visible`,
    );
  const denied = (result) => assert.rejects(result, { code: "42501" });

  await db`insert into stayo_charges(id,draft,implementation_id,created_by) select
    fixture_id(k),'{}',fixture_id(source),fixture_id('admin') from (values
      ('other','ok1'),('moved','a'),('loose',null),('draft','ok2'),('expired','a106'),
      ('revoked','ok1'),('cancelled','ok1'),('bad-history',null)) as t(k,source)`;
  await profile(
    "finance",
    (tx) => tx`select admin_action_stayo_charge(id,revision,'publish',null,
      repeat(k.letter,64)) is not null as ok from stayo_charges join (values
      ('other','1'),('moved','2'),('loose','3'),('expired','4'),('revoked','5'),
      ('cancelled','6'),('bad-history','7')) k(label,letter) on id=fixture_id(k.label)`,
  );
  await action("moved", "link", "d");
  await action("moved", "link", "ok1");
  await action("loose", "link", "a");
  await action("loose", "link");
  await action("cancelled", "cancel");
  await action("revoked", "revoke");
  await db`update stayo_charges set expires_at=now()-interval '1 hour' where id=fixture_id('expired')`;
  await db`update stayo_charges set history='{}' where id=fixture_id('bad-history')`;
  await db`insert into stayo_charge_payments(charge_id,method,amount_cents)
    values(fixture_id('moved'),'pix',100)`;

  const before = await investigate(db);
  assert.equal(
    before.every((r) => r.visible && Number(r.total_charges) === 9),
    true,
  );
  assert.equal(
    before.reduce((n, r) => n + Number(r.potentially_readable), 0),
    5,
  );
  assert.deepEqual(before.map((r) => r.validity).sort(), [
    "cancelada",
    "rascunho",
    "revogada",
    "vencida",
    ...Array(5).fill("vigente"),
  ]);
  for (const [destination, prior] of [
    ["avulsa", "IMP-00023"],
    ["outra ficha", "IMP-00015"],
  ]) {
    const item = before.find((r) => r.current_scope === destination && r.link_after_publish);
    assert.equal(item.document_reference, "origem inconclusiva");
    assert.deepEqual(item.pilot_history, [prior]);
    assert.equal(Number(item.charges_with_pending_payment), destination === "outra ficha" ? 1 : 0);
  }
  assert.equal(before.filter((r) => r.unparsed_link).length, 1);
  assert.equal(before.filter((r) => r.current_scope === "IMP-00024").length, 1);
  const restricted = await profile("finance", investigate);
  assert.equal(restricted.length, 1);
  assert.equal(restricted[0].visible, false);
  assert.equal(restricted[0].total_charges, null);
  assert.equal(restricted[0].charges, null);
  for (const hash of ["c", "1", "2", "3", "7"])
    assert.equal((await read("anon", hash))[0].visible, true);
  const original = await digest();
  const installer = await db.reserve();
  try {
    await installer.unsafe(file("containment.sql")).simple();
  } finally {
    installer.release();
  }
  const verify = async () => {
    for (const hash of ["c", "1", "2", "3", "7", "8"]) {
      for (const user of ["anon", "owner", "finance", "service_role"])
        await denied(read(user, hash));
      // Mesmo o dono da função não recebe o documento.
      await assert.rejects(db`select public_stayo_charge(repeat(${hash},64))`, {
        code: "42501",
        message: "Link indisponível.",
      });
    }
    await denied(action("other", "renew"));
    await denied(action("draft", "publish"));
    await denied(
      profile(
        "service_role",
        (tx) => tx`update stayo_charges set token_hash=repeat('e',64)
      where id=fixture_id('loose')`,
      ),
    );
    assert.equal(
      (
        await profile(
          "finance",
          (tx) => tx`select jsonb_array_length(admin_list_stayo_charges()) as n`,
        )
      )[0].n,
      9,
    );
    assert.equal(
      (await profile("owner", (tx) => tx`select count(*)::int as n from stayo_charges`))[0].n,
      0,
    );
    await denied(profile("anon", (tx) => tx`select count(*) from stayo_charges`));
    assert.equal(await digest(), original);
  };
  await verify();
  await db`select c1.set_active(true,'Ensaio de cobranças isolado',c1.scope_version())`;
  await verify();
  await reconcileFixture(db);
  await db`select c1.set_active(false,'Pausa no ensaio de cobranças',c1.scope_version())`;
  await db`select c1.resume('Retomada no ensaio de cobranças',c1.scope_version())`;
  await verify();
  console.log(
    "ok - C1.3: 9 cobranças, 5 links sintéticos legíveis antes, 0 após instalação, ativação e retomada. RLS parcial detectada. Histórico preservado.",
  );
});
