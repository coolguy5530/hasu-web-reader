# Data not taken straight from the dump (the campus walk)

hasu-web-reader's first rule holds here too: everything comes from the dump and the game's code, and what isn't there
is left out and said so. This is the running list of where the campus walk shows something the dump doesn't give
directly. The campus walk keeps its own list here (the user, 2026-12-23: it's a campus-only feature); the site's is
hasu-web-reader's `docs/data-not-from-the-dump.md`. Add a row in the same change that adds one, with whether the user
approved it. Pieces taken from the private backup of the 蓮を散歩 mirror and minigame rules borrowed from other games
(with their source and our changes) are listed here too. The kinds are the site's: "borrowed", "picked by the archive", "picked by eye", "outside the game" and
"composed" (the strongest departure).

| What | Where it shows | How it's made | Kind | Approved |
| --- | --- | --- | --- | --- |
| The way into a member's room: a marker by the main gate | Unity (`CampusBootstrap`, `MarkerNear`) | a flat pink disc, 0.9 m across, on the open floor nearest (−5.5, 28.5), beside where you start; by it, E takes her into her own room. Stage 38 has no dorm, and nothing in the data places the story's dorm next to the school | composed | yes (user, 2026-12-23: "A, marker at the gate") |
| Where a room's door leads | Unity (`CampusBootstrap.RoomDoor`) | the rooms' own door in their shared shell's left wall (x 1.64, opening z 0 to 1 m); E by it takes her back to the marker on the campus. The door is the game's; where it leads is ours | composed | yes (user, 2026-12-23) |
| Ginko's, Hime's and Kosuzu's wardrobes | Unity (`CampusRooms`: rooms 27, 28, 29) | a spot by clothes the room shows (the furisode on its kimono stand; the lilac clothes hanging by her lamp; the rail of clothes behind the sofa), picked from top views; the clothes are part of larger meshes, so no scene object names them as Megumi's and Izumi's do. Her sofa fills the floor before Kosuzu's rail, so hers opens from 1.2 m (the others' 0.8 m) | picked by eye | yes (user, 2026-12-23) |
| Ceras's wardrobe | Unity (`CampusRooms`: room 34) | a spot left of her bed; her room shows no clothes | composed | yes (user, 2026-12-23) |
| Tsuzuri's, Kozue's and Rurino's wardrobes | Unity (`CampusRooms`: rooms 10, 11, 15) | a spot by furniture that holds clothes (her black clothes rack; the chest of drawers by her bed; the purple wardrobe), picked from top views; part of larger meshes, so no scene object names them. A chair and the foot of her bed fill the floor before Kozue's drawers, so hers opens from 1.1 m (the others' 0.8 m) | picked by eye | yes (user, 2026-12-23) |
| Kaho's and Sayaka's wardrobes | Unity (`CampusRooms`: rooms 06, 09) | a spot by her white shelves (Kaho) or the white open shelves (Sayaka); their rooms show no clothes | composed | yes (user, 2026-12-23) |
| The speaker's name over the line | Unity (`CampusHud`), as the browser | the message window puts `[name]` above the line, as the browser's campus walk does; the game's StoryUIWindow puts the name under the message (`storyLine.ts`) | composed | yes (user, 2026-12-22) |
| Bloom Garden Party outdoor stage and E cycle | Unity walk, Stage 38 sports field | Modelled from two film clips with estimated dimensions and placement, game gerberas and Stage 22’s curtain rig and clips retimed for the floral opening, closed curtain and stair set | outside the game + composed + borrowed | yes (user, 2026-12-23) |
| Hikari no Naka de Hana Saite outdoor stage | Unity walk, Stage 38 amphitheater | Keep the game’s deck, steps, wall and terraces. Arrange borrowed cherry blossoms, speakers and warm stage lights around them for an original night set. | borrowed + composed | yes (user, 2026-12-23) |
| The sky's stand-in | Unity (`CampusBootstrap.StandInSky`), only when the game's sky shader can't be drawn here | URP's Unlit with the sky material's own first texture, on copies of its materials, in place of `Shader Graphs/RS_SkyDomeRepeat_MultiTex`; it happens when the Metal compiler can't write its cache (a Claude session before a Terminal.app run), and `CampusWalkTest` fails or is inconclusive whenever it's on. In normal runs the game's own sky draws and the stand-in isn't used | composed | yes (user, 2026-12-23: keep it as a development fallback) |
