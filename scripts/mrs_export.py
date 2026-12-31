#!/usr/bin/env python3
"""Export a Monobit MRS archive (Fes×LIVE / With×MEETS before 2025-05-29) for the choreo viewer, in
the format scripts/alst_export.py writes: index.json, motion/, sub/, lip/, expressions.json and
items.json.

An MRS recording is archive/mrs/<rec>/<name>.iarc (index) + segment_<uuid>_NNNN.ias (10 s each),
plain bytes, read by the client's Theater.ArchiveSegmentData: a header, init lists (the room state
at the segment's start: spawned objects and buffered RPCs), then timeline records until the end of
the file. LoadTimeLineData (5.1.0 RVA 0x7F14AE0) reads u32 time_ms (since the recording started) |
u8 payload type | u8 | u16 size, then <size> bytes of payload. Payload types:

  11  RPC: u8 target | u32 owner | u16 | u16 object id | u32 len + method | u32 len + data |
      u32 len + option. data is a MrsFoundationLibrary object[] (u32 count, then tagged values:
      0x81 bool, 0x85 i32, 0x86 i64, 0x8b f32, 0xc7 byte[] = u32 len + bytes, ...); option is a
      Hashtable {0: i64 send time, Unix ms}.
  12  CommandPacket: the director's commands; the 102-byte one carries {i64 timeline id, f32 0}:
      the stage timeline (3d_timeline_<id>) that starts then.
  13  spawn: u32 object id | u32 len + prefab name | u32 len + params. Communicator params hold
      int[]{character id}; 3d_costume_<id> params int[]{character id, costume id}, then the avatar
      root as Quaternion (0x73) + Vector3 (0x71), like ALST's CharacterModelInitialData;
      CharacterItemManipulator params object[]{character id, item id, visible}.
  14  destroy: u32 object id | option.
  18  program audio (MusicBroadcaster Opus, see mrs_audio_sync.py); 10 audience/camera packets.

The members' streams are the same as ALST's, as RPCs on their communicators:
  ReceiveMotion(byte[542])     MotionCommunicator: the ALST MotionPacket without its trailing time
  ReceiveLipSync(byte[6])      LipCommunicator: Mouth A, I, U, E, O, Close, 0-100
  ReceiveExpression(byte[4])   ExpressionCommunicator: NextId, LastId, Weight 0-100, IsSwitchControl
  UpdateAvatarVisibility(bool) VisibleCommunicator (ReceiveVisible is FootShadowManipulator's)
  ReceiveItemVisible(bool)     CharacterItemManipulator
  ReceiveAudienceReaction(byte[1]) the operator's crowd reaction, the PatternId (ALST's AudienceReactionReceiver;
                               from 2024-07-31 on), in type 10 records: a u32 (11) and then the RPC's layout
                               -> index.json audienceReactions [[t, pattern]]
The 2023 recordings send motion as SyncMotionData(byte[668], 672 with a Jaw) on the costume (mrs_smd.py) and lip-sync
and expressions as CommandPackets whose first value is the communicator's object id << 16:
  lip-sync     object[6] {u32 id << 16, byte A, I, U, E, O}
  expression   object[4] {u32 id << 16, i32 NextId, i32 LastId, f32 Weight 0-100}: the operator's slider, a ramp of
               packets over about 0.2 s
  switch       object[3] {u32 id << 16, i32 NextId, i32 LastId}: the operator's button, ReceiveExpression with
               IsSwitchControl (written as a switch packet, weight 0). In fes-20231129 its LastId is the previous switch's
               NextId for 3890 of the 3949 after the video starts, and 2661 of all 4022 re-send the same expression (66-75%
               per recording); the archive videos' eye closures follow them as they follow ALST's switch packets (#458,
               docs/live-viewer.md)

Times: each RPC's send time (the sender's clock, jitter-free) is mapped onto the timeline clock by
the median of (send - time_ms), then onto the archive video's clock with --sync: the
(timeline s, video - timeline s) pairs scripts/mrs_audio_sync.py measures by cross-correlating the
recording's program audio with the video's, interpolated linearly.

Usage:
  mrs_export.py <archive/mrs/<rec> dir> <out dir> --sync 800:0.709,4200:0.809 [--title ...]
      [--live-start ISO] [--video archive/hls/<date>/index.m3u8] [--chunk-seconds 60]
  mrs_export.py <archive/mrs/<rec> dir> <out dir> --camera-only   (rewrites camera.json and index.json's cameras from
      an existing index.json's stored clock; nothing else)
  mrs_export.py <archive/mrs/<rec> dir> <out dir> --reactions-only   (adds audienceReactions to an existing
      index.json, on its stored clock)
  mrs_export.py <archive/mrs/<rec> dir> <out dir> --faces-only   (rewrites expressions.json from an existing
      index.json's stored clock; nothing else)
"""
from __future__ import annotations

import argparse
import bisect
import itertools
import json
import re
import statistics
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import alst_decode as A  # noqa: E402
from alst_export import (carry_timeline_notes, details_fields, drop_reset_frames, unity_euler_quat,  # noqa: E402
                         write_chunk, write_expressions, write_faces, write_items, write_sub_chunk)

RPC, COMMAND, SPAWN, DESTROY = 11, 12, 13, 14
# --body-delay measured per live (scripts/live_beat_sync.py against the archive video's music, docs/live-viewer.md "The
# 2023 SyncMotionData body"), by output folder name: the default when neither the flag nor the folder's index.json says
BODY_DELAY = {"fes-20231228": 0.30, "fes-20240131": 0.30}
# How late the 2023 recordings' expression CommandPackets (the slider's and the switch) sit on their archive video, by
# output folder: seconds, or [video s, seconds] pairs (linear between, held outside), moved that much earlier. Measured
# with scripts/live_blink_sync.py from the members' eye closures after their switches (the game shuts the eyes 0.1 s after
# a switch; #468, docs/live-viewer.md "The 2023 expression packets sit late on the video"); the lips and the body keep
# their own clocks. index.json clock.exprDelay, where a full export recorded it, wins.
EXPR_DELAY: dict = {
    # whole-live windows (600 s, the most common delay where at least 6 closures and a quarter of them agree): rising
    "fes-20231030": [[300, 0.235], [900, 0.234], [1500, 0.272], [2700, 0.363], [3300, 0.36], [3900, 0.419]],
    "fes-20231030-2": 0.22,  # Kozue's close-ups at 75-115 and 870-895 s: 0.217 both
    # close-ups: Kaho, Sayaka, Rurino, Kozue 0.30-0.333 at 386-475 s, Kozue 0.233 at 2636-2662 s, Kozue and Rurino 0.30
    # at 3509-3564 s
    "fes-20231129": [[420, 0.31], [2650, 0.233], [3530, 0.30]],
    "fes-20231228": [[300, 0.406], [900, 0.444], [1170, 0.467]],  # windows; Kaho's close-up at 1162-1181 s (7 of 7)
    "fes-20240131": [[300, 0.375], [900, 0.401], [1500, 0.404], [2100, 0.413], [2700, 0.436], [3300, 0.432]],
    "wm-20231130": 0.23,  # the AFTER close-ups (1400-1700 s): Kaho 0.233, Sayaka 0.20, Rurino 0.233, Kozue 0.267
    "wm-20231231": [[300, 0.234], [900, 0.183]],  # windows
    # wm-20231102 is on time: 0.01 in its windows, 0.03-0.07 in its AFTER close-ups
    # wm-20231116: unmeasured (too few clean closures: crowded group shots, red birthday decorations against Tsuzuri's eyes)
}
RECORD_TYPES = {10, RPC, COMMAND, SPAWN, DESTROY, 18}
MOTION_BYTES = 542
SMD_SIZES = (668, 672)  # 2023 recordings' SyncMotionData, 672 with a Jaw word (mrs_smd.SMD_SIZES)
LIP_COMMAND = bytes.fromhex("1a000000020000008101c00600000089")  # 2023 lip-sync CommandPacket
EXPR_COMMAND = bytes.fromhex("1f000000020000008101c00400000089")  # 2023 expression CommandPacket
SWITCH_COMMAND = bytes.fromhex("1a000000020000008101c00300000089")  # 2023 expression switch CommandPacket
GAP_SECONDS = 2.0  # slack when snapping a missing segment's span to the motion frames around it
SEND_TIME = bytes.fromhex("e10100000087008a")  # Hashtable, 1 entry, byte key 0, long value
# an init-list spawn entry: u32 object id, u32 len + name, u32 len + params
INIT_SPAWN = re.compile(
    rb"(....)([\x0f-\x20]\x00\x00\x00)(MotionCommunicator|LipCommunicator|ExpressionCommunicator|"
    rb"VisibleCommunicator|CharacterItemManipulator|3d_costume_\d{10}|"
    rb"Prefabs/Camera/FixedCamera|Prefabs/Camera/Cameraman|Prefabs/Camera/VirtualCamera|VirtualCameraContainer|"
    rb"Prefabs/ScenePropManipulator|FootShadowManipulator|CharacterPositionCommunicator|3d_footshadow_radiotower)(....)", re.S)
# a With×MEETS room's scene-level state, buffered at the start of every segment like the spawns: u32 length + name,
# u32 length + the RPC's data (object[1])
SCENE_STATE = re.compile(rb"(\x11\x00\x00\x00SyncDynamicCamera|\x0e\x00\x00\x00SyncCoverImage)(....)", re.S)
# A room prop's buffered state in a segment's init lists: u16 object id | u32 name length | name | u32 data length | data.
# ScenePropManipulator's Move (Vector3, Unity world metres), Rotate (Quaternion x, y, z, w) and SwitchVisible (bool):
# the props the broadcast moved (wm-20250510's tablet, prop 21, angled into a corner) or took away (wm-20250501's desk and
# laptop, props 7 and 10, at 1352 s of the video), re-stated at every segment's start and sent as timeline RPCs when they change.
# ShowTvScreen (string: the picture's file name, "" = none) is the whiteboard / TV picture, ALST's JoinedImageFileName
# (wm-20250501: gkhgciwl…jpg on the whiteboard, prop 4, fdkdpcww…jpg on the wall monitor, prop 5).
PROP_STATE = re.compile(rb"(..)(\x04\x00\x00\x00Move|\x06\x00\x00\x00Rotate|\x0d\x00\x00\x00SwitchVisible|"
                        rb"\x0c\x00\x00\x00ShowTvScreen)(....)", re.S)
