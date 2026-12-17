package com.unity3d.player;

// CRI's Android sound renderer reads UnityPlayer.currentActivity (JNI) for the AudioManager's output rate and
// buffer size; this stands in for Unity's class of that name.
public class UnityPlayer {
    public static android.app.Activity currentActivity;
}
