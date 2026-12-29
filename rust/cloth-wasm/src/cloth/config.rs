//! Flat binary init payload decoder for MagicaCloth 2 WASM instances (zero serde overhead).

#[derive(Debug, Clone, Default)]
pub struct CurveParam {
    pub v: f64,
    pub c: Vec<f64>,
}

impl CurveParam {
    pub fn eval(&self, t: f64) -> f64 {
        if self.c.is_empty() {
            return self.v;
        }
        if self.c.len() == 1 {
            return self.v * self.c[0];
        }
        let u = t.clamp(0.0, 1.0) * (self.c.len() - 1) as f64;
        let i = (u.floor() as usize).min(self.c.len() - 2);
        let f = u - i as f64;
        self.v * (self.c[i] + (self.c[i + 1] - self.c[i]) * f)
    }
}

/// Range `[off, off + len)` inside the flat `f32` or `i32` binary init buffer.
#[derive(Debug, Clone, Copy, Default)]
pub struct SliceRef {
    pub off: usize,
    pub len: usize,
}

impl SliceRef {
    pub fn read_f32<'a>(&self, buf: &'a [f32]) -> &'a [f32] {
        if self.len == 0 || self.off >= buf.len() {
            return &[];
        }
        let end = self.off.saturating_add(self.len).min(buf.len());
        &buf[self.off..end]
    }

    pub fn read_i32<'a>(&self, buf: &'a [i32]) -> &'a [i32] {
        if self.len == 0 || self.off >= buf.len() {
            return &[];
        }
        let end = self.off.saturating_add(self.len).min(buf.len());
        &buf[self.off..end]
    }
}

#[derive(Debug, Clone)]
pub struct ColliderInit {
    pub node_idx: usize,
    /// 0 = sphere, 1 = capsule, 2 = plane
    pub kind: u8,
    pub enabled: bool,
    pub center: [f64; 3],
    pub size: [f64; 3],
    pub direction: u8,
    pub reverse_direction: bool,
    pub radius_separation: bool,
    pub aligned_on_center: bool,
    pub is_leg: bool,
}

