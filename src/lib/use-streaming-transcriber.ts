"use client";

/**
 * useStreamingTranscriber — capture mic + computer/system audio and stream it
 * live to Deepgram's WebSocket for unbounded-length, speaker-labeled transcription.
 *
 * Why streaming (vs. uploading a finished recording): a serverless upload caps
 * out around a few minutes of audio. Streaming the browser straight to Deepgram
 * bypasses our own backend entirely, so a recording can run for hours, and we
 * get a live "listening" transcript as a bonus.
 *
 * Pipeline:
 *   mic (getUserMedia) ─┐
 *                        ├─► GainNode mix ─► AudioWorklet (Float32→Int16 PCM)
 *   system (getDisplayMedia, optional) ─┘                     │
 *                                                  binary frames over wss://
 *                                          api.deepgram.com/v1/listen?diarize=true
 *
 * Auth: the browser can't hold the secret API key, so we fetch a 30s grant token
 * from /api/notes/deepgram-token and pass it via the ['bearer', jwt] subprotocol.
 *
 * Final transcript: Deepgram returns word-level results with a `speaker` index;
 * we keep the finalized words and group consecutive same-speaker runs into
 * `**Speaker N:** …` turns when recording stops.
 */

import { useCallback, useRef, useState } from "react";

export type TranscriberState = "idle" | "connecting" | "recording" | "finalizing" | "error";

export interface StartResult {
  started: boolean;
  systemAudio: boolean;
}

export interface TranscriptResult {
  transcript: string;
  speakers: number;
}

export interface UseStreamingTranscriber {
  state: TranscriberState;
  elapsedSec: number;
  liveText: string;
  error: string | null;
  start: () => Promise<StartResult>;
  stop: () => Promise<TranscriptResult | null>;
  cancel: () => void;
}

interface DGWord {
  word: string;
  punctuated_word?: string;
  speaker?: number;
}

// AudioWorklet processor: accumulate Float32 frames, convert to 16-bit PCM, and
// post fixed-size chunks back to the main thread (transferring the buffer).
const WORKLET_SRC = `
class PCMProcessor extends AudioWorkletProcessor {
  constructor() { super(); this._acc = new Float32Array(2048); this._n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this._acc[this._n++] = ch[i];
        if (this._n === this._acc.length) {
          const i16 = new Int16Array(this._n);
          for (let j = 0; j < this._n; j++) {
            const s = Math.max(-1, Math.min(1, this._acc[j]));
            i16[j] = s < 0 ? s * 0x8000 : s * 0x7fff;
          }
          this.port.postMessage(i16, [i16.buffer]);
          this._n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm-processor', PCMProcessor);
`;

function buildTranscript(words: DGWord[]): TranscriptResult {
  const turns: { speaker: number; toks: string[] }[] = [];
  const speakers = new Set<number>();
  let cur: { speaker: number; toks: string[] } | null = null;
  for (const w of words) {
    const tok = w.punctuated_word || w.word;
    if (!tok) continue;
    const sp = typeof w.speaker === "number" ? w.speaker : 0;
    speakers.add(sp);
    if (!cur || cur.speaker !== sp) { cur = { speaker: sp, toks: [] }; turns.push(cur); }
    cur.toks.push(tok);
  }
  const transcript = turns
    .map((t) => `**Speaker ${t.speaker + 1}:** ${t.toks.join(" ")}`)
    .join("\n\n");
  return { transcript, speakers: speakers.size };
}

