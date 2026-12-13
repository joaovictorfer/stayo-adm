/** O Word preserva tabulação e quebras de linha. No PDF, os controles C0 separam palavras. */
export function normalizeDocumentControls(value: string, format: "docx" | "pdf"): string {
  let result = "";
  for (const char of value) {
    if (char.charCodeAt(0) >= 32) result += char;
    else if (format === "pdf") result += " ";
    else if (char === "\t" || char === "\n" || char === "\r") result += char;
  }
  return result;
}
