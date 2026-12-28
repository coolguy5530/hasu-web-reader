using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The music halls' Fes×LIVE concerts, each on the version of its hall it was held in (index.json stage), and every
    /// version of a hall listing all of that hall's (D7, the user's decision of 2026-12-25 on #85): picking a concert of
    /// another version reloads the hall in that version for it, the season / date setting left as it is, and leaving puts
    /// the season's version back (CampusBootstrap).
    ///
    /// The 1st music hall (M17d, #67): the four 103期 MRS recordings (the archive gives none of them a stage, so
    /// hasu-web-reader matched them to the scenes by eye and by the stage timelines' ids; 10月度 第2部's timelines name a
    /// stage 20 that isn't in the game, and the viewer, as this, uses 18):
    /// - 103期10月度Fes×LIVE 第1部 (fes-20231030) on 19, the Halloween hall, six songs;
    /// - 103期10月度Fes×LIVE 第2部 (fes-20231030-2) on 18, the autumn hall, three;
    /// - 103期12月度Fes×LIVE (fes-20231228) on 22, the projection-mapping hall, five;
    /// - 103期2月度Fes×LIVE (fes-20240229) on 25, the winter hall, six.
    /// None has song lighting or crowd tracks in the data (the hall keeps its own materials, and its own audience figures
    /// stand as the scene has them), and the chip says so. Start performance is on the hall's floor in front of the stage
    /// where the scene's own audience figures stand, from the stage's edge to the Stand camera.
    ///
    /// The 2nd music hall, 八重咲ステージ (M17c, #66): eight recordings, on the stage each index.json names:
    /// - 26, the undecorated hall: 103期3月度 (fes-20240328), AUTUMN LINKED CARNIVAL 第1部 and 第2部 (fes-20241028, -2), 蓮華祭
    ///   (fes-20250330), months the season picker resolves to 39 and 37 (and 26 only in December and February);
    /// - 33: 105期OPENING！ (fes-20250430); 35: 撫子祭 (fes-20250629);
    /// - 37: 竜胆祭 (fes-20251031) and 39: Bloom Garden Party (fes-20260330), the two whose songs' timelines survive in the
    ///   game's bundles, so they play with their own lighting, moving lights and song cameras (M17b), and Bloom Garden
    ///   Party with its broadcast's switcher too (camera.json: On air).
    /// The other six have neither song lighting nor crowd tracks of their own in the data: the hall keeps its own materials
    /// and its crowd its own penlight colours, and the chip says so (D4, D5; the browser's partial stand-ins for 3月度, ALC
    /// 第2部 and 撫子祭, borrowed from other hall stages, and its penlights derived from the rosters aren't used: the user,
    /// 2026-12-25). The hall's crowd (3d_stage_NN_audience.json, CampusCrowd) shows while a song plays, playing 竜胆祭's and
    /// Bloom Garden Party's own tracks (audience.json). Start performance is on the crowd's front block, the floor right
    /// before the stage (its area 0), as at The Buds' stage.
    /// </summary>
    public sealed class HallConcerts
    {
        public readonly string VenueId, VenueName;
        /// <summary>The logical place (CampusSeason.Resolve gives its version).</summary>
        public readonly string Place;
        /// <summary>The bar's and the picker's chip for a concert without song lighting in the data.</summary>
        public readonly string Note;
        /// <summary>Its concerts, in date order.</summary>
        public readonly string[] Lives;
        /// <summary>The concerts whose songs' timelines are in the game's bundles (M17b: their own lighting and cameras).</summary>
        public readonly string[] Lit;
        /// <summary>Whether the hall has a crowd (3d_stage_NN_audience.json) to play the concerts' crowd tracks.</summary>
        public readonly bool HasCrowd;
        /// <summary>The floor Start performance is on (x, z) and its height, in a version just loaded; false without it.</summary>
        readonly Func<Scene, string, (bool ok, Rect reach, float y)> reach;

        HallConcerts(string venueId, string venueName, string place, string note, string[] lives, string[] lit, bool crowd,
            Func<Scene, string, (bool, Rect, float)> reach)
        {
            VenueId = venueId;
            VenueName = venueName;
            Place = place;
            Note = note;
            Lives = lives;
            Lit = lit;
            HasCrowd = crowd;
            this.reach = reach;
        }

        /// <summary>The scene's own audience figures in the 1st hall (audience_All's children), whose floor the reach is.</summary>
        const string Figure = "audience_001_Lod3_OneAnimator";
        /// <summary>How far the reach stands out round the figures or seats (m).</summary>
        const float ReachMargin = 0.5f;

        public static readonly HallConcerts First = new HallConcerts("hall1", "1st music hall", "ongakudou",
            "No song lighting or crowd tracks in the data",
            new[] { "fes-20231030", "fes-20231030-2", "fes-20231228", "fes-20240229" }, Array.Empty<string>(), false, FiguresReach);

        public static readonly HallConcerts Second = new HallConcerts("hall2", "2nd music hall", "dainiongakudou",
            "No song lighting or crowd tracks in the data",
            new[] { "fes-20240328", "fes-20241028", "fes-20241028-2", "fes-20250330", "fes-20250430", "fes-20250629", "fes-20251031", "fes-20260330" },
            new[] { "fes-20251031", "fes-20260330" }, true, FrontBlockReach);

        public static readonly IReadOnlyList<HallConcerts> All = new[] { First, Second };

        /// <summary>The hall a place id is a version of, or null.</summary>
        public static HallConcerts Of(string assetId) => assetId == null ? null : All.FirstOrDefault(h => h.IsVersion(assetId));

        /// <summary>Whether a place id is a version of this hall.</summary>
        public bool IsVersion(string assetId) =>
            assetId != null && CampusSeason.All.Any(s => CampusSeason.Resolve(Place, s.season) == assetId);

        /// <summary>The floor Start performance is on (x, z) and its height, in a version just loaded; false without it.</summary>
        public bool Reach(Scene scene, string assetId, out Rect area, out float y)
        {
            bool ok;
            (ok, area, y) = reach(scene, assetId);
            return ok;
        }

        /// <summary>
        /// The 1st hall's floor in front of the stage: the footprint of the scene's own audience figures from the stage's
        /// edge to the Stand camera (3d_cameraparam_NN), with the margin.
        /// </summary>
        static (bool, Rect, float) FiguresReach(Scene scene, string assetId)
        {
            var cams = LiveShow.ReadCameras("3d_stage_" + assetId);
            var stand = cams.FirstOrDefault(c => c.name == "Stand");
            if (stand == null || !scene.IsValid()) return (false, default, 0);
            var figures = scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Transform>(true))
                .Where(t => t.name.StartsWith(Figure, StringComparison.Ordinal) && t.position.z <= stand.position.z)
                .Select(t => t.position).ToList();
            if (figures.Count == 0) return (false, default, 0);
            var r = Rect.MinMaxRect(figures.Min(p => p.x) - ReachMargin, figures.Min(p => p.z) - ReachMargin,
                figures.Max(p => p.x) + ReachMargin, figures.Max(p => p.z) + ReachMargin);
            return (true, r, figures.Average(p => p.y));
        }

        /// <summary>The 2nd hall's crowd's front block (3d_stage_NN_audience.json's area 0, the floor right before the stage).</summary>
        static (bool, Rect, float) FrontBlockReach(Scene scene, string assetId)
        {
            var layout = CampusCrowd.Layout("3d_stage_" + assetId);
            return layout != null && CampusCrowd.AreaBounds(layout, 0, ReachMargin, out var r, out float y) ? (true, r, y) : (false, default, 0);
        }

        /// <summary>
        /// The hall's venue in a version just loaded: its concerts (those the local store has), started from its floor, a
        /// concert of another version through `start` (D7), its crowd's tracks on `crowd` where it has one; null (logged)
        /// without them.
        /// </summary>
        public PerformanceVenues.Venue Register(PerformanceVenues venues, Scene scene, string assetId, PerformanceSession session,
            Func<IPerformanceShow, int, bool> start, Func<CampusCrowd> crowd = null)
        {
            if (!Reach(scene, assetId, out var area, out float y))
            {
                Debug.LogWarning($"[campus] the {VenueName}'s concerts unavailable in {assetId}: no audience floor or stage cameras");
                return null;
            }
            var shows = new List<IPerformanceShow>();
            foreach (var id in Lives)
            {
                LiveRecording rec;
                try { rec = LiveShow.Recorded(id); }
                catch (Exception e)
                {
                    Debug.LogWarning($"[campus] {id} unavailable: {e.Message}");
                    continue;
                }
                string stage = LiveShow.StageOf(rec);
                if (!IsVersion(stage))
                {
                    Debug.LogWarning($"[campus] {id} unavailable here: its stage {rec.Stage} isn't a version of the {VenueName}");
                    continue;
                }
                string date = LiveShow.DateOf(id);
                string hall = CampusPlaces.Of(stage)?.en ?? $"stage {stage}";
                bool lit = Lit.Contains(id);
                var show = LiveShow.Create(scene, id, rec.Title, string.Join("  ·  ", new[] { date, hall }.Where(x => x != null)), rec.Title,
                    lit ? BudsShow.LightingNote : Note, HasCrowd, area, y, timelines: lit);
                if (show == null) continue;
                show.Session = session;
                if (crowd != null) show.Crowd = crowd;
                shows.Add(show);
            }
            if (shows.Count == 0) return null;
            var first = (LiveShow)shows[0];
            var venue = venues.Add(VenueId, assetId, VenueName, first.InReach, first.gameObject, shows.ToArray());
            venue.Start = start;
            Debug.Log($"[campus] the {VenueName} ({assetId}): {shows.Count} concerts, reach {area} at y {y:F2}");
            return venue;
        }
    }
}
