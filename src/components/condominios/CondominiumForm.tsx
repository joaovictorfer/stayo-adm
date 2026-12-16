import { Input } from "@/components/ui/input";
import { PostalCodeInput } from "@/components/ui/postal-code-input";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { adminApi, adminCondominiumsListQuery, adminCondominiumQuery } from "@/lib/api/queries";
import type { AdminCondominium } from "@/types/admin";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  condominiumMatches,
  inputFromForm,
  type CondominiumFormValues,
} from "@/lib/condominium-form";

function maskPhone(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function CondominiumForm({
  values,
  onChange,
  nameError,
}: {
  values: CondominiumFormValues;
  onChange: (next: CondominiumFormValues) => void;
  nameError?: string | null;
}) {
  const latest = useRef(values);
  latest.current = values;
  const set = <K extends keyof CondominiumFormValues>(k: K, v: CondominiumFormValues[K]) =>
    onChange({ ...values, [k]: v });

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
      <Field className="sm:col-span-6" label="Nome do condomínio" required>
        <Input
          autoFocus
          aria-label="Nome do condomínio"
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="Ex.: Residencial Veneto"
          aria-invalid={!!nameError}
        />
        {nameError && (
          <p role="alert" className="text-xs text-destructive">
            {nameError}
          </p>
        )}
      </Field>
      <Field className="sm:col-span-2" label="CEP">
        <PostalCodeInput
          value={values.postalCode}
          onChange={(value) => set("postalCode", value)}
          onAddress={({ street, district, city, state }) =>
            onChange({
              ...latest.current,
              ...(street ? { address: street } : {}),
              ...(district ? { neighborhood: district } : {}),
              ...(city ? { city } : {}),
              ...(state ? { state } : {}),
            })
          }
        />
      </Field>
      <Field className="sm:col-span-4" label="Endereço">
        <Input
          aria-label="Endereço"
          value={values.address}
          onChange={(e) => set("address", e.target.value)}
          placeholder="Rua, número"
        />
      </Field>
      <Field className="sm:col-span-2" label="Bairro">
        <Input
          aria-label="Bairro"
          value={values.neighborhood}
          onChange={(e) => set("neighborhood", e.target.value)}
        />
      </Field>
      <Field className="sm:col-span-3" label="Cidade">
        <Input
          aria-label="Cidade"
          value={values.city}
          onChange={(e) => set("city", e.target.value)}
        />
      </Field>
      <Field className="sm:col-span-1" label="UF">
        <Input
          maxLength={2}
          aria-label="UF"
          value={values.state}
          onChange={(e) => set("state", e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
        />
      </Field>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--admin-border)] px-3 py-2.5 sm:col-span-6">
        <Label htmlFor="condo-concierge" className="text-sm">
          Possui portaria?
        </Label>
        <Switch
          id="condo-concierge"
          checked={values.hasConcierge}
          onCheckedChange={(v) => set("hasConcierge", v)}
        />
      </div>
      {values.hasConcierge && (
        <Field className="sm:col-span-6" label="Telefone/WhatsApp da portaria">
          <Input
            inputMode="tel"
            aria-label="Telefone/WhatsApp da portaria"
            value={values.conciergePhone}
            onChange={(e) => set("conciergePhone", maskPhone(e.target.value))}
            placeholder="(54) 99999-9999"
          />
        </Field>
      )}
    </div>
  );
}

function Field({
  label,
  required,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`grid gap-1.5 ${className ?? ""}`}>
      <Label className="text-xs font-medium text-[var(--admin-muted)]">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      {children}
    </div>
  );
}

/** As duas entradas usam o mesmo cadastro. A edição de uma ficha não passa por esta etapa. */
export function NewCondominiumForm({
  values,
  onChange,
  existing,
  saving,
  setSaving,
  onCancel,
  onCreated,
  onSelect,
}: {
  values: CondominiumFormValues;
  onChange: (values: CondominiumFormValues) => void;
  existing: AdminCondominium[];
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onCancel: () => void;
  onCreated: (created: AdminCondominium) => Promise<void> | void;
  onSelect?: (condo: AdminCondominium) => Promise<void>;
}) {
  const qc = useQueryClient();
  const [nameError, setNameError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const matches = condominiumMatches(existing, values);
  const signature = (rows: AdminCondominium[]) =>
    JSON.stringify(rows.map((item) => [item.id, item.updatedAt]));
  const reviewed = matches.length > 0 && confirmed === signature(matches);
  const needsReview = matches.length > 0 && !reviewed;

  async function submit() {
    if (saving || needsReview) return;
    if (!values.name.trim()) {
      setNameError("Informe o nome do condomínio.");
      return;
    }
    setSaving(true);
    try {
      const latest = await qc.fetchQuery({ ...adminCondominiumsListQuery(), staleTime: 0 });
      const candidates = condominiumMatches(latest, values);
      if (candidates.length && confirmed !== signature(candidates)) {
        setConfirmed(null);
        toast.info("A lista mudou. Confira os condomínios com esse nome.");
        return;
      }
      const created = await adminApi.condominiums.create(inputFromForm(values));
      qc.setQueryData(adminCondominiumQuery(created.id).queryKey, created);
      qc.setQueryData(adminCondominiumsListQuery().queryKey, (current = []) =>
        [...current.filter((item) => item.id !== created.id), created].sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR"),
        ),
      );
      toast.success("Condomínio cadastrado.");
      await onCreated(created);
    } catch {
      toast.error(
        "Não foi possível concluir o cadastro. Confira a lista antes de tentar novamente.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <CondominiumForm
          values={values}
          onChange={(next) => {
            setConfirmed(null);
            setNameError(null);
            onChange(next);
          }}
          nameError={nameError}
        />
        {matches.length > 0 && (
          <div className="space-y-2 rounded-lg border border-[var(--stayo-border)] p-3 text-sm">
            <p role="status" className="font-medium">
              Já existe cadastro com esse nome.
            </p>
            {matches.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
                  <strong className="font-medium">{item.name}</strong>
                  <p className="text-xs text-[var(--stayo-ink-muted)]">
                    {[item.address, item.neighborhood, item.city, item.state]
                      .filter(Boolean)
                      .join(" · ") || "Endereço não informado"}
                  </p>
                </div>
                {onSelect ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void onSelect(item)}
                  >
                    Usar este
                  </Button>
                ) : (
                  <Button asChild variant="outline" size="sm">
                    <Link
                      to="/condominios/$id"
                      params={{ id: item.id }}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Abrir em nova aba
                    </Link>
                  </Button>
                )}
              </div>
            ))}
            <label className="flex min-h-10 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setConfirmed(e.target.checked ? signature(matches) : null)}
              />
              Conferi e quero cadastrar outro condomínio.
            </label>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving || needsReview}>
            {saving ? "Salvando…" : onSelect ? "Cadastrar e selecionar" : "Cadastrar condomínio"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
