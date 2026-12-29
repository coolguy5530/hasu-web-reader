//! Core Position-Based Dynamics particle system (`PbdParticleSystem`) for MagicaCloth 2.

use std::f64::consts::PI;

use super::collider::{ColliderHistory, InertiaShift};
use super::config::ClothComponentConfig;
use super::drape::DrapeWeightsState;
use super::math::{
    Mat4, QUAT_IDENTITY, Quat, VEC3_ZERO, Vec3, mat4_extract_rotation_quat, mat4_position,
    q_angle_to, v3_dist_sq,
};

pub const SIM_HZ: f64 = 50.0;
pub const SIM_DT: f64 = 1.0 / SIM_HZ;
pub const MAX_STEPS_PER_FRAME: usize = 5;
pub const POWER_T: f64 = 90.0 / SIM_HZ;
pub const STABILIZATION_TIME: f64 = 0.1;
pub const TETHER_STRETCH_LIMIT: f64 = 0.03;
pub const DRAPE_RESTORATION: f64 = 0.2;
pub const DRAPE_GRAVITY: f64 = 5.0;
pub const DRAPE_RELIEF: f64 = 0.25;
pub const TETHER_STIFFNESS_WIDTH: f64 = 0.3;
pub const TETHER_VELOCITY_ATTENUATION: f64 = 0.7;
pub const DISTANCE_VELOCITY_ATTENUATION: f64 = 0.3;
pub const DISTANCE_HORIZONTAL_STIFFNESS: f64 = 0.5;
pub const MOTION_VELOCITY_ATTENUATION: f64 = 0.95;
pub const DEPTH_MASS: f64 = 5.0;
pub const FIXED_MASS: f64 = 50.0;
pub const FRICTION_MASS: f64 = 3.0;
pub const FRICTION_DAMPING: f64 = 0.6;
pub const ANGLE_ITERATIONS: usize = 3;
pub const ANGLE_LIMIT_PIVOT: f64 = 0.4;
pub const ANGLE_LIMIT_ATTENUATION: f64 = 0.9;
pub const MAX_PREDICTION_RATIO: f64 = 1.3;

#[inline]
pub fn power_distance() -> f64 {
    if POWER_T > 1.0 {
        return POWER_T.powf(0.5);
    }
    POWER_T
}

#[inline]
pub fn power_damping() -> f64 {
    if POWER_T > 1.0 {
        return POWER_T.powf(0.3);
    }
    POWER_T
}

#[inline]
pub fn power_restoration() -> f64 {
    POWER_T.powf(1.8)
}

#[derive(Debug, Clone, Copy)]
pub struct EdgeConstraint {
    pub a: usize,
    pub b: usize,
    pub rest_len: f64,
    pub stiffness: f64,
    pub is_parent_child: bool,
    pub bend: bool,
}

#[inline]
pub fn map_proxy(map: &[i32], v: i32) -> i32 {
    if v >= 0 && (v as usize) < map.len() {
        return map[v as usize];
    }
    -1
}

pub struct PbdParticleSystem {
    pub count: usize,
    pub cfg: ClothComponentConfig,
    pub host_node_idx: usize,
    pub collider_indices: Vec<usize>,
    pub col_old: Vec<ColliderHistory>,

    pub pos: Vec<f64>,
    pub disp: Vec<f64>,
    pub vel: Vec<f64>,
    pub vel_pos: Vec<f64>,
    pub real_vel: Vec<f64>,
    pub anim_pos: Vec<f64>,
    pub anim_rot: Vec<f64>,
    pub anim_normal: Vec<f64>,
    pub base_prev: Vec<f64>,
    pub base_rot_prev: Vec<f64>,
    pub step_base: Vec<f64>,
    pub step_rot: Vec<f64>,
    pub step_start: Vec<f64>,
    pub friction: Vec<f64>,
    pub static_friction: Vec<f64>,
    pub collision_normal: Vec<f64>,
    pub inv_mass: Vec<f64>,
    pub depth: Vec<f64>,
    pub parent_idx: Vec<i32>,
    pub root_idx: Vec<i32>,
    pub damping_per_particle: Vec<f64>,
    pub radius_per_particle: Vec<f64>,
    pub angle_restore_k: Vec<f64>,
    pub angle_limit_rad: Vec<f64>,
    pub dist_stiff_per_particle: Vec<f64>,
    pub max_dist_per_particle: Vec<f64>,
    pub backstop_dist_per_particle: Vec<f64>,
    pub no_motion: Vec<u8>,
    pub depth_inv_mass: Vec<f64>,
    pub edges: Vec<EdgeConstraint>,
    pub needs_reset: bool,

    // Topology
    pub bend_pairs: Vec<i32>,
    pub bend_rest: Vec<f64>,
    pub bend_sign: Vec<i8>,
    pub from_proxy: bool,
    pub n_start: Vec<usize>,
    pub n_idx: Vec<usize>,
    pub n_rest: Vec<f64>,
    pub n_vertical: Vec<u8>,
    pub topology_built: bool,
    pub order: Vec<usize>,
    pub base_lines: Option<Vec<Vec<usize>>>,

