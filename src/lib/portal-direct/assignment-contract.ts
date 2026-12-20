import { z } from "zod";
import { ownerSessionId } from "../owner-portal-eligibility";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const target = z.object({
  ref: z.string().regex(/^IMV-\d{5}$/),
  revision: digest,
  ownerId: ownerSessionId,
});
export const assignmentCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z
    .object({
      action: z.literal("property"),
      implementationId: ownerSessionId,
      expectedPropertyId: ownerSessionId,
    })
    .strict(),
  target
    .extend({
      action: z.literal("assign"),
      ownerRevision: digest,
      start: z.string().date(),
      end: z.string().date().nullable(),
      confirmed: z.literal(true),
    })
    .strict(),
  target.extend({ action: z.literal("remove"), confirmed: z.literal(true) }).strict(),
  target.extend({ action: z.literal("link") }).strict(),
]);
export type AssignmentCommand = z.infer<typeof assignmentCommand>;
export type AssignmentOwner = {
  id: string;
  name: string;
  code: string;
  revision: string;
  link: "none" | "calendar" | "existing";
};
export type AssignmentUnit = {
  ref: string;
  label: string;
  code: string | null;
  revision: string;
  // Quando presente, somente este cadastro pode ser escolhido.
  suggestedId: string | null;
  blocked: string | null;
  assignment: {
    ownerId: string;
    start: string;
    end: string | null;
    status: "active" | "review" | "expired";
  } | null;
};
export type AssignmentList = {
  status: "ready";
  today: string;
  items: AssignmentUnit[];
  owners: AssignmentOwner[];
};
export type AssignmentResult =
  | AssignmentList
  | { status: "linked"; code: string; secret: string; expiresAt: string }
  | { status: "pending"; ref: string }
  | { status: "removed" }
  | { status: "unavailable" | "conflict" | "denied" | "blocked" };
