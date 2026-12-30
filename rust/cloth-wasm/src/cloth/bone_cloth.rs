//! BoneCloth (`type: "bone"`) runtime pose capture, line/triangle rotations, and local transform output.

use super::config::BoneEntryInit;
use super::math::{
    Mat4, Quat, VEC3_ZERO, Vec3, from_to_scaled, mat4_extract_rotation_quat, mat4_from_f32_slice,
    mat4_invert, mat4_scale_x_or_one, mat4_transform_point, mat4_transform_upper3, mirror_q,
    q_from_basis, q_from_unit_vectors, q_inv, q_mul, q_rotate, q_slerp, v3_add, v3_cross, v3_dot,
    v3_len, v3_len_sq, v3_normalize, v3_scale, v3_sub, mat4_mul,
};
use super::solver::PbdParticleSystem;


pub(super) struct TriangleRotData {
    pub(super) map: Vec<i32>,
    pub(super) tri: Vec<i32>,
    pub(super) uv: Vec<f64>,
    pub(super) index: Vec<i32>,
    pub(super) data: Vec<u32>,
    pub(super) post: Vec<Quat>,
    pub(super) tn: Vec<f64>,
    pub(super) tt: Vec<f64>,
    pub(super) pos: Vec<f64>,
}

pub(super) struct BoneCustomSkin {
    pub(super) bone_node_indices: Vec<usize>,
    pub(super) rest_inv: Vec<Mat4>,
    pub(super) mats: Vec<Mat4>,
    pub(super) idx: Vec<i32>,
    pub(super) w: Vec<f64>,
    pub(super) pos: Vec<f64>,
    pub(super) nor: Vec<f64>,
    pub(super) tan: Vec<f64>,
}

pub struct BoneClothSim {
    pub sys: PbdParticleSystem,
    pub body_scale_ratio: f64,
    pub entries: Vec<BoneEntryInit>,
    pub bone_parent: Vec<i32>,
    pub bone_children: Vec<Vec<usize>>,
    pub out_offset: usize,
    pub(super) vertex_to_bone: Vec<f64>,
    pub(super) tri_rot: Option<TriangleRotData>,
    pub(super) normal_local: Vec<f64>,
    pub(super) radial_normals: bool,
    pub(super) skin: Option<BoneCustomSkin>,
    pub(super) rot_work: Vec<f64>,
    pub(super) rot_set: Vec<u8>,
    pub(super) written_flags: Vec<u8>,
}


impl BoneClothSim {
    pub fn capture_anim(&mut self, node_mats: &[f32]) {
        if let Some(sk) = self.skin.as_mut() {
            for k in 0..sk.bone_node_indices.len() {
                let ni = sk.bone_node_indices[k];
                let bm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                sk.mats[k] = mat4_mul(&bm, &sk.rest_inv[k]);
            }
        }
        let host_off = self.sys.host_node_idx * 16;
        let host_x = node_mats[host_off + 12] as f64;
        let host_z = node_mats[host_off + 14] as f64;

        for i in 0..self.entries.len() {
            let o = i * 3;
            let q = i * 4;
            let custom_skinned = match &self.skin {
                Some(sk) => sk.idx[i * 4] >= 0,
                None => false,
            };
            if custom_skinned {
                self.skin_particle(i);
            } else {
                let ni = self.entries[i].node_idx;
                let m = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                self.sys.anim_pos[o] = m[12];
                self.sys.anim_pos[o + 1] = m[13];
                self.sys.anim_pos[o + 2] = m[14];
                let rq = mat4_extract_rotation_quat(&m);
                self.sys.anim_rot[q] = rq[0];
                self.sys.anim_rot[q + 1] = rq[1];
                self.sys.anim_rot[q + 2] = rq[2];
                self.sys.anim_rot[q + 3] = rq[3];
            }
            if self.radial_normals {
                let nx = self.sys.anim_pos[o] - host_x;
                let nz = self.sys.anim_pos[o + 2] - host_z;
                let nl = (nx * nx + nz * nz).sqrt();
                if nl > 1e-4 {
                    self.sys.anim_normal[o] = nx / nl;
                    self.sys.anim_normal[o + 1] = 0.0;
                    self.sys.anim_normal[o + 2] = nz / nl;
                } else {
                    self.sys.anim_normal[o] = 0.0;
                    self.sys.anim_normal[o + 1] = 0.0;
                    self.sys.anim_normal[o + 2] = 0.0;
                }
                continue;
            }
            let ar = [
                self.sys.anim_rot[q],
                self.sys.anim_rot[q + 1],
                self.sys.anim_rot[q + 2],
                self.sys.anim_rot[q + 3],
            ];
            let wn = q_rotate(
                ar,
                [
                    self.normal_local[o],
                    self.normal_local[o + 1],
                    self.normal_local[o + 2],
                ],
            );
            self.sys.anim_normal[o] = wn[0];
            self.sys.anim_normal[o + 1] = wn[1];
            self.sys.anim_normal[o + 2] = wn[2];
        }
    }

