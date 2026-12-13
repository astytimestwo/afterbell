// The front door: a scrolling presentation for the judges, one idea per screen, that ends at the tool.
// Every real-world figure here comes from backend/app/data/sources.json and carries its source link.
// Every simulated figure says so.

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { DataBadge } from "../components/Badges";
import { CountUp } from "../components/Focus";

const SRC = {
  ht: "https://www.hindustantimes.com/india-news/methanol-found-in-hooch-linked-to-42-deaths-in-odisha-101796786688219.html",
  hindu: "https://www.thehindu.com/news/national/odisha/odisha-hooch-tragedy-toll-increases-as-more-die-during-treatment/article71783373.ece",
  sambad: "https://sambadenglish.com/latest-news/spurious-liquor-claims-seven-lives-in-odishas-baleshwar-12861640",
  otv: "https://odishatv.in/odisha/odisha-hooch-tragedy-life-saving-fomepizole-injection-rushed-from-delhi-for-critical-patients-12868503",
  nie5: "https://www.newindianexpress.com/states/odisha/2026/Dec/05/odisha-hooch-tragedy-toll-rises-to-36-as-accused-liquor-trader-dies-in-judicial-custody",
  nlem: "https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadConsumer/nlem2022.pdf",
  ncdc: "https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php",
  ncrb: "https://www.ncrb.mha.gov.in/uploads/files/1ADSIPublication-2024.pdf",
  repo: "https://github.com/astytimestwo/afterbell",
};

function Src({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline decoration-current/30 underline-offset-[3px] hover:decoration-current">
      {children}
    </a>
  );
}

/** A full screen of the deck. It marks itself `data-in` the first time most of it is on screen; its `.deck-in`
 *  children then rise into place in the order of their --i. */
function Slide({ id, night = false, children, className = "", label }: { id: string; night?: boolean; children: (inView: boolean) => ReactNode; className?: string; label: string }) {
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setInView(true), { threshold: 0.45 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={ref}
      id={id}
      aria-label={label}
      data-in={inView}
      className={`deck-slide relative flex min-h-[100svh] snap-start flex-col justify-center px-6 py-24 sm:px-12 lg:px-20 ${night ? "night" : "bg-paper"} ${className}`}
    >
      <div className="mx-auto w-full max-w-[1200px]">{children(inView)}</div>
    </section>
  );
}

const i = (n: number) => ({ ["--i" as string]: n }) as CSSProperties;

/** The mark, ringing: the dot and its two arcs, and three rings that go out from it like a struck bell. */
function RingingMark() {
  return (
    <div className="relative grid h-24 w-24 place-items-center" aria-hidden>
      {[0, 1, 2].map((k) => (
        <span key={k} className="deck-ring absolute inset-0 rounded-full border-2 border-accent" style={{ animationDelay: `${300 + k * 420}ms` }} />
      ))}
      <svg viewBox="0 0 32 32" width="96" height="96" className="relative">
        <circle cx="16" cy="16" r="3.4" fill="#e8833a" />
        <path d="M9.2 9.2a9.6 9.6 0 0 0 0 13.6M22.8 9.2a9.6 9.6 0 0 1 0 13.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="deck-arcs" />
      </svg>
    </div>
  );
}

