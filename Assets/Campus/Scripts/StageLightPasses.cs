using System;
using System.Reflection;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace HasuCampus
{
    /// <summary>
    /// The passes the game's Fes×LIVE renderer (`FesLiveURPData`, the 5.1.0 APK's resources.assets) adds for the stage's
    /// lights, which URP's own renderer doesn't draw (their shaders' only pass has a LightMode of its own), enqueued on every
    /// game camera while a song with lighting plays (M17b):
    /// - "AvatarStencil": the performers' renderers (layer 21, their UniversalForward / SRPDefaultUnlit passes) write stencil
    ///   1 and nothing else, after the opaques (the game draws them with Custom/StencilOnlyPass; here their own passes with
    ///   the colour writes, depth writes and stencil overridden).
    /// - "StageStencil": the renderers on layer 25 (CoreLayerDefine.IgnoreBeamDecal: the stage's edge and front, the
    ///   speakers, the seats) write stencil 2 (Always, Replace, depth LessEqual), after the opaques, so the pools pass them
    ///   by; here without drawing their colour again.
    /// - "IgnoreAvatarDecal": LightMode BeamDecal (the moving lights' floor pools) where the stencil is 0, so they never land
    ///   on the members, at BeforeRenderingTransparents, reading the scene's depth as `_LowResolutionDepthTex`.
    /// - "AvatarOnlyDecal": LightMode AvatarMaskedRender (the gobos the Effect sub-timelines throw on the members) where the
    ///   stencil is 1, the same way.
    /// - "LowResolutionTransparent": LightMode BeamCylinder (the beam cones) after the transparents.
    /// The game draws the decals and the cones into a lower-resolution target and blends them back; here they're drawn at
    /// full resolution, as hasu-web-reader's dmxRender.ts does (docs/data-not-from-the-dump.md has the row).
    /// </summary>
    public sealed class StageLightPasses : IDisposable
    {
        public const int AvatarLayer = 21; // CoreLayerDefine's avatar layer (ChLight's culling mask)
        public const int IgnoreBeamDecalLayer = 25; // CoreLayerDefine.IgnoreBeamDecal
        static readonly int LowResolutionDepth = Shader.PropertyToID("_LowResolutionDepthTex");
        /// <summary>
        /// URP's copy of the scene's depth (_CameraDepthTexture, an RTHandle the renderer keeps): bound as the decals'
        /// `_LowResolutionDepthTex`. URP 14 keeps it in an internal field and sets the global only inside its own command
        /// buffers, so it's read by reflection; without it the decals draw nothing.
        /// </summary>
        static readonly FieldInfo DepthTexture = typeof(UniversalRenderer).GetField("m_DepthTexture", BindingFlags.NonPublic | BindingFlags.Instance);

        sealed class DrawPass : ScriptableRenderPass
        {
            readonly ShaderTagId[] tags;
            readonly int layers;
            readonly bool transparent, depth;
            RenderStateBlock state;
            readonly ProfilingSampler sampler;

            public DrawPass(string name, RenderPassEvent at, ShaderTagId[] tags, int layers, bool transparent, bool depth, RenderStateBlock state)
            {
                renderPassEvent = at;
                this.tags = tags;
                this.layers = layers;
                this.transparent = transparent;
                this.depth = depth;
                this.state = state;
                sampler = new ProfilingSampler(name);
                if (depth) ConfigureInput(ScriptableRenderPassInput.Depth);
            }

            public override void Execute(ScriptableRenderContext context, ref RenderingData renderingData)
            {
                var cmd = CommandBufferPool.Get();
                using (new ProfilingScope(cmd, sampler))
                {
                    if (depth && renderingData.cameraData.renderer is UniversalRenderer universal &&
                        DepthTexture?.GetValue(universal) is RTHandle scene && scene.rt != null)
                        cmd.SetGlobalTexture(LowResolutionDepth, scene);
                    context.ExecuteCommandBuffer(cmd);
                    cmd.Clear();
                    var sorting = transparent ? SortingCriteria.CommonTransparent : renderingData.cameraData.defaultOpaqueSortFlags;
                    var drawing = CreateDrawingSettings(tags[0], ref renderingData, sorting);
                    for (int i = 1; i < tags.Length; i++) drawing.SetShaderPassName(i, tags[i]);
                    var filtering = new FilteringSettings(transparent ? RenderQueueRange.all : RenderQueueRange.opaque, layers);
                    context.DrawRenderers(renderingData.cullResults, ref drawing, ref filtering, ref state);
                }
                context.ExecuteCommandBuffer(cmd);
                CommandBufferPool.Release(cmd);
            }
        }

        readonly DrawPass stencil, stageStencil, pools, gobos, cones;

        public StageLightPasses()
        {
            var noColor = new RenderStateBlock(RenderStateMask.Blend | RenderStateMask.Depth | RenderStateMask.Stencil)
            {
                blendState = new BlendState { blendState0 = new RenderTargetBlendState((ColorWriteMask)0) },
                depthState = new DepthState(false, CompareFunction.LessEqual),
                stencilState = new StencilState(true, 255, 255, CompareFunction.Always, StencilOp.Replace, StencilOp.Keep, StencilOp.Keep),
                stencilReference = 1,
            };
            stencil = new DrawPass("AvatarStencil", RenderPassEvent.AfterRenderingOpaques,
                new[] { new ShaderTagId("UniversalForward"), new ShaderTagId("SRPDefaultUnlit") }, 1 << AvatarLayer, false, false, noColor);
            var stageMask = noColor;
            stageMask.stencilReference = 2;
            stageStencil = new DrawPass("StageStencil", RenderPassEvent.AfterRenderingOpaques,
                new[] { new ShaderTagId("SRPDefaultUnlit"), new ShaderTagId("UniversalForward"), new ShaderTagId("UniversalForwardOnly") },
                1 << IgnoreBeamDecalLayer, false, false, stageMask);
            RenderStateBlock StencilEqual(int value) => new RenderStateBlock(RenderStateMask.Stencil)
            {
                stencilState = new StencilState(true, 255, 0, CompareFunction.Equal, StencilOp.Keep, StencilOp.Keep, StencilOp.Keep),
                stencilReference = value,
            };
            pools = new DrawPass("IgnoreAvatarDecal", RenderPassEvent.BeforeRenderingTransparents, new[] { new ShaderTagId("BeamDecal") }, ~0, true, true, StencilEqual(0));
            gobos = new DrawPass("AvatarOnlyDecal", RenderPassEvent.BeforeRenderingTransparents, new[] { new ShaderTagId("AvatarMaskedRender") }, ~0, true, true, StencilEqual(1));
            cones = new DrawPass("LowResolutionTransparent", RenderPassEvent.AfterRenderingTransparents, new[] { new ShaderTagId("BeamCylinder") }, ~0, true, false,
                new RenderStateBlock(RenderStateMask.Nothing));
            RenderPipelineManager.beginCameraRendering += Enqueue;
        }

        void Enqueue(ScriptableRenderContext context, Camera cam)
        {
            if (cam.cameraType != CameraType.Game || !(cam.GetUniversalAdditionalCameraData()?.scriptableRenderer is UniversalRenderer renderer)) return;
            renderer.EnqueuePass(stencil);
            renderer.EnqueuePass(stageStencil);
            renderer.EnqueuePass(pools);
            renderer.EnqueuePass(gobos);
            renderer.EnqueuePass(cones);
        }

        public void Dispose() => RenderPipelineManager.beginCameraRendering -= Enqueue;
    }
}
