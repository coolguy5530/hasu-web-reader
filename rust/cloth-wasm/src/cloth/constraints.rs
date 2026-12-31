//! Core PBD chain constraints: step basic pose, tether, distance, and angle limit/restoration.

use std::f64::consts::PI;

use super::math::{
    from_to_scaled, q_inv, q_mul, q_rotate, q_slerp, v3_dot, v3_len, v3_len_sq, v3_normalize,
    v3_scale,
};
use super::solver::{
    ANGLE_ITERATIONS, ANGLE_LIMIT_ATTENUATION, ANGLE_LIMIT_PIVOT, DISTANCE_HORIZONTAL_STIFFNESS,
    DISTANCE_VELOCITY_ATTENUATION, DRAPE_RESTORATION, FIXED_MASS, FRICTION_MASS,
    PbdParticleSystem, TETHER_STIFFNESS_WIDTH, TETHER_STRETCH_LIMIT, TETHER_VELOCITY_ATTENUATION,
    power_distance, power_restoration,
};

impl PbdParticleSystem {
    pub(super) fn build_step_basic_pose(&mut self, scale: f64) {
        let ratio = self.cfg.animation_pose_ratio.clamp(0.0, 1.0);
        self.basic_is_base = ratio > 0.99 || self.init_local_pos.is_none() || self.init_local_rot.is_none();
        if self.basic_is_base {
            return;
        }
        self.step_basic.copy_from_slice(&self.step_base);
        self.step_basic_rot.copy_from_slice(&self.step_rot);
        if self.basic_done.len() != self.count {
            self.basic_done.resize(self.count, 0);
        }
        self.basic_done.fill(0);

        let lp = self.init_local_pos.as_ref().unwrap();
        let lr = self.init_local_rot.as_ref().unwrap();
        let line_count = match &self.base_lines {
            Some(lines) => lines.len(),
            None => 1,
        };

        for li in 0..line_count {
            let line_len = match &self.base_lines {
                Some(lines) => lines[li].len(),
                None => self.order.len(),
            };
            if self.line_scratch.len() < line_len {
                self.line_scratch.resize(line_len, 0);
            }
            let mut n_new = 0usize;
            for k in 0..line_len {
                let i = match &self.base_lines {
                    Some(lines) => lines[li][k],
                    None => self.order[k],
                };
                if self.basic_done[i] != 0 {
                    continue;
                }
                self.basic_done[i] = 1;
                self.line_scratch[n_new] = i;
                n_new += 1;
                let p = self.parent_idx[i];
                if self.inv_mass[i] == 0.0 || p < 0 {
                    continue;
                }
                let pu = p as usize;
                let o = i * 3;
                let q = i * 4;
                let po = pu * 3;
                let pq = pu * 4;
                let qa = [
                    self.step_basic_rot[pq],
                    self.step_basic_rot[pq + 1],
                    self.step_basic_rot[pq + 2],
                    self.step_basic_rot[pq + 3],
                ];
                let off = q_rotate(qa, [lp[o] * scale, lp[o + 1] * scale, lp[o + 2] * scale]);
                self.step_basic[o] = off[0] + self.step_basic[po];
                self.step_basic[o + 1] = off[1] + self.step_basic[po + 1];
                self.step_basic[o + 2] = off[2] + self.step_basic[po + 2];
                let qb = q_mul(qa, [lr[q], lr[q + 1], lr[q + 2], lr[q + 3]]);
                self.step_basic_rot[q] = qb[0];
                self.step_basic_rot[q + 1] = qb[1];
                self.step_basic_rot[q + 2] = qb[2];
                self.step_basic_rot[q + 3] = qb[3];
            }
            if ratio <= 1e-6 {
                continue;
            }
            for k in 0..n_new {
                let i = self.line_scratch[k];
                let o = i * 3;
                let q = i * 4;
                self.step_basic[o] += (self.step_base[o] - self.step_basic[o]) * ratio;
                self.step_basic[o + 1] += (self.step_base[o + 1] - self.step_basic[o + 1]) * ratio;
                self.step_basic[o + 2] += (self.step_base[o + 2] - self.step_basic[o + 2]) * ratio;
                let blended = q_slerp(
                    [
                        self.step_basic_rot[q],
                        self.step_basic_rot[q + 1],
                        self.step_basic_rot[q + 2],
                        self.step_basic_rot[q + 3],
                    ],
                    [
                        self.step_rot[q],
                        self.step_rot[q + 1],
                        self.step_rot[q + 2],
                        self.step_rot[q + 3],
                    ],
                    ratio,
                );
                self.step_basic_rot[q] = blended[0];
                self.step_basic_rot[q + 1] = blended[1];
                self.step_basic_rot[q + 2] = blended[2];
                self.step_basic_rot[q + 3] = blended[3];
            }
        }
    }

