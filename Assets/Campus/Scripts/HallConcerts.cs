using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace HasuCampus
{
    /// <summary>
    /// The 1st music hall's Fes×LIVE concerts (M17d, #67): the four 103期 MRS recordings held in it, each on the version
    /// of the hall it was held in (index.json stage: the archive gives none for 2023, so hasu-web-reader matched them to
    /// the scenes by eye and by the stage timelines' ids; 10月度 第2部's timelines name a stage 20 that isn't in the game,
    /// and the viewer, as this, uses 18):
    /// - 103期10月度Fes×LIVE 第1部 (fes-20231030) on 19, the Halloween hall, six songs;
    /// - 103期10月度Fes×LIVE 第2部 (fes-20231030-2) on 18, the autumn hall, three;
    /// - 103期12月度Fes×LIVE (fes-20231228) on 22, the projection-mapping hall, five;
    /// - 103期2月度Fes×LIVE (fes-20240229) on 25, the winter hall, six.
    /// None has song lighting or crowd tracks in the data (the hall keeps its own materials, and its own audience figures
    /// stand as the scene has them), and the chip says so.
    ///
    /// Every version of the hall (01, 18, 19, 22, 25) lists all four (D7, the user's decision of 2026-12-25 on #85): picking a concert of another version reloads
    /// the hall in that version for it, the season / date setting left as it is, and leaving puts the season's version
    /// back (CampusBootstrap). Start performance is on the hall's floor in front of the stage where the scene's own
    /// audience figures stand, from the stage's edge to the Stand camera.
    /// </summary>
    public static class HallConcerts
    {
        public const string VenueId = "hall1";
        public const string VenueName = "1st music hall";
        /// <summary>The logical place (CampusSeason.Resolve gives its version).</summary>
        public const string Place = "ongakudou";
        /// <summary>The bar's and the picker's chip: neither the songs' lighting nor the crowd's tracks are in the data.</summary>
        public const string Note = "No song lighting or crowd tracks in the data";
        public static readonly string[] Lives = { "fes-20231030", "fes-20231030-2", "fes-20231228", "fes-20240229" };
        /// <summary>The scene's own audience figures (audience_All's children), whose floor the reach is.</summary>
        const string Figure = "audience_001_Lod3_OneAnimator";
        /// <summary>How far the reach stands out round the figures (m).</summary>
        const float ReachMargin = 0.5f;

        /// <summary>Whether a place id is a version of the 1st music hall.</summary>
        public static bool IsVersion(string assetId) =>
            assetId != null && CampusSeason.All.Any(s => CampusSeason.Resolve(Place, s.season) == assetId);

        /// <summary>
        /// The hall floor in front of the stage (x, z) and its height: the footprint of the scene's own audience figures
        /// from the stage's edge to the Stand camera (3d_cameraparam_NN), with the margin; false without figures or cameras.
        /// </summary>
        public static bool Reach(Scene scene, string assetId, out Rect reach, out float y)
        {
            reach = default;
            y = 0;
            var cams = LiveShow.ReadCameras("3d_stage_" + assetId);
            var stand = cams.FirstOrDefault(c => c.name == "Stand");
            if (stand == null || !scene.IsValid()) return false;
            var figures = scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Transform>(true))
                .Where(t => t.name.StartsWith(Figure, StringComparison.Ordinal) && t.position.z <= stand.position.z)
                .Select(t => t.position).ToList();
            if (figures.Count == 0) return false;
            reach = Rect.MinMaxRect(figures.Min(p => p.x) - ReachMargin, figures.Min(p => p.z) - ReachMargin,
                figures.Max(p => p.x) + ReachMargin, figures.Max(p => p.z) + ReachMargin);
            y = figures.Average(p => p.y);
            return true;
        }

        /// <summary>
        /// The hall's venue in a version just loaded: its four concerts (those the local store has), started from the
        /// floor in front of the stage, a concert of another version through `start` (D7); null (logged) without them.
        /// </summary>
        public static PerformanceVenues.Venue Register(PerformanceVenues venues, Scene scene, string assetId, PerformanceSession session,
            Func<IPerformanceShow, int, bool> start)
        {
            if (!Reach(scene, assetId, out var reach, out float y))
            {
                Debug.LogWarning($"[campus] the 1st music hall's concerts unavailable in {assetId}: no audience figures or stage cameras");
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
                    Debug.LogWarning($"[campus] {id} unavailable here: its stage {rec.Stage} isn't a version of the 1st music hall");
                    continue;
                }
                string date = LiveShow.DateOf(id);
                string hall = CampusPlaces.Of(stage)?.en ?? $"stage {stage}";
                var show = LiveShow.Create(scene, id, rec.Title, string.Join("  ·  ", new[] { date, hall }.Where(x => x != null)), rec.Title,
                    Note, false, reach, y);
                if (show == null) continue;
                show.Session = session;
                shows.Add(show);
            }
            if (shows.Count == 0) return null;
            var first = (LiveShow)shows[0];
            var venue = venues.Add(VenueId, assetId, VenueName, first.InReach, first.gameObject, shows.ToArray());
            venue.Start = start;
            Debug.Log($"[campus] the 1st music hall ({assetId}): {shows.Count} concerts, reach {reach} at y {y:F2}");
            return venue;
        }
    }
}
