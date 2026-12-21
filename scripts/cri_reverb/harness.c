// Runs the game's own CRI ADX2 runtime (libcri_ware_unity.so from the 5.1.0 APK) on an arm64 Android
// device and records what its DSP buses do to a test signal, with the game's ACF (School_Sound.acf)
// registered and one of its bus snapshots applied. Built and driven by scripts/capture_cri_reverb.py.
//
// The init calls are the ones the game's C# makes (5.1.0 dump.cs, CriAtomPlugin / CriFsPlugin): the
// CRIWARE<hash> names are the plugin's obfuscated entry points (criFsUnity_SetConfigParameters,
// criFsUnity_Initialize, criAtomUnity_SetConfigParameters, criAtomUnity_SetConfigAdditionalParameters_ANDROID,
// criAtomUnity_Initialize), the rest is CRI's public C API, exported by the same library.
//
// A bus filter callback (criAtomExAsr_SetBusFilterCallback) writes the test signal into one bus's input
// (pre-filter, before the bus's effects) and another records a bus's output (post-filter).
//
// usage: harness <libcri_ware_unity.so> <School_Sound.acf> <out.f32> <snapshot|-> <inject bus> <inject ch mask>
//                <capture bus> <signal: impulse|impulse2|noise> <seconds> [output sampling rate, 0 = CRI's default]
// out.f32: header int32[4] = {sampling rate, channels, frames, frame of the signal's first sample}, then
// float32 interleaved frames from one block before the signal.
//
// cue mode (scripts/capture_cri_cues.py): plays cues from an ACB (memory waves) one at a time, the way the game's
// SoundManager.Play does (criAtomExPlayer_SetCueName + Start), and records a bus's input (pre-filter: the voices x
// their send level, before the bus's effects and volume):
// usage: harness <lib> <acf> <out.f32> cue <acb> <record bus> <seconds per play> <plays> <cue> [<cue> ...]
// out.f32: header int32[4] = {sampling rate, channels, frames per play, records}, then per record int64 the
// playback's wave length in samples (criAtomExPlayback_GetFormatInfo) and its float32 interleaved frames.

#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <stdatomic.h>
#include <stdarg.h>
#include <android/log.h>
#include <jni.h>

static void LOG(const char *fmt, ...) {
  va_list a, b;
  va_start(a, fmt);
  va_copy(b, a);
  vfprintf(stderr, fmt, a);
  __android_log_vprint(ANDROID_LOG_INFO, "crireverb", fmt, b);
  va_end(b);
  va_end(a);
}

typedef void (*fn_v)(void);
typedef void (*fn_fs_cfg)(int num_loaders, int num_binders, int num_installers, int max_path,
                          int minimize_fd, int enable_crc);
typedef void (*fn_atom_cfg)(int max_virtual_voices, int max_voice_limit_groups, int max_categories,
                            int max_aisacs, int max_bus_sends, int max_seq_events, int max_beatsync_cbs,
                            int max_cuelink_cbs, int std_mem_voices, int std_stream_voices,
                            int hcamx_mem_voices, int hcamx_stream_voices, int output_sampling_rate,
                            int num_asr_output_channels, int speaker_mapping, int uses_in_game_preview,
                            float server_frequency, int max_parameter_blocks, int categories_per_playback,
                            int max_faders, int num_buses, float max_pitch, int sound_renderer_type,
                            int enable_sonicsync, int enable_atom_sound_disabled_mode);
typedef void (*fn_atom_android)(int enable_sonicsync, int low_delay_mem, int low_delay_stream,
                                int buffering_time, int start_buffering_time, int apply_hw_property,
                                int stream_type);
typedef int (*fn_reg_acf)(void *data, int size, void *work, int work_size);
typedef void (*fn_attach)(const char *setting, void *work, int work_size);
typedef void (*fn_snapshot)(const char *name, int time_ms);
typedef void (*bus_cb)(void *obj, int format, int num_channels, int num_samples, void *data[]);
typedef void (*fn_set_filter)(int bus_no, bus_cb pre, bus_cb post, void *obj);
typedef void (*err_cb)(const char *errid, uint32_t p1, uint32_t p2, uint32_t *parray);
typedef void (*fn_set_err)(err_cb cb);
typedef const char *(*fn_err_msg)(const char *errid, uint32_t p1, uint32_t p2);
typedef int64_t (*fn_rendered)(int rack_id);

