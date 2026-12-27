using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using Object = UnityEngine.Object;

namespace HasuCampus
{
    /// <summary>
    /// A member on stage from a recorded stream (M17a): her costume's own prefab, posed each frame the game's way,
    /// MotionController.UpdateHumanoidParameters: the stream's body position, body rotation and 95 muscles into a
    /// HumanPose, and HumanPoseHandler.SetHumanPose on the costume's humanoid Animator, whose transform stands at the
    /// avatar root the game spawned the costume at (index.json members[].costumes[].root and rootRotation,
    /// CharacterModelInitialData; the pose's body position is relative to it, in the avatar's humanScale). The browser's
    /// LiveStage places her the same way (stageRoot, stageRotation) with its own solver (humanoid.ts).
    ///
    /// After the pose, in the browser's order (LiveStage.update): the helper bones the stream carries (the LLS1 chunks,
    /// by the costume's avatar JSON subBones names), else the game's SubBoneController rules (SubBones); the face rig's
    /// copy of the body (FaceBones); her face from the stream (FaceRig: the expression packets' crossfade and blink,
    /// LiveFaceTiming, and the six lip values); her hand props (items.json: the 3d_item prefab under a holder that takes
    /// the bound bone's world position and rotation, not its scale, as the game's ItemSyncTransform, the prefab keeping
    /// its root's own grip offset). She's drawn only while the stream has her on stage (VisibleCommunicator) and has
    /// frames for her.
    ///
    /// The 2023 recordings (index.json twistDistribution false, M17d) carried each bone's rotation (SyncMotionData) rather
    /// than muscles, the twist of each limb already where the game showed it; the exporter turned them into muscles bone
    /// by bone. Unity's HumanPoseHandler hands part of a limb's roll on to its child by the Avatar's twist settings
    /// (HumanDescription upperArmTwist, lowerArmTwist, upperLegTwist, lowerLegTwist: the share each keeps; most of the
    /// game's Avatars keep 1, 0, 1, 0, so a forearm's roll would go to the hand), which would wring those forearms and
    /// shins. So such a performer is posed through her costume's own Avatar rebuilt from its HumanDescription with every
    /// share 1 (AvatarBuilder.BuildHumanAvatar): each bone keeps its own roll, as the browser's solver skips its twist
    /// distribution for these recordings (humanoid.ts, distributeTwist false). The game's 5.1.0 MotionController poses
    /// with the Animator's own Avatar; the 2023 client that played SyncMotionData isn't in the dump.
    /// </summary>
    public sealed class LivePerformer : IDisposable
    {
        public readonly LiveRecording.Member Member;
        public readonly LiveRecording.Costume Costume;
        public readonly GameObject Model;
        public readonly Animator Body;
        public int Cid => Member.cid;
        /// <summary>Whether she was drawn at the last Draw.</summary>
        public bool Shown { get; private set; }
        public FaceRig Face => face;
        /// <summary>Whether the last Draw used the stream's helper bones (else the game's rules or their rest).</summary>
        public bool RecordedHelpers { get; private set; }
        /// <summary>The hand props held and shown at the last Draw.</summary>
        public int PropsShown { get; private set; }

        readonly HumanPoseHandler handler;
        /// <summary>The Avatar she's posed through: her costume's own, or its twist-keeping rebuild (TwistKept).</summary>
        public readonly Avatar PoseAvatar;
        readonly Avatar rebuilt;
        HumanPose pose;
        readonly float[] muscles = new float[LiveChunks.Muscles];
        readonly SubBones helpers;
        readonly FaceBones faceBones;
        readonly FaceRig face;
        readonly Transform[] subMove, subRotate;
        readonly float[] subPos = new float[LiveChunks.SubMove * 3], subRot = new float[LiveChunks.SubRotate * 4];
        readonly float[] mouth = new float[LiveChunks.Mouth];
        readonly bool twistDistribution;
        readonly Func<int, int, bool> ableBlink;
        readonly List<(LiveRecording.Item item, Transform bone, Transform holder)> props = new List<(LiveRecording.Item, Transform, Transform)>();

