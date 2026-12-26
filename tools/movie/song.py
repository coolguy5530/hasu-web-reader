"""A movie song's fixed facts for the offline dance fit (M18): where it is in the supplied cut, its takes, its cast.

Each script takes the song by name (`--song hanasakeba`). Times are the film's own frames: frame k of the movie is
at round(k * 1001 / 24 - 0.04) ms (MovieTakes.MovieSeconds), and a song's frame i is movie frame `first + i`.
The movie, its frames and everything fitted from them stay in Local/ (git-ignored).
"""

from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / "Local"


def movie_seconds(k):
    return round(k * 1001 / 24 - 0.04) / 1000


@dataclass
class Song:
    name: str
    # The movie frame at or after the song's first sample, and how many frames it runs.
    first: int
    frames: int
    # Song frames where a take starts (after 0), checked by eye: HanaSakebaCamera.cs's takes.
    cuts: list
    # Members in the fit's order: one letter each, the game's character id, and the series of their costume.
    cast: str
    ids: list
    costume: int = 3033
    names: dict = field(default_factory=dict)

    @property
    def work(self):
        return LOCAL / f"{self.name}-fit"

    @property
    def destination(self):
        return LOCAL / f"{self.name}-dance.bin"

    @property
    def bounds(self):
        return [0, *self.cuts, self.frames]

    def start_seconds(self):
        return movie_seconds(self.first)


HANASAKEBA = Song(
    name="hanasakeba",
    first=15605,
    frames=4907,
    cuts=[4, 28, 63, 95, 170, 220, 246, 309, 328, 358, 383, 417, 473, 518, 578, 594, 643, 709, 723, 785, 826, 856,
          926, 1006, 1066, 1124, 1160, 1170, 1180, 1195, 1240, 1257, 1267, 1299, 1314, 1323, 1335, 1403, 1455,
          1537, 1554, 1614, 1629, 1646, 1653, 1680, 1745, 1782, 1789, 1797, 1807, 1822, 1885, 1923, 1967, 1991,
          2031, 2118, 2143, 2158, 2218, 2291, 2314, 2369, 2411, 2431, 2504, 2510, 2563, 2590, 2629, 2648, 2656,
          2668, 2712, 2722, 2735, 2865, 2911, 2978, 3030, 3070, 3187, 3333, 3411, 3451, 3464, 3584, 3625, 3669,
          3736, 3809, 3878, 3888, 3943, 4014, 4066, 4115, 4230, 4257, 4284, 4366, 4414, 4433, 4453, 4476, 4511,
          4587, 4813],
    # The 104th term's nine by unit (Cerise Bouquet, DOLLCHESTRA, Mira-Cra Park!), then Edel Note.
    cast="KZGSTCRMHIE",
    ids=[1031, 1021, 1041, 1032, 1022, 1042, 1033, 1023, 1043, 1051, 1052],
    names={"K": "Kaho", "Z": "Kozue", "G": "Ginko", "S": "Sayaka", "T": "Tsuzuri", "C": "Kosuzu", "R": "Rurino",
           "M": "Megumi", "H": "Hime", "I": "Izumi", "E": "Ceras"},
)

SONGS = {s.name: s for s in [HANASAKEBA]}


def song(name):
    return SONGS[name]
