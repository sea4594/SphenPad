import type { PuzzleDefinition } from "../core/model";
import { ArchiveCardDetails } from "./ArchiveCardDetails";
import { storedArchiveCardData } from "./archiveCardData";

export function StoredPuzzleCardDetails({
  def, constraints, solved, legacyLmgSolves,
}: {
  def: PuzzleDefinition;
  constraints: string[];
  solved: boolean;
  legacyLmgSolves?: number;
}) {
  const data = storedArchiveCardData(def, constraints, legacyLmgSolves);
  if (data) return <ArchiveCardDetails data={data} solved={solved} />;

  // Keep creator and non-catalog puzzles in their existing compact layout.
  return (
    <div className="menuPuzzleTitleWrap">
      <div className="menuPuzzleTitle">{def.meta.title || "(untitled)"}</div>
      {def.meta.creatorPuzzle ? <div className="creatorOwnedBadge">Creator · editable</div> : null}
      {def.meta.author ? <div className="muted menuPuzzleAuthor">{def.meta.author}</div> : null}
      <ul className="menuPuzzleConstraintList">
        {constraints.map((constraint) => <li key={constraint}>{constraint}</li>)}
      </ul>
    </div>
  );
}
