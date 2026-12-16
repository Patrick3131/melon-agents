export function tool(name: string) {
  if (["roster", "contact_enrichment", "verify_email"].includes(name))
    return { summary: "Restricted details", request: "Input hidden for privacy" };
}
