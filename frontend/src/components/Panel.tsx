import type { ReactNode } from "react";

/** A titled region. Flat, one hairline round it, and no rule between the title and what it holds. */
export function Panel({
  title,
  aside,
  children,
  className = "",
  bodyClassName = "px-4 pb-4",
  id,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const titled = Boolean(title || aside);
  return (
    <section id={id} className={`min-w-0 rounded-lg border border-line bg-card ${className}`}>
      {titled && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pb-3 pt-4">
          <h2 className="text-base font-medium">{title}</h2>
          {aside && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">{aside}</div>}
        </header>
      )}
      <div className={`${bodyClassName} ${titled ? "" : "pt-4"}`}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, lead, aside }: { title: string; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 max-w-3xl">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-medium sm:text-[28px]">{title}</h1>
        {aside}
      </div>
      {lead && <p className="mt-2 text-base text-muted">{lead}</p>}
    </div>
  );
}

export function LoadState({ loading, error, children }: { loading: boolean; error: string | null; children?: ReactNode }) {
  if (error) {
    return (
      <div className="rounded-lg bg-critical-soft px-4 py-3 text-sm text-critical" role="alert">
        Could not load this: {error}
      </div>
    );
  }
  if (loading) return <div className="px-1 py-6 text-sm text-muted">Loading…</div>;
  return <>{children}</>;
}
