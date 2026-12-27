using System;
using System.Collections.Generic;
using UnityEngine;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// Where shows can start: each venue is a place (CampusBootstrap.Place), a volume she must stand in, and its shows.
    /// A place registers its venues when it loads (the campus: Hikari at the amphitheater and The Buds at their stage; the
    /// 1st music hall: its four concerts) and they go when it's unloaded.
    /// </summary>
    public sealed class PerformanceVenues
    {
        public sealed class Venue
        {
            public string Id, Place, Name;
            public Func<Vector3, bool> InReach;
            public readonly List<IPerformanceShow> Shows = new List<IPerformanceShow>();
            /// <summary>What the venue belongs to (its stage): once that's destroyed, the venue is out of reach.</summary>
            public Object Owner;
            /// <summary>
            /// How a song picked here starts, where the session's own Begin isn't enough (the 1st music hall: a concert of
            /// another of the hall's versions reloads the hall in its version first, D7): true if it took the song over.
            /// </summary>
            public Func<IPerformanceShow, int, bool> Start;
            internal bool Alive => ReferenceEquals(Owner, null) || Owner;
        }

        readonly List<Venue> venues = new List<Venue>();
        public IReadOnlyList<Venue> All => venues;

        public Venue Add(string id, string place, string name, Func<Vector3, bool> inReach, Object owner, params IPerformanceShow[] shows)
        {
            Remove(id);
            var venue = new Venue { Id = id, Place = place, Name = name, InReach = inReach, Owner = owner };
            venue.Shows.AddRange(shows);
            venues.Add(venue);
            return venue;
        }

        public void Remove(string id) => venues.RemoveAll(v => v.Id == id);

        /// <summary>Every venue of a place (it's being unloaded).</summary>
        public void RemovePlace(string place) => venues.RemoveAll(v => v.Place == place);

        /// <summary>The venue in reach of a point in a place (with a show that has songs), or null.</summary>
        public Venue At(string place, Vector3 at)
        {
            foreach (var v in venues)
                if (v.Place == place && v.Alive && v.Shows.Exists(s => s.Songs.Count > 0) && v.InReach(at)) return v;
            return null;
        }

        /// <summary>The first show of a kind at any venue (a test reaching Hikari's), or null.</summary>
        public T Find<T>() where T : class, IPerformanceShow
        {
            foreach (var v in venues)
                if (v.Alive)
                    foreach (var s in v.Shows)
                        if (s is T t) return t;
            return null;
        }
    }
}