    pub(super) fn solve_tether(&mut self) {
        let base = if self.basic_is_base {
            &self.step_base
        } else {
            &self.step_basic
        };
        let compression_limit = 1.0 - self.cfg.tether.compression.clamp(0.0, 1.0);
        let stretch_limit = 1.0 + TETHER_STRETCH_LIMIT;

        for i in 0..self.count {
            let r = self.root_idx[i];
            if r < 0 || r as usize == i || self.inv_mass[i] == 0.0 {
                continue;
            }
            let o = i * 3;
            let ro = (r as usize) * 3;
            let vx = self.pos[ro] - self.pos[o];
            let vy = self.pos[ro + 1] - self.pos[o + 1];
            let vz = self.pos[ro + 2] - self.pos[o + 2];
            let dist = (vx * vx + vy * vy + vz * vz).sqrt();
            if dist < 1e-8 {
                continue;
            }
            let bx = base[o] - base[ro];
            let by = base[o + 1] - base[ro + 1];
            let bz = base[o + 2] - base[ro + 2];
            let calc = (bx * bx + by * by + bz * bz).sqrt();
            if calc == 0.0 {
                continue;
            }
            let ratio = dist / calc;
            let cl = if self.draping {
                compression_limit * (1.0 - self.drape_w[i])
            } else {
                compression_limit
            };
            let (d, k) = if ratio < cl {
                (dist - cl * calc, ((cl - ratio) / TETHER_STIFFNESS_WIDTH).min(1.0))
            } else if ratio > stretch_limit {
                (
                    dist - stretch_limit * calc,
                    ((ratio - stretch_limit) / TETHER_STIFFNESS_WIDTH).min(1.0),
                )
            } else {
                continue;
            };
            let s = (d * k) / dist;
            self.pos[o] += vx * s;
            self.pos[o + 1] += vy * s;
            self.pos[o + 2] += vz * s;
            self.vel_pos[o] += vx * s * TETHER_VELOCITY_ATTENUATION;
            self.vel_pos[o + 1] += vy * s * TETHER_VELOCITY_ATTENUATION;
            self.vel_pos[o + 2] += vz * s * TETHER_VELOCITY_ATTENUATION;
        }
    }

    pub(super) fn solve_distance(&mut self, scale: f64, first_this_step: bool) {
        if self.n_start.len() <= self.count {
            return;
        }
        let anim_ratio = self.cfg.animation_pose_ratio.clamp(0.0, 1.0);
        if self.link_rest.len() != self.n_idx.len() {
            self.link_rest.resize(self.n_idx.len(), 0.0);
        }
        if self.dist_inv_mass.len() != self.count {
            self.dist_inv_mass.resize(self.count, 0.0);
        }
        for j in 0..self.count {
            self.dist_inv_mass[j] = if self.inv_mass[j] == 0.0 {
                1.0 / FIXED_MASS
            } else {
                1.0 / (1.0 / self.depth_inv_mass[j] + self.friction[j] * FRICTION_MASS)
            };
        }
        let p_dist = power_distance();

        for i in 0..self.count {
            if self.inv_mass[i] == 0.0 {
                continue;
            }
            let s0 = self.n_start[i];
            let s1 = self.n_start[i + 1];
            if s1 == s0 {
                continue;
            }
            let o = i * 3;
            if first_this_step {
                for c in s0..s1 {
                    let jo = self.n_idx[c] * 3;
                    let dx = self.step_base[o] - self.step_base[jo];
                    let dy = self.step_base[o + 1] - self.step_base[jo + 1];
                    let dz = self.step_base[o + 2] - self.step_base[jo + 2];
                    let base_len = (dx * dx + dy * dy + dz * dz).sqrt();
                    let rest_scaled = self.n_rest[c] * scale;
                    self.link_rest[c] = rest_scaled + (base_len - rest_scaled) * anim_ratio;
                }
            }
            let im = self.dist_inv_mass[i];
            let k0 = self.dist_stiff_per_particle[i] * p_dist;
            let mut ax = 0.0;
            let mut ay = 0.0;
            let mut az = 0.0;
            let mut cnt = 0usize;
            for c in s0..s1 {
                let j = self.n_idx[c];
                let jo = j * 3;
                let k_raw = if self.n_vertical[c] != 0 {
                    k0
                } else {
                    k0 * DISTANCE_HORIZONTAL_STIFFNESS
                };
                let k = k_raw.min(1.0);
                let vx = self.pos[jo] - self.pos[o];
                let vy = self.pos[jo + 1] - self.pos[o + 1];
                let vz = self.pos[jo + 2] - self.pos[o + 2];
                if self.n_rest[c] == 0.0 {
                    ax += vx * 0.5;
                    ay += vy * 0.5;
                    az += vz * 0.5;
                    cnt += 1;
                    continue;
                }
                let dist = (vx * vx + vy * vy + vz * vz).sqrt();
                if dist < 1e-8 {
                    continue;
                }
                let rest = self.link_rest[c];
                let jm = self.dist_inv_mass[j];
                let f = ((dist - rest) * k) / (dist * (im + jm)) * im;
                ax += vx * f;
                ay += vy * f;
                az += vz * f;
                cnt += 1;
            }
            if cnt == 0 {
                continue;
            }
            let inv_cnt = 1.0 / cnt as f64;
            ax *= inv_cnt;
            ay *= inv_cnt;
            az *= inv_cnt;
            self.pos[o] += ax;
            self.pos[o + 1] += ay;
            self.pos[o + 2] += az;
            self.vel_pos[o] += ax * DISTANCE_VELOCITY_ATTENUATION;
            self.vel_pos[o + 1] += ay * DISTANCE_VELOCITY_ATTENUATION;
            self.vel_pos[o + 2] += az * DISTANCE_VELOCITY_ATTENUATION;
        }
    }

