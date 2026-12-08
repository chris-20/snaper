import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Inhalt einer Nachricht ohne Text, so wie ihn die Seite selbst geladen hat (kein Bildschirmfoto). */
export interface MediaBlob {
  kind: "image" | "video" | "audio";
  /** MIME-Typ laut Seite, z. B. image/jpeg. */
  type: string;
  data: Buffer;
}

/** Bild für Claude (base64). */
export interface ImageInput {
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  data: string;
}

/** Was aus einem Medium für die Antwort herauskommt. */
export interface MediaResult {
  images: ImageInput[];
  /** Gesprochenes (Sprachnachricht oder Ton eines Videos), falls erkannt. */
  transcript?: string;
}

export const WHISPER_MODEL = process.env.SNAPER_WHISPER_MODEL ?? join(homedir(), ".snaper", "models", "ggml-large-v3-turbo-q5_0.bin");
const WHISPER_BIN = process.env.SNAPER_WHISPER_BIN ?? "whisper-cli";
const FFMPEG = process.env.SNAPER_FFMPEG ?? "ffmpeg";

/** Bereitet ein Medium für Claude auf: Bilder als JPEG, Videos als 3 Standbilder + Ton, Sprache als Text. */
export async function processMedia(m: MediaBlob): Promise<MediaResult> {
  const dir = mkdtempSync(join(tmpdir(), "snaper-media-"));
  try {
    const src = join(dir, "in");
    writeFileSync(src, m.data);
    if (m.kind === "audio") return { images: [], transcript: await transcribe(src, dir) };
    if (m.kind === "image") return { images: [await toJpeg(src, dir)] };
    const [images, transcript] = await Promise.all([videoFrames(src, dir), transcribe(src, dir)]);
    return { images, transcript };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Beliebiges Bildformat → JPEG, längste Seite max. 1024 px (spart Tokens). */
async function toJpeg(src: string, dir: string): Promise<ImageInput> {
  const out = join(dir, "img.jpg");
  await run(FFMPEG, ["-loglevel", "error", "-y", "-i", src, "-vf", "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease", "-frames:v", "1", out]);
  return { mediaType: "image/jpeg", data: readFileSync(out).toString("base64") };
}

/** Drei Standbilder (Anfang, Mitte, Ende) – genug, um zu verstehen, was im Video passiert. */
async function videoFrames(src: string, dir: string): Promise<ImageInput[]> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src]).catch(() => ({ stdout: "" }));
  const dur = Number.parseFloat(String(stdout)) || 3;
  const frames: ImageInput[] = [];
  for (const [i, t] of [0.1, 0.5, 0.9].map((f, i) => [i, Math.max(0, dur * f)] as const)) {
    const out = join(dir, `f${i}.jpg`);
    const ok = await run(FFMPEG, ["-loglevel", "error", "-y", "-ss", t.toFixed(2), "-i", src, "-vf", "scale='min(768,iw)':-2", "-frames:v", "1", out]).then(() => existsSync(out), () => false);
    if (ok) frames.push({ mediaType: "image/jpeg", data: readFileSync(out).toString("base64") });
  }
  return frames;
}

/** Lokal mit whisper.cpp (nichts verlässt den Rechner). Ohne Modell oder ohne Sprache: undefined. */
export async function transcribe(src: string, dir: string): Promise<string | undefined> {
  if (!existsSync(WHISPER_MODEL)) return undefined;
  const wav = join(dir, "a.wav");
  const hasAudio = await run(FFMPEG, ["-loglevel", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", wav]).then(() => existsSync(wav), () => false);
  if (!hasAudio) return undefined;
  await run(WHISPER_BIN, ["-m", WHISPER_MODEL, "-l", "auto", "-nt", "-np", "-otxt", "-of", join(dir, "t"), wav], { timeout: 120_000 });
  const txt = readdirSync(dir).includes("t.txt") ? readFileSync(join(dir, "t.txt"), "utf8") : "";
  const text = txt.replace(/\s+/g, " ").trim();
  // Whisper „hört“ in Stille gern Floskeln wie „[Musik]“ oder „Untertitel …“ – die zählen nicht.
  return text && !/^(\[.*\]|\(.*\)|untertitel.*|vielen dank\.?)$/i.test(text) ? text : undefined;
}
