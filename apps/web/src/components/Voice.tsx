import { Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
type Speech = {
  start(): void;
  abort(): void;
  onresult: (e: {
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onend: () => void;
  onerror: (e: { error: string }) => void;
};
export default function Voice({ add }: { add: (s: string) => void }) {
  const recording = useRef<Speech | null>(null);
  const [live, setLive] = useState(false);
  useEffect(() => () => recording.current?.abort(), []);
  function listen() {
    if (recording.current) {
      recording.current.abort();
      return;
    }
    const w = window as unknown as Record<string, new () => Speech>;
    const Speech = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Speech)
      return alert(
        "Voice input requires a browser with speech recognition. Try Chrome over HTTPS.",
      );
    if (
      !confirm(
        "Use your microphone for one sticky note? Your browser may send audio to its speech service.",
      )
    )
      return;
    const mic = new Speech();
    mic.onresult = (e) => {
      const text = e.results[0][0].transcript.trim();
      if (text) add(text);
    };
    mic.onerror = (e) => {
      if (e.error !== "aborted") alert("Speech input: " + e.error);
    };
    mic.onend = () => {
      recording.current = null;
      setLive(false);
    };
    mic.start();
    recording.current = mic;
    setLive(true);
  }
  return (
    <button
      title={live ? "Stop listening" : "Voice to sticky note"}
      aria-label="Voice to sticky note"
      aria-pressed={live}
      onClick={listen}
    >
      {live ? <MicOff /> : <Mic />}
    </button>
  );
}
