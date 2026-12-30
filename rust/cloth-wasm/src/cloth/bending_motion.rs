//! Dihedral/tetrahedral bending and motion (max-distance + backstop) constraints.

use super::math::{js_sign, v3_cross, v3_dot, v3_len, v3_len_sq, v3_normalize, v3_scale, v3_sub};
use super::solver::{
    DEPTH_MASS, FRICTION_MASS, MOTION_VELOCITY_ATTENUATION, PbdParticleSystem, power_distance,
};

impl PbdParticleSystem {
    pub(super) fn solve_bending(&mut self, scale: f64) {
        let np = self.bend_rest.len();
        if self.cfg.bending.stiffness < 1e-6 || np == 0 {
            return;
        }
        let stiff0 = (self.cfg.bending.stiffness * power_distance()).min(1.0);
        if self.bend_sum.len() != self.count * 3 {
            self.bend_sum.resize(self.count * 3, 0.0);
            self.bend_cnt.resize(self.count, 0);
            self.bend_mass.resize(self.count, 0.0);
        }
        self.bend_sum.fill(0.0);
        self.bend_cnt.fill(0);
        for i in 0..self.count {
            let a = 1.0 - self.depth[i];
            self.bend_mass[i] = if self.inv_mass[i] == 0.0 {
                0.01
            } else {
                1.0 / (1.0 + self.friction[i] * FRICTION_MASS + a * a * DEPTH_MASS)
            };
        }

        for k in 0..np {
            let p0 = self.bend_pairs[k * 4] as usize;
            let p1 = self.bend_pairs[k * 4 + 1] as usize;
            let p2 = self.bend_pairs[k * 4 + 2] as usize;
            let p3 = self.bend_pairs[k * 4 + 3] as usize;
            let stiff = if self.draping {
                let dm = self.drape_w[p0]
                    .max(self.drape_w[p1])
                    .max(self.drape_w[p2])
                    .max(self.drape_w[p3]);
                stiff0 * (1.0 - dm)
            } else {
                stiff0
            };
            if stiff <= 0.0 {
                continue;
            }
            let idx4 = [p0, p1, p2, p3];
            let mut x = [[0.0_f64; 3]; 4];
            let mut w = [0.0_f64; 4];
            for t in 0..4 {
                let i = idx4[t];
                x[t] = [self.pos[i * 3], self.pos[i * 3 + 1], self.pos[i * 3 + 2]];
                w[t] = self.bend_mass[i];
            }
            let mut g = [[0.0_f64; 3]; 4];
            let mut ok = false;

            if self.bend_sign[k] == 100 {
                // Tetrahedral volume constraint (negated for x-mirrored glTF space)
                let rest = -self.bend_rest[k] * scale;
                let e1 = v3_sub(x[1], x[0]);
                let e2 = v3_sub(x[2], x[0]);
                let e3 = v3_sub(x[3], x[0]);
                let vol = (v3_dot(v3_cross(e1, e2), e3) / 6.0) * 1000.0;
                g[0] = v3_cross(v3_sub(x[1], x[2]), v3_sub(x[3], x[2]));
                g[1] = v3_cross(v3_sub(x[2], x[0]), v3_sub(x[3], x[0]));
                g[2] = v3_cross(v3_sub(x[0], x[1]), v3_sub(x[3], x[1]));
                g[3] = v3_cross(v3_sub(x[1], x[0]), v3_sub(x[2], x[0]));
                let mut lambda = 0.0;
                for t in 0..4 {
                    lambda += w[t] * v3_len_sq(g[t]);
                }
                lambda *= 1000.0;
                if lambda.abs() >= 1e-6 {
                    lambda = (stiff * (rest - vol)) / lambda;
                    for t in 0..4 {
                        g[t] = v3_scale(g[t], lambda * w[t]);
                    }
                    ok = true;
                }
            } else {
                // Signed dihedral bending
                let e = v3_sub(x[3], x[2]);
                let el = v3_len(e);
                if el >= 1e-8 {
                    let n1_raw = v3_cross(v3_sub(x[2], x[0]), v3_sub(x[3], x[0]));
                    let n2_raw = v3_cross(v3_sub(x[3], x[1]), v3_sub(x[2], x[1]));
                    let l1 = v3_len_sq(n1_raw);
                    let l2 = v3_len_sq(n2_raw);
                    if l1 > 0.0 && l2 > 0.0 {
                        let n1 = v3_scale(n1_raw, 1.0 / l1);
                        let n2 = v3_scale(n2_raw, 1.0 / l2);
                        g[0] = v3_scale(n1, el);
                        g[1] = v3_scale(n2, el);
                        let ie = 1.0 / el;
                        let c20 = v3_dot(v3_sub(x[0], x[3]), e) * ie;
                        let c21 = v3_dot(v3_sub(x[1], x[3]), e) * ie;
                        g[2] = [
                            n1[0] * c20 + n2[0] * c21,
                            n1[1] * c20 + n2[1] * c21,
                            n1[2] * c20 + n2[2] * c21,
                        ];
                        let c30 = v3_dot(v3_sub(x[2], x[0]), e) * ie;
                        let c31 = v3_dot(v3_sub(x[2], x[1]), e) * ie;
                        g[3] = [
                            n1[0] * c30 + n2[0] * c31,
                            n1[1] * c30 + n2[1] * c31,
                            n1[2] * c30 + n2[2] * c31,
                        ];
                        let u1 = v3_normalize(n1);
                        let u2 = v3_normalize(n2);
                        let mut phi = v3_dot(u1, u2).clamp(-1.0, 1.0).acos();
                        let mut lambda = 0.0;
                        for t in 0..4 {
                            lambda += w[t] * v3_len_sq(g[t]);
                        }
                        if lambda != 0.0 {
                            let dir_sign = js_sign(v3_dot(v3_cross(u1, u2), e));
                            phi *= dir_sign;
                            let sgn = if self.bend_sign[k] < 0 { -1.0 } else { 1.0 };
                            let rest = -self.bend_rest[k] * sgn;
                            lambda = ((rest - phi) / lambda) * stiff;
                            for t in 0..4 {
                                g[t] = v3_scale(g[t], -w[t] * lambda);
                            }
                            ok = true;
                        }
                    }
                }
            }

            if !ok {
                continue;
            }
            for t in 0..4 {
                let i = idx4[t];
                self.bend_sum[i * 3] += g[t][0];
                self.bend_sum[i * 3 + 1] += g[t][1];
                self.bend_sum[i * 3 + 2] += g[t][2];
                self.bend_cnt[i] += 1;
            }
        }

        for i in 0..self.count {
            if self.inv_mass[i] == 0.0 || self.bend_cnt[i] == 0 {
                continue;
            }
            let inv_c = 1.0 / self.bend_cnt[i] as f64;
            self.pos[i * 3] += self.bend_sum[i * 3] * inv_c;
            self.pos[i * 3 + 1] += self.bend_sum[i * 3 + 1] * inv_c;
            self.pos[i * 3 + 2] += self.bend_sum[i * 3 + 2] * inv_c;
        }
    }


