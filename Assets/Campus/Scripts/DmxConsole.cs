using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Inspix.Dmx;
using Inspix.Dmx.Timeline;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Timeline;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// The venue's moving lights during a song (M17b): the game's Inspix.Dmx lighting console, played from the song
    /// timeline's own cues (FixtureSequenceTrack clips naming the FixtureCues under the track's bound object) on the venue's
    /// own fixtures (stage 38's; since M17c the 2nd music hall's. Fixture: each property's default and range, its gobo and
    /// beam textures; its setter: the pan/tilt transforms, the BeamCylinder cone, the BeamDecal pool, the Densyoku meshes,
    /// the 2nd hall's laser fans), all read from the stubs
    /// (GameScripts/DmxTypes.cs). The cue playback is a port of hasu-web-reader's src/live/dmx.ts (the game's
    /// FixtureSequenceMixerBehaviour.ProcessFrame 0x4FCBA28, FixtureCue.PlayCues 0x4FB1850, WeightData 0x4FB69B8 /
    /// 0x4FB2BB0, Fixture.AddProgrammerValue 0x4FB0254, EffectLayerData.GetValue 0x4FB29DC; RVAs in the 5.1.0
    /// libil2cpp.so, its comments say what each does), on its fixed 1/60 s frame grid; the drawing is the game's
    /// FixturePropertySetter.LateUpdate (0x4FC3C30) as dmxRender.ts ports it, but onto the game's own renderers and
    /// shaders: the cone's and the pool's materials (copies for the show), transforms and renderers, and the shader globals
    /// global_BeamIntensity / global_GoboIntensity. The waveforms come from the client APK (tools/make_dmx_forms.py →
    /// Local/dmx_forms.json, Unity's own AnimationCurve evaluating them).
    ///
    /// Left out, as the user decided (2026-12-25): the VolumetricLightBeam variant (Tech Salad VLB, a paid asset) — those
    /// moments play on the game's own cones; and the lens flares (their prefab is in the APK, not the bundles).
    /// Dispose puts every material, renderer, transform and global back as the scene had them.
    /// </summary>
    public sealed class DmxConsole : IDisposable
    {
        const int NProps = 77; // FixtureEnums.CategoryCount (7) × PropertyCountPerCategory (11)
        const float FltEpsilon = 1.1920929e-7f;
        const double Frame = 1 / 60.0;
        const double CoarseFrame = 1 / 15.0;
        const double CatchUpSeconds = 2;
        static readonly int BeamIntensity = Shader.PropertyToID("global_BeamIntensity");
        static readonly int GoboIntensity = Shader.PropertyToID("global_GoboIntensity");

        /// <summary>FixturePropertyLayer.GetIndex (0x4FBF4F4)</summary>
        static int Pidx(int p) => p / 100 * 11 + p % 100 - 12;
        static float Clamp01(float x) => x > 1 ? 1 : x >= 0 ? x : 0;
        static double Clamp01(double x) => x > 1 ? 1 : x >= 0 ? x : 0;
        static double EaseIn(double x) => x * x * (3 - 2 * x);
        static int RoundEven(double x) => (int)Math.Round(x, MidpointRounding.ToEven);
        /// <summary>Color32 round trip (FixturePropertySetter.SetColor, 0x4FC500C)</summary>
        static float C32(float x) => Mathf.Round(Mathf.Clamp01(x) * 255) / 255;

        // ------------------------------------------------------------------ the fixtures

        /// <summary>One FixturePropertyLayer: values clamped to the fixture's ranges, lazily initialized.</summary>
        sealed class Layer
        {
            public readonly float[] v = new float[NProps];
            public readonly bool[] init = new bool[NProps];
            readonly Head fx;
            readonly Func<int, float> initGetter;
            public Layer(Head fx, Func<int, float> initGetter) { this.fx = fx; this.initGetter = initGetter; }
            public float Get(int p)
            {
                int i = Pidx(p);
                if (!init[i]) { v[i] = initGetter(p); init[i] = true; }
                return v[i];
            }
            public void Set(int p, double value)
            {
                int i = Pidx(p);
                double min = fx.rMin[i], len = fx.rLen[i];
                double n = Math.Abs(len) < FltEpsilon ? 0 : Clamp01((value - min) / len);
                v[i] = (float)(min + len * n);
                init[i] = true;
            }
            public void Reset(int p)
            {
                int i = Pidx(p);
                v[i] = initGetter(p);
                init[i] = true;
            }
            /// <summary>FlushValue reads the stored value as is.</summary>
            public void Flush(int p) => fx.Apply(p, v[Pidx(p)], this);
        }

        /// <summary>What the setter holds (FixturePropertySetter.PropertyCache + its own fields): what gets drawn.</summary>
        sealed class SetterState
        {
            public float pan, tilt, roll, r, g, b, dim;
            public float[] beamScale = new float[5], goboScale = new float[8];
            public float beamBaseMapFactor, goboBaseMapFactor, strobeSwitch, strobeSpeed, fresnel, zoomAtten, rangeAtten;
            public float[] rootBoost = new float[3];
            public float goboAlpha;
            public int goboSrcBlend;
            public int beamTexG1, beamTexG2, goboTex1, goboTex2;
            public float rollAngle;
            public int rotateFrame = -1;
            public Texture beamTex, goboTex;
            public int[] last = { -1, -1, -1, -1 };
        }

        public enum Kind { Beam, Color, Laser }

        /// <summary>A fixture: the game's Fixture state (both layers) and its setter's, and the scene objects it draws on.</summary>
        sealed class Head
        {
            public int id;
            public Kind kind;
            public Fixture fixture;
            public FixturePropertySetter setter;
            public BasePropertySetter panTilt;
            public readonly Layer prog, eff;
            public readonly Dictionary<int, float> fadeStart = new Dictionary<int, float>();
            public HashSet<int> changedThis = new HashSet<int>(), changedPrev = new HashSet<int>();
            public SetterState s;
            public readonly float[] rMin = new float[NProps], rLen = new float[NProps], def = new float[NProps];
            public int frame;
            public double dt;
            public int aimWrites;
            /// <summary>The ranges the texture indices use (FixturePropertySetter.GetArrayIndex): "gobo1BeamBaseTexture" and codes.</summary>
            readonly RangedFloat gobo1Beam;

            public Head(Fixture f, FixturePropertySetter setter, BasePropertySetter panTilt, Kind kind)
            {
                fixture = f;
                id = f.FixtureId;
                this.setter = setter;
                this.panTilt = panTilt;
                this.kind = kind;
                gobo1Beam = f.Gobo1BeamBaseTexture;
                for (int c = 1; c <= 6; c++)
                    for (int k = 1; k <= 11; k++)
                    {
                        int p = c * 100 + k, i = Pidx(p);
                        var r = Range(p);
                        rMin[i] = r.min;
                        rLen[i] = r.len;
                        def[i] = DefaultValue(p);
                    }
                prog = new Layer(this, p => def[Pidx(p)]);
                eff = new Layer(this, p => prog.Get(p));
                ResetSetter();
            }

            /// <summary>Fixture.GetDefaultPropertyRange: (value, min, length); colours 0..1; 609 a BlendMode over 0..10.</summary>
            public (float value, float min, float len) Range(int p)
            {
                if (p >= 301 && p <= 303) return (0, 0, 1);
                if (p == 609)
                {
                    // GetDefaultPropertyRange (0x4FAF68C): RangedFloat(blend, 0, Fixture.blendModeMax = 10)
                    float blend = fixture.GoboSrcColorBlendMode;
                    return (Mathf.Clamp01(blend / 10f), 0, 10);
                }
                var rf = fixture.Range(p);
                return rf.HasValue ? (rf.Value.Value, rf.Value.Min, rf.Value.Length) : (0, 0, 0);
            }

            /// <summary>Fixture.GetDefaultProperty (0x4FAF478): the field's remapped value, colours as stored.</summary>
            public float DefaultValue(int p)
            {
                if (p >= 301 && p <= 303) return fixture.DefaultColor[p - 301];
                var r = Range(p);
                return r.min + r.value * r.len;
            }

            int Index(int count, (float value, float min, float len) r, float value)
            {
                if (count == 0) return 0;
                float n = Mathf.Abs(r.len) < FltEpsilon ? 0 : Clamp01((value - r.min) / r.len);
                return Math.Max(0, Math.Min(count - 1, (int)Math.Floor(n * count)));
            }

            (float, float, float) Gobo1BeamRange => (gobo1Beam.Value, gobo1Beam.Min, gobo1Beam.Length);

            /// <summary>Fixture.Start → ApplyAllDefaultValues: every property's default sent to the setter.</summary>
            public void ResetSetter()
            {
                float D(int p) => DefaultValue(p);
                s = new SetterState
                {
                    pan = D(201), tilt = D(202), roll = D(203), r = D(301), g = D(302), b = D(303), dim = D(101),
                    beamScale = new[] { D(403), D(404), D(405), D(401), D(402) },
                    goboScale = new[] { D(403), D(404), D(405), D(401), D(602), D(603), D(604), D(605) },
                    beamBaseMapFactor = fixture.BeamBaseMapFactor, goboBaseMapFactor = D(606),
                    strobeSwitch = D(502), strobeSpeed = D(503), fresnel = D(505), zoomAtten = D(506), rangeAtten = D(507),
                    rootBoost = new[] { D(509), D(510), D(511) },
                    goboAlpha = D(607), goboSrcBlend = RoundEven(D(609)),
                };
                s.beamTexG1 = Index(fixture.Gobo1BeamTextures.Length, Gobo1BeamRange, D(608));
                s.beamTexG2 = Index(fixture.BeamTextures.Length, Range(501), D(601));
                s.goboTex1 = Index(fixture.Gobo1Textures.Length, Range(608), D(608));
                s.goboTex2 = Index(fixture.GoboTextures.Length, Range(601), D(601));
                LateUpdate();
            }

            /// <summary>Segment start (FixtureCue.Prepare, 0x4FB243C): programmer values back to the defaults.</summary>
            public void Prepare()
            {
                Array.Clear(prog.init, 0, NProps);
                Array.Clear(eff.init, 0, NProps);
                for (int c = 1; c <= 6; c++) for (int k = 1; k <= 11; k++) prog.Reset(c * 100 + k);
                fadeStart.Clear();
                changedThis.Clear();
                changedPrev.Clear();
            }

            /// <summary>The setter call a flush makes (FixturePropertyLayer.InitPropertySetters).</summary>
            public void Apply(int p, float v, Layer layer)
            {
                switch (p)
                {
                    case 101: s.dim = v; break;
                    case 201: s.pan = v; aimWrites++; break;
                    case 202: s.tilt = v; aimWrites++; break;
                    case 203: s.roll = v; break;
                    case 301: s.r = v; break;
                    case 302: s.g = v; break;
                    case 303: s.b = v; break;
                    case 401:
                    {
                        // FixturePropertyLayer.SetBeamZoom (0x4FC0154)
                        SetBeamRange(layer);
                        SetGoboZoom(layer);
                        var z = Range(401);
                        var m = Range(606);
                        float n = Mathf.Abs(z.len) < FltEpsilon ? 0 : Clamp01((v - z.min) / z.len);
                        s.goboBaseMapFactor = m.min + m.len * (1 - n);
                        break;
                    }
                    case 402: case 403: case 404: case 405: SetBeamRange(layer); break;
                    case 501: s.beamTexG2 = Index(fixture.BeamTextures.Length, Range(501), v); break;
                    case 502: s.strobeSwitch = v; break;
                    case 503: s.strobeSpeed = v; break;
                    case 504:
                        // InternalSetBeamRotateSpeed (0x4FC32F8): once per frame
                        if (s.rotateFrame != frame) s.rollAngle += (float)(dt * v * 0.3);
                        s.rotateFrame = frame;
                        break;
                    case 505: s.fresnel = v; break;
                    case 506: s.zoomAtten = v; break;
                    case 507: s.rangeAtten = v; break;
                    case 509: s.rootBoost[0] = v; break;
                    case 510: s.rootBoost[1] = v; break;
                    case 511: s.rootBoost[2] = v; break;
                    case 601:
                        // SetGobo2BaseTexture (0x4FBFECC)
                        s.goboTex2 = Index(fixture.GoboTextures.Length, Range(601), v);
                        s.beamTexG2 = Index(fixture.BeamTextures.Length, Range(501), v);
                        break;
                    case 602: case 603: case 604: case 605: SetGoboZoom(layer); break;
                    case 607: s.goboAlpha = v; break;
                    case 608:
                        // SetGobo1BaseTexture (0x4FBFC40)
                        s.goboTex1 = Index(fixture.Gobo1Textures.Length, Range(608), v);
                        s.beamTexG1 = Index(fixture.Gobo1BeamTextures.Length, Gobo1BeamRange, v);
                        break;
                    case 609: s.goboSrcBlend = RoundEven(v); break;
                }
            }

            void SetBeamRange(Layer l)
            {
                var b = s.beamScale;
                b[0] = l.Get(403); b[1] = l.Get(404); b[2] = l.Get(405); b[3] = l.Get(401); b[4] = l.Get(402);
            }

            void SetGoboZoom(Layer l)
            {
                var g = s.goboScale;
                g[0] = l.Get(403); g[1] = l.Get(404); g[2] = l.Get(405); g[3] = l.Get(401);
                g[4] = l.Get(602); g[5] = l.Get(603); g[6] = l.Get(604); g[7] = l.Get(605);
            }

            /// <summary>
            /// The texture part of FixturePropertySetter.LateUpdate: re-assign changed indices, gobo1 then gobo2
            /// (UpdateTextures, 0x4FC4C00: nothing for an empty list, else the slot as is).
            /// </summary>
            public void LateUpdate()
            {
                Texture Pick(Texture[] list, int i, Texture cur) => list.Length > 0 ? (i < list.Length ? list[i] : null) : cur;
                if (s.beamTexG1 != s.last[0]) s.beamTex = Pick(fixture.Gobo1BeamTextures, s.beamTexG1, s.beamTex);
                if (s.beamTexG2 != s.last[1]) s.beamTex = Pick(fixture.BeamTextures, s.beamTexG2, s.beamTex);
                if (s.goboTex1 != s.last[2]) s.goboTex = Pick(fixture.Gobo1Textures, s.goboTex1, s.goboTex);
                if (s.goboTex2 != s.last[3]) s.goboTex = Pick(fixture.GoboTextures, s.goboTex2, s.goboTex);
                s.last[0] = s.beamTexG1; s.last[1] = s.beamTexG2; s.last[2] = s.goboTex1; s.last[3] = s.goboTex2;
            }

            /// <summary>Fixture.AddProgrammerValue (0x4FB0254)</summary>
            public void AddProgrammerValue(int p, float value, double weight, bool categoryOrIndividual)
            {
                double baseValue;
                bool cache = false;
                if (categoryOrIndividual && changedPrev.Contains(p))
                {
                    baseValue = fadeStart.TryGetValue(p, out var f) ? f : 0;
                    cache = true;
                }
                else baseValue = prog.Get(p);
                double w = weight >= 0 ? Math.Min(weight, 1) : 0;
                double nv = baseValue + w * (value - baseValue);
                prog.Set(p, nv);
                if (cache) SetFadeStart(p, (float)nv);
            }

            /// <summary>Fixture.AddEffectValue (0x4FB0E2C)</summary>
            public void AddEffectValue(int p, double value, double weight)
            {
                double nv = eff.Get(p) + (value - prog.Get(p)) * weight;
                eff.Set(p, nv);
                SetFadeStart(p, (float)nv);
            }

            void SetFadeStart(int p, float v)
            {
                fadeStart[p] = v;
                changedThis.Add(p);
            }

            /// <summary>Fixture.UpdateFrameChangesEffectProps (0x4FB0C88)</summary>
            public void SwapEffectChanges()
            {
                var t = changedPrev;
                changedPrev = changedThis;
                changedThis = t;
                changedThis.Clear();
            }

            public SetterState Clone() => new SetterState
            {
                pan = s.pan, tilt = s.tilt, roll = s.roll, r = s.r, g = s.g, b = s.b, dim = s.dim,
                beamScale = (float[])s.beamScale.Clone(), goboScale = (float[])s.goboScale.Clone(),
                beamBaseMapFactor = s.beamBaseMapFactor, goboBaseMapFactor = s.goboBaseMapFactor, strobeSwitch = s.strobeSwitch,
                strobeSpeed = s.strobeSpeed, fresnel = s.fresnel, zoomAtten = s.zoomAtten, rangeAtten = s.rangeAtten,
                rootBoost = (float[])s.rootBoost.Clone(), goboAlpha = s.goboAlpha, goboSrcBlend = s.goboSrcBlend,
                beamTexG1 = s.beamTexG1, beamTexG2 = s.beamTexG2, goboTex1 = s.goboTex1, goboTex2 = s.goboTex2,
                rollAngle = s.rollAngle, rotateFrame = s.rotateFrame, beamTex = s.beamTex, goboTex = s.goboTex, last = (int[])s.last.Clone(),
            };
        }

        // ------------------------------------------------------------------ the cues

        /// <summary>A FixtureSequenceTrack clip in Root time (dmx.ts ClipJson).</summary>
        sealed class Clip
        {
            public double s0, s1, clipIn, timeScale, mixIn, mixOut;
            public int cue;
            public double speedScale, sync, fadePosition, fadeColor, fadeFocus;
            public (int fx, int p, double s)[] individualFade, individualDelay;
        }

        /// <summary>WeightData (0x4FB69B8 Create, 0x4FB2BB0 GetWeight)</summary>
        sealed class Weight
        {
            public readonly double def, pos, col, foc, cur;
            readonly (int fx, int p, double w)[] ind;
            readonly (int fx, int p, double s)[] delays;
            public bool fadeIn = true;
            public bool ci;
            readonly bool simple;

            public Weight(double time, Clip c, double w)
            {
                def = w;
                pos = c.fadePosition > 0 ? time / c.fadePosition : 0;
                col = c.fadeColor > 0 ? time / c.fadeColor : 0;
                foc = c.fadeFocus > 0 ? time / c.fadeFocus : 0;
                ind = c.individualFade.Where(f => f.s != 0).Select(f => (f.fx, f.p, time / f.s)).ToArray();
                delays = c.individualDelay;
                cur = time;
                simple = delays.Length == 0 && ind.Length == 0 && !(pos > 0) && !(col > 0) && !(foc > 0);
            }

            double Convert(double w, double delay) => delay == 0 || w == 0 ? w : w - delay / (cur / w); // ConvertWeightWithDelay (0x4FB68A4)

            public double Get(int fx, int p)
            {
                ci = false;
                if (simple) return p == 601 || p == 607 || p == 608 ? 1 : Math.Min(def, 1);
                double delay = 0;
                foreach (var d in delays)
                {
                    if (d.fx == fx && d.p == p)
                    {
                        if (cur < d.s) return 0;
                        delay = d.s;
                        break;
                    }
                }
                if (p == 601 || p == 607 || p == 608) return 1;
                foreach (var e in ind)
                    if (e.fx == fx && e.p == p) { ci = true; return Math.Min(Convert(e.w, delay), 1); }
                double s;
                if (pos > 0)
                {
                    if (p >= 200 && p < 300) { ci = true; return Math.Min(Convert(pos, delay), 1); }
                    s = col;
                }
                else
                {
                    s = col;
                    if (!(s > 0) && !(foc > 0)) return Math.Min(Convert(def, delay), 1);
                }
                if (p >= 300 && p < 400 && s > 0) { ci = true; return Math.Min(Convert(s, delay), 1); }
                if (p >= 400 && p < 500 && foc > 0) { ci = true; return Math.Min(Convert(foc, delay), 1); }
                return Math.Min(Convert(def, delay), 1);
            }

            public static double SettleTime(Clip c)
            {
                double t = Math.Max(Math.Max(c.fadePosition, c.fadeColor), Math.Max(c.fadeFocus, 0));
                foreach (var f in c.individualFade) t = Math.Max(t, f.s);
                foreach (var f in c.individualDelay) t = Math.Max(t, f.s);
                return t;
            }
        }

        sealed class Cue
        {
            public float beam, gobo;
            public readonly List<Head> vFx = new List<Head>();
            public readonly List<int> vP = new List<int>();
            public readonly List<float> vV = new List<float>();
            public readonly List<Head> eFx = new List<Head>();
            public readonly List<EffectLayerData> eD = new List<EffectLayerData>();
            public readonly HashSet<int> lightOn = new HashSet<int>();

            public Cue(FixtureCue c, Dictionary<int, Head> lights)
            {
                beam = c.beamIntensity;
                gobo = c.goboIntensity;
                foreach (var en in c.valueLayerEntities ?? Array.Empty<ValueLayerEntity>())
                {
                    if (en?.dataArray == null || !lights.TryGetValue(en.fixtureId, out var fx)) continue;
                    foreach (var d in en.dataArray)
                    {
                        vFx.Add(fx);
                        vP.Add(d.property);
                        vV.Add(d.value);
                        if (d.property == 101 && d.value > 0) lightOn.Add(en.fixtureId);
                    }
                }
                foreach (var en in c.effectLayerEntities ?? Array.Empty<EffectLayerEntity>())
                {
                    if (en?.dataArray == null || !lights.TryGetValue(en.fixtureId, out var fx)) continue;
                    foreach (var d in en.dataArray) { eFx.Add(fx); eD.Add(d); }
                }
            }
        }

        sealed class Play
        {
            public Cue cue;
            public double time, speedScale;
            public Weight w;
            public HashSet<int> prevLightOn;
        }

        sealed class Sequence
        {
            public Clip[] clips;
            public Cue[] cues;
            public Head[] fixtures;

            /// <summary>Timeline's input weight of a clip: mix-in × mix-out (default EaseInOut curves).</summary>
            public static double ClipWeight(Clip c, double t)
            {
                if (t < c.s0 || t > c.s1) return 0;
                double w = 1;
                if (c.mixIn > 1e-6) w *= EaseIn(Math.Min(1, Math.Max(0, (t - c.s0) / c.mixIn)));
                if (c.mixOut > 1e-6) w *= 1 - EaseIn(Math.Min(1, Math.Max(0, (t - (c.s1 - c.mixOut)) / c.mixOut)));
                return w;
            }

            readonly List<Play> plays = new List<Play>();

            /// <summary>The clips in force at t (a list reused frame to frame).</summary>
            public List<Play> Plays(double t)
            {
                var out_ = plays;
                out_.Clear();
                foreach (var c in clips)
                {
                    if (c.s0 > t) break;
                    double w = ClipWeight(c, t);
                    if (!(w > 0.001) || cues.Length == 0) continue;
                    int i = Math.Max(0, Math.Min(cues.Length - 1, c.cue - 1));
                    double time = c.sync + (t - c.s0) * c.timeScale + c.clipIn;
                    out_.Add(new Play { cue = cues[i], time = time, speedScale = c.speedScale, w = new Weight(time, c, w), prevLightOn = i >= 1 ? cues[i - 1].lightOn : null });
                }
                if (out_.Count >= 2) out_[0].w.fadeIn = false;
                return out_;
            }

            /// <summary>Until when every clip in force is at full weight with its fades done (each frame then only depends on its time); null if not steady.</summary>
            public double? SteadyUntil(double t)
            {
                double next = double.PositiveInfinity;
                foreach (var c in clips)
                {
                    if (c.s0 > t) { next = Math.Min(next, c.s0); break; }
                    if (t > c.s1) continue;
                    if (ClipWeight(c, t) < 1) return null;
                    double local = c.sync + (t - c.s0) * c.timeScale + c.clipIn;
                    if (local < Weight.SettleTime(c)) return null;
                    next = Math.Min(next, Math.Min(c.s1, c.mixOut > 1e-6 ? c.s1 - c.mixOut : c.s1));
                }
                return next;
            }
        }

        sealed class RootBoost
        {
            public Head[] fixtures;
            public (double s0, double s1, double mixIn, double mixOut, float power, float range, float atten)[] clips;
        }

        // ------------------------------------------------------------------ the console

        sealed class Form { public Dictionary<int, AnimationCurve> subforms = new Dictionary<int, AnimationCurve>(); }

        static Dictionary<int, Form> forms;
        static DateTime formsTime;

        /// <summary>Local/dmx_forms.json (tools/make_dmx_forms.py), read once (again when it changes); false, with why, without it.</summary>
        public static bool LoadForms(out string error)
        {
            error = null;
            var file = Path.Combine(Application.dataPath, "..", "Local", "dmx_forms.json");
            if (!File.Exists(file)) { error = "no Local/dmx_forms.json: run tools/make_dmx_forms.py"; return false; }
            var time = File.GetLastWriteTimeUtc(file);
            if (forms != null && time == formsTime) return true;
            try { ReadForms(file, time); }
            catch (Exception e)
            {
                error = $"Local/dmx_forms.json unreadable ({e.Message}): run tools/make_dmx_forms.py again";
                forms = null;
                return false;
            }
            return true;
        }

        static void ReadForms(string file, DateTime time)
        {
            var json = JObject.Parse(File.ReadAllText(file));
            var result = new Dictionary<int, Form>();
            foreach (var f in (JObject)json["forms"])
            {
                var form = new Form();
                foreach (var sf in (JObject)f.Value["subforms"])
                {
                    var keys = ((JArray)sf.Value["keys"]).Select(k => new Keyframe((float)k[0], (float)k[1], (float)k[2], (float)k[3], (float)k[5], (float)k[6])
                    {
                        weightedMode = (WeightedMode)(int)k[4],
                    }).ToArray();
                    form.subforms[int.Parse(sf.Key)] = new AnimationCurve(keys) { preWrapMode = WrapMode.ClampForever, postWrapMode = WrapMode.ClampForever };
                }
                result[int.Parse(f.Key)] = form;
            }
            forms = result;
            formsTime = time;
        }

        readonly Dictionary<int, Head> lights = new Dictionary<int, Head>();
        readonly List<Sequence> sequences = new List<Sequence>();
        readonly List<RootBoost> rootBoosts = new List<RootBoost>();
        readonly LightAim aim;
        double time = double.NegativeInfinity;
        int frame;
        public float BeamIntensityValue { get; private set; }
        public float GoboIntensityValue { get; private set; }
        public int Fixtures => lights.Count;
        public int Sequences => sequences.Count;
        public int CueClips => sequences.Sum(s => s.clips.Length);
        public LightAim Aim => aim;

        /// <summary>The lights of the venue scene and the song timeline's cue sequences, look-at and root-boost tracks.</summary>
        public DmxConsole(SongTimeline timeline)
        {
            if (forms == null && !LoadForms(out var error)) throw new FileNotFoundException(error);
            var scene = timeline.Stage;
            foreach (var f in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Fixture>(true)))
            {
                // CompoundFixturePropertySetter: its own pan/tilt transforms, the beam and pool its inner FixturePropertySetter's
                var setter = f.Setter;
                FixturePropertySetter fps = setter as FixturePropertySetter;
                if (setter is CompoundFixturePropertySetter compound)
                {
                    var inner = compound.Setters.OfType<FixturePropertySetter>().ToList();
                    if (inner.Count != 1) continue;
                    fps = inner[0];
                }
                if (fps == null || fps.beamRenderer == null) continue;
                var shader = fps.beamRenderer.sharedMaterial ? fps.beamRenderer.sharedMaterial.shader.name : "";
                Kind kind;
                if (shader.Contains("BeamCylinder")) kind = Kind.Beam;
                else if (shader.Contains("Densyoku")) kind = Kind.Color;
                else if (shader.Contains("noribenLaserLightSc")) kind = Kind.Laser; // the 2nd hall's 24 laser fans (竜胆祭's stage 37)
                else continue; // anything else (stage 39's 24 others), as the browser's engine leaves them out
                if (lights.ContainsKey(f.FixtureId)) continue;
                lights[f.FixtureId] = new Head(f, fps, setter, kind);
            }
            foreach (var (sub, track) in timeline.Tracks<FixtureSequenceTrack>())
            {
                var go = sub.Director.GetGenericBinding(track) as GameObject;
                if (go == null) continue;
                var cues = go.GetComponentsInChildren<FixtureCue>(true).Select(c => new Cue(c, lights)).ToArray();
                var clips = new List<Clip>();
                foreach (var tc in track.GetClips())
                {
                    if (!(tc.asset is FixtureSequenceClip fc) || fc.template == null) continue;
                    double s0 = sub.Offset + tc.start, s1 = Math.Min(s0 + tc.duration, sub.End);
                    if (s1 <= s0) continue;
                    var b = fc.template;
                    // (R: the times as the browser's export rounds them, for the checks only: TimelineLighting.RoundLikeTheBrowsersExport)
                    double R(double x) => TimelineLighting.Round6Significant(x);
                    clips.Add(new Clip
                    {
                        s0 = R(s0), s1 = R(s1), clipIn = R(tc.clipIn), timeScale = R(tc.timeScale), mixIn = R(tc.mixInDuration), mixOut = R(tc.mixOutDuration),
                        cue = b.CueIndex, speedScale = R(b.SpeedScale), sync = R(b.SyncEffectTime), fadePosition = R(b.FadePosition),
                        fadeColor = R(b.FadeColor), fadeFocus = R(b.FadeFocus),
                        individualFade = b.IndividualFade.Select(f => (f.fixtureId, f.property, R(f.fadeSeconds))).ToArray(),
                        individualDelay = b.IndividualDelay.Select(f => (f.fixtureId, f.property, R(f.fadeSeconds))).ToArray(),
                    });
                }
                clips.Sort((x, y) => x.s0 != y.s0 ? x.s0.CompareTo(y.s0) : x.s1.CompareTo(y.s1));
                var set = new HashSet<Head>();
                foreach (var c in cues) { foreach (var f in c.vFx) set.Add(f); foreach (var f in c.eFx) set.Add(f); }
                sequences.Add(new Sequence { clips = clips.ToArray(), cues = cues, fixtures = set.ToArray() });
            }
            foreach (var (sub, track) in timeline.Tracks<BeamRootBoostTrack>())
            {
                var clips = new List<(double, double, double, double, float, float, float)>();
                foreach (var tc in track.GetClips())
                {
                    if (!(tc.asset is BeamRootBoostClip rc) || rc.template == null) continue;
                    double s0 = sub.Offset + tc.start, s1 = Math.Min(s0 + tc.duration, sub.End);
                    if (s1 <= s0) continue;
                    clips.Add((s0, s1, tc.mixInDuration, tc.mixOutDuration, rc.template.Power, rc.template.Range, rc.template.AttenPower));
                }
                if (clips.Count == 0) continue;
                clips.Sort((x, y) => x.Item1 != y.Item1 ? x.Item1.CompareTo(y.Item1) : x.Item2.CompareTo(y.Item2));
                rootBoosts.Add(new RootBoost { fixtures = track.TargetIds.Where(lights.ContainsKey).Select(i => lights[i]).ToArray(), clips = clips.ToArray() });
            }
            aim = new LightAim(timeline, this);
            Snapshot();
        }

        // ------------------------------------------------------------------ playback (dmx.ts SegmentPlayer)

        /// <summary>Segment start: setters as the scene starts them, programmer values reset (Prepare).</summary>
        public void Start()
        {
            foreach (var f in lights.Values) { f.ResetSetter(); f.Prepare(); }
            time = -Frame; // one frame before 0, so that the frame at 0 itself is played
            frame = 0;
        }

        /// <summary>
        /// Advance to Root time t: game frames on a fixed 1/60 s grid (the state is the last frame at or before t), skipping
        /// through stretches where every clip is at full weight, coarser while catching up from far behind (dmx.ts advance).
        /// A step back restarts the segment and plays up to t again.
        /// </summary>
        public void Advance(double t)
        {
            if (double.IsNegativeInfinity(time) || t < time - 1e-6) Start();
            while (time + Frame <= t + 1e-9)
            {
                double remaining = t - time, until = double.PositiveInfinity;
                foreach (var sq in sequences)
                {
                    var u = sq.SteadyUntil(time);
                    if (u == null) { until = -1; break; }
                    until = Math.Min(until, u.Value);
                }
                double next;
                if (until > time + Frame * 2) next = time + Frame * Math.Max(1, Math.Floor((Math.Min(t, until - Frame * 0.5) - time) / Frame));
                else next = time + (remaining > CatchUpSeconds ? CoarseFrame : Frame);
                ProcessFrame(next, next - time);
                time = next;
            }
        }

        void ProcessFrame(double t, double dt)
        {
            frame++;
            foreach (var f in lights.Values) { f.frame = frame; f.dt = dt; }
            foreach (var sq in sequences)
            {
                var plays = sq.Plays(t);
                foreach (var f in sq.fixtures) f.SwapEffectChanges();
                PlayCues(plays);
            }
            ApplyRootBoost(t);
            foreach (var f in lights.Values) f.LateUpdate();
        }

        void PlayCues(List<Play> plays)
        {
            foreach (var play in plays)
            {
                var c = play.cue;
                for (int k = 0; k < c.vP.Count; k++)
                {
                    var fx = c.vFx[k];
                    int p = c.vP[k];
                    double wt = play.w.Get(fx.id, p);
                    bool ci = play.w.ci;
                    if (wt < 1 && !ci && play.w.fadeIn && p != 101 && !(play.prevLightOn?.Contains(fx.id) ?? false)) wt = 1;
                    fx.AddProgrammerValue(p, c.vV[k], wt, ci);
                }
            }
            foreach (var play in plays) for (int k = 0; k < play.cue.vP.Count; k++) play.cue.vFx[k].prog.Flush(play.cue.vP[k]);
            foreach (var play in plays) for (int k = 0; k < play.cue.eD.Count; k++) play.cue.eFx[k].eff.Reset(play.cue.eD[k].property);
            foreach (var play in plays)
                for (int k = 0; k < play.cue.eD.Count; k++)
                {
                    var fx = play.cue.eFx[k];
                    var d = play.cue.eD[k];
                    fx.AddEffectValue(d.property, EffectValue(d, play.time, play.speedScale), play.w.Get(fx.id, d.property));
                }
            foreach (var play in plays) for (int k = 0; k < play.cue.eD.Count; k++) play.cue.eFx[k].eff.Flush(play.cue.eD[k].property);
            double beam = 0, gobo = 0;
            foreach (var play in plays) { beam += play.cue.beam * play.w.def; gobo += play.cue.gobo * play.w.def; }
            BeamIntensityValue = (float)beam;
            GoboIntensityValue = (float)gobo;
        }

        /// <summary>EffectLayerData.GetValue (0x4FB29DC), the form evaluated by Unity's AnimationCurve.</summary>
        static double EffectValue(EffectLayerData d, double time, double speedScale)
        {
            double s = time / 60 * d.speed * speedScale;
            if (s >= d.shots && d.shots > 0) s = d.shots;
            // FixtureCueUtility.GetDirectionedTime (0x4FB6234)
            double f = s % 1;
            if (d.direction == 1) f = 1 - f;
            else if (d.direction == 2 || d.direction == 3)
            {
                int n = RoundEven(s - f);
                bool even = n % 2 == 0;
                if (d.direction == 2) f = even ? f : 1 - f;
                else f = even ? 1 - f : f;
            }
            double p = f + d.phaseOffset;
            double m = p % 1;
            double x = 1;
            if (d.width >= FltEpsilon)
            {
                if (p < 0) m += 1;
                x = Clamp01(m / d.width);
            }
            double c = 0;
            if (forms.TryGetValue(d.formIndex, out var form) && form.subforms.TryGetValue(d.subformIndex, out var curve))
                c = Clamp01((double)curve.Evaluate((float)x));
            return d.flipWing ? d.lowValue + (1 - c) * (d.highValue - d.lowValue) : d.lowValue + c * (d.highValue - d.lowValue);
        }

        /// <summary>BeamRootBoostMixerBehaviour.ProcessFrame (0x4FCA4F8) / SetValues (0x4FCA728).</summary>
        void ApplyRootBoost(double t)
        {
            foreach (var r in rootBoosts)
            {
                bool any = false;
                double power = 0, range = 0, atten = 0;
                foreach (var c in r.clips)
                {
                    if (c.s0 > t) break;
                    if (t >= c.s1) continue;
                    double w = 1;
                    if (c.mixIn > 1e-6) w *= EaseIn(Math.Min(1, Math.Max(0, (t - c.s0) / c.mixIn)));
                    if (c.mixOut > 1e-6) w *= 1 - EaseIn(Math.Min(1, Math.Max(0, (t - (c.s1 - c.mixOut)) / c.mixOut)));
                    if (!(w > 0)) continue;
                    any = true;
                    power += c.power * w;
                    range += c.range * w;
                    atten += c.atten * w;
                }
                if (any) foreach (var f in r.fixtures) SetRootBoost(f, (float)power, (float)range, (float)atten);
            }
        }

        static void SetRootBoost(Head f, float power, float range, float atten)
        {
            f.AddProgrammerValue(509, power, 1, false);
            f.AddProgrammerValue(510, range, 1, false);
            f.AddProgrammerValue(511, atten, 1, false);
            f.prog.Flush(509);
            f.prog.Flush(510);
            f.prog.Flush(511);
        }

        // ------------------------------------------------------------------ what the checks and the aim read

        /// <summary>A fixture's setter state for the checks: pan, tilt, dim, r, g, b, beam zoom, beam range, gobo alpha, roll angle.</summary>
        public float[] State(int id)
        {
            if (!lights.TryGetValue(id, out var f)) return null;
            var s = f.s;
            return new[] { s.pan, s.tilt, s.dim, s.r, s.g, s.b, s.beamScale[3], s.beamScale[4], s.goboAlpha, s.rollAngle };
        }

        public IEnumerable<int> FixtureIds => lights.Keys;

        internal bool TryLight(int id, out (float pan, float tilt, int aimWrites, BasePropertySetter panTilt, FixturePropertySetter setter) light)
        {
            if (lights.TryGetValue(id, out var f)) { light = (f.s.pan, f.s.tilt, f.aimWrites, f.panTilt, f.setter); return true; }
            light = default;
            return false;
        }

        internal int FixtureAt(Fixture f) => f && lights.ContainsKey(f.FixtureId) && lights[f.FixtureId].fixture == f ? f.FixtureId : -1;

        // ------------------------------------------------------------------ drawing (FixturePropertySetter.LateUpdate)

        static readonly int BaseColor = Shader.PropertyToID("_BaseColor"), ColorId = Shader.PropertyToID("_Color"),
            SourceDiameter = Shader.PropertyToID("_SourceDiameter"), Zoom = Shader.PropertyToID("_Zoom"),
            BaseMapFactor = Shader.PropertyToID("_BaseMapFactor"), BaseScroll = Shader.PropertyToID("_BaseScroll"),
            FresnelPower = Shader.PropertyToID("_FresnelPower"), ZoomAttenPower = Shader.PropertyToID("_ZoomAttenPower"),
            RangeAttenPower = Shader.PropertyToID("_RangeAttenPower"), RootBoostPower = Shader.PropertyToID("_RootBoostPower"),
            RootBoostRange = Shader.PropertyToID("_RootBoostRange"), RootBoostAttenPower = Shader.PropertyToID("_RootBoostAttenPower"),
            BaseMap = Shader.PropertyToID("_BaseMap"), GoboMin = Shader.PropertyToID("_GoboMin"), GoboMax = Shader.PropertyToID("_GoboMax"),
            AlphaCoefficient = Shader.PropertyToID("_AlphaCoefficient"), SrcBlend = Shader.PropertyToID("_SrcBlend"), MainTex = Shader.PropertyToID("_MainTex");

        // what the scene had, put back on Dispose
        readonly Dictionary<Renderer, (Material[] materials, bool enabled)> renderers = new Dictionary<Renderer, (Material[], bool)>();
        readonly Dictionary<Renderer, Material> copies = new Dictionary<Renderer, Material>();
        readonly List<(Transform t, Vector3 p, Quaternion r, Vector3 s)> transforms = new List<(Transform, Vector3, Quaternion, Vector3)>();
        readonly Dictionary<Transform, Vector3> goboRest = new Dictionary<Transform, Vector3>();
        float beamBefore, goboBefore;
        public int BeamsOn { get; private set; }
        public int PoolsOn { get; private set; }
        public int ColorsOn { get; private set; }
        public int LasersOn { get; private set; }
        /// <summary>The fixtures of a kind on the venue (for the log and the checks).</summary>
        public int Count(Kind kind) => lights.Values.Count(f => f.kind == kind);

        void Snapshot()
        {
            beamBefore = Shader.GetGlobalFloat(BeamIntensity);
            goboBefore = Shader.GetGlobalFloat(GoboIntensity);
            var seen = new HashSet<Transform>();
            void Keep(Transform t)
            {
                if (t && seen.Add(t)) transforms.Add((t, t.localPosition, t.localRotation, t.localScale));
            }
            foreach (var f in lights.Values)
            {
                Keep(f.panTilt.PanTransform);
                Keep(f.panTilt.TiltTransform);
                Keep(f.setter.BeamTransform);
                Keep(f.setter.GoboTransform);
                if (f.setter.GoboTransform) goboRest[f.setter.GoboTransform] = f.setter.GoboTransform.localPosition;
                foreach (var r in new Renderer[] { f.setter.beamRenderer, f.setter.goboRenderer })
                {
                    if (!r || renderers.ContainsKey(r)) continue;
                    renderers[r] = (r.sharedMaterials, r.enabled);
                    var own = r.sharedMaterial;
                    if (!own) continue;
                    // the setter's own material instance for the show (FixturePropertySetter writes its renderers' materials)
                    var copy = new Material(own) { name = own.name + " (show)" };
                    var list = r.sharedMaterials;
                    list[0] = copy;
                    r.sharedMaterials = list;
                    copies[r] = copy;
                }
            }
        }

        static void SetAngleAxis(Transform node, float angle, Vector3 axis) => node.localRotation = Quaternion.AngleAxis(angle, axis);

        /// <summary>The fixtures' state on the scene at show time t (the strobe's clock), the aimed lights' pan/tilt over the cues'.</summary>
        public void Draw(double showTime, IReadOnlyDictionary<int, (float pan, float tilt)> aims)
        {
            Shader.SetGlobalFloat(BeamIntensity, BeamIntensityValue);
            Shader.SetGlobalFloat(GoboIntensity, GoboIntensityValue);
            int beams = 0, pools = 0, colors = 0, lasers = 0;
            foreach (var f in lights.Values)
            {
                var s = f.s;
                var setter = f.setter;
                float minimumDim = setter.MinimumDim;
                float pan = s.pan, tilt = s.tilt;
                if (aims != null && aims.TryGetValue(f.id, out var a)) (pan, tilt) = a;
                var pt = f.panTilt;
                if (pt.PanTransform) SetAngleAxis(pt.PanTransform, pan, pt.PanAxis);
                if (pt.TiltTransform)
                {
                    if (pt.TiltTransform == pt.PanTransform)
                        // same transform: InternalSetTilt rotates about localRotation × axis, replacing the pan
                        SetAngleAxis(pt.TiltTransform, tilt, (pt.TiltTransform.localRotation * pt.TiltAxis).normalized);
                    else SetAngleAxis(pt.TiltTransform, tilt, pt.TiltAxis);
                }
                // LateUpdate: strobe on the dimmer (CalculateStrobeFade 0x4FC4B6C), then colour and renderer state
                float dim = s.dim;
                if (dim > minimumDim && s.strobeSwitch != 0)
                {
                    float fade = 1 + Mathf.Clamp01(s.strobeSwitch) * ((float)Math.Cos(showTime * s.strobeSpeed * Math.PI * 12) * 0.5f + 0.5f - 1);
                    dim *= fade > 0.9f ? fade : 0;
                }
                bool on = minimumDim < dim;
                var color = new Color(C32(s.r), C32(s.g), C32(s.b), C32(dim));
                if (f.kind == Kind.Color)
                {
                    var r = setter.beamRenderer;
                    if (r && copies.TryGetValue(r, out var m))
                    {
                        r.enabled = on;
                        m.SetColor(BaseColor, color);
                        if (on) colors++;
                    }
                    continue;
                }
                if (f.kind == Kind.Laser)
                {
                    // a laser fan (LaserLightQuad, the game's Noriben/noribenLaserLightSc): the setter drives it as a beam cone,
                    // its colour (alpha the dimmer) and zoom, the renderer on above minimumDim (dmxRender.ts); its other floats
                    // are the timeline's AnimationTracks on the quad, which play natively, and its flicker the shader's _Time
                    var lr = setter.beamRenderer;
                    if (lr && copies.TryGetValue(lr, out var lm))
                    {
                        lr.enabled = on;
                        lm.SetColor(BaseColor, color);
                        lm.SetFloat(Zoom, s.beamScale[3]);
                        if (on) lasers++;
                    }
                    continue;
                }
                // InternalSetBeamScale (0x4FC1EF8)
                float sd = s.beamScale[0], shx = s.beamScale[1], shy = s.beamScale[2], zoom = s.beamScale[3], range = s.beamScale[4];
                float tz = Mathf.Tan(zoom * 0.5f * Mathf.Deg2Rad);
                float dEnd = 2 * tz * range + sd;
                if (setter.BeamTransform) setter.BeamTransform.localScale = new Vector3(dEnd * shx, range, dEnd * shy);
                var beam = setter.beamRenderer;
                if (beam && copies.TryGetValue(beam, out var bm))
                {
                    beam.enabled = on || setter.AlwaysShowBeam;
                    if (beam.enabled) beams++;
                    bm.SetColor(BaseColor, color);
                    bm.SetFloat(SourceDiameter, dEnd != 0 ? sd / dEnd : 0);
                    bm.SetFloat(Zoom, zoom);
                    bm.SetFloat(BaseMapFactor, s.beamBaseMapFactor);
                    bm.SetFloat(BaseScroll, s.rollAngle);
                    bm.SetFloat(FresnelPower, s.fresnel);
                    bm.SetFloat(ZoomAttenPower, s.zoomAtten);
                    bm.SetFloat(RangeAttenPower, s.rangeAtten);
                    bm.SetFloat(RootBoostPower, s.rootBoost[0]);
                    bm.SetFloat(RootBoostRange, s.rootBoost[1]);
                    bm.SetFloat(RootBoostAttenPower, s.rootBoost[2]);
                    bm.SetTexture(BaseMap, s.beamTex);
                }
                // InternalSetGoboScale (0x4FC2120); goboAttenuation goes to _Attenuation, which the shader never reads
                float gsd = s.goboScale[0], gshx = s.goboScale[1], gshy = s.goboScale[2], gzoom = s.goboScale[3], gz = s.goboScale[4],
                    gmin = s.goboScale[5], gmax = s.goboScale[6];
                float gt = Mathf.Tan(gzoom * 0.5f * Mathf.Deg2Rad);
                float span = gmax - gmin;
                float dMin = 2 * gt * gmin + gsd;
                float dMax = 2 * gt * span + dMin;
                float k = (1 + gz) * dMax;
                var gn = setter.GoboTransform;
                if (gn)
                {
                    gn.localScale = new Vector3(Mathf.Max(1e-4f, k * gshx), Mathf.Max(1e-4f, span), Mathf.Max(1e-4f, k * gshy));
                    var rest = goboRest[gn];
                    gn.localPosition = new Vector3(rest.x, -gmin, rest.z);
                }
                var gobo = setter.goboRenderer;
                if (gobo && copies.TryGetValue(gobo, out var gm))
                {
                    gobo.enabled = on && s.goboAlpha > 0 && s.goboSrcBlend != 0;
                    if (gobo.enabled) pools++;
                    gm.SetColor(ColorId, color);
                    gm.SetFloat(SourceDiameter, dMax != 0 ? dMin / dMax : 0);
                    gm.SetFloat(GoboMin, gmin);
                    gm.SetFloat(GoboMax, gmax);
                    gm.SetFloat(BaseMapFactor, s.goboBaseMapFactor);
                    gm.SetFloat(BaseScroll, -s.rollAngle);
                    gm.SetFloat(AlphaCoefficient, s.goboAlpha);
                    gm.SetFloat(SrcBlend, s.goboSrcBlend);
                    gm.SetTexture(MainTex, s.goboTex);
                }
            }
            BeamsOn = beams;
            PoolsOn = pools;
            ColorsOn = colors;
            LasersOn = lasers;
        }

        /// <summary>The fixtures' renderers that draw now (for the render passes).</summary>
        public IEnumerable<Renderer> Renderers => copies.Keys.Where(r => r && r.enabled);

        /// <summary>Graph stop (FixtureCue.Stop for every cue), then the scene as it was.</summary>
        public void Dispose()
        {
            Shader.SetGlobalFloat(BeamIntensity, beamBefore);
            Shader.SetGlobalFloat(GoboIntensity, goboBefore);
            foreach (var kv in renderers)
            {
                if (!kv.Key) continue;
                kv.Key.sharedMaterials = kv.Value.materials;
                kv.Key.enabled = kv.Value.enabled;
            }
            foreach (var m in copies.Values) if (m) Object.Destroy(m);
            foreach (var (t, p, r, s) in transforms) if (t) SongTimeline.Restore(t, p, r, s);
            renderers.Clear();
            copies.Clear();
            transforms.Clear();
        }
    }
}