static void *lib;
static void *android_context;  // global ref to the activity (the game passes UnityPlayer.currentActivity)
static void *sym(const char *name) {
  void *p = dlsym(lib, name);
  if (!p) {
    LOG("missing symbol %s\n", name);
    exit(2);
  }
  return p;
}

static fn_err_msg err_msg;
static void on_error(const char *errid, uint32_t p1, uint32_t p2, uint32_t *parray) {
  (void)parray;
  LOG("CRI error: %s\n", err_msg ? err_msg(errid, p1, p2) : errid);
}

enum { WAIT, ARMED, RUNNING, DONE };
static _Atomic int state = WAIT;
static int inject_bus, capture_bus, inject_mask;
static float *rec;            // interleaved
static int rec_channels, rec_frames, rec_pos, signal_frame;
static int sig_pos;           // samples of the signal written so far
static int sig_len;
static float *sig;
static int log_once_pre, log_once_post;

static float sample_of(const void *buf, int format, int i) {
  return format == 1 ? ((const float *)buf)[i] : ((const int16_t *)buf)[i] / 32768.0f;
}

static void on_pre(void *obj, int format, int nch, int n, void *data[]) {
  (void)obj;
  if (!log_once_pre) {
    log_once_pre = 1;
    LOG("pre bus %d: format %d, %d channels, %d samples\n", inject_bus, format, nch, n);
  }
  int s = atomic_load(&state);
  if (s == ARMED) {
    atomic_store(&state, RUNNING);
    s = RUNNING;
  }
  if (s != RUNNING || sig_pos >= sig_len) return;
  int k = n < sig_len - sig_pos ? n : sig_len - sig_pos;
  for (int c = 0; c < nch; c++) {
    if (!(inject_mask & (1 << c))) continue;
    for (int i = 0; i < k; i++) {
      float v = sig[sig_pos + i];
      if (format == 1)
        ((float *)data[c])[i] += v;
      else {
        int t = ((int16_t *)data[c])[i] + (int)(v * 32767.0f);
        ((int16_t *)data[c])[i] = (int16_t)(t > 32767 ? 32767 : t < -32768 ? -32768 : t);
      }
    }
  }
  sig_pos += k;
}

static float last_block[16][4096];
static int last_n, last_ch, last_fmt;

static void on_post(void *obj, int format, int nch, int n, void *data[]) {
  (void)obj;
  if (!log_once_post) {
    log_once_post = 1;
    LOG("post bus %d: format %d, %d channels, %d samples\n", capture_bus, format, nch, n);
  }
  int s = atomic_load(&state);
  if (s == RUNNING && rec_pos == 0) {
    // keep the block before the signal, so the start is in the recording whatever the bus order
    if (last_n > 0 && last_ch == nch) {
      if (!rec) {
        rec_channels = nch;
        rec = calloc((size_t)rec_frames * nch, sizeof(float));
      }
      for (int i = 0; i < last_n && rec_pos < rec_frames; i++, rec_pos++)
        for (int c = 0; c < nch; c++) rec[(size_t)rec_pos * nch + c] = last_block[c][i];
      signal_frame = last_n;
    } else {
      rec_channels = nch;
      rec = calloc((size_t)rec_frames * nch, sizeof(float));
      signal_frame = 0;
    }
  }
  if (s == RUNNING) {
    for (int i = 0; i < n && rec_pos < rec_frames; i++, rec_pos++)
      for (int c = 0; c < nch && c < rec_channels; c++)
        rec[(size_t)rec_pos * rec_channels + c] = sample_of(data[c], format, i);
    if (rec_pos >= rec_frames) atomic_store(&state, DONE);
    return;
  }
  if (nch <= 16 && n <= 4096) {
    for (int c = 0; c < nch; c++)
      for (int i = 0; i < n; i++) last_block[c][i] = sample_of(data[c], format, i);
    last_n = n;
    last_ch = nch;
    last_fmt = format;
  }
}

static void sleep_ms(int ms) {
  struct timespec ts = {ms / 1000, (ms % 1000) * 1000000L};
  nanosleep(&ts, NULL);
}