    fn skin_particle(&mut self, i: usize) {
        let sk = self.skin.as_ref().unwrap();
        let o = i * 3;
        let q = i * 4;
        let rp = [sk.pos[o], sk.pos[o + 1], sk.pos[o + 2]];
        let rn = [sk.nor[o], sk.nor[o + 1], sk.nor[o + 2]];
        let rt = [sk.tan[o], sk.tan[o + 1], sk.tan[o + 2]];
        let mut px = 0.0;
        let mut py = 0.0;
        let mut pz = 0.0;
        let mut nv = VEC3_ZERO;
        let mut tv = VEC3_ZERO;

        for j in 0..4 {
            let k = sk.idx[i * 4 + j];
            if k < 0 {
                continue;
            }
            let ku = k as usize;
            let wj = sk.w[i * 4 + j];
            let m = &sk.mats[ku];
            let tp = mat4_transform_point(m, rp);
            px += tp[0] * wj;
            py += tp[1] * wj;
            pz += tp[2] * wj;
            let tn = mat4_transform_upper3(m, rn);
            nv = v3_add(nv, v3_scale(tn, wj));
            let tt = mat4_transform_upper3(m, rt);
            tv = v3_add(tv, v3_scale(tt, wj));
        }

        self.sys.anim_pos[o] = px;
        self.sys.anim_pos[o + 1] = py;
        self.sys.anim_pos[o + 2] = pz;

        tv = v3_normalize(tv);
        let x = v3_normalize(v3_cross(nv, tv));
        nv = v3_cross(tv, x);
        let v2b = [
            self.vertex_to_bone[q],
            self.vertex_to_bone[q + 1],
            self.vertex_to_bone[q + 2],
            self.vertex_to_bone[q + 3],
        ];
        let rq = q_mul(q_from_basis(x, nv, tv), v2b);
        self.sys.anim_rot[q] = rq[0];
        self.sys.anim_rot[q + 1] = rq[1];
        self.sys.anim_rot[q + 2] = rq[2];
        self.sys.anim_rot[q + 3] = rq[3];
    }

    #[inline]
    fn shown_pos(&self, j: usize, blend: f64) -> Vec3 {
        let o = j * 3;
        let d = [self.sys.disp[o], self.sys.disp[o + 1], self.sys.disp[o + 2]];
        if blend < 1.0 {
            let a = [
                self.sys.anim_pos[o],
                self.sys.anim_pos[o + 1],
                self.sys.anim_pos[o + 2],
            ];
            let s = 1.0 - blend;
            return [
                d[0] + (a[0] - d[0]) * s,
                d[1] + (a[1] - d[1]) * s,
                d[2] + (a[2] - d[2]) * s,
            ];
        }
        d
    }

