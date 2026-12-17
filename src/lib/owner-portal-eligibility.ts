import { z } from "zod";

export const ownerSessionId = z
  .string()
  .uuid()
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000");

// Requisitos da área anterior de contas, independente do link de consulta.
export const eligibleOwnerAccount = z
  .object({
    id: ownerSessionId,
    owner_id: ownerSessionId,
    role: z.enum(["titular", "coproprietario", "representante_legal"]),
    share_percent: z.number().nullish(),
    created_at: z.string().optional(),
    owner_records: z.object({
      id: ownerSessionId,
      lifecycle_status: z.enum(["prospect", "ativo"]),
    }),
  })
  .refine((row) => row.owner_records.id === row.owner_id);
