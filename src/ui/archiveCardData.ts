import type { PuzzleDefinition } from "../core/model";

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export const SUDOKUPAD_ICON_URL =
  "https://sudokupad.app/images/sudokupad_square_logo.png";

export const YOUTUBE_ICON_DATA_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect x='1' y='4' width='22' height='16' rx='4' fill='%23ff0000'/%3E%3Cpolygon points='10,8 17,12 10,16' fill='white'/%3E%3C/svg%3E";

const COLLECTION_NONE_VALUE = "none";
export function normalizeLmgDifficulty(value: string): string {
  const raw = clean(value);
  if (!raw) return "Unrated";
  if (/very hard|extrem|sehr schwer|expert/i.test(raw)) return "Very hard";
  if (/very easy|sehr leicht/i.test(raw)) return "Very easy";
  if (/mittelschwer|medium|moderate/i.test(raw)) return "Medium";
  if (/schwer|hard|difficult/i.test(raw)) return "Hard";
  if (/leicht|easy/i.test(raw)) return "Easy";
  return raw;
}

export function formatDurationHm(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return "~";
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes <= 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function displayCollection(collection: string): string {
  const normalized = clean(collection);
  if (!normalized || normalized.toLowerCase() === COLLECTION_NONE_VALUE) return "";
  return normalized;
}


export type ArchiveCardData = {
  title?: string;
  author?: string;
  collection?: string;
  constraints: string[];
  sudokuPadUrl?: string;
  youtubeUrl?: string;
  videoTitle?: string;
  videoDate?: string;
  videoLengthSeconds?: number | null;
  videoHost?: string;
  lmgUrl?: string;
  lmgDifficulty?: string;
  lmgRating?: number | null;
  lmgSolves?: number | null;
};

// Archive imports have these fields even when the catalog lacks a video.
// Do not turn ordinary URL imports or creator puzzles into empty video cards.
export function storedArchiveCardData(
  def: PuzzleDefinition,
  detectedConstraints: string[],
  legacyLmgSolves?: number,
): ArchiveCardData | null {
  const meta = def.meta;
  if (meta.creatorPuzzle) return null;
  if (meta.archiveConstraints === undefined
    && meta.archiveSudokuPadUrl === undefined
    && meta.archiveVideoTitle === undefined
    && meta.archiveYouTubeUrl === undefined
    && !meta.archiveLMGUrl) return null;

  return {
    title: meta.title,
    author: meta.author,
    collection: meta.collection,
    constraints: meta.archiveConstraints?.length
      ? meta.archiveConstraints
      : meta.archiveLMGUrl || meta.archiveConstraints === undefined
        ? detectedConstraints : [],
    sudokuPadUrl: meta.archiveSudokuPadUrl,
    youtubeUrl: meta.archiveYouTubeUrl,
    videoTitle: meta.archiveVideoTitle,
    videoDate: meta.archiveVideoDate,
    videoLengthSeconds: meta.archiveVideoLengthSeconds,
    videoHost: meta.archiveVideoHost,
    lmgUrl: meta.archiveLMGUrl,
    lmgDifficulty: meta.archiveLMGDifficulty,
    lmgRating: meta.archiveLMGRating,
    lmgSolves: meta.archiveLMGSolves === undefined ? legacyLmgSolves : meta.archiveLMGSolves,
  };
}

// LMG's solve count belongs to the linked LMG page (including multi-puzzle pages).
// Use its exact stored URL; never infer a match from puzzle title or author.
export function lmgSolveCounts(entries: readonly unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const { lmgUrl, lmgSolves } = item as { lmgUrl?: unknown; lmgSolves?: unknown };
    if (typeof lmgUrl === "string" && lmgUrl && typeof lmgSolves === "number"
      && Number.isFinite(lmgSolves) && lmgSolves >= 0) {
      counts.set(lmgUrl, lmgSolves);
    }
  }
  return counts;
}
