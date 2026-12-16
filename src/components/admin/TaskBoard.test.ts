import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OpTaskKind } from "../../lib/api/op-tasks";
import { TaskBoard } from "./TaskBoard";

const mocks = vi.hoisted(() => ({ useBoardTasks: vi.fn(), dialog: vi.fn(() => null) }));
vi.mock("@/lib/local-date", () => ({ localISODate: () => "2026-12-15" }));
vi.mock("@/lib/op-task-state", () => import("../../lib/op-task-state"));
vi.mock("@/lib/api/op-tasks", () => import("../../lib/api/op-tasks"));
vi.mock("@/lib/use-board-tasks", () => ({
  useBoardTasks: mocks.useBoardTasks,
  kindLabel: (value: string) => value,
}));
vi.mock("@/lib/utils", () => import("../../lib/utils"));
vi.mock("@/components/ui/button", () => import("../ui/button"));
vi.mock("@/components/admin/AdminPrimitives", () => import("./AdminPrimitives"));
vi.mock("@/components/admin/PhaseOnePatterns", () => import("./PhaseOnePatterns"));
vi.mock("@/components/admin/OpTaskDialog", () => ({ OpTaskDialog: mocks.dialog }));
vi.mock("./OperationalIssues", () => ({ OperationalIssues: () => null }));

const task = { status: "pendente", dueDate: "2026-12-15" };
const rows = [
  { ...task, id: "1", kind: "manutencao", title: "Trocar torneira" },
  { ...task, id: "2", kind: "outro", title: "Reparo na porta" },
  { ...task, id: "3", kind: "limpeza", title: "Organizar a sala" },
  { ...task, id: "4", kind: "manutencao", title: "Trocar vidro", status: "cancelada" },
];

function render(kind?: OpTaskKind, isSuccess = true) {
  mocks.useBoardTasks.mockReturnValue({ rows: isSuccess ? rows : [], query: { isSuccess } });
  return renderToStaticMarkup(createElement(TaskBoard, { kind, onKindChange: vi.fn() }));
}

describe("quadro único de tarefas", () => {
  it("preserva os reparos pelo título e sugere manutenção para uma nova tarefa", () => {
    const html = render("manutencao");
    expect(html).toContain("Trocar torneira");
    expect(html).toContain("Reparo na porta");
    expect(html).not.toContain("Organizar a sala");
    expect(html).not.toContain("Trocar vidro");
    expect(html).toContain("Nova manutenção");
    expect(html).toContain("Em aberto<span>2</span>");
    expect(html).toContain("Canceladas<span>1</span>");
    expect(mocks.dialog.mock.lastCall?.at(0)).toMatchObject({
      defaultKind: "manutencao",
      task: null,
    });
  });

  it("em todos os tipos, volta à lista geral e ao padrão de criação anterior", () => {
    const html = render();
    expect(html).toContain("Trocar torneira");
    expect(html).toContain("Organizar a sala");
    expect(html).toContain("Em aberto<span>3</span>");
    expect(mocks.dialog.mock.lastCall?.at(0)).toMatchObject({ defaultKind: "limpeza", task: null });
  });

  it("não confunde uma falha com zero tarefas nem permite iniciar uma manutenção", () => {
    const html = render("manutencao", false);
    expect(html).not.toContain("Nenhuma tarefa");
    expect(html).not.toContain("Em aberto<span>0</span>");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^]*?Nova manutenção/);
  });
});
