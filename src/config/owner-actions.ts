import type { AdminProfile, AdminRole } from "../types/admin";
import { canAccessModule } from "./navigation";

export const OWNER_IMPORT_ROLES: readonly AdminRole[] = ["super_admin", "admin"];

/** Ações entre Repasses, Implantação e Proprietários. O servidor e a RLS validam as escritas. */
export function ownerActionAccess(profile: Pick<AdminProfile, "role" | "active"> | null) {
  const role = profile?.active ? profile.role : undefined;
  const canOpenProperty = canAccessModule("implementation", role);
  const canManageOwner = canAccessModule("owners", role);
  return {
    canOpenProperty,
    canManageOwner,
    canImportOwners: !!role && OWNER_IMPORT_ROLES.includes(role),
  };
}
