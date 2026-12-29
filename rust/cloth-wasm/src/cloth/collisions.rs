//! Body point/edge collision constraints and external prop capsule collisions.

use super::collider::{ColliderKind, ExternalCapsule, PbdCollider};
use super::math::{segment_param, v3_sub};
use super::solver::PbdParticleSystem;

impl PbdParticleSystem {
    pub(super) fn solve_collisions(&mut self, scale: f64, all_colliders: &mut [PbdCollider]) {
        if self.cfg.collision.mode <= 0 || self.collider_indices.is_empty() {
            return;
        }
        if self.cfg.collision.mode == 1 {
            for i in 0..self.count {
                if self.inv_mass[i] == 0.0 {
                    continue;
                }
                let o = i * 3;
                let px = self.pos[o];
                let py = self.pos[o + 1];
                let pz = self.pos[o + 2];
                let radius = (self.radius_per_particle[i] * scale).max(0.0001);
                let mut ax = 0.0;
                let mut ay = 0.0;
                let mut az = 0.0;
                let mut anx = 0.0;
                let mut any = 0.0;
                let mut anz = 0.0;
                let mut cnt = 0usize;
                let mut cnx = 0.0;
                let mut cny = 0.0;
                let mut cnz = 0.0;
                let mut min_d = f64::INFINITY;
                let mut hit = false;

                for &ci in &self.collider_indices {
                    let col = &all_colliders[ci];
                    if !col.enabled {
                        continue;
                    }
                    let (d, out_p, out_n) = col.detect_point([px, py, pz], radius);
                    if d <= 0.0 {
                        ax += out_p[0] - px;
                        ay += out_p[1] - py;
                        az += out_p[2] - pz;
                        anx += out_n[0];
                        any += out_n[1];
                        anz += out_n[2];
                        cnt += 1;
                    }
                    if d <= radius {
                        hit = true;
                        cnx += out_n[0];
                        cny += out_n[1];
                        cnz += out_n[2];
                        if d < min_d {
                            min_d = d;
                        }
                    }
                }

                if cnt > 0 {
                    let cnt_f = cnt as f64;
                    let len = (anx * anx + any * any + anz * anz).sqrt() / cnt_f;
                    if len > 1e-8 {
                        let t = len / cnt_f;
                        self.pos[o] = px + ax * t;
                        self.pos[o + 1] = py + ay * t;
                        self.pos[o + 2] = pz + az * t;
                    }
                }
                let cl = (cnx * cnx + cny * cny + cnz * cnz).sqrt();
                if hit && cl > 1e-3 {
                    let fr = 1.0 - (min_d / radius).clamp(0.0, 1.0);
                    if fr > self.friction[i] {
                        self.friction[i] = fr;
                    }
                    self.collision_normal[o] = cnx / cl;
                    self.collision_normal[o + 1] = cny / cl;
                    self.collision_normal[o + 2] = cnz / cl;
                }
            }
            return;
        }

        // Edge mode (mode == 2)
        let n = self.count;
        if self.edge_sum.len() != n * 3 {
            self.edge_sum.resize(n * 3, 0.0);
            self.edge_cnt.resize(n, 0);
            self.edge_fric.resize(n, 0.0);
            self.edge_normal.resize(n * 3, 0.0);
        }
        self.edge_sum.fill(0.0);
        self.edge_cnt.fill(0);
        self.edge_fric.fill(0.0);
        self.edge_normal.fill(0.0);

        for &ci in &self.collider_indices {
            let col = &mut all_colliders[ci];
            if col.enabled && col.kind != ColliderKind::Plane {
                col.update_edge_box();
            }
        }

        for e_idx in 0..self.edges.len() {
            let ed = self.edges[e_idx];
            if ed.bend || (!ed.is_parent_child && ed.stiffness < 0.4) {
                continue;
            }
            let a = ed.a;
            let b = ed.b;
            let oa = a * 3;
            let ob = b * 3;
            let move_a = self.inv_mass[a] != 0.0;
            let move_b = self.inv_mass[b] != 0.0;
            if !move_a && !move_b {
                continue;
            }
            let r0 = self.radius_per_particle[a] * scale;
            let r1 = self.radius_per_particle[b] * scale;
            let cfr = (r0 + r1) * 0.5;
            let mut ebox = [0.0_f64; 6];
            for k in 0..3 {
                ebox[k] = (self.pos[oa + k] - r0).min(self.pos[ob + k] - r1) - cfr;
                ebox[k + 3] = (self.pos[oa + k] + r0).max(self.pos[ob + k] + r1) + cfr;
            }

            let mut a0x = 0.0;
            let mut a0y = 0.0;
            let mut a0z = 0.0;
            let mut a1x = 0.0;
            let mut a1y = 0.0;
            let mut a1z = 0.0;
            let mut anx = 0.0;
            let mut any = 0.0;
            let mut anz = 0.0;
            let mut add_cnt = 0usize;
            let mut cnx = 0.0;
            let mut cny = 0.0;
            let mut cnz = 0.0;
            let mut min_d = f64::INFINITY;
            let mut hit = false;

            for &ci in &self.collider_indices {
                let col = &all_colliders[ci];
                if !col.enabled {
                    continue;
                }
                if col.kind != ColliderKind::Plane {
                    let cb = &col.edge_box;
                    if ebox[0] > cb[3]
                        || ebox[3] < cb[0]
                        || ebox[1] > cb[4]
                        || ebox[4] < cb[1]
                        || ebox[2] > cb[5]
                        || ebox[5] < cb[2]
                    {
                        continue;
                    }
                }
                let mut seg = [
                    self.pos[oa],
                    self.pos[oa + 1],
                    self.pos[oa + 2],
                    self.pos[ob],
                    self.pos[ob + 1],
                    self.pos[ob + 2],
                ];
                let (d, norm) = col.detect_edge(&mut seg, r0, r1, cfr);
                if d <= 0.0 {
                    a0x += seg[0] - self.pos[oa];
                    a0y += seg[1] - self.pos[oa + 1];
                    a0z += seg[2] - self.pos[oa + 2];
                    a1x += seg[3] - self.pos[ob];
                    a1y += seg[4] - self.pos[ob + 1];
                    a1z += seg[5] - self.pos[ob + 2];
                    anx += norm[0];
                    any += norm[1];
                    anz += norm[2];
                    add_cnt += 1;
                }
                if d <= cfr {
                    hit = true;
                    cnx += norm[0];
                    cny += norm[1];
                    cnz += norm[2];
                    if d < min_d {
                        min_d = d;
                    }
                }
            }

            if add_cnt > 0 {
                let ac = add_cnt as f64;
                let len = (anx * anx + any * any + anz * anz).sqrt() / ac;
                if len > 1e-8 {
                    let t = len.min(1.0) / ac;
                    self.edge_sum[oa] += a0x * t;
                    self.edge_sum[oa + 1] += a0y * t;
                    self.edge_sum[oa + 2] += a0z * t;
                    self.edge_cnt[a] += 1;
                    self.edge_sum[ob] += a1x * t;
                    self.edge_sum[ob + 1] += a1y * t;
                    self.edge_sum[ob + 2] += a1z * t;
                    self.edge_cnt[b] += 1;
                }
            }
            let cl = (cnx * cnx + cny * cny + cnz * cnz).sqrt();
            if hit && cfr > 0.0 && cl * cl > 1e-6 {
                let f = if min_d <= 0.0 { 1.0 } else { 0.0 };
                cnx /= cl;
                cny /= cl;
                cnz /= cl;
                if move_a {
                    if f > self.edge_fric[a] {
                        self.edge_fric[a] = f;
                    }
                    self.edge_normal[oa] += cnx;
                    self.edge_normal[oa + 1] += cny;
                    self.edge_normal[oa + 2] += cnz;
                }
                if move_b {
                    if f > self.edge_fric[b] {
                        self.edge_fric[b] = f;
                    }
                    self.edge_normal[ob] += cnx;
                    self.edge_normal[ob + 1] += cny;
                    self.edge_normal[ob + 2] += cnz;
                }
            }
        }

        for i in 0..n {
            let o = i * 3;
            if self.edge_cnt[i] > 0 {
                let inv_c = 1.0 / self.edge_cnt[i] as f64;
                self.pos[o] += self.edge_sum[o] * inv_c;
                self.pos[o + 1] += self.edge_sum[o + 1] * inv_c;
                self.pos[o + 2] += self.edge_sum[o + 2] * inv_c;
            }
            if self.inv_mass[i] == 0.0 {
                continue;
            }
            if self.edge_fric[i] > 0.0 && self.edge_fric[i] > self.friction[i] {
                self.friction[i] = self.edge_fric[i];
            }
            let nl = (self.edge_normal[o] * self.edge_normal[o]
                + self.edge_normal[o + 1] * self.edge_normal[o + 1]
                + self.edge_normal[o + 2] * self.edge_normal[o + 2])
                .sqrt();
            if nl > 0.0 {
                self.collision_normal[o] = self.edge_normal[o] / nl;
                self.collision_normal[o + 1] = self.edge_normal[o + 1] / nl;
                self.collision_normal[o + 2] = self.edge_normal[o + 2] / nl;
            }
        }
    }

