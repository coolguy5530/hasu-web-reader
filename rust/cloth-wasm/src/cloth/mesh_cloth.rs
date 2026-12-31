//! MeshCloth (`type: "mesh"`) pose capture, Mueller 2016 polar rotations, and build-pose relief.

use super::math::{
    Mat4, Quat, VEC3_ZERO, Vec3, mat3_from_quat, mat4_decompose, mat4_extract_rotation_quat,
    mat4_from_f32_slice, mat4_mul, mat4_scale_x_or_one, mat4_transform_point, q_from_axis_angle,
    q_from_rot_mat3, q_inv, q_mul, q_normalize, v3_add, v3_scale,
};
use super::solver::{DRAPE_RELIEF, PbdParticleSystem};

pub(super) struct ControlSkinBind {
    pub(super) j: [usize; 4],
    pub(super) w: [f64; 4],
    pub(super) rest_local_pos: Vec3,
    pub(super) rest_local_normal: Vec3,
    pub(super) custom: bool,
}

pub struct MeshTarget {
    pub skeleton_bone_node_indices: Vec<usize>,
    pub(super) bone_inv_bind_mats: Vec<Mat4>,
    pub bone_mats: Vec<f64>,
    pub rest_pos: Vec<f32>,
    pub out_pos: Vec<f32>,
    pub(super) active_verts: Vec<usize>,
    pub(super) skin_bone: Vec<usize>,
    pub(super) skin_w: Vec<f64>,
    pub(super) w_start: Vec<usize>,
    pub(super) w_idx: Vec<usize>,
    pub(super) w_val: Vec<f64>,
    pub(super) w_off: Option<Vec<f64>>,
    pub(super) build_off: Option<Vec<f64>>,
    pub(super) can_drape: Option<Vec<u8>>,
}

impl MeshTarget {
    pub fn update_bone_mats(&mut self, node_mats: &[f32]) {
        for (b, &ni) in self.skeleton_bone_node_indices.iter().enumerate() {
            let wm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
            let prod = mat4_mul(&wm, &self.bone_inv_bind_mats[b]);
            let dst = b * 16;
            self.bone_mats[dst..dst + 16].copy_from_slice(&prod);
        }
    }

    pub fn restore_rest(&mut self) {
        self.out_pos.copy_from_slice(&self.rest_pos);
    }
}

pub struct MeshClothSim {
    pub sys: PbdParticleSystem,
    pub body_scale_ratio: f64,
    pub after_bones: bool,
    pub(super) control_binds: Vec<ControlSkinBind>,
    pub targets: Vec<MeshTarget>,
    pub(super) adj: Vec<Vec<usize>>,
    pub(super) rot: Vec<f64>,
    pub(super) rot_mat: Vec<f64>,

    // Seated drape build pose & relief rotations
    pub(super) build_pos: Option<Vec<f64>>,
    pub(super) rot_b: Option<Vec<f64>>,
    pub(super) rot_mat_b: Vec<f64>,
    pub(super) host_build_rot: Quat,
    pub(super) host_build_scale: f64,
    pub(super) seed_b: bool,

    // Custom skinning
    pub(super) custom_bone_node_indices: Vec<usize>,
    pub(super) custom_rest_inv: Vec<Mat4>,
    pub(super) custom_mats: Vec<f64>,
    pub(super) custom_turn: Vec<f64>,
    pub(super) custom_p: Vec<u8>,
    pub(super) custom_build_scale: f64,
    pub(super) custom_scale: f64,
}


impl MeshClothSim {
    /// The cloth moved by a rigid motion of the world (PbdParticleSystem::rebase), and each particle's rotation from its
    /// animated neighbourhood to its simulated one with it (both turned: conjugated), the build pose's from it (turned).
    pub fn rebase(&mut self, rot: Quat, vec: Vec3) {
        self.sys.rebase(rot, vec);
        let inv = q_inv(rot);
        let turn = |a: &mut [f64], conj: bool| {
            let mut o = 0usize;
            while o + 3 < a.len() {
                let mut q = q_mul(rot, [a[o], a[o + 1], a[o + 2], a[o + 3]]);
                if conj {
                    q = q_mul(q, inv);
                }
                a[o] = q[0];
                a[o + 1] = q[1];
                a[o + 2] = q[2];
                a[o + 3] = q[3];
                o += 4;
            }
        };
        turn(&mut self.rot, true);
        if let Some(rb) = self.rot_b.as_mut() {
            turn(rb, false);
        }
    }

