import type { Speaker } from "@/contracts";

export function formatTimestamp(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) {
    return "--:--";
  }
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatSpeakerName(
  speakerId: number | null,
  speakers: Speaker[],
  zeroIndexed: boolean
): string {
  if (speakerId === null || speakerId === undefined) {
    return "Speaker";
  }
  const found = speakers.find((s) => s.speakerId === speakerId);
  if (found) {
    return found.displayName;
  }
  const displayNumber = zeroIndexed ? speakerId + 1 : speakerId;
  return `Speaker ${displayNumber}`;
}
