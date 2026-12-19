# The Fes×LIVE motion stream (ALST)

How the game streams and archives its 3D lives, what is inside the packets, and how we know.
Companion to [the Unity crash course](unity-crash-course.md), which covers AnimationClips,
muscles and Avatars. The working notes are in [the live viewer doc](live-viewer.md): "Live-stream
motion packets" has the bit-level notes for the motion packet, "MRS recordings" the older format,
and the With×MEETS section the cameras and room props. Written 2026-12-07 and checked against those
on 2026-12-19.

1. [The short version](#1-the-short-version)
2. [Where the recordings are](#2-where-the-recordings-are)
3. [How an archive is laid out](#3-how-an-archive-is-laid-out)
4. [Protobuf, and where the names come from](#4-protobuf-and-where-the-names-come-from)
5. [Prefabs, components and RPCs](#5-prefabs-components-and-rpcs)
6. [Every networked component](#6-every-networked-component)
7. [The motion packet is not an AnimationClip](#7-the-motion-packet-is-not-an-animationclip)
8. [Prior work: ChocoLZS and linkura-cli](#8-prior-work-chocolzs-and-linkura-cli)
9. [Open questions](#9-open-questions)

## 1. The short version

- Since 2025-05-29 the game streams lives with **ALST** (`Alst.Protocol`, in the client's
  `Alstromeria.dll`); before that it used Monobit's **MRS**.
- A live is a networked Unity scene. The server sends **"spawn object X from prefab P"** and then
  a stream of **"on object X, set field N to these bytes"**. Every viewer's client builds the same
  scene and renders it itself; nothing is pre-rendered.
- The envelope is **protobuf**. The payloads inside it are **MemoryPack** (a C# binary serializer),
  and the body-motion payload is the game's own packed humanoid pose.
- The motion is **Unity humanoid muscle values**, one full pose per packet, the same muscle space
  as the story `AnimationClip`s, so `HumanoidBaker` can turn it into bone rotations.

## 2. Where the recordings are

| Format | Era | Recordings (`assets.chocoie.com/archive`) | Notes |
| --- | --- | --- | --- |
| ALST | 2025-05-29 → 2026-03-30 | 89 | Official archive files. Read by `scripts/alst_export.py`. |
| MRS | 2023-10 → 2025-05 | 76 | Monobit's `.iarc` index + `.ias` segments, mostly community captures (`yyflll`, `case`). Read by `scripts/mrs_export.py`. |

Counts as of 2026-12-08. The bucket's `archive/alst/` has the five ALST concerts (Bloom Garden Party,
撫子祭, A Day in Summer Light, 竜胆祭, The Buds after Snowmelt), `archive/mrs/` the MRS ones.

"Fes×LIVE" is the game's label for every stream type; most archives are talk, birthday or
practice streams, not concerts. Of the archive list's 29 Fes×LIVEs, 26 are concerts; 20 of them are
in the viewer (5 ALST, 15 MRS), and the six from 2023-05 to 09 have no recording anywhere we know of
(live-viewer.md, "Which lives we have"). One concert is about 600–650 MB of segments.

## 3. How an archive is laid out

The archive copies HLS's file layout, but the segments are not video:

```
<recording>.md            small metadata file
<recording>.m3u8          playlist, #EXTINF:10.000 per segment
<hash>_segment00000.ts    10 s of packets (not MPEG-TS)
<hash>_segment00001.ts
…
```

A segment is a run of length-prefixed packets (from ChocoLZS's analysis; the header names are
his labels, inferred from the bytes):

```
u16  length        big-endian; bytes after this field (1 + 8 + protobuf)
u8   live_mark     1 in replays, 0 in live captures
u64  microseconds  big-endian timestamp
...  protobuf      one DataPack message, length − 9 bytes
```

Each segment starts with a `segment_started_at` packet, a `Room` frame, `cache_ended`, and a
burst of `InstantiateObject` frames that spawns every object again (so playback can start at any
segment). Everything after that is `UpdateObject` frames, about 98% of the frames.

## 4. Protobuf, and where the names come from

Protobuf on the wire is a list of `(field number, wire type, value)` entries. Each entry starts
with a tag, `field_number << 3 | wire_type`. Field **names** are never sent. String and byte
**values** are, as plain bytes.

Worked example, the first packet of a segment (`protobuf` part only):

```
70 e8 ab ea 93 fd e6 8e 03
70                          tag 0x70 = 14 << 3 | 0  → field 14, varint
   e8 ab ea 93 fd e6 8e 03  varint, 7 bits per byte, low first → 1753960800753128
```

Field 14 of `DataPack` is `segment_started_at`: 2025-07-31 11:20:00.753 UTC in microseconds.

A frame with an update looks like this (packet #5 of the same segment):

```
82 01 5d            field 16 (frames), length 93
8a 08 5a            field 129 (update_object), length 90
40 b3 c1 83 f1 02   field 8  object_id
48 01               field 9  method = 1
52 20 …             field 10 payload, 32 bytes
```

**The names come from the game's code.** Il2Cpp compiles method bodies to ARM64 (`libil2cpp.so`,
no symbols), but the runtime needs reflection and Unity serializes components by field name, so
every type, field, constant and attribute is kept in `global-metadata.dat`. Il2CppDumper turns
that into `dump.cs`. Nothing in this game is name-obfuscated.

`protoc`'s C# output adds a `<Name>FieldNumber` constant per field, and the dump has them for the
two top-level messages (`dump.cs` line ~1637361, `Alst.Protocol.DataPack`):

```csharp
public const int DataFieldNumber = 2;
public const int CloseFieldNumber = 8;
public const int PingFieldNumber = 9;
public const int PongFieldNumber = 10;
public const int SegmentStartedAtFieldNumber = 14;
public const int CacheEndedFieldNumber = 15;
public const int FramesFieldNumber = 16;
```

`DataFrame` has 26 more (`InstantiateObject = 128`, `UpdateObject = 129`, `DestroyObject = 130`,
`Room = 143`, plus request/response, `LiveStatus = 192`, `ErrorCode = 254` …). **Those 33 are the
only `FieldNumber` constants in the dump.** `InstantiateObject`, `UpdateObject`, `Room` and the
rest list their fields (`objectId_`, `method_`, `payload_`, a `target` oneof) but not their
numbers. Those numbers (`object_id = 8`, `method = 9`, `payload = 10`; `prefab_name = 10`,
`init_data = 11` on `InstantiateObject`) are from ChocoLZS's `datapack.proto`.

The exact original schema is also in the client: protoc's C# output embeds the compiled `.proto`
(a serialized `FileDescriptorProto`, base64) in `Alst.Protocol.DatapackReflection`
(`dump.cs` line ~1637277). The string itself is in `global-metadata.dat`. Extracting it would give
every message, field name and number with nothing transcribed by hand. Not done yet.

Without a schema, `protoc --decode_raw` prints the same tree with bare numbers. (`scripts/alst_decode.py`,
which the exporters use, still parses the wire format generically with these numbers.)

## 5. Prefabs, components and RPCs

A **prefab** is Unity's saved template of a GameObject subtree: GameObjects, their `Transform`s
and their components (renderers, `Animator`, the game's own `MonoBehaviour` scripts), with every
setting. The game creates copies at runtime (`Instantiate`). Our costume bundles are prefabs
(`3d_costume_1001103101` is Kaho's uniform with skeleton, meshes and 58 MonoBehaviours); so are
the story props, `StoryCamera` and `ModelHolder`.

The stream reuses that model:

1. `InstantiateObject(object_id, owner_id, prefab_name, init_data)`: the client loads the prefab
   by name, instantiates it, registers it under `object_id` and applies the initial values.
2. `UpdateObject(object_id, method, payload)`: on that copy, set the field marked
   `[RpcId(method)]` to `payload`.
3. `DestroyObject(object_id)` (live streams only; replays never send it).

Prefab names are plain strings in the stream. `strings` on segment 424 of the 2025-06-29
recording:

```
   8 MotionCommunicatorZ
   8 ExpressionCommunicatorZ
   8 LipCommunicatorZ
   8 FingerLeapCommunicatorZ
   8 PoseCommunicatorZ
   8 VisibleCommunicatorZ
   8 MagicaControlCommunicatorZ
   8 CharacterPositionCommunicatorZ
   8 CharacterItemManipulatorZ
   8 CharacterFocusableCommunicatorZ
   8 FootShadowManipulatorZ
   8 Prefabs/VoiceObject/MusicBroadcasterZ
  24 Prefabs/Camera/LookAtCharacterCameraCommunicatorZ
   7 Prefabs/Camera/FixedCameraZ
```

The trailing `Z` is `0x5a`, the tag of the next field (`init_data`, field 11). The character
prefabs come 8 at a time, probably one per performer. These communicator prefabs draw nothing;
they find the separately loaded costume by character id and drive it.

The prefab and the class aren't named the same: the `MotionCommunicator` prefab carries the
`Inspix.CharacterMotion.MotionReceiver` component. Networked components derive from
`AlstromeriaComponent` and mark their synced fields with `[RpcId(n)]` (`dump.cs` line ~92342):

```csharp
public sealed class MotionReceiver : AlstromeriaComponent, IPostReconnectAwaitable
	[RpcId(0)] private readonly SyncProperty<int> characterIdProp;
	[RpcId(1)] public readonly CustomSerializableSyncProperty<MotionPacketAndTime> MotionData;
	private float[] humanoidMuscles;
	private Vector3[] subBonePositions;
	private Quaternion[] subBoneRotations;
```

Every payload struct implements `IMemoryPackable`, so payloads are MemoryPack: little-endian
fields in declaration order (`linkura-cli` parses them with `parse_memorypack_*`).

## 6. Every networked component

All 27 `AlstromeriaComponent` subclasses with `[RpcId]` fields in the 5.1.0 dump. Prefab ↔ class
pairs are matched by name and from linkura-cli's router, not read from the prefabs. "What it does"
is read from names and payload types. Since this was written, the exporters read the motion, items,
cameras (switcher, fixed, virtual, cameraman) and room props from real packets; those details are in
live-viewer.md.

### Characters

One object of each per performer; RPC 0 is always the character id (which member it drives).

| Prefab | Class | RPC | Field | Payload | What it does |
| --- | --- | --- | --- | --- | --- |
| `MotionCommunicator` | `CharacterMotion.MotionReceiver` | 0 | `characterIdProp` | `int` | which member |
| | | 1 | `MotionData` | `MotionPacketAndTime`: 542-byte `Motion` + `double TimeSec` | body mocap frame (section 7) |
| `ExpressionCommunicator` | `CharacterExpression.ExpressionReceiver` | 1 | `expressionPacket` | `ExpressionData`: `NextId`, `LastId`, `Weight`, `IsSwitchControl`, `SendTimeSec` | blend between two face expressions |
| | | 2 | `cryEyeDataProp` | `CryEyeData`: `IsCry`, `SendTimeSec` | crying eyes on or off |
| `LipCommunicator` | `CharacterExpression.LipSyncReceiver` | 1 | `lipSyncDataProp` | `LipSyncData`: `Mouth_A/I/U/E/O/Close`, `SendTimeSec` | per-vowel lip-sync (story mode uses an A/B flap instead) |
| `FingerLeapCommunicator` | `Character.FingerLeapReceiver` | 1 | `LeapRateProp` | `float` | hand/finger pose blend |
| `PoseCommunicator` | `Character.CharacterPoseReceiver` | 1 | `LatestValue` | `(int, bool)` | preset pose id, "is fixed" |
| `VisibleCommunicator` | `Character.CharacterVisibleReceiver` | 1 | `IsVisibleProp` | `IsVisiblePacket`: `IsVisible`, `SyncTime` | show or hide |
| `CharacterPositionCommunicator` | `CharacterPosition.PositionReceiver` | 1 | `position` | `Vector3` | stage placement |
| `CharacterFocusableCommunicator` | `Character.FocusCamera.CharacterFocusableReceiver` | 1 | `isFocusable` | `bool` | may focus cameras target them |
| `CharacterItemManipulator` | `Character.Item.ItemManipulator` | 1, 2 | `ItemId`, `IsVisible` | `int`, `bool` | hand prop |
| `FootShadowManipulator` | `Character.FootShadow.FootShadowManipulator` | 1 | `isVisible` | `FootShadowActivateCommand`: `IsActive`, `SyncTime` | blob shadow |
| `MagicaControlCommunicator` | `Character.MagicaCloth.MagicaControlReceiver` | 1 | `ResetCommandTime` | `double` | reset cloth/hair physics at a time |

### Cameras

| Prefab | Class | RPC | Field | Payload | What it does |
| --- | --- | --- | --- | --- | --- |
| (operator camera) | `Operator.VirtualCamera.VirtualCameraContainer` | 0 | `CompressedTransform` | `VirtualCameraSyncParameter`: packed position `long`, packed rotation `long`, `SyncTime` | moving broadcast camera |
| | | 1 | `Fov` | `byte` | its field of view |
| `SwitchReceiver` | `CameraSwitchCommandReceiver` | 0 | `SwitchCommand` | `SwitcherPacket`: `ProgramPassCameraType` | which camera is on air |
| | | 1 | `ZoomCommand` | `(int, float)` | zoom a camera |
| `Prefabs/Camera/FixedCamera` | `ExtendCamera` (guess) | 0 | `initialParamProperty` | `CreatedFixedCameraInitialParam`: `Name`, `Position`, `Rotation`, `ViewSize`, `IsOrthographic`, `Index` | spawn a fixed camera |
| `Prefabs/Camera/LookAtCharacterCameraCommunicator` | `LookAtCharacterCameraReceiver` | 0–3 | `paramIndex`, `cameraId`, `targetCharacterId`, `targetFov` | `int`, `int`, `int`, `float` | camera tracking a member |
| (handheld) | `AlstCameramanReceiver` | 0 | `MoveHandyCamera` | `MoveHandyCameraPacket`: `Position`, `Rotation`, `ViewSize`, `IsOrthographic` | handheld camera |
| | `ForceControlUserCameraReceiver` | 0 | `isControllable` | `bool` | lock the viewer's free camera |
| | `RedSpyCameraReceiveDataFromAlst` | 0–2 | `HfProtocol`, `playerId`, `id` | `byte[]`, `int`, `int` | external camera feed (opaque) |

### Stage, audio and show control

| Prefab | Class | RPC | Field | Payload | What it does |
| --- | --- | --- | --- | --- | --- |
| `Prefabs/VoiceObject/MusicBroadcaster` | `SyncMusicReceive` | 0 | `ReceiverVoiceData` | `VoicePacket`: `CmpVersion`, `IndexOfSequence`, `SamplingRate`, `Channels`, `SyncCounter`, `SendTimeSec`, `VoiceData` | the audio stream |
| | `TimelineCommandReceiver` | 0 | `PlayCommandProp` | `TimelineCommandPacket`: `SetListId`, `StartTimeSec` | start a song's 3D timeline |
| | | 1 | `StopCommandProp` | `double` | stop it |
| | `Operator.ScenePropManipulator` | 0–4 | `propId`, `WorldPosition`, `WorldRotation`, `IsVisible`, `AnimationTrigger` | `int`, `Vector3`, `Quaternion`, `bool`, `string` | place, show, animate a stage prop |
| | `GreenBackParamReceiver` | 0, 1 | `GreenBackMode`, `BackgroundColor` | `bool`, `Color` | chroma-key background |
| | `RendererColorSync` | 0 | `Color` | `Color` | tint a renderer |
| | `CoverImageCommandReceiver` | 0 | `coverImageCommand` | `CoverImageCommand`: `CoverImageName`, `SyncTime` | full-screen cover image |
| | `AlstTvScreenReceiver` | 10 | `JoinedImageFileName` | `string` | image on an in-world TV |
| | `AudienceReactionReceiver` | 0 | `reactionCommand` | `AudienceReactionCommand`: `PatternId`, `SentTime` | audience reaction pattern |
| | `TimedAsset.DateTimeReceiver` | 0 | `dateTimeCommand` | `DateTimeConvert`: `DateTime`, `SyncTime` | in-show clock |

linkura-cli treats `ScenePropManipulator`'s `AnimationTrigger` as RPC 10; the 5.1.0 dump says 4, and
the With×MEETS recordings agree (`alst_export.py` reads RPCs 0–4 from them, re-sent every segment).

## 7. The motion packet is not an AnimationClip

An `AnimationClip` (crash course, section 6) is pre-authored keyframed curves, sampled at a time
to get a pose. The ALST motion is a capture feed: one complete pose per packet, timestamped.

| | `AnimationClip` (story motions) | `MotionPacket` (Fes×LIVE) |
| --- | --- | --- |
| Made | in advance, by animators | live, from a performer in a mocap suit |
| Form | keyframed curves, interpolated | one full pose per packet |
| Length | fixed, loops and blends | continuous for the whole live |
| Pose space | humanoid muscles + RootT/RootQ | humanoid muscles + body position/rotation |

`MotionPacket` (542 bytes, `Inspix.CharacterMotion.MotionPacket`):

| Offset | Content |
| --- | --- |
| 0 | body position, 3 values bit-packed in one `long`, mm |
| 8 | body rotation, packed Euler degrees × 2000 (not a quaternion) |
| 16 | 95 muscles, `int16` × 1000 |
| 206 | 16 sub-bone positions (`long` each) |
| 334 | 26 sub-bone rotations (`long` each) |

`MotionPacketAndTime` adds `double TimeSec` at 542. The client applies the muscles with
`HumanPoseHandler.SetHumanPose` and writes the sub-bones straight to `SubBoneReference`'s
transforms. Bit order, the signed-value offset and the still-missing `positionBits` /
`rotationBits` widths are in live-viewer.md, "Live-stream motion packets". MRS recordings from
2024 on carry the same 542-byte packet; the 2023 ones use another (`SyncMotionData`, live-viewer.md
"MRS recordings").

## 8. Prior work: ChocoLZS and linkura-cli

- Blog: <https://chocolzs.github.io/en/blog/acgn/linklike/motion-capture-als/struct-analyze>
  (English, 2025-08-07). The Chinese side of the series adds live capture, live-to-archive
  conversion and a time-series post (`data/blog/zh/acgn/linklike/motion-capture-als/` in
  `ChocoLZS/chocolzs.github.io`).
- Tool: <https://github.com/ChocoLZS/linkura-cli> (`linkura-motion-cli`): multi-threaded
  download of `iarc`/`md` recordings, upload to S3-compatible storage, packet analysis, audio
  extraction to Opus, live-to-archive conversion.

How the decoding was done:

- **Schema** from the client: the post says the types "can also be found in Alstromeria.dll
  Alst.Protocol's `DataPack` and `DataFrame`". The `.proto` is compiled with `prost_build`.
- **Replays** downloaded from the CDN as `.md` / `.m3u8` / `.ts`; no interception needed.
- **Live streams** captured with its own client (`crates/packet/src/als/client.rs`), which
  authenticates and joins the room like a viewer. Wireshark only appears in the blog's foreword.

What it does and doesn't do: it rebuilds **archive files** (live captures converted to replay
format, served to a patched client) and parses the camera, pose, expression, lip, visibility and
prop payloads. It does **not** decode body motion: `MotionPacketAndTime` is kept as
`motion_len` + `time_sec`, because the game consumes the bytes as they are. That last step,
muscles → bones on our rigs, is ours to do.

`crates/packet/src/mrs/` implements MRS's live connection handshake (version check, key exchange,
join room, keep-alive). Whether it reads MRS motion payloads or the archived `.iarc`/`.ias` files
hasn't been checked.

## 9. Open questions

Still open (2026-12-19):

- The `positionBits` / `rotationBits` widths for `PackingLong` (in the client's metadata).
- The exact `.proto`, from `DatapackReflection`'s embedded descriptor.
- Which `AlstromeriaComponent` sits on each unnamed prefab (operator camera, timeline).

Answered since 2026-12-07:

- `ScenePropManipulator.AnimationTrigger` is RPC 4 (section 6).
- `VirtualCameraSyncParameter` uses the motion packets' packing, and `SwitcherPacket`'s
  `ProgramPassCameraType` / `ProgramPassCameraId` name the camera on air (`CameraType` 1 Fixed, 2 Target,
  3 Virtual, 4 CameraMan, 10 Timeline, 11 LookAt; a fixed camera's id is its `Index`). `alst_export.py`
  `track_cameras`, `src/live/broadcastCamera.ts`.
- The MRS recordings decode: `scripts/mrs_export.py` (live-viewer.md, "MRS recordings").