    // Initial local pose & step basic pose
    pub init_local_pos: Option<Vec<f64>>,
    pub init_local_rot: Option<Vec<f64>>,
    pub step_basic: Vec<f64>,
    pub step_basic_rot: Vec<f64>,
    pub basic_is_base: bool,
    pub basic_done: Vec<u8>,
    pub line_scratch: Vec<usize>,

    // Constraint scratch buffers (pre-allocated, zero per-frame allocs)
    pub lim_len: Vec<f64>,
    pub lim_local_pos: Vec<f64>,
    pub lim_local_rot: Vec<f64>,
    pub rot_buf: Vec<f64>,
    pub link_rest: Vec<f64>,
    pub dist_inv_mass: Vec<f64>,
    pub bend_sum: Vec<f64>,
    pub bend_cnt: Vec<i32>,
    pub bend_mass: Vec<f64>,
    pub edge_sum: Vec<f64>,
    pub edge_cnt: Vec<i32>,
    pub edge_fric: Vec<f64>,
    pub edge_normal: Vec<f64>,

    // Clock & inertia state
    pub time: f64,
    pub old_time: f64,
    pub frame_update_time: f64,
    pub frame_old_time: f64,
    pub now_update_time: f64,
    pub velocity_weight: f64,
    pub comp_pos: Vec3,
    pub comp_rot: Quat,
    pub center_old_frame: Vec3,
    pub center_frame: Vec3,
    pub center_rot_old_frame: Quat,
    pub center_rot_frame: Quat,
    pub center_now: Vec3,
    pub center_rot_now: Quat,
    pub init_local_gravity: Vec3,
    pub gravity_frame_set: bool,
    pub collider_shift: InertiaShift,
    pub smooth_vel: Vec3,
    pub first_rot: Option<Vec<f64>>,
    pub init_scale: f64,
    pub step_axis: Vec3,

    // Seated drape
    pub drape_side: Option<Vec<i8>>,
    pub drape: Option<DrapeWeightsState>,
    pub drape_w: Vec<f64>,
    pub draping: bool,
    drape_shared: [f64; 2],
}

impl PbdParticleSystem {
    pub fn new(
        count: usize,
        cfg: ClothComponentConfig,
        host_node_idx: usize,
        collider_indices: Vec<usize>,
    ) -> Self {
        let mut anim_rot = vec![0.0; count * 4];
        for i in 0..count {
            anim_rot[i * 4 + 3] = 1.0;
        }
        let base_rot_prev = anim_rot.clone();
        let step_rot = anim_rot.clone();
        let lim_local_rot = anim_rot.clone();
        let rot_buf = anim_rot.clone();
        let step_basic_rot = anim_rot.clone();
        let col_old = vec![ColliderHistory::default(); collider_indices.len()];

        Self {
            count,
            cfg,
            host_node_idx,
            collider_indices,
            col_old,
            pos: vec![0.0; count * 3],
            disp: vec![0.0; count * 3],
            vel: vec![0.0; count * 3],
            vel_pos: vec![0.0; count * 3],
            real_vel: vec![0.0; count * 3],
            anim_pos: vec![0.0; count * 3],
            anim_rot,
            anim_normal: vec![0.0; count * 3],
            base_prev: vec![0.0; count * 3],
            base_rot_prev,
            step_base: vec![0.0; count * 3],
            step_rot,
            step_start: vec![0.0; count * 3],
            friction: vec![0.0; count],
            static_friction: vec![0.0; count],
            collision_normal: vec![0.0; count * 3],
            inv_mass: vec![0.0; count],
            depth: vec![0.0; count],
            parent_idx: vec![-1; count],
            root_idx: vec![-1; count],
            damping_per_particle: vec![0.0; count],
            radius_per_particle: vec![0.0; count],
            angle_restore_k: vec![0.0; count],
            angle_limit_rad: vec![-1.0; count],
            dist_stiff_per_particle: vec![0.0; count],
            max_dist_per_particle: vec![-1.0; count],
            backstop_dist_per_particle: vec![-1.0; count],
            no_motion: vec![0; count],
            depth_inv_mass: vec![0.0; count],
            edges: Vec::new(),
            needs_reset: true,
            bend_pairs: Vec::new(),
            bend_rest: Vec::new(),
            bend_sign: Vec::new(),
            from_proxy: false,
            n_start: Vec::new(),
            n_idx: Vec::new(),
            n_rest: Vec::new(),
            n_vertical: Vec::new(),
            topology_built: false,
            order: Vec::new(),
            base_lines: None,
            init_local_pos: None,
            init_local_rot: None,
            step_basic: vec![0.0; count * 3],
            step_basic_rot,
            basic_is_base: true,
            basic_done: vec![0; count],
            line_scratch: Vec::new(),
            lim_len: vec![0.0; count],
            lim_local_pos: vec![0.0; count * 3],
            lim_local_rot,
            rot_buf,
            link_rest: Vec::new(),
            dist_inv_mass: vec![0.0; count],
            bend_sum: vec![0.0; count * 3],
            bend_cnt: vec![0; count],
            bend_mass: vec![0.0; count],
            edge_sum: vec![0.0; count * 3],
            edge_cnt: vec![0; count],
            edge_fric: vec![0.0; count],
            edge_normal: vec![0.0; count * 3],
            time: 0.0,
            old_time: 0.0,
            frame_update_time: 0.0,
            frame_old_time: 0.0,
            now_update_time: 0.0,
            velocity_weight: 1.0,
            comp_pos: VEC3_ZERO,
            comp_rot: QUAT_IDENTITY,
            center_old_frame: VEC3_ZERO,
            center_frame: VEC3_ZERO,
            center_rot_old_frame: QUAT_IDENTITY,
            center_rot_frame: QUAT_IDENTITY,
            center_now: VEC3_ZERO,
            center_rot_now: QUAT_IDENTITY,
            init_local_gravity: [0.0, -1.0, 0.0],
            gravity_frame_set: false,
            collider_shift: InertiaShift::default(),
            smooth_vel: VEC3_ZERO,
            first_rot: None,
            init_scale: 1.0,
            step_axis: VEC3_ZERO,
            drape_side: None,
            drape: None,
            drape_w: Vec::new(),
            draping: false,
            drape_shared: [f64::NAN, f64::NAN],
        }
    }

