import { useCallback, useEffect, useRef, useState } from "react";

import {
  autosaveOpportunity,
  type FieldConflict,
  type FormField,
  type FormValues,
} from "../lib/api/opportunity-form";

export type SaveState = "idle" | "saving" | "saved" | "error";

/** A fila decide o resultado do flush antes do próximo render, inclusive para chamadas simultâneas. */
export function createOpportunityQueue(
  initial: FormValues,
  save: (
    patch: Partial<FormValues>,
    base: Partial<FormValues>,
  ) => ReturnType<typeof autosaveOpportunity>,
) {
  const base = { ...initial };
  const conflicts = new Map<FormField, FieldConflict>();
  let pending: Partial<FormValues> = {};
  let running: Promise<boolean> | null = null;
  const hasUnsaved = () => conflicts.size > 0 || Object.keys(pending).length > 0;

  const run = async () => {
    while (Object.keys(pending).length) {
      const patch = pending;
      pending = {};
      const fields = Object.keys(patch) as FormField[];
      const snapshot: Partial<FormValues> = {};
      for (const field of fields) snapshot[field] = base[field];
      try {
        const result = await save(patch, snapshot);
        for (const conflict of result.conflicts) {
          const { field } = conflict;
          // Uma resposta atrasada não pode substituir o que o usuário acabou de digitar.
          conflicts.set(field, { ...conflict, mine: pending[field] ?? conflict.mine });
          delete pending[field];
        }
        for (const field of fields) {
          if (!conflicts.has(field)) base[field] = result.values[field];
        }
      } catch (error) {
        pending = { ...patch, ...pending };
        throw error;
      }
    }
    return !hasUnsaved();
  };

  return {
    conflicts,
    hasUnsaved,
    isSaving: () => running !== null,
    set(field: FormField, value: string) {
      const conflict = conflicts.get(field);
      if (conflict) conflicts.set(field, { ...conflict, mine: value });
      else pending[field] = value;
    },
    resolve(field: FormField, keep: "mine" | "current") {
      const conflict = conflicts.get(field);
      if (!conflict) return;
      conflicts.delete(field);
      base[field] = conflict.current;
      if (keep === "mine") pending[field] = conflict.mine;
      return conflict[keep];
    },
    flush() {
      if (!running)
        running = run().finally(() => {
          running = null;
        });
      return running;
    },
  };
}

export function useOpportunityAutosave(id: string, initial: FormValues) {
  // JourneyBody é remontado por ID e só abre após a primeira leitura.
  const [queue] = useState(() =>
    createOpportunityQueue(initial, (patch, base) => autosaveOpportunity(id, patch, base)),
  );
  const [values, setValues] = useState(initial);
  const [state, setState] = useState<SaveState>("idle");
  const [conflicts, setConflicts] = useState<FieldConflict[]>([]);
  const timer = useRef<number | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const ok = await queue.flush().catch(() => false);
    setConflicts([...queue.conflicts.values()]);
    const saved = ok && !queue.hasUnsaved() && !queue.isSaving();
    setState(saved ? "saved" : "error");
    return saved;
  }, [queue]);

  const set = (field: FormField, value: string) => {
    setValues((cur) => ({ ...cur, [field]: value }));
    queue.set(field, value);
    if (queue.conflicts.has(field)) {
      setConflicts([...queue.conflicts.values()]);
      return;
    }
    setState("saving");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 800);
  };

  const resolveConflict = (field: FormField, keep: "mine" | "current") => {
    const value = queue.resolve(field, keep);
    if (value === undefined) return;
    setValues((cur) => ({ ...cur, [field]: value }));
    setConflicts([...queue.conflicts.values()]);
    setState("saving");
    void flush();
  };

  // A jornada protege a saída e o descarte. Ao ocultar a aba, antecipa o debounce.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && queue.hasUnsaved()) void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flush, queue]);

  return {
    values,
    set,
    state,
    conflicts,
    resolveConflict,
    flush,
    retry: flush,
    isSaving: queue.isSaving,
    hasUnsaved: queue.hasUnsaved,
  };
}
