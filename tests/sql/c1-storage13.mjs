// Separate Storage ownership and broad default function ACLs. Ephemeral PG only.
import assert from "node:assert/strict";
import { fixture, isolated } from "./c1.mjs";
import { readSource } from "./c1-job-bridge.mjs";

const sql = (name) => readSource(null, "docs/proposals/c1/" + name + ".sql");
const proposal = sql("containment");
assert.equal(proposal.match(/^BEGIN;$/gm)?.length, 1);
assert.equal(proposal.match(/^COMMIT;$/gm)?.length, 1);
const body = proposal.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "");
await isolated(async (db) => {
  await fixture(db);
  // Synthetic installer owns the public schema objects and can read/write
  // Storage with BYPASSRLS and TRIGGER, but is not its owner or a superuser.
  await db
    .unsafe(
      `
    CREATE ROLE test_installer NOLOGIN BYPASSRLS;
    CREATE ROLE test_storage NOLOGIN;
    GRANT CREATE ON DATABASE postgres TO test_installer;
    GRANT USAGE,CREATE ON SCHEMA public TO test_installer;
    GRANT USAGE ON SCHEMA storage,auth,extensions TO test_installer;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO test_installer;
    ALTER TABLE storage.objects OWNER TO test_storage;
    GRANT ALL ON storage.objects TO test_installer;
    DO $$ DECLARE item record; BEGIN
      FOR item IN SELECT oid::regclass AS rel FROM pg_class
        WHERE relnamespace='public'::regnamespace AND relkind='r' LOOP
        EXECUTE format('ALTER TABLE %s OWNER TO test_installer',item.rel);
      END LOOP;
      FOR item IN SELECT oid::regprocedure AS fn FROM pg_proc p
        WHERE pronamespace='public'::regnamespace AND prokind='f'
          AND NOT EXISTS(SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
        LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO test_installer',item.fn);
      END LOOP;
    END $$;
    ALTER DEFAULT PRIVILEGES FOR ROLE test_installer IN SCHEMA public
      GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
    INSERT INTO stayo_charges(id,draft,state,created_by) VALUES(fixture_id('w2'),'{}','draft',fixture_id('admin'));
    INSERT INTO audit_logs(entity_type,entity_id,event,metadata)
      VALUES('charge',fixture_id('w2'),'link',jsonb_build_object('implementation_id',fixture_id('a')));
  `,
    )
    .simple();
  const asInstaller = (mode, fn) =>
    db.begin(mode, async (tx) => {
      await tx`set local role test_installer`;
      return fn(tx);
    });
  const [[scope], rows] = await asInstaller("read only", (tx) =>
    tx.unsafe(sql("preflight-window13")).simple(),
  );
  assert.equal(scope.storage_owner_rights, false);
  assert.equal(scope.storage_set_allowed, false);
  assert.equal(scope.rolbypassrls, true);
  assert.equal(scope.rolsuper, false);
  assert.equal(scope.storage_trigger, true);
  assert.ok(scope.audit_visible && scope.charges_visible && scope.import_1a_overloads === "0");
  assert.equal(rows.find((r) => !r.eligible).audit_pilot, "1");
  assert.ok(scope.defaults_execute.some((d) => d[2] === "service_role"));
  const install = () =>
    asInstaller("read write", async (tx) => {
      await tx.unsafe(body).simple();
      const [row] = await tx.unsafe(sql("release-check"));
      assert.ok(row.catalog_ready && row.import_1a_absent);
      const [{ n }] =
        await tx`select count(*) as n from pg_policy where polrelid='storage.objects'::regclass and left(polname,3)='c1_' and not polpermissive`;
      assert.equal(n, "5");
    });
  await assert.rejects(
    install(),
    (e) => e.code === "42501" && /owner of table objects/.test(e.message),
  );
  const [before] = await db`select to_regnamespace('c1') is null as rolled_back`;
  assert.ok(before.rolled_back);
  console.log(
    "ok - separate Storage owner: 42501, full rollback. BYPASSRLS and table grants are insufficient",
  );
  // Controlled comparison only. No production ownership change is proposed.
  await db`alter table storage.objects owner to test_installer`;
  await install();
  console.log(
    "ok - positive control with common ownership, five restrictive Storage policies and no import",
  );
});
