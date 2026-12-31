//! Initial pose, center-of-mass tracking, reset, rigid shift, and follow-rigidly.

use super::collider::PbdCollider;
use super::math::{
    Mat4, Quat, VEC3_ZERO, Vec3, mat4_decompose, q_inv, q_mul, q_normalize, q_rotate, v3_add,
    v3_len_sq, v3_normalize, v3_scale, v3_sub,
};
use super::solver::PbdParticleSystem;

impl PbdParticleSystem {
    pub fn set_initial_pose(&mut self, host_mat: &Mat4, build_scale: f64) {
        self.init_scale = build_scale;
        self.first_rot = Some(self.anim_rot.clone());
        let mut lp = vec![0.0_f64; self.count * 3];
        let mut lr = vec![0.0_f64; self.count * 4];
        let s0 = if build_scale != 0.0 { build_scale } else { 1.0 };
        for i in 0..self.count {
            let p = self.parent_idx[i];
            let o = i * 3;
            let q = i * 4;
            if p < 0 {
                lr[q + 3] = 1.0;
                continue;
            }
            let pu = p as usize;
            let pq = pu * 4;
            let po = pu * 3;
            let qa = q_inv([
                self.anim_rot[pq],
                self.anim_rot[pq + 1],
                self.anim_rot[pq + 2],
                self.anim_rot[pq + 3],
            ]);
            let delta = [
                self.anim_pos[o] - self.anim_pos[po],
                self.anim_pos[o + 1] - self.anim_pos[po + 1],
                self.anim_pos[o + 2] - self.anim_pos[po + 2],
            ];
            let local_p = v3_scale(q_rotate(qa, delta), 1.0 / s0);
            lp[o] = local_p[0];
            lp[o + 1] = local_p[1];
            lp[o + 2] = local_p[2];
            let qb = q_mul(
                qa,
                [
                    self.anim_rot[q],
                    self.anim_rot[q + 1],
                    self.anim_rot[q + 2],
                    self.anim_rot[q + 3],
                ],
            );
            lr[q] = qb[0];
            lr[q + 1] = qb[1];
            lr[q + 2] = qb[2];
            lr[q + 3] = qb[3];
        }
        self.init_local_pos = Some(lp);
        self.init_local_rot = Some(lr);
        self.set_gravity_reference(host_mat);
    }

    fn set_gravity_reference(&mut self, host_mat: &Mat4) {
        let mut g = self.cfg.gravity_direction;
        if v3_len_sq(g) < 1e-8 {
            g = [0.0, -1.0, 0.0];
        } else {
            g = v3_normalize(g);
        }
        let has_fixed = self.inv_mass.iter().any(|&w| w == 0.0);
        if has_fixed {
            let (_, host_q, _) = mat4_decompose(host_mat);
            g = q_rotate(host_q, g);
        }
        self.init_local_gravity = g;
        self.gravity_frame_set = true;
    }

    pub(super) fn compute_center(&mut self, host_mat: &Mat4) -> (Vec3, Quat) {
        if self.first_rot.is_none() {
            self.first_rot = Some(self.anim_rot.clone());
        }
        let r0 = self.first_rot.as_ref().unwrap();
        let r = &self.anim_rot;
        let mut n = 0usize;
        let mut out_pos = VEC3_ZERO;
        let mut qx = 0.0;
        let mut qy = 0.0;
        let mut qz = 0.0;
        let mut qw = 0.0;
        for i in 0..self.count {
            if self.inv_mass[i] != 0.0 {
                continue;
            }
            out_pos[0] += self.anim_pos[i * 3];
            out_pos[1] += self.anim_pos[i * 3 + 1];
            out_pos[2] += self.anim_pos[i * 3 + 2];
            let q = i * 4;
            let cur = [r[q], r[q + 1], r[q + 2], r[q + 3]];
            let init_inv = q_inv([r0[q], r0[q + 1], r0[q + 2], r0[q + 3]]);
            let turn = q_mul(cur, init_inv);
            let sgn = if n == 0 || qx * turn[0] + qy * turn[1] + qz * turn[2] + qw * turn[3] >= 0.0 {
                1.0
            } else {
                -1.0
            };
            qx += turn[0] * sgn;
            qy += turn[1] * sgn;
            qz += turn[2] * sgn;
            qw += turn[3] * sgn;
            n += 1;
        }
        if n > 0 {
            let inv_n = 1.0 / n as f64;
            (v3_scale(out_pos, inv_n), q_normalize([qx, qy, qz, qw]))
        } else {
            let (p, q, _) = mat4_decompose(host_mat);
            (p, q)
        }
    }

    pub(super) fn reset_to_anim(&mut self, host_mat: &Mat4, drape_targets: Option<[f64; 2]>) {
        self.pos.copy_from_slice(&self.anim_pos);
        self.disp.copy_from_slice(&self.anim_pos);
        self.base_prev.copy_from_slice(&self.anim_pos);
        self.base_rot_prev.copy_from_slice(&self.anim_rot);
        self.vel.fill(0.0);
        self.real_vel.fill(0.0);
        self.friction.fill(0.0);
        self.static_friction.fill(0.0);
        self.collision_normal.fill(0.0);
        let (cp, cr, _) = mat4_decompose(host_mat);
        self.comp_pos = cp;
        self.comp_rot = cr;
        let (cf, crf) = self.compute_center(host_mat);
        self.center_frame = cf;
        self.center_rot_frame = crf;
        self.center_old_frame = cf;
        self.center_rot_old_frame = crf;
        if !self.gravity_frame_set {
            self.set_gravity_reference(host_mat);
        }
        self.center_now = cf;
        self.center_rot_now = crf;
        self.time = 0.0;
        self.old_time = 0.0;
        self.frame_update_time = 0.0;
        self.frame_old_time = 0.0;
        self.now_update_time = 0.0;
        self.velocity_weight = if self.stabilization_time() > 0.0 {
            0.0
        } else {
            1.0
        };
        self.smooth_vel = VEC3_ZERO;
        if let (Some(d), Some(targets)) = (self.drape.as_mut(), drape_targets) {
            d.snap(targets);
        }
        self.share_drape();
        self.needs_reset = false;
    }