    pub(super) fn solve_motion(&mut self, scale: f64) {
        if !self.cfg.motion.use_max_distance && !self.cfg.motion.use_backstop {
            return;
        }
        let b_r = self.cfg.motion.backstop_radius.max(0.0) * scale;
        let stiff = self.cfg.motion.stiffness.clamp(0.0, 1.0);
        for i in 0..self.count {
            if self.inv_mass[i] == 0.0 || self.no_motion[i] != 0 {
                continue;
            }
            let o = i * 3;
            let ox = self.pos[o];
            let oy = self.pos[o + 1];
            let oz = self.pos[o + 2];
            if self.cfg.motion.use_max_distance {
                let max_d = self.max_dist_per_particle[i] * scale;
                let dx = self.pos[o] - self.step_base[o];
                let dy = self.pos[o + 1] - self.step_base[o + 1];
                let dz = self.pos[o + 2] - self.step_base[o + 2];
                let d2 = dx * dx + dy * dy + dz * dz;
                if d2 > max_d * max_d && d2 > 1e-12 {
                    let s = max_d / d2.sqrt();
                    self.pos[o] = self.step_base[o] + dx * s;
                    self.pos[o + 1] = self.step_base[o + 1] + dy * s;
                    self.pos[o + 2] = self.step_base[o + 2] + dz * s;
                }
            }
            let nx = self.anim_normal[o];
            let ny = self.anim_normal[o + 1];
            let nz = self.anim_normal[o + 2];
            if self.cfg.motion.use_backstop && b_r > 0.0 && nx * nx + ny * ny + nz * nz >= 0.25 {
                let off = self.backstop_dist_per_particle[i] * scale + b_r;
                let cx = self.step_base[o] - nx * off;
                let cy = self.step_base[o + 1] - ny * off;
                let cz = self.step_base[o + 2] - nz * off;
                let vx = self.pos[o] - cx;
                let vy = self.pos[o + 1] - cy;
                let vz = self.pos[o + 2] - cz;
                let len = (vx * vx + vy * vy + vz * vz).sqrt();
                if len > 1e-8 && len < b_r {
                    let s = b_r / len;
                    self.pos[o] = cx + vx * s;
                    self.pos[o + 1] = cy + vy * s;
                    self.pos[o + 2] = cz + vz * s;
                }
            }
            let ax = (self.pos[o] - ox) * stiff;
            let ay = (self.pos[o + 1] - oy) * stiff;
            let az = (self.pos[o + 2] - oz) * stiff;
            self.pos[o] = ox + ax;
            self.pos[o + 1] = oy + ay;
            self.pos[o + 2] = oz + az;
            self.vel_pos[o] += ax * MOTION_VELOCITY_ATTENUATION;
            self.vel_pos[o + 1] += ay * MOTION_VELOCITY_ATTENUATION;
            self.vel_pos[o + 2] += az * MOTION_VELOCITY_ATTENUATION;
        }
    }
}
