import { useState } from "react";
import { refreshSupplyViews } from "@/lib/api/implementation-supplies";
import { conditionsQuery, type Conditions } from "@/lib/api/commercial-conditions";
import { useCommercialDraft, type CommercialCloseGuard } from "./useCommercialDraft";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/money";
import {
  ADVISORY_CHOICES,
  COST_BEARER_LABELS,
  INITIAL_CLEANING_CHOICES,
  LINEN_CHOICES,
  type CostBearer,
} from "@/lib/contract-conditions";

type Service = { label: string; value: number | null };
interface Decisions {
  initial_cleaning_option: string | null;
  initial_cleaning_fee: number | null;
  initial_cleaning_cost_bearer: string | null;
  initial_cleaning_notes: string | null;
  linen_mode: string | null;
  linen_notes: string | null;
  advisory_mode: string | null;
  advisory_implementation_desc: string | null;
  advisory_full_desc: string | null;
  advisory_services: Service[];
}
const DEFAULT_IMPL_DESC =
  "Planejamento da implantação, lista de itens, orientação de compras e preparação do anúncio.";
const DEFAULT_FULL_DESC =
  "Tudo da assessoria de implantação, com acompanhamento das etapas definidas nesta proposta.";

const empty: Decisions = {
  initial_cleaning_option: null,
  initial_cleaning_fee: null,
  initial_cleaning_cost_bearer: null,
  initial_cleaning_notes: null,
  linen_mode: null,
  linen_notes: null,
  advisory_mode: null,
  advisory_implementation_desc: null,
  advisory_full_desc: null,
  advisory_services: [],
};

function MoneyField({
  value,
  onChange,
  label,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  label: string;
}) {
  const [text, setText] = useState(value == null ? "" : formatMoneyText(Math.round(value * 100)));
  return (
    <label className="block text-xs font-medium">
      {label}
      <div className="mt-1 flex items-center gap-2">
        <MoneyInput
          placeholder="Valor a definir"
          aria-label={label}
          value={text}
          onValueChange={(input) => {
            setText(input);
            const cents = parseMoneyText(input);
            onChange(!input.trim() ? null : cents == null ? NaN : cents / 100);
          }}
          className="max-w-[160px]"
        />
      </div>
    </label>
  );
}

