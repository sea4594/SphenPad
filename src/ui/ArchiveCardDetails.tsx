import type { MouseEvent } from "react";
import {
  type ArchiveCardData, displayCollection, formatDurationHm, normalizeLmgDifficulty,
  SUDOKUPAD_ICON_URL, YOUTUBE_ICON_DATA_URL,
} from "./archiveCardData";

const display = (value: string | null | undefined) => (value ?? "").trim() || "~";
const stopCardClick = (event: MouseEvent) => event.stopPropagation();

// The same metadata layout is used for the importer and saved puzzle cards.
// Link clicks must not trigger the saved card's open-puzzle handler.
export function ArchiveCardDetails({ data, solved = false }: { data: ArchiveCardData; solved?: boolean }) {
  const collection = displayCollection(data.collection ?? "");
  return (
    <div className="archiveEntryMain archiveDetailsGrid">
      {data.sudokuPadUrl ? (
        <a
          className="btn archiveOpenIcon archiveSudokuPadIcon"
          href={data.sudokuPadUrl}
          onClick={stopCardClick}
          onAuxClick={stopCardClick}
          target="_blank"
          rel="noreferrer noopener"
          title="Open SudokuPad"
          aria-label="Open SudokuPad"
        >
          <img src={SUDOKUPAD_ICON_URL} alt="" className="archiveIconImage" />
        </a>
      ) : (
        <button
          type="button"
          className="btn archiveOpenIcon archiveSudokuPadIcon"
          disabled
          title="Open SudokuPad"
          aria-label="Open SudokuPad"
        >
          <img src={SUDOKUPAD_ICON_URL} alt="" className="archiveIconImage" />
        </button>
      )}

      <div className="archiveInfoText archivePuzzleInfo">
        <div className="archiveEntryTitle">
          {solved ? "✓ " : ""}
          {display(data.title)}
          {collection ? (
            <span className="archiveEntryCollection">
              {" "}
              (Collection: {collection})
            </span>
          ) : null}
        </div>

        <div className="archiveMetaSmall">{display(data.author)}</div>

        {data.constraints.length ? (
          <ul className="archiveConstraintList">
            {data.constraints.map((constraint) => (
              <li key={constraint}>{constraint}</li>
            ))}
          </ul>
        ) : (
          <div className="archiveMetaMedium">~</div>
        )}
      </div>

      {(data.lmgUrl || data.youtubeUrl) ? (
        <a
          className="btn archiveOpenIcon archiveYoutubeIcon"
          href={data.lmgUrl || data.youtubeUrl}
          onClick={stopCardClick}
          onAuxClick={stopCardClick}
          target="_blank"
          rel="noreferrer noopener"
          title={data.lmgUrl ? "Open on LMG" : "Open YouTube"}
          aria-label={data.lmgUrl ? "Open on LMG" : "Open YouTube"}
        >
          {data.lmgUrl ? <span aria-hidden="true">LMG</span> : <img src={YOUTUBE_ICON_DATA_URL} alt="" className="archiveIconImage" />}
        </a>
      ) : (
        <button
          type="button"
          className="btn archiveOpenIcon archiveYoutubeIcon"
          disabled
          title="Open YouTube"
          aria-label="Open YouTube"
        >
          <img src={YOUTUBE_ICON_DATA_URL} alt="" className="archiveIconImage" />
        </button>
      )}

      <div className="archiveInfoText archiveVideoInfo">
        {data.lmgUrl ? (
          <>
            <div className="archiveVideoTitle">Logic Masters Germany</div>
            <div className="archiveMetaSmall">Difficulty: {normalizeLmgDifficulty(data.lmgDifficulty ?? "")}</div>
            <div className="archiveMetaMedium">
              Quality: {data.lmgRating != null ? `${data.lmgRating}%` : "Unrated"}
              {" · "}Solves: {data.lmgSolves != null ? data.lmgSolves.toLocaleString() : "Unknown"}
            </div>
            {data.videoDate && <div className="archiveMetaSmall">Published: {data.videoDate}</div>}
          </>
        ) : (
          <>
            <div className="archiveVideoTitle">{display(data.videoTitle)}</div>
            <div className="archiveMetaSmall">{display(data.videoDate)}</div>
            <div className="archiveMetaMedium">
              {formatDurationHm(data.videoLengthSeconds)} - {display(data.videoHost)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
