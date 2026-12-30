//! MeshCloth per-vertex LBS deformation and inverse-3x3 local writeback.

use super::math::{mat4_from_f32_slice, mat4_scale_x_or_one};
use super::mesh_cloth::MeshClothSim;

impl MeshClothSim {
    pub fn deform_meshes(&mut self, node_mats: &[f32]) {
        let blend = self.sys.shown_weight();
        let pos = &self.sys.disp;
        let anim_pos = &self.sys.anim_pos;
        let rm = &self.rot_mat;
        let use_drape = self.build_pos.is_some() && self.sys.draping;
        let dw = &self.sys.drape_w;
        let rb = &self.rot_mat_b;
        let rs = if use_drape {
            let hm = mat4_from_f32_slice(
                &node_mats[self.sys.host_node_idx * 16..self.sys.host_node_idx * 16 + 16],
            );
            mat4_scale_x_or_one(&hm) / self.host_build_scale
        } else {
            1.0
        };
        let ct = &self.custom_turn;
        let cp = &self.custom_p;
        let cs = self.custom_scale;

        for ti in 0..self.targets.len() {
            if ti > 0 || self.after_bones {
                self.targets[ti].update_bone_mats(node_mats);
            }
            let t = &mut self.targets[ti];
            let bm = &t.bone_mats;
            let rest = &t.rest_pos;
            let dst = &mut t.out_pos;
            let w_off = t.w_off.as_deref();
            let bo = t.build_off.as_deref();
            let can_drape = t.can_drape.as_deref();

            for k in 0..t.active_verts.len() {
                let v = t.active_verts[k];
                let v3 = v * 3;
                let k4 = k * 4;
                let o0 = t.skin_bone[k4];
                let o1 = t.skin_bone[k4 + 1];
                let o2 = t.skin_bone[k4 + 2];
                let o3 = t.skin_bone[k4 + 3];
                let w0 = t.skin_w[k4];
                let w1 = t.skin_w[k4 + 1];
                let w2 = t.skin_w[k4 + 2];
                let w3 = t.skin_w[k4 + 3];

                let m00 = bm[o0] * w0 + bm[o1] * w1 + bm[o2] * w2 + bm[o3] * w3;
                let m10 = bm[o0 + 1] * w0 + bm[o1 + 1] * w1 + bm[o2 + 1] * w2 + bm[o3 + 1] * w3;
                let m20 = bm[o0 + 2] * w0 + bm[o1 + 2] * w1 + bm[o2 + 2] * w2 + bm[o3 + 2] * w3;
                let m01 = bm[o0 + 4] * w0 + bm[o1 + 4] * w1 + bm[o2 + 4] * w2 + bm[o3 + 4] * w3;
                let m11 = bm[o0 + 5] * w0 + bm[o1 + 5] * w1 + bm[o2 + 5] * w2 + bm[o3 + 5] * w3;
                let m21 = bm[o0 + 6] * w0 + bm[o1 + 6] * w1 + bm[o2 + 6] * w2 + bm[o3 + 6] * w3;
                let m02 = bm[o0 + 8] * w0 + bm[o1 + 8] * w1 + bm[o2 + 8] * w2 + bm[o3 + 8] * w3;
                let m12 = bm[o0 + 9] * w0 + bm[o1 + 9] * w1 + bm[o2 + 9] * w2 + bm[o3 + 9] * w3;
                let m22 = bm[o0 + 10] * w0 + bm[o1 + 10] * w1 + bm[o2 + 10] * w2 + bm[o3 + 10] * w3;
                let m03 = bm[o0 + 12] * w0 + bm[o1 + 12] * w1 + bm[o2 + 12] * w2 + bm[o3 + 12] * w3;
                let m13 = bm[o0 + 13] * w0 + bm[o1 + 13] * w1 + bm[o2 + 13] * w2 + bm[o3 + 13] * w3;
                let m23 = bm[o0 + 14] * w0 + bm[o1 + 14] * w1 + bm[o2 + 14] * w2 + bm[o3 + 14] * w3;

                let rx = rest[v3] as f64;
                let ry = rest[v3 + 1] as f64;
                let rz = rest[v3 + 2] as f64;
                let vx = m00 * rx + m01 * ry + m02 * rz + m03;
                let vy = m10 * rx + m11 * ry + m12 * rz + m13;
                let vz = m20 * rx + m21 * ry + m22 * rz + m23;

                let mut tx = 0.0;
                let mut ty = 0.0;
                let mut tz = 0.0;
                for c in t.w_start[k]..t.w_start[k + 1] {
                    let p = t.w_idx[c];
                    let wt = t.w_val[c];
                    let p3 = p * 3;
                    let r9 = p * 9;
                    let mut ux = vx - anim_pos[p3];
                    let mut uy = vy - anim_pos[p3 + 1];
                    let mut uz = vz - anim_pos[p3 + 2];
                    if let Some(wo) = w_off {
                        if cp[p] != 0 {
                            let ox = wo[c * 3] * cs;
                            let oy = wo[c * 3 + 1] * cs;
                            let oz = wo[c * 3 + 2] * cs;
                            ux = ct[r9] * ox + ct[r9 + 1] * oy + ct[r9 + 2] * oz;
                            uy = ct[r9 + 3] * ox + ct[r9 + 4] * oy + ct[r9 + 5] * oz;
                            uz = ct[r9 + 6] * ox + ct[r9 + 7] * oy + ct[r9 + 8] * oz;
                        }
                    }
                    tx += wt * (pos[p3] + rm[r9] * ux + rm[r9 + 1] * uy + rm[r9 + 2] * uz);
                    ty += wt * (pos[p3 + 1] + rm[r9 + 3] * ux + rm[r9 + 4] * uy + rm[r9 + 5] * uz);
                    tz += wt * (pos[p3 + 2] + rm[r9 + 6] * ux + rm[r9 + 7] * uy + rm[r9 + 8] * uz);
                }

                if use_drape {
                    if let (Some(bo_slice), Some(cd)) = (bo, can_drape) {
                        if cd[k] != 0 {
                            let mut d = 0.0;
                            let mut sw = 0.0;
                            let mut cx = 0.0;
                            let mut cy = 0.0;
                            let mut cz = 0.0;
                            let mut r0 = 0.0;
                            let mut r1 = 0.0;
                            let mut r2 = 0.0;
                            let mut r3 = 0.0;
                            let mut r4 = 0.0;
                            let mut r5 = 0.0;
                            let mut r6 = 0.0;
                            let mut r7 = 0.0;
                            let mut r8 = 0.0;
                            for c in t.w_start[k]..t.w_start[k + 1] {
                                let p = t.w_idx[c];
                                let wt = t.w_val[c];
                                let p3 = p * 3;
                                let r9 = p * 9;
                                d += wt * dw[p];
                                sw += wt;
                                cx += wt * pos[p3];
                                cy += wt * pos[p3 + 1];
                                cz += wt * pos[p3 + 2];
                                r0 += wt * rb[r9];
                                r1 += wt * rb[r9 + 1];
                                r2 += wt * rb[r9 + 2];
                                r3 += wt * rb[r9 + 3];
                                r4 += wt * rb[r9 + 4];
                                r5 += wt * rb[r9 + 5];
                                r6 += wt * rb[r9 + 6];
                                r7 += wt * rb[r9 + 7];
                                r8 += wt * rb[r9 + 8];
                            }
                            if d > 0.0 && sw > 0.0 {
                                d /= sw;
                                let k3 = k * 3;
                                let bx = bo_slice[k3] * rs;
                                let by = bo_slice[k3 + 1] * rs;
                                let bz = bo_slice[k3 + 2] * rs;
                                let inv_s = 1.0 / sw;
                                let nx = (cx + r0 * bx + r1 * by + r2 * bz) * inv_s;
                                let ny = (cy + r3 * bx + r4 * by + r5 * bz) * inv_s;
                                let nz = (cz + r6 * bx + r7 * by + r8 * bz) * inv_s;
                                tx += (nx - tx) * d;
                                ty += (ny - ty) * d;
                                tz += (nz - tz) * d;
                            }
                        }
                    }
                }

                let dx = (tx - vx) * blend;
                let dy = (ty - vy) * blend;
                let dz = (tz - vz) * blend;
                if dx * dx + dy * dy + dz * dz < 1e-12 {
                    dst[v3] = rest[v3];
                    dst[v3 + 1] = rest[v3 + 1];
                    dst[v3 + 2] = rest[v3 + 2];
                    continue;
                }

                let c00 = m11 * m22 - m12 * m21;
                let c01 = m02 * m21 - m01 * m22;
                let c02 = m01 * m12 - m02 * m11;
                let det = m00 * c00 + m10 * c01 + m20 * c02;
                if det.abs() < 1e-4 {
                    dst[v3] = rest[v3];
                    dst[v3 + 1] = rest[v3 + 1];
                    dst[v3 + 2] = rest[v3 + 2];
                    continue;
                }
                let inv_d = 1.0 / det;
                let c10 = m12 * m20 - m10 * m22;
                let c11 = m00 * m22 - m02 * m20;
                let c12 = m02 * m10 - m00 * m12;
                let c20 = m10 * m21 - m11 * m20;
                let c21 = m01 * m20 - m00 * m21;
                let c22 = m00 * m11 - m01 * m10;

                dst[v3] = (rx + (c00 * dx + c01 * dy + c02 * dz) * inv_d) as f32;
                dst[v3 + 1] = (ry + (c10 * dx + c11 * dy + c12 * dz) * inv_d) as f32;
                dst[v3 + 2] = (rz + (c20 * dx + c21 * dy + c22 * dz) * inv_d) as f32;
            }
        }
    }

}
