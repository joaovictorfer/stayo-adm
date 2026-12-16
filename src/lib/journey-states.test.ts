import { describe, expect, it } from "vitest";

import { nextAction, type FichaState } from "./ficha-next-action";
import {
  currentJourneyProposal,
  currentPublishedProposal,
  journeyLabel,
  proposalStage,
} from "./journey-states";

const accepted = {
  version: 1,
  status: "accepted",
  snapshot: {},
  acceptedAt: "2026-12-01",
} as const;
const published = { version: 2, status: "published", snapshot: {} } as const;
const draft = { version: 3, status: "draft", snapshot: null } as const;
const superseded = { version: 4, status: "superseded", snapshot: {} } as const;
const state: FichaState = {
  hasOwnerName: true,
  hasOwnerPhone: true,
  missingPropertyFields: 0,
  proposalStatus: null,
  intakeSubmitted: true,
  pendingItems: 0,
  pendingBlockers: 0,
};

describe("versão comercial vigente", () => {
  it("aguarda v2 publicada apesar do aceite em v1 e do rascunho em v3, em qualquer ordem", () => {
    const versions = [accepted, draft, superseded, published];
    for (const rows of [versions, [...versions].reverse()]) {
      const ordered = [...rows];
      expect(currentPublishedProposal(rows)).toBe(published);
      expect(currentJourneyProposal(rows)).toBe(published);
      expect(proposalStage(rows)).toBe("publicada");
      expect(
        journeyLabel({ status: "proposta", isDraft: false, proposal: proposalStage(rows) }),
      ).toBe("Proposta publicada");
      expect(
        nextAction({ ...state, proposalStatus: currentJourneyProposal(rows)?.status ?? null })
          .title,
      ).toBe("Aguardar aceite da proposta");
      expect(rows).toEqual(ordered);
    }
  });

  it("mantém o aceite comercial herdado pela revisão textual", () => {
    const revision = { ...accepted, version: 3 };
    expect(currentPublishedProposal([published, revision, accepted])).toBe(revision);
    expect(proposalStage([accepted, published, revision])).toBe("aceita");
  });

  it("não usa versões substituídas nem publicações sem snapshot", () => {
    const invalid = { ...published, snapshot: null };
    expect(currentPublishedProposal([accepted, invalid, superseded])).toBe(accepted);
    expect(currentPublishedProposal([draft, invalid, superseded])).toBeNull();
    expect(proposalStage([superseded, invalid])).toBe("nenhuma");
    expect(proposalStage([])).toBe("nenhuma");
    expect(currentJourneyProposal([{ ...draft, version: 2 }, draft, superseded])).toBe(draft);
    expect(proposalStage([draft])).toBe("rascunho");
  });

  it("usa apenas metadados já filtrados na lista e preserva a etapa da implantação", () => {
    const versions = [published, accepted].map(({ version, status }) => ({ version, status }));
    const proposal = proposalStage(versions);
    expect(proposal).toBe("publicada");
    expect(journeyLabel({ proposal, status: "prospect", isDraft: true })).toBe("Rascunho");
    expect(journeyLabel({ proposal, status: "ativo", isDraft: false })).toBe("Ativo");
  });

  it("não recomenda montar outra proposta nem indica tudo em dia sem confirmar os dados", () => {
    expect(proposalStage([], "pending")).toBe("carregando");
    expect(proposalStage([accepted], "error")).toBe("indisponivel");
    expect(nextAction({ ...state, proposalQueryState: "error" }).title).toBe(
      "Proposta indisponível",
    );
    expect(nextAction({ ...state, proposalQueryState: "pending" }).cta).toBe("");
    for (const readinessQueryState of ["pending", "error"] as const) {
      const action = nextAction({ ...state, proposalStatus: "accepted", readinessQueryState });
      expect(action.section).toBe("implantacao");
      expect(action.title).not.toBe("Tudo em dia");
    }
  });
});
