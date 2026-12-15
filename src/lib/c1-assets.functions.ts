import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { base64ToBlob } from "./image-compress";

type Session = SupabaseClient<Database>;
type Role = Database["public"]["Enums"]["admin_role"];

// A sessão do operador continua sujeita à RLS inclusive no Storage. O serviço
// privilegiado só abre/encerra a reserva de execução para o controle do corte.
async function authorize(db: Session, extra?: Role) {
  setResponseHeader("Cache-Control", "private, no-store");
  const roles: Role[] = ["super_admin", "admin", "operations"];
  if (extra) roles.push(extra);
  const { data, error } = await db.rpc("has_admin_role", { roles });
  if (error || data !== true) throw new Error("Acesso restrito.");
}

const uuid = z.string().uuid();
const ownerAttachment = z.object({
  ownerId: uuid,
  implementationId: uuid.nullable(),
  ownerTaskId: uuid.nullable(),
  category: z.string().trim().min(1),
});

export const saveOwnerFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: FormData) => {
    const file = input.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Arquivo inválido.");
    return {
      ...ownerAttachment.parse({
        ownerId: input.get("ownerId"),
        implementationId: input.get("implementationId"),
        ownerTaskId: input.get("ownerTaskId"),
        category: input.get("category"),
      }),
      file,
    };
  })
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    await authorize(db, "commercial");
    const { file, ownerTaskId, ownerId } = data;
    let projectId = data.implementationId;
    if (ownerTaskId) {
      const { data: task, error } = await db
        .from("owner_tasks")
        .select("owner_id,implementation_id")
        .eq("id", ownerTaskId)
        .single();
      if (
        error ||
        !task ||
        task.owner_id !== ownerId ||
        (projectId && projectId !== task.implementation_id)
      )
        throw new Error("Pendência incompatível com o anexo.");
      projectId = task.implementation_id;
    }
    if (projectId) {
      const { data: project, error } = await db
        .from("implementation_projects")
        .select("owner_id")
        .eq("id", projectId)
        .single();
      if (error || !project) throw new Error("Ficha indisponível.");
      if (project.owner_id !== ownerId) {
        const { data: party, error: partyError } = await db
          .from("implementation_owners")
          .select("owner_id")
          .eq("implementation_id", projectId)
          .eq("owner_id", ownerId)
          .limit(1)
          .maybeSingle();
        if (partyError || !party) throw new Error("Ficha incompatível com o anexo.");
      }
    }
    const folder = projectId ? `${ownerId}/${projectId}` : ownerId;
    const path = `${folder}/${crypto.randomUUID()}`;
    const { withReviewLease } = await import("./c1-upload.server");
    return withReviewLease(
      ownerTaskId ? "owner_task" : projectId ? "project" : "owner",
      ownerTaskId ?? projectId ?? ownerId,
      async () => {
        const { error: uploadError } = await db.storage
          .from("owner-attachments")
          .upload(path, file);
        if (uploadError)
          throw new Error("Não foi possível enviar o anexo. Confira antes de repetir.");
        const { data: saved, error } = await db
          .from("attachments")
          .insert({
            owner_id: ownerId,
            implementation_id: projectId,
            owner_task_id: ownerTaskId,
            storage_path: path,
            category: data.category,
            mime_type: file.type || "application/octet-stream",
            size_bytes: file.size,
            filename: file.name,
            uploaded_by: context.userId,
          })
          .select()
          .single();
        if (error || !saved) throw new Error("Anexo pendente de conferência. Não repita o envio.");
        return saved;
      },
    );
  });

export const removeOwnerFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: uuid, storagePath: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    await authorize(db, "commercial");
    const { data: saved, error } = await db
      .from("attachments")
      .select("storage_path")
      .eq("id", data.id)
      .single();
    if (error || !saved || saved.storage_path !== data.storagePath)
      throw new Error("Não foi possível confirmar o anexo.");
    const { withReviewLease } = await import("./c1-upload.server");
    return withReviewLease("attachment", data.id, async () => {
      const { data: removed, error: storageError } = await db.storage
        .from("owner-attachments")
        .remove([saved.storage_path]);
      if (storageError || removed?.length !== 1)
        throw new Error("Não foi possível confirmar a remoção do arquivo.");
      const { error: dropError } = await db
        .from("attachments")
        .delete()
        .eq("id", data.id)
        .eq("storage_path", saved.storage_path)
        .select("id")
        .single();
      if (dropError) throw new Error("Remoção pendente de conferência.");
    });
  });

export const uploadChecklistPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ taskId: uuid, itemId: uuid, base64: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    await authorize(db);
    const { data: item, error } = await db
      .from("op_task_checklist")
      .select("task_id")
      .eq("id", data.itemId)
      .single();
    if (error || !item || item.task_id !== data.taskId)
      throw new Error("Não foi possível confirmar o item.");
    const blob = base64ToBlob(data.base64);
    const path = `${item.task_id}/${data.itemId}/${crypto.randomUUID()}.jpg`;
    const { withReviewLease } = await import("./c1-upload.server");
    return withReviewLease("checklist", data.itemId, async () => {
      const up = await db.storage
        .from("op-task-photos")
        .upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) throw new Error("Não foi possível enviar a foto.");
      const saved = await db
        .from("op_task_checklist")
        .update({ photo_path: path })
        .eq("id", data.itemId)
        .eq("task_id", item.task_id)
        .select("id")
        .single();
      if (saved.error) throw new Error("Foto pendente de conferência. Não repita o envio.");
    });
  });

export const saveExpenseReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      implementationId: uuid.nullable(),
      staffId: uuid.nullable(),
      amount: z.number().positive(),
      date: z.string().date(),
      description: z.string().trim().min(1),
      category: z.string().min(1),
      receiptBase64: z.string().min(1),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    await authorize(db, "finance");
    const blob = base64ToBlob(data.receiptBase64);
    const path = `expenses/${data.implementationId ?? "unassigned"}/${crypto.randomUUID()}.jpg`;
    const save = async () => {
      const up = await db.storage
        .from("op-task-photos")
        .upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) throw new Error("Não foi possível enviar o comprovante.");
      const { error } = await db
        .from("op_expenses")
        .insert({
          expense_date: data.date,
          implementation_id: data.implementationId,
          staff_id: data.staffId,
          category: data.category,
          description: data.description,
          amount: data.amount,
          receipt_path: path,
        })
        .select("id")
        .single();
      if (error) throw new Error("Gasto pendente de conferência. Não repita o envio.");
    };
    if (!data.implementationId) return save();
    const { withReviewLease } = await import("./c1-upload.server");
    return withReviewLease("project", data.implementationId, save);
  });
