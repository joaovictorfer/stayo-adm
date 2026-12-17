// Conferir os três eixos de identidade separadamente. Uma alteração parcial
// do vínculo não pode retirar da revisão uma ficha que ainda está invertida.
const invertedIds = new Set([
  "aa6bcfe3-daff-48a8-b5da-7968fcb68e50",
  "e5c7fbb5-fc64-447a-b2af-01817517c57b",
]);
const invertedProperties = new Set([
  "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a",
  "828b38a7-9250-48f5-9633-6f11b4183015",
]);
type Project = { id: string; code: string; core_property_id: string | null };
export function isInverted(p: Project) {
  return (
    invertedIds.has(p.id.toLowerCase()) ||
    ["IMP-00015", "IMP-00023"].includes(p.code) ||
    invertedProperties.has(p.core_property_id?.toLowerCase() ?? "")
  );
}
export function isWithheld(p: Project) {
  return (
    isInverted(p) ||
    ["IMP-00007", "IMP-00024"].includes(p.code) ||
    p.core_property_id?.toLowerCase() === "179ea1e1-2512-497b-9d3e-05c4c4c15cd8"
  );
}
