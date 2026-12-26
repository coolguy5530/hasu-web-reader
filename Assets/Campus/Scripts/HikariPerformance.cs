using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using static UnityEngine.Mathf;

namespace HasuCampus
{
    /// <summary>A spectator view tied to the amphitheater. The campus remains loaded throughout.</summary>
    public sealed class HikariPerformance : MonoBehaviour
    {
        internal Texture Flowers;
        public string DancePath { get; set; }
        public bool Preparing => dance != null && !dance.Ready;
        public int PerformerCount => dance?.Count ?? 0;
        public string CreditDirectory { get; set; }
        public Func<Camera, IPerformanceTrack> OpenTrack = cam => new PerformanceAudio(cam, PerformanceAudio.HikariPath);
        public bool Active => track != null;
        public float Seconds { get; private set; }
        public float Duration { get; private set; }
        public string Error => Time.unscaledTime < errorUntil ? message : null;

        CampusBootstrap walk;
        Camera cam;
        IPerformanceTrack track;
        HikariField field;
        HikariDance dance;
        Coroutine loading;
        readonly List<Renderer> hidden = new List<Renderer>();
        bool followEnabled, held, dragging;
        Vector3 at;
        Quaternion rotation;
        float turn, tilt, zoom, lastInput, walkLens, errorUntil;
        string message;

        void Awake()
        {
            CreditDirectory = HasuPaths.PerformanceMedia("hikari-credits");
            DancePath = HasuPaths.PerformanceMedia("hikari-dance.bin");
        }

        internal bool Begin(CampusBootstrap campus)
        {
            if (Active) return false;
            errorUntil = 0;
            walk = campus;
            cam = walk.Follow.GetComponent<Camera>();
            at = cam.transform.position;
            rotation = cam.transform.rotation;
            walkLens = cam.fieldOfView;
            followEnabled = walk.Follow.enabled;
            held = walk.Player.held;
            try
            {
                track = OpenTrack(cam);
                walk.Follow.enabled = false;
                walk.Player.StandStill();
                walk.Player.held = true;
                foreach (var r in walk.Player.GetComponentsInChildren<Renderer>(true))
                {
                    if (r.forceRenderingOff) continue;
                    r.forceRenderingOff = true;
                    hidden.Add(r);
                }
                turn = tilt = zoom = 0;
                dragging = false;
                field = new HikariField(cam, transform);
                field.Build(Flowers, CreditDirectory);
                dance = HikariDance.Open(transform, DancePath);
                if (dance != null) loading = StartCoroutine(dance.Load());
                View();
                return true;
            }
            catch (Exception e) { Fail(e); return false; }
        }

        void LateUpdate()
        {
            if (!Active || Preparing) return;
            try
            {
                (Seconds, Duration) = track.Read();
                if (Duration > 0 && Seconds >= Duration) { Leave(); return; }
                if (Input.GetMouseButtonDown(0) || Input.GetMouseButtonDown(1)) dragging = !walk.Hud.PointerOnUi();
                if (!Input.GetMouseButton(0) && !Input.GetMouseButton(1)) dragging = false;
                if (dragging) MoveView(Input.GetAxis("Mouse X") * 4, -Input.GetAxis("Mouse Y") * 3, 0);
                if (Input.mouseScrollDelta.y != 0 && !walk.Hud.PointerOnUi()) MoveView(0, 0, -Input.mouseScrollDelta.y);
                View();
            }
            catch (Exception e) { Fail(e); }
        }

        public void MoveView(float yawDegrees, float pitchDegrees, float distance)
        {
            float weight = InputWeight;
            turn = Clamp(turn * weight + yawDegrees, -42, 42);
            tilt = Clamp(tilt * weight + pitchDegrees, -10, 24);
            zoom = Clamp(zoom * weight + distance, -2, 6);
            lastInput = Seconds;
        }

        // Keep the audience's adjustment while dragging, then ease back to the song.
        float InputWeight => SmoothStep(1, 0, (Seconds - lastInput - 1.5f) / 1.5f);

        void View()
        {
            var shot = HikariCamera.Sample(Seconds, field.HasCredits);
            float weight = InputWeight;
            shot.Apply(cam, transform, turn * weight, tilt * weight, zoom * weight);
            dance?.Draw(Seconds);
            field.Draw(Seconds);
        }

        void Fail(Exception e)
        {
            Debug.LogWarning("[campus] Hikari performance: " + e);
            Leave();
            message = e is FileNotFoundException ? "Music missing. Add Local/hikari.ogg." : "Couldn’t play Hikari.";
            errorUntil = Time.unscaledTime + 4;
        }

        public void Leave()
        {
            if (!Active) return;
            track.Dispose();
            track = null;
            if (loading != null) StopCoroutine(loading);
            loading = null;
            dance?.Dispose();
            dance = null;
            field?.Dispose();
            field = null;
            foreach (var r in hidden) if (r) r.forceRenderingOff = false;
            hidden.Clear();
            if (cam)
            {
                cam.transform.SetPositionAndRotation(at, rotation);
                cam.fieldOfView = walkLens;
            }
            if (walk && walk.Follow) walk.Follow.enabled = followEnabled;
            if (walk && walk.Player) walk.Player.held = held;
            Seconds = Duration = 0;
        }

        void OnDisable() => Leave();
    }
}
