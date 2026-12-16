// Apenas no cluster efêmero criado por owner-calendar-access.mjs.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

export const partiesFixture = `
  create table implementation_owners (
    id uuid primary key default gen_random_uuid(),
    implementation_id uuid not null references implementation_projects(id),
    owner_id uuid not null references owner_records(id),
    role text not null default 'proprietario'
  );
  alter table implementation_owners enable row level security;
`;

export async function checkParticipants(sql) {
  const query = readFileSync("docs/proposals/owner-calendar/preflight-participants.sql", "utf8");
  const read = (tx) => tx.unsafe(query);
  await assert.rejects(
    sql.begin(async (tx) => {
      await tx.unsafe(`
      create table attachments (implementation_id uuid,owner_id uuid,category text);
      create table owner_portal_accounts (owner_id uuid);
      create table owner_portal_invitations (implementation_id uuid,owner_id uuid,revoked_at timestamptz,
        used_at timestamptz,expires_at timestamptz);
      create table owner_workspace_links (implementation_id uuid,revoked_at timestamptz,expires_at timestamptz);
      grant select on implementation_owners,attachments,owner_portal_accounts,owner_portal_invitations,
        owner_workspace_links to authenticated;
      insert into owner_records(name) values ('secundário');
      update implementation_projects set code='IMP-00015' where code='A';
      insert into implementation_owners(implementation_id,owner_id)
        select p.id,o.id from implementation_projects p, owner_records o
        where p.code='IMP-00015' and o.name='secundário';
      insert into attachments select implementation_id,owner_id,'contract' from implementation_owners;
      insert into attachments select null,owner_id,'property' from implementation_owners;
      insert into owner_portal_accounts select owner_id from implementation_owners;
    `);
      const [info] = await read(tx);
      assert.equal(info.primario_integral, true);
      assert.equal(info.catalogo.fks_imediatas, 2);
      assert.equal(info.impacto.conflitos, 1);
      assert.equal(info.impacto.conflitos_com_conta, 1);
      assert.equal(info.impacto.conflitos_fora_piloto, 0);
      assert.equal(info.impacto.operacionais_sem_partes, 1);
      assert.deepEqual(info.piloto["IMP-00015"], {
        anexos: 1,
        pistas: 1,
        sem_ficha: 1,
        contas: 1,
        convites_em_prazo: 0,
        relatorios_em_prazo: 0,
      });
      assert.ok(!JSON.stringify(info).includes("secundário"));
      const conflicts = readFileSync(
        "docs/proposals/owner-calendar/preflight-conflicts.sql",
        "utf8",
      );
      await tx.unsafe(`
        update implementation_projects set code='IMP-00023' where code='B';
        insert into implementation_projects(code,owner_id)
          select 'IMP-00024',owner_id from implementation_owners;
      `);
      const [row] = await tx.unsafe(conflicts);
      assert.equal(row.primario_integral, true);
      assert.deepEqual(row.conflitos, [
        {
          codigo: "IMP-00015",
          com_principal: true,
          participantes: 1,
          principais: 1,
          outros_cadastros: 1,
          mesmo_principal: ["IMP-00023"],
          principal_em_outra: ["IMP-00024"],
          contas: 1,
          convites_em_prazo: 0,
          relatorios_em_prazo: 0,
        },
      ]);
      await tx.unsafe("set local role authenticated");
      assert.equal((await tx.unsafe(conflicts))[0].conflitos, null);
      const [restricted] = await read(tx);
      assert.equal(restricted.primario_integral, false);
      for (const k of ["catalogo", "impacto", "piloto"]) assert.equal(restricted[k], null);
      throw new Error("fim do cenário sintético");
    }),
    /^Error: fim do cenário sintético$/,
  );
  console.log("OK · OC-Admin-02 e 03, divergência, cadastro secundário, anexos e RLS parcial");
}