    /// Computes per-bone solved outputs into `bone_out` (8 f32s per bone: `[px, py, pz, qx, qy, qz, qw, flag]`).
    /// Flags: 0 = skip, 1 = local quat only, 2 = local pos+quat, 3 = world quat only, 4 = world pos+quat.
    pub fn solve_bones_output(&mut self, node_mats: &[f32], bone_out: &mut [f32]) {
        let blend = self.sys.shown_weight();
        let n = self.entries.len();
        self.rot_set.fill(0);
        self.written_flags.fill(0);
        let avg_interp = self.sys.cfg.rotational_interpolation.clamp(0.0, 1.0);
        let root_interp = self.sys.cfg.root_rotation.clamp(0.0, 1.0);

        for i in 0..n {
            let q = i * 4;
            let mut r = if self.rot_set[i] != 0 {
                [
                    self.rot_work[q],
                    self.rot_work[q + 1],
                    self.rot_work[q + 2],
                    self.rot_work[q + 3],
                ]
            } else {
                [
                    self.sys.anim_rot[q],
                    self.sys.anim_rot[q + 1],
                    self.sys.anim_rot[q + 2],
                    self.sys.anim_rot[q + 3],
                ]
            };

            if !self.bone_children[i].is_empty() {
                let ni = self.entries[i].node_idx;
                let nm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                let sc = mat4_scale_x_or_one(&nm);
                let mut ctv = VEC3_ZERO;
                let mut cv = VEC3_ZERO;
                for &c in &self.bone_children[i] {
                    let tv = q_rotate(r, v3_scale(self.entries[c].rest_local_pos, sc));
                    ctv = v3_add(ctv, tv);
                    if self.sys.inv_mass[c] != 0.0 {
                        let vg = [
                            self.sys.disp[c * 3] - self.sys.disp[i * 3],
                            self.sys.disp[c * 3 + 1] - self.sys.disp[i * 3 + 1],
                            self.sys.disp[c * 3 + 2] - self.sys.disp[i * 3 + 2],
                        ];
                        cv = v3_add(cv, vg);
                        let mut qb = q_mul(r, self.entries[c].rest_local_q);
                        if v3_len_sq(tv) > 1e-12 && v3_len_sq(vg) > 1e-12 {
                            let qc = q_from_unit_vectors(v3_normalize(tv), v3_normalize(vg));
                            qb = q_mul(qc, qb);
                        }
                        let cq = c * 4;
                        self.rot_work[cq] = qb[0];
                        self.rot_work[cq + 1] = qb[1];
                        self.rot_work[cq + 2] = qb[2];
                        self.rot_work[cq + 3] = qb[3];
                        self.rot_set[c] = 1;
                    } else {
                        cv = v3_add(cv, tv);
                    }
                }
                if v3_len_sq(ctv) > 1e-12 && v3_len_sq(cv) > 1e-12 {
                    let interp = if self.sys.inv_mass[i] != 0.0 {
                        avg_interp
                    } else {
                        root_interp
                    };
                    let qb = from_to_scaled(v3_normalize(ctv), v3_normalize(cv), interp);
                    r = q_mul(qb, r);
                }
            }

            if blend < 1.0 {
                let anim_r = [
                    self.sys.anim_rot[q],
                    self.sys.anim_rot[q + 1],
                    self.sys.anim_rot[q + 2],
                    self.sys.anim_rot[q + 3],
                ];
                r = q_slerp(anim_r, r, blend);
            }
            self.rot_work[q] = r[0];
            self.rot_work[q + 1] = r[1];
            self.rot_work[q + 2] = r[2];
            self.rot_work[q + 3] = r[3];
        }

        if self.tri_rot.is_some() {
            self.apply_triangle_rotations(blend);
        }

        for i in 0..n {
            let out_base = (self.out_offset + i) * 8;
            let e = &self.entries[i];
            if e.parent_node_idx < 0 {
                bone_out[out_base + 7] = 0.0;
                continue;
            }
            let moves = self.sys.inv_mass[i] != 0.0;
            if moves && self.sys.parent_idx[i] < 0 {
                bone_out[out_base + 7] = 0.0;
                continue;
            }
            if !moves && self.bone_children[i].is_empty() {
                bone_out[out_base + 7] = 0.0;
                continue;
            }
            self.written_flags[i] = 1;

            let world_rot = [
                self.rot_work[i * 4],
                self.rot_work[i * 4 + 1],
                self.rot_work[i * 4 + 2],
                self.rot_work[i * 4 + 3],
            ];
            let p = self.bone_parent[i];

            if p < 0 && e.parent_driven_by_earlier {
                // Rare nested BoneCloth: let TS convert from updated parent.matrixWorld
                let sp = self.shown_pos(i, blend);
                bone_out[out_base] = sp[0] as f32;
                bone_out[out_base + 1] = sp[1] as f32;
                bone_out[out_base + 2] = sp[2] as f32;
                bone_out[out_base + 3] = world_rot[0] as f32;
                bone_out[out_base + 4] = world_rot[1] as f32;
                bone_out[out_base + 5] = world_rot[2] as f32;
                bone_out[out_base + 6] = world_rot[3] as f32;
                bone_out[out_base + 7] = if moves { 4.0 } else { 3.0 };
                continue;
            }

            if moves && p >= 0 {
                let pu = p as usize;
                let p_rot = [
                    self.rot_work[pu * 4],
                    self.rot_work[pu * 4 + 1],
                    self.rot_work[pu * 4 + 2],
                    self.rot_work[pu * 4 + 3],
                ];
                let qb = q_inv(p_rot);
                let p_ni = self.entries[pu].node_idx;
                let pm = mat4_from_f32_slice(&node_mats[p_ni * 16..p_ni * 16 + 16]);
                let sc = mat4_scale_x_or_one(&pm);
                let delta = v3_sub(self.shown_pos(i, blend), self.shown_pos(pu, blend));
                let local_p = v3_scale(q_rotate(qb, delta), 1.0 / sc);
                let local_q = q_mul(qb, world_rot);
                bone_out[out_base] = local_p[0] as f32;
                bone_out[out_base + 1] = local_p[1] as f32;
                bone_out[out_base + 2] = local_p[2] as f32;
                bone_out[out_base + 3] = local_q[0] as f32;
                bone_out[out_base + 4] = local_q[1] as f32;
                bone_out[out_base + 5] = local_q[2] as f32;
                bone_out[out_base + 6] = local_q[3] as f32;
                bone_out[out_base + 7] = 2.0;
            } else {
                let parent_mat_idx = e.parent_node_idx as usize;
                let parent_mat =
                    mat4_from_f32_slice(&node_mats[parent_mat_idx * 16..parent_mat_idx * 16 + 16]);
                let parent_world_q = if p >= 0 && self.written_flags[p as usize] != 0 {
                    let pu = p as usize;
                    [
                        self.rot_work[pu * 4],
                        self.rot_work[pu * 4 + 1],
                        self.rot_work[pu * 4 + 2],
                        self.rot_work[pu * 4 + 3],
                    ]
                } else {
                    mat4_extract_rotation_quat(&parent_mat)
                };
                let qb = q_inv(parent_world_q);
                let local_q = q_mul(qb, world_rot);
                if moves {
                    let inv_pm = mat4_invert(&parent_mat);
                    let local_p = mat4_transform_point(&inv_pm, self.shown_pos(i, blend));
                    bone_out[out_base] = local_p[0] as f32;
                    bone_out[out_base + 1] = local_p[1] as f32;
                    bone_out[out_base + 2] = local_p[2] as f32;
                    bone_out[out_base + 7] = 2.0;
                } else {
                    bone_out[out_base] = 0.0;
                    bone_out[out_base + 1] = 0.0;
                    bone_out[out_base + 2] = 0.0;
                    bone_out[out_base + 7] = 1.0;
                }
                bone_out[out_base + 3] = local_q[0] as f32;
                bone_out[out_base + 4] = local_q[1] as f32;
                bone_out[out_base + 5] = local_q[2] as f32;
                bone_out[out_base + 6] = local_q[3] as f32;
            }
        }
    }