    pub fn capture_anim(&mut self, node_mats: &[f32]) {
        if self.targets.is_empty() {
            return;
        }
        self.targets[0].update_bone_mats(node_mats);
        for k in 0..self.custom_bone_node_indices.len() {
            let ni = self.custom_bone_node_indices[k];
            let wm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
            let prod = mat4_mul(&wm, &self.custom_rest_inv[k]);
            let dst = k * 16;
            self.custom_mats[dst..dst + 16].copy_from_slice(&prod);
        }
        if !self.custom_bone_node_indices.is_empty() {
            let hm = mat4_from_f32_slice(
                &node_mats[self.sys.host_node_idx * 16..self.sys.host_node_idx * 16 + 16],
            );
            self.custom_scale = mat4_scale_x_or_one(&hm) / self.custom_build_scale;
        }

        let mesh_mats = &self.targets[0].bone_mats;
        for i in 0..self.control_binds.len() {
            let cb = &self.control_binds[i];
            let bm = if cb.custom {
                &self.custom_mats
            } else {
                mesh_mats
            };
            let o0 = cb.j[0] * 16;
            let o1 = cb.j[1] * 16;
            let o2 = cb.j[2] * 16;
            let o3 = cb.j[3] * 16;
            let w0 = cb.w[0];
            let w1 = cb.w[1];
            let w2 = cb.w[2];
            let w3 = cb.w[3];

            let m00 = bm[o0] * w0 + bm[o1] * w1 + bm[o2] * w2 + bm[o3] * w3;
            let m10 = bm[o0 + 1] * w0 + bm[o1 + 1] * w1 + bm[o2 + 1] * w2 + bm[o3 + 1] * w3;
            let m20 = bm[o0 + 2] * w0 + bm[o1 + 2] * w1 + bm[o2 + 2] * w2 + bm[o3 + 2] * w3;
            let m01 = bm[o0 + 4] * w0 + bm[o1 + 4] * w1 + bm[o2 + 4] * w2 + bm[o3 + 4] * w3;
            let m11 = bm[o0 + 5] * w0 + bm[o1 + 5] * w1 + bm[o2 + 5] * w2 + bm[o3 + 5] * w3;
            let m21 = bm[o0 + 6] * w0 + bm[o1 + 6] * w1 + bm[o2 + 6] * w2 + bm[o3 + 6] * w3;
            let m02 = bm[o0 + 8] * w0 + bm[o1 + 8] * w1 + bm[o2 + 8] * w2 + bm[o3 + 8] * w3;
            let m12 = bm[o0 + 9] * w0 + bm[o1 + 9] * w1 + bm[o2 + 9] * w2 + bm[o3 + 9] * w3;
            let m22 = bm[o0 + 10] * w0 + bm[o1 + 10] * w1 + bm[o2 + 10] * w2 + bm[o3 + 10] * w3;
            let tx = bm[o0 + 12] * w0 + bm[o1 + 12] * w1 + bm[o2 + 12] * w2 + bm[o3 + 12] * w3;
            let ty = bm[o0 + 13] * w0 + bm[o1 + 13] * w1 + bm[o2 + 13] * w2 + bm[o3 + 13] * w3;
            let tz = bm[o0 + 14] * w0 + bm[o1 + 14] * w1 + bm[o2 + 14] * w2 + bm[o3 + 14] * w3;

            let lx = cb.rest_local_pos[0];
            let ly = cb.rest_local_pos[1];
            let lz = cb.rest_local_pos[2];
            let o = i * 3;
            self.sys.anim_pos[o] = m00 * lx + m01 * ly + m02 * lz + tx;
            self.sys.anim_pos[o + 1] = m10 * lx + m11 * ly + m12 * lz + ty;
            self.sys.anim_pos[o + 2] = m20 * lx + m21 * ly + m22 * lz + tz;

            // Gram-Schmidt orthonormalization on x and y columns
            let mut ax = m00;
            let mut ay = m10;
            let mut az = m20;
            let al = (ax * ax + ay * ay + az * az).sqrt();
            if al > 1e-8 {
                ax /= al;
                ay /= al;
                az /= al;
                let ab = ax * m01 + ay * m11 + az * m21;
                let mut bx = m01 - ab * ax;
                let mut by = m11 - ab * ay;
                let mut bz = m21 - ab * az;
                let bl = (bx * bx + by * by + bz * bz).sqrt();
                if bl > 1e-8 {
                    bx /= bl;
                    by /= bl;
                    bz /= bl;
                    let cx = ay * bz - az * by;
                    let cy = az * bx - ax * bz;
                    let cz = ax * by - ay * bx;
                    let rq = q_from_rot_mat3(ax, bx, cx, ay, by, cy, az, bz, cz);
                    let q4 = i * 4;
                    self.sys.anim_rot[q4] = rq[0];
                    self.sys.anim_rot[q4 + 1] = rq[1];
                    self.sys.anim_rot[q4 + 2] = rq[2];
                    self.sys.anim_rot[q4 + 3] = rq[3];
                    if cb.custom {
                        let r9 = i * 9;
                        self.custom_turn[r9] = ax;
                        self.custom_turn[r9 + 1] = bx;
                        self.custom_turn[r9 + 2] = cx;
                        self.custom_turn[r9 + 3] = ay;
                        self.custom_turn[r9 + 4] = by;
                        self.custom_turn[r9 + 5] = cy;
                        self.custom_turn[r9 + 6] = az;
                        self.custom_turn[r9 + 7] = bz;
                        self.custom_turn[r9 + 8] = cz;
                    }
                }
            }

            let nx = cb.rest_local_normal[0];
            let ny = cb.rest_local_normal[1];
            let nz = cb.rest_local_normal[2];
            let wnx = m00 * nx + m01 * ny + m02 * nz;
            let wny = m10 * nx + m11 * ny + m12 * nz;
            let wnz = m20 * nx + m21 * ny + m22 * nz;
            let nl_raw = (wnx * wnx + wny * wny + wnz * wnz).sqrt();
            let nl = if nl_raw != 0.0 { nl_raw } else { 1.0 };
            self.sys.anim_normal[o] = wnx / nl;
            self.sys.anim_normal[o + 1] = wny / nl;
            self.sys.anim_normal[o + 2] = wnz / nl;
        }
    }

