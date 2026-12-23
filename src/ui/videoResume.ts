/** Treat an absent or zero resume position as the first second of the video.
 * A default is virtual: no preloading or writes for unwatched videos. */
export function videoResumeStart(seconds: number | undefined): number {
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.max(1, Math.floor(seconds)) : 1;
}
