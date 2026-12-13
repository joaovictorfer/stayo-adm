import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import {
  PayoutPropertyPhoto,
  payoutPropertyName,
  type PayoutProperty,
} from "@/components/admin/PayoutPropertyPicker";

/** Selection is local; a single item opens its statement, multiple items open report preparation. */
export function PayoutPropertySelection({
  properties,
  covers,
  value,
  onSelect,
  disabled,
}: {
  properties: PayoutProperty[];
  covers: Record<string, string>;
  value: string;
  onSelect: (ids: string[]) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const selected = properties.find((p) => p.id === value);
  return (
    <div className="payout-property-field">
      <span id="payout-selection-label" className="text-xs font-semibold text-muted-foreground">
        Imóveis
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setIds(value ? [value] : []);
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-labelledby="payout-selection-label"
            aria-expanded={open}
            disabled={disabled}
            className="payout-property-trigger"
          >
            <PayoutPropertyPhoto
              url={selected ? covers[selected.id] : undefined}
              name={selected ? payoutPropertyName(selected) : "Imóveis"}
            />
            <span className="min-w-0 flex-1 truncate text-left">
              {selected ? payoutPropertyName(selected) : "Selecionar um ou vários imóveis"}
            </span>
            <ChevronsUpDown className="shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="payout-property-popover p-0">
          <Command>
            <CommandInput
              placeholder="Buscar imóvel, unidade ou código…"
              aria-label="Buscar imóveis para relatório"
            />
            <CommandList className="max-h-72">
              <CommandEmpty>Nenhum imóvel encontrado.</CommandEmpty>
              <CommandGroup heading={`${properties.length} imóveis em operação`}>
                {properties.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={`${payoutPropertyName(p)} ${p.code}`}
                    onSelect={() =>
                      setIds((current) =>
                        current.includes(p.id)
                          ? current.filter((id) => id !== p.id)
                          : [...current, p.id],
                      )
                    }
                    className="payout-property-option"
                    aria-label={`Selecionar ${payoutPropertyName(p)}`}
                  >
                    <span
                      className={`grid size-5 shrink-0 place-items-center rounded border ${ids.includes(p.id) ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}
                      aria-hidden="true"
                    >
                      {ids.includes(p.id) && <Check className="size-3.5" />}
                    </span>
                    <PayoutPropertyPhoto url={covers[p.id]} name={payoutPropertyName(p)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{payoutPropertyName(p)}</span>
                      <span className="text-xs text-muted-foreground">{p.code}</span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setIds(ids.length === properties.length ? [] : properties.map((p) => p.id))
              }
            >
              {ids.length === properties.length ? "Limpar" : "Selecionar todos"}
            </Button>
            <Button
              size="sm"
              disabled={!ids.length}
              onClick={() => {
                setOpen(false);
                onSelect(ids);
              }}
            >
              Continuar{ids.length > 0 ? ` (${ids.length})` : ""}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
