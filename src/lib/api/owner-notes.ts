import { queryOptions } from "@tanstack/react-query";
import type { AdminProfile, AdminRole } from "../../types/admin";
import type { OwnerNote } from "../../types/owner-note";
import { getSupabaseBrowserClient } from "./supabase-client";

const editors: AdminRole[] = ["super_admin", "admin", "commercial"];
const readers: AdminRole[] = [...editors, "operations", "finance", "viewer"];

export function canEditOwnerNotes(profile: AdminProfile | null) {
  return !!profile?.active && editors.includes(profile.role);
}

// A 0012 mantém uma nota por proprietário. Nunca ler nem migrar automaticamente
// o armazenamento antigo, sem autoria, de um navegador compartilhado.
async function authorizedClient(roles: AdminRole[]) {
  const db = getSupabaseBrowserClient();
  if (!db) throw new Error("Notas desconectadas do Admin.");
  const { data, error } = await db.rpc("has_admin_role", { roles });
  if (error || data !== true) throw new Error("Não foi possível confirmar a permissão para notas.");
  return db;
}

function fromRow(
  ownerId: string,
  row: { owner_id: string; content: string; updated_at: string },
): OwnerNote {
  if (row.owner_id !== ownerId || !row.updated_at || typeof row.content !== "string")
    throw new Error("Nota indisponível.");
  return { ownerId, content: row.content, updatedAt: row.updated_at };
}

export const ownerNoteQuery = (ownerId: string, actorId?: string) =>
  queryOptions({
    queryKey: ["owner-notes", ownerId, actorId],
    enabled: !!ownerId,
    retry: false,
    queryFn: async () => {
      const db = await authorizedClient(readers);
      const { data, error } = await db
        .from("owner_notes")
        .select("owner_id,content,updated_at")
        .eq("owner_id", ownerId)
        .maybeSingle();
      if (error) throw new Error("Não foi possível ler a nota interna.");
      return data ? fromRow(ownerId, data) : null;
    },
  });

export class OwnerNoteConflict extends Error {
  constructor() {
    super("A nota foi alterada em outra sessão. Confira a versão atual antes de salvar.");
  }
}

export async function saveOwnerNote(ownerId: string, original: OwnerNote | null, content: string) {
  if (!ownerId || (original && (original.ownerId !== ownerId || !original.updatedAt)))
    throw new OwnerNoteConflict();
  const db = await authorizedClient(editors);
  const notes = db.from("owner_notes");
  const write = original
    ? notes.update({ content }).eq("owner_id", ownerId).eq("updated_at", original.updatedAt)
    : notes.insert({ owner_id: ownerId, content });
  const { data, error } = await write.select("owner_id,content,updated_at").maybeSingle();
  if (error?.code === "23505" || (!error && !data)) throw new OwnerNoteConflict();
  if (error || !data || data.content !== content)
    throw new Error("Não foi possível confirmar a gravação da nota.");
  return fromRow(ownerId, data);
}
