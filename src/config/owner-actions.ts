import type { AdminProfile } from "../types/admin";
import { canAccessModule } from "./navigation";

/** Ações entre Repasses, Implantação e Proprietários. O servidor e a RLS validam as escritas. */
export function ownerActionAccess(profile: Pick<AdminProfile, "role" | "active"> | null) {
  const role = profile?.active ? profile.role : undefined;
  const canOpenProperty = canAccessModule("implementation", role);
  const canManageOwner = canAccessModule("owners", role);
  return {
    canOpenProperty,
    canManageOwner,
    canImportOwners:
      canManageOwner && canOpenProperty && canAccessModule("financial-payout-report", role),
  };
}
