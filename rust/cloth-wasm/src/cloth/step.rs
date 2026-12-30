//! Frame advance, 50 Hz fixed substepping, friction, centrifugal force, and display prediction.

use std::f64::consts::PI;

use super::collider::{ExternalCapsule, InertiaShift, PbdCollider};
use super::math::{
    Mat4, QUAT_IDENTITY, VEC3_ZERO, mat4_decompose, q_angle_to, q_inv, q_mul, q_rotate, q_slerp,
    v3_add, v3_cross, v3_dist, v3_dot, v3_len, v3_len_sq, v3_lerp, v3_normalize, v3_scale, v3_sub,
};
use super::solver::{
    DRAPE_GRAVITY, FRICTION_DAMPING, MAX_PREDICTION_RATIO, MAX_STEPS_PER_FRAME,
    PbdParticleSystem, SIM_DT, power_damping,
};

impl PbdParticleSystem {
    pub fn frame(
        &mut self,
        frame_dt: f64,
        scale: f64,
        host_mat: &Mat4,
        all_colliders: &mut [PbdCollider],
        external: &[ExternalCapsule],
        drape_targets: Option<[f64; 2]>,
    ) {
        if !self.topology_built || (!self.from_proxy && self.order.is_empty() && self.count > 0) {
            self.build_topology();
        }
        let was_reset = self.needs_reset;
        if self.needs_reset {
            self.reset_to_anim(host_mat, drape_targets);
        }
        self.collider_shift.active = false;
        for (k, &ci) in self.collider_indices.iter().enumerate() {
            let c = &all_colliders[ci];
            if was_reset || c.jumped {
                c.copy_world_to(&mut self.col_old[k]);
            }
        }
        if frame_dt <= 0.0 {
            if !was_reset {
                self.follow_rigidly(host_mat, all_colliders);
            }
            return;
        }

        let mut time = self.time + frame_dt;
        let raw_due = ((time - self.now_update_time) / SIM_DT + 1e-6).floor();
        let due = if raw_due > 0.0 { raw_due as usize } else { 0 };
        let steps = due.min(MAX_STEPS_PER_FRAME);
        if due > steps {
            time -= (due - steps) as f64 * SIM_DT;
        }
        if steps > 0 {
            self.frame_old_time = self.frame_update_time;
            self.frame_update_time = time;
        }
        self.old_time = self.time;
        self.time = time;

        // World inertia
        let (new_comp_pos, new_comp_rot, _) = mat4_decompose(host_mat);
        let old_comp_pos = self.comp_pos;
        let mut smooth_delta = VEC3_ZERO;
        let mut smoothed_old = old_comp_pos;
        let smoothing = self.cfg.inertia.smoothing.unwrap_or(0.0).clamp(0.0, 1.0);
        if smoothing > 1e-6 {
            if steps > 0 {
                let mut fv = v3_scale(v3_sub(new_comp_pos, old_comp_pos), 1.0 / frame_dt);
                let lim = self.cfg.inertia.move_limit.unwrap_or(-1.0) * scale;
                let fv_len = v3_len(fv);
                if lim >= 0.0 && fv_len > lim && fv_len > 0.0 {
                    fv = v3_scale(fv, lim / fv_len);
                }
                let avg = ((1.0 - smoothing).powi(3) * 0.99 + 0.01).clamp(0.0, 1.0);
                self.smooth_vel = v3_lerp(self.smooth_vel, fv, avg);
            }
            smoothed_old = v3_add(new_comp_pos, v3_scale(self.smooth_vel, -frame_dt));
            smooth_delta = v3_sub(smoothed_old, old_comp_pos);
        }

        let mut shift_vec = v3_sub(new_comp_pos, smoothed_old);
        let mut shift_rot = q_mul(new_comp_rot, q_inv(self.comp_rot));
        let mut move_ratio = 1.0 - self.cfg.inertia.world.clamp(0.0, 1.0);
        let mut rot_ratio = move_ratio;
        let mut work_pos = v3_lerp(smoothed_old, new_comp_pos, move_ratio);
        let mut work_rot = q_slerp(self.comp_rot, new_comp_rot, rot_ratio);
        let move_limit = self.cfg.inertia.move_limit.unwrap_or(-1.0);
        let rot_limit = self.cfg.inertia.rot_limit.unwrap_or(-1.0);
        let speed = v3_dist(work_pos, new_comp_pos) / frame_dt;
        if move_limit >= 0.0 && speed > move_limit * scale {
            let r = (speed - move_limit * scale) / speed;
            move_ratio += (1.0 - move_ratio) * r;
            work_pos = v3_lerp(work_pos, new_comp_pos, r);
        }
        let rot_speed = q_angle_to(work_rot, new_comp_rot) * 180.0 / PI / frame_dt;
        if rot_limit >= 0.0 && rot_speed > rot_limit {
            let r = (rot_speed - rot_limit) / rot_speed;
            rot_ratio += (1.0 - rot_ratio) * r;
            work_rot = q_slerp(work_rot, new_comp_rot, r);
        }
        let _ = (work_pos, work_rot);
        if self.velocity_weight < 1.0 {
            let r = 1.0 - self.velocity_weight;
            move_ratio += (1.0 - move_ratio) * r;
            rot_ratio += (1.0 - rot_ratio) * r;
        }
        if move_ratio > 1e-6 || rot_ratio > 1e-6 || smoothing > 1e-6 {
            shift_vec = v3_add(v3_scale(shift_vec, move_ratio), smooth_delta);
            shift_rot = q_slerp(shift_rot, QUAT_IDENTITY, 1.0 - rot_ratio);
            self.shift_all(old_comp_pos, shift_vec, shift_rot);
            self.collider_shift = InertiaShift {
                active: true,
                about: old_comp_pos,
                vec: shift_vec,
                rot: shift_rot,
            };
        }
        self.comp_pos = new_comp_pos;
        self.comp_rot = new_comp_rot;

        let (cf, crf) = self.compute_center(host_mat);
        self.center_frame = cf;
        self.center_rot_frame = crf;

        for _ in 0..steps {
            self.step(scale, all_colliders, external, drape_targets);
        }

        self.predict_display();
        if steps > 0 {
            self.base_prev.copy_from_slice(&self.anim_pos);
            self.base_rot_prev.copy_from_slice(&self.anim_rot);
            self.center_old_frame = self.center_frame;
            self.center_rot_old_frame = self.center_rot_frame;
            for (k, &ci) in self.collider_indices.iter().enumerate() {
                all_colliders[ci].copy_world_to(&mut self.col_old[k]);
            }
        }
    }

