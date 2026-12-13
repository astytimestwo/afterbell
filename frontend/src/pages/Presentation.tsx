// The front door: a scrolling presentation for the judges, one idea per screen, centred, that ends at the tool.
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

const i = (n: number) => ({ ["--i" as string]: n }) as CSSProperties;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Src({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline decoration-current/30 underline-offset-[3px] hover:decoration-current">
      {children}
    </a>
  );
}

function Source({ real = true, children }: { real?: boolean; children: ReactNode }) {
  return (
    <p className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[13px] text-muted">
      <DataBadge simulated={!real} />
      <span>{children}</span>
    </p>
  );
}

/** A full screen of the deck, everything centred. It marks itself `data-in` the first time most of it is on screen;
 *  its `.deck-in` children then rise into place in the order of their --i. */
function Slide({ id, night = false, label, children }: { id: string; night?: boolean; label: string; children: (on: boolean) => ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setOn(true), { threshold: 0.45 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={ref}
      id={id}
      aria-label={label}
      data-in={on}
      className={`deck-slide relative flex min-h-[100svh] snap-start flex-col items-center justify-center overflow-hidden px-6 py-24 text-center sm:px-12 ${night ? "night" : "bg-paper"}`}
    >
      <div className="mx-auto flex w-full max-w-[1160px] flex-col items-center">{children(on)}</div>
    </section>
  );
}

function Title({ children, n = 0, size = "lg" }: { children: ReactNode; n?: number; size?: "lg" | "xl" }) {
  return (
    <h2
      className={`deck-in mx-auto max-w-[18ch] font-semibold leading-[0.98] tracking-[-0.045em] ${size === "xl" ? "text-[clamp(56px,9vw,136px)]" : "text-[clamp(40px,5.6vw,84px)]"}`}
      style={i(n)}
    >
      {children}
    </h2>
  );
}

/** The mark, ringing like a struck bell: three rings go out from the dot, twice, then it is still. */
function RingingMark() {
  return (
    <div className="relative grid h-28 w-28 place-items-center" aria-hidden>
      {[0, 1, 2].map((k) => (
        <span key={k} className="deck-ring absolute inset-0 rounded-full border-2 border-accent" style={{ animationDelay: `${250 + k * 420}ms` }} />
      ))}
      <svg viewBox="0 0 32 32" width="112" height="112" className="relative">
        <circle cx="16" cy="16" r="3.4" fill="#e8833a" />
        <path d="M9.2 9.2a9.6 9.6 0 0 0 0 13.6M22.8 9.2a9.6 9.6 0 0 1 0 13.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** The wordmark spelt in, letter by letter, each rising out of a clipped line. */
function SpeltWord({ word }: { word: string }) {
  return (
    <span className="inline-flex overflow-hidden pb-[0.08em]" aria-label={word} role="img">
      {word.split("").map((ch, k) => (
        <span key={k} className="deck-letter inline-block" style={i(k)} aria-hidden>
          {ch}
        </span>
      ))}
    </span>
  );
}

/** Reports flowing into one incident, and what comes out of it. It loops only while on screen. */
function Pipeline({ run }: { run: boolean }) {
  const inputs = ["Health worker voice note", "Ambulance log", "Hospital report", "Hostel daily count", "Partner app, over the API"];
  const outputs = ["Readiness check", "Tasks with deadlines", "Recall list", "Alert in 3 languages + CAP"];
  const inY = inputs.map((_, k) => 60 + k * 95);
  const outY = outputs.map((_, k) => 85 + k * 110);
  const cx = 500;
  const cy = 250;
  const inPath = (y: number) => `M 300 ${y} C 390 ${y}, 390 ${cy}, ${cx - 85} ${cy}`;
  const outPath = (y: number) => `M ${cx + 85} ${cy} C 610 ${cy}, 610 ${y}, 700 ${y}`;
  return (
    <svg viewBox="0 0 1000 500" className="h-auto w-full" role="img" aria-label="Five kinds of report flow into one incident, which produces a readiness check, tasks, a recall list and a drafted alert">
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
          <circle key={`di${y}`} r="5" fill="#e8833a">
            <animateMotion dur="2.6s" begin={`${k * 0.45}s`} repeatCount="indefinite" path={inPath(y)} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1" />
          </circle>
        ))}
      {run &&
        outY.map((y, k) => (
          <circle key={`do${y}`} r="5" fill="currentColor">
            <animateMotion dur="2.6s" begin={`${1.3 + k * 0.45}s`} repeatCount="indefinite" path={outPath(y)} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1" />
          </circle>
        ))}
      {inputs.map((label, k) => (
        <text key={label} x="288" y={inY[k] + 6} textAnchor="end" className="fill-current text-[19px] font-medium" opacity="0.85">
          {label}
        </text>
      ))}
      {outputs.map((label, k) => (
        <text key={label} x="712" y={outY[k] + 6} className="fill-current text-[19px] font-medium" opacity="0.85">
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

/** The simulated morning, played by itself: a running clock and one line per step. */
const MORNING: [string, string][] = [
  ["06:10", "A health worker's voice note arrives. The methanol rule fires and one incident opens."],
  ["06:10", "Readiness check: no antidote anywhere in the state. A task to request it from outside appears."],
  ["06:16", "The Chief District Medical Officer and the Collector are notified."],
  ["06:50", "The recall starts: everyone who drank, including people who feel well."],
  ["07:30", "The public alert is drafted in English, Hindi and Odia, with its CAP file. Never sent."],
];

function Morning({ run }: { run: boolean }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (reduced()) {
      setStep(MORNING.length - 1);
      return;
    }
    const timer = window.setInterval(() => setStep((s) => (s + 1) % MORNING.length), 2600);
    return () => window.clearInterval(timer);
  }, [run]);
  const [time, text] = MORNING[step];
  return (
    <div className="mt-10 flex w-full flex-col items-center">
      <p key={`t${step}`} className="figure caption-in text-[clamp(88px,12vw,168px)] text-accent" aria-live="polite">
        {time}
      </p>
      <p key={`c${step}`} className="caption-in mt-6 min-h-[3em] max-w-[34ch] text-[clamp(22px,2.4vw,32px)] font-medium leading-[1.25] tracking-[-0.02em]" style={{ animationDelay: "90ms" }}>
        {text}
      </p>
      <div className="mt-10 flex items-center gap-3" role="group" aria-label="Steps of the morning">
        {MORNING.map(([t], k) => (
          <button
            key={k}
            onClick={() => setStep(k)}
            aria-label={`Step ${k + 1}, ${t}`}
            aria-current={k === step ? "step" : undefined}
            className={`h-2.5 rounded-full transition-all duration-500 ${k === step ? "w-10 bg-accent" : k < step ? "w-2.5 bg-ink" : "w-2.5 bg-line-strong"}`}
          />
        ))}
      </div>
    </div>
  );
}

/** The gap on one ruler: Wednesday evening to Saturday morning, drawn to scale. */
function GapRuler() {
  // Hours from 18:00 IST on Wednesday 2 December to 06:00 IST on Saturday 5 December: 60 hours.
  const at = (hours: number) => `${(hours / 60) * 100}%`;
  const days = [
    { label: "Thu 3 Dec", h: 6 },
    { label: "Fri 4 Dec", h: 30 },
    { label: "Sat 5 Dec", h: 54 },
  ];
  const visible = 12.2; // 06:10 on Thursday
  const arrived = 53.5; // about 23:30 on Friday, "the night of 4 to 5 December"
  return (
    <div className="relative mx-auto mt-20 w-full max-w-[1000px] px-2" aria-hidden>
      <div className="relative h-[2px] w-full bg-line-strong">
        <div className="deck-span absolute top-[-3px] h-2 rounded-full bg-accent" style={{ left: at(visible), width: `calc(${at(arrived)} - ${at(visible)})` }} />
        {days.map((d) => (
          <span key={d.label} className="absolute top-0 h-3 w-px -translate-y-1/2 bg-line-strong" style={{ left: at(d.h) }}>
            <span className="absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap text-[13px] text-faint">{d.label}</span>
          </span>
        ))}
        <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink" style={{ left: at(2) }} />
        <span className="absolute bottom-6 w-[200px] -translate-x-[12%] text-left text-[15px] leading-5 text-muted" style={{ left: at(2) }}>
          The liquor is drunk, Wednesday evening
        </span>
        <span className="deck-pin absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-[5px] border-2 border-accent bg-[repeating-linear-gradient(135deg,#e8833a_0_1.5px,transparent_1.5px_3.5px)]" style={{ left: at(visible) }} />
        <span className="deck-pin absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-ink bg-paper" style={{ left: at(arrived), animationDelay: "1.5s" }} />
      </div>
      <div className="relative mt-14 h-28 text-[15px] leading-5">
        <p className="absolute w-[220px] -translate-x-1/2 font-medium" style={{ left: at(visible) }}>
          Afterbell shows the antidote gap: Thursday, 06:10
        </p>
        <p className="absolute w-[230px] -translate-x-[85%] text-right font-medium" style={{ left: at(arrived) }}>
          The antidote reaches Odisha: the night of Friday
        </p>
      </div>
    </div>
  );
}

export default function Presentation() {
  const deck = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);
  // Bumped by the wordmark: the deck is drawn afresh at its first screen, so every animation plays again.
  const [run, setRun] = useState(0);

  useEffect(() => {
    const node = deck.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    setProgress(0);
    const onScroll = () => setProgress(node.scrollTop / Math.max(1, node.scrollHeight - node.clientHeight));
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, [run]);

  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });

  return (
    <div className="relative">
      <div className="fixed inset-x-0 top-0 z-50 h-[3px]" aria-hidden>
        <div className="h-full origin-left bg-accent transition-transform duration-150" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <header className="pointer-events-none fixed inset-x-0 top-0 z-40 flex items-center justify-between px-6 py-5 sm:px-12">
        <button
          onClick={() => setRun((r) => r + 1)}
          className="pointer-events-auto rounded-full bg-paper/90 px-3.5 py-1 text-[19px] font-semibold tracking-[-0.04em] text-[#14213d] shadow-[0_6px_24px_rgb(20_33_61/0.14)] backdrop-blur transition-transform hover:scale-[1.03] active:scale-[0.98]"
          aria-label="afterbell: start the presentation again"
          title="Start again"
        >
          afterbell
        </button>
        <Link to="/command" className="pointer-events-auto btn btn-sm btn-quiet no-underline shadow-[0_6px_24px_rgb(20_33_61/0.18)]">
          Open the tool
        </Link>
      </header>
      <footer className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center">
        <p className="rounded-full bg-paper/85 px-3 py-1 text-[12px] font-medium text-muted backdrop-blur" role="note">
          Prototype, not an official alert system
        </p>
      </footer>

      <main key={run} ref={deck} tabIndex={-1} className="deck h-[100svh] snap-y snap-mandatory overflow-y-auto overscroll-contain scroll-smooth outline-none">
        {/* 1. Hero */}
        <Slide id="s1" night label="Afterbell">
          {() => (
            <>
              <div className="deck-in text-ink" style={i(0)}>
                <RingingMark />
              </div>
              <h1 className="mt-6 text-[clamp(84px,15vw,220px)] font-semibold leading-[0.9] tracking-[-0.065em]">
                <SpeltWord word="afterbell" />
              </h1>
              <p className="deck-in mt-8 max-w-[22ch] text-[clamp(26px,3.2vw,44px)] font-medium leading-[1.12] tracking-[-0.025em]" style={i(6)}>
                The response hub for the hours after the alarm.
              </p>
              <p className="deck-in mt-6 max-w-[54ch] text-[18px] leading-7 text-muted" style={i(7)}>
                Sudden health emergencies in Odisha: poisoned liquor, hostel outbreaks, snakebite. Many reports in, one incident, the gaps on screen, the
                official alert drafted.
              </p>
              <div className="deck-in mt-10 flex flex-wrap items-center justify-center gap-3" style={i(8)}>
                <Link to="/command" className="btn btn-accent !min-h-[54px] !rounded-[16px] !px-8 !text-[17px] no-underline">
                  Open the tool
                </Link>
                <button className="btn btn-quiet !min-h-[54px] !rounded-[16px] !px-6 !text-[17px]" onClick={() => go("s2")}>
                  <ChevronDown size={18} aria-hidden /> Watch the story
                </button>
              </div>
            </>
          )}
        </Slide>

        {/* 2. The night */}
        <Slide id="s2" label="Simulia, December 2026">
          {(on) => (
            <>
              <p className="deck-in text-[20px] font-medium text-muted" style={i(0)}>
                2 December 2026. Simulia, Balasore district.
              </p>
              <Title n={1}>Country liquor laced with methanol.</Title>
              <div className="mt-14 grid w-full max-w-[860px] gap-10 sm:grid-cols-2">
                <div className="deck-in" style={i(2)}>
                  <p className="figure text-[clamp(110px,14vw,200px)] text-critical">{on ? <CountUp value={42} duration={1600} /> : 0}</p>
                  <p className="mt-2 text-[19px]">dead by 9 December</p>
                  <Source>
                    <Src href={SRC.ht}>Hindustan Times</Src>
                  </Source>
                </div>
                <div className="deck-in" style={i(3)}>
                  <p className="figure text-[clamp(110px,14vw,200px)]">{on ? <CountUp value={350} duration={1800} /> : 0}</p>
                  <p className="mt-2 text-[19px]">admitted to hospital, about</p>
                  <Source>
                    <Src href={SRC.hindu}>The Hindu</Src>
                  </Source>
                </div>
              </div>
            </>
          )}
        </Slide>

        {/* 3. Detection worked */}
        <Slide id="s3" label="The alarm rang fast">
          {(on) => (
            <>
              <Title>The alarm rang fast.</Title>
              <div className="mt-14 grid w-full max-w-[900px] gap-12 sm:grid-cols-2">
                <div className="deck-in" style={i(1)}>
                  <p className="figure text-[clamp(84px,10vw,140px)]">{on ? <CountUp value={7} /> : 0}</p>
                  <p className="mx-auto mt-3 max-w-[30ch] text-[18px] leading-7">deaths already reported by the Collector on the morning of 3 December.</p>
                  <Source>
                    <Src href={SRC.sambad}>Sambad English</Src>
                  </Source>
                </div>
                <div className="deck-in" style={i(2)}>
                  <p className="figure text-[clamp(84px,10vw,140px)]">{on ? <CountUp value={51} /> : 0}%</p>
                  <p className="mx-auto mt-3 max-w-[30ch] text-[18px] leading-7">of Odisha&apos;s outbreaks reach the national reports on the day they begin.</p>
                  <Source>
                    <Src href={SRC.ncdc}>NCDC weekly reports, 2024 to 2026</Src>
                  </Source>
                </div>
              </div>
              <p className="deck-in mt-16 text-[clamp(26px,3vw,40px)] font-semibold tracking-[-0.03em] text-accent-ink" style={i(3)}>
                Detection was not the gap.
              </p>
            </>
          )}
        </Slide>

        {/* 4. What came after */}
        <Slide id="s4" night label="What came after">
          {() => (
            <>
              <Title>What came after the alarm is where it failed.</Title>
              <div className="relative mt-16 w-full">
                <div className="deck-line absolute left-[16%] right-[16%] top-[7px] h-[2px] bg-line-strong" />
                <ol className="relative grid gap-12 md:grid-cols-3">
                  {[
                    { when: "Morning of 3 December", what: "The cause is still \"food poisoning or liquor\".", src: <Src href={SRC.sambad}>Sambad English</Src> },
                    {
                      when: "Night of 4 to 5 December",
                      what: "The antidote is not in the state. It is brought in from outside, two days after the liquor was drunk.",
                      src: (
                        <>
                          <Src href={SRC.otv}>OTV</Src>; <Src href={SRC.nie5}>New Indian Express</Src>
                        </>
                      ),
                    },
                    { when: "On the national list", what: "Fomepizole, the antidote, is not on India's National List of Essential Medicines.", src: <Src href={SRC.nlem}>NLEM 2022</Src> },
                  ].map((step, k) => (
                    <li key={step.when} className="deck-in flex flex-col items-center" style={i(k + 1)}>
                      <span className="block h-4 w-4 rounded-full border-[3px] border-accent bg-paper" aria-hidden />
                      <p className="mt-5 text-[15px] font-semibold text-accent-ink">{step.when}</p>
                      <p className="mt-2 max-w-[26ch] text-[clamp(20px,1.9vw,26px)] font-medium leading-[1.25] tracking-[-0.015em]">{step.what}</p>
                      <Source>{step.src}</Source>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="deck-in mx-auto mt-16 max-w-[48ch] text-[18px] leading-7 text-muted" style={i(4)}>
                Odisha recorded 47 deaths from illicit liquor in the seven years from 2018 to 2024. Simulia killed 42 in about a week.{" "}
                <Src href={SRC.ncrb}>NCRB</Src>
              </p>
            </>
          )}
        </Slide>

        {/* 5. Afterbell */}
        <Slide id="s5" label="How Afterbell works">
          {(on) => (
            <>
              <Title>Afterbell turns every report into one response.</Title>
              <div className="deck-in mt-10 w-full text-ink" style={i(1)}>
                <Pipeline run={on} />
              </div>
            </>
          )}
        </Slide>

        {/* 6. The same morning, played */}
        <Slide id="s6" night label="The same morning, with Afterbell">
          {(on) => (
            <>
              <p className="deck-in flex items-center gap-2 text-[15px] text-muted" style={i(0)}>
                <DataBadge simulated /> Three invented reports, run through the real pipeline
              </p>
              <Title n={1}>The same morning, with Afterbell.</Title>
              <Morning run={on} />
            </>
          )}
        </Slide>

        {/* 7. The gap, to scale */}
        <Slide id="s7" label="The gap">
          {() => (
            <>
              <Title>On screen at 06:10. Filled two days later.</Title>
              <p className="deck-in mx-auto mt-6 max-w-[52ch] text-[18px] leading-7 text-muted" style={i(1)}>
                Drawn to scale. Afterbell does not bring the antidote, and we do not claim it would have arrived sooner. It puts the gap on screen at the
                start.
              </p>
              <div className="deck-in w-full" style={i(2)}>
                <GapRuler />
              </div>
              <div className="deck-in mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] text-muted" style={i(3)}>
                <span className="flex items-center gap-2">
                  <DataBadge simulated /> Afterbell&apos;s 06:10, from the replay
                </span>
                <span className="flex items-center gap-2">
                  <DataBadge simulated={false} />
                  <span>
                    The antidote&apos;s arrival: <Src href={SRC.otv}>OTV</Src>; <Src href={SRC.nie5}>New Indian Express</Src>
                  </span>
                </span>
              </div>
            </>
          )}
        </Slide>

        {/* 8. Honest by design */}
        <Slide id="s8" night label="Honest by design">
          {() => (
            <>
              <Title>Honest about what is real.</Title>
              <div className="mt-16 grid w-full max-w-[1000px] gap-x-14 gap-y-12 sm:grid-cols-2">
                {[
                  ["Every figure is labelled.", "A filled dot means real and sourced. A hatched square means simulated. Nothing invented passes for fact."],
                  ["It cannot send an alert.", "Drafts carry the status Exercise in the official CAP format. Only authorised agencies can publish."],
                  ["No real personal data.", "Names and phone numbers are masked before anything is stored. Recall lists are synthetic."],
                  ["It runs without any API keys.", "Every outside service has a local fallback, and the screen says which mode is live."],
                ].map(([title, body], k) => (
                  <div key={title} className="deck-in" style={i(k + 1)}>
                    <p className="text-[clamp(22px,2.2vw,30px)] font-semibold tracking-[-0.025em]">{title}</p>
                    <p className="mx-auto mt-2 max-w-[40ch] text-[17px] leading-7 text-muted">{body}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </Slide>

        {/* 9. Any hazard */}
        <Slide id="s9" label="Any emergency where something has to reach people fast">
          {() => (
            <>
              <h2 className="deck-in mx-auto max-w-[22ch] text-[clamp(36px,4.6vw,68px)] font-semibold leading-[1] tracking-[-0.045em]" style={i(0)}>
                Any emergency where something has to reach people fast.
              </h2>
              <p className="deck-in mx-auto mt-5 max-w-[54ch] text-[18px] leading-7 text-muted" style={i(1)}>
                Not a methanol app. To Afterbell a hazard is data: what must reach people, how much a district needs, and who does what. The engine is the
                same.
              </p>
              <ul className="mx-auto mt-10 w-full max-w-[940px] space-y-3.5 text-left">
                {[
                  { hazard: "Methanol poisoning", need: "Antidote (fomepizole) and dialysis", live: true },
                  { hazard: "Snakebite", need: "Anti-venom and ventilator beds", live: true },
                  { hazard: "Outbreak in a hostel", need: "ICU beds and a recall of the exposed", live: true },
                  { hazard: "Building fire", need: "Fire tenders and burn-unit beds", live: false },
                  { hazard: "Highway crash", need: "Ambulances and trauma beds", live: false },
                ].map((row, k) => (
                  <li key={row.hazard} className="deck-in grid grid-cols-[minmax(0,1fr)_64px_minmax(0,1.25fr)_170px] items-center gap-5" style={i(k + 2)}>
                    <span className={`text-[clamp(18px,1.8vw,24px)] font-semibold tracking-[-0.02em] ${row.live ? "text-ink" : "text-muted"}`}>{row.hazard}</span>
                    <span className="relative h-[2px]" aria-hidden>
                      <span className={`deck-line absolute inset-0 ${row.live ? "bg-accent" : "border-t-2 border-dashed border-line-strong"}`} style={{ transitionDelay: `${400 + k * 140}ms` }} />
                    </span>
                    <span className={`text-[clamp(16px,1.5vw,20px)] font-medium tracking-[-0.01em] ${row.live ? "text-ink" : "text-muted"}`}>{row.need}</span>
                    <span className={`chip justify-self-end whitespace-nowrap ${row.live ? "bg-ok-soft text-ok" : "bg-raised text-muted"}`}>
                      {row.live ? "Running in Afterbell" : "Not built: new data only"}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="deck-in mx-auto mt-12 max-w-[46ch] text-[clamp(20px,2.1vw,28px)] font-semibold leading-[1.25] tracking-[-0.025em]" style={i(8)}>
                Others built one app for one hazard. Afterbell is the switchboard between them.
              </p>
            </>
          )}
        </Slide>

        {/* 10. Go to the tool */}
        <Slide id="s10" night label="Open Afterbell">
          {() => (
            <>
              <div className="deck-in text-ink" style={i(0)}>
                <RingingMark />
              </div>
              <Title n={1} size="xl">
                See it work.
              </Title>
              <p className="deck-in mx-auto mt-6 max-w-[40ch] text-[20px] leading-8 text-muted" style={i(2)}>
                No sign-in needed. Start with the map of open incidents, or play the Simulia replay.
              </p>
              <div className="deck-in mt-10 flex flex-wrap items-center justify-center gap-3" style={i(3)}>
                <Link to="/command" className="btn btn-accent !min-h-[60px] !rounded-[18px] !px-10 !text-[19px] no-underline">
                  Open Afterbell
                </Link>
                <Link to="/replay" className="btn btn-quiet !min-h-[60px] !rounded-[18px] !px-7 !text-[19px] no-underline">
                  Play the replay
                </Link>
                <a href={SRC.repo} target="_blank" rel="noopener noreferrer" className="btn btn-ghost !min-h-[60px] !px-5 !text-[17px] no-underline">
                  Code on GitHub
                </a>
              </div>
            </>
          )}
        </Slide>
      </main>
    </div>
  );
}