#[derive(Debug, Clone)]
pub struct InertiaConfig {
    pub world: f64,
    pub local: f64,
    pub depth: f64,
    pub centrifugal: f64,
    pub move_limit: Option<f64>,
    pub rot_limit: Option<f64>,
    pub particle_limit: Option<f64>,
    pub teleport_mode: i32,
    pub teleport_distance: f64,
    pub teleport_rotation: f64,
    pub smoothing: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct DistanceConfig {
    pub stiffness: CurveParam,
}

#[derive(Debug, Clone)]
pub struct TetherConfig {
    pub compression: f64,
}

#[derive(Debug, Clone)]
pub struct BendingConfig {
    pub stiffness: f64,
}

#[derive(Debug, Clone)]
pub struct AngleRestorationConfig {
    pub enabled: bool,
    pub stiffness: CurveParam,
    pub velocity_attenuation: f64,
    pub gravity_falloff: f64,
}

#[derive(Debug, Clone)]
pub struct AngleLimitConfig {
    pub enabled: bool,
    pub limit_angle: CurveParam,
    pub stiffness: f64,
}

#[derive(Debug, Clone)]
pub struct MotionConfig {
    pub use_max_distance: bool,
    pub max_distance: CurveParam,
    pub use_backstop: bool,
    pub backstop_radius: f64,
    pub backstop_distance: CurveParam,
    pub stiffness: f64,
}

#[derive(Debug, Clone, Default)]
pub struct SpringConfig {
    pub enabled: bool,
    pub power: f64,
    pub limit_distance: f64,
    pub normal_limit_ratio: f64,
}

#[derive(Debug, Clone)]
pub struct CollisionConfig {
    pub mode: i32,
    pub friction: f64,
}

#[derive(Debug, Clone)]
pub struct ClothComponentConfig {
    pub connection_mode: i32,
    pub rotational_interpolation: f64,
    pub root_rotation: f64,
    pub animation_pose_ratio: f64,
    pub blend_weight: f64,
    pub gravity: f64,
    pub gravity_direction: [f64; 3],
    pub gravity_falloff: f64,
    pub damping: CurveParam,
    pub radius: CurveParam,
    pub inertia: InertiaConfig,
    pub normal_axis: Option<i32>,
    pub stabilization_time: Option<f64>,
    pub distance: DistanceConfig,
    pub tether: TetherConfig,
    pub bending: BendingConfig,
    pub angle_restoration: AngleRestorationConfig,
    pub angle_limit: AngleLimitConfig,
    pub motion: MotionConfig,
    pub spring: SpringConfig,
    pub collision: CollisionConfig,
    pub normal_alignment_mode: u8,
}

#[derive(Debug, Clone)]
pub struct SelectionInit {
    pub max_connection_distance: f64,
    pub positions: SliceRef,
    pub attributes: SliceRef,
}

#[derive(Debug, Clone)]
pub struct ProxyInit {
    pub pos: SliceRef,
    pub attr: SliceRef,
    pub parent: SliceRef,
    pub depth: SliceRef,
    pub root: SliceRef,
    pub tri: SliceRef,
    pub edges: SliceRef,
    pub base_line_start: SliceRef,
    pub base_line_count: SliceRef,
    pub base_line_data: SliceRef,
    pub dist_index: SliceRef,
    pub dist_data: SliceRef,
    pub dist_val: SliceRef,
    pub bend_pairs: SliceRef,
    pub bend_rest: SliceRef,
    pub bend_sign: SliceRef,
    pub v2t: SliceRef,
    pub nadj: SliceRef,
    pub uv: SliceRef,
    pub vtri_index: SliceRef,
    pub vtri_data: SliceRef,
    pub nor: SliceRef,
}

#[derive(Debug, Clone)]
pub struct BoneEntryInit {
    pub node_idx: usize,
    pub parent_node_idx: i32,
    pub bone_parent: i32,
    pub chain_id: usize,
    pub chain_depth: usize,
    pub rest_local_pos: [f64; 3],
    pub rest_local_q: [f64; 4],
    pub parent_driven_by_earlier: bool,
}

#[derive(Debug, Clone)]
pub struct BoneClothInit {
    pub cfg: ClothComponentConfig,
    pub host_node_idx: usize,
    pub body_scale_ratio: f64,
    pub collider_indices: Vec<usize>,
    pub chain_count: usize,
    pub entries: Vec<BoneEntryInit>,
    pub skin_bone_node_indices: Vec<usize>,
    pub align_node_idx: i32,
    pub selection: Option<SelectionInit>,
    pub proxy: Option<ProxyInit>,
}

#[derive(Debug, Clone)]
pub struct MeshTargetInit {
    pub mesh_node_idx: usize,
    pub vertex_count: usize,
    pub skeleton_bone_node_indices: Vec<usize>,
    pub bone_inv_bind_mats: SliceRef,
    pub rest_pos: SliceRef,
    pub rest_norm: SliceRef,
    pub skin_indices: SliceRef,
    pub skin_weights: SliceRef,
}

#[derive(Debug, Clone)]
pub struct MeshClothInit {
    pub cfg: ClothComponentConfig,
    pub host_node_idx: usize,
    pub body_scale_ratio: f64,
    pub collider_indices: Vec<usize>,
    pub skin_bone_node_indices: Vec<usize>,
    pub align_node_idx: i32,
    pub selection: Option<SelectionInit>,
    pub proxy: Option<ProxyInit>,
    pub targets: Vec<MeshTargetInit>,
}

#[derive(Debug, Clone)]
pub struct DrapeInit {
    pub hips_node_idx: usize,
    pub neck_node_idx: usize,
    pub left_up_idx: usize,
    pub left_knee_idx: usize,
    pub right_up_idx: usize,
    pub right_knee_idx: usize,
}

#[derive(Debug, Clone)]
pub struct ClothCreatePayload {
    pub node_count: usize,
    pub model_node_idx: usize,
    pub init_node_mats: SliceRef,
    pub colliders: Vec<ColliderInit>,
    pub bone_cloths: Vec<BoneClothInit>,
    pub mesh_cloths: Vec<MeshClothInit>,
    pub drape: Option<DrapeInit>,
}

