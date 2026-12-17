package org.hasuarchive.crireverb;

import android.app.Activity;
import android.os.Bundle;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

// Runs one capture (harness.c) with the arguments in the intent's "args" extra, space separated; the
// words ACF and OUT are replaced by the ACF copied out of the APK's assets and the output file, both
// in the app's files directory. Writes "status" (the harness's return code) there when done.
public class MainActivity extends Activity {
    static native int run(String[] args);

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        com.unity3d.player.UnityPlayer.currentActivity = this;
        final File dir = getFilesDir();
        new File(dir, "status").delete();
        String extra = getIntent().getStringExtra("args");
        final String[] args = extra == null ? new String[0] : extra.split(" ");
        try {
            File acf = new File(dir, "School_Sound.acf");
            try (InputStream in = getAssets().open("School_Sound.acf");
                 FileOutputStream out = new FileOutputStream(acf)) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            for (int i = 0; i < args.length; i++) {
                if (args[i].equals("ACF")) args[i] = acf.getPath();
                else if (args[i].equals("OUT")) args[i] = new File(dir, "out.f32").getPath();
            }
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
        System.loadLibrary("cri_ware_unity");
        System.loadLibrary("harness");
        new Thread(new Runnable() {
            public void run() {
                int rc = MainActivity.run(args);
                try (FileOutputStream out = new FileOutputStream(new File(dir, "status"))) {
                    out.write(String.valueOf(rc).getBytes());
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
                finish();
            }
        }).start();
    }
}