    pub fn reset_rotations(&mut self) {
        let mut i = 0usize;
        while i + 3 < self.rot.len() {
            self.rot[i] = 0.0;
            self.rot[i + 1] = 0.0;
            self.rot[i + 2] = 0.0;
            self.rot[i + 3] = 1.0;
            i += 4;
        }
        self.seed_b = true;
    }

    pub fn update_rotations(&mut self, host_mat: &Mat4) {
        let count = self.sys.count;
        if self.rot_mat.len() != count * 9 {
            self.rot_mat.resize(count * 9, 0.0);
        }
        for i in 0..count {
            let q4 = i * 4;
            if self.sys.inv_mass[i] == 0.0 {
                self.rot[q4] = 0.0;
                self.rot[q4 + 1] = 0.0;
                self.rot[q4 + 2] = 0.0;
                self.rot[q4 + 3] = 1.0;
            } else {
                fit_rotation(i, &self.adj[i], &self.sys.disp, &self.sys.anim_pos, &mut self.rot);
            }
            let m3 = mat3_from_quat([
                self.rot[q4],
                self.rot[q4 + 1],
                self.rot[q4 + 2],
                self.rot[q4 + 3],
            ]);
            self.rot_mat[i * 9..i * 9 + 9].copy_from_slice(&m3);
        }

        let build_pos = match &self.build_pos {
            Some(bp) => bp,
            None => return,
        };
        let rot_b = match &mut self.rot_b {
            Some(rb) => rb,
            None => return,
        };
        if self.seed_b {
            self.seed_b = false;
            let qb = q_mul(mat4_extract_rotation_quat(host_mat), q_inv(self.host_build_rot));
            for i in 0..count {
                rot_b[i * 4] = qb[0];
                rot_b[i * 4 + 1] = qb[1];
                rot_b[i * 4 + 2] = qb[2];
                rot_b[i * 4 + 3] = qb[3];
            }
        }
        for i in 0..count {
            if self.sys.inv_mass[i] != 0.0 {
                fit_rotation(i, &self.adj[i], &self.sys.disp, build_pos, rot_b);
            }
            let q4 = i * 4;
            let m3 = mat3_from_quat([rot_b[q4], rot_b[q4 + 1], rot_b[q4 + 2], rot_b[q4 + 3]]);
            self.rot_mat_b[i * 9..i * 9 + 9].copy_from_slice(&m3);
        }
    }

