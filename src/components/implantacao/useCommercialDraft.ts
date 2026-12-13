import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { toast } from "sonner";
import {
  CommercialConflict,
  conditionsQuery,
  saveCommercialDraft,
  type Conditions,
  type ConditionsPatch,
} from "@/lib/api/commercial-conditions";

export type CommercialCloseGuard = MutableRefObject<(() => boolean) | null>;

export function useCommercialDraft(
  implementationId: string,
  dirty: boolean,
  closeGuard?: CommercialCloseGuard,
  busy = false,
) {
  const qc = useQueryClient();
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const mayClose = () =>
      !pending.current &&
      !busy &&
      (!dirty || window.confirm("Descartar as alterações não salvas?"));
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (closeGuard) closeGuard.current = mayClose;
    if (dirty || saving || busy) window.addEventListener("beforeunload", beforeUnload);
    return () => {
      if (closeGuard?.current === mayClose) closeGuard.current = null;
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [closeGuard, dirty, saving, busy]);

  async function save(original: Conditions | null, patch: ConditionsPatch) {
    if (pending.current || !Object.keys(patch).length) return false;
    setError("");
    pending.current = true;
    setSaving(true);
    const queryKey = ["implementation-contract-conditions", implementationId];
    try {
      const saved = await saveCommercialDraft(implementationId, original, patch);
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(conditionsQuery(implementationId).queryKey, saved);
      void qc.invalidateQueries({ queryKey });
      toast.success("Rascunho salvo na ficha.");
      return true;
    } catch (e) {
      if (e instanceof CommercialConflict) void qc.invalidateQueries({ queryKey });
      const message =
        e instanceof CommercialConflict
          ? e.message
          : "Não foi possível salvar o rascunho. Tente novamente.";
      setError(message);
      toast.error(message);
      return false;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return { saving, save, error };
}
