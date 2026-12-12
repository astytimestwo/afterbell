import type { ReactNode } from "react";

/** A titled region. Flat, hairline border, no shadow. */
export function Panel({
  title,
  aside,
  children,
  className = "",
  bodyClassName = "p-4",
  id,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`min-w-0 rounded-md border border-line bg-card ${className}`}>
      {(title || aside) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {aside && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">{aside}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, lead, aside }: { title: string; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-semibold sm:text-[28px]">{title}</h1>
        {lead && <p className="mt-1.5 text-[15px] text-muted">{lead}</p>}
      </div>
      {aside}
    </div>
  );
}

export function LoadState({ loading, error, children }: { loading: boolean; error: string | null; children?: ReactNode }) {
  if (error) {
    return (
      <div className="rounded-md border border-critical bg-critical-soft px-4 py-3 text-sm text-critical" role="alert">
        Could not load this: {error}
      </div>
    );
  }
  if (loading) return <div className="px-1 py-6 text-sm text-muted">Loading…</div>;
  return <>{children}</>;
}
