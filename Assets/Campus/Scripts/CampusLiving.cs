using System;
using UnityEngine;

namespace HasuCampus
{
    /// <summary>
    /// Drives the living campus on stage 38 (docs/campus-roadmap.md M6): moves the non-player members along runtime
    /// NavMesh paths between their 4-slot school-day spots (CampusSchedule), simulates off-screen members virtually at
    /// walk speed so the minimap and streaming stay consistent, runs pairwise NPC-to-NPC meetings using real school
    /// story exchanges (CampusTalks.LoadPairExchange), and updates animation and cloth LOD by distance to the player.
    /// </summary>
    public sealed class CampusLiving
    {
        public enum AgentState { Idle, Walking, Chatting }

        /// <summary>An overheard line from a nearby NPC-to-NPC exchange (for the subtle HUD chip and tests).</summary>
        public struct AmbientBubble
        {
            public int cidA;
            public int cidB;
            public string speakerJa;
            public string lineJa;
            public string lineEn;
            public float distance;
            public Vector3 worldPosition;
        }

        /// <summary>Virtual off-screen walking speed (m/s), matching Kaho's measured mot_00_40420@l walk loop.</summary>
        public const float VirtualWalkSpeed = 0.58f;
        /// <summary>Two spawned NPCs stop to chat when they come within this flat distance (m).</summary>
        public const float MeetingDistance = 2.6f;
        /// <summary>How long each line of an NPC-to-NPC exchange stays up (s).</summary>
        public const float ChatLineSeconds = 3.2f;
        /// <summary>Minimum cooldown between NPC-to-NPC chats for a member (s).</summary>
        public const float ChatCooldownSeconds = 45f;
        /// <summary>Maximum distance from the player to show an ambient overheard subtitle chip (m).</summary>
        public const float AmbientRange = 10f;
        /// <summary>LOD distance thresholds (m): Near keeps full cloth and 60 Hz face/helpers; Mid disables cloth and halves rate.</summary>
        public static float NearLodDistance => Application.isMobilePlatform ? 12f : 18f;
        public const float MidLodDistance = 35f;
        /// <summary>Half the width of the band round each LOD threshold (m) in which a member keeps her level.</summary>
        public const float LodBand = 1.5f;

        const float CornerReach = 0.65f;
        const float ArriveRadius = 0.75f;
        const float StuckInterval = 2.5f;
        const float StuckMinMove = 0.25f;

        readonly CampusBootstrap boot;
        readonly CampusNavMesh navMesh;
        readonly CampusSchedule schedule;
        readonly Func<Vector3, Vector3> openSpot;

        /// <summary>The nearest overheard NPC-to-NPC exchange within AmbientRange, or null when none is visible.</summary>
        public AmbientBubble? ActiveAmbient { get; private set; }

        public CampusLiving(CampusBootstrap boot, CampusNavMesh navMesh, CampusSchedule schedule, Func<Vector3, Vector3> openSpot)
        {
            this.boot = boot;
            this.navMesh = navMesh;
            this.schedule = schedule;
            this.openSpot = openSpot;
        }

        /// <summary>Assign current-slot goals to any slot that has not been planned yet.</summary>
        public void SyncNewSlots()
        {
            if (boot == null || schedule == null) return;
            var now = schedule.Slot;
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var s = boot.Slots[i];
                if (!s.hasAssignedSlot) AssignGoal(s, now);
            }
        }