    fn step(
        &mut self,
        scale: f64,
        all_colliders: &mut [PbdCollider],
        external: &[ExternalCapsule],
        drape_targets: Option<[f64; 2]>,
    ) {
        let dt = SIM_DT;
        self.now_update_time += dt;
        if let (Some(d), Some(targets)) = (self.drape.as_mut(), drape_targets) {
            d.ease(dt, targets);
        }
        self.share_drape();

        let span = self.time - self.frame_old_time;
        let fi = if span > 0.0 {
            ((self.now_update_time - self.frame_old_time) / span).clamp(0.0, 1.0)
        } else {
            1.0
        };
        let fi_prev = if span > 0.0 {
            ((self.now_update_time - dt - self.frame_old_time) / span).clamp(0.0, 1.0)
        } else {
            1.0
        };
        let shift = self.collider_shift;
        for (k, &ci) in self.collider_indices.iter().enumerate() {
            all_colliders[ci].set_step(fi_prev, fi, Some(&self.col_old[k]), Some(&shift));
        }

        // Center interpolation & local inertia
        let c_old = self.center_now;
        let c_old_rot = self.center_rot_now;
        self.center_now = v3_lerp(self.center_old_frame, self.center_frame, fi);
        self.center_rot_now = q_slerp(self.center_rot_old_frame, self.center_rot_frame, fi);
        let step_vec = v3_sub(self.center_now, c_old);
        let step_rot_q = q_mul(self.center_rot_now, q_inv(c_old_rot));
        let local_move = 1.0 - self.cfg.inertia.local.clamp(0.0, 1.0);
        let angular_vel = (2.0 * step_rot_q[3].abs().min(1.0).acos()) / dt;
        let raw_axis = [step_rot_q[0], step_rot_q[1], step_rot_q[2]];
        self.step_axis = if v3_len_sq(raw_axis) > 1e-12 {
            v3_normalize(raw_axis)
        } else {
            VEC3_ZERO
        };
        let depth_inertia = self.cfg.inertia.depth.clamp(0.0, 1.0);

        // Gravity with falloff
        let mut grav_dir = self.cfg.gravity_direction;
        if v3_len_sq(grav_dir) < 1e-8 {
            grav_dir = [0.0, -1.0, 0.0];
        } else {
            grav_dir = v3_normalize(grav_dir);
        }
        let now_grav = q_rotate(self.center_rot_now, self.init_local_gravity);
        let gravity_dot = (v3_dot(now_grav, grav_dir) * 0.5 + 0.5).clamp(0.0, 1.0);
        let falloff = self.cfg.gravity_falloff.clamp(0.0, 1.0);
        let gravity_ratio = if self.cfg.gravity > 1e-6 && falloff > 1e-6 {
            (1.0 - falloff) + falloff * (1.0 - gravity_dot)
        } else {
            1.0
        };
        let gs = self.cfg.gravity * gravity_ratio * scale / self.init_scale;
        let gx = grav_dir[0] * gs;
        let gy = grav_dir[1] * gs;
        let gz = grav_dir[2] * gs;

        if self.velocity_weight < 1.0 {
            let st = self.stabilization_time();
            self.velocity_weight = if st > 1e-6 {
                (self.velocity_weight + dt / st).min(1.0)
            } else {
                1.0
            };
        }
        let vw = self.velocity_weight;
        let p_damp = power_damping();

        for i in 0..self.count {
            let o = i * 3;
            let q = i * 4;
            self.step_base[o] = self.base_prev[o] + (self.anim_pos[o] - self.base_prev[o]) * fi;
            self.step_base[o + 1] =
                self.base_prev[o + 1] + (self.anim_pos[o + 1] - self.base_prev[o + 1]) * fi;
            self.step_base[o + 2] =
                self.base_prev[o + 2] + (self.anim_pos[o + 2] - self.base_prev[o + 2]) * fi;
            let sr = q_slerp(
                [
                    self.base_rot_prev[q],
                    self.base_rot_prev[q + 1],
                    self.base_rot_prev[q + 2],
                    self.base_rot_prev[q + 3],
                ],
                [
                    self.anim_rot[q],
                    self.anim_rot[q + 1],
                    self.anim_rot[q + 2],
                    self.anim_rot[q + 3],
                ],
                fi,
            );
            self.step_rot[q] = sr[0];
            self.step_rot[q + 1] = sr[1];
            self.step_rot[q + 2] = sr[2];
            self.step_rot[q + 3] = sr[3];
            self.step_start[o] = self.pos[o];
            self.step_start[o + 1] = self.pos[o + 1];
            self.step_start[o + 2] = self.pos[o + 2];
            self.collision_normal[o] = 0.0;
            self.collision_normal[o + 1] = 0.0;
            self.collision_normal[o + 2] = 0.0;

            if self.inv_mass[i] == 0.0 {
                self.pos[o] = self.step_base[o];
                self.vel_pos[o] = self.step_base[o];
                self.pos[o + 1] = self.step_base[o + 1];
                self.vel_pos[o + 1] = self.step_base[o + 1];
                self.pos[o + 2] = self.step_base[o + 2];
                self.vel_pos[o + 2] = self.step_base[o + 2];
                continue;
            }

            let d = self.depth[i];
            let di = depth_inertia * (1.0 - d * d);
            let mv = local_move + (1.0 - local_move) * di;
            let qb = q_slerp(QUAT_IDENTITY, step_rot_q, mv);
            let rp = q_rotate(
                qb,
                [self.pos[o] - c_old[0], self.pos[o + 1] - c_old[1], self.pos[o + 2] - c_old[2]],
            );
            let wx = c_old[0] + rp[0] + step_vec[0] * mv;
            let wy = c_old[1] + rp[1] + step_vec[1] * mv;
            let wz = c_old[2] + rp[2] + step_vec[2] * mv;
            self.vel_pos[o] = wx;
            self.vel_pos[o + 1] = wy;
            self.vel_pos[o + 2] = wz;

            let rv = v3_scale(q_rotate(qb, [self.vel[o], self.vel[o + 1], self.vel[o + 2]]), vw);
            let damp = (1.0 - self.damping_per_particle[i] * p_damp).clamp(0.0, 1.0);
            let g_mult = if self.draping {
                1.0 + (DRAPE_GRAVITY - 1.0) * self.drape_w[i]
            } else {
                1.0
            };
            let vx = rv[0] * damp + gx * g_mult * dt;
            let vy = rv[1] * damp + gy * g_mult * dt;
            let vz = rv[2] * damp + gz * g_mult * dt;
            self.vel[o] = vx;
            self.vel[o + 1] = vy;
            self.vel[o + 2] = vz;
            self.pos[o] = wx + vx * dt;
            self.pos[o + 1] = wy + vy * dt;
            self.pos[o + 2] = wz + vz * dt;
        }

        // Constraint pipeline (exact MagicaCloth 2 order)
        self.build_step_basic_pose(scale);
        self.solve_tether();
        self.solve_distance(scale, true);
        self.solve_angle();
        self.solve_bending(scale);
        self.solve_collisions(scale, all_colliders);
        self.solve_distance(scale, false);
        self.solve_motion(scale);
        self.solve_external_collisions(scale, external);

        // Velocity update, friction, speed clamp, centrifugal push
        let speed_limit = self.cfg.inertia.particle_limit.unwrap_or(-1.0) * scale;
        let dyn_friction = self.cfg.collision.friction.clamp(0.0, 1.0);
        let centrifugal = self.cfg.inertia.centrifugal.max(0.0);
        let static_param = dyn_friction * scale;
        let axis = self.step_axis;

        for i in 0..self.count {
            let o = i * 3;
            if self.inv_mass[i] != 0.0 {
                let cnx = self.collision_normal[o];
                let cny = self.collision_normal[o + 1];
                let cnz = self.collision_normal[o + 2];
                let mut sf = self.static_friction[i];
                if self.friction[i] > 1e-8
                    && cnx * cnx + cny * cny + cnz * cnz > 1e-8
                    && static_param > 0.0
                {
                    let mut tx = self.pos[o] - self.step_start[o];
                    let mut ty = self.pos[o + 1] - self.step_start[o + 1];
                    let mut tz = self.pos[o + 2] - self.step_start[o + 2];
                    let dn = tx * cnx + ty * cny + tz * cnz;
                    tx -= cnx * dn;
                    ty -= cny * dn;
                    tz -= cnz * dn;
                    let tv = (tx * tx + ty * ty + tz * tz).sqrt() / dt;
                    if tv < static_param {
                        sf = (sf + 0.04).min(1.0);
                    } else {
                        sf = (sf - ((tv - static_param) / 0.2).max(0.05)).max(0.0);
                    }
                    self.pos[o] -= tx * sf;
                    self.pos[o + 1] -= ty * sf;
                    self.pos[o + 2] -= tz * sf;
                    self.vel_pos[o] -= tx * sf;
                    self.vel_pos[o + 1] -= ty * sf;
                    self.vel_pos[o + 2] -= tz * sf;
                } else {
                    sf = (sf - 0.05).max(0.0);
                }
                self.static_friction[i] = sf;

                let mut vx = (self.pos[o] - self.vel_pos[o]) / dt;
                let mut vy = (self.pos[o + 1] - self.vel_pos[o + 1]) / dt;
                let mut vz = (self.pos[o + 2] - self.vel_pos[o + 2]) / dt;
                let sq = vx * vx + vy * vy + vz * vz;
                let f = self.friction[i];
                if f > 1e-6 && dyn_friction > 0.0 && sq > 1e-12 {
                    let inv = 1.0 / sq.sqrt();
                    let mut dot = (cnx * vx + cny * vy + cnz * vz) * inv;
                    dot = 0.5 + 0.5 * dot;
                    dot *= dot;
                    dot = 1.0 - dot;
                    let k = 1.0 - dot * (f * dyn_friction).min(1.0);
                    vx *= k;
                    vy *= k;
                    vz *= k;
                }
                self.friction[i] = f * FRICTION_DAMPING;

                let sq2 = vx * vx + vy * vy + vz * vz;
                if speed_limit >= 0.0 && sq2 > speed_limit * speed_limit {
                    let s = speed_limit / sq2.sqrt();
                    vx *= s;
                    vy *= s;
                    vz *= s;
                }

                if centrifugal > 1e-6 && angular_vel > 1e-6 && sq2 > 1e-12 {
                    let rel = [
                        self.pos[o] - self.center_now[0],
                        self.pos[o + 1] - self.center_now[1],
                        self.pos[o + 2] - self.center_now[2],
                    ];
                    let proj = v3_dot(rel, axis);
                    let radial = [
                        rel[0] - axis[0] * proj,
                        rel[1] - axis[1] * proj,
                        rel[2] - axis[2] * proj,
                    ];
                    let r = v3_len(radial);
                    if r > 1e-6 {
                        let r_dir = v3_scale(radial, 1.0 / r);
                        let tan = v3_normalize(v3_cross(axis, r_dir));
                        let sp_raw = (vx * vx + vy * vy + vz * vz).sqrt();
                        let sp = if sp_raw != 0.0 { sp_raw } else { 1.0 };
                        let along = ((vx * tan[0] + vy * tan[1] + vz * tan[2]) / sp).clamp(0.0, 1.0);
                        let m = 1.0 + (1.0 - self.depth[i]);
                        let push = m * angular_vel * angular_vel * r * along * centrifugal * 0.02;
                        vx += r_dir[0] * push;
                        vy += r_dir[1] * push;
                        vz += r_dir[2] * push;
                    }
                }
                self.vel[o] = vx * vw;
                self.vel[o + 1] = vy * vw;
                self.vel[o + 2] = vz * vw;
            }
            self.real_vel[o] = (self.pos[o] - self.step_start[o]) / dt;
            self.real_vel[o + 1] = (self.pos[o + 1] - self.step_start[o + 1]) / dt;
            self.real_vel[o + 2] = (self.pos[o + 2] - self.step_start[o + 2]) / dt;
        }
    }

