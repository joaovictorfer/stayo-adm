import type { EntityId } from "./core";

/**
 * Nota compartilhada pela equipe do Admin. O portal não tem acesso.
 */
export interface OwnerNote {
  ownerId: EntityId;
  content: string;
  updatedAt: string;
}
