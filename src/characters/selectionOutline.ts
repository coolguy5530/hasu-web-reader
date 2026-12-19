import * as THREE from "three";

/**
 * The outline round the member the windows act on, while there are others on the stage: as Unity's and Blender's
 * scene views outline the selected object, in the game's accent (#73a1ff). Drawn over the finished frame rather than
 * through a post-processing chain, so the game's own shaders render straight to the canvas as ever: her silhouette is
 * drawn plain white into a mask (scene.overrideMaterial, skinning and morphs included), and a full-screen pass paints
 * the accent where the mask's edge is, just outside her. It shows through anyone in front of her, as Unity's does.
 */
export class SelectionOutline {
  private target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  private white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private black = new THREE.Color(0x000000);
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: {
          mask: { value: this.target.texture },
          texel: { value: new THREE.Vector2(1, 1) },
          radius: { value: 2.5 },
          // the canvas is sRGB and nothing converts this colour: #73a1ff as it is
          color: { value: new THREE.Vector3(0x73 / 255, 0xa1 / 255, 0xff / 255) },
        },
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: `
          uniform sampler2D mask; uniform vec2 texel; uniform float radius; uniform vec3 color;
          varying vec2 vUv;
          void main() {
            float inside = texture2D(mask, vUv).r;
            float near = 0.0;
            for (int i = 0; i < 16; i++) {
              float a = float(i) * 0.39269908;
              vec2 d = vec2(cos(a), sin(a)) * texel;
              near = max(near, texture2D(mask, vUv + d * radius).r);
              near = max(near, texture2D(mask, vUv + d * radius * 0.5).r);
            }
            gl_FragColor = vec4(color, clamp(near - inside, 0.0, 1.0));
          }`,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.quad.frustumCulled = false;
  }

  /**
   * Draw the outline of what's visible in `scene` (the caller hides everything but her) over what's on the canvas.
   * `px`: its width in CSS px.
   */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, px = 2.5) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
    const background = scene.background;
    const override = scene.overrideMaterial;
    const before = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const clear = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    try {
      scene.background = this.black;
      scene.overrideMaterial = this.white;
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(this.black, 1);
      renderer.clear();
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      scene.overrideMaterial = override;
      renderer.setRenderTarget(before);
      renderer.setClearColor(clear, clearAlpha);
    }
    const u = this.quad.material.uniforms;
    u.texel.value.set(1 / size.x, 1 / size.y);
    u.radius.value = px * renderer.getPixelRatio();
    renderer.autoClear = false;
    try {
      renderer.render(this.quad, this.flat);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  dispose() {
    this.target.dispose();
    this.white.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