    pub(super) fn shift_all(&mut self, about: Vec3, shift_vec: Vec3, shift_rot: Quat) {
        let shift_pos_slice = |a: &mut [f64]| {
            let mut o = 0usize;
            while o + 2 < a.len() {
                let v = q_rotate(shift_rot, [a[o] - about[0], a[o + 1] - about[1], a[o + 2] - about[2]]);
                a[o] = about[0] + v[0] + shift_vec[0];
                a[o + 1] = about[1] + v[1] + shift_vec[1];
                a[o + 2] = about[2] + v[2] + shift_vec[2];
                o += 3;
            }
        };
        let rot_vec_slice = |a: &mut [f64]| {
            let mut o = 0usize;
            while o + 2 < a.len() {
                let v = q_rotate(shift_rot, [a[o], a[o + 1], a[o + 2]]);
                a[o] = v[0];
                a[o + 1] = v[1];
                a[o + 2] = v[2];
                o += 3;
            }
        };
        shift_pos_slice(&mut self.pos);
        shift_pos_slice(&mut self.base_prev);
        shift_pos_slice(&mut self.disp);
        rot_vec_slice(&mut self.vel);
        rot_vec_slice(&mut self.real_vel);
        let mut o = 0usize;
        while o + 3 < self.base_rot_prev.len() {
            let q = q_mul(
                shift_rot,
                [
                    self.base_rot_prev[o],
                    self.base_rot_prev[o + 1],
                    self.base_rot_prev[o + 2],
                    self.base_rot_prev[o + 3],
                ],
            );
            self.base_rot_prev[o] = q[0];
            self.base_rot_prev[o + 1] = q[1];
            self.base_rot_prev[o + 2] = q[2];
            self.base_rot_prev[o + 3] = q[3];
            o += 4;
        }
        self.center_old_frame = v3_add(
            v3_add(q_rotate(shift_rot, v3_sub(self.center_old_frame, about)), about),
            shift_vec,
        );
        self.center_rot_old_frame = q_mul(shift_rot, self.center_rot_old_frame);
        self.center_now = v3_add(
            v3_add(q_rotate(shift_rot, v3_sub(self.center_now, about)), about),
            shift_vec,
        );
        self.center_rot_now = q_mul(shift_rot, self.center_rot_now);
        for h in &mut self.col_old {
            h.a = v3_add(v3_add(q_rotate(shift_rot, v3_sub(h.a, about)), about), shift_vec);
            h.b = v3_add(v3_add(q_rotate(shift_rot, v3_sub(h.b, about)), about), shift_vec);
            h.q = q_mul(shift_rot, h.q);
        }
    }

    /// Moves the cloth by a rigid motion of the world (`rot`, a turn about the vertical, then `vec`): its body was put
    /// down somewhere else with nothing else changed, and it goes on as it was (cloth.ts PbdParticleSystem.rebase).
    pub fn rebase(&mut self, rot: Quat, vec: Vec3) {
        self.shift_all(VEC3_ZERO, vec, rot);
        self.comp_pos = v3_add(q_rotate(rot, self.comp_pos), vec);
        self.comp_rot = q_mul(rot, self.comp_rot);
        self.center_frame = v3_add(q_rotate(rot, self.center_frame), vec);
        self.center_rot_frame = q_mul(rot, self.center_rot_frame);
        self.smooth_vel = q_rotate(rot, self.smooth_vel);
    }

    pub(super) fn follow_rigidly(&mut self, host_mat: &Mat4, all_colliders: &[PbdCollider]) {
        let (cf, crf) = self.compute_center(host_mat);
        self.center_frame = cf;
        self.center_rot_frame = crf;
        let about = self.center_old_frame;
        let vec = v3_sub(cf, about);
        let rot = q_mul(crf, q_inv(self.center_rot_old_frame));
        if v3_len_sq(vec) > 1e-14 || rot[3].abs() < 1.0 - 1e-9 {
            self.shift_all(about, vec, rot);
        }
        for i in 0..self.count {
            if self.inv_mass[i] != 0.0 {
                continue;
            }
            let o = i * 3;
            for k in 0..3 {
                self.pos[o + k] = self.anim_pos[o + k];
                self.disp[o + k] = self.anim_pos[o + k];
            }
        }
        self.base_prev.copy_from_slice(&self.anim_pos);
        self.base_rot_prev.copy_from_slice(&self.anim_rot);
        let (cp, cr, _) = mat4_decompose(host_mat);
        self.comp_pos = cp;
        self.comp_rot = cr;
        self.center_old_frame = cf;
        self.center_rot_old_frame = crf;
        self.center_now = cf;
        self.center_rot_now = crf;
        for (k, &ci) in self.collider_indices.iter().enumerate() {
            all_colliders[ci].copy_world_to(&mut self.col_old[k]);
        }
        self.frame_update_time = self.time;
    }

}
