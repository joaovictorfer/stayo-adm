import { CompactSearch, ModuleTabs } from "./PhaseOnePatterns";
import { SelectFilter } from "@/components/data/ListStates";

/** Mantém todos os filtros acessíveis mesmo nas larguras que não comportam uma barra de abas. */
export function OwnerPortfolioFilters<T extends string>({
  filter,
  onFilter,
  options,
  search,
  onSearch,
  placeholder,
}: {
  filter: T;
  onFilter: (value: T) => void;
  options: Array<{ value: T; label: string; count: number }>;
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="@container">
      <div className="grid min-w-0 gap-3 @[68rem]:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="hidden min-w-0 @[49rem]:block">
          <ModuleTabs value={filter} onChange={onFilter} options={options} />
        </div>
        <div className="grid min-w-0 @[49rem]:hidden">
          <SelectFilter
            label="Filtrar por situação"
            value={filter}
            onChange={(value) => onFilter(value as T)}
            options={options.map((o) => ({
              value: o.value,
              label: o.label + " (" + o.count + ")",
            }))}
          />
        </div>
        <CompactSearch value={search} onChange={onSearch} placeholder={placeholder} />
      </div>
    </div>
  );
}
