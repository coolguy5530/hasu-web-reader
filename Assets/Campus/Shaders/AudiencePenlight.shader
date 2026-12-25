Shader "HasuCampus/AudiencePenlight"
{
    Properties
    {
        _EmissionTexture ("Emission Texture", 2D) = "white" {}
        _EmissionStrength ("Emission Strength", Float) = 2.0
        _Salt ("Hand Salt", Float) = 3210.0
        _TransitionRate ("Transition Rate", Float) = 1.0
    }

    SubShader
    {
        Tags
        {
            "RenderType" = "Opaque"
            "RenderPipeline" = "UniversalPipeline"
            "Queue" = "Geometry"
        }

        Pass
        {
            Name "UniversalForward"
            Tags { "LightMode" = "UniversalForward" }

            Blend One Zero
            ZWrite On
            Cull Off

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            TEXTURE2D(_EmissionTexture);
            SAMPLER(sampler_EmissionTexture);

            float4 _EmissionTexture_ST;
            float4x4 _PenlightRelativeMatrix;
            float _EmissionStrength;
            float _Salt;
            float _TransitionRate;
            float4 _Colors[128];
            float _Offset[16];
            float _Length[16];
            float _NextOffset[16];
            float _NextLength[16];

            UNITY_INSTANCING_BUFFER_START(Props)
                UNITY_DEFINE_INSTANCED_PROP(float, _SeatIndex)
                UNITY_DEFINE_INSTANCED_PROP(float, _AreaIndex)
            UNITY_INSTANCING_BUFFER_END(Props)

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                nointerpolation float seatIndex : TEXCOORD1;
                nointerpolation float areaIndex : TEXCOORD2;
            };

            // Custom/IndirectUnlit/AudiencePenlight{Left,Right}'s hash: three rounds of
            // * 0x9e3779b9 and a 16-bit xor-shift, mapping a seat index into [0, 1).
            float hash01(uint x)
            {
                uint h = (x ^ 0xa3c59ac3u) * 0x9e3779b9u;
                h = ((h >> 16u) ^ h) * 0x9e3779b9u;
                h = ((h >> 16u) ^ h) * 0x9e3779b9u;
                return frac((float)h * 2.32830644e-10);
            }

            // Round float32 to IEEE-754 half precision (round-to-nearest-even), matching
            // Metal's half() conversion before integer truncation.
            float toHalf(float x)
            {
                uint b = asuint(x);
                b += 0xfffu + ((b >> 13u) & 1u);
                return asfloat(b & ~0x1fffu);
            }

            Varyings vert(Attributes input)
            {
                Varyings output;
                UNITY_SETUP_INSTANCE_ID(input);
                float4 localPos = mul(_PenlightRelativeMatrix, float4(input.positionOS.xyz, 1.0));
                output.positionCS = TransformObjectToHClip(localPos.xyz);
                output.uv = TRANSFORM_TEX(input.uv, _EmissionTexture);
                output.seatIndex = UNITY_ACCESS_INSTANCED_PROP(Props, _SeatIndex);
                output.areaIndex = UNITY_ACCESS_INSTANCED_PROP(Props, _AreaIndex);
                return output;
            }

            float4 frag(Varyings input) : SV_Target
            {
                uint vSeat = (uint)max(0.0, floor(input.seatIndex + 0.5));
                int a = clamp((int)floor(input.areaIndex + 0.5), 0, 15);
                bool useNext = hash01(vSeat) < _TransitionRate;
                int n = (int)floor((useNext ? _NextLength[a] : _Length[a]) + 0.5);
                if (n <= 0)
                    discard;
                uint salt = (uint)max(0.0, floor(_Salt + 0.5));
                int idx = min((int)toHalf(hash01(vSeat + salt) * (float)n), n - 1);
                int baseOff = (int)floor((useNext ? _NextOffset[a] : _Offset[a]) + 0.5);
                float4 col = _Colors[clamp(baseOff + idx, 0, 127)];
                float4 emit = SAMPLE_TEXTURE2D(_EmissionTexture, sampler_EmissionTexture, input.uv);
                return col * emit * _EmissionStrength;
            }
            ENDHLSL
        }
    }
}
