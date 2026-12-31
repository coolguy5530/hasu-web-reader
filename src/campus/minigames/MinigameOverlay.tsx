import BoxHud, { BoxLives } from "./boxes/BoxHud";
import { BoxParty } from "./boxes/boxParty";
import FishHud from "./fishing/FishHud";
import { FishParty } from "./fishing/fishParty";
import type { CampusMinigame, MinigamePlace } from "./frame";
import RaftHud from "./rafting/RaftHud";
import { RaftParty } from "./rafting/raftParty";
import MinigameHud from "./hud/MinigameHud";
import TeaHud from "./tea/TeaHud";
import { TeaParty } from "./tea/teaParty";

/** A running minigame's HUD (MinigameHud with the game's own parts), over the walk's canvas. */
export default function MinigameOverlay({ game, place, onBack }: { game: CampusMinigame; place: MinigamePlace; onBack: () => void }) {
  if (game instanceof TeaParty) {
    return (
      <MinigameHud store={game.hud} keys={place.keys} onBack={onBack} onAgain={game.again}>
        <TeaHud party={game} />
      </MinigameHud>
    );
  }
  if (game instanceof BoxParty) {
    return (
      <MinigameHud store={game.hud} keys={place.keys} onBack={onBack} onAgain={game.again} corner={<BoxLives party={game} />}>
        <BoxHud party={game} />
      </MinigameHud>
    );
  }
  if (game instanceof FishParty) {
    return (
      <MinigameHud store={game.hud} keys={place.keys} onBack={onBack} onAgain={game.again}>
        <FishHud party={game} />
      </MinigameHud>
    );
  }
  if (game instanceof RaftParty) {
    return (
      <MinigameHud store={game.hud} keys={place.keys} onBack={onBack} onAgain={game.again}>
        <RaftHud party={game} />
      </MinigameHud>
    );
  }
  return null;
}