PROP_RPCS = ("Move", "Rotate", "SwitchVisible", "ShowTvScreen")
# A hand item's buffered visibility in the init lists, like the props' (wm-20250113: object 129's Santa hat is
# ReceiveItemVisible(false) for the whole stream; without it Sayaka wore it over her party cone).
ITEM_STATE = re.compile(rb"(..)(\x12\x00\x00\x00ReceiveItemVisible)(....)", re.S)
# A member's buffered stage placement, CharacterPositionCommunicator (Inspix.CharacterPosition.PositionReceiver, spawn
# params [characterId]) ReceivePosition (Vector3): PositionController.SetPosition (5.1.0 RVA 0x4FCFE6C) sets an anchor's
# world position, and Initialize (RVA 0x4FCF888) has the avatar follow that anchor by a ParentConstraint with her own
# starting position as the translation offset, so her root is her spawn position plus this. Of the 61 MRS streams only
# wm-20241207 sends any (Ginko -0.3, Kosuzu 0, Hime 0.35 along x, for the whole stream): without it the two stood
# 0.3 m too far out at either side, cut off by the frame.
POSITION_STATE = re.compile(rb"(..)(\x0f\x00\x00\x00ReceivePosition)(....)", re.S)
# A member's foot shadow switch, buffered like the rest: ReceiveFootShadowActive (bool) on the 2023-24 recordings' shadow
# object, a `3d_footshadow_radiotower` spawned with [characterId] (in no dump; the viewer draws the With×MEETS metaball
# shadow), or FootShadowManipulator's ReceiveVisible (2024-05 on). wm-20240302, -0330, -0427 and -0502 state theirs only
# here (on for the whole stream, off in the last seconds); until 2026-12-24 they had no shadow at all.
SHADOW_STATE = re.compile(rb"(..)(\x17\x00\x00\x00ReceiveFootShadowActive|\x0e\x00\x00\x00ReceiveVisible)(....)", re.S)
# The virtual camera's field of view, VirtualCameraContainer's ReceiveFoV (byte, vertical degrees; ALST's RpcId 1
# SyncProperty<byte> Fov), buffered like the rest: each recording that has it states one value at every segment's start
# and never changes it (2026-12-31: 60 in fes-20231129 and fes-20231228, 80 in fes-20240131, 40 in fes-20240229,
# -0328 and -0429, 35 in fes-20250126-2 and -0430, 38 in wm-20231231, 41 in the 2025 With×MEETS that have it).
FOV_STATE = re.compile(rb"(..)(\x0a\x00\x00\x00ReceiveFoV)(....)", re.S)


def records(data: bytes) -> tuple[int, list[tuple[int, int, bytes]]]:
    """-> (offset of the timeline, [(time_ms, payload type, payload)]). The timeline is found from
    its first motion record (ReceiveMotion, or the 2023 recordings' SyncMotionData) or heartbeat (sent
    twice a second, so segments without motion keep their spawns and commands), then followed back
    while the record before ends exactly there."""
    first = None
    for m in re.finditer(rb"\x0d\x00\x00\x00ReceiveMotion|\x0e\x00\x00\x00SyncMotionData|"
                         rb"\x10\x00\x00\x00receiveHeartBeat", data):
        if m.start() >= 17 and data[m.start() - 13] == RPC:
            first = m.start() - 17
            break
    if first is None:
        return len(data), []
    t_first = struct.unpack_from("<I", data, first)[0]
    start = first
    while True:
        for p in range(max(0, start - 4096), start - 7):
            t, pt, _, size = struct.unpack_from("<IBBH", data, p)
            if p + 8 + size == start and pt in RECORD_TYPES and abs(t - t_first) < 15000:
                start = p
                break
        else:
            break
    out, o = [], start
    while o + 8 <= len(data):
        t, pt, _, size = struct.unpack_from("<IBBH", data, o)
        if o + 8 + size > len(data):
            break
        out.append((t, pt, data[o + 8:o + 8 + size]))
        o += 8 + size
    return start, out


def tagged(b: bytes, o: int):
    """One MrsFoundationLibrary value at o -> (value, next offset)."""
    tag = b[o]
    o += 1
    if tag in (0x81, 0x87):
        return b[o], o + 1
    if tag == 0x85:
        return struct.unpack_from("<i", b, o)[0], o + 4
    if tag in (0x86, 0x8a):
        return struct.unpack_from("<q", b, o)[0], o + 8
    if tag == 0x8b:
        return struct.unpack_from("<f", b, o)[0], o + 4
    if tag == 0xc7:
        n = struct.unpack_from("<I", b, o)[0]
        return b[o + 4:o + 4 + n], o + 4 + n
    if tag == 0x8d:  # string: u16 byte count, UTF-8 (FixedCamera names, SyncCoverImage)
        n = struct.unpack_from("<H", b, o)[0]
        return b[o + 2:o + 2 + n].decode("utf-8", "replace"), o + 2 + n
    if tag == 0x71:  # Vector3
        return [round(v, 6) for v in struct.unpack_from("<3f", b, o)], o + 12
    if tag == 0x73:  # Quaternion x, y, z, w
        return [round(v, 6) for v in struct.unpack_from("<4f", b, o)], o + 16
    if tag == 0xc0:
        n = struct.unpack_from("<I", b, o)[0]
        o += 4
        vals = []
        for _ in range(n):
            v, o = tagged(b, o)
            vals.append(v)
        return vals, o
    raise ValueError(f"tag {tag:#x}")


def spawn_params(params: bytes) -> tuple[list, tuple | None]:
    """-> (the first array in a spawn's params, (position, rotation x/y/z/w) or None)."""
    i = params.find(b"\xc0")
    while i >= 0:
        try:
            vals, o = tagged(params, i)
        except (ValueError, struct.error, IndexError):
            i = params.find(b"\xc0", i + 1)
            continue
        root = None
        if params[o:o + 1] == b"\x73" and params[o + 17:o + 18] == b"\x71":
            q = struct.unpack_from("<4f", params, o + 1)
            p = struct.unpack_from("<3f", params, o + 18)
            root = ([round(v, 6) for v in p], [round(v, 6) for v in q])
        return vals, root
    return [], None


def rpc(body: bytes) -> tuple[int, str, list, int | None]:
    """-> (object id, method, data values, send time ms or None)."""
    uid, nl = struct.unpack_from("<HI", body, 7)
    name = body[13:13 + nl].decode("ascii", "replace")
    p = 13 + nl
    dl = struct.unpack_from("<I", body, p)[0]
    data = body[p + 4:p + 4 + dl]
    opt = body[p + 8 + dl:]
    vals = []
    if len(data) >= 4:
        o = 4
        try:
            for _ in range(struct.unpack_from("<I", data, 0)[0]):
                v, o = tagged(data, o)
                vals.append(v)
        except (ValueError, struct.error, IndexError):
            pass
    sent = struct.unpack_from("<q", opt, 8)[0] if opt[:8] == SEND_TIME and len(opt) >= 16 else None
    return uid, name, vals, sent


class Clock:
    """send ms / timeline ms -> video seconds."""

    def __init__(self, send_offset_ms: float, sync: list[tuple[float, float]]):
        self.send_offset_ms, self.sync = send_offset_ms, sorted(sync)

    def video(self, timeline_s: float) -> float:
        s = self.sync
        if len(s) == 1:
            return timeline_s + s[0][1]
        (t0, o0), (t1, o1) = (s[0], s[1]) if timeline_s <= s[0][0] else (s[-2], s[-1])
        for a, b in zip(s, s[1:]):
            if a[0] <= timeline_s <= b[0]:
                (t0, o0), (t1, o1) = a, b
        return timeline_s + o0 + (o1 - o0) * (timeline_s - t0) / (t1 - t0)

    def at(self, t_ms: int, sent: int | None) -> float:
        tl = (sent - self.send_offset_ms) if sent is not None else t_ms
        return round(self.video(tl / 1000.0), 4)


REACTION = "ReceiveAudienceReaction"
AUDIENCE = 10  # record type of the audience RPCs: u32 11, then the type 11 layout from its owner on, so rpc() reads it


def reaction_row(body: bytes, t_ms: int, clock: Clock, seen: set) -> list | None:
    """A ReceiveAudienceReaction RPC -> [video s, pattern id], once per send time (segments overlap), or None."""
    _uid, name, vals, sent = rpc(body)
    if name != REACTION or not vals or not isinstance(vals[0], bytes) or not vals[0]:
        return None
    key = sent if sent is not None else -t_ms
    if key in seen:
        return None
    seen.add(key)
    t = clock.at(t_ms, sent)
    return [round(t, 3), vals[0][0]] if t >= 0 else None


def prop_spawn(props: dict, uid: int, vals: list, t: float) -> None:
    """Prefabs/ScenePropManipulator params [propId]: at its prefab's pose until a Move / Rotate (prop_state). A destroyed
    prop's entry is kept under ("gone", uid, until), so the object id can spawn again (not a replay from the segments'
    overlap of a spawn before that destroy)."""
    if any(k[1] == uid and e["until"] >= t for k, e in props.items() if isinstance(k, tuple)):
        return
    if vals and uid not in props:
        props[uid] = {"prop": vals[0], "from": round(max(0.0, t), 3), "until": None,
                      "visible": [[round(max(0.0, t), 3), 1]], "position": [], "rotation": [], "trigger": [], "images": []}


def prop_state(props: dict, uid: int, name: str, vals: list, t: float) -> None:
    """A room prop's Move / Rotate / SwitchVisible / ShowTvScreen, from a segment's init lists or the timeline: appended on
    change, in alst_export.py's props.json form (position Unity world metres, rotation Unity x, y, z, w, images the picture
    names)."""
    entry = props.get(uid)
    if entry is None or not vals:
        return
    t = round(max(entry["from"], t), 3)
    v = vals[0]
    if name == "Move" and isinstance(v, (list, tuple)) and len(v) == 3:
        key, val = "position", [round(x, 4) for x in v]
    elif name == "Rotate" and isinstance(v, (list, tuple)) and len(v) == 4:
        key, val = "rotation", [round(x, 5) for x in v]
    elif name == "SwitchVisible":
        key, val = "visible", int(bool(v))
    elif name == "ShowTvScreen" and isinstance(v, str):
        key, val = "images", v
    else:
        return
    set_row(entry[key], t, val)


