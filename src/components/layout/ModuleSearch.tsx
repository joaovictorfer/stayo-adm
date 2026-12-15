import { useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { searchableModules } from "@/config/navigation";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export function ModuleSearch({ role }: { role: string | undefined }) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const modules = searchableModules(role);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.repeat ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      if (
        !open &&
        document.querySelector('[role="dialog"], [role="alertdialog"], .admin-menu-panel')
      )
        return;
      event.preventDefault();
      setOpen(!open);
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Buscar no menu"
          aria-keyshortcuts="Meta+K Control+K"
          className="admin-header-search flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-[var(--admin-radius)] border border-[var(--admin-border)] bg-[var(--admin-bg)] px-2 text-sm text-[var(--admin-muted)] focus-visible:ring-2 focus-visible:ring-[var(--admin-primary)] md:px-3"
        >
          <Search size={15} />
          <span className="hidden w-36 text-left md:inline lg:w-52">Buscar no menu</span>
          <kbd className="hidden rounded border border-[var(--admin-border)] px-1.5 py-0.5 text-[10px] md:inline">
            Ctrl / ⌘ K
          </kbd>
        </button>
      </DialogTrigger>
      <DialogContent
        className="w-[calc(100%-2rem)] gap-0 overflow-hidden rounded-xl p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">Buscar no menu</DialogTitle>
        <DialogDescription className="sr-only">
          Use as setas e Enter para abrir. Esc fecha a busca.
        </DialogDescription>
        <Command
          label="Buscar no menu"
          loop
          filter={(value, search) =>
            normalize(search)
              .trim()
              .split(/\s+/)
              .every((word) => normalize(value).includes(word))
              ? 1
              : 0
          }
        >
          <CommandInput
            ref={input}
            placeholder="Buscar no menu"
            className="h-12 pr-8 text-base sm:text-sm"
          />
          <CommandList className="max-h-[min(48dvh,22rem)] p-1">
            <CommandEmpty>Nenhuma rotina encontrada. Tente outra palavra.</CommandEmpty>
            {modules.map((item) => (
              <CommandItem
                key={item.path}
                value={[item.label, item.group, item.keywords].filter(Boolean).join(" ")}
                className="min-h-11 cursor-pointer justify-between gap-3"
                onSelect={() => {
                  setOpen(false);
                  void navigate({ to: item.path });
                }}
              >
                <span>{item.label}</span>
                {item.group && <span className="text-xs text-muted-foreground">{item.group}</span>}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