/** Reports flowing into one incident, and what comes out of it. The one looping motion in the deck, and only on screen. */
function Pipeline({ run }: { run: boolean }) {
  const inputs = ["Health worker voice note", "Ambulance log", "Hospital report", "Hostel daily count", "Partner app, over the API"];
  const outputs = ["Readiness check", "Tasks with deadlines", "Recall list", "Alert in 3 languages + CAP"];
  const inY = inputs.map((_, k) => 60 + k * 95);
  const outY = outputs.map((_, k) => 85 + k * 110);
  const cx = 470;
  const cy = 250;
  const inPath = (y: number) => `M 290 ${y} C 380 ${y}, 380 ${cy}, ${cx - 85} ${cy}`;
  const outPath = (y: number) => `M ${cx + 85} ${cy} C 640 ${cy}, 640 ${y}, 690 ${y}`;
  return (
    <svg viewBox="0 0 1000 500" className="h-auto w-full" role="img" aria-label="Five kinds of report flow into one incident, which produces readiness, tasks, a recall list and a drafted alert">
      <g fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.5">
        {inY.map((y) => (
          <path key={`i${y}`} d={inPath(y)} className="deck-draw" />
        ))}
        {outY.map((y) => (
          <path key={`o${y}`} d={outPath(y)} className="deck-draw" />
        ))}
      </g>
      {run &&
        inY.map((y, k) => (
          <circle key={`di${y}`} r="4.5" fill="#e8833a">
            <animateMotion dur="2.6s" begin={`${k * 0.45}s`} repeatCount="indefinite" path={inPath(y)} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1" />
          </circle>
        ))}
      {run &&
        outY.map((y, k) => (
          <circle key={`do${y}`} r="4.5" fill="currentColor">
            <animateMotion dur="2.6s" begin={`${1.3 + k * 0.45}s`} repeatCount="indefinite" path={outPath(y)} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1" />
          </circle>
        ))}
      {inputs.map((label, k) => (
        <text key={label} x="278" y={inY[k] + 6} textAnchor="end" className="fill-current text-[19px] font-medium" opacity="0.85">
          {label}
        </text>
      ))}
      {outputs.map((label, k) => (
        <text key={label} x="704" y={outY[k] + 6} className="fill-current text-[19px] font-medium" opacity="0.85">
          {label}
        </text>
      ))}
      <rect x={cx - 85} y={cy - 48} width="170" height="96" rx="22" fill="#e8833a" />
      <text x={cx} y={cy - 6} textAnchor="middle" className="text-[22px] font-semibold" fill="#14213d">
        One incident
      </text>
      <text x={cx} y={cy + 22} textAnchor="middle" className="text-[16px] font-medium" fill="#14213d" opacity="0.8">
        with its clock
      </text>
    </svg>
  );
}

const SLIDES = 9;
// Which screens are navy, so the fixed wordmark can take the right colour over each.
const NIGHT = new Set([0, 3, 5, 7]);