    pub(super) fn solve_external_collisions(&mut self, scale: f64, external: &[ExternalCapsule]) {
        if external.is_empty() || self.cfg.collision.mode <= 0 {
            return;
        }
        for c in external {
            let ab = v3_sub(c.b, c.a);
            for i in 0..self.count {
                if self.inv_mass[i] == 0.0 {
                    continue;
                }
                let o = i * 3;
                let px = self.pos[o];
                let py = self.pos[o + 1];
                let pz = self.pos[o + 2];
                let t = segment_param([px, py, pz], c.a, c.b);
                let qx = c.a[0] + ab[0] * t;
                let qy = c.a[1] + ab[1] * t;
                let qz = c.a[2] + ab[2] * t;
                let min_r = c.r_a + (c.r_b - c.r_a) * t + self.radius_per_particle[i] * scale;
                let mut dx = px - qx;
                let mut dy = py - qy;
                let mut dz = pz - qz;
                let d2 = dx * dx + dy * dy + dz * dz;
                if d2 >= min_r * min_r {
                    continue;
                }
                let ex = self.step_start[o] - qx;
                let ey = self.step_start[o + 1] - qy;
                let ez = self.step_start[o + 2] - qz;
                let e2 = ex * ex + ey * ey + ez * ez;
                if e2 > 1e-12 && (dx * ex + dy * ey + dz * ez < 0.0 || d2 <= 1e-12) {
                    dx = ex;
                    dy = ey;
                    dz = ez;
                }
                let l2 = dx * dx + dy * dy + dz * dz;
                if l2 <= 1e-12 {
                    continue;
                }
                let s = min_r / l2.sqrt();
                let mut nx = qx + dx * s;
                let mut ny = qy + dy * s;
                let mut nz = qz + dz * s;
                let t2 = segment_param([nx, ny, nz], c.a, c.b);
                let q2x = c.a[0] + ab[0] * t2;
                let q2y = c.a[1] + ab[1] * t2;
                let q2z = c.a[2] + ab[2] * t2;
                let min_r2 = c.r_a + (c.r_b - c.r_a) * t2 + self.radius_per_particle[i] * scale;
                let fx = nx - q2x;
                let fy = ny - q2y;
                let fz = nz - q2z;
                let f2 = fx * fx + fy * fy + fz * fz;
                if f2 < min_r2 * min_r2 && f2 > 1e-12 {
                    let k = min_r2 / f2.sqrt();
                    nx = q2x + fx * k;
                    ny = q2y + fy * k;
                    nz = q2z + fz * k;
                }
                self.pos[o] = nx;
                self.pos[o + 1] = ny;
                self.pos[o + 2] = nz;
                self.record_contact(i, px, py, pz);
            }
        }
    }

    fn record_contact(&mut self, i: usize, bx: f64, by: f64, bz: f64) {
        let o = i * 3;
        let nx = self.pos[o] - bx;
        let ny = self.pos[o + 1] - by;
        let nz = self.pos[o + 2] - bz;
        self.vel_pos[o] += nx;
        self.vel_pos[o + 1] += ny;
        self.vel_pos[o + 2] += nz;
        let l = (nx * nx + ny * ny + nz * nz).sqrt();
        if l < 1e-9 {
            return;
        }
        self.friction[i] = 1.0;
        self.collision_normal[o] = nx / l;
        self.collision_normal[o + 1] = ny / l;
        self.collision_normal[o + 2] = nz / l;
    }

}
