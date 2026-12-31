//! Body colliders (sphere, uniform/tapered capsule, plane) and external prop capsules.

use std::f64::consts::FRAC_PI_2;

use super::config::ColliderInit;
use super::math::{
    Mat4, QUAT_IDENTITY, Quat, VEC3_ZERO, Vec3, closest_segments, mat4_extract_rotation_quat,
    mat4_scale, mat4_transform_point, q_angle_to, q_inv, q_mul, q_rotate, q_slerp, segment_param,
    v3_add, v3_dist_sq, v3_len, v3_lerp, v3_normalize,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColliderKind {
    Sphere,
    Capsule,
    Plane,
}

/// A collider's pose at a cloth's last frame with steps (per-cloth history).
#[derive(Debug, Clone, Copy)]
pub struct ColliderHistory {
    pub a: Vec3,
    pub b: Vec3,
    pub q: Quat,
}

impl Default for ColliderHistory {
    fn default() -> Self {
        Self {
            a: VEC3_ZERO,
            b: VEC3_ZERO,
            q: QUAT_IDENTITY,
        }
    }
}

/// One frame's world-inertia shift applied to collider histories and plane normals.
#[derive(Debug, Clone, Copy)]
pub struct InertiaShift {
    pub active: bool,
    pub about: Vec3,
    pub vec: Vec3,
    pub rot: Quat,
}

impl Default for InertiaShift {
    fn default() -> Self {
        Self {
            active: false,
            about: VEC3_ZERO,
            vec: VEC3_ZERO,
            rot: QUAT_IDENTITY,
        }
    }
}

/// World-space tapered capsule passed per frame from outside the costume (e.g. held prop).
#[derive(Debug, Clone, Copy)]
pub struct ExternalCapsule {
    pub a: Vec3,
    pub b: Vec3,
    pub r_a: f64,
    pub r_b: f64,
}

#[derive(Debug, Clone)]
pub struct PbdCollider {
    pub node_idx: usize,
    pub kind: ColliderKind,
    pub enabled: bool,
    pub is_leg: bool,
    pub local_a: Vec3,
    pub local_b: Vec3,
    pub r_a: f64,
    pub r_b: f64,
    pub world_a: Vec3,
    pub world_b: Vec3,
    last_a: Vec3,
    pub cur_a: Vec3,
    pub cur_b: Vec3,
    pub prev_a: Vec3,
    pub prev_b: Vec3,
    pub world_normal: Vec3,
    cur_normal: Vec3,
    pub world_q: Quat,
    last_q: Quat,
    pub prev_q: Quat,
    pub cur_q: Quat,
    step_turn: Quat,
    pub world_ra: f64,
    pub world_rb: f64,
    has_prev: bool,
    pub jumped: bool,
    pub edge_box: [f64; 6],
}

impl PbdCollider {
    pub fn from_init(init: &ColliderInit) -> Self {
        let kind = match init.kind {
            0 => ColliderKind::Sphere,
            1 => ColliderKind::Capsule,
            _ => ColliderKind::Plane,
        };
        let cx = init.center[0];
        let cy = init.center[1];
        let cz = init.center[2];
        let local_a: Vec3;
        let local_b: Vec3;
        let r_a: f64;
        let r_b: f64;

        match kind {
            ColliderKind::Sphere => {
                local_a = [cx, cy, cz];
                local_b = [cx, cy, cz];
                r_a = init.size[0];
                r_b = init.size[0];
            }
            ColliderKind::Capsule => {
                let sign = if init.reverse_direction { -1.0 } else { 1.0 };
                let ax = if init.direction == 0 { sign } else { 0.0 };
                let ay = if init.direction == 1 { sign } else { 0.0 };
                let az = if init.direction == 2 { sign } else { 0.0 };
                r_a = init.size[0];
                r_b = if init.radius_separation {
                    init.size[1]
                } else {
                    init.size[0]
                };
                let len = init.size[2].max(r_a + r_b);
                let (off_a, off_b) = if init.aligned_on_center {
                    (r_a - len * 0.5, len * 0.5 - r_b)
                } else {
                    (r_a, r_a.max(len - r_b))
                };
                local_a = [cx + ax * off_a, cy + ay * off_a, cz + az * off_a];
                local_b = [cx + ax * off_b, cy + ay * off_b, cz + az * off_b];
            }
            ColliderKind::Plane => {
                local_a = [cx, cy, cz];
                local_b = [cx, cy, cz];
                r_a = 0.0;
                r_b = 0.0;
            }
        }

        Self {
            node_idx: init.node_idx,
            kind,
            enabled: init.enabled,
            is_leg: init.is_leg,
            local_a,
            local_b,
            r_a,
            r_b,
            world_a: VEC3_ZERO,
            world_b: VEC3_ZERO,
            last_a: VEC3_ZERO,
            cur_a: VEC3_ZERO,
            cur_b: VEC3_ZERO,
            prev_a: VEC3_ZERO,
            prev_b: VEC3_ZERO,
            world_normal: [0.0, 1.0, 0.0],
            cur_normal: [0.0, 1.0, 0.0],
            world_q: QUAT_IDENTITY,
            last_q: QUAT_IDENTITY,
            prev_q: QUAT_IDENTITY,
            cur_q: QUAT_IDENTITY,
            step_turn: QUAT_IDENTITY,
            world_ra: 0.0,
            world_rb: 0.0,
            has_prev: false,
            jumped: true,
            edge_box: [0.0; 6],
        }
    }

    pub fn update_world(&mut self, m: &Mat4) {
        let [sx, sy, sz] = mat4_scale(m);
        let avg_s = (sx + sy + sz) / 3.0;
        let s = if avg_s != 0.0 { avg_s } else { 1.0 };

        self.last_a = self.world_a;
        self.last_q = self.world_q;
        self.world_q = mat4_extract_rotation_quat(m);
        self.world_a = mat4_transform_point(m, self.local_a);
        let b_src = if self.kind == ColliderKind::Capsule {
            self.local_b
        } else {
            self.local_a
        };
        self.world_b = mat4_transform_point(m, b_src);

        match self.kind {
            ColliderKind::Capsule => {
                self.world_ra = self.r_a * s;
                self.world_rb = self.r_b * s;
            }
            ColliderKind::Sphere => {
                self.world_ra = self.r_a * s;
                self.world_rb = self.world_ra;
            }
            ColliderKind::Plane => {
                self.world_normal = v3_normalize([m[4], m[5], m[6]]);
            }
        }

        self.jumped = !self.has_prev
            || v3_dist_sq(self.last_a, self.world_a) > 0.25 * s * s
            || q_angle_to(self.last_q, self.world_q) > FRAC_PI_2;
        self.has_prev = true;
        self.set_step(1.0, 1.0, None, None);
    }

    #[inline]
    pub fn copy_world_to(&self, h: &mut ColliderHistory) {
        h.a = self.world_a;
        h.b = self.world_b;
        h.q = self.world_q;
    }

    pub fn set_step(
        &mut self,
        fi_prev: f64,
        fi: f64,
        old: Option<&ColliderHistory>,
        shift: Option<&InertiaShift>,
    ) {
        let (oa, ob, oq) = match old {
            Some(h) => (h.a, h.b, h.q),
            None => (self.world_a, self.world_b, self.world_q),
        };
        self.prev_a = v3_lerp(oa, self.world_a, fi_prev);
        self.prev_b = v3_lerp(ob, self.world_b, fi_prev);
        self.cur_a = v3_lerp(oa, self.world_a, fi);
        self.cur_b = v3_lerp(ob, self.world_b, fi);
        self.prev_q = q_slerp(oq, self.world_q, fi_prev);
        self.cur_q = q_slerp(oq, self.world_q, fi);
        self.step_turn = q_mul(self.cur_q, q_inv(self.prev_q));
        self.cur_normal = self.world_normal;
        if let Some(sh) = shift {
            if sh.active {
                self.cur_normal = q_rotate(sh.rot, self.cur_normal);
            }
        }
    }

    pub fn update_edge_box(&mut self) {
        let a = self.cur_a;
        let (b, pb, rb) = if self.kind == ColliderKind::Capsule {
            (self.cur_b, self.prev_b, self.world_rb)
        } else {
            (self.cur_a, self.prev_a, self.world_ra)
        };
        let ra = self.world_ra;
        for k in 0..3 {
            self.edge_box[k] = (self.prev_a[k] - ra)
                .min(a[k] - ra)
                .min(pb[k] - rb)
                .min(b[k] - rb);
            self.edge_box[k + 3] = (self.prev_a[k] + ra)
                .max(a[k] + ra)
                .max(pb[k] + rb)
                .max(b[k] + rb);
        }
    }

    /// MagicaCloth point collider detection. Returns `(signed_distance, pushed_pos, normal)`.
    pub fn detect_point(&self, p: Vec3, radius: f64) -> (f64, Vec3, Vec3) {
        let out_n: Vec3;
        let c: Vec3;
        match self.kind {
            ColliderKind::Plane => {
                out_n = self.cur_normal;
                c = [
                    self.cur_a[0] + out_n[0] * radius,
                    self.cur_a[1] + out_n[1] * radius,
                    self.cur_a[2] + out_n[2] * radius,
                ];
            }
            ColliderKind::Sphere => {
                let raw = [
                    p[0] - self.prev_a[0],
                    p[1] - self.prev_a[1],
                    p[2] - self.prev_a[2],
                ];
                let l = v3_len(raw);
                if l < 1e-12 {
                    return (f64::INFINITY, p, raw);
                }
                out_n = [raw[0] / l, raw[1] / l, raw[2] / l];
                let r = self.world_ra + radius;
                c = [
                    self.cur_a[0] + out_n[0] * r,
                    self.cur_a[1] + out_n[1] * r,
                    self.cur_a[2] + out_n[2] * r,
                ];
            }
            ColliderKind::Capsule => {
                let t = segment_param(p, self.prev_a, self.prev_b);
                let r = self.world_ra + (self.world_rb - self.world_ra) * t + radius;
                let base_n = [
                    p[0] - (self.prev_a[0] + (self.prev_b[0] - self.prev_a[0]) * t),
                    p[1] - (self.prev_a[1] + (self.prev_b[1] - self.prev_a[1]) * t),
                    p[2] - (self.prev_a[2] + (self.prev_b[2] - self.prev_a[2]) * t),
                ];
                let rotated = q_rotate(self.step_turn, base_n);
                let l = v3_len(rotated);
                if l < 1e-12 {
                    return (f64::INFINITY, p, rotated);
                }
                out_n = [rotated[0] / l, rotated[1] / l, rotated[2] / l];
                c = [
                    self.cur_a[0] + (self.cur_b[0] - self.cur_a[0]) * t + out_n[0] * r,
                    self.cur_a[1] + (self.cur_b[1] - self.cur_a[1]) * t + out_n[1] * r,
                    self.cur_a[2] + (self.cur_b[2] - self.cur_a[2]) * t + out_n[2] * r,
                ];
            }
        }
        let d = (p[0] - c[0]) * out_n[0] + (p[1] - c[1]) * out_n[1] + (p[2] - c[2]) * out_n[2];
        let out = if d < 0.0 {
            [p[0] - out_n[0] * d, p[1] - out_n[1] * d, p[2] - out_n[2] * d]
        } else {
            p
        };
        (d, out, out_n)
    }

    /// MagicaCloth edge collider detection. Mutates `e` in place; returns `(distance, normal)`.
    pub fn detect_edge(&self, e: &mut [f64; 6], r0: f64, r1: f64, cfr: f64) -> (f64, Vec3) {
        if self.kind == ColliderKind::Plane {
            let n = self.cur_normal;
            let mut d = f64::INFINITY;
            for k in 0..2 {
                let o = k * 3;
                let r = if k == 1 { r1 } else { r0 };
                let dist = (e[o] - self.cur_a[0] - n[0] * r) * n[0]
                    + (e[o + 1] - self.cur_a[1] - n[1] * r) * n[1]
                    + (e[o + 2] - self.cur_a[2] - n[2] * r) * n[2];
                if dist < 0.0 {
                    e[o] -= n[0] * dist;
                    e[o + 1] -= n[1] * dist;
                    e[o + 2] -= n[2] * dist;
                }
                if dist < d {
                    d = dist;
                }
            }
            return (d, n);
        }

        let capsule = self.kind == ColliderKind::Capsule;
        let oa = self.prev_a;
        let ob = if capsule { self.prev_b } else { self.prev_a };
        let na = self.cur_a;
        let nb = if capsule { self.cur_b } else { self.cur_a };
        let ra = self.world_ra;
        let rb = if capsule { self.world_rb } else { self.world_ra };

        let e0 = [e[0], e[1], e[2]];
        let e1 = [e[3], e[4], e[5]];
        let (mut s, mut t) = if capsule {
            closest_segments(e0, e1, oa, ob)
        } else {
            (segment_param(oa, e0, e1), 0.0)
        };

        let mut cx = e[0] + (e[3] - e[0]) * s;
        let mut cy = e[1] + (e[4] - e[1]) * s;
        let mut cz = e[2] + (e[5] - e[2]) * s;
        let mut vx = cx - (oa[0] + (ob[0] - oa[0]) * t);
        let mut vy = cy - (oa[1] + (ob[1] - oa[1]) * t);
        let mut vz = cz - (oa[2] + (ob[2] - oa[2]) * t);
        let mut clen = (vx * vx + vy * vy + vz * vz).sqrt();
        if clen < 1e-9 {
            return (f64::INFINITY, VEC3_ZERO);
        }
        let mut nx = vx / clen;
        let mut ny = vy / clen;
        let mut nz = vz / clen;

        if capsule && ra != rb {
            let qa = [oa[0] + nx * ra, oa[1] + ny * ra, oa[2] + nz * ra];
            let qb = [ob[0] + nx * rb, ob[1] + ny * rb, ob[2] + nz * rb];
            let st2 = closest_segments(e0, e1, qa, qb);
            s = st2.0;
            t = st2.1;
            cx = e[0] + (e[3] - e[0]) * s;
            cy = e[1] + (e[4] - e[1]) * s;
            cz = e[2] + (e[5] - e[2]) * s;
            vx = cx - (oa[0] + (ob[0] - oa[0]) * t);
            vy = cy - (oa[1] + (ob[1] - oa[1]) * t);
            vz = cz - (oa[2] + (ob[2] - oa[2]) * t);
            clen = (vx * vx + vy * vy + vz * vz).sqrt();
            if clen < 1e-9 {
                return (f64::INFINITY, VEC3_ZERO);
            }
            nx = vx / clen;
            ny = vy / clen;
            nz = vz / clen;
        }

        let out_n = [nx, ny, nz];
        let dbx = (na[0] - oa[0]) + ((nb[0] - ob[0]) - (na[0] - oa[0])) * t;
        let dby = (na[1] - oa[1]) + ((nb[1] - ob[1]) - (na[1] - oa[1])) * t;
        let dbz = (na[2] - oa[2]) + ((nb[2] - ob[2]) - (na[2] - oa[2])) * t;
        let thickness = r0 + (r1 - r0) * s + ra + (rb - ra) * t;
        if clen - (nx * dbx + ny * dby + nz * dbz) > thickness + cfr {
            return (f64::INFINITY, out_n);
        }
        let l = nx * (cx - (na[0] + (nb[0] - na[0]) * t))
            + ny * (cy - (na[1] + (nb[1] - na[1]) * t))
            + nz * (cz - (na[2] + (nb[2] - na[2]) * t));
        if l > thickness {
            return (l - thickness, out_n);
        }
        let c_val = thickness - l;
        let b0 = 1.0 - s;
        let b1 = s;
        let sum_sq = b0 * b0 + b1 * b1;
        if sum_sq == 0.0 {
            return (f64::INFINITY, out_n);
        }
        let k0 = (b0 * c_val) / sum_sq;
        let k1 = (b1 * c_val) / sum_sq;
        e[0] += nx * k0;
        e[1] += ny * k0;
        e[2] += nz * k0;
        e[3] += nx * k1;
        e[4] += ny * k1;
        e[5] += nz * k1;
        (-c_val, out_n)
    }

    pub fn reset_prev(&mut self) {
        self.has_prev = false;
    }

    /// Moves every pose it remembers by a rigid motion of the world (`rot` then `vec`): the body put down somewhere else
    /// with nothing else changed (cloth.ts PbdCollider.rebase). The next frame's pose, moved the same, is no jump.
    pub fn rebase(&mut self, rot: Quat, vec: Vec3) {
        let p = |v: Vec3| v3_add(q_rotate(rot, v), vec);
        self.world_a = p(self.world_a);
        self.world_b = p(self.world_b);
        self.last_a = p(self.last_a);
        self.cur_a = p(self.cur_a);
        self.cur_b = p(self.cur_b);
        self.prev_a = p(self.prev_a);
        self.prev_b = p(self.prev_b);
        self.world_normal = q_rotate(rot, self.world_normal);
        self.cur_normal = q_rotate(rot, self.cur_normal);
        self.world_q = q_mul(rot, self.world_q);
        self.last_q = q_mul(rot, self.last_q);
        self.prev_q = q_mul(rot, self.prev_q);
        self.cur_q = q_mul(rot, self.cur_q);
    }
}