export function useStreamingTranscriber(): UseStreamingTranscriber {
  const [state, setState] = useState<TranscriberState>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveText, setLiveText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wordsRef = useRef<DGWord[]>([]);
  const finalizeRef = useRef<((r: TranscriptResult) => void) | null>(null);

  const teardownAudio = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    streamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streamsRef.current = [];
    if (ctxRef.current) { ctxRef.current.close().catch(() => {}); ctxRef.current = null; }
  }, []);

  const start = useCallback(async (): Promise<StartResult> => {
    setError(null);
    setElapsedSec(0);
    setLiveText("");
    setState("connecting");
    wordsRef.current = [];
    streamsRef.current = [];

    // 0. Audio capture only works in a secure context (HTTPS or localhost).
    //    Over a plain-http LAN IP, getUserMedia is undefined / rejects instantly.
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState("error");
      setError(
        typeof window !== "undefined" && window.isSecureContext === false
          ? "Recording needs a secure connection — open Galaxia over https:// or http://localhost (not a http://192.168.x.x address)."
          : "This browser doesn't support audio capture.",
      );
      return { started: false, systemAudio: false };
    }

    // 1. Mic — required. Surface *why* it failed so a silent auto-deny is
    //    actionable (blocked permission vs. OS privacy vs. no device).
    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      setState("error");
      setError(
        name === "NotFoundError" || name === "DevicesNotFoundError"
          ? "No microphone found. Connect/enable a mic and try again."
          : name === "NotReadableError" || name === "TrackStartError"
            ? "Your microphone is in use by another app. Close it and try again."
            : // NotAllowedError / SecurityError — blocked by the browser or the OS.
              "Microphone access is blocked. Click the mic/camera icon at the left of the address bar → Allow, and check Windows: Settings → Privacy & security → Microphone → let desktop apps access your microphone. Then reload.",
      );
      return { started: false, systemAudio: false };
    }
    streamsRef.current.push(micStream);

    // 2. Computer/system audio — optional ("Share audio" in the picker).
    let systemAudio = false;
    let displayStream: MediaStream | null = null;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (displayStream.getAudioTracks().length > 0) {
        systemAudio = true;
        streamsRef.current.push(displayStream);
      } else {
        displayStream.getTracks().forEach((t) => t.stop());
        displayStream = null;
      }
    } catch {
      displayStream = null;
    }

    // 3. Short-lived Deepgram token (secret key stays server-side).
    let token: string;
    try {
      const res = await fetch("/api/notes/deepgram-token", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token) throw new Error(data?.error || `Token request failed (${res.status})`);
      token = data.token;
    } catch (e) {
      teardownAudio();
      setState("error");
      setError(e instanceof Error ? e.message : "Couldn't get a transcription token.");
      return { started: false, systemAudio };
    }

    // 4. Audio graph: mix → PCM worklet.
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    try {
      const blob = new Blob([WORKLET_SRC], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
    } catch {
      teardownAudio();
      setState("error");
      setError("Audio capture isn't supported in this browser.");
      return { started: false, systemAudio };
    }

    const mix = ctx.createGain();
    ctx.createMediaStreamSource(micStream).connect(mix);
    if (displayStream) ctx.createMediaStreamSource(displayStream).connect(mix);

    const pcmNode = new AudioWorkletNode(ctx, "pcm-processor");
    mix.connect(pcmNode);
    // Keep the graph "pulling" without audible playback (gain 0).
    const sink = ctx.createGain();
    sink.gain.value = 0;
    pcmNode.connect(sink);
    sink.connect(ctx.destination);

    // 5. Open the Deepgram WebSocket.
    const params = new URLSearchParams({
      model: "nova-3",
      diarize: "true",
      punctuate: "true",
      smart_format: "true",
      interim_results: "true",
      encoding: "linear16",
      sample_rate: String(Math.round(ctx.sampleRate)),
      channels: "1",
    });
    // A JWT grant token authenticates with the "bearer" scheme (a raw API key
    // would use "token"); the browser passes it via Sec-WebSocket-Protocol.
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, ["bearer", token]);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    pcmNode.port.onmessage = (e: MessageEvent) => {
      const buf = (e.data as Int16Array).buffer;
      if (ws.readyState === WebSocket.OPEN) ws.send(buf);
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(ev.data as string); } catch { return; }
      if (msg.type !== "Results") return;
      const channel = msg.channel as { alternatives?: { transcript?: string; words?: DGWord[] }[] } | undefined;
      const alt = channel?.alternatives?.[0];
      if (!alt) return;
      if (alt.transcript) setLiveText(alt.transcript);
      if (msg.is_final && Array.isArray(alt.words) && alt.words.length > 0) {
        wordsRef.current.push(...alt.words);
      }
    };

    ws.onclose = () => {
      const result = buildTranscript(wordsRef.current);
      teardownAudio();
      if (finalizeRef.current) { finalizeRef.current(result); finalizeRef.current = null; }
    };

    // Wait for the socket to open (or fail) before reporting success.
    const opened = await new Promise<boolean>((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
    });

    if (!opened) {
      teardownAudio();
      setState("error");
      setError("Couldn't connect to the transcription service.");
      return { started: false, systemAudio };
    }

    // Surface mid-stream socket errors after a successful open.
    ws.onerror = () => { setError("Transcription connection error."); };

    setState("recording");
    timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return { started: true, systemAudio };
  }, [teardownAudio]);

  const stop = useCallback((): Promise<TranscriptResult | null> => {
    const ws = wsRef.current;
    if (!ws) return Promise.resolve(null);
    setState("finalizing");
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    return new Promise<TranscriptResult | null>((resolve) => {
      finalizeRef.current = (r) => { setState("idle"); setLiveText(""); resolve(r); };
      // Ask Deepgram to flush any buffered audio, then it closes the socket.
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "CloseStream" }));
      } catch { /* ignore */ }
      // Safety net if onclose never fires.
      setTimeout(() => {
        if (finalizeRef.current) {
          const r = buildTranscript(wordsRef.current);
          teardownAudio();
          try { ws.close(); } catch { /* ignore */ }
          setState("idle"); setLiveText("");
          finalizeRef.current = null;
          resolve(r);
        }
      }, 5000);
    });
  }, [teardownAudio]);

  const cancel = useCallback(() => {
    finalizeRef.current = null;
    const ws = wsRef.current;
    if (ws) { try { ws.onclose = null; ws.close(); } catch { /* ignore */ } }
    wsRef.current = null;
    teardownAudio();
    wordsRef.current = [];
    setState("idle");
    setElapsedSec(0);
    setLiveText("");
  }, [teardownAudio]);

  return { state, elapsedSec, liveText, error, start, stop, cancel };
}