def set_row(rows: list, t: float, val) -> None:
    """Append a change. A value at the same time as the last replaces it (a segment's init lists at the prop's spawn); an
    older one is a replay from the segments' overlap (up to ~0.2 s) and is dropped."""
    if rows and rows[-1][0] > t:
        return
    if rows and rows[-1][0] == t:
        rows[-1][1] = val
        if len(rows) > 1 and rows[-2][1] == val:
            rows.pop()
    elif not rows or rows[-1][1] != val:
        rows.append([t, val])


def item_spawn(items: dict, uid: int, vals: list, t: float) -> None:
    """CharacterItemManipulator params object[]{character id, item id, visible}."""
    cid = vals[0] if vals and vals[0] in A.CHARACTERS else None
    if cid and len(vals) >= 2 and uid not in items["open"]:
        entry = {"cid": cid, "item": vals[1], "from": round(max(0.0, t), 3), "until": None,
                 "visible": [[round(max(0.0, t), 3), int(bool(vals[2]) if len(vals) > 2 else 1)]]}
        items["open"][uid] = entry
        items["all"].append(entry)


def item_visible(items: dict, uid: int, v, t: float) -> None:
    """ReceiveItemVisible, from the timeline or a segment's init lists: before the archive video starts it sets the state
    at its start, after that a change."""
    entry = items["open"].get(uid)
    if entry is None:
        return
    vis = entry["visible"]
    if t < -1.0:  # the latest state before the video, whichever segment states it last
        if vis[-1][0] <= 0 and t >= items.setdefault("pre", {}).get(uid, -1e9):
            items["pre"][uid] = t
            vis[-1][1] = int(bool(v))
        return
    set_row(vis, round(max(entry["from"], t), 3), int(bool(v)))


def init_rpcs(pattern: re.Pattern, data: bytes, start: int):
    """-> (object id, method, first value) of the buffered RPCs `pattern` matches in a segment's init lists: u16 object id |
    u32 name length | name | u32 data length | data (an object[]). Group 1 the id, 2 the name with its length, 3 the
    data length."""
    for m in pattern.finditer(data, 0, start):
        blob = data[m.end():m.end() + struct.unpack("<I", m.group(3))[0]]
        try:
            v = tagged(blob, 4)[0] if len(blob) > 4 else None
        except (ValueError, struct.error, IndexError):
            continue
        yield struct.unpack("<H", m.group(1))[0], m.group(2)[4:].decode(), v


def is_bool(v) -> bool:
    return v in (0, 1) and not isinstance(v, (list, tuple, str, bytes))  # a bool: tag 0x81, one byte


def as_vector3(v) -> list | None:
    if isinstance(v, (list, tuple)) and len(v) == 3 and all(isinstance(x, (int, float)) for x in v):
        return [round(x, 4) for x in v]
    return None


def init_item_states(data: bytes, start: int):
    """-> (object id, visible) of the hand items' ReceiveItemVisible in a segment's init lists."""
    for uid, _, v in init_rpcs(ITEM_STATE, data, start):
        if is_bool(v):
            yield uid, bool(v)


def prop_destroy(props: dict, uid: int, t: float) -> None:
    if uid in props:
        entry = props.pop(uid)
        entry["until"] = round(t, 3)
        props[("gone", uid, entry["until"])] = entry


def init_prop_states(data: bytes, start: int):
    """-> (object id, method, values) of the room props' Move / Rotate / SwitchVisible / ShowTvScreen in a segment's init
    lists."""
    for uid, name, v in init_rpcs(PROP_STATE, data, start):
        yield uid, name, [] if v is None else [v]


# The 2023-11 to 2024-03 club-room streams (wm-20231102 to wm-20240330) spawn props from an older numbering: ids above
# the final liveprops' 106 (which no final prefab has, so a later recording can't spawn them) alongside 10, 16 and 21,
# which meant other things then. Each mapped id's recorded Move is its final prefab's own pose; why each id maps where it
# does, and which stay out: docs/live-viewer.md, "Room props" (approved by the user 2026-12-23, #171).
OLD_CLUB_ROOM_PROPS = {10: 5, 16: 7, 21: 10, 120: 4, 118: 6, 114: 79, 115: 78, 112: 77, 113: 77}
# Where a mapped prop stood when the recording has no Move for it and the final prefab's own pose is wrong for it, fitted
# to the archive video (the user's ask, 2026-12-23): 114, wm-20231102's Halloween balloons (079), its root moved so
# the balloons projected through the cameraman camera on air at 678 s overlap the broadcast's (orange/purple pixels in
# the frame's bottom 180 rows: IoU 0.59, 0 at the prefab's pose); docs/live-viewer.md, "Room props".
OLD_CLUB_ROOM_POSES = {114: [-0.05, 0.0, 2.6]}
# Mapped ids that were only part of their final prefab (approved by the user 2026-12-25, #175): the viewer draws just
# these subtrees of it (the row's "parts"). 112/113, wm-20231116's decorations for Tsuzuri's birthday, are 077's floor
# balloons and its bunting (at the prefab's pose); 077's HAPPY BIRTHDAY letter balloons came later. 112's recorded Move
# placed the balloons themselves (row "partAtMove": its height, 0.018 m, is theirs in 077, 0.02, and the archive shows them
# there, not 1 m back as 077's root there would; they were probably their own prefab, pp094, then).
OLD_CLUB_ROOM_PARTS = {112: ["Him_balloon"], 113: ["Him_flag"]}
OLD_CLUB_ROOM_PART_AT_MOVE = {112}
LAST_PROP_ID = 106  # the final masterdata's liveprops


def init_positions(data: bytes, start: int):
    """-> (object id, position) of the CharacterPositionCommunicators' ReceivePosition in a segment's init lists."""
    for uid, _, v in init_rpcs(POSITION_STATE, data, start):
        if (pos := as_vector3(v)) is not None:
            yield uid, pos


def init_shadow_states(data: bytes, start: int):
    """-> (object id, method, on) of the foot shadow switches in a segment's init lists (SHADOW_STATE)."""
    for uid, name, v in init_rpcs(SHADOW_STATE, data, start):
        if is_bool(v):
            yield uid, name, int(v)


def is_shadow_switch(prefab: str, method: str) -> bool:
    return (method == "ReceiveVisible" and prefab == "FootShadowManipulator") or (
        method == "ReceiveFootShadowActive")


def shadow_switch(shadow: dict, cid: int, on: int, t: float) -> None:
    """A member's foot shadow on or off at t: on from the start (the archive videos show them) until switched."""
    set_row(shadow.setdefault(cid, [[0.0, 1]]), round(max(0.0, t), 3), on)


def set_offset(offsets: dict, cid: int | None, pos: list) -> None:
    """A member's placement (POSITION_STATE): one per stream so far; say so if a recording moves someone mid-stream."""
    if cid is None:
        return
    if offsets.get(cid, pos) != pos:
        print(f"warning: {cid} moved from {offsets[cid]} to {pos}; index.json roots keep the first")
        return
    offsets[cid] = pos


def placed_root(root: list | None, offset: list | None) -> list | None:
    """A costume's root: its spawn position plus the member's placement (POSITION_STATE). Without a spawn root there is
    nothing to place it from (the viewer's legacy root stands in): left as it is."""
    if root is None or not offset or not any(offset):
        return root
    return [round(a + b, 4) for a, b in zip(root, offset)]


def write_props(out_dir: Path, props: dict) -> list:
    rows = list(props.values())
    if any(o["prop"] > LAST_PROP_ID for o in rows):  # the 2023 numbering: final ids, the recorded one kept as "was"
        rows = [{**o, "prop": OLD_CLUB_ROOM_PROPS[o["prop"]], "was": o["prop"]} if o["prop"] in OLD_CLUB_ROOM_PROPS else o
                for o in rows]
        rows = [{**o, "position": [[o["from"], OLD_CLUB_ROOM_POSES[o["was"]]]]}
                if o.get("was") in OLD_CLUB_ROOM_POSES and not o["position"] else o for o in rows]
        rows = [{**o, "parts": OLD_CLUB_ROOM_PARTS[o["was"]], **({"partAtMove": True} if o["was"] in OLD_CLUB_ROOM_PART_AT_MOVE
                                                                   else {})}
                if o.get("was") in OLD_CLUB_ROOM_PARTS else o for o in rows]
    rows.sort(key=lambda o: (o["prop"], o["from"]))
    (out_dir / "props.json").write_text(json.dumps({"format": "live-props/1", "props": rows},
                                                   ensure_ascii=False, separators=(",", ":")))
    return rows


def new_room() -> dict:
    """A With×MEETS room or a concert's broadcast (the same objects as alst_export.py's): its fixed cameras by Index, the
    switcher's [t, camera type, id] and the cover stills' [t, name] (on video time, earlier ones kept for the state at 0),
    the moving cameras' poses, room props {object id: entry} and foot shadows {object id: character id} / {character id:
    changes}. The virtual camera's fov comes in one of two forms, as its poses do: "vfov", sampled with each
    Prefabs/Camera/VirtualCamera packet (the 2023-11 With×MEETS), or "vfov_state", VirtualCameraContainer's ReceiveFoV
    (2023-12 on); write_camera takes the samples where there are any (no recording has both)."""
    return {"cameras": {}, "switch": [], "covers": [], "props": {}, "shadow_owner": {}, "shadow": {},
            "man": [], "virtual": [], "vfov": [], "vfov_state": []}


def fixed_camera(room: dict, vals: list) -> None:
    """A Prefabs/Camera/FixedCamera spawn: CreatedFixedCameraInitialParam as object[6]: name, position, euler angles (Unity
    degrees), bool, viewSize (vertical fov), Index."""
    if len(vals) >= 6 and isinstance(vals[0], str):
        room["cameras"][vals[5]] = {"name": vals[0], "position": [round(x, 4) for x in vals[1]],
                                    "euler": [round(x, 3) for x in vals[2]], "fov": round(vals[4], 3), "index": vals[5]}


