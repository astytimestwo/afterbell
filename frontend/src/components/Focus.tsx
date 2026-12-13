// Focus: what a screen shows first, and how the rest waits to be asked for.
// A screen leads with one thing. Everything a curious reader may want sits in a ReadingGroup (a title and one key
// fact; the reading opens on request), behind Tabs, or in an InfoTip. Numbers count up, so a change is seen.

import { ChevronDown, Info } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A group of reading that stays folded until asked for: its title, one key fact, and a chevron.
 *  "sheet" (the default) has one hairline round it, so a page of groups reads as a short list of choices.
 *  "inline" has no box at all, for use inside a sheet or a list ("Show 3 sourced facts", a task's detail).
 *  `detached` (sheet only) keeps the box round the title row alone and lays the opened content on the paper below it,
 *  for content that has sheets of its own (a whole incident page), so no sheet ever sits inside another. */
export function ReadingGroup({
  title,
  summary,
  aside,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  children,
  className = "",
  id,
  variant = "sheet",
  level = 2,
  detached = false,
}: {
  title: ReactNode;
  /** The one fact a glance should get, in a few words. */
  summary?: ReactNode;
  /** Badges on the right of the title row. Not interactive: the whole row is one button. */
  aside?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  id?: string;
  variant?: "sheet" | "inline";
  /** The heading level of the title row (2 on a page, 3 inside a section). */
  level?: 2 | 3 | 4;
  detached?: boolean;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  // While the fold moves, its content is clipped; once open and still, it may overflow (an InfoTip near the bottom).
  const [moving, setMoving] = useState(false);
  const bodyId = useId();
  const toggle = () => {
    // Under reduced motion nothing moves, so there is no transition to wait for.
    if (!reducedMotion()) setMoving(true);
    setOwn(!open);
    onOpenChange?.(!open);
  };
  const Heading = `h${level}` as "h2" | "h3" | "h4";
  const sheet = variant === "sheet";
  const boxed = sheet && !detached;
  const row = (
    <Heading className="m-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className={
          sheet
            ? "flex w-full items-center gap-4 rounded-[16px] px-5 py-4 text-left transition-colors hover:bg-raised/50"
            : "-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-[10px] px-2 py-2 text-left transition-colors hover:bg-raised/70"
        }
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-ink ${sheet ? "text-[18px] font-[620] leading-6 [font-stretch:87.5%]" : "text-[15px] font-semibold leading-5 [font-stretch:100%]"}`}>{title}</span>
          {summary && <span className="mt-0.5 block text-[14px] font-normal leading-5 text-muted [font-stretch:100%]">{summary}</span>}
        </span>
        {aside && <span className="hidden shrink-0 items-center gap-2 font-normal [font-stretch:100%] sm:flex">{aside}</span>}
        {/* Turned by this group's own state, never by an open group round it. */}
        <span className={`grid shrink-0 place-items-center rounded-full text-muted transition-transform duration-300 ${open ? "rotate-180" : ""} ${sheet ? "h-8 w-8 bg-raised" : "h-6 w-6"}`}>
          <ChevronDown size={sheet ? 18 : 16} aria-hidden />
        </span>
      </button>
    </Heading>
  );
  return (
    <section id={id} data-open={open} className={`min-w-0 ${boxed ? "rounded-[16px] border border-line bg-card" : ""} ${className}`}>
      {detached && sheet ? <div className="rounded-[16px] border border-line bg-card">{row}</div> : row}
      <div
        id={bodyId}
        className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
        inert={!open}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget) setMoving(false);
        }}
      >
        <div className={`min-h-0 ${open && !moving ? "overflow-visible" : "overflow-hidden"}`}>
          <div className={boxed ? "px-5 pb-5 pt-1" : detached ? "pt-5" : "pb-2 pt-1"}>{children}</div>
        </div>
      </div>
    </section>
  );
}

/** Tabs with a sliding signal-orange marker. Arrow keys, Home and End move between them. */
export function Tabs({
  tabs,
  active,
  onChange,
  label,
  idBase,
  className = "",
}: {
  tabs: { key: string; label: ReactNode; meta?: ReactNode }[];
  active: string;
  onChange: (key: string) => void;
  label: string;
  idBase: string;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const place = () => {
      const tab = list.querySelector<HTMLElement>(`[data-tab="${active}"]`);
      if (tab) setMark({ left: tab.offsetLeft, width: tab.offsetWidth });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active, tabs.length]);

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next = event.key === "ArrowRight" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    onChange(tabs[next].key);
    listRef.current?.querySelector<HTMLElement>(`[data-tab="${tabs[next].key}"]`)?.focus();
  };

  return (
    <div ref={listRef} role="tablist" aria-label={label} className={`relative flex gap-1 overflow-x-auto [scrollbar-width:none] ${className}`}>
      {tabs.map((tab, index) => {
        const selected = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            data-tab={tab.key}
            id={`${idBase}-tab-${tab.key}`}
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${tab.key}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={(event) => onKey(event, index)}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] px-3.5 pb-3 pt-2.5 text-[16px] font-[600] transition-colors [font-stretch:87.5%] focus-visible:outline-offset-[-3px] ${selected ? "text-ink" : "text-muted hover:text-ink"}`}
          >
            {tab.label}
            {tab.meta !== undefined && tab.meta !== null && (
              <span className={`tabular rounded-full px-2 py-0.5 text-[12px] font-semibold leading-4 [font-stretch:100%] ${selected ? "bg-ink text-paper" : "bg-raised text-muted"}`}>{tab.meta}</span>
            )}
          </button>
        );
      })}
      <span aria-hidden className="pointer-events-none absolute bottom-0 h-[3px] rounded-full bg-accent transition-[left,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ left: mark.left + 10, width: Math.max(0, mark.width - 20) }} />
    </div>
  );
}

/** The panel for one tab. It fades in when chosen, so the change is seen. */
export function TabPanel({ idBase, tab, active, children, className = "" }: { idBase: string; tab: string; active: string; children: ReactNode; className?: string }) {
  if (tab !== active) return null;
  return (
    <div role="tabpanel" id={`${idBase}-panel-${tab}`} aria-labelledby={`${idBase}-tab-${tab}`} tabIndex={0} className={`fade-in focus-visible:outline-offset-4 ${className}`}>
      {children}
    </div>
  );
}

/** A number that runs from where it was to where it is (from zero on first show), so a change is seen.
 *  Screen readers get the final value only. */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString("en-IN"), duration = 900 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0));
  const from = useRef(reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = a + (value - a) * eased;
      setShown(v);
      from.current = v;
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return (
    <>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

/** A short explanation that waits behind a small button: "What this shows", "How it is scored". */
export function InfoTip({ label, children, align = "left" }: { label: ReactNode; children: ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <span ref={box} className="relative inline-flex align-middle">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full py-1 pl-1.5 pr-2.5 text-[13px] font-semibold text-muted transition-colors hover:bg-raised hover:text-ink"
      >
        <Info size={15} aria-hidden />
        {label}
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className={`tip pop absolute top-full z-[1200] mt-2 block w-[min(380px,80vw)] rounded-[14px] bg-ink p-4 text-left text-[14px] font-normal leading-[21px] text-paper shadow-[0_18px_48px_rgb(20_33_61/0.28)] [font-stretch:100%] ${align === "right" ? "right-0" : "left-0"}`}
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** Children rise into place one after another when the screen first shows. Give each a --i of 0, 1, 2... */
export function rise(i: number): { className: string; style: CSSProperties } {
  return { className: "rise", style: { ["--i" as string]: i } as CSSProperties };
}
