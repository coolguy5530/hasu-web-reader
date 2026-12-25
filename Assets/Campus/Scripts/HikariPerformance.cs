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
        public string ScreenDirectory { get; set; }
        public Func<Camera, IPerformanceTrack> OpenTrack = cam => new PerformanceAudio(cam, PerformanceAudio.HikariPath);
        public bool Active => track != null;
        public float Seconds { get; private set; }
        public float Duration { get; private set; }
        public string Error => Time.unscaledTime < errorUntil ? message : null;

        CampusBootstrap walk;
        Camera cam;
        IPerformanceTrack track;
        HikariField field;
        readonly List<Renderer> hidden = new List<Renderer>();
        bool followEnabled, held, dragging;
        Vector3 at;
        Quaternion rotation;
        float turn, tilt, zoom, errorUntil;
        string message;

        void Awake() => ScreenDirectory = HasuPaths.PerformanceMedia("hikari-screens");

        internal bool Begin(CampusBootstrap campus)
        {
            if (Active) return false;
            errorUntil = 0;
            walk = campus;
            cam = walk.Follow.GetComponent<Camera>();
            at = cam.transform.position;
            rotation = cam.transform.rotation;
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
                field.Build(Flowers, cam, ScreenDirectory);
                View();
                return true;
            }
            catch (Exception e) { Fail(e); return false; }
        }

        void LateUpdate()
        {
            if (!Active) return;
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
            turn = Clamp(turn + yawDegrees, -46, 46);
            tilt = Clamp(tilt + pitchDegrees, -9, 24);
            zoom = Clamp(zoom + distance, -4, 6);
        }

        void View()
        {
            // Keep the deck fixed in the shot across both looks. An audience-side arc
            // avoids the wall and leaves room for the two speakers beside the deck.
            float t = Seconds;
            var orbit = Quaternion.Euler(16 + tilt + 3 * Sin(t * 0.17f), turn + 12 * Sin(t * 0.11f - 1), 0);
            var focus = Vector3.up * 1.05f;
            var offset = orbit * Vector3.back * (13 + zoom + 0.8f * Cos(t * 0.24f));
            cam.transform.SetPositionAndRotation(transform.TransformPoint(focus + offset), transform.rotation * orbit);
            field.Draw(t, Duration);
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
            field?.Dispose();
            field = null;
            foreach (var r in hidden) if (r) r.forceRenderingOff = false;
            hidden.Clear();
            if (cam) cam.transform.SetPositionAndRotation(at, rotation);
            if (walk && walk.Follow) walk.Follow.enabled = followEnabled;
            if (walk && walk.Player) walk.Player.held = held;
            Seconds = Duration = 0;
        }

        void OnDisable() => Leave();
    }
}
