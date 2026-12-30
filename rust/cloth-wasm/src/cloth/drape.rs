//! Seated drape (`ThighLift`, `DrapeWeights`, `setUpMagicaDrape`) for character-viewer skirts.

use super::collider::PbdCollider;
use super::config::DrapeInit;
use super::math::{
    Vec3, js_sign, mat4_decompose, mat4_from_f32_slice, mat4_position, q_inv, q_rotate, v3_dot,
    v3_normalize, v3_sub,
};
use super::solver::PbdParticleSystem;

const DRAPE_ON_DEG: f64 = 75.0;
const DRAPE_OFF_DEG: f64 = 60.0;
const DRAPE_RATE: f64 = 2.5;
const DRAPE_HEM: f64 = 0.1;
const RAD_TO_DEG: f64 = 180.0 / std::f64::consts::PI;

/// Which thigh lifts a piece of cloth at `x` in the model frame: 0 left, 1 right, 2 either.
pub fn thigh_side(x: f64, up_x: [f64; 2]) -> i8 {
    let mid = (up_x[0] + up_x[1]) * 0.5;
    let half = (up_x[0] - up_x[1]).abs() * 0.5;
    let off = x - mid;
    if off.abs() < 0.25 * half {
        return 2;
    }
    if js_sign(off) == js_sign(up_x[0] - up_x[1]) {
        return 0;
    }
    1
}

#[derive(Debug, Clone)]
pub struct ThighLiftState {
    pub model_node_idx: usize,
    pub legs: [(usize, usize); 2],
    pub rest: [Vec3; 2],
    pub target: [f64; 2],
}

impl ThighLiftState {
    pub fn new(model_node_idx: usize, init: &DrapeInit, node_mats: &[f32]) -> Self {
        let legs = [
            (init.left_up_idx, init.left_knee_idx),
            (init.right_up_idx, init.right_knee_idx),
        ];
        let model_mat = mat4_from_f32_slice(&node_mats[model_node_idx * 16..model_node_idx * 16 + 16]);
        let (_, q, _) = mat4_decompose(&model_mat);
        let inv = q_inv(q);
        let r0 = thigh_dir(legs[0], inv, node_mats);
        let r1 = thigh_dir(legs[1], inv, node_mats);
        Self {
            model_node_idx,
            legs,
            rest: [r0, r1],
            target: [0.0, 0.0],
        }
    }

    pub fn aim(&mut self, node_mats: &[f32]) {
        let off = self.model_node_idx * 16;
        let model_mat = mat4_from_f32_slice(&node_mats[off..off + 16]);
        let (_, q, _) = mat4_decompose(&model_mat);
        let inv = q_inv(q);
        for i in 0..2 {
            let dir = thigh_dir(self.legs[i], inv, node_mats);
            let deg = RAD_TO_DEG * v3_dot(dir, self.rest[i]).clamp(-1.0, 1.0).acos();
            if deg >= DRAPE_ON_DEG {
                self.target[i] = 1.0;
            } else if deg <= DRAPE_OFF_DEG {
                self.target[i] = 0.0;
            }
        }
    }
}

fn thigh_dir(leg: (usize, usize), model_inv_q: [f64; 4], node_mats: &[f32]) -> Vec3 {
    let up_off = leg.0 * 16;
    let kn_off = leg.1 * 16;
    let up_m = mat4_from_f32_slice(&node_mats[up_off..up_off + 16]);
    let kn_m = mat4_from_f32_slice(&node_mats[kn_off..kn_off + 16]);
    let delta = v3_sub(mat4_position(&kn_m), mat4_position(&up_m));
    v3_normalize(q_rotate(model_inv_q, delta))
}

#[derive(Debug, Clone, Default)]
pub struct DrapeWeightsState {
    pub weight: [f64; 2],
}

impl DrapeWeightsState {
    pub fn snap(&mut self, targets: [f64; 2]) {
        self.weight = targets;
    }