        /// <summary>
        /// Set up a costume instance (made inactive, under the show's root) for a member: its animators off (the pose is
        /// set directly), the Animator at the costume's spawn root, its helper bones, face and props.
        /// </summary>
        public LivePerformer(LiveRecording recording, LiveRecording.Member member, LiveRecording.Costume costume, GameObject model,
            IReadOnlyDictionary<int, GameObject> itemPrefabs)
        {
            Member = member;
            Costume = costume;
            Model = model;
            twistDistribution = recording.TwistDistribution;
            model.name = $"{member.name} ({costume.id})";
            var animators = model.GetComponentsInChildren<Animator>(true);
            Body = animators.FirstOrDefault(a => a.avatar != null && a.avatar.isHuman)
                ?? throw new InvalidOperationException($"{costume.id}: no humanoid Animator");
            foreach (var a in animators)
            {
                a.fireEvents = false;
                a.enabled = false;
            }
            // the Animator's transform at the spawn root (it sits on a child of the prefab's root)
            var bodyLocal = Body.transform;
            var m = model.transform;
            m.rotation = costume.rootRotation * Quaternion.Inverse(Quaternion.Inverse(m.rotation) * bodyLocal.rotation);
            m.position += costume.root - bodyLocal.position;
            foreach (var r in model.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                r.updateWhenOffscreen = true; // (her root is metres from her, the bounds follow the bones)
            helpers = SubBones.Create(model);
            faceBones = FaceBones.Create(model, Body);
            face = FaceRig.Load(costume.id, model);
            if (face != null) ableBlink = (n, l) => face.AbleBlink(n) && face.AbleBlink(l);
            (subMove, subRotate) = HelperBones(costume.id, model);
            if (!twistDistribution)
            {
                // (an Avatar Unity won't rebuild leaves her on her own: the game's costumes keep 1, 0, 1, 0, which changes
                // nothing where a recording's forearms and shins carry no roll, as the 1st hall's four)
                try { rebuilt = TwistKept(Body); }
                catch (Exception e) { Debug.LogWarning($"[campus] {model.name}: posed through her own Avatar, its twist distributed: {e.Message}"); }
            }
            PoseAvatar = rebuilt ? rebuilt : Body.avatar;
            try
            {
                handler = new HumanPoseHandler(PoseAvatar, Body.transform);
                handler.GetHumanPose(ref pose);
            }
            catch
            {
                if (rebuilt) Object.Destroy(rebuilt);
                throw;
            }
            foreach (var item in recording.Items(member.cid))
            {
                if (item.bone is not HumanBodyBones b || !itemPrefabs.TryGetValue(item.item, out var prefab) || !prefab) continue;
                var bone = Body.GetBoneTransform(b);
                if (!bone) continue;
                var holder = new GameObject(item.Asset).transform;
                holder.SetParent(m, false);
                Object.Instantiate(prefab, holder, false);
                holder.gameObject.SetActive(false);
                props.Add((item, bone, holder));
            }
            Debug.Log($"[campus] live {model.name}: Animator {Body.name} at {Body.transform.position:F2}{(rebuilt ? ", posed through its Avatar keeping each limb's twist" : "")}, " +
                      $"{subMove.Count(t => t) + subRotate.Count(t => t)} of {subMove.Length + subRotate.Length} recorded helper bones bound, " +
                      $"{helpers?.Report ?? "no helper rules"}; face {(face == null ? "none" : $"{face.Found} of {face.Named} shapes")}; {props.Count} props");
        }

        /// <summary>
        /// A humanoid Animator's Avatar rebuilt from its own HumanDescription with each twist share given (1: every limb
        /// bone keeps its own roll; the default, its own settings, rebuilds it as it is). Throws if Unity can't build it.
        /// </summary>
        public static Avatar TwistKept(Animator body, float? share = 1)
        {
            var description = body.avatar.humanDescription;
            if (share is float k)
                description.upperArmTwist = description.lowerArmTwist = description.upperLegTwist = description.lowerLegTwist = k;
            // (the description names the skeleton's root as the model was imported; the instance's may differ)
            var go = body.gameObject;
            string name = go.name;
            if (description.skeleton != null && description.skeleton.Length > 0) go.name = description.skeleton[0].name;
            Avatar avatar;
            try { avatar = AvatarBuilder.BuildHumanAvatar(go, description); }
            finally { go.name = name; }
            if (avatar == null || !avatar.isValid || !avatar.isHuman)
            {
                if (avatar) Object.Destroy(avatar);
                throw new InvalidOperationException($"{name}: its Avatar couldn't be rebuilt from its HumanDescription");
            }
            avatar.name = body.avatar.name + (share is float s ? $" (twist kept {s})" : " (rebuilt)");
            return avatar;
        }

        /// <summary>The helper bones the stream carries, by the costume's avatar JSON (subBones, packet order).</summary>
        static (Transform[] move, Transform[] rotate) HelperBones(string costume, GameObject model)
        {
            var move = new Transform[LiveChunks.SubMove];
            var rotate = new Transform[LiveChunks.SubRotate];
            var file = Path.Combine(AssetStore.Root, "live", "costume", costume, costume + "_avatar.json");
            if (!File.Exists(file))
            {
                Debug.LogWarning($"[campus] {costume}: no avatar JSON at {file}; the game's helper-bone rules stand in");
                return (move, rotate);
            }
            var names = JObject.Parse(File.ReadAllText(file))["subBones"];
            var byName = new Dictionary<string, Transform>();
            foreach (var t in model.GetComponentsInChildren<Transform>(true)) byName.TryAdd(t.name, t);
            void Bind(JToken list, Transform[] into)
            {
                if (list == null) return;
                int i = 0;
                foreach (var n in list)
                {
                    if (i >= into.Length) break;
                    into[i++] = byName.TryGetValue((string)n, out var t) ? t : null;
                }
            }
            Bind(names?["move"], move);
            Bind(names?["rotate"], rotate);
            return (move, rotate);
        }

        /// <summary>Pose her at show time t from the song's chunks (hidden while she's off stage or has no frames).</summary>
        public void Draw(LiveChunks.Window chunks, LiveRecording recording, float t)
        {
            Vector3 pos = default;
            Quaternion rot = Quaternion.identity;
            bool blend = false;
            bool on = Member.VisibleAt(t) && Member.CostumeAt(t) == Costume &&
                      chunks.SampleMotion(Member.cid, t, muscles, out pos, out rot, out blend);
            if (!on)
            {
                Hide();
                return;
            }
            pose.bodyPosition = pos;
            pose.bodyRotation = rot;
            Array.Copy(muscles, pose.muscles, LiveChunks.Muscles);
            handler.SetHumanPose(ref pose);
            if (!Model.activeSelf) Model.SetActive(true); // (posed first: her cloth starts from this pose)
            Shown = true;

            // the stream's helper bones, else the game's rules (not for twist-free recordings: those were recorded with
            // their helpers already placed), else as the prefab has them
            RecordedHelpers = chunks.SampleSub(Member.cid, t, blend, subPos, subRot);
            if (RecordedHelpers)
            {
                for (int i = 0; i < subMove.Length; i++)
                    if (subMove[i]) subMove[i].localPosition = new Vector3(subPos[i * 3], subPos[i * 3 + 1], subPos[i * 3 + 2]);
                for (int i = 0; i < subRotate.Length; i++)
                    if (subRotate[i]) subRotate[i].localRotation = new Quaternion(subRot[i * 4], subRot[i * 4 + 1], subRot[i * 4 + 2], subRot[i * 4 + 3]);
            }
            else if (twistDistribution) helpers?.Update();
            else helpers?.Rest();
            faceBones?.Copy();

            if (face != null)
            {
                var track = recording.Expressions(Member.cid);
                var (next, last, w) = LiveFaceTiming.ExpressionAt(track, t);
                float blink = LiveFaceTiming.SwitchBlink(track, t, ableBlink);
                chunks.SampleLip(Member.cid, t, mouth);
                // (ExpressionController.CrossFadeExpression's EaseInOut on the weight, as face.ts apply)
                face.Apply(next, last, LiveFaceTiming.EaseInOut(w), mouth, blink);
            }

            int shown = 0;
            foreach (var (item, bone, holder) in props)
            {
                bool held = item.ShownAt(t) && OwnerOf(item) == Costume;
                if (holder.gameObject.activeSelf != held) holder.gameObject.SetActive(held);
                if (!held) continue;
                holder.SetPositionAndRotation(bone.position, bone.rotation);
                shown++;
            }
            PropsShown = shown;
        }

        // A prop belongs to the costume it was spawned with (the game respawns them at each costume change).
        LiveRecording.Costume OwnerOf(LiveRecording.Item item)
        {
            LiveRecording.Costume owner = Member.costumes.FirstOrDefault();
            foreach (var c in Member.costumes) if (c.from <= item.from) owner = c;
            return owner;
        }

        public void Hide()
        {
            Shown = false;
            PropsShown = 0;
            if (Model && Model.activeSelf) Model.SetActive(false);
        }

        /// <summary>The pose set at the last Draw (body position and rotation, the 95 muscles).</summary>
        public HumanPose Pose => pose;

        /// <summary>A human bone's world position now (for checks against the browser's).</summary>
        public Vector3 Bone(HumanBodyBones bone) => Body.GetBoneTransform(bone).position;

        public void Dispose()
        {
            handler?.Dispose();
            if (rebuilt) Object.Destroy(rebuilt);
            if (Model) Object.Destroy(Model);
        }
    }
}