    pub fn capture_build_pose(&mut self, node_mats: &[f32]) {
        let count = self.sys.count;
        self.build_pos = Some(self.sys.anim_pos.clone());
        let mut rot_b = vec![0.0_f64; count * 4];
        let mut rot_mat_b = vec![0.0_f64; count * 9];
        for i in 0..count {
            rot_b[i * 4 + 3] = 1.0;
            rot_mat_b[i * 9] = 1.0;
            rot_mat_b[i * 9 + 4] = 1.0;
            rot_mat_b[i * 9 + 8] = 1.0;
        }
        self.rot_b = Some(rot_b);
        self.rot_mat_b = rot_mat_b;

        let hm = mat4_from_f32_slice(
            &node_mats[self.sys.host_node_idx * 16..self.sys.host_node_idx * 16 + 16],
        );
        let (_, hq, hs) = mat4_decompose(&hm);
        self.host_build_rot = hq;
        self.host_build_scale = if hs[0] != 0.0 { hs[0] } else { 1.0 };
        self.seed_b = true;

        let anim_pos = &self.sys.anim_pos;
        let drape_side = self.sys.drape_side.as_deref();

        for t in &mut self.targets {
            t.update_bone_mats(node_mats);
            let na = t.active_verts.len();
            let mut off = vec![0.0_f64; na * 3];
            for k in 0..na {
                let v3 = t.active_verts[k] * 3;
                let k4 = k * 4;
                let rp = [t.rest_pos[v3] as f64, t.rest_pos[v3 + 1] as f64, t.rest_pos[v3 + 2] as f64];
                let mut va = VEC3_ZERO;
                for n_idx in 0..4 {
                    let w = t.skin_w[k4 + n_idx];
                    if w == 0.0 {
                        continue;
                    }
                    let bo = t.skin_bone[k4 + n_idx];
                    let mut bm_arr = [0.0_f64; 16];
                    bm_arr.copy_from_slice(&t.bone_mats[bo..bo + 16]);
                    let vb = mat4_transform_point(&bm_arr, rp);
                    va = v3_add(va, v3_scale(vb, w));
                }
                let mut sw = 0.0;
                let mut vb = VEC3_ZERO;
                for c in t.w_start[k]..t.w_start[k + 1] {
                    let p3 = t.w_idx[c] * 3;
                    let wt = t.w_val[c];
                    vb[0] += wt * anim_pos[p3];
                    vb[1] += wt * anim_pos[p3 + 1];
                    vb[2] += wt * anim_pos[p3 + 2];
                    sw += wt;
                }
                if sw > 0.0 {
                    va = v3_add(va, v3_scale(vb, -1.0 / sw));
                }
                off[k * 3] = va[0];
                off[k * 3 + 1] = va[1];
                off[k * 3 + 2] = va[2];
            }

            let mut mean = vec![0.0_f64; count * 3];
            let mut mw = vec![0.0_f64; count];
            for k in 0..na {
                for c in t.w_start[k]..t.w_start[k + 1] {
                    let p = t.w_idx[c];
                    let wt = t.w_val[c];
                    mean[p * 3] += wt * off[k * 3];
                    mean[p * 3 + 1] += wt * off[k * 3 + 1];
                    mean[p * 3 + 2] += wt * off[k * 3 + 2];
                    mw[p] += wt;
                }
            }
            for p in 0..count {
                if mw[p] > 0.0 {
                    for a in 0..3 {
                        mean[p * 3 + a] /= mw[p];
                    }
                }
            }
            for k in 0..na {
                let mut sx = 0.0;
                let mut sy = 0.0;
                let mut sz = 0.0;
                let mut sw = 0.0;
                for c in t.w_start[k]..t.w_start[k + 1] {
                    let p = t.w_idx[c];
                    let wt = t.w_val[c];
                    sx += wt * mean[p * 3];
                    sy += wt * mean[p * 3 + 1];
                    sz += wt * mean[p * 3 + 2];
                    sw += wt;
                }
                if sw > 0.0 {
                    off[k * 3] -= sx / sw;
                    off[k * 3 + 1] -= sy / sw;
                    off[k * 3 + 2] -= sz / sw;
                }
            }
            for v in &mut off {
                *v *= DRAPE_RELIEF;
            }
            t.build_off = Some(off);

            let mut can = vec![0_u8; na];
            if let Some(ds) = drape_side {
                for k in 0..na {
                    for c in t.w_start[k]..t.w_start[k + 1] {
                        if ds[t.w_idx[c]] >= 0 {
                            can[k] = 1;
                        }
                    }
                }
            }
            t.can_drape = Some(can);
        }
    }


