using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// The members met on the campus and what they say, from the browser's data (scripts/make_campus_npcs.py; src/campus/npcs.ts):
    /// public/data/campus/npcs.json gives The Buds' eight (where each stands, her standing motion, her own story lines
    /// there); public/data/campus/npcs-&lt;cid&gt;.json, where there is one for the member you walk as, gives the talks as real
    /// exchanges between you and her (docs/campus-roadmap.md M2), each line with who says it.
    ///
    /// Space: the files are in the browser's stage space (glTF's), so a spot (x, y, z) there is (−x, y, z) here and a
    /// facing of yaw degrees is −yaw.
    /// </summary>
    public class CampusTalks
    {
        public class Line
        {
            public string ja, en, motion;
            /// <summary>Who says it (a character id); 0: the member you're talking to.</summary>
            public int speaker;
        }

        public class Talk
        {
            /// <summary>The part (an index into the file's parts) and its line number, for the reader's ?line=.</summary>
            public int part, line;
            public List<Line> lines;
        }

        public class Member
        {
            public int cid;
            /// <summary>Her name in English and as the story's message window writes it (花帆).</summary>
            public string name, ja, zone, idle;
            /// <summary>Where she stands and faces, in this project's space.</summary>
            public Vector3 at;
            public float yaw;
            public List<Talk> talks = new List<Talk>();
            /// <summary>The slugs her talks' parts index into (the file they came from).</summary>
            public string[] parts;
        }

        /// <summary>The reader on the site, where "Read this scene" goes.</summary>
        public const string ReaderBase = "https://coolguy5530.github.io/hasu-web-reader/";

        /// <summary>The Buds' eight, in npcs.json's order, with the talks for the member you walk as.</summary>
        public readonly List<Member> members = new List<Member>();
        /// <summary>The file the talks came from (npcs.json, or npcs-&lt;cid&gt;.json).</summary>
        public string source;
        readonly int player;
        readonly bool perPlayer;

        /// <summary>
        /// Where the browser's campus data is: HASU_CAMPUS_DATA, else the hasu-web-reader main checkout's, else its
        /// campus-walk worktree's (the order of hasu-campus-unity's HasuPaths), the first with npcs.json.
        /// </summary>
        public static string DataDir
        {
            get
            {
                var web = Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.Personal), "github", "hasu-web-reader");
                var dirs = new[]
                {
                    System.Environment.GetEnvironmentVariable("HASU_CAMPUS_DATA"),
                    Path.Combine(web, "public", "data", "campus"),
                    Path.Combine(web, ".claude", "worktrees", "campus-walk", "public", "data", "campus"),
                };
                return dirs.FirstOrDefault(d => !string.IsNullOrEmpty(d) && File.Exists(Path.Combine(d, "npcs.json"))) ?? dirs[1];
            }
        }

        CampusTalks(int player, bool perPlayer)
        {
            this.player = player;
            this.perPlayer = perPlayer;
        }

        /// <summary>The roster and the talks for walking as `player` (a character id); nobody without npcs.json.</summary>
        public static CampusTalks For(int player)
        {
            var roster = Path.Combine(DataDir, "npcs.json");
            var mine = Path.Combine(DataDir, $"npcs-{player}.json");
            var t = new CampusTalks(player, File.Exists(mine));
            if (!File.Exists(roster))
            {
                Debug.LogWarning($"[campus] no {roster}: nobody to meet");
                t.source = "nothing";
                return t;
            }
            var data = JObject.Parse(File.ReadAllText(roster));
            var parts = Parts(data);
            foreach (var n in data["npcs"])
            {
                var at = n["at"].Select(v => (float)v).ToArray();
                var m = new Member
                {
                    cid = (int)n["cid"], name = (string)n["name"], ja = (string)n["ja"], zone = (string)n["zone"], idle = (string)n["idle"],
                    at = new Vector3(-at[0], at[1], at[2]), yaw = -(float)n["yaw"], parts = parts, talks = Talks(n),
                };
                t.members.Add(m);
            }
            t.source = "npcs.json";
            if (t.perPlayer)
            {
                // her talks with you, matched to the roster by character id (anyone it leaves out keeps her own lines)
                var pair = JObject.Parse(File.ReadAllText(mine));
                var pairParts = Parts(pair);
                foreach (var n in pair["npcs"] ?? new JArray())
                {
                    var m = t.members.FirstOrDefault(x => x.cid == (int)n["cid"]);
                    var talks = m == null ? null : Talks(n);
                    if (talks == null || talks.Count == 0) continue;
                    m.talks = talks;
                    m.parts = pairParts;
                }
                t.source = Path.GetFileName(mine);
            }
            return t;
        }

        static string[] Parts(JObject data) => (data["parts"] ?? new JArray()).Select(p => (string)p[0]).ToArray();

        static List<Talk> Talks(JToken npc) =>
            (npc["talks"] ?? new JArray()).Select(t => new Talk
            {
                part = (int)t["p"], line = (int)t["l"],
                lines = t["lines"].Select(ParseLine).Where(l => l != null).ToList(),
            }).Where(t => t.lines.Count > 0).ToList();

        /// <summary>A line: [ja, en, motion] (npcs.ts CampusLine), with who says it (a character id) 4th where a file has it, or an object (ja, en, motion, speaker or cid).</summary>
        static Line ParseLine(JToken l)
        {
            if (l is JArray a && a.Count > 0)
                return new Line
                {
                    ja = (string)a[0], en = a.Count > 1 ? (string)a[1] : null, motion = a.Count > 2 ? (string)a[2] : null,
                    speaker = a.Count > 3 ? Speaker(a[3]) : 0,
                };
            if (l is JObject o)
                return new Line
                {
                    ja = (string)o["ja"], en = (string)o["en"], motion = (string)o["motion"],
                    speaker = Speaker(o["speaker"] ?? o["cid"]),
                };
            return null;
        }

        static int Speaker(JToken v) => v == null || v.Type == JTokenType.Null ? 0 : v.Type == JTokenType.Integer ? (int)v : int.TryParse((string)v, out var c) ? c : 0;

        public Member Of(int cid) => members.FirstOrDefault(m => m.cid == cid);

        /// <summary>The name the message window writes over a line (her own, or yours on your lines).</summary>
        public string NameOn(Member her, Line line) => line.speaker == 0 ? her.ja : Of(line.speaker)?.ja ?? her.ja;

        /// <summary>Which of her talks comes next: kept in PlayerPrefs (per pair with per-player talks), so coming back to her goes on.</summary>
        public Talk NextTalk(Member her)
        {
            if (her.talks.Count == 0) return null;
            var key = perPlayer ? $"campus.talk.{player}.{her.cid}" : $"campus.talk.{her.cid}";
            int i = PlayerPrefs.GetInt(key, 0) % her.talks.Count;
            PlayerPrefs.SetInt(key, (i + 1) % her.talks.Count);
            PlayerPrefs.Save();
            return her.talks[i];
        }

        /// <summary>The reader at a talk's first line (npcs.ts readerLink).</summary>
        public static string ReaderLink(Member her, Talk talk)
        {
            var slug = talk.part >= 0 && talk.part < her.parts.Length ? her.parts[talk.part] : null;
            return slug == null ? ReaderBase : $"{ReaderBase}?story={Uri.EscapeDataString(slug)}&line={talk.line}";
        }
    }
}