def room_scene_state(room: dict, name: str, vals: list, t: float) -> None:
    """SyncDynamicCamera (byte[18]: u8 camera type, i32 id, ...; 1 = a fixed camera by Index) and SyncCoverImage
    (the still's name, "" = none): appended on change."""
    if name == "SyncDynamicCamera" and vals and isinstance(vals[0], bytes) and len(vals[0]) >= 5:
        row, rows = [round(t, 3), vals[0][0], struct.unpack_from("<i", vals[0], 1)[0]], room["switch"]
    elif name == "SyncCoverImage" and vals and isinstance(vals[0], str):
        row, rows = [round(t, 3), vals[0]], room["covers"]
    else:
        return
    if not rows or rows[-1][1:] != row[1:]:
        rows.append(row)


def camera_packet(room: dict, prefab: str, name: str, vals: list, t: float) -> None:
    """The switcher's moving cameras: ReceivePacket object[4] {position, rotation x/y/z/w, fov, bool} at 30 Hz on
    Prefabs/Camera/Cameraman (camera type 4) and Prefabs/Camera/VirtualCamera (type 3)."""
    if name != "ReceivePacket" or len(vals) < 3 or prefab not in ("Prefabs/Camera/Cameraman", "Prefabs/Camera/VirtualCamera"):
        return
    t = round(t, 3)
    pose = [*vals[0], *vals[1]]
    if prefab == "Prefabs/Camera/Cameraman":
        room["man"].append([t, *pose, round(vals[2], 3)])
    else:
        room["virtual"].append([t, *pose])
        room["vfov"].append([t, round(vals[2], 3)])


def virtual_transform(room: dict, prefab: str, name: str, vals: list, t: float) -> bool:
    """The virtual camera of the recordings from 2023-12 on: ReceiveTransform on VirtualCameraContainer, ALST's
    VirtualCameraSyncParameter (position and rotation longs in MotionDataPacking); its fov is ReceiveFoV (virtual_fov).
    True if it was one."""
    if name != "ReceiveTransform" or prefab != "VirtualCameraContainer" or not vals or not isinstance(vals[0], bytes) \
            or len(vals[0]) < 16:
        return False
    pos, rot = struct.unpack_from("<qq", vals[0])
    room["virtual"].append([round(t, 3), *[round(x, 4) for x in A.unpack_position(pos)],
                            *unity_euler_quat(A.unpack_euler(rot))])
    return True


def virtual_fov(room: dict, prefab: str, name: str, vals: list, t: float) -> bool:
    """VirtualCameraContainer's ReceiveFoV (byte, vertical degrees; FOV_STATE), from a segment's init lists or the
    timeline. True if it was one."""
    # (tagged() reads a byte and a bool alike as an int: a 0 or 1 is no fov)
    if name != "ReceiveFoV" or prefab != "VirtualCameraContainer" or not vals or not isinstance(vals[0], int) \
            or not 1 < vals[0] < 180:
        return False
    room["vfov_state"].append([round(t, 3), vals[0]])
    return True


def from_zero(rows: list) -> list:
    """Time-sorted changes on video time: the last one before 0 moved to 0, the earlier ones dropped."""
    rows = sorted(rows, key=lambda r: r[0])
    before = [r for r in rows if r[0] <= 0]
    out = ([[0.0, *before[-1][1:]]] if before else []) + [r for r in rows if r[0] > 0]
    return [r for k, r in enumerate(out) if k == 0 or r[1:] != out[k - 1][1:]]


def write_camera(out_dir: Path, room: dict) -> bool:
    """<out>/camera.json, alst_export.py's live-camera/1 (src/live/broadcastCamera.ts), when the switcher ever switched."""
    switch = from_zero(room["switch"])
    if not switch:
        return False

    def on_air(rows: list, camera_type: int) -> list:
        """Changes only, and only while the switcher shows that camera (±1 s): the cameras stream all the time."""
        spans = [(r[0] - 1.0, (switch[k + 1][0] if k + 1 < len(switch) else 1e9) + 1.0)
                 for k, r in enumerate(switch) if r[1] == camera_type]
        out = []
        for r in sorted(rows, key=lambda r: r[0]):
            if any(lo <= r[0] <= hi for lo, hi in spans) and (not out or out[-1][1:] != r[1:]):
                out.append(r)
        return from_zero(out) if out else []
    cameraman, virtual, vfov = on_air(room["man"], 4), on_air(room["virtual"], 3), on_air(room["vfov"], 3)
    if virtual and not vfov and room["vfov_state"]:
        # ReceiveFoV is a state, stated every 10 s rather than streamed: its changes, not only those while on air, the
        # first from 0 (it holds from the recording's start; the first segment can start a moment after the video)
        vfov = from_zero(room["vfov_state"])
        vfov[0][0] = 0.0
    (out_dir / "camera.json").write_text(json.dumps(
        {"format": "live-camera/1", "switch": switch, "cameraman": cameraman, "virtual": virtual, "virtualFov": vfov},
        separators=(",", ":")))
    print(f"wrote camera.json: {len(switch)} switcher changes, {len(cameraman)} cameraman and {len(virtual)} "
          f"virtual camera poses on air")
    return True


CAMERA_RPCS = (b"SyncDynamicCamera", b"SyncCoverImage", b"ReceiveTransform", b"ReceiveFoV")