    pub fn enable_drape(&mut self, side: Vec<i8>) {
        self.drape_side = Some(side);
        self.drape = Some(DrapeWeightsState::default());
        self.drape_w = vec![0.0; self.count];
        self.drape_shared = [f64::NAN, f64::NAN];
    }

    #[inline]
    pub fn shown_weight(&self) -> f64 {
        self.cfg.blend_weight.clamp(0.0, 1.0) * self.velocity_weight
    }

    #[inline]
    pub fn stabilization_time(&self) -> f64 {
        self.cfg
            .stabilization_time
            .unwrap_or(STABILIZATION_TIME)
            .max(0.0)
    }

    pub fn share_drape(&mut self) {
        let side = match &self.drape_side {
            Some(s) => s,
            None => return,
        };
        let d = match &self.drape {
            Some(d) => d,
            None => return,
        };
        if d.weight[0] == self.drape_shared[0] && d.weight[1] == self.drape_shared[1] {
            return;
        }
        self.drape_shared = d.weight;
        self.draping = false;
        if self.drape_w.len() != self.count {
            self.drape_w.resize(self.count, 0.0);
        }
        for i in 0..self.count {
            let w = if side[i] < 0 { 0.0 } else { d.of(side[i]) };
            self.drape_w[i] = w;
            if w > 0.0 {
                self.draping = true;
            }
        }
    }

    pub fn bake_per_particle_curves(&mut self) {
        for i in 0..self.count {
            let t = self.depth[i];
            self.damping_per_particle[i] = (self.cfg.damping.eval(t) * 0.2).clamp(0.0, 1.0);
            self.radius_per_particle[i] = self.cfg.radius.eval(t).max(0.0);
            self.dist_stiff_per_particle[i] = self.cfg.distance.stiffness.eval(t).clamp(0.0, 1.0);
            self.angle_restore_k[i] = if self.cfg.angle_restoration.enabled {
                (self.cfg.angle_restoration.stiffness.eval(t) * 0.2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            if self.cfg.angle_limit.enabled {
                let deg = self.cfg.angle_limit.limit_angle.eval(t).clamp(0.0, 179.0);
                self.angle_limit_rad[i] = deg * PI / 180.0;
            }
            if self.cfg.motion.use_max_distance {
                self.max_dist_per_particle[i] = self.cfg.motion.max_distance.eval(t * t).max(0.0);
            }
            if self.cfg.motion.use_backstop {
                self.backstop_dist_per_particle[i] =
                    self.cfg.motion.backstop_distance.eval(t * t).max(0.0);
            }
            let a = 1.0 - t;
            self.depth_inv_mass[i] = if self.inv_mass[i] == 0.0 {
                1.0 / FIXED_MASS
            } else {
                1.0 / (1.0 + a * a * DEPTH_MASS)
            };
        }
    }

    pub fn check_teleport(&mut self, host_mat: &Mat4, scale: f64) -> bool {
        if self.needs_reset {
            return true;
        }
        let p = mat4_position(host_mat);
        let q = mat4_extract_rotation_quat(host_mat);
        let td = if self.cfg.inertia.teleport_distance != 0.0 {
            self.cfg.inertia.teleport_distance
        } else {
            0.5
        };
        let tr = if self.cfg.inertia.teleport_rotation != 0.0 {
            self.cfg.inertia.teleport_rotation
        } else {
            90.0
        };
        let max_d = td * scale;
        let max_a = tr * PI / 180.0;
        if v3_dist_sq(p, self.comp_pos) > max_d * max_d || q_angle_to(q, self.comp_rot) > max_a {
            self.needs_reset = true;
        }
        self.needs_reset
    }

}
