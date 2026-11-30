import type { Recording } from "@/types";
import { formatTimestamp } from "./format";
import type { TranscriptSegment } from "@/types";

export function findActiveSegment(segments: TranscriptSegment[], time: number): number {
  let low = 0, high = segments.length - 1, active = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (segments[middle].start <= time + 0.08) { active = middle; low = middle + 1; }
    else high = middle - 1;
  }
  return active;
}

export function formatTranscript(
  recording: Pick<Recording, "raw_transcript" | "transcript_segments">,
  withTimestamps: boolean,
): string {
  const segments = recording.transcript_segments ?? [];
  if (!withTimestamps) {
    return (recording.raw_transcript ?? "").trim()
      || segments.map((segment) => segment.text.trim()).filter(Boolean).join("\n");
  }

  return segments
    .filter((segment) => segment.text.trim())
    .map((segment) => {
      const text = segment.text.trim();
      return Number.isFinite(segment.start) && segment.start >= 0
        ? `[${formatTimestamp(segment.start)}] ${text}`
        : text;
    })
    .join("\n");
}