    pub(super) fn solve_angle(&mut self) {
        let use_limit = self.cfg.angle_limit.enabled;
        let use_restore = self.cfg.angle_restoration.enabled;
        if !use_limit && !use_restore {
            return;
        }
        let limit_stiff = self.cfg.angle_limit.stiffness.clamp(0.0, 1.0);
        let restore_attn = self
            .cfg
            .angle_restoration
            .velocity_attenuation
            .clamp(0.0, 1.0);

        let now_grav = q_rotate(self.center_rot_now, self.init_local_gravity);
        let mut g_dir = self.cfg.gravity_direction;
        if v3_len_sq(g_dir) < 1e-8 {
            g_dir = [0.0, -1.0, 0.0];
        } else {
            g_dir = v3_normalize(g_dir);
        }
        let gravity_dot = (v3_dot(now_grav, g_dir) * 0.5 + 0.5).clamp(0.0, 1.0);
        let rgf = self.cfg.angle_restoration.gravity_falloff.clamp(0.0, 1.0);
        let restore_fall = (1.0 - rgf) + rgf * gravity_dot;
        let p_restore = power_restoration();

        let base_ptr = if self.basic_is_base {
            &self.step_base as *const Vec<f64>
        } else {
            &self.step_basic as *const Vec<f64>
        };
        let rot_ptr = if self.basic_is_base {
            &self.step_rot as *const Vec<f64>
        } else {
            &self.step_basic_rot as *const Vec<f64>
        };

        // SAFETY: `step_base`/`step_basic` and `step_rot`/`step_basic_rot` are never mutated here.
        let step_base: &[f64] = unsafe { &*base_ptr };
        let step_rot: &[f64] = unsafe { &*rot_ptr };

        for &i in &self.order {
            let q = i * 4;
            let o = i * 3;
            self.rot_buf[q] = step_rot[q];
            self.rot_buf[q + 1] = step_rot[q + 1];
            self.rot_buf[q + 2] = step_rot[q + 2];
            self.rot_buf[q + 3] = step_rot[q + 3];
            let p = self.parent_idx[i];
            if p < 0 || !use_limit {
                continue;
            }
            let pu = p as usize;
            let po = pu * 3;
            let pq = pu * 4;
            let dx = self.pos[o] - self.pos[po];
            let dy = self.pos[o + 1] - self.pos[po + 1];
            let dz = self.pos[o + 2] - self.pos[po + 2];
            let vlen = (dx * dx + dy * dy + dz * dz).sqrt();
            let bv = [
                step_base[o] - step_base[po],
                step_base[o + 1] - step_base[po + 1],
                step_base[o + 2] - step_base[po + 2],
            ];
            let bl = v3_len(bv);
            if vlen < 1e-8 || bl < 1e-8 {
                self.lim_len[i] = 0.0;
                continue;
            }
            let qa = q_inv([step_rot[pq], step_rot[pq + 1], step_rot[pq + 2], step_rot[pq + 3]]);
            let lp = q_rotate(qa, v3_scale(bv, 1.0 / bl));
            self.lim_local_pos[o] = lp[0];
            self.lim_local_pos[o + 1] = lp[1];
            self.lim_local_pos[o + 2] = lp[2];
            let qb = q_mul(qa, [step_rot[q], step_rot[q + 1], step_rot[q + 2], step_rot[q + 3]]);
            self.lim_local_rot[q] = qb[0];
            self.lim_local_rot[q + 1] = qb[1];
            self.lim_local_rot[q + 2] = qb[2];
            self.lim_local_rot[q + 3] = qb[3];
            self.lim_len[i] = vlen;
        }

        for it in 0..ANGLE_ITERATIONS {
            let restore_pivot = 0.1 + 0.4 * (it as f64 / (ANGLE_ITERATIONS - 1) as f64);
            for a in 0..self.order.len() {
                let i = self.order[a];
                let p = self.parent_idx[i];
                if p < 0 || self.inv_mass[i] == 0.0 {
                    continue;
                }
                let pu = p as usize;
                let o = i * 3;
                let po = pu * 3;
                let q = i * 4;
                let pq = pu * 4;
                let c_move = self.inv_mass[i] != 0.0;
                let p_move = self.inv_mass[pu] != 0.0;
                let ci = 1.0 / (1.0 + self.friction[i] * FRICTION_MASS);
                let pi = 1.0 / (1.0 + self.friction[pu] * FRICTION_MASS);

                if use_limit && self.lim_len[i] > 0.0 {
                    let mut vx = self.pos[o] - self.pos[po];
                    let mut vy = self.pos[o + 1] - self.pos[po + 1];
                    let mut vz = self.pos[o + 2] - self.pos[po + 2];
                    let mut vlen = (vx * vx + vy * vy + vz * vz).sqrt();
                    if vlen > 1e-8 {
                        let qa = [
                            self.rot_buf[pq],
                            self.rot_buf[pq + 1],
                            self.rot_buf[pq + 2],
                            self.rot_buf[pq + 3],
                        ];
                        let mut tv = q_rotate(
                            qa,
                            [
                                self.lim_local_pos[o],
                                self.lim_local_pos[o + 1],
                                self.lim_local_pos[o + 2],
                            ],
                        );
                        let tlen = v3_len(tv);
                        if tlen > 1e-8 {
                            tv = v3_scale(tv, 1.0 / tlen);
                            vx /= vlen;
                            vy /= vlen;
                            vz /= vlen;
                            vlen += (self.lim_len[i] - vlen) * 0.5;
                            let mut max_a = if self.angle_limit_rad[i] >= 0.0 {
                                self.angle_limit_rad[i]
                            } else {
                                PI
                            };
                            if self.draping {
                                max_a += (PI - max_a) * self.drape_w[i];
                            }
                            let cos_a = (vx * tv[0] + vy * tv[1] + vz * tv[2]).clamp(-1.0, 1.0);
                            let ang = cos_a.acos();
                            let mut rx = vx;
                            let mut ry = vy;
                            let mut rz = vz;
                            if ang > max_a {
                                let target = ang + (max_a - ang) * limit_stiff;
                                let frac = if ang > 1e-6 { (ang - target) / ang } else { 0.0 };
                                let qb = from_to_scaled([vx, vy, vz], tv, frac);
                                let rv = q_rotate(qb, [vx, vy, vz]);
                                rx = rv[0];
                                ry = rv[1];
                                rz = rv[2];
                            }
                            vx *= vlen;
                            vy *= vlen;
                            vz *= vlen;
                            rx *= vlen;
                            ry *= vlen;
                            rz *= vlen;
                            let piv = ANGLE_LIMIT_PIVOT;
                            let px0 = self.pos[po] + vx * piv;
                            let py0 = self.pos[po + 1] + vy * piv;
                            let pz0 = self.pos[po + 2] + vz * piv;
                            let pax = (px0 - rx * piv - self.pos[po]) * pi;
                            let pay = (py0 - ry * piv - self.pos[po + 1]) * pi;
                            let paz = (pz0 - rz * piv - self.pos[po + 2]) * pi;
                            let cax = (px0 + rx * (1.0 - piv) - self.pos[o]) * ci;
                            let cay = (py0 + ry * (1.0 - piv) - self.pos[o + 1]) * ci;
                            let caz = (pz0 + rz * (1.0 - piv) - self.pos[o + 2]) * ci;
                            if c_move {
                                self.pos[o] += cax;
                                self.pos[o + 1] += cay;
                                self.pos[o + 2] += caz;
                                self.vel_pos[o] += cax * ANGLE_LIMIT_ATTENUATION;
                                self.vel_pos[o + 1] += cay * ANGLE_LIMIT_ATTENUATION;
                                self.vel_pos[o + 2] += caz * ANGLE_LIMIT_ATTENUATION;
                            }
                            if p_move {
                                self.pos[po] += pax;
                                self.pos[po + 1] += pay;
                                self.pos[po + 2] += paz;
                                self.vel_pos[po] += pax * ANGLE_LIMIT_ATTENUATION;
                                self.vel_pos[po + 1] += pay * ANGLE_LIMIT_ATTENUATION;
                                self.vel_pos[po + 2] += paz * ANGLE_LIMIT_ATTENUATION;
                            }
                            let nx = self.pos[o] - self.pos[po];
                            let ny = self.pos[o + 1] - self.pos[po + 1];
                            let nz = self.pos[o + 2] - self.pos[po + 2];
                            let nl = (nx * nx + ny * ny + nz * nz).sqrt();
                            if nl > 1e-8 {
                                let qb = from_to_scaled(tv, [nx / nl, ny / nl, nz / nl], 1.0);
                                let lr = [
                                    self.lim_local_rot[q],
                                    self.lim_local_rot[q + 1],
                                    self.lim_local_rot[q + 2],
                                    self.lim_local_rot[q + 3],
                                ];
                                let qc = q_mul(qb, q_mul(qa, lr));
                                self.rot_buf[q] = qc[0];
                                self.rot_buf[q + 1] = qc[1];
                                self.rot_buf[q + 2] = qc[2];
                                self.rot_buf[q + 3] = qc[3];
                            }
                        }
                    }
                }

                if use_restore {
                    let tx = step_base[o] - step_base[po];
                    let ty = step_base[o + 1] - step_base[po + 1];
                    let tz = step_base[o + 2] - step_base[po + 2];
                    let tl = (tx * tx + ty * ty + tz * tz).sqrt();
                    let vx = self.pos[o] - self.pos[po];
                    let vy = self.pos[o + 1] - self.pos[po + 1];
                    let vz = self.pos[o + 2] - self.pos[po + 2];
                    let vl = (vx * vx + vy * vy + vz * vz).sqrt();
                    if tl < 1e-8 || vl < 1e-8 {
                        continue;
                    }
                    let drape_scale = if self.draping {
                        1.0 - (1.0 - DRAPE_RESTORATION) * self.drape_w[i]
                    } else {
                        1.0
                    };
                    let k = (self.angle_restore_k[i] * p_restore).min(1.0) * restore_fall * drape_scale;
                    let qb = from_to_scaled([vx / vl, vy / vl, vz / vl], [tx / tl, ty / tl, tz / tl], k);
                    let rv = q_rotate(qb, [vx, vy, vz]);
                    let piv = restore_pivot;
                    let px0 = self.pos[po] + vx * piv;
                    let py0 = self.pos[po + 1] + vy * piv;
                    let pz0 = self.pos[po + 2] + vz * piv;
                    let pax = (px0 - rv[0] * piv - self.pos[po]) * pi;
                    let pay = (py0 - rv[1] * piv - self.pos[po + 1]) * pi;
                    let paz = (pz0 - rv[2] * piv - self.pos[po + 2]) * pi;
                    let cax = (px0 + rv[0] * (1.0 - piv) - self.pos[o]) * ci;
                    let cay = (py0 + rv[1] * (1.0 - piv) - self.pos[o + 1]) * ci;
                    let caz = (pz0 + rv[2] * (1.0 - piv) - self.pos[o + 2]) * ci;
                    if c_move {
                        self.pos[o] += cax;
                        self.pos[o + 1] += cay;
                        self.pos[o + 2] += caz;
                        self.vel_pos[o] += cax * restore_attn;
                        self.vel_pos[o + 1] += cay * restore_attn;
                        self.vel_pos[o + 2] += caz * restore_attn;
                    }
                    if p_move {
                        self.pos[po] += pax;
                        self.pos[po + 1] += pay;
                        self.pos[po + 2] += paz;
                        self.vel_pos[po] += pax * restore_attn;
                        self.vel_pos[po + 1] += pay * restore_attn;
                        self.vel_pos[po + 2] += paz * restore_attn;
                    }
                }
            }
        }
    }

}