        /// <summary>Recompute goals and NavMesh paths for every non-player member right away (e.g. after manual time change).</summary>
        public void ReplanAll()
        {
            if (boot == null || schedule == null) return;
            var now = schedule.Slot;
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var s = boot.Slots[i];
                if (s.agentState == AgentState.Chatting) EndPairChat(s, applyCooldown: false, resume: false);
                AssignGoal(s, now);
            }
            ActiveAmbient = null;
        }

        /// <summary>Cleanly cancel active pair chats and ambient subtitle when leaving stage 38 for a room.</summary>
        public void PauseForRoom()
        {
            if (boot == null) return;
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var s = boot.Slots[i];
                if (s.agentState == AgentState.Chatting) EndPairChat(s, applyCooldown: false);
            }
            ActiveAmbient = null;
        }

        /// <summary>Called when a spawned member is freed past FarM.</summary>
        public void OnMemberFreed(CampusBootstrap.Slot s)
        {
            if (s != null && s.agentState == AgentState.Chatting) EndPairChat(s, applyCooldown: false);
        }

        /// <summary>Called when a slot is removed (e.g. player switches to walk as her).</summary>
        public void OnSlotRemoved(CampusBootstrap.Slot s)
        {
            if (s != null && s.agentState == AgentState.Chatting) EndPairChat(s, applyCooldown: false);
        }

        /// <summary>Immediately pause walking and cancel any NPC-to-NPC chat when the player talks to her.</summary>
        public void OnPlayerStartTalk(CampusBootstrap.Slot s)
        {
            if (s == null) return;
            if (s.agentState == AgentState.Chatting)
            {
                var partner = s.chatPartner;
                EndPairChat(s, applyCooldown: false);
                float brief = Time.time + 15f;
                s.chatCooldownUntil = Mathf.Max(s.chatCooldownUntil, brief);
                if (partner != null) partner.chatCooldownUntil = Mathf.Max(partner.chatCooldownUntil, brief);
            }
            if (s.member != null) s.member.wantSpeed = 0f;
            ActiveAmbient = null;
        }

        /// <summary>Resume her schedule after the player finishes talking to her.</summary>
        public void OnPlayerEndTalk(CampusBootstrap.Slot s)
        {
            if (s == null || !s.hasAssignedSlot) return;
            var pos = CurrentPosition(s);
            if (FlatDistance(pos, s.goal) > ArriveRadius) BuildPath(s, pos, s.goal);
            else s.agentState = AgentState.Idle;
        }

        /// <summary>Advance clock, pathing, virtual off-screen motion, pair meetings, LOD, and ambient subtitles.</summary>
        public void Tick(float dt)
        {
            if (boot == null || schedule == null || boot.Player == null) return;

            schedule.Advance(dt);
            var nowSlot = schedule.Slot;

            // 1. Ensure every slot is planned for the current time slot.
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var s = boot.Slots[i];
                if (!s.hasAssignedSlot || s.assignedSlot != nowSlot)
                {
                    if (s.agentState == AgentState.Chatting) EndPairChat(s, applyCooldown: false, resume: false);
                    AssignGoal(s, nowSlot);
                }
            }

            // 2. Keep the member the player is talking to stopped and facing the player.
            var talking = boot.Talking;
            if (talking != null)
            {
                if (talking.agentState == AgentState.Chatting) EndPairChat(talking, applyCooldown: false);
                if (talking.member != null)
                {
                    talking.member.wantSpeed = 0f;
                    var toPlayer = boot.Player.transform.position - talking.member.transform.position;
                    talking.member.wantYaw = Mathf.Atan2(toPlayer.x, toPlayer.z) * Mathf.Rad2Deg;
                    talking.spot = talking.member.transform.position;
                    talking.yaw = talking.member.transform.eulerAngles.y;
                }
            }

            // 3. Pairwise NPC-to-NPC meetings.
            UpdatePairChats(dt);

            // 4. Advance spawned and virtual off-screen walking along NavMesh paths.
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var s = boot.Slots[i];
                if (s == talking || s.agentState == AgentState.Chatting) continue;
                if (s.member != null) TickSpawned(s, dt);
                else TickVirtual(s, dt);
            }

            // 5. Update animation and cloth LOD by distance from player (never on player).
            UpdateLod();

            // 6. Pick the closest overheard NPC exchange within AmbientRange.
            UpdateAmbient();
        }

        void AssignGoal(CampusBootstrap.Slot s, CampusSchedule.DaySlot daySlot)
        {
            s.assignedSlot = daySlot;
            s.hasAssignedSlot = true;
            var target = schedule.TargetFor(s.data.cid, daySlot);
            Vector3 resolved;
            if (navMesh != null && navMesh.SampleFloor(target.position, out var snapped, 8f))
                resolved = snapped;
            else
                resolved = openSpot != null ? openSpot(target.position) : target.position;
            s.goal = resolved;
            s.goalYaw = target.yaw;

            var from = CurrentPosition(s);
            if (FlatDistance(from, s.goal) <= ArriveRadius)
            {
                s.path.Clear();
                s.cornerIndex = 0;
                s.agentState = AgentState.Idle;
            }
            else
            {
                BuildPath(s, from, s.goal);
            }
        }

        void BuildPath(CampusBootstrap.Slot s, Vector3 from, Vector3 to, bool keepStuckCount = false)
        {
            s.path.Clear();
            s.stuckTimer = 0f;
            s.stuckCheckPos = from;
            if (!keepStuckCount) s.stuckCount = 0;

            if (navMesh != null && navMesh.TryFindPath(from, to, s.path) && s.path.Count > 0)
            {
                s.cornerIndex = s.path.Count > 1 ? 1 : 0;
                s.agentState = AgentState.Walking;
                return;
            }

            // Graceful fallback when NavMesh data is unavailable or a path cannot be built.
            var safeTo = openSpot != null ? openSpot(to) : to;
            s.path.Add(from);
            s.path.Add(safeTo);
            s.cornerIndex = 1;
            s.agentState = AgentState.Walking;
        }

        void TickSpawned(CampusBootstrap.Slot s, float dt)
        {
            var m = s.member;
            var pos = m.transform.position;

            if (s.agentState == AgentState.Walking && s.path.Count > 0)
            {
                while (s.cornerIndex < s.path.Count - 1 && FlatDistance(pos, s.path[s.cornerIndex]) < CornerReach)
                    s.cornerIndex++;

                var targetCorner = s.path[Mathf.Min(s.cornerIndex, s.path.Count - 1)];
                bool lastCorner = s.cornerIndex >= s.path.Count - 1;
                float dist = FlatDistance(pos, targetCorner);

                if (lastCorner && dist <= ArriveRadius)
                {
                    s.path.Clear();
                    s.cornerIndex = 0;
                    s.agentState = AgentState.Idle;
                    m.wantSpeed = 0f;
                    m.wantYaw = s.goalYaw;
                }
                else
                {
                    var d = targetCorner - pos;
                    m.wantYaw = Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg;
                    m.wantSpeed = m.WalkSpeed > 0.01f ? m.WalkSpeed : VirtualWalkSpeed;

                    s.stuckTimer += dt;
                    if (s.stuckTimer >= StuckInterval)
                    {
                        float moved = FlatDistance(pos, s.stuckCheckPos);
                        s.stuckTimer = 0f;
                        s.stuckCheckPos = pos;
                        if (moved < StuckMinMove)
                        {
                            // blocked (you, or another member, on her spot or in her way): a new path, and if that
                            // doesn't help she stops, near her spot after two tries and anywhere after four, rather
                            // than walk in place; her next goal (the next slot, the end of a talk) sets her off again
                            s.stuckCount++;
                            if ((s.stuckCount >= 2 && FlatDistance(pos, s.goal) <= 3.5f) || s.stuckCount >= 4)
                            {
                                s.path.Clear();
                                s.agentState = AgentState.Idle;
                                m.wantSpeed = 0f;
                                m.wantYaw = s.goalYaw;
                            }
                            else
                            {
                                BuildPath(s, pos, s.goal, keepStuckCount: true);
                            }
                        }
                        else
                        {
                            s.stuckCount = 0;
                        }
                    }
                }
            }
            else
            {
                m.wantSpeed = 0f;
                m.wantYaw = s.goalYaw;
            }

            // Keep slot.spot and slot.yaw live so the minimap and streaming track her position.
            s.spot = m.transform.position;
            s.yaw = m.transform.eulerAngles.y;
        }

        void TickVirtual(CampusBootstrap.Slot s, float dt)
        {
            if (s.agentState != AgentState.Walking || s.path.Count == 0 || dt <= 0f) return;

            float remain = VirtualWalkSpeed * dt;
            while (remain > 0f && s.cornerIndex < s.path.Count)
            {
                var corner = s.path[s.cornerIndex];
                var diff = corner - s.spot;
                float flat = FlatDistance(s.spot, corner);
                if (flat <= remain || flat < 0.05f)
                {
                    if (flat > 0.01f) s.yaw = Mathf.Atan2(diff.x, diff.z) * Mathf.Rad2Deg;
                    s.spot = corner;
                    remain -= flat;
                    s.cornerIndex++;
                }
                else
                {
                    s.yaw = Mathf.Atan2(diff.x, diff.z) * Mathf.Rad2Deg;
                    s.spot = Vector3.MoveTowards(s.spot, corner, remain);
                    remain = 0f;
                }
            }

            if (s.cornerIndex >= s.path.Count)
            {
                // (at her goal, unless the path was partial: then she stays where it ended, not put through a wall)
                if (FlatDistance(s.spot, s.goal) <= ArriveRadius) s.spot = s.goal;
                s.yaw = s.goalYaw;
                s.path.Clear();
                s.cornerIndex = 0;
                s.agentState = AgentState.Idle;
            }
        }

        void UpdatePairChats(float dt)
        {
            float now = Time.time;

            // Advance existing chats (each pair processed once by ordering cid).
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var a = boot.Slots[i];
                if (a.agentState != AgentState.Chatting) continue;
                var b = a.chatPartner;
                if (b == null || b.chatPartner != a || !boot.Slots.Contains(b) || a == boot.Talking || b == boot.Talking)
                {
                    EndPairChat(a, applyCooldown: false);
                    continue;
                }
                if (a.data.cid > b.data.cid) continue;

                var posA = CurrentPosition(a);
                var posB = CurrentPosition(b);
                float yawA = Mathf.Atan2(posB.x - posA.x, posB.z - posA.z) * Mathf.Rad2Deg;
                float yawB = Mathf.Atan2(posA.x - posB.x, posA.z - posB.z) * Mathf.Rad2Deg;
                a.yaw = yawA;
                b.yaw = yawB;
                if (a.member != null) { a.member.wantSpeed = 0f; a.member.wantYaw = yawA; a.spot = a.member.transform.position; }
                if (b.member != null) { b.member.wantSpeed = 0f; b.member.wantYaw = yawB; b.spot = b.member.transform.position; }

                a.chatTimer += dt;
                b.chatTimer = a.chatTimer;
                if (a.chatTimer >= ChatLineSeconds)
                {
                    a.chatTimer = 0f;
                    b.chatTimer = 0f;
                    a.chatLineIndex++;
                    b.chatLineIndex = a.chatLineIndex;
                    if (a.chatTalk == null || a.chatLineIndex >= a.chatTalk.lines.Count)
                        EndPairChat(a, applyCooldown: true);
                }
            }

            // Detect new meetings between spawned non-talking NPCs off cooldown.
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var a = boot.Slots[i];
                if (a.member == null || a == boot.Talking || a.agentState == AgentState.Chatting || now < a.chatCooldownUntil)
                    continue;

                for (int j = i + 1; j < boot.Slots.Count; j++)
                {
                    var b = boot.Slots[j];
                    if (b.member == null || b == boot.Talking || b.agentState == AgentState.Chatting || now < b.chatCooldownUntil)
                        continue;

                    if (FlatDistance(a.member.transform.position, b.member.transform.position) > MeetingDistance)
                        continue;

                    // an exchange the story has between them where they are (its background or 3D set: the campus
                    // place, make_campus_npcs.py), else one from elsewhere at school
                    var place = schedule.PlaceAt((a.member.transform.position + b.member.transform.position) * 0.5f);
                    bool atPlace = false;
                    var exchange = boot.Talks != null ? boot.Talks.LoadPairExchange(a.data.cid, b.data.cid, place, out atPlace) : null;
                    if (exchange == null || exchange.lines == null || exchange.lines.Count == 0)
                        continue;

                    StartPairChat(a, b, exchange, place, atPlace);
                    break;
                }
            }
        }

        void StartPairChat(CampusBootstrap.Slot a, CampusBootstrap.Slot b, CampusTalks.Talk exchange, string place, bool atPlace)
        {
            a.chatPlace = b.chatPlace = place;
            a.chatAtPlace = b.chatAtPlace = atPlace;
            a.agentState = AgentState.Chatting;
            b.agentState = AgentState.Chatting;
            a.chatPartner = b;
            b.chatPartner = a;
            a.chatTalk = exchange;
            b.chatTalk = exchange;
            a.chatLineIndex = 0;
            b.chatLineIndex = 0;
            a.chatTimer = 0f;
            b.chatTimer = 0f;

            var posA = CurrentPosition(a);
            var posB = CurrentPosition(b);
            float yawA = Mathf.Atan2(posB.x - posA.x, posB.z - posA.z) * Mathf.Rad2Deg;
            float yawB = Mathf.Atan2(posA.x - posB.x, posA.z - posB.z) * Mathf.Rad2Deg;
            a.yaw = yawA;
            b.yaw = yawB;
            if (a.member != null) { a.member.wantSpeed = 0f; a.member.wantYaw = yawA; }
            if (b.member != null) { b.member.wantSpeed = 0f; b.member.wantYaw = yawB; }
            Debug.Log(atPlace
                ? $"[campus] {a.data.name} and {b.data.name} met at the {place} for a {exchange.lines.Count}-line exchange the story has there"
                : $"[campus] {a.data.name} and {b.data.name} met {(place != null ? $"at the {place}, where the story has no exchange of theirs" : "away from the story's campus places")}: " +
                  $"a {exchange.lines.Count}-line exchange from elsewhere at school");
        }

        /// <summary>
        /// End a pair's chat. With `resume`, both go on to their goals (ResumeAfterChat skips the one you're talking to);
        /// without, the caller gives them new goals itself (a change of slot).
        /// </summary>
        void EndPairChat(CampusBootstrap.Slot s, bool applyCooldown, bool resume = true)
        {
            var p = s.chatPartner;
            float until = Time.time + ChatCooldownSeconds;
            ClearChatFields(s, applyCooldown ? until : s.chatCooldownUntil);
            bool paired = p != null && p.chatPartner == s;
            if (paired) ClearChatFields(p, applyCooldown ? until : p.chatCooldownUntil);
            if (!resume) return;
            ResumeAfterChat(s);
            if (paired) ResumeAfterChat(p);
        }

        static void ClearChatFields(CampusBootstrap.Slot s, float cooldownUntil)
        {
            s.chatPartner = null;
            s.chatTalk = null;
            s.chatPlace = null;
            s.chatAtPlace = false;
            s.chatLineIndex = 0;
            s.chatTimer = 0f;
            s.chatCooldownUntil = cooldownUntil;
            if (s.agentState == AgentState.Chatting) s.agentState = AgentState.Idle;
        }

        void ResumeAfterChat(CampusBootstrap.Slot s)
        {
            if (s == null || s == boot.Talking || !s.hasAssignedSlot) return;
            var pos = CurrentPosition(s);
            if (FlatDistance(pos, s.goal) > ArriveRadius) BuildPath(s, pos, s.goal);
            else s.agentState = AgentState.Idle;
        }

        void UpdateLod()
        {
            var playerPos = boot.Player.transform.position;
            float nearLod = NearLodDistance;
            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var m = boot.Slots[i].member;
                if (m == null) continue;
                float d = Vector3.Distance(m.transform.position, playerPos);
                // (a band of LodBand m round each threshold: a member walking along one doesn't flip her cloth on and off,
                // and each time MagicaCloth is enabled again its simulation starts over)
                int was = m.LodLevel;
                float toMid = nearLod + (was == 0 ? LodBand : -LodBand);
                float toFar = MidLodDistance + (was == 2 ? -LodBand : LodBand);
                int level = d <= toMid ? 0 : d <= toFar ? 1 : 2;
                if (level != was) m.SetLod(level);
            }
        }

        void UpdateAmbient()
        {
            if (boot.Talking != null
                || (boot.Hud != null && (boot.Hud.MenuOpen || boot.Hud.MapOpen))
                || (boot.Menu != null && boot.Menu.Open))
            {
                ActiveAmbient = null;
                return;
            }

            var playerPos = boot.Player.transform.position;
            AmbientBubble? best = null;
            float bestDist = AmbientRange;

            for (int i = 0; i < boot.Slots.Count; i++)
            {
                var a = boot.Slots[i];
                if (a.agentState != AgentState.Chatting || a.chatPartner == null || a.chatTalk == null) continue;
                var b = a.chatPartner;
                if (a.data.cid > b.data.cid) continue;
                if (a.chatLineIndex < 0 || a.chatLineIndex >= a.chatTalk.lines.Count) continue;

                var mid = (CurrentPosition(a) + CurrentPosition(b)) * 0.5f;
                float d = Vector3.Distance(playerPos, mid);
                if (d < bestDist)
                {
                    var line = a.chatTalk.lines[a.chatLineIndex];
                    string speakerJa = boot.Talks != null ? boot.Talks.SpeakerName(line.speaker, a.data.cid) : a.data.ja;
                    bestDist = d;
                    best = new AmbientBubble
                    {
                        cidA = a.data.cid,
                        cidB = b.data.cid,
                        speakerJa = speakerJa,
                        lineJa = line.ja ?? "",
                        lineEn = line.en ?? "",
                        distance = d,
                        worldPosition = mid,
                    };
                }
            }

            ActiveAmbient = best;
        }

        static Vector3 CurrentPosition(CampusBootstrap.Slot s) =>
            s.member != null ? s.member.transform.position : s.spot;

        static float FlatDistance(Vector3 a, Vector3 b)
        {
            float dx = a.x - b.x;
            float dz = a.z - b.z;
            return Mathf.Sqrt(dx * dx + dz * dz);
        }
    }
}