export default function Presentation() {
  const deck = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const node = deck.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    const onScroll = () => {
      setProgress(node.scrollTop / Math.max(1, node.scrollHeight - node.clientHeight));
      setSlide(Math.round(node.scrollTop / Math.max(1, node.clientHeight)));
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, []);

  const next = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

  return (
    <div className="relative">
      {/* How far through the deck: a hairline of signal orange along the top. */}
      <div className="fixed inset-x-0 top-0 z-50 h-[3px] bg-transparent" aria-hidden>
        <div className="h-full origin-left bg-accent transition-transform duration-150" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <header className="pointer-events-none fixed inset-x-0 top-0 z-40 flex items-center justify-between px-6 py-5 sm:px-12 lg:px-20">
        <span className={`pointer-events-auto text-[20px] font-semibold tracking-[-0.04em] transition-colors duration-300 ${NIGHT.has(slide) ? "text-[#f3f1ea]" : "text-[#14213d]"}`}>afterbell</span>
        <Link to="/command" className="pointer-events-auto btn btn-sm btn-quiet no-underline shadow-[0_6px_24px_rgb(20_33_61/0.18)]">
          Open the tool
        </Link>
      </header>
      <p className="pointer-events-none fixed bottom-4 left-6 z-40 rounded-full bg-paper/85 px-3 py-1 text-[12px] font-medium text-muted backdrop-blur sm:left-12 lg:left-20" role="note">
        Prototype, not an official alert system
      </p>

      <div ref={deck} tabIndex={-1} className="deck h-[100svh] snap-y snap-mandatory overflow-y-auto overscroll-contain scroll-smooth outline-none">
        {/* 1. Hero */}
        <Slide id="s1" night label="Afterbell">
          {() => (
            <div className="flex flex-col items-start">
              <div className="deck-in text-ink" style={i(0)}>
                <RingingMark />
              </div>
              <h1 className="deck-in mt-8 text-[clamp(72px,13vw,188px)] font-semibold leading-[0.88] tracking-[-0.06em]" style={i(1)}>
                afterbell
              </h1>
              <p className="deck-in mt-8 max-w-[22ch] text-[clamp(26px,3.2vw,44px)] font-medium leading-[1.12] tracking-[-0.025em]" style={i(2)}>
                The response hub for the hours after the alarm.
              </p>
              <p className="deck-in mt-6 max-w-[56ch] text-[18px] leading-7 text-muted" style={i(3)}>
                Sudden health emergencies in Odisha: poisoned liquor, hostel outbreaks, snakebite. Many reports in, one incident, the gaps on screen, the
                official alert drafted.
              </p>
              <div className="deck-in mt-10 flex flex-wrap items-center gap-3" style={i(4)}>
                <Link to="/command" className="btn btn-accent !min-h-[52px] !rounded-[14px] !px-7 !text-[17px] no-underline">
                  Open the tool
                </Link>
                <button className="btn btn-quiet !min-h-[52px] !rounded-[14px] !px-6 !text-[17px]" onClick={() => next("s2")}>
                  <ChevronDown size={18} aria-hidden /> See why it exists
                </button>
              </div>
            </div>
          )}
        </Slide>

        {/* 2. The night */}
        <Slide id="s2" label="Simulia, December 2026">
          {(on) => (
            <div className="grid items-end gap-12 lg:grid-cols-[1.1fr_1fr]">
              <div>
                <p className="deck-in text-[20px] font-medium text-muted" style={i(0)}>
                  2 December 2026. Simulia, Balasore district.
                </p>
                <p className="deck-in mt-4 max-w-[16ch] text-[clamp(36px,4.6vw,64px)] font-semibold leading-[1.02] tracking-[-0.035em]" style={i(1)}>
                  Country liquor laced with methanol.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-8">
                <div className="deck-in" style={i(2)}>
                  <p className="figure text-[clamp(96px,12vw,168px)] text-critical">{on ? <CountUp value={42} duration={1400} /> : 0}</p>
                  <p className="mt-3 text-[17px] leading-6">dead by 9 December</p>
                  <p className="mt-2 text-[13px] text-muted">
                    <DataBadge simulated={false} className="mr-2" />
                    <Src href={SRC.ht}>Hindustan Times</Src>
                  </p>
                </div>
                <div className="deck-in" style={i(3)}>
                  <p className="figure text-[clamp(96px,12vw,168px)]">{on ? <CountUp value={350} duration={1600} /> : 0}</p>
                  <p className="mt-3 text-[17px] leading-6">admitted to hospital, about</p>
                  <p className="mt-2 text-[13px] text-muted">
                    <DataBadge simulated={false} className="mr-2" />
                    <Src href={SRC.hindu}>The Hindu</Src>
                  </p>
                </div>
              </div>
            </div>
          )}
        </Slide>

        {/* 3. Detection worked */}
        <Slide id="s3" label="The alarm rang fast">
          {(on) => (
            <div>
              <h2 className="deck-in max-w-[18ch] text-[clamp(44px,6vw,88px)] font-semibold leading-[0.98] tracking-[-0.045em]" style={i(0)}>
                The alarm rang fast.
              </h2>
              <div className="mt-14 grid gap-10 md:grid-cols-2">
                <div className="deck-in" style={i(1)}>
                  <p className="figure text-[clamp(72px,8vw,120px)]">{on ? <CountUp value={7} /> : 0}</p>
                  <p className="mt-3 max-w-[34ch] text-[18px] leading-7">deaths already reported by the Collector on the morning of 3 December.</p>
                  <p className="mt-2 text-[13px] text-muted">
                    <DataBadge simulated={false} className="mr-2" />
                    <Src href={SRC.sambad}>Sambad English</Src>
                  </p>
                </div>
                <div className="deck-in" style={i(2)}>
                  <p className="figure text-[clamp(72px,8vw,120px)]">{on ? <CountUp value={51} /> : 0}%</p>
                  <p className="mt-3 max-w-[34ch] text-[18px] leading-7">of Odisha&apos;s outbreaks reach the national reports on the day they begin (249 of 493, 2024 to 2026).</p>
                  <p className="mt-2 text-[13px] text-muted">
                    <DataBadge simulated={false} className="mr-2" />
                    <Src href={SRC.ncdc}>NCDC weekly outbreak reports</Src>
                  </p>
                </div>
              </div>
              <p className="deck-in mt-14 text-[clamp(22px,2.4vw,32px)] font-medium tracking-[-0.02em] text-muted" style={i(3)}>
                Detection was not the gap.
              </p>
            </div>
          )}
        </Slide>

        {/* 4. What came after */}
        <Slide id="s4" night label="What came after">
          {() => (
            <div>
              <h2 className="deck-in max-w-[20ch] text-[clamp(40px,5.4vw,80px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                What came after the alarm is where it failed.
              </h2>
              {/* A timeline that draws itself across the week. */}
              <div className="relative mt-16">
                <div className="deck-line absolute left-0 right-0 top-[7px] h-[2px] bg-line-strong" />
                <ol className="relative grid gap-10 md:grid-cols-3">
                  {[
                    { when: "Morning of 3 December", what: "The cause is still \"food poisoning or liquor\".", src: <Src href={SRC.sambad}>Sambad English</Src> },
                    { when: "Night of 4 to 5 December", what: "The antidote, fomepizole, is not in the state. It is brought in from outside, two days after the liquor was drunk.", src: <><Src href={SRC.otv}>OTV</Src>; <Src href={SRC.nie5}>New Indian Express</Src></> },
                    { when: "On the essential medicines list", what: "Fomepizole is not on India's National List of Essential Medicines 2022.", src: <Src href={SRC.nlem}>NLEM 2022</Src> },
                  ].map((step, k) => (
                    <li key={step.when} className="deck-in" style={i(k + 1)}>
                      <span className="block h-4 w-4 rounded-full border-[3px] border-accent bg-paper" aria-hidden />
                      <p className="mt-5 text-[15px] font-semibold text-accent-ink">{step.when}</p>
                      <p className="mt-2 max-w-[30ch] text-[clamp(20px,1.9vw,26px)] font-medium leading-[1.25] tracking-[-0.015em]">{step.what}</p>
                      <p className="mt-3 text-[13px] text-muted">
                        <DataBadge simulated={false} className="mr-2" />
                        {step.src}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="deck-in mt-16 max-w-[44ch] text-[18px] leading-7 text-muted" style={i(4)}>
                Odisha recorded 47 deaths from illicit liquor in the seven years from 2018 to 2024. Simulia killed 42 in about a week.{" "}
                <Src href={SRC.ncrb}>NCRB</Src>
              </p>
            </div>
          )}
        </Slide>

        {/* 5. Afterbell */}
        <Slide id="s5" label="How Afterbell works">
          {(on) => (
            <div>
              <h2 className="deck-in max-w-[22ch] text-[clamp(40px,5.4vw,80px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                Afterbell turns every report into one response.
              </h2>
              <div className="deck-in mt-10 text-ink" style={i(1)}>
                <Pipeline run={on} />
              </div>
            </div>
          )}
        </Slide>

        {/* 6. The replay */}
        <Slide id="s6" night label="The same week, with Afterbell">
          {() => (
            <div className="grid gap-14 lg:grid-cols-[1fr_1fr]">
              <div>
                <h2 className="deck-in max-w-[14ch] text-[clamp(40px,5vw,76px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                  The same morning, with Afterbell.
                </h2>
                <p className="deck-in mt-6 max-w-[40ch] text-[17px] leading-7 text-muted" style={i(1)}>
                  Three invented reports, placed at plausible times on 3 December, run through the real pipeline. The gap is on screen within minutes. We do not
                  claim the antidote would have arrived sooner, or that lives would have been saved.
                </p>
                <div className="deck-in mt-8" style={i(2)}>
                  <Link to="/replay" className="btn btn-accent !min-h-[48px] !rounded-[14px] !px-6 no-underline">
                    Play the replay
                  </Link>
                </div>
              </div>
              <ol className="relative border-l-2 border-line-strong pl-8">
                {[
                  ["06:10", "A health worker's voice note arrives. The methanol rule fires and one incident opens."],
                  ["06:10", "Readiness check: no antidote anywhere in the state. A task to request it from outside appears."],
                  ["06:16", "The Chief District Medical Officer and the Collector are notified."],
                  ["06:50", "The recall starts: everyone who drank, including people who feel well."],
                  ["07:30", "The public alert is drafted in English, Hindi and Odia, with its CAP file. Never sent."],
                ].map(([time, what], k) => (
                  <li key={`${time}${k}`} className="deck-in relative pb-7 last:pb-0" style={i(k + 2)}>
                    <span className="absolute -left-[41px] top-1.5 h-4 w-4 rounded-[4px] border-2 border-accent bg-[repeating-linear-gradient(135deg,#e8833a_0_1.5px,transparent_1.5px_3.5px)]" aria-hidden />
                    <p className="figure text-[30px] text-accent">{time}</p>
                    <p className="mt-1 max-w-[42ch] text-[17px] leading-6">{what}</p>
                  </li>
                ))}
                <li className="deck-in pt-5" style={i(8)}>
                  <DataBadge simulated /> <span className="ml-2 text-[13px] text-muted">The reports and actions are simulated. The real timeline sits beside them in the replay.</span>
                </li>
              </ol>
            </div>
          )}
        </Slide>

        {/* 7. Honest by design */}
        <Slide id="s7" label="Honest by design">
          {() => (
            <div>
              <h2 className="deck-in max-w-[18ch] text-[clamp(40px,5.4vw,80px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                Honest about what is real.
              </h2>
              <div className="mt-14 grid gap-x-12 gap-y-10 md:grid-cols-2">
                {[
                  ["Every figure is labelled.", "A filled dot means real and sourced. A hatched square means simulated. Nothing invented passes for fact."],
                  ["It cannot send an alert.", "Drafts carry the status Exercise in the official CAP format. Only authorised agencies can publish."],
                  ["No real personal data.", "Names and phone numbers are masked before anything is stored. Recall lists are synthetic."],
                  ["It runs without any API keys.", "Every outside service has a local fallback, and the screen says which mode is live."],
                ].map(([title, body], k) => (
                  <div key={title} className="deck-in" style={i(k + 1)}>
                    <p className="text-[clamp(22px,2.2vw,30px)] font-semibold tracking-[-0.025em]">{title}</p>
                    <p className="mt-2 max-w-[42ch] text-[17px] leading-7 text-muted">{body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Slide>

        {/* 8. The hub */}
        <Slide id="s8" night label="A hub, not another app">
          {(on) => (
            <div>
              <h2 className="deck-in max-w-[22ch] text-[clamp(40px,5.4vw,80px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                Others built one app for one hazard. Afterbell is the switchboard between them.
              </h2>
              <dl className="mt-16 grid grid-cols-2 gap-x-10 gap-y-12 lg:grid-cols-4">
                {[
                  { n: 521, label: "real outbreaks read from 142 national weekly reports", real: true },
                  { n: 41, label: "real public hospitals, from OpenStreetMap", real: true },
                  { n: 30, label: "districts scored for methanol, snakebite and outbreak readiness", real: false },
                  { n: 3, label: "languages for every drafted alert: English, Hindi, Odia", real: null },
                ].map((s, k) => (
                  <div key={s.label} className="deck-in flex flex-col-reverse" style={i(k + 1)}>
                    <dt className="mt-3 max-w-[24ch] text-[16px] leading-6 text-muted">
                      {s.label}
                      {s.real !== null && (
                        <span className="mt-2 block">
                          <DataBadge simulated={!s.real} />
                        </span>
                      )}
                    </dt>
                    <dd className="figure text-[clamp(64px,7vw,104px)]">{on ? <CountUp value={s.n} duration={1300} /> : 0}</dd>
                  </div>
                ))}
              </dl>
              <p className="deck-in mt-14 max-w-[60ch] text-[17px] leading-7 text-muted" style={i(5)}>
                An open intake API for partner apps, the live national alert feed, alerts drafted in the official CAP 1.2 format, and a replay of a real event.
              </p>
            </div>
          )}
        </Slide>

        {/* 9. Go to the tool */}
        <Slide id="s9" label="Open Afterbell" className="!justify-center">
          {() => (
            <div className="flex flex-col items-start">
              <h2 className="deck-in text-[clamp(56px,9vw,140px)] font-semibold leading-[0.92] tracking-[-0.055em]" style={i(0)}>
                See it work.
              </h2>
              <p className="deck-in mt-6 max-w-[46ch] text-[20px] leading-8 text-muted" style={i(1)}>
                No sign-in needed. Start with the map of open incidents, or play the Simulia replay.
              </p>
              <div className="deck-in mt-10 flex flex-wrap items-center gap-3" style={i(2)}>
                <Link to="/command" className="btn btn-accent !min-h-[60px] !rounded-[16px] !px-9 !text-[19px] no-underline">
                  Open Afterbell
                </Link>
                <Link to="/replay" className="btn btn-quiet !min-h-[60px] !rounded-[16px] !px-7 !text-[19px] no-underline">
                  Play the replay
                </Link>
                <a href={SRC.repo} target="_blank" rel="noopener noreferrer" className="btn btn-ghost !min-h-[60px] !px-5 !text-[17px] no-underline">
                  Code on GitHub
                </a>
              </div>
            </div>
          )}
        </Slide>
      </div>
      <span className="sr-only">{SLIDES} screens</span>
    </div>
  );
}
