using System;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Timeline;
using UnityEngine.Video;

// One of the game's song-timeline classes (Core.dll, 5.1.0 dump.cs), fields only (M17b): TimelineTypes.cs has the
// rest and says what they're for.
namespace Inspix.Timeline
{
    /// <summary>A follow spot: the fixture at the track's name, turned onto members (LightLookAtTrack, 13145).</summary>
    [TrackClipType(typeof(LightLookAtClip))]
    public sealed class LightLookAtTrack : TrackAsset
    {
        [SerializeField] int avatarCostumeId;
        /// <summary>The character id the old single-bone clips follow.</summary>
        public int AvatarCostumeId => avatarCostumeId;
    }
}
