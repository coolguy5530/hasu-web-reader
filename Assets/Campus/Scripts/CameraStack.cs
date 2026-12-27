using System.Linq;
using UnityEngine;
using UnityEngine.Rendering.Universal;

namespace HasuCampus
{
    /// <summary>
    /// URP camera stacking for a show that composites, as the anime does: the set drawn by the film-matched camera, its
    /// performers by a camera of their own drawn over it (MovieDance). The film cheats the members' size against the set
    /// in many takes, which one camera can't show both ways.
    /// </summary>
    public static class CameraStack
    {
        /// <summary>An overlay camera drawing only `layer` over `under`, which stops drawing that layer itself.</summary>
        public static Camera AddOverlay(Camera under, string name, int layer)
        {
            var camera = new GameObject(name).AddComponent<Camera>();
            camera.cullingMask = 1 << layer;
            camera.GetUniversalAdditionalCameraData().renderType = CameraRenderType.Overlay;
            under.GetUniversalAdditionalCameraData().cameraStack.Add(camera);
            under.cullingMask &= ~(1 << layer);
            return camera;
        }

        /// <summary>Take an overlay off its camera and give the camera its layer back.</summary>
        public static void Remove(Camera under, Camera overlay, int layer)
        {
            if (under)
            {
                under.GetUniversalAdditionalCameraData().cameraStack.Remove(overlay);
                under.cullingMask |= 1 << layer;
            }
            if (overlay) Object.Destroy(overlay.gameObject);
        }

        /// <summary>The camera that draws last into this one's picture: its last enabled overlay, or itself.</summary>
        public static Camera Last(Camera camera)
        {
            if (!camera || !camera.TryGetComponent<UniversalAdditionalCameraData>(out var data) || data.renderType != CameraRenderType.Base)
                return camera;
            return data.cameraStack.LastOrDefault(c => c && c.isActiveAndEnabled) ?? camera;
        }
    }
}
