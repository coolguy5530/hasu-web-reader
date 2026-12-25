// The captured takes (trailer/capture/takes.mjs, encoded to 30 fps by encode.mjs) and the moments in them the cut uses,
// in seconds into each clip. The marks come from the takes' own logs (public/clips/marks.json): a click, and the
// moment the stage was ready after it (costumes load in about 0.5 s from the local store).
export const CLIPS = {
  members: {
    src: "clips/t01_members.mp4",
    window: 2.44, kozue: 4.7, ginko: 8.18, rurino: 11.68, izumi: 15.17,
  },
  outfits: {
    src: "clips/t02_outfits.mp4",
    window: 2.25, own1: 6.97, own2: 10.69, whose: 13.4, sayakaList: 16.12, theirs1: 18.52, theirs2: 22.39, closed: 26.35,
  },
  group: {
    src: "clips/t03_group.mp4",
    kozue: 3.97, ginko: 9.03, view: 14.13, lineup: 16.16, everyone: 19.15, closed: 22.61,
  },
  liveUi: {
    src: "clips/t04_live_ui.mp4",
    lives: 3.5, live: 5.9, song: 8.23, dancing: 8.74, stage: 14.82, stageReady: 16.12, stream: 19.73, clean: 25.01,
  },
  // the song playing while the shots, angles and stage change (t10_customize, recorded from the beta's code 2026-12-23):
  // one continuous take: each shot or angle clicked (the camera swings round to it), each stage the moment it showed
  customize: {
    src: "clips/t10_customize.mp4",
    full: 1.43, right: 3.47, everyone: 5.6, front: 7.23, liveStage: 9.57, hall: 11.73, beach: 13.67, end: 15.07,
    // where the song was at the take's first mark (its t), for the soundtrack (capture/sound.mjs); the take is stepped
    // (1/30 s a frame on the page's clock), so the song runs with it 1:1
    song: { t: 0, at: 49.066 },
  },
  // your own background (t13_own, 2026-12-24): the tile clicked and the photo picked; it shows about 0.8 s after
  own: { src: "clips/t13_own.mp4", picked: 2.07, shown: 2.9, clean: 5.86 },
  // the rooms section's four places, another member in another outfit in each (t12_rooms, 2026-12-24): the club room
  // (Kaho), Kosuzu's room (Kosuzu, loungewear), the courtyard (Ginko), the Halloween stage (Rurino, Live costume 27)
  rooms12: [
    { src: "clips/t12_room_1.mp4", clean: 0.26 },
    { src: "clips/t12_room_2.mp4", clean: 0.26 },
    { src: "clips/t12_room_3.mp4", clean: 0.26 },
    { src: "clips/t12_room_4.mp4", clean: 0.27 },
  ],
  // one lit concert stage as a room (t11_stage, 2026-12-24): 音楽堂ライブステージ(秋装飾Ver), the view turning slowly
  stage: { src: "clips/t11_stage.mp4", clean: 0.26, done: 5.71 },
  // the Stream camera, the UI hidden: Fushigi to Kimi to Library from 18 s, 62 s and 120 s into the song
  stream: { src: "clips/t04_live_stream1.mp4", title: 2.0, end: 9.0 },
  stream2: { src: "clips/t04_live_stream2.mp4" },
  stream3: { src: "clips/t04_live_stream3.mp4" },
  motion: {
    src: "clips/t05_motion.mp4",
    window: 2.15, search: 5.37, wave: 6.76, stand: 14.46, pose: 20.37, arm: 23.3, armUp: 25.44, elbow: 27.68, left: 31.61, closed: 35.48,
  },
  // each room: tapped in View, then the controls hidden ("clean") and the view turned slowly round her
  rooms: {
    src: "clips/t06_rooms.mp4",
    clubroom: 7.39, courtyard: 19.65, studio: 31.89, kahoroom: 44.35, stage39: 57.14, dome: 70.26,
  },
  light: {
    src: "clips/t07_light_voice.mp4",
    story: 1.54, side: 3.95, backlit: 6.39, concert: 8.8, room: 11.24, unshaded: 13.7, faceShot: 16.32, voiceTab: 20.23,
    line0: 22.6, line3: 27.62,
  },
  save: {
    src: "clips/t08_save.mp4",
    window: 2.17, lineOn: 4.17, linePicked: 8.77, png: 12.37, turnaround: 16.03, record: 21.03,
    // what Save made, saved by the take (real output of the viewer)
    picture: "save/hasu-kaho-3001103101-m00_30011-3840x2160.png",
    sheet: "save/hasu-kaho-3001103101-m00_30011-turnaround-3393x1548.png",
    clip: "save/hasu-kaho-3001103101-m00_30011-turn-1920x1080.mp4",
  },
  touches: {
    src: "clips/t09_touches.mp4",
    moveOn: 1.97, moved: 4.9, turned: 8.0, star: 13.87, favourites: 15.8, look: 18.12, undo0: 22.16, undo1: 24.31,
  },
} as const;