    pub fn restore_meshes(&mut self) {
        for t in &mut self.targets {
            t.restore_rest();
        }
    }
}

/// Mueller et al. 2016 iterative polar rotation extraction for particle `i`.

fn fit_rotation(i: usize, nb: &[usize], pos: &[f64], ref_pos: &[f64], rot: &mut [f64]) {
    let q4 = i * 4;
    let mut cpx = pos[i * 3];
    let mut cpy = pos[i * 3 + 1];
    let mut cpz = pos[i * 3 + 2];
    let mut cax = ref_pos[i * 3];
    let mut cay = ref_pos[i * 3 + 1];
    let mut caz = ref_pos[i * 3 + 2];
    for &j in nb {
        cpx += pos[j * 3];
        cpy += pos[j * 3 + 1];
        cpz += pos[j * 3 + 2];
        cax += ref_pos[j * 3];
        cay += ref_pos[j * 3 + 1];
        caz += ref_pos[j * 3 + 2];
    }
    let inv = 1.0 / (nb.len() + 1) as f64;
    cpx *= inv;
    cpy *= inv;
    cpz *= inv;
    cax *= inv;
    cay *= inv;
    caz *= inv;

    let mut a00 = 0.0;
    let mut a10 = 0.0;
    let mut a20 = 0.0;
    let mut a01 = 0.0;
    let mut a11 = 0.0;
    let mut a21 = 0.0;
    let mut a02 = 0.0;
    let mut a12 = 0.0;
    let mut a22 = 0.0;
    for k in 0..=nb.len() {
        let j = if k == 0 { i } else { nb[k - 1] };
        let px = pos[j * 3] - cpx;
        let py = pos[j * 3 + 1] - cpy;
        let pz = pos[j * 3 + 2] - cpz;
        let ax = ref_pos[j * 3] - cax;
        let ay = ref_pos[j * 3 + 1] - cay;
        let az = ref_pos[j * 3 + 2] - caz;
        a00 += px * ax;
        a10 += py * ax;
        a20 += pz * ax;
        a01 += px * ay;
        a11 += py * ay;
        a21 += pz * ay;
        a02 += px * az;
        a12 += py * az;
        a22 += pz * az;
    }

    let mut qa = [rot[q4], rot[q4 + 1], rot[q4 + 2], rot[q4 + 3]];
    for _ in 0..6 {
        // Row-major m3; col 0 = [m[0], m[3], m[6]], col 1 = [m[1], m[4], m[7]], col 2 = [m[2], m[5], m[8]]
        let m = mat3_from_quat(qa);
        let ox = (m[3] * a20 - m[6] * a10) + (m[4] * a21 - m[7] * a11) + (m[5] * a22 - m[8] * a12);
        let oy = (m[6] * a00 - m[0] * a20) + (m[7] * a01 - m[1] * a21) + (m[8] * a02 - m[2] * a22);
        let oz = (m[0] * a10 - m[3] * a00) + (m[1] * a11 - m[4] * a01) + (m[2] * a12 - m[5] * a02);
        let den = (m[0] * a00
            + m[3] * a10
            + m[6] * a20
            + m[1] * a01
            + m[4] * a11
            + m[7] * a21
            + m[2] * a02
            + m[5] * a12
            + m[8] * a22)
            .abs()
            + 1e-9;
        let wx = ox / den;
        let wy = oy / den;
        let wz = oz / den;
        let w = (wx * wx + wy * wy + wz * wz).sqrt();
        if w < 1e-9 {
            break;
        }
        let qb = q_from_axis_angle([wx / w, wy / w, wz / w], w);
        qa = q_normalize(q_mul(qb, qa));
    }
    rot[q4] = qa[0];
    rot[q4 + 1] = qa[1];
    rot[q4 + 2] = qa[2];
    rot[q4 + 3] = qa[3];
}