def camera_only(mrs_dir: Path, out_dir: Path) -> None:
    """--camera-only: camera.json (the switcher and its moving cameras) and index.json's cameras (the fixed cameras) and
    camera flag, from the recording on the clock the index stores, as the full export writes them; nothing else is
    touched (fes-20231228 and fes-20240131's index said camera: true without the file, 2026-12-28)."""
    index = json.loads((out_dir / "index.json").read_text())
    clock = Clock(index["clock"]["sendMinusTimelineMs"], [tuple(p) for p in index["clock"]["sync"]])
    room = new_room()
    objects: dict[int, str] = {}  # object id -> prefab

    def spawned(uid: int, name: str, params: bytes, live: bool) -> None:
        if not live and uid in objects:
            return  # already known from the timeline, as the full export keeps it
        objects[uid] = name
        if name == "Prefabs/Camera/FixedCamera":
            fixed_camera(room, spawn_params(params)[0])

    segments = sorted(mrs_dir.glob("segment_*.ias"))
    if not segments:
        sys.exit(f"no segment_*.ias in {mrs_dir}")
    for seg in segments:
        data = seg.read_bytes()
        start, recs = records(data)
        seg_t = clock.at(recs[0][0], None) if recs else 0.0
        for m in INIT_SPAWN.finditer(data, 0, start):
            if struct.unpack("<I", m.group(2))[0] == len(m.group(3)):
                plen = struct.unpack("<I", m.group(4))[0]
                spawned(struct.unpack("<I", m.group(1))[0] & 0xFFFF, m.group(3).decode(),
                        data[m.end():m.end() + plen], live=False)
        for m in SCENE_STATE.finditer(data, 0, start):
            blob = data[m.end():m.end() + struct.unpack("<I", m.group(2))[0]]
            try:
                vals = [tagged(blob, 4)[0]] if len(blob) > 4 else []
            except (ValueError, struct.error, IndexError):
                continue
            room_scene_state(room, m.group(1)[4:].decode(), vals, seg_t)
        for uid, name, v in init_rpcs(FOV_STATE, data, start):
            virtual_fov(room, objects.get(uid, ""), name, [v], seg_t)
        for t_ms, pt, body in recs:
            if pt == SPAWN and len(body) >= 8:
                uid, nl = struct.unpack_from("<II", body, 0)
                plen = struct.unpack_from("<I", body, 8 + nl)[0]
                spawned(uid & 0xFFFF, body[8:8 + nl].decode("ascii", "replace"), body[12 + nl:12 + nl + plen], live=True)
            elif pt == DESTROY and len(body) >= 4:
                objects.pop(struct.unpack_from("<I", body, 0)[0] & 0xFFFF, None)
            elif pt == 10 and len(body) >= 13 and b"ReceivePacket" in body[13:40]:
                uid, name, vals, sent = rpc(body)
                camera_packet(room, objects.get(uid, ""), name, vals, clock.at(t_ms, sent))
            elif pt == RPC and len(body) >= 13 and any(n in body[13:40] for n in CAMERA_RPCS):
                # (the name check first: the members' motion RPCs, most of the recording, aren't decoded)
                uid, name, vals, sent = rpc(body)
                if name in ("SyncDynamicCamera", "SyncCoverImage"):
                    room_scene_state(room, name, vals, clock.at(t_ms, sent))
                else:
                    prefab, t = objects.get(uid, ""), clock.at(t_ms, sent)
                    virtual_transform(room, prefab, name, vals, t) or virtual_fov(room, prefab, name, vals, t)
    # as the full export leaves them: cameras and camera only where the recording has them, no camera.json otherwise
    before = json.dumps(index, sort_keys=True)
    if room["cameras"]:
        index["cameras"] = [room["cameras"][k] for k in sorted(room["cameras"])]
    else:
        index.pop("cameras", None)
    if write_camera(out_dir, room):
        index["camera"] = True
    else:
        index.pop("camera", None)
        (out_dir / "camera.json").unlink(missing_ok=True)
    if json.dumps(index, sort_keys=True) != before:
        (out_dir / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
        print("index.json: cameras / camera updated")


def room_only(mrs_dir: Path, out_dir: Path) -> None:
    """--room-only: props.json (room props: spawns, Move / Rotate / SwitchVisible / ShowTvScreen, destroys) and items.json
    (hand items: spawns, ReceiveItemVisible, destroys), and in index.json the members' roots (spawn position plus placement,
    POSITION_STATE) and foot shadows (SHADOW_STATE), from the recording on the clock the index stores; nothing else is
    touched."""
    index = json.loads((out_dir / "index.json").read_text())
    clock = Clock(index["clock"]["sendMinusTimelineMs"], [tuple(p) for p in index["clock"]["sync"]])
    props: dict = {}
    items: dict = {"open": {}, "all": []}
    placers: dict[int, int] = {}  # CharacterPositionCommunicator object id -> character id
    shadows: dict[int, tuple[str, int]] = {}  # foot shadow object id -> (prefab, character id)
    shadow: dict[int, list] = {}
    offsets: dict[int, list] = {}
    roots: dict[tuple[int, str], set] = {}  # each (member, costume)'s spawn roots; the first in order, as a full export uses

    def spawned(uid: int, name: bytes, params: bytes, t: float) -> None:
        if name == b"Prefabs/ScenePropManipulator":
            prop_spawn(props, uid, spawn_params(params)[0], t)
        elif name == b"CharacterItemManipulator":
            item_spawn(items, uid, spawn_params(params)[0], t)
        elif name.startswith(b"3d_costume_") or name in (b"CharacterPositionCommunicator", b"FootShadowManipulator",
                                                           b"3d_footshadow_radiotower"):
            vals, root = spawn_params(params)
            cid = vals[0] if vals and vals[0] in A.CHARACTERS else None
            if cid is None:
                return
            if name == b"CharacterPositionCommunicator":
                placers[uid] = cid
            elif name.startswith(b"3d_costume_"):
                if root:
                    roots.setdefault((cid, name.decode()), set()).add((tuple(root[0]), tuple(root[1])))
            elif uid not in shadows:
                shadows[uid] = (name.decode(), cid)
                if name == b"FootShadowManipulator":  # its shadow starts with it, as a full export has it
                    shadow.setdefault(cid, [[round(max(0.0, t), 3), 1]])

    for seg in sorted(mrs_dir.glob("segment_*.ias")):
        data = seg.read_bytes()
        start, recs = records(data)
        seg_t = clock.at(recs[0][0], None) if recs else 0.0
        for m in INIT_SPAWN.finditer(data, 0, start):
            if struct.unpack("<I", m.group(2))[0] == len(m.group(3)):
                plen = struct.unpack("<I", m.group(4))[0]
                spawned(struct.unpack("<I", m.group(1))[0] & 0xFFFF, m.group(3), data[m.end():m.end() + plen], seg_t)
        for uid, name, vals in init_prop_states(data, start):
            prop_state(props, uid, name, vals, seg_t)
        for uid, v in init_item_states(data, start):
            item_visible(items, uid, v, seg_t)
        for uid, pos in init_positions(data, start):
            set_offset(offsets, placers.get(uid), pos)
        for uid, method, on in init_shadow_states(data, start):
            if uid in shadows and is_shadow_switch(shadows[uid][0], method):
                shadow_switch(shadow, shadows[uid][1], on, seg_t)
        for t_ms, pt, body in recs:
            if pt == SPAWN and len(body) >= 8:
                uid, nl = struct.unpack_from("<II", body, 0)
                plen = struct.unpack_from("<I", body, 8 + nl)[0]
                spawned(uid & 0xFFFF, body[8:8 + nl], body[12 + nl:12 + nl + plen], clock.at(t_ms, None))
            elif pt == DESTROY and len(body) >= 4:
                uid = struct.unpack_from("<I", body, 0)[0] & 0xFFFF
                prop_destroy(props, uid, clock.at(t_ms, None))
                if uid in items["open"]:
                    items["open"].pop(uid)["until"] = round(clock.at(t_ms, None), 3)
                placers.pop(uid, None)
                shadows.pop(uid, None)
            elif pt == RPC and len(body) >= 13:
                uid, name, vals, sent = rpc(body)
                if name in PROP_RPCS:
                    prop_state(props, uid, name, vals, clock.at(t_ms, sent))
                elif name == "ReceiveItemVisible" and vals:
                    item_visible(items, uid, vals[0], clock.at(t_ms, sent))
                elif name == "ReceivePosition" and vals and uid in placers and (pos := as_vector3(vals[0])):
                    set_offset(offsets, placers[uid], pos)
                elif vals and uid in shadows and is_shadow_switch(shadows[uid][0], name) and is_bool(vals[0]):
                    shadow_switch(shadow, shadows[uid][1], int(vals[0]), clock.at(t_ms, sent))
    if items["all"] or (out_dir / "items.json").exists():  # an old file's items mustn't outlive a fix
        write_items(items, out_dir)
    changed = False
    for m in index.get("members", []):
        for c in m["costumes"]:
            spawns = sorted(roots.get((m["characterId"], c["costume"]), set()))
            if not spawns:
                continue
            root = placed_root(list(spawns[0][0]), offsets.get(m["characterId"]))
            if c.get("root") != root or c.get("rootRotation") != list(spawns[0][1]):
                c["root"], c["rootRotation"] = root, list(spawns[0][1])
                changed = True
        if shadow.get(m["characterId"]) and m.get("footShadow") != shadow[m["characterId"]]:
            m["footShadow"] = shadow[m["characterId"]]
            changed = True
    if offsets:
        print(f"members placed: {offsets}")
    if props or (out_dir / "props.json").exists():
        rows = write_props(out_dir, props)
        if index.get("props") != len(rows):
            index["props"] = len(rows)
            changed = True
        print(f"wrote props.json: {len(rows)} props, {sum(len(r['position']) for r in rows)} moves, "
              f"{sum(len(r['visible']) - 1 for r in rows)} visibility changes, {sum(r['until'] is not None for r in rows)} removed")
    if changed:
        (out_dir / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")))


def expression_command(tail: bytes) -> tuple[int, tuple] | None:
    """A 2023 expression CommandPacket (the bytes after "CommandPacket") -> (ExpressionCommunicator object id,
    (NextId, LastId, weight 0-1, IsSwitchControl)), or None: the slider's object[4] with its weight, or the button's
    object[3], a switch packet (weight 0, as ReceiveExpression sends one)."""
    if tail.startswith(EXPR_COMMAND) and len(tail) >= 35 and tail[20:21] == tail[25:26] == b"\x85" \
            and tail[30:31] == b"\x8b":
        w, switch = struct.unpack_from("<f", tail, 31)[0] / 100, False
    elif tail.startswith(SWITCH_COMMAND) and len(tail) >= 30 and tail[20:21] == tail[25:26] == b"\x85":
        w, switch = 0.0, True
    else:
        return None
    return (struct.unpack_from("<I", tail, 16)[0] >> 16,
            (struct.unpack_from("<i", tail, 21)[0], struct.unpack_from("<i", tail, 26)[0], w, switch))


def rpc_expression(v: bytes) -> tuple:
    """ReceiveExpression's byte[4] (NextId, LastId, Weight 0-100, IsSwitchControl) -> (next, last, weight 0-1, switch)."""
    return v[0], v[1], v[2] / 100, bool(v[3])


def add_expression(expr: dict, pre_expr: dict, cid: int, t: float, e: tuple) -> None:
    """One expression packet at video time t: kept, or before the video starts (t < -1 s) remembered as the state at its
    start (the latest one). The 2023 CommandPackets have no send time and a burst's records share their time_ms, so a
    switch and a slider step can land on the same time (146 times in the 9 recordings): the later one in the recording
    goes 1 ms after the other, so neither is lost. Packets of one kind at one time keep the last (a burst of slider
    steps; the same packet again where segments overlap)."""
    if t >= -1.0:
        events = expr.setdefault(cid, {})
        while t in events and events[t][3] != e[3] and events[t] != e:
            t = round(t + 0.001, 4)
        events[t] = e
    elif t >= pre_expr.get(cid, (-1e9, None))[0]:
        pre_expr[cid] = (t, e)


def merge_pre_video(expr: dict, pre_expr: dict) -> None:
    """The state at the video's start (t = 0) from the last packet before it, unless one from its last second is kept.
    A switch packet is written as the cross-fade it had finished (weight 1, no switch): its fade and blink were over a
    second before the video, so they mustn't play again at its start."""
    for cid, (_, e) in pre_expr.items():
        events = expr.setdefault(cid, {})
        if not any(t <= 0 for t in events):
            events[0.0] = (e[0], e[1], 1.0, False) if e[3] else e


def expr_delay_of(out_dir: Path):
    """The 2023 expression packets' delay for a live folder: its index.json clock.exprDelay, else EXPR_DELAY's."""
    ix = out_dir / "index.json"
    stored = json.loads(ix.read_text()).get("clock", {}).get("exprDelay") if ix.exists() else None
    return stored if stored is not None else EXPR_DELAY.get(out_dir.name, 0.0)


def expr_delay_at(spec, t: float) -> float:
    """EXPR_DELAY's seconds at video time t (a number, or pairs: linear between, held outside)."""
    if not isinstance(spec, list):
        return float(spec or 0.0)
    pts = sorted(spec)
    if t <= pts[0][0]:
        return pts[0][1]
    for (t0, d0), (t1, d1) in zip(pts, pts[1:]):
        if t <= t1:
            return d0 + (d1 - d0) * (t - t0) / (t1 - t0)
    return pts[-1][1]


def faces_only(mrs_dir: Path, out_dir: Path) -> None:
    """--faces-only: expressions.json from the recording, on the clock the index stores, as the full export writes it
    (ReceiveExpression RPCs, the 2023 expression and switch CommandPackets); the lip chunks and everything else stay."""
    index = json.loads((out_dir / "index.json").read_text())
    clock = Clock(index["clock"]["sendMinusTimelineMs"], [tuple(p) for p in index["clock"]["sync"]])
    delay = expr_delay_of(out_dir)
    objects: dict[int, tuple[str, int | None]] = {}
    expr: dict = {}
    pre_expr: dict = {}

    def spawned(uid: int, name: str, params: bytes) -> None:
        vals = spawn_params(params)[0]
        objects[uid] = (name, vals[0] if vals and vals[0] in A.CHARACTERS else None)

    for seg in sorted(mrs_dir.glob("segment_*.ias")):
        data = seg.read_bytes()
        start, recs = records(data)
        for m in INIT_SPAWN.finditer(data, 0, start):
            uid = struct.unpack("<I", m.group(1))[0] & 0xFFFF
            if struct.unpack("<I", m.group(2))[0] == len(m.group(3)) and uid not in objects:
                plen = struct.unpack("<I", m.group(4))[0]
                spawned(uid, m.group(3).decode(), data[m.end():m.end() + plen])
        for t_ms, pt, body in recs:
            if pt == SPAWN and len(body) >= 8:
                uid, nl = struct.unpack_from("<II", body, 0)
                plen = struct.unpack_from("<I", body, 8 + nl)[0]
                spawned(uid & 0xFFFF, body[8:8 + nl].decode("ascii", "replace"), body[12 + nl:12 + nl + plen])
            elif pt == DESTROY and len(body) >= 4:
                objects.pop(struct.unpack_from("<I", body, 0)[0] & 0xFFFF, None)
            elif pt == COMMAND and b"CommandPacket" in body:
                if (ex := expression_command(body[body.find(b"CommandPacket") + 13:])) is None:
                    continue
                prefab, cid = objects.get(ex[0], ("", None))
                if cid and prefab == "ExpressionCommunicator":
                    t = clock.at(t_ms, None)
                    add_expression(expr, pre_expr, cid, round(t - expr_delay_at(delay, t), 4), ex[1])
            elif pt == RPC and len(body) >= 13 and b"ReceiveExpression" in body[13:40]:
                uid, name, vals, sent = rpc(body)
                cid = objects.get(uid, ("", None))[1]
                if name == "ReceiveExpression" and cid and vals and len(vals[0]) == 4:
                    add_expression(expr, pre_expr, cid, clock.at(t_ms, sent), rpc_expression(vals[0]))
    merge_pre_video(expr, pre_expr)
    write_expressions(out_dir, expr, 0.0)


def reactions_only(mrs_dir: Path, out_dir: Path) -> None:
    """--reactions-only: index.json audienceReactions from the recording, on the clock the index stores."""
    ix_path = out_dir / "index.json"
    index = json.loads(ix_path.read_text())
    clock = Clock(index["clock"]["sendMinusTimelineMs"], [tuple(p) for p in index["clock"]["sync"]])
    rows, seen = [], set()
    for seg in sorted(mrs_dir.glob("segment_*.ias")):
        for t_ms, pt, body in records(seg.read_bytes())[1]:
            if pt == AUDIENCE and REACTION.encode() in body[13:40] and (r := reaction_row(body, t_ms, clock, seen)):
                rows.append(r)
    index.pop("audienceReactions", None)
    if rows:
        index["audienceReactions"] = sorted(rows)
    ix_path.write_text(json.dumps(index, indent=1, ensure_ascii=False))
    print(f"{len(rows)} crowd reactions -> {ix_path}")


def missing_spans(mrs_dir: Path, clock: Clock, motion: dict) -> list[list[float]]:
    """[start, end] video seconds with no motion because segments the .iarc lists are missing from
    the mirror (404 on the host). Segment N covers timeline [10 (N - 1), 10 N] s; a gap runs from the
    last frame before the missing segments to the first one after them (or the recording's end)."""
    iarc = next(mrs_dir.glob("*.iarc"), None)
    if iarc is None:
        return []
    listed = sorted({m.decode() for m in re.findall(rb"segment_[0-9a-f-]+_\d+\.ias", iarc.read_bytes())})
    missing = [int(n.rsplit("_", 1)[1][:-4]) for n in listed
               if not (mrs_dir / n).exists() or (mrs_dir / n).stat().st_size == 0]
    times = sorted({f[0] for m in motion.values() for fr in m.values() for f in fr})
    spans = []
    for n in missing:
        lo, hi = clock.video(10.0 * (n - 1)), clock.video(10.0 * n)
        k = bisect.bisect_right(times, lo + GAP_SECONDS)
        before = times[k - 1:k] or [lo]
        k = bisect.bisect_left(times, hi - GAP_SECONDS)
        after = times[k:k + 1] or [hi]
        span = [round(before[0], 3), round(after[0], 3)]
        if spans and span[0] <= spans[-1][1]:
            spans[-1][1] = max(spans[-1][1], span[1])
        else:
            spans.append(span)
    return spans


def fix_offset_muscles(motion: dict, packing: str = "auto") -> None:
    """103期2月度's ReceiveMotion packs each muscle as (value + 1) * 10000, not value * 1000 (ALST's
    MotionDataPacking, every other MRS recording, even 3月度). No client build we have holds the MRS-era
    communicators (5.x and 4.12.0 checked), so this was read from the data: the raw median is about 10000
    for a resting pose instead of about 0, and value = raw / 10000 - 1 gives muscle ranges like every
    other live. packing: "auto" (decide per member from a stride over the whole recording), "standard"
    or "offset"."""
    import numpy as np
    if packing == "standard":
        return
    per_cid: dict[int, list] = {}
    for idx in sorted(motion):
        for cid, frames in motion[idx].items():
            if frames and isinstance(frames[0][3], bytes):
                per_cid.setdefault(cid, []).append((idx, frames))
    for cid, parts in per_cid.items():
        if packing == "auto":
            sample = [f[3] for _, frames in parts for f in frames[::25]]
            if not sample or np.median(np.frombuffer(b"".join(sample), "<i2")) <= 5000:
                continue
        print(f"{A.CHARACTERS.get(cid, cid)}: muscles packed as (value + 1) * 10000; re-packing")
        for idx, frames in parts:
            raw = np.frombuffer(b"".join(f[3] for f in frames), "<i2").reshape(len(frames), 95).astype(np.float64)
            fixed = np.clip(np.round(raw / 10 - 1000), -32767, 32767).astype("<i2")
            motion[idx][cid] = [f[:3] + (fixed[k].tobytes(),) + f[4:] for k, f in enumerate(frames)]


def stage_id(value) -> str | None:
    """3d_stage_NN (zero-padded like the scene bundles) from 'NN', 'N', '3d_stage_N' or an int."""
    m = re.fullmatch(r"(?:3d_stage_)?(\d+)", str(value or ""))
    return f"3d_stage_{int(m.group(1)):02d}" if m else None


# 3d_timeline_<program><stage><variant>. The programs in masterdata livemusic.tsv that aren't songs or overtures:
# 31016 暗転 (blackout), 31036 MC, 31039 ユニットMC, 31049 客電 (house lights), 31066 衣装チェンジ, 31069 幕間演出,
# 31109 オープニング, 31119 審査中, 31129 結果発表, 31139 幕間演出2503, 31149 開会宣言2603, 31242 ダンスバトル2510,
# 50118 ガーデンパーティ発表BGM. A 7-digit program is a song's: 1031016 DreamBelievers(103期), 3031016 On your mark(103期).
BLACKOUT = 31016
TALK_TIMELINES = {BLACKOUT, 31036, 31039, 31049, 31066, 31069, 31109, 31119, 31129, 31139, 31149, 31242, 50118}
NOT_SONGS = re.compile(r"^(opening|MC\d*|幕間|転換|OPENING|ENDING|本編開始|結果発表|Fes×LIVE AFTER.*|.*振り返り.*)$")


def set_kinds(timelines: list[dict]) -> list[dict]:
    """Each labelled timeline's kind, "song" or "talk", from its program and its chapter's name; returns the list
    with consecutive timelines of the same label and kind merged into the first."""
    program = lambda t: int(t["timeline"][-10:]) // 1000  # noqa: E731
    for t in timelines:
        t["kind"] = "talk" if program(t) in TALK_TIMELINES or NOT_SONGS.match(t["label"]) else "song"
    # A song's chapter with only 暗転 under it is still the song: the stage stayed dark while it played (103期10月度
    # 第1部's Dream Believers, 103期3月度's On your mark). A chapter is a run of timelines with its label.
    for run in (list(g) for _, g in itertools.groupby(timelines, key=lambda t: t["label"])):
        if not NOT_SONGS.match(run[0]["label"]) and all(program(t) == BLACKOUT for t in run):
            for t in run:
                t["kind"] = "song"
    # A song can start several stage timelines in a row (the 決勝大会 lives: one per unit or camera
    # set); keep the first, so the setlist lists it once and the song runs until the next part.
    return [t for i, t in enumerate(timelines)
            if i == 0 or (t["label"], t["kind"]) != (timelines[i - 1]["label"], timelines[i - 1]["kind"])]


def label_setlist(index: dict, details: dict) -> None:
    """Label the timelines from the archive's chapters (video seconds; a song's timeline starts a few
    seconds after its chapter) and set the venue: live_location_id is the stage number. There are no
    timeline bundles for these lives, so live_setlist.py can't name them."""
    chapters = sorted(details.get("chapters", []), key=lambda c: c["play_time_second"])
    for t in index["timelines"]:
        before = [c for c in chapters if c["play_time_second"] <= t["start"] + 15]
        t["label"] = before[-1]["name"] if before else "opening"
    index["timelines"] = set_kinds(index["timelines"])
    if details.get("live_location_id"):
        index["stage"] = stage_id(details["live_location_id"])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mrs_dir", type=Path)
    ap.add_argument("out_dir", type=Path)
    ap.add_argument("--sync",
                    help="timeline_s:video_minus_timeline_s pairs, comma-separated (mrs_audio_sync.py)")
    ap.add_argument("--chunk-seconds", type=float, default=60.0)
    ap.add_argument("--title", default="")
    ap.add_argument("--live-start", default="", help="archive list live_start_time (the video's start)")
    ap.add_argument("--video", default="", help="video playlist path, recorded in index.json")
    ap.add_argument("--details", type=Path,
                    help="the archive's get_fes_archive_data JSON: setlist labels from its chapters, stage")
    ap.add_argument("--stage", help="venue (3d_stage_NN) when the archive details have no live_location_id "
                    "(the 2023 to 2024-04 lives; matched by eye against the archive video, see CLAUDE.md)")
    ap.add_argument("--muscle-packing", choices=("auto", "standard", "offset"), default="auto",
                    help="ReceiveMotion muscle packing: value*1000 (standard) or (value+1)*10000 (offset, "
                    "103期2月度); auto decides per member")
    ap.add_argument("--body-delay", type=float, default=None,
                    help="2023 SyncMotionData recordings: seconds their body motion runs behind the archive video once the "
                         "lips (their own CommandPackets, which keep their time) and the program audio are in sync, moved "
                         "that much earlier. Measured per live from the songs (the movement against the music's beats; "
                         "docs/live-viewer.md, Audio sync); default: the existing index.json's clock.bodyDelay, else the "
                         "value BODY_DELAY records for the folder, else 0")
    ap.add_argument("--portrait", action="store_true",
                    help="the stream was broadcast upright (a 1080×1920 video): index.json portrait (alst_export.py's)")
    ap.add_argument("--avatars", type=Path,
                    help="costume dir (<id>/<id>_avatar.json + .glb) for 2023 SyncMotionData recordings")
    ap.add_argument("--room-only", action="store_true",
                    help="rewrite only props.json, items.json and index.json's props count, members' roots and foot shadows from the recording, on the index's "
                         "stored clock")
    ap.add_argument("--camera-only", action="store_true",
                    help="rewrite only camera.json and index.json's cameras and camera flag from the recording, on the "
                    "index's stored clock")
    ap.add_argument("--reactions-only", action="store_true",
                    help="only add the crowd reactions (audienceReactions) to the out dir's index.json")
    ap.add_argument("--faces-only", action="store_true",
                    help="rewrite only expressions.json from the recording, on the out dir's index.json's stored clock")
    a = ap.parse_args()
    if a.room_only:
        room_only(a.mrs_dir, a.out_dir)
        return
    if a.camera_only:
        camera_only(a.mrs_dir, a.out_dir)
        return
    if a.reactions_only:
        reactions_only(a.mrs_dir, a.out_dir)
        return
    if a.faces_only:
        faces_only(a.mrs_dir, a.out_dir)
        return
    if not a.sync:
        ap.error("--sync is required")

    if a.body_delay is None:
        prev_ix = a.out_dir / "index.json"
        a.body_delay = (json.loads(prev_ix.read_text()).get("clock", {}).get("bodyDelay") if prev_ix.exists() else None)
        if a.body_delay is None:
            a.body_delay = BODY_DELAY.get(a.out_dir.name, 0.0)
    expr_delay = expr_delay_of(a.out_dir)  # the 2023 expression packets' (EXPR_DELAY)
    segments = sorted(a.mrs_dir.glob("segment_*.ias"))
    if not segments:
        sys.exit(f"no segment_*.ias in {a.mrs_dir}")
    sync = [tuple(float(x) for x in p.split(":")) for p in a.sync.split(",")]

    # Pass 1: the sender clock against the timeline clock, from a sample of segments.
    diffs = []
    for seg in segments[:: max(1, len(segments) // 20)]:
        for t, pt, body in records(seg.read_bytes())[1]:
            if pt == RPC and (body[13:26] == b"ReceiveMotion" or body[13:27] == b"SyncMotionData"):
                sent = rpc(body)[3]
                if sent is not None:
                    diffs.append(sent - t)
    if len(diffs) < 2:
        sys.exit("no motion packets with a send time in the sampled segments: is this an MRS recording?")
    send_offset = statistics.median(diffs)
    spread = statistics.quantiles(diffs, n=20)
    print(f"{len(segments)} segments; send - timeline = {send_offset:.0f} ms "
          f"(5-95%: {spread[0] - send_offset:+.0f} / {spread[-1] - send_offset:+.0f} ms)")
    clock = Clock(send_offset, sync)

    objects: dict[int, tuple[str, int | None]] = {}  # object id -> (prefab, character id)
    costumes: dict[int, dict[str, float]] = {}
    roots: dict[tuple[int, str], set] = {}
    offsets: dict[int, list] = {}  # character id -> placement (POSITION_STATE)
    motion: dict[int, dict[int, list]] = {}  # chunk -> character -> frames
    seen: set[tuple[int, int]] = set()
    faces = {"lip": {}, "expr": {}}
    visibility: dict[int, set] = {}
    items: dict = {"open": {}, "all": []}
    timelines = []
    reactions, reaction_seen = [], set()
    pre_video: dict[int, tuple[float, bool]] = {}  # last visibility change before the video starts
    pre_expr: dict[int, tuple[float, tuple]] = {}  # last expression before the video starts
    room = new_room()
    last_t = 0.0
    converters: dict = {}  # costume -> mrs_smd.Converter
    odd_sizes: set = set()  # (costume, size) of SyncMotionData layouts already warned about

    def convert_smd(batch: dict) -> None:
        """2023 SyncMotionData frames of one segment {(cid, costume, size): [(t, blob)]} -> motion frames."""
        nonlocal last_t
        import mrs_smd  # numpy; only these recordings need it
        assert tuple(mrs_smd.SMD_SIZES) == SMD_SIZES
        for (cid, costume, _size), rows in batch.items():
            if costume not in converters:
                if a.avatars is None:
                    sys.exit("this recording has SyncMotionData (2023 format): pass --avatars <costume dir>")
                converters[costume] = mrs_smd.Converter(a.avatars, costume)
            pos, rot, mus, sub_p, sub_r = converters[costume].convert([b for _, b in rows])
            for k, (t, _) in enumerate(rows):
                last_t = max(last_t, t)  # the lips and audio run to the unshifted end
                t -= a.body_delay  # the body arrived later than the lips and the program audio (--body-delay)
                fr = (t, tuple(pos[k]), tuple(rot[k]), mus[k].tobytes(), (sub_p[k], sub_r[k]))
                motion.setdefault(max(0, int(t // a.chunk_seconds)), {}).setdefault(cid, []).append(fr)

    def spawn(uid: int, name: str, params: bytes, t: float, live: bool) -> None:
        vals, root = spawn_params(params)
        cid = vals[0] if vals and vals[0] in A.CHARACTERS else None
        if not live and uid in objects:
            return  # already known from the timeline
        objects[uid] = (name, cid)
        if name.startswith("3d_costume_") and cid:
            costumes.setdefault(cid, {}).setdefault(name, t)
            if root:
                roots.setdefault((cid, name), set()).add((tuple(root[0]), tuple(root[1])))
        elif name == "Prefabs/Camera/FixedCamera":
            fixed_camera(room, vals)
        elif name == "Prefabs/ScenePropManipulator":
            prop_spawn(room["props"], uid, vals, t)
        elif name == "FootShadowManipulator" and cid and uid not in room["shadow_owner"]:
            room["shadow_owner"][uid] = cid
            room["shadow"].setdefault(cid, [[round(max(0.0, t), 3), 1]])
        elif name == "CharacterItemManipulator":
            item_spawn(items, uid, vals, t)

    for i, seg in enumerate(segments):
        smd: dict = {}
        data = seg.read_bytes()
        start, recs = records(data)
        seg_t = clock.at(recs[0][0], None) if recs else 0.0
        for m in INIT_SPAWN.finditer(data, 0, start):
            if struct.unpack("<I", m.group(2))[0] == len(m.group(3)):
                plen = struct.unpack("<I", m.group(4))[0]
                spawn(struct.unpack("<I", m.group(1))[0] & 0xFFFF, m.group(3).decode(),
                      data[m.end():m.end() + plen], seg_t, live=False)
        for m in SCENE_STATE.finditer(data, 0, start):
            blob = data[m.end():m.end() + struct.unpack("<I", m.group(2))[0]]
            try:
                vals = [tagged(blob, 4)[0]] if len(blob) > 4 else []
            except (ValueError, struct.error, IndexError):
                continue
            room_scene_state(room, m.group(1)[4:].decode(), vals, seg_t)
        for uid, name, vals in init_prop_states(data, start):
            prop_state(room["props"], uid, name, vals, seg_t)
        for uid, v in init_item_states(data, start):
            item_visible(items, uid, v, seg_t)
        for uid, pos in init_positions(data, start):
            if objects.get(uid, ("",))[0] == "CharacterPositionCommunicator":
                set_offset(offsets, objects[uid][1], pos)
        for uid, method, on in init_shadow_states(data, start):
            prefab, cid = objects.get(uid, ("", None))
            if cid and is_shadow_switch(prefab, method):
                shadow_switch(room["shadow"], cid, on, seg_t)
        for uid, name, v in init_rpcs(FOV_STATE, data, start):
            virtual_fov(room, objects.get(uid, ("",))[0], name, [v], seg_t)
        for t_ms, pt, body in recs:
            if pt == SPAWN and len(body) >= 8:
                uid, nl = struct.unpack_from("<II", body, 0)
                name = body[8:8 + nl].decode("ascii", "replace")
                plen = struct.unpack_from("<I", body, 8 + nl)[0]
                spawn(uid & 0xFFFF, name, body[12 + nl:12 + nl + plen], clock.at(t_ms, None), live=True)
            elif pt == DESTROY and len(body) >= 4:
                uid = struct.unpack_from("<I", body, 0)[0] & 0xFFFF
                objects.pop(uid, None)
                if uid in items["open"]:
                    items["open"].pop(uid)["until"] = round(clock.at(t_ms, None), 3)
                prop_destroy(room["props"], uid, clock.at(t_ms, None))
            elif pt == COMMAND and b"CommandPacket" in body:
                tail = body[body.find(b"CommandPacket") + 13:]
                if tail.startswith(LIP_COMMAND):
                    # 2023 lip-sync: object[6] {u32 LipCommunicator object id << 16, byte A, I, U, E, O}
                    o = len(LIP_COMMAND)
                    uid = struct.unpack_from("<I", tail, o)[0] >> 16
                    mouth = [tail[o + 5 + 2 * k] for k in range(5)]
                    prefab, cid = objects.get(uid, ("", None))
                    t = clock.at(t_ms, None)
                    if cid and prefab == "LipCommunicator" and t >= -1.0:
                        faces["lip"].setdefault(cid, {})[t] = [x / 100 for x in mouth] + [0.0]
                    continue
                if (ex := expression_command(tail)) is not None:
                    # 2023 expression: the slider's weight or the button's switch packet (faceTiming.ts switchBlink
                    # blinks on the switches; the 2023 client that read them isn't in any dump)
                    prefab, cid = objects.get(ex[0], ("", None))
                    if cid and prefab == "ExpressionCommunicator":
                        t = clock.at(t_ms, None)
                        add_expression(faces["expr"], pre_expr, cid, round(t - expr_delay_at(expr_delay, t), 4), ex[1])
                    continue
                j = tail.find(b"\xc0\x02\x00\x00\x00\x86")
                if j >= 0 and len(body) == 102:
                    tl_id = struct.unpack_from("<q", tail, j + 6)[0]
                    timelines.append({"start": round(clock.at(t_ms, None), 3), "timeline": f"3d_timeline_{tl_id:010d}"})
            elif pt == AUDIENCE and REACTION.encode() in body[13:40]:
                if r := reaction_row(body, t_ms, clock, reaction_seen):
                    reactions.append(r)
            elif pt == 10 and len(body) >= 13:
                uid, name, vals, sent = rpc(body)
                camera_packet(room, objects.get(uid, ("", None))[0], name, vals, clock.at(t_ms, sent))
            elif pt == RPC and len(body) >= 13:
                uid, name, vals, sent = rpc(body)
                if name in ("SyncDynamicCamera", "SyncCoverImage"):
                    room_scene_state(room, name, vals, clock.at(t_ms, sent))
                    continue
                if name in PROP_RPCS and uid in room["props"]:
                    prop_state(room["props"], uid, name, vals, clock.at(t_ms, sent))
                    continue
                if name == "ReceivePosition" and vals and objects.get(uid, ("",))[0] == "CharacterPositionCommunicator":
                    if pos := as_vector3(vals[0]):
                        set_offset(offsets, objects[uid][1], pos)
                    continue
                if name in ("ReceiveTransform", "ReceiveFoV"):
                    prefab, t = objects.get(uid, ("",))[0], clock.at(t_ms, sent)
                    if virtual_transform(room, prefab, name, vals, t) or virtual_fov(room, prefab, name, vals, t):
                        continue
                prefab, cid = objects.get(uid, ("", None))
                if not cid or not vals:
                    continue
                if is_shadow_switch(prefab, name):
                    # 2023-24 recordings: ReceiveFootShadowActive on a 3d_footshadow_radiotower (SHADOW_STATE)
                    shadow_switch(room["shadow"], cid, int(bool(vals[0])), clock.at(t_ms, sent))
                    continue
                t = clock.at(t_ms, sent)
                v = vals[0]
                if t < -1.0:  # recorded before the archive video starts: keep the state at its start
                    if name == "UpdateAvatarVisibility" and prefab == "VisibleCommunicator":
                        if t >= pre_video.get(cid, (-1e9, None))[0]:
                            pre_video[cid] = (t, bool(v))
                    elif name == "ReceiveExpression" and len(v) == 4:
                        add_expression(faces["expr"], pre_expr, cid, t, rpc_expression(v))
                    elif name == "ReceiveItemVisible":
                        item_visible(items, uid, v, t)
                    continue
                key = (cid, sent if sent is not None else -t_ms)  # segments overlap; bursts share t_ms
                if name == "ReceiveMotion" and prefab == "MotionCommunicator" and len(v) == MOTION_BYTES:
                    if key in seen:
                        continue
                    seen.add(key)
                    p = A.decode_motion_packet(v + struct.pack("<d", t))
                    fr = (t, p["body_position"], p["body_rotation"], v[16:206], v[206:542])
                    motion.setdefault(max(0, int(t // a.chunk_seconds)), {}).setdefault(cid, []).append(fr)
                    last_t = max(last_t, t)
                elif name == "SyncMotionData" and prefab.startswith("3d_costume_"):
                    if len(v) not in SMD_SIZES:
                        if (prefab, len(v)) not in odd_sizes:  # an unknown layout: say so, don't drop silently
                            odd_sizes.add((prefab, len(v)))
                            print(f"  warning: {prefab} sends SyncMotionData of {len(v)} bytes (known: {SMD_SIZES}); skipped")
                        continue
                    if key in seen:
                        continue
                    seen.add(key)
                    smd.setdefault((cid, prefab, len(v)), []).append((t, v))  # one layout per batch
                elif name == "ReceiveLipSync" and len(v) == 6:
                    faces["lip"].setdefault(cid, {})[t] = [x / 100 for x in v]
                elif name == "ReceiveExpression" and len(v) == 4:
                    add_expression(faces["expr"], pre_expr, cid, t, rpc_expression(v))
                elif name == "UpdateAvatarVisibility" and prefab == "VisibleCommunicator":
                    visibility.setdefault(cid, set()).add((t, bool(v)))
                elif name == "ReceiveItemVisible":
                    item_visible(items, uid, v, t)
        if smd:
            convert_smd(smd)
        if i % 50 == 0:
            print(f"  segment {i}/{len(segments)} (video t = {last_t:.0f}s)", flush=True)

    fix_offset_muscles(motion, a.muscle_packing)
    for cid, (_, vis) in pre_video.items():
        visibility.setdefault(cid, set()).add((0.0, vis))
    merge_pre_video(faces["expr"], pre_expr)
    # setlist: each (timeline, start) once, in time order (retransmitted commands repeat)
    timelines = [dict(start=s, timeline=tl) for s, tl in sorted({(t["start"], t["timeline"]) for t in timelines})]
    (a.out_dir / "motion").mkdir(parents=True, exist_ok=True)
    (a.out_dir / "sub").mkdir(parents=True, exist_ok=True)
    chunks, total, frames = [], 0, {}
    for idx, members in sorted(motion.items()):
        members = drop_reset_frames(members)
        if not members:
            continue
        s, e = idx * a.chunk_seconds, (idx + 1) * a.chunk_seconds
        name = f"chunk_{idx:04d}.bin"
        total += write_chunk(a.out_dir / "motion" / name, s, e, members, 0.0)
        if any(isinstance(f[0][4], tuple) for f in members.values()):  # decoded (SyncMotionData)
            import mrs_smd
            import numpy as np
            total += mrs_smd.write_sub_chunk_decoded(a.out_dir / "sub" / name, {
                c: (np.array([x[0] for x in f]), np.array([x[4][0] for x in f]), np.array([x[4][1] for x in f]))
                for c, f in members.items()})
        else:
            total += write_sub_chunk(a.out_dir / "sub" / name, members, 0.0)
        chunks.append({"file": f"motion/{name}", "start": s, "end": e,
                       "frames": {str(c): len(f) for c, f in members.items()}})
        for c, f in members.items():
            frames[c] = frames.get(c, 0) + len(f)
    write_faces(a.out_dir, faces, 0.0, a.chunk_seconds)
    write_items(items, a.out_dir)

    def changes(events: set) -> list[dict]:
        out, prev = [], None
        for t, vis in sorted(events):
            if vis != prev:
                out.append({"t": round(t, 3), "visible": vis})
                prev = vis
        return out

    def costume_entry(cid: int, costume: str, t: float) -> dict:
        entry = {"from": round(max(0.0, t), 3), "costume": costume}
        seen_roots = sorted(roots.get((cid, costume), set()))
        if len(seen_roots) > 1:
            print(f"warning: {costume} ({cid}) spawned at {len(seen_roots)} different roots; using the first")
        if seen_roots:
            entry["root"], entry["rootRotation"] = list(seen_roots[0][0]), list(seen_roots[0][1])
        if (root := placed_root(entry.get("root"), offsets.get(cid))) is not None:
            entry["root"] = root
            entry.setdefault("rootRotation", [0.0, 0.0, 0.0, 1.0])
        return entry

    gaps = missing_spans(a.mrs_dir, clock, motion)
    if gaps:
        last_t = max(last_t, gaps[-1][1])
        print(f"{len(gaps)} gaps (segments missing from the mirror): "
              + ", ".join(f"{g[0]:.0f}-{g[1]:.0f}s" for g in gaps))

    times = sorted(f[0] for m in motion.values() for f in next(iter(m.values())))
    fps = round(1 / statistics.median(b - a_ for a_, b in zip(times, times[1:]))) if len(times) > 1 else 15
    index = {
        "format": "mrs-motion-chunks/1",
        "title": a.title,
        "video": a.video,
        "liveStart": a.live_start,
        "clock": {"sendMinusTimelineMs": send_offset, "sync": [list(p) for p in sync],
                  **({"bodyDelay": a.body_delay} if converters and a.body_delay else {}),
                  **({"exprDelay": expr_delay} if converters and expr_delay else {})},
        "duration": last_t,
        "chunkSeconds": a.chunk_seconds,
        "fps": fps,
        "members": [{"characterId": cid, "name": A.CHARACTERS.get(cid, str(cid)),
                     "costumes": [costume_entry(cid, c, t - (a.body_delay if converters else 0.0))
                                  for c, t in sorted(costumes.get(cid, {}).items(), key=lambda kv: kv[1])],
                     "visibility": changes(visibility.get(cid, set())),
                     "frames": frames[cid]} for cid in sorted(frames)],
        "timelines": timelines,
        "chunks": chunks,
        "gaps": gaps,
    }
    if a.body_delay and not converters:
        print(f"warning: --body-delay {a.body_delay} ignored: this recording has no SyncMotionData (2023 format)")
    if reactions:
        index["audienceReactions"] = sorted(reactions)  # the operator's crowd reactions (src/live/audience.ts)
    if converters:
        # SyncMotionData rotations already place the twist (the forearm keeps its roll, the hands show none):
        # the viewer skips Unity's twist distribution for them (humanoid.ts) and keeps the recorded helper bones
        index["twistDistribution"] = False
    # the room's objects, in alst_export.py's formats (src/live/broadcastCamera.ts, props.ts, footShadow.ts)
    if a.portrait:
        index["portrait"] = True
    if room["cameras"]:
        index["cameras"] = [room["cameras"][k] for k in sorted(room["cameras"])]
    if write_camera(a.out_dir, room):
        index["camera"] = True
    covers = from_zero(room["covers"])
    if covers and any(name for _, name in covers):
        index["covers"] = covers
    if room["props"]:
        props = write_props(a.out_dir, room["props"])
        index["props"] = len(props)
        print(f"wrote props.json: {len(props)} props {sorted({o['prop'] for o in props})}")
    for m in index["members"]:
        if room["shadow"].get(m["characterId"]):
            m["footShadow"] = room["shadow"][m["characterId"]]
        elif converters and not timelines:
            # a 2023 With×MEETS (SyncMotionData): its ReceiveFootShadowActive comes from objects with no member to tie
            # them to, sent only to switch the shadows off in the last seconds; the archive video shows them throughout
            m["footShadow"] = [[0.0, 1]]
    if a.details:
        details = json.loads(a.details.read_text())
        if not timelines and details.get("chapters"):
            # a With×MEETS (no stage timelines): the viewer lists the archive's chapters instead of a setlist
            index.update(details_fields(details))
        label_setlist(index, details)
    if a.stage:
        if index.get("stage") and index["stage"] != stage_id(a.stage):
            print(f"warning: --stage {a.stage} overrides the archive's {index['stage']}")
        index["stage"] = stage_id(a.stage) or sys.exit(f"--stage {a.stage!r}: expected 3d_stage_NN or NN")
    # keep what later steps added (stage, setlist labels), like alst_export.py
    prev_path = a.out_dir / "index.json"
    if prev_path.exists():
        prev = json.loads(prev_path.read_text())
        for k, v in prev.items():
            if k not in index:
                index[k] = stage_id(v) or v if k == "stage" else v  # older indexes wrote 3d_stage_2
        carry_timeline_notes(prev.get("timelines", []), index["timelines"],
                             ("start", "timeline") + (("label", "kind") if a.details else ()))
    prev_path.write_text(json.dumps(index, indent=1, ensure_ascii=False))
    print(f"wrote {len(chunks)} chunks ({total / 1e6:.1f} MB), {len(frames)} members "
          f"({ {A.CHARACTERS[c]: n for c, n in frames.items()} }), {fps} fps, duration {last_t:.0f}s -> {a.out_dir}")


if __name__ == "__main__":
    main()