    pub fn ease(&mut self, dt: f64, targets: [f64; 2]) {
        let step = DRAPE_RATE * dt;
        for i in 0..2 {
            let t = targets[i];
            if t > self.weight[i] {
                self.weight[i] = t.min(self.weight[i] + step);
            } else {
                self.weight[i] = t.max(self.weight[i] - step);
            }
        }
    }

    pub fn of(&self, side: i8) -> f64 {
        if side == 2 {
            return self.weight[0].max(self.weight[1]);
        }
        if side == 0 {
            return self.weight[0];
        }
        if side == 1 {
            return self.weight[1];
        }
        0.0
    }
}

/// Identifies skirt particles that drape over a raised thigh (`setUpMagicaDrape`).
pub fn set_up_magica_drape(
    model_node_idx: usize,
    init: &DrapeInit,
    node_mats: &[f32],
    all_colliders: &[PbdCollider],
    sys: &mut PbdParticleSystem,
) -> bool {
    let has_leg_collider = sys
        .collider_indices
        .iter()
        .any(|&idx| idx < all_colliders.len() && all_colliders[idx].is_leg);
    if !has_leg_collider {
        return false;
    }

    let m_off = model_node_idx * 16;
    let model_mat = mat4_from_f32_slice(&node_mats[m_off..m_off + 16]);
    let (model_pos, model_q, _) = mat4_decompose(&model_mat);
    let model_inv = q_inv(model_q);

    let in_model = |v: Vec3| -> Vec3 { q_rotate(model_inv, v3_sub(v, model_pos)) };
    let at_node = |idx: usize| -> Vec3 {
        let o = idx * 16;
        let m = mat4_from_f32_slice(&node_mats[o..o + 16]);
        in_model(mat4_position(&m))
    };
    let at_particle = |i: usize| -> Vec3 {
        in_model([sys.anim_pos[i * 3], sys.anim_pos[i * 3 + 1], sys.anim_pos[i * 3 + 2]])
    };

    let knee_y = (at_node(init.left_knee_idx)[1] + at_node(init.right_knee_idx)[1]) * 0.5;
    let neck_y = at_node(init.neck_node_idx)[1];
    let hips_at = at_node(init.hips_node_idx);

    let mut fixed_above = false;
    let mut fixed_below_neck = false;
    let mut drop_sum = 0.0;
    let mut moving = 0usize;
    let mut hem = f64::INFINITY;

    for i in 0..sys.count {
        let p = at_particle(i);
        if sys.inv_mass[i] == 0.0 {
            if p[1] > knee_y {
                fixed_above = true;
            }
            if p[1] < neck_y {
                fixed_below_neck = true;
            }
            continue;
        }
        if p[2] > hips_at[2] && p[1] < hem {
            hem = p[1];
        }
        let r = sys.root_idx[i];
        if r < 0 {
            continue;
        }
        drop_sum += at_particle(r as usize)[1] - p[1];
        moving += 1;
    }

    if !fixed_above || !fixed_below_neck || moving == 0 || drop_sum <= 0.0 {
        return false;
    }
    if hips_at[1] - hem < DRAPE_HEM * (hips_at[1] - knee_y) {
        return false;
    }

    let lap_top = hips_at[1] + (hips_at[1] - knee_y) * 0.5;
    let up_x = [at_node(init.left_up_idx)[0], at_node(init.right_up_idx)[0]];
    let mid_x = (up_x[0] + up_x[1]) * 0.5;
    let half_hips = (up_x[0] - up_x[1]).abs() * 0.5;

    let mut side = vec![-1_i8; sys.count];
    let mut any = false;
    let mut on_left = false;
    let mut on_right = false;

    for i in 0..sys.count {
        if sys.inv_mass[i] == 0.0 {
            continue;
        }
        let p = at_particle(i);
        let off = p[0] - mid_x;
        if off > 0.5 * half_hips {
            on_left = true;
        }
        if off < -0.5 * half_hips {
            on_right = true;
        }
        if p[2] <= hips_at[2] || p[1] <= knee_y || p[1] >= lap_top {
            continue;
        }
        side[i] = thigh_side(p[0], up_x);
        any = true;
    }

    if !any || !on_left || !on_right {
        return false;
    }
    sys.enable_drape(side);
    true
}