// cue mode: the pre-filter callback records the bus's input into rec (from the block where state turns RUNNING)
static void on_pre_rec(void *obj, int format, int nch, int n, void *data[]) {
  (void)obj;
  int s = atomic_load(&state);
  if (s == ARMED) {
    atomic_store(&state, RUNNING);
    s = RUNNING;
  }
  if (s != RUNNING) return;
  if (!rec) {
    rec_channels = nch;
    rec = calloc((size_t)rec_frames * nch, sizeof(float));
  }
  for (int i = 0; i < n && rec_pos < rec_frames; i++, rec_pos++)
    for (int c = 0; c < nch && c < rec_channels; c++)
      rec[(size_t)rec_pos * rec_channels + c] = sample_of(data[c], format, i);
  if (rec_pos >= rec_frames) atomic_store(&state, DONE);
}

typedef void *(*fn_load_acb)(void *data, int size, void *binder, const char *awb_path, void *work, int work_size);
typedef void *(*fn_player_create)(const void *config, void *work, int work_size);
typedef void (*fn_set_cue_name)(void *player, void *acb, const char *name);
typedef uint32_t (*fn_start)(void *player);
typedef int (*fn_format_info)(uint32_t id, void *info);

static int cue_main(int argc, char **argv, int rate) {
  if (argc < 10) {
    LOG("usage: harness lib acf out cue acb bus seconds plays cue...\n");
    return 1;
  }
  int bus = atoi(argv[6]);
  double seconds = atof(argv[7]);
  int plays = atoi(argv[8]);
  FILE *f = fopen(argv[5], "rb");
  if (!f) {
    perror("acb");
    return 3;
  }
  fseek(f, 0, SEEK_END);
  long size = ftell(f);
  fseek(f, 0, SEEK_SET);
  void *acb_data = malloc(size);
  if (fread(acb_data, 1, size, f) != (size_t)size) return 3;
  fclose(f);
  void *acb = ((fn_load_acb)sym("criAtomExAcb_LoadAcbData"))(acb_data, (int)size, NULL, NULL, NULL, 0);
  if (!acb) {
    LOG("LoadAcbData failed\n");
    return 3;
  }
  void *player = ((fn_player_create)sym("criAtomExPlayer_Create"))(NULL, NULL, 0);
  fn_set_cue_name set_cue = (fn_set_cue_name)sym("criAtomExPlayer_SetCueName");
  fn_start start = (fn_start)sym("criAtomExPlayer_Start");
  fn_format_info format_info = (fn_format_info)sym("criAtomExPlayback_GetFormatInfo");
  fn_set_filter set_filter = (fn_set_filter)sym("criAtomExAsr_SetBusFilterCallback");
  rec_frames = (int)(seconds * rate);
  int ncues = argc - 9, records = ncues * plays;
  FILE *o = fopen(argv[3], "wb");
  if (!o) return 6;
  int32_t hdr[4] = {rate, 2, rec_frames, records};
  fwrite(hdr, sizeof hdr, 1, o);
  set_filter(bus, on_pre_rec, NULL, NULL);
  sleep_ms(1000);  // let the output start
  for (int c = 0; c < ncues; c++) {
    for (int p = 0; p < plays; p++) {
      rec_pos = 0;
      if (rec) memset(rec, 0, (size_t)rec_frames * rec_channels * sizeof(float));
      atomic_store(&state, ARMED);
      while (atomic_load(&state) == ARMED) sleep_ms(1);
      set_cue(player, acb, argv[9 + c]);
      uint32_t id = start(player);
      int64_t info[8] = {0};
      for (int t = 0; t < 200 && !format_info(id, info); t++) sleep_ms(1);
      // CriAtomExFormatInfo: format, sampling_rate (int32 each), then num_samples (int64)
      int64_t samples = info[1];
      for (int t = 0; atomic_load(&state) != DONE; t++) {
        sleep_ms(10);
        if (t > (int)(seconds * 100) + 500) {
          LOG("timed out recording %s\n", argv[9 + c]);
          return 4;
        }
      }
      if (!rec || rec_channels != 2) {
        LOG("bus %d: %d channels, expected 2\n", bus, rec_channels);
        return 5;
      }
      fwrite(&samples, sizeof samples, 1, o);
      fwrite(rec, sizeof(float), (size_t)rec_frames * 2, o);
      LOG("%s play %d: wave of %lld samples\n", argv[9 + c], p, (long long)samples);
    }
  }
  set_filter(bus, NULL, NULL, NULL);
  fclose(o);
  return 0;
}

