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

    /// <summary>One local file, loaded on demand. Neither the track nor a film is in the project.</summary>
    public sealed class PerformanceAudio : IPerformanceTrack
    {
        UnityWebRequest request;
        readonly Camera camera;
        AudioClip clip;
        AudioSource source;
        AudioListener listener;
        double start;
        float deadline;
        int previousSample;

        public static string HikariPath => HasuPaths.PerformanceMedia("hikari.ogg");

        public PerformanceAudio(Camera camera, string path)
        {
            if (!File.Exists(path)) throw new FileNotFoundException("Missing performance track", path);
            this.camera = camera;
            var type = path.EndsWith(".wav", StringComparison.OrdinalIgnoreCase) ? AudioType.WAV : AudioType.OGGVORBIS;
            request = UnityWebRequestMultimedia.GetAudioClip(new Uri(Path.GetFullPath(path)).AbsoluteUri, type);
            request.SendWebRequest();
            deadline = Time.realtimeSinceStartup + 30;
        }

        public (float position, float length) Read()
        {
            if (!source)
            {
                if (Time.realtimeSinceStartup > deadline) throw new IOException("Timed out preparing the track");
                if (request != null)
                {
                    if (!request.isDone) return default;
                    if (request.result != UnityWebRequest.Result.Success) throw new IOException(request.error);
                    clip = DownloadHandlerAudioClip.GetContent(request);
                    request.Dispose();
                    request = null;
                }
                if (!clip || clip.loadState == AudioDataLoadState.Failed) throw new IOException("Could not decode the track");
                if (clip.loadState == AudioDataLoadState.Loading) return default;
                if (clip.samples == 0 || clip.frequency == 0) throw new IOException("Empty track");

                // Stage 38's listener is on DebugCamera, which the walk disables.
                if (!Object.FindObjectOfType<AudioListener>()) listener = camera.gameObject.AddComponent<AudioListener>();
                source = camera.gameObject.AddComponent<AudioSource>();
                source.playOnAwake = false;
                source.spatialBlend = 0;
                source.clip = clip;
                start = AudioSettings.dspTime + 0.15;
                deadline = Time.realtimeSinceStartup + 3;
                source.PlayScheduled(start);
            }
            int sample = source.timeSamples;
            if (!source.isPlaying && AudioSettings.dspTime >= start)
            {
                if (AudioSettings.dspTime < start + clip.length - 0.1)
                    throw new IOException("Audio playback stopped early");
                return (clip.length, clip.length);
            }
            if (sample != previousSample)
            {
                previousSample = sample;
                deadline = Time.realtimeSinceStartup + 3;
            }
            else if (Time.realtimeSinceStartup > deadline) throw new IOException("Playback stalled");
            return ((float)sample / clip.frequency, clip.length);
        }

        public void Dispose()
        {
            if (request != null)
            {
                request.Abort();
                request.Dispose();
                request = null;
            }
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
        }
    }
}