    fn apply_triangle_rotations(&mut self, blend: f64) {
        let tr = match self.tri_rot.as_mut() {
            Some(t) => t,
            None => return,
        };
        let nv = tr.map.len();
        for v in 0..nv {
            let m = tr.map[v];
            if m < 0 {
                continue;
            }
            let i = m as usize;
            tr.pos[v * 3] = -self.sys.disp[i * 3];
            tr.pos[v * 3 + 1] = self.sys.disp[i * 3 + 1];
            tr.pos[v * 3 + 2] = self.sys.disp[i * 3 + 2];
        }

        let nt = tr.tri.len() / 3;
        for t in 0..nt {
            let a = tr.tri[t * 3] as usize;
            let b = tr.tri[t * 3 + 1] as usize;
            let c = tr.tri[t * 3 + 2] as usize;
            if a >= nv || b >= nv || c >= nv || tr.map[a] < 0 || tr.map[b] < 0 || tr.map[c] < 0 {
                continue;
            }
            let bax = tr.pos[b * 3] - tr.pos[a * 3];
            let bay = tr.pos[b * 3 + 1] - tr.pos[a * 3 + 1];
            let baz = tr.pos[b * 3 + 2] - tr.pos[a * 3 + 2];
            let cax = tr.pos[c * 3] - tr.pos[a * 3];
            let cay = tr.pos[c * 3 + 1] - tr.pos[a * 3 + 1];
            let caz = tr.pos[c * 3 + 2] - tr.pos[a * 3 + 2];
            let nx = bay * caz - baz * cay;
            let ny = baz * cax - bax * caz;
            let nz = bax * cay - bay * cax;
            let nl = (nx * nx + ny * ny + nz * nz).sqrt();
            if nl > 1e-8 {
                tr.tn[t * 3] = nx / nl;
                tr.tn[t * 3 + 1] = ny / nl;
                tr.tn[t * 3 + 2] = nz / nl;
            }
            let tbu = tr.uv[b * 2] - tr.uv[a * 2];
            let tbv = tr.uv[b * 2 + 1] - tr.uv[a * 2 + 1];
            let tcu = tr.uv[c * 2] - tr.uv[a * 2];
            let tcv = tr.uv[c * 2 + 1] - tr.uv[a * 2 + 1];
            let mut area = tbu * tcv - tbv * tcu;
            if area == 0.0 {
                area = 1.0;
            }
            let tx = -(bax * tcv - cax * tbv) / area;
            let ty = -(bay * tcv - cay * tbv) / area;
            let tz = -(baz * tcv - caz * tbv) / area;
            let tl = (tx * tx + ty * ty + tz * tz).sqrt();
            if tl > 0.0 {
                tr.tt[t * 3] = tx / tl;
                tr.tt[t * 3 + 1] = ty / tl;
                tr.tt[t * 3 + 2] = tz / tl;
            } else {
                tr.tt[t * 3] = 0.0;
                tr.tt[t * 3 + 1] = 0.0;
                tr.tt[t * 3 + 2] = 0.0;
            }
        }

        for v in 0..nv {
            let m = tr.map[v];
            if m < 0 || v >= tr.index.len() {
                continue;
            }
            let packed = tr.index[v] as u32;
            let cnt = (packed >> 20) as usize;
            let start = (packed & 0xfffff) as usize;
            if cnt == 0 {
                continue;
            }
            let mut nor = VEC3_ZERO;
            let mut tan = VEC3_ZERO;
            for k in 0..cnt {
                if start + k >= tr.data.len() {
                    break;
                }
                let d = tr.data[start + k];
                let flip = d >> 20;
                let t = (d & 0xfffff) as usize;
                if t >= nt {
                    continue;
                }
                let sn = if (flip & 1) != 0 { -1.0 } else { 1.0 };
                let st = if (flip & 2) != 0 { -1.0 } else { 1.0 };
                nor[0] += tr.tn[t * 3] * sn;
                nor[1] += tr.tn[t * 3 + 1] * sn;
                nor[2] += tr.tn[t * 3 + 2] * sn;
                tan[0] += tr.tt[t * 3] * st;
                tan[1] += tr.tt[t * 3 + 1] * st;
                tan[2] += tr.tt[t * 3 + 2] * st;
            }
            let ln = v3_len(nor);
            let lt = v3_len(tan);
            if ln <= 1e-6 || lt <= 1e-6 {
                continue;
            }
            nor = v3_scale(nor, 1.0 / ln);
            tan = v3_scale(tan, 1.0 / lt);
            if v3_dot(nor, tan).abs() >= 1.0 {
                continue;
            }
            let bin = v3_normalize(v3_cross(nor, tan));
            let x = v3_normalize(v3_cross(nor, bin));
            let up = v3_cross(bin, x);
            let mut qa = mirror_q(q_mul(q_from_basis(x, up, bin), tr.post[v]));
            let i = m as usize;
            if blend < 1.0 {
                let anim_r = [
                    self.sys.anim_rot[i * 4],
                    self.sys.anim_rot[i * 4 + 1],
                    self.sys.anim_rot[i * 4 + 2],
                    self.sys.anim_rot[i * 4 + 3],
                ];
                qa = q_slerp(anim_r, qa, blend);
            }
            self.rot_work[i * 4] = qa[0];
            self.rot_work[i * 4 + 1] = qa[1];
            self.rot_work[i * 4 + 2] = qa[2];
            self.rot_work[i * 4 + 3] = qa[3];
        }
    }
}