    fn predict_display(&mut self) {
        let blend = self.shown_weight();
        let interval = self.now_update_time + SIM_DT - self.old_time;
        let t = if interval > 0.0 {
            (self.time - self.old_time) / interval
        } else {
            0.0
        };
        for i in 0..self.count {
            let o = i * 3;
            if self.inv_mass[i] == 0.0 {
                self.disp[o] = self.anim_pos[o];
                self.disp[o + 1] = self.anim_pos[o + 1];
                self.disp[o + 2] = self.anim_pos[o + 2];
                continue;
            }
            let mut fx = self.pos[o] + self.real_vel[o] * SIM_DT;
            let mut fy = self.pos[o + 1] + self.real_vel[o + 1] * SIM_DT;
            let mut fz = self.pos[o + 2] + self.real_vel[o + 2] * SIM_DT;
            fx = self.disp[o] + (fx - self.disp[o]) * t;
            fy = self.disp[o + 1] + (fy - self.disp[o + 1]) * t;
            fz = self.disp[o + 2] + (fz - self.disp[o + 2]) * t;

            let r = self.root_idx[i];
            if r >= 0 && r as usize != i {
                let ru = r as usize;
                let ro = ru * 3;
                let mut rx = self.anim_pos[ro];
                let mut ry = self.anim_pos[ro + 1];
                let mut rz = self.anim_pos[ro + 2];
                if self.inv_mass[ru] != 0.0 && ru < i {
                    rx += (self.disp[ro] - rx) * blend;
                    ry += (self.disp[ro + 1] - ry) * blend;
                    rz += (self.disp[ro + 2] - rz) * blend;
                }
                let ax = self.anim_pos[o] - rx;
                let ay = self.anim_pos[o + 1] - ry;
                let az = self.anim_pos[o + 2] - rz;
                let lim = (ax * ax + ay * ay + az * az).sqrt() * MAX_PREDICTION_RATIO;
                let vx = fx - rx;
                let vy = fy - ry;
                let vz = fz - rz;
                let l = (vx * vx + vy * vy + vz * vz).sqrt();
                if l > lim && l > 1e-9 {
                    let s = lim / l;
                    fx = rx + vx * s;
                    fy = ry + vy * s;
                    fz = rz + vz * s;
                }
            }
            self.disp[o] = fx;
            self.disp[o + 1] = fy;
            self.disp[o + 2] = fz;
        }
    }
}
