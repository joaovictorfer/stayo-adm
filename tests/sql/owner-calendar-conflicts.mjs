// Somente no cluster descartável criado por owner-calendar-access.mjs.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";

export async function checkConflicts({
  sql,
  base,
  scope,
  hash,
  call,
  deny,
  allow,
  waitForReader,
  owner,
  core,
  a,
  b,
}) {
  const [first, second, draft] = await sql`
    select id, code, core_property_id from implementation_projects where code in ('A','B','C') order by code`;
  assert.equal(first.core_property_id, a);
  assert.equal(second.core_property_id, b);
  assert.equal(base.owner_id, owner);
  assert.equal(scope.core_owner_id, core);
  const peer = randomUUID();
  const peerCore = randomUUID();
  const peerUnit = randomUUID();
  const other = randomUUID();
  const party = randomUUID();
  const add = (tx, project, who, id = randomUUID()) =>
    tx`insert into implementation_owners(id,implementation_id,owner_id) values (${id},${project},${who})`;
  const start = async () => {
    const token_hash = hash();
    const session_hash = hash();
    allow(await call("issue", { ...base, ...scope, token_hash }));
    allow(await call("exchange", { ...scope, token_hash, session_hash }));
    return { token_hash, session_hash };
  };
  const verify = (session_hash) => call("verify", { ...scope, session_hash });
  const exchange = (token_hash) => call("exchange", { ...scope, token_hash, session_hash: hash() });
  const activity = async (session) => {
    const [row] = await sql`select last_user_activity_at::text as last_activity
      from owner_calendar_private.owner_access_sessions where session_hash=${session}`;
    return row.last_activity;
  };
  const blocked = async ({ token_hash, session_hash }) => {
    const before = await activity(session_hash);
    deny(await call("subject", base));
    deny(await call("resolve", { token_hash }));
    deny(await call("resolve", { session_hash, activity: true }));
    assert.equal(await activity(session_hash), before);
    deny(await call("issue", { ...base, ...scope, token_hash: hash() }));
    deny(await exchange(token_hash));
    deny(await verify(session_hash));
  };

  // Nesse momento a outra carteira é válida. O ensaio de emissão não deixa link.
  const checkPeer = async () => {
    const principal = { ...base, owner_id: peer };
    assert.equal(allow(await call("subject", principal)).core_owner_id, peerCore);
    const args = {
      ...principal,
      core_owner_id: peerCore,
      property_ids: [peerUnit],
      token_hash: hash(),
      access_revision: hash(),
    };
    await assert.rejects(
      sql.begin(async (tx) => {
        await tx.unsafe("set local role service_role");
        const [row] =
          await tx`select public.owner_calendar_access('issue',${tx.json(args)}) as result`;
        allow(row.result);
        throw new Error("descartar link de controle");
      }),
      /^Error: descartar link de controle$/,
    );
  };

  // Observar a espera real no PostgreSQL. O escritor só termina após a leitura
  // concorrente alcançar o bloqueio. Os dois lados têm tempo limitado.
  const concurrent = async (session_hash, write, rollback = false) => {
    let pending;
    const writer = sql.begin(async (tx) => {
      await tx.unsafe("set local statement_timeout='4s'");
      await write(tx);
      pending = sql.begin(async (reader) => {
        await reader.unsafe("set local statement_timeout='4s'; set local role service_role");
        const [row] = await reader`select public.owner_calendar_access('verify',
          ${reader.json({ ...scope, session_hash })}) as result`;
        return row.result;
      });
      await Promise.race([
        waitForReader(tx),
        pending.then(() => assert.fail("A RPC concluiu antes da decisão do escritor")),
      ]);
      if (rollback) throw new Error("reverter participante");
    });
    if (rollback) await assert.rejects(writer, /^Error: reverter participante$/);
    else await writer;
    if (rollback) allow(await pending);
    else deny(await pending);
  };

  await sql`insert into owner_records(id,name,lifecycle_status,core_owner_id)
    values (${peer},'Controle','ativo',${peerCore})`;
  await sql`insert into implementation_projects(id,code,status,operational_status,owner_id,core_owner_id,core_property_id)
    values (${other},'CONTROLE','ativo','operacao',${peer},${peerCore},${peerUnit})`;
  // Uma implantação sem operação nunca habilita um imóvel nem impede a outra carteira.
  await add(sql, draft.id, peer);
  const empty = await start();
  await checkPeer();
  const conflictingInsert = (tx) => add(tx, first.id, peer);
  await concurrent(empty.session_hash, conflictingInsert, true);
  await concurrent(empty.session_hash, conflictingInsert);
  await blocked(empty);
  deny(await call("subject", { ...base, owner_id: peer }));
  await sql`delete from implementation_owners where implementation_id=${first.id} and owner_id=${peer}`;
  allow(await verify(empty.session_hash));

  // Mesma identidade, composição nova. A geração antiga não pode ser usada.
  await add(sql, first.id, owner, party);
  allow(await call("subject", base));
  deny(await exchange(empty.token_hash));
  deny(await verify(empty.session_hash));
  const aligned = await start();
  allow(await verify(aligned.session_hash));

  const wrongRole = (tx) =>
    tx`update implementation_owners set role='coproprietario' where id=${party}`;
  await concurrent(aligned.session_hash, wrongRole, true);
  await concurrent(aligned.session_hash, wrongRole);
  await blocked(aligned);
  await checkPeer();
  for (const role of ["representante", "desconhecido", ""]) {
    await sql`update implementation_owners set role=${role} where id=${party}`;
    await blocked(aligned);
  }
  await sql`update implementation_owners set role='proprietario' where id=${party}`;
  allow(await verify(aligned.session_hash));
  const duplicate = randomUUID();
  await add(sql, first.id, owner, duplicate);
  await blocked(aligned);
  await sql`delete from implementation_owners where id=${duplicate}`;
  allow(await verify(aligned.session_hash));

  // Se um pré-requisito de concorrência desaparecer depois da instalação,
  // nem uma geração anterior nem uma nova emissão pode contornar a falha.
  await sql.unsafe(
    "alter table implementation_owners alter constraint implementation_owners_owner_id_fkey deferrable",
  );
  await blocked(aligned);
  await sql.unsafe(
    "alter table implementation_owners alter constraint implementation_owners_owner_id_fkey not deferrable",
  );
  allow(await verify(aligned.session_hash));
  await sql.begin("isolation level repeatable read", async (tx) => {
    await tx.unsafe("set local role service_role");
    const [row] = await tx`select public.owner_calendar_access('verify',
       ${tx.json({ ...scope, session_hash: aligned.session_hash })}) as result`;
    deny(row.result);
  });

  // O titular consta apenas como participante de uma terceira ficha em operação.
  // A carteira enviada continua contendo somente A e B.
  await concurrent(aligned.session_hash, (tx) => add(tx, other, owner));
  await blocked(aligned);
  allow(await call("logout", { session_hash: aligned.session_hash }));
  const [loggedOut] = await sql`select revoked_at is not null as closed
    from owner_calendar_private.owner_access_sessions where session_hash=${aligned.session_hash}`;
  assert.equal(loggedOut.closed, true);
  allow(await call("revoke", base));
  await sql`delete from implementation_owners where id=${party} or
    (implementation_id=${other} and owner_id=${owner}) or
    (implementation_id=${draft.id} and owner_id=${peer})`;
  await sql`delete from implementation_projects where id=${other}`;
  await sql`delete from owner_records where id=${peer}`;
  assert.equal((await sql`select id from implementation_owners`).length, 0);
  deny(await call("resolve", { token_hash: aligned.token_hash }), "invalid");
  deny(await verify(aligned.session_hash), "invalid");
  allow(await call("subject", base));
  console.log(
    "OK · participantes, isolamento de carteiras, revisão de escopo, bloqueio concorrente e reversão",
  );
}
