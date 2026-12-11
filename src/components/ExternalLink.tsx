/** Turns a typed URL ("alibaba.com/shop", "https://…") into a safe outside link; anything else is shown as text. */
export function webUrl(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(text) ? `https://${text}` : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function ExternalLink({ url, label }: { url: unknown; label?: string }) {
  const href = webUrl(url);
  if (!href) return <>{String(url ?? "")}</>;
  const host = new URL(href).hostname.replace(/^www\./, "");
  return (
    <a className="po-link" href={href} target="_blank" rel="noopener noreferrer">
      {label ?? host} ↗
    </a>
  );
}
