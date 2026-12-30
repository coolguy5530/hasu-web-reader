//! MeshCloth proxy normal computation (triangles, baked `nor`, runtime `normalAlignment`).

use super::math::{
    Mat4, VEC3_ZERO, Vec3, alignment_normals, mat4_from_f32_slice, mat4_invert, mat4_position,
    mat4_transform_point, v3_add, v3_cross, v3_len, v3_len_sq, v3_normalize, v3_scale, v3_sub,
};

#[allow(clippy::too_many_arguments)]
pub(super) fn compute_proxy_normals(
    proxy: Option<&super::config::ProxyInit>,
    proxy_map: Option<&[i32]>,
    n: usize,
    align_mode: u8,
    align_node_idx: i32,
    host_mat: &Mat4,
    node_mats: &[f32],
    f32_buf: &[f32],
    i32_buf: &[i32],
) -> Option<Vec<Option<Vec3>>> {
    let px = proxy?;
    let map = proxy_map?;
    let nv = map.len();
    let p_pos = px.pos.read_f32(f32_buf);
    let mut proxy_normals: Option<Vec<Option<Vec3>>> = None;

    let tri = px.tri.read_i32(i32_buf);
    if tri.len() >= 3 {
        let mut acc = vec![VEC3_ZERO; nv];
        let mut t = 0usize;
        while t + 2 < tri.len() {
            let a = tri[t] as usize;
            let b = tri[t + 1] as usize;
            let c = tri[t + 2] as usize;
            t += 3;
            if a >= nv || b >= nv || c >= nv {
                continue;
            }
            let pa = [p_pos[a * 3] as f64, p_pos[a * 3 + 1] as f64, p_pos[a * 3 + 2] as f64];
            let pb = [p_pos[b * 3] as f64, p_pos[b * 3 + 1] as f64, p_pos[b * 3 + 2] as f64];
            let pc = [p_pos[c * 3] as f64, p_pos[c * 3 + 1] as f64, p_pos[c * 3 + 2] as f64];
            let tn = v3_cross(v3_sub(pb, pa), v3_sub(pc, pa));
            let len = v3_len(tn);
            if len < 1e-12 {
                continue;
            }
            let s = v3_scale(tn, -1.0 / len);
            acc[a] = v3_add(acc[a], s);
            acc[b] = v3_add(acc[b], s);
            acc[c] = v3_add(acc[c], s);
        }
        let mut per_p = vec![VEC3_ZERO; n];
        for v in 0..nv {
            let i = map[v];
            if i >= 0 && v3_len_sq(acc[v]) > 1e-12 {
                per_p[i as usize] = v3_add(per_p[i as usize], v3_normalize(acc[v]));
            }
        }
        proxy_normals = Some(
            per_p
                .into_iter()
                .map(|v| {
                    if v3_len_sq(v) > 1e-12 {
                        Some(v3_normalize(v))
                    } else {
                        None
                    }
                })
                .collect(),
        );
    }

    let nor = px.nor.read_f32(f32_buf);
    if nor.len() == nv * 3 {
        let mut per_p = vec![VEC3_ZERO; n];
        for k in 0..nv {
            let i = map[k];
            if i < 0 {
                continue;
            }
            let v = [nor[k * 3] as f64, nor[k * 3 + 1] as f64, nor[k * 3 + 2] as f64];
            if v3_len_sq(v) > 1e-12 {
                per_p[i as usize] = v3_add(per_p[i as usize], v3_normalize(v));
            }
        }
        let prev = proxy_normals.take();
        proxy_normals = Some(
            per_p
                .into_iter()
                .enumerate()
                .map(|(i, v)| {
                    if v3_len_sq(v) > 1e-12 {
                        Some(v3_normalize(v))
                    } else {
                        prev.as_ref().and_then(|p| p[i])
                    }
                })
                .collect(),
        );
    }

    if align_mode != 0 && (align_mode == 1 || align_node_idx >= 0) {
        let points: Vec<Vec3> = (0..nv)
            .map(|k| [p_pos[k * 3] as f64, p_pos[k * 3 + 1] as f64, p_pos[k * 3 + 2] as f64])
            .collect();
        let center = if align_node_idx >= 0 {
            let off = (align_node_idx as usize) * 16;
            let am = mat4_from_f32_slice(&node_mats[off..off + 16]);
            let host_inv = mat4_invert(host_mat);
            Some(mat4_transform_point(&host_inv, mat4_position(&am)))
        } else {
            None
        };
        let p_attr = px.attr.read_i32(i32_buf);
        let moving: Vec<bool> = (0..nv)
            .map(|k| k < p_attr.len() && p_attr[k] != 0 && (p_attr[k] & 2) != 0)
            .collect();
        let p_edges = px.edges.read_i32(i32_buf);
        let edges_u: Vec<usize> = p_edges.iter().map(|&e| e.max(0) as usize).collect();
        let radial = alignment_normals(&points, center, &moving, &edges_u);
        let mut per_p = vec![VEC3_ZERO; n];
        for k in 0..nv {
            let i = map[k];
            if i >= 0 {
                if let Some(rv) = radial[k] {
                    per_p[i as usize] = v3_add(per_p[i as usize], rv);
                }
            }
        }
        let prev = proxy_normals.take();
        proxy_normals = Some(
            per_p
                .into_iter()
                .enumerate()
                .map(|(i, v)| {
                    if v3_len_sq(v) > 1e-12 {
                        Some(v3_normalize(v))
                    } else {
                        prev.as_ref().and_then(|p| p[i])
                    }
                })
                .collect(),
        );
    }

    proxy_normals
}
