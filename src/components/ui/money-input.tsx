import * as React from "react";
import { Input } from "@/components/ui/input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { cn } from "@/lib/utils";

type Props = Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (text: string) => void;
};

/** Campo de valor em reais: prefixo R$, alinhado à direita, formata 1.234,56 ao sair do campo. */
export const MoneyInput = React.forwardRef<HTMLInputElement, Props>(
  ({ value, onValueChange, className, onBlur, ...rest }, ref) => (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
        R$
      </span>
      <Input
        ref={ref}
        inputMode="decimal"
        placeholder="0,00"
        autoComplete="off"
        {...rest}
        value={value}
        onChange={(e) => onValueChange(e.target.value.replace(/[^\d.,]/g, ""))}
        onBlur={(e) => {
          const c = parseMoneyText(value);
          if (c !== null) onValueChange(formatMoneyText(c));
          onBlur?.(e);
        }}
        className={cn("pl-9 text-right tabular-nums", className)}
      />
    </div>
  ),
);
MoneyInput.displayName = "MoneyInput";

/** Variante controlada por centavos (para campos numéricos já existentes). */
export function MoneyCentsInput({
  cents,
  onCentsChange,
  ...rest
}: Omit<Props, "value" | "onValueChange"> & { cents: number; onCentsChange: (c: number) => void }) {
  const [text, setText] = React.useState(formatMoneyText(cents));
  // Texto em digitação ("150," ou vazio) vale o último número completo; nunca é substituído por 0,00.
  const typed = (t: string) => (t.trim() === "" ? 0 : parseMoneyText(t.replace(/[.,]$/, "")));
  React.useEffect(() => {
    if (typed(text) !== cents) setText(formatMoneyText(cents));
  }, [cents]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <MoneyInput
      {...rest}
      value={text}
      onValueChange={(t) => {
        setText(t);
        const c = typed(t);
        if (c !== null) onCentsChange(c);
      }}
    />
  );
}
