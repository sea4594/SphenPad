/** Treat an absent or sub-second resume position as the first tenth of a second.
 * A default is virtual: no preloading or writes for unwatched videos. */
export function videoResumeStart(seconds: number | undefined): number {
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(0.1, Math.floor(seconds)) : 0.1;
}
