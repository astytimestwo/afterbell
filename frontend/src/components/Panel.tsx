import type { CSSProperties, ReactNode } from "react";

/** A sheet laid on the paper: one hairline round a group, and no rule between its title and what it holds.
 *  Use it for a group that has to hold together (a form, a table, a list). Never put a sheet inside a sheet. */
export function Panel({
  title,
  aside,
  children,
  className = "",
  bodyClassName = "px-5 pb-5",
  id,
  style,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  style?: CSSProperties;
}) {
  const titled = Boolean(title || aside);
  return (
    <section id={id} style={style} className={`min-w-0 rounded-[14px] border border-line bg-card ${className}`}>
      {titled && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4">
          <h2 className="text-[17px] leading-6">{title}</h2>
          {aside && <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">{aside}</div>}
        </header>
      )}
      <div className={`${bodyClassName} ${titled ? "" : "pt-5"}`}>{children}</div>
    </section>
  );
}

/** A titled region with no box at all: the title, an optional note on the right, then the content.
 *  Space separates sections; use this on paper wherever a border would only decorate. */
export function Section({
  title,
  aside,
  children,
  className = "",
  id,
  style,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  style?: CSSProperties;
}) {
  return (
    <section id={id} style={style} className={`min-w-0 ${className}`}>
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl leading-7">{title}</h2>
        {aside && <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

/** The top of a page: what it is, and one line on why it matters. Nothing boxed. */
export function PageHeader({ title, lead, aside }: { title: string; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-8 pt-2">
      {/* Only the lead keeps a reading measure: a long title (a hostel's name) runs on one line with its badge beside it. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-[32px] leading-[1.05] font-[640] sm:text-[40px]">{title}</h1>
        {aside}
      </div>
      {lead && <p className="mt-3 max-w-[64ch] text-[17px] leading-7 text-muted">{lead}</p>}
    </div>
  );
}

export function LoadState({ loading, error, children }: { loading: boolean; error: string | null; children?: ReactNode }) {
  if (error) {
    return (
      <div className="rounded-[10px] bg-critical-soft px-4 py-3 text-sm text-critical" role="alert">
        Could not load this: {error}
      </div>
    );
  }
  if (loading) return <div className="px-1 py-6 text-sm text-muted">Loading…</div>;
  return <>{children}</>;
}