function Options<T extends string>({
  name,
  question,
  options,
  value,
  onChange,
}: {
  name: string;
  question: string;
  options: Array<{ value: T; label: string; help?: string }>;
  value: string | null;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">{question}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-start gap-2 rounded-[var(--radius-control)] border p-3 text-sm has-[:checked]:border-[var(--stayo-forest)] has-[:checked]:bg-[var(--stayo-surface)]"
            style={{ borderColor: "var(--stayo-border)" }}
          >
            <input
              type="radio"
              name={name}
              className="mt-1"
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            <span>
              <span className="block font-medium">{o.label}</span>
              {o.help && <span className="block text-xs text-muted-foreground">{o.help}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Props = { implementationId: string; closeGuard?: CommercialCloseGuard };

export function ImplementationDecisionsPanel(props: Props) {
  return <DecisionsEditor key={props.implementationId} {...props} />;
}

function DecisionsEditor({ implementationId, closeGuard }: Props) {
  const queryClient = useQueryClient();
  const q = useQuery(conditionsQuery(implementationId));
  const linenQ = useQuery({
    queryKey: ["implementation-decisions", "linen", implementationId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("implementation_supply_items")
        .select("id,name,required_qty,existing_qty,unit_cost")
        .eq("implementation_id", implementationId)
        .eq("module", "enxoval")
        .neq("status", "nao_aplicavel")
        .order("display_order");
      if (error) throw error;
      return (data ?? []).filter((i) => i.required_qty > i.existing_qty);
    },
  });

  const [draft, setDraft] = useState<{
    original: Conditions | null;
    patch: Partial<Decisions>;
  } | null>(null);
  const original = draft ? draft.original : q.data;
  const d: Decisions = {
    ...empty,
    ...original,
    advisory_services: Array.isArray(original?.advisory_services)
      ? (original.advisory_services as Service[])
      : [],
    ...draft?.patch,
  };
  const invalid = [d.initial_cleaning_fee, ...d.advisory_services.map((s) => s.value)].some(
    (n) => n != null && (!Number.isFinite(n) || n < 0),
  );
  const set = <K extends keyof Decisions>(k: K, v: Decisions[K]) => {
    if (q.data === undefined || q.isError) return;
    setDraft((previous) => {
      const origin = previous ? previous.original : q.data;
      const patch = { ...previous?.patch, [k]: v };
      const invalidValue =
        Number.isNaN(v) || (Array.isArray(v) && v.some((service) => Number.isNaN(service.value)));
      if (!invalidValue && JSON.stringify(origin?.[k] ?? empty[k]) === JSON.stringify(v))
        delete patch[k];
      return Object.keys(patch).length ? { original: origin, patch } : null;
    });
  };

  const [newItem, setNewItem] = useState({ name: "", qty: "1" });
  const addItem = useMutation({
    mutationFn: async () => {
      const qty = Math.max(1, Number(newItem.qty) || 1);
      const { error } = await supabase.from("implementation_supply_items").insert({
        implementation_id: implementationId,
        module: "enxoval",
        name: newItem.name.trim(),
        required_qty: qty,
        existing_qty: 0,
        display_order: 999,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setNewItem({ name: "", qty: "1" });
      void queryClient.invalidateQueries({
        queryKey: ["implementation-decisions", "linen", implementationId],
      });
      void refreshSupplyViews(queryClient, implementationId);
    },
  });

  const { saving, save, error } = useCommercialDraft(
    implementationId,
    !!draft || !!newItem.name,
    closeGuard,
    addItem.isPending,
  );
  const cleaningPaid =
    d.initial_cleaning_option === "stayo_initial" ||
    d.initial_cleaning_option === "stayo_post_construction";
  const linenBuy = d.linen_mode === "partial" || d.linen_mode === "stayo_supplier";
  const missing = linenQ.data ?? [];

  const retry = (
    <p role="alert" className="text-xs">
      Não foi possível carregar as decisões.{" "}
      <button className="underline" type="button" onClick={() => void q.refetch()}>
        Tentar novamente
      </button>
    </p>
  );
  if (q.isError) return retry;
  if (q.isPending) return <p className="text-xs text-muted-foreground">Carregando decisões…</p>;

  return (
    <fieldset
      key={original?.updated_at ?? "empty"}
      disabled={saving || addItem.isPending}
      className="min-w-0 space-y-6 rounded-[var(--radius-card)] border bg-white p-4"
      style={{ borderColor: "var(--stayo-border)" }}
      aria-label="Decisões da implantação"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p
            className="text-[11px] font-medium uppercase tracking-[0.14em]"
            style={{ color: "var(--stayo-ink-muted)" }}
          >
            Decisões da implantação
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Salve o rascunho antes de publicar as condições.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <Options
          name="dec-cleaning"
          question="Qual limpeza será necessária antes de iniciar a operação?"
          options={INITIAL_CLEANING_CHOICES}
          value={d.initial_cleaning_option}
          onChange={(v) => set("initial_cleaning_option", v)}
        />
        {cleaningPaid && (
          <div className="flex flex-wrap items-end gap-4">
            <MoneyField
              label="Valor da limpeza de implantação"
              value={d.initial_cleaning_fee}
              onChange={(v) => set("initial_cleaning_fee", v)}
            />
            <div className="text-xs font-medium">
              <span id="dec-cleaning-payer-label">Quem paga a limpeza de implantação</span>
              <div
                role="radiogroup"
                aria-labelledby="dec-cleaning-payer-label"
                className="mt-1 flex gap-2"
              >
                {(Object.keys(COST_BEARER_LABELS) as CostBearer[]).map((b) => {
                  const on = d.initial_cleaning_cost_bearer === b;
                  return (
                    <Button
                      key={b}
                      id={`dec-cleaning-payer-${b}`}
                      data-testid={`dec-cleaning-payer-${b}`}
                      type="button"
                      size="sm"
                      role="radio"
                      aria-checked={on}
                      aria-label={`Limpeza de implantação paga por: ${COST_BEARER_LABELS[b]}`}
                      variant={on ? "default" : "outline"}
                      onClick={() => set("initial_cleaning_cost_bearer", on ? null : b)}
                    >
                      {COST_BEARER_LABELS[b]}
                    </Button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        <Textarea
          aria-label="Observação da limpeza de implantação"
          placeholder="Observação (opcional)"
          rows={2}
          maxLength={500}
          value={d.initial_cleaning_notes ?? ""}
          onChange={(e) => set("initial_cleaning_notes", e.target.value || null)}
        />
        <p className="text-[11px] text-muted-foreground">
          Não é a limpeza entre hospedagens, que tem valor e cobrança próprios.
        </p>
      </div>

      <div className="space-y-3">
        <Options
          name="dec-linen"
          question="Como será definido o enxoval do imóvel?"
          options={LINEN_CHOICES}
          value={d.linen_mode}
          onChange={(v) => set("linen_mode", v)}
        />
        {linenBuy && (
          <div className="space-y-2 rounded-[var(--radius-control)] bg-muted p-3">
            <p className="text-xs font-medium">Itens a comprar</p>
            {linenQ.isError ? (
              <p role="alert" className="text-xs">
                Enxoval indisponível.{" "}
                <button type="button" className="underline" onClick={() => void linenQ.refetch()}>
                  Tentar novamente
                </button>
              </p>
            ) : linenQ.isPending ? (
              <p className="text-xs">Carregando enxoval…</p>
            ) : (
              missing.length === 0 && (
                <p className="text-xs text-muted-foreground">Nenhum item ainda.</p>
              )
            )}
            {addItem.isError && (
              <p role="alert" className="text-xs">
                Não foi possível adicionar o item.
              </p>
            )}
            <ul className="space-y-1 text-sm">
              {missing.map((i) => (
                <li key={i.id} className="flex justify-between gap-2">
                  <span>
                    {i.required_qty - i.existing_qty}× {i.name}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {i.unit_cost != null
                      ? formatBRL(i.unit_cost * (i.required_qty - i.existing_qty))
                      : "Valor a definir"}
                  </span>
                </li>
              ))}
            </ul>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (newItem.name.trim() && linenQ.isSuccess && !addItem.isPending) addItem.mutate();
              }}
            >
              <Input
                aria-label="Novo item de enxoval"
                placeholder="Ex.: Toalha de banho"
                value={newItem.name}
                onChange={(e) => setNewItem((c) => ({ ...c, name: e.target.value }))}
                className="min-w-[160px] flex-1"
              />
              <Input
                aria-label="Quantidade"
                inputMode="numeric"
                value={newItem.qty}
                onChange={(e) => setNewItem((c) => ({ ...c, qty: e.target.value }))}
                className="w-16"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={!linenQ.isSuccess || addItem.isPending || !newItem.name.trim()}
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar
              </Button>
            </form>
            <p className="text-[11px] text-muted-foreground">
              A mesma lista da aba Enxoval. Sem preço, aparece como “Valor a definir”.
            </p>
          </div>
        )}
        <Textarea
          aria-label="Observação do enxoval"
          placeholder="Observação (opcional)"
          rows={2}
          maxLength={500}
          value={d.linen_notes ?? ""}
          onChange={(e) => set("linen_notes", e.target.value || null)}
        />
      </div>

      <div className="space-y-3">
        <Options
          name="dec-advisory"
          question="Qual será o escopo da assessoria?"
          options={ADVISORY_CHOICES}
          value={d.advisory_mode}
          onChange={(v) => {
            set("advisory_mode", v);
            if (v === "implementation_only" && !d.advisory_implementation_desc) {
              set("advisory_implementation_desc", DEFAULT_IMPL_DESC);
            }
            if (v === "full" && !d.advisory_full_desc) set("advisory_full_desc", DEFAULT_FULL_DESC);
          }}
        />
        {d.advisory_mode === "implementation_only" && (
          <Textarea
            aria-label="O que está contemplado na assessoria de implantação"
            rows={3}
            maxLength={1000}
            value={d.advisory_implementation_desc ?? ""}
            onChange={(e) => set("advisory_implementation_desc", e.target.value || null)}
          />
        )}
        {d.advisory_mode === "full" && (
          <Textarea
            aria-label="O que está contemplado na assessoria completa"
            rows={3}
            maxLength={1000}
            value={d.advisory_full_desc ?? ""}
            onChange={(e) => set("advisory_full_desc", e.target.value || null)}
          />
        )}
        {d.advisory_mode && d.advisory_mode !== "tbd" && (
          <div className="space-y-2">
            <p className="text-xs font-medium">Serviços desta modalidade</p>
            {d.advisory_services.map((s, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Input
                  aria-label={`Serviço ${i + 1}`}
                  placeholder="Serviço"
                  value={s.label}
                  className="min-w-[160px] flex-1"
                  onChange={(e) =>
                    set(
                      "advisory_services",
                      d.advisory_services.map((x, j) =>
                        j === i ? { ...x, label: e.target.value } : x,
                      ),
                    )
                  }
                />
                <MoneyField
                  label="Valor"
                  value={s.value}
                  onChange={(v) =>
                    set(
                      "advisory_services",
                      d.advisory_services.map((x, j) => (j === i ? { ...x, value: v } : x)),
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Remover serviço"
                  onClick={() =>
                    set(
                      "advisory_services",
                      d.advisory_services.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                set("advisory_services", [...d.advisory_services, { label: "", value: null }])
              }
            >
              <Plus className="h-3.5 w-3.5" /> Adicionar serviço
            </Button>
            <p className="text-[11px] text-muted-foreground">
              Só aparece o que você listar aqui. Sem valor, aparece como “valor a definir” e não
              entra no total.
            </p>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span role="status" className="text-xs text-muted-foreground">
          {invalid ? "Confira os valores digitados." : error}
        </span>
        <Button
          type="button"
          disabled={!draft || invalid || saving}
          onClick={async () => {
            if (draft && (await save(draft.original, draft.patch))) setDraft(null);
          }}
        >
          {saving ? "Salvando…" : "Salvar rascunho"}
        </Button>
      </div>
    </fieldset>
  );
}
