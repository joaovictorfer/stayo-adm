import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { UserRoundPlus } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi, ownerQuery } from "@/lib/api/queries";
import { formatBrasiliaDateTime } from "@/lib/local-date";
import { normalizeName, ownerRecordName } from "@/lib/owner-form-validation";
import type { OwnerRecord } from "@/types/admin";

const comparable = (name: string) => normalizeName(name).normalize("NFD").replace(/\p{M}/gu, "");

export function NewOwnerDialog({
  owners,
  disabled,
}: {
  owners: readonly OwnerRecord[];
  disabled: boolean;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const submitting = useRef(false);
  const parsed = ownerRecordName.safeParse(input);
  const name = parsed.data ?? "";
  const valid = parsed.success;
  const key = comparable(name);
  const matches = valid
    ? owners.filter((owner) => {
        const other = comparable(owner.name);
        return other === key || other.startsWith(key + " ") || key.startsWith(other + " ");
      })
    : [];
  // Uma mudança na lista também exige conferir os novos resultados.
  const review = JSON.stringify(matches.map((owner) => owner.id));
  const create = useMutation({
    mutationFn: (value: string) =>
      adminApi.owners.create({ name: value, phone: null, email: null }),
    retry: false,
    onSuccess: (owner) => {
      client.setQueryData(ownerQuery(owner.id).queryKey, owner);
      void client.invalidateQueries({ queryKey: ["owners", "list"] });
      setOpen(false);
      void navigate({ to: "/proprietarios/$id", params: { id: owner.id } });
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["owners", "list"] });
    },
    onSettled: () => {
      submitting.current = false;
    },
  });
  const canCreate =
    !disabled && valid && !create.isPending && (!matches.length || confirmed === review);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting.current) return;
        if (next) {
          setInput("");
          setConfirmed("");
          create.reset();
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled}>
          <UserRoundPlus aria-hidden /> Novo proprietário
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl">
        <DialogHeader className="text-left">
          <DialogTitle>Novo proprietário</DialogTitle>
          <DialogDescription>
            Basta o primeiro nome. O endereço do portal fica na ficha. Nenhum convite será enviado.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canCreate || submitting.current) return;
            submitting.current = true;
            create.mutate(name);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="new-owner-name">Nome</Label>
            <Input
              id="new-owner-name"
              value={input}
              disabled={create.isPending}
              required
              maxLength={120}
              autoComplete="off"
              onChange={(event) => {
                setInput(event.target.value);
                setConfirmed("");
              }}
            />
            {input && !valid && (
              <p className="text-sm text-muted-foreground">Informe ao menos duas letras.</p>
            )}
          </div>
          {!!matches.length && (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3 text-sm">
              <p role="status">Confira os nomes semelhantes antes de criar outra ficha.</p>
              <ul className="max-h-36 space-y-2 overflow-y-auto">
                {matches.map((owner) => (
                  <li key={owner.id}>
                    <Link
                      to="/proprietarios/$id"
                      params={{ id: owner.id }}
                      disabled={create.isPending}
                      className="block break-words text-primary underline underline-offset-2"
                    >
                      Abrir ficha de {owner.name} · {formatBrasiliaDateTime(owner.createdAt)}
                    </Link>
                  </li>
                ))}
              </ul>
              <Label className="flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={confirmed === review}
                  disabled={create.isPending}
                  onCheckedChange={(checked) => setConfirmed(checked === true ? review : "")}
                />
                Confirmo que é outra pessoa
              </Label>
            </div>
          )}
          {create.isError && (
            <p role="alert" className="text-sm text-destructive">
              Não foi possível confirmar a criação. Confira a lista antes de tentar novamente.
            </p>
          )}
          <DialogFooter className="gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={create.isPending}>
                Cancelar
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!canCreate}>
              {create.isPending ? "Criando…" : "Criar cadastro"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
