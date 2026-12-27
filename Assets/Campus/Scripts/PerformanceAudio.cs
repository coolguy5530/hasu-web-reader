using System;
using System.IO;
using UnityEngine;
using UnityEngine.Networking;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>Play mode follows the audio cursor. The fixed-rate clip test supplies the same
    /// clock in game time, since batch Unity can draw much faster or slower than real time.</summary>
    public interface IPerformanceTrack : IDisposable
    {
        // Zero length while preparing, position == length at the end.
        (float position, float length) Read();
    }

    /// <summary>
    /// One local file, loaded on demand. Neither the track nor a film is in the project. A song may be a segment of it:
    /// from `start` (s) for `length` (0: to the file's end), its clock counting from the segment's start. A long file (a
    /// whole concert's recording: 70 minutes would be about 1.5 GB as PCM) is streamed, decoded as it plays, instead of
    /// decoded whole on load.
    /// </summary>
    public sealed class PerformanceAudio : IPerformanceTrack
    {
        /// <summary>
        /// Files larger than this are streamed unless asked otherwise: about 8 minutes of Ogg at 128 kbit/s, 90 MB as
        /// 16-bit stereo PCM (Hikari's 4:48 Ogg is 3.9 MB, decoded whole).
        /// </summary>
        public const long StreamAbove = 8 << 20;

        UnityWebRequest request;
        readonly Camera camera;
        readonly float offset, segment;
        AudioClip clip;
        AudioSource source;
        AudioListener listener;
        double start;
        float deadline, end;
        int previousSample;
        bool loaded;

        public static string HikariPath => HasuPaths.PerformanceMedia("hikari.ogg");

        /// <summary>Whether this track streams its file.</summary>
        public bool Streams { get; }

        public PerformanceAudio(Camera camera, string path, float start = 0, float length = 0, bool? stream = null)
        {
            if (!File.Exists(path)) throw new FileNotFoundException("Missing performance track", path);
            if (start < 0 || length < 0) throw new ArgumentOutOfRangeException(nameof(start), "A segment can't start or last below zero");
            this.camera = camera;
            offset = start;
            segment = length;
            Streams = stream ?? new FileInfo(path).Length > StreamAbove;
            var type = path.EndsWith(".wav", StringComparison.OrdinalIgnoreCase) ? AudioType.WAV : AudioType.OGGVORBIS;
            request = UnityWebRequestMultimedia.GetAudioClip(new Uri(Path.GetFullPath(path)).AbsoluteUri, type);
            if (Streams) ((DownloadHandlerAudioClip)request.downloadHandler).streamAudio = true;
            request.SendWebRequest();
        }

        public (float position, float length) Read()
        {
            if (!source)
            {
                // (from the first read: the session doesn't read while the show prepares, which may take longer than this)
                if (deadline == 0) deadline = Time.realtimeSinceStartup + 30;
                if (Time.realtimeSinceStartup > deadline) throw new IOException("Timed out preparing the track");
                if (!loaded)
                {
                    if (!request.isDone) return default;
                    if (request.result != UnityWebRequest.Result.Success) throw new IOException(request.error);
                    clip = DownloadHandlerAudioClip.GetContent(request);
                    loaded = true;
                    // (a streamed clip reads from the request's buffer as it plays: kept until Dispose)
                    if (!Streams)
                    {
                        request.Dispose();
                        request = null;
                    }
                }
                if (!clip || clip.loadState == AudioDataLoadState.Failed) throw new IOException("Could not decode the track");
                if (clip.loadState == AudioDataLoadState.Loading) return default;
                if (clip.samples == 0 || clip.frequency == 0) throw new IOException("Empty track");
                if (offset >= clip.length) throw new IOException($"The song starts at {offset:F1} s, after the track's end");
                end = segment > 0 ? Mathf.Min(offset + segment, clip.length) : clip.length;

                // Stage 38's listener is on DebugCamera, which the walk disables.
                if (!Object.FindObjectOfType<AudioListener>()) listener = camera.gameObject.AddComponent<AudioListener>();
                source = camera.gameObject.AddComponent<AudioSource>();
                source.playOnAwake = false;
                source.spatialBlend = 0;
                source.clip = clip;
                if (offset > 0) source.timeSamples = (int)(offset * clip.frequency);
                start = AudioSettings.dspTime + 0.15;
                deadline = Time.realtimeSinceStartup + 3;
                source.PlayScheduled(start);
            }
            int sample = source.timeSamples;
            float length = end - offset;
            if (!source.isPlaying && AudioSettings.dspTime >= start)
            {
                if (AudioSettings.dspTime < start + length - 0.1)
                    throw new IOException("Audio playback stopped early");
                return (length, length);
            }
            float position = (float)sample / clip.frequency - offset;
            // (a segment's end: the file plays on past it)
            if (segment > 0 && position >= length)
            {
                source.Stop();
                return (length, length);
            }
            if (sample != previousSample)
            {
                previousSample = sample;
                deadline = Time.realtimeSinceStartup + 3;
            }
            else if (Time.realtimeSinceStartup > deadline) throw new IOException("Playback stalled");
            // (before the scheduled start the cursor is still on the segment's first sample)
            return (Mathf.Max(0, position), length);
        }

        public void Dispose()
        {
            if (source)
            {
                source.Stop();
                source.clip = null;
                Object.Destroy(source);
            }
            if (listener)
            {
                listener.enabled = false;
                Object.Destroy(listener);
            }
            if (clip) Object.Destroy(clip);
            // (last: a streamed clip plays from its buffer)
            if (request != null)
            {
                request.Abort();
                request.Dispose();
                request = null;
            }
        }
    }
}
