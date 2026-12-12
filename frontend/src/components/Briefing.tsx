import { Volume2 } from "lucide-react";
import { useState } from "react";
import { useApi } from "../lib/api";
import { DataBadge, ModeChip } from "./Badges";
import { Panel } from "./Panel";

type BriefingData = {
  language: "en" | "hi";
  language_name: string;
  text: string;
  generated_label: string;
  built_from: string;
  translation_note: string | null;
  voice: { provider: string; enabled: boolean; note: string };
};

/** The briefing for officials: text built from database values, spoken through Gnani when a key is set. */
export function BriefingPanel() {
  const [lang, setLang] = useState<"en" | "hi">("en");
  const { data, error, loading } = useApi<BriefingData>(`/briefing?lang=${lang}`, 60000);
  const [playing, setPlaying] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const play = async () => {
    setPlaying(true);
    setAudioError(null);
    try {
      const response = await fetch(`/api/v1/briefing/audio?lang=${lang}`);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail ?? "The briefing audio could not be loaded.");
      }
      const url = URL.createObjectURL(await response.blob());
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPlaying(false);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setPlaying(false);
        setAudioError("The browser could not play the audio.");
      };
      await audio.play();
    } catch (err) {
      setPlaying(false);
      setAudioError(err instanceof Error ? err.message : "The briefing audio could not be loaded.");
    }
  };

  return (
    <Panel
      title="Briefing"
      aside={
        <>
          <DataBadge simulated />
          {data && <ModeChip tone={data.voice.enabled ? "live" : "plain"}>{data.voice.enabled ? "Voice through Gnani" : "Voice is off"}</ModeChip>}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Briefing language">
        {(["en", "hi"] as const).map((code) => (
          <button
            key={code}
            onClick={() => setLang(code)}
            aria-pressed={lang === code}
            className={`rounded border px-2.5 py-1 text-[13px] font-medium ${lang === code ? "border-navy bg-navy text-white" : "border-line-strong bg-card text-navy hover:border-navy-500"}`}
          >
            {code === "en" ? "English" : "Hindi"}
          </button>
        ))}
        {data?.voice.enabled && (
          <button className="btn btn-quiet !py-1 !text-xs" onClick={() => void play()} disabled={playing}>
            <Volume2 size={14} aria-hidden /> {playing ? "Playing" : "Play the briefing"}
          </button>
        )}
      </div>
      {loading && !data && <p className="mt-3 text-sm text-muted">Loading the briefing…</p>}
      {error && !data && <p className="mt-3 text-sm text-muted">The briefing is not available right now.</p>}
      {data && (
        <>
          <p lang={data.language} className="mt-3 text-sm leading-relaxed text-ink">
            {data.text}
          </p>
          <p className="mt-2.5 text-xs leading-snug text-muted">
            {data.built_from} {data.translation_note ?? ""} {data.voice.note}
          </p>
        </>
      )}
      {audioError && (
        <p className="mt-2 text-xs font-medium text-critical" role="alert">
          {audioError}
        </p>
      )}
    </Panel>
  );
}