int harness_main(int argc, char **argv) {
  if (argc < 10) {
    LOG("usage: %s lib acf out snapshot inject_bus inject_mask capture_bus signal seconds [rate]\n",
            argv[0]);
    return 1;
  }
  const char *snapshot = argv[4];
  inject_bus = atoi(argv[5]);
  inject_mask = atoi(argv[6]);
  capture_bus = atoi(argv[7]);
  const char *signal = argv[8];
  double seconds = atof(argv[9]);
  // the game's CriWareInitializer (level0): outputSamplingRate 0, which criAtomUnity_SetConfigParameters turns
  // into 48000
  int config_rate = argc > 10 ? atoi(argv[10]) : 0;
  int rate = config_rate ? config_rate : 48000;

  lib = dlopen(argv[1], RTLD_NOW);
  if (!lib) {
    LOG("dlopen: %s\n", dlerror());
    return 2;
  }
  err_msg = (fn_err_msg)sym("criErr_ConvertIdToMessage");
  ((fn_set_err)sym("criErr_SetCallback"))(on_error);

  // CriFsPlugin.InitializeLibrary: criFsUnity_SetConfigParameters, criFsUnity_Initialize (CriFsConfig's defaults)
  ((fn_fs_cfg)sym("CRIWARE6C41A92F"))(32, 16, 2, 256, 0, 0);
  ((fn_v)sym("CRIWARE325BC217"))();

  // CriWareInitializer.InitializeAtom: criAtomUnity_SetConfigParameters, ..._ANDROID, criAtomUnity_Initialize
  // the values are the game's CriWareInitializer atomConfig (level0, MonoBehaviour of script path id 3152):
  // 32 virtual voices, 32 limit groups, 32 categories, 8 AISACs, 8 bus sends, 2/1/1 callbacks per frame, standard
  // voices 16 memory + 8 streaming, no HCA-MX, output rate 0 (CRI's 48000), ASR channels 0 and speaker mapping
  // Auto (CRI's defaults), 60 Hz server, 1024 parameter blocks, 4 categories per playback, 4 faders, 64 buses,
  // max pitch 2400, sound renderer Native (1)
  ((fn_atom_cfg)sym("CRIWAREB0BB9C69"))(32, 32, 32, 8, 8, 2, 1, 1, 16, 8, 0, 0, config_rate, 0, 0, 0, 60.0f, 1024,
                                        4, 4, 64, 2400.0f, 1, 0, 0);
  ((fn_atom_android)sym("CRIWAREAC32842A"))(0, 0, 0, 133, 100, android_context != NULL, 0);
  if (android_context) ((void (*)(void *))sym("CRIWARE1937BEE7"))(android_context);
  ((fn_v)sym("CRIWAREA0136359"))();
  LOG("initialized\n");

  FILE *f = fopen(argv[2], "rb");
  if (!f) {
    perror("acf");
    return 3;
  }
  fseek(f, 0, SEEK_END);
  long acf_size = ftell(f);
  fseek(f, 0, SEEK_SET);
  void *acf = malloc(acf_size);
  size_t got = fread(acf, 1, acf_size, f);
  fclose(f);
  if (got != (size_t)acf_size) {
    LOG("short read of the ACF (%zu of %ld bytes)\n", got, acf_size);
    return 3;
  }
  int ok = ((fn_reg_acf)sym("criAtomEx_RegisterAcfData"))(acf, (int)acf_size, NULL, 0);
  LOG("RegisterAcfData: %d\n", ok);
  ((fn_attach)sym("criAtomEx_AttachDspBusSetting"))("main", NULL, 0);
  if (!strcmp(snapshot, "cue")) return cue_main(argc, argv, rate);
  if (strcmp(snapshot, "-") != 0) ((fn_snapshot)sym("criAtomEx_ApplyDspBusSnapshot"))(snapshot, 0);

  // the signal
  if (!strcmp(signal, "impulse")) {
    sig_len = 1;
    sig = calloc(1, sizeof(float));
    sig[0] = 1.0f;
  } else if (!strcmp(signal, "impulse2")) {  // two impulses, 0.5 at 0 and 0.25 at 12345: linearity, time invariance
    sig_len = 12346;
    sig = calloc(sig_len, sizeof(float));
    sig[0] = 0.5f;
    sig[12345] = 0.25f;
  } else if (!strcmp(signal, "noise")) {  // 0.5 s of uniform noise, ±0.25, fixed seed (xorshift)
    sig_len = rate / 2;
    sig = calloc(sig_len, sizeof(float));
    uint32_t x = 2463534242u;
    for (int i = 0; i < sig_len; i++) {
      x ^= x << 13;
      x ^= x >> 17;
      x ^= x << 5;
      sig[i] = ((x >> 8) / 16777216.0f - 0.5f) * 0.5f;
    }
  } else {
    LOG("unknown signal %s\n", signal);
    return 1;
  }
  rec_frames = (int)(seconds * rate) + 4096;

  fn_set_filter set_filter = (fn_set_filter)sym("criAtomExAsr_SetBusFilterCallback");
  if (inject_bus == capture_bus) {
    set_filter(inject_bus, on_pre, on_post, NULL);
  } else {
    set_filter(inject_bus, on_pre, NULL, NULL);
    set_filter(capture_bus, NULL, on_post, NULL);
  }
  fn_rendered rendered = (fn_rendered)sym("criAtomExAsrRack_GetNumRenderedSamples");
  int64_t r0 = rendered(0);
  sleep_ms(1000);  // let the snapshot settle and the output start
  int64_t r1 = rendered(0);
  LOG("rendered %lld samples in 1 s\n", (long long)(r1 - r0));
  atomic_store(&state, ARMED);
  for (int t = 0; atomic_load(&state) != DONE; t++) {
    sleep_ms(50);
    if (t > (int)(seconds * 20) + 200) {
      LOG("timed out at %d frames (state %d)\n", rec_pos, atomic_load(&state));
      return 4;
    }
  }
  set_filter(inject_bus, NULL, NULL, NULL);
  set_filter(capture_bus, NULL, NULL, NULL);

  if (!rec) {
    LOG("bus %d recorded nothing\n", capture_bus);
    return 5;
  }
  FILE *o = fopen(argv[3], "wb");
  if (!o) {
    LOG("can't write %s\n", argv[3]);
    return 6;
  }
  int32_t hdr[4] = {rate, rec_channels, rec_pos, signal_frame};
  fwrite(hdr, sizeof hdr, 1, o);
  fwrite(rec, sizeof(float), (size_t)rec_pos * rec_channels, o);
  fclose(o);
  LOG("wrote %d frames x %d channels, signal at frame %d\n", rec_pos, rec_channels, signal_frame);
  return 0;
}

