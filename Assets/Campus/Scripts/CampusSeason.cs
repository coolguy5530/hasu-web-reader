using System.Linq;

namespace HasuCampus
{
    /// <summary>
    /// The season / date setting (M4, docs/campus-roadmap.md; the T key and the top of Places): which version of a place
    /// that comes in several loads. Stage 38 is the game's December night (学校前2512, The Buds after Snowmelt) and never
    /// changes with it; ids that don't vary (the campus, the rooms, the hubs, concrete stage and ppadv ids) pass through.
    ///
    /// The music halls are dated by the concerts the game held on them (the masterdata's livelocations names; each Fes×LIVE
    /// archive's stage, hasu-web-reader's public/data/live_index.json): 18 秋装飾Ver for 103期10月度 第2部 (2023-10-30),
    /// 19 ハロウィン for its 第1部, 22 プロジェクションマッピング for 103期12月度 (2023-12-28), 25 冬装飾Ver for 103期2月度
    /// (2024-02-29); 33 八重咲ステージ2504 for 105期OPENING！ (2025-04-30), 35 2506 for 撫子祭 (2025-06-29), 37 2510 for
    /// 竜胆祭 (2025-10-31), 39 2603 for Bloom Garden Party (2026-03-30). A month with no concert in a hall gets its
    /// undecorated version (01 音楽堂ライブステージ, 26 八重咲ステージ). The story sets come in versions named by season or
    /// time of day (the gate: spring, normal, snow night, 105期12月's event; the courtyard: day, evening, night, snow; the
    /// dorm's lounge: day and night); which month shows which is ours (docs/data-not-from-the-dump.md). The school's and
    /// the dorm's hallways (CampusHallway, #54) have one version each.
    /// </summary>
    public static class CampusSeason
    {
        public enum Season { Spring, EarlySummer, Autumn, Halloween, WinterDec, WinterFeb, SpringMar }

        public const Season Default = Season.WinterDec;

        public sealed class SeasonInfo
        {
            public Season season;
            public string label, shortLabel, ja, note;
        }

        public static readonly SeasonInfo[] All =
        {
            new SeasonInfo { season = Season.Spring, label = "April", shortLabel = "Apr", ja = "4月", note = "八重咲ステージ2504 · gate in spring" },
            new SeasonInfo { season = Season.EarlySummer, label = "June", shortLabel = "Jun", ja = "6月", note = "八重咲ステージ2506" },
            new SeasonInfo { season = Season.Autumn, label = "October", shortLabel = "Oct", ja = "10月", note = "秋装飾Ver · 八重咲ステージ2510 · courtyard at evening" },
            new SeasonInfo { season = Season.Halloween, label = "Halloween", shortLabel = "Halloween", ja = "ハロウィン", note = "ハロウィン · 八重咲ステージ2510 · courtyard at night" },
            new SeasonInfo { season = Season.WinterDec, label = "December", shortLabel = "Dec", ja = "12月", note = "プロジェクションマッピング · gate on 105期12月's event · snow" },
            new SeasonInfo { season = Season.WinterFeb, label = "February", shortLabel = "Feb", ja = "2月", note = "冬装飾Ver · gate on a snowy night · snow" },
            new SeasonInfo { season = Season.SpringMar, label = "March", shortLabel = "Mar", ja = "3月", note = "八重咲ステージ2603 · gate in spring" },
        };

        public static SeasonInfo InfoOf(Season season) => All.First(s => s.season == season);
        public static string Label(Season season) => InfoOf(season).label;
        public static string ShortLabel(Season season) => InfoOf(season).shortLabel;
        public static string JaLabel(Season season) => InfoOf(season).ja;

        static bool Night(Season s) => s == Season.Halloween || s == Season.WinterDec || s == Season.WinterFeb;

        /// <summary>Whether a logical place's version depends on the season.</summary>
        public static bool IsSeasonal(string placeId) => All.Select(s => Resolve(placeId, s.season)).Distinct().Count() > 1;

        /// <summary>The concrete asset (a stage number or a ppadv id) a logical place loads in a season.</summary>
        public static string Resolve(string placeId, Season season)
        {
            switch (placeId)
            {
                case "ongakudou":
                    switch (season)
                    {
                        case Season.Autumn: return "18";
                        case Season.Halloween: return "19";
                        case Season.WinterDec: return "22";
                        case Season.WinterFeb: return "25";
                        default: return "01";
                    }
                case "dainiongakudou":
                    switch (season)
                    {
                        case Season.Spring: return "33";
                        case Season.EarlySummer: return "35";
                        case Season.Autumn:
                        case Season.Halloween: return "37";
                        case Season.SpringMar: return "39";
                        default: return "26";
                    }
                case "dorm_lounge": return Night(season) ? "ppadv180_lounge_night" : "ppadv171_lounge";
                case "story_gate":
                    switch (season)
                    {
                        case Season.Spring:
                        case Season.SpringMar: return "ppadv164_schoolgate_spring";
                        case Season.WinterDec: return "ppadv167_schoolgate_event_10512";
                        case Season.WinterFeb: return "ppadv166_schoolgate_snow_night";
                        default: return "ppadv165_schoolgate_normal";
                    }
                case "story_courtyard":
                    switch (season)
                    {
                        case Season.Autumn: return "ppadv153_courtyard_evening";
                        case Season.Halloween: return "ppadv154_courtyard_night";
                        case Season.WinterDec:
                        case Season.WinterFeb: return "ppadv157_courtyard_snow";
                        default: return "ppadv139_courtyard";
                    }
                // the hubs and rooms with one version
                case "school_hall": return "ppadv141_hall";
                case "classroom": return "ppadv161_classroom";
                case "rooftop": return "ppadv169_rooftop_night";
                case "story_clubroom": return "ppadv101_clubroom";
                case "story_lessonroom": return "ppadv131_lessonroom";
                case "dorm_bath": return "ppadv111_bath";
                default: return placeId;
            }
        }
    }
}
