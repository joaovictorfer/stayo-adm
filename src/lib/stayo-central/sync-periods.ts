export interface PeriodResult {
  month: string;
  status: "running" | "done" | "failed";
  detail: string;
  issues?: string[] | undefined;
}
/** Each month has its own invocation; a failed month never discards the others. */
export async function runSyncPeriods<T>(
  months: string[],
  run: (month: string) => Promise<T>,
  update: (result: PeriodResult) => void,
  describe: (result: T) => { failed: boolean; detail: string; issues?: string[] | undefined },
) {
  for (const month of months) {
    update({ month, status: "running", detail: "Consultando reservas…" });
    try {
      const result = describe(await run(month));
      update({
        month,
        status: result.failed ? "failed" : "done",
        detail: result.detail,
        issues: result.issues,
      });
    } catch (error) {
      update({
        month,
        status: "failed",
        detail:
          error instanceof Error
            ? error.message
            : "Falha ao consultar; registros anteriores preservados.",
      });
    }
  }
}