// The app (scripts/cri_reverb/MainActivity.java) calls this on its own thread, after System.loadLibrary has
// run the CRI library's JNI_OnLoad and set com.unity3d.player.UnityPlayer.currentActivity, which CRI's
// Android sound renderer reads (AudioManager's output rate and buffer size) as it does in the game.
JNIEXPORT jint JNICALL Java_org_hasuarchive_crireverb_MainActivity_run(JNIEnv *env, jclass cls, jobjectArray args) {
  (void)cls;
  jclass up = (*env)->FindClass(env, "com/unity3d/player/UnityPlayer");
  jfieldID fid = (*env)->GetStaticFieldID(env, up, "currentActivity", "Landroid/app/Activity;");
  android_context = (*env)->NewGlobalRef(env, (*env)->GetStaticObjectField(env, up, fid));
  int n = (*env)->GetArrayLength(env, args);
  char **argv = calloc(n + 2, sizeof(char *));
  argv[0] = "harness";
  for (int i = 0; i < n; i++) {
    jstring js = (*env)->GetObjectArrayElement(env, args, i);
    const char *c = (*env)->GetStringUTFChars(env, js, NULL);
    argv[i + 1] = strdup(c);
    (*env)->ReleaseStringUTFChars(env, js, c);
  }
  return harness_main(n + 1, argv);
}
