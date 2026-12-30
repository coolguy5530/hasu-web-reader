//! BoneCloth triangle rotation tables, normal/alignment setup, and custom skinning initialization.

use super::bone_cloth::{BoneCustomSkin, TriangleRotData};
use super::config::BoneEntryInit;
use super::math::{
    Mat4, VEC3_ZERO, Vec3, alignment_normals, custom_skinning_weights, mat4_extract_rotation_quat,
    mat4_from_f32_slice, mat4_invert, mat4_position, q_inv, q_mul, q_rotate, v3_add, v3_cross,
    v3_len, v3_len_sq, v3_normalize, v3_scale, v3_sub,
};
use super::solver::PbdParticleSystem;

pub(super) fn setup_triangle_rotations(
    map: &[i32],
    tri: &[i32],
    uv: &[f32],
    nadj: &[f32],
    v2t: &[f32],
    vtri_index: &[i32],
    vtri_data: &[i32],
) -> TriangleRotData {
    let nv = map.len();
    let nt = tri.len() / 3;
    let mut post = Vec::with_capacity(nv);
    for v in 0..nv {
        let qn = [
            nadj[v * 4] as f64,
            nadj[v * 4 + 1] as f64,
            nadj[v * 4 + 2] as f64,
            nadj[v * 4 + 3] as f64,
        ];
        let qv = [
            v2t[v * 4] as f64,
            v2t[v * 4 + 1] as f64,
            v2t[v * 4 + 2] as f64,
            v2t[v * 4 + 3] as f64,
        ];
        post.push(q_mul(qn, qv));
    }
    TriangleRotData {
        map: map.to_vec(),
        tri: tri[..nt * 3].to_vec(),
        uv: uv.iter().map(|&x| x as f64).collect(),
        index: vtri_index.to_vec(),
        data: vtri_data.iter().map(|&x| x as u32).collect(),
        post,
        tn: vec![0.0; nt * 3],
        tt: vec![0.0; nt * 3],
        pos: vec![0.0; nv * 3],
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn setup_normals(
    sys: &PbdParticleSystem,
    entries: &[BoneEntryInit],
    rest_world: &[Vec3],
    tri: Option<&[i32]>,
    map: Option<&[i32]>,
    align_node_idx: i32,
    vertex_to_bone: &[f64],
    node_mats: &[f32],
) -> (Vec<f64>, bool) {
    let n = entries.len();
    let axis = sys.cfg.normal_axis.unwrap_or(1);
    let ax = match axis {
        0 => [-1.0, 0.0, 0.0],
        1 => [0.0, 1.0, 0.0],
        2 => [0.0, 0.0, 1.0],
        3 => [1.0, 0.0, 0.0],
        4 => [0.0, -1.0, 0.0],
        5 => [0.0, 0.0, -1.0],
        _ => [0.0, 1.0, 0.0],
    };
    let mut tri_n: Vec<Option<Vec3>> = vec![None; n];

    if let (Some(tri_slice), Some(map_slice)) = (tri, map) {
        if axis == 1 || axis == 4 {
            let mut sum = vec![VEC3_ZERO; map_slice.len()];
            let mut t = 0usize;
            while t + 2 < tri_slice.len() {
                let ta = tri_slice[t] as usize;
                let tb = tri_slice[t + 1] as usize;
                let tc = tri_slice[t + 2] as usize;
                t += 3;
                if ta >= map_slice.len() || tb >= map_slice.len() || tc >= map_slice.len() {
                    continue;
                }
                let a = map_slice[ta];
                let b = map_slice[tb];
                let c = map_slice[tc];
                if a < 0 || b < 0 || c < 0 {
                    continue;
                }
                let tn = v3_cross(
                    v3_sub(rest_world[b as usize], rest_world[a as usize]),
                    v3_sub(rest_world[c as usize], rest_world[a as usize]),
                );
                let len = v3_len(tn);
                if len < 1e-12 {
                    continue;
                }
                let scaled = v3_scale(tn, -1.0 / len);
                sum[ta] = v3_add(sum[ta], scaled);
                sum[tb] = v3_add(sum[tb], scaled);
                sum[tc] = v3_add(sum[tc], scaled);
            }
            let sign = if axis == 4 { -1.0 } else { 1.0 };
            for (v, &m_idx) in map_slice.iter().enumerate() {
                if m_idx >= 0 && v3_len_sq(sum[v]) > 1e-12 {
                    tri_n[m_idx as usize] = Some(v3_scale(v3_normalize(sum[v]), sign));
                }
            }
        }
    }

    let align_mode = sys.cfg.normal_alignment_mode;
    let aligned = align_mode != 0
        && (align_mode == 1 || align_node_idx >= 0)
        && (axis == 1 || axis == 4);
    if aligned {
        let center = if align_node_idx >= 0 {
            let off = (align_node_idx as usize) * 16;
            let am = mat4_from_f32_slice(&node_mats[off..off + 16]);
            Some(mat4_position(&am))
        } else {
            None
        };
        let moving: Vec<bool> = sys.inv_mass.iter().map(|&w| w != 0.0).collect();
        let mut pairs = Vec::with_capacity(sys.edges.len() * 2);
        for e in &sys.edges {
            pairs.push(e.a);
            pairs.push(e.b);
        }
        let sign = if axis == 4 { -1.0 } else { 1.0 };
        for (i, nv) in alignment_normals(rest_world, center, &moving, &pairs)
            .into_iter()
            .enumerate()
        {
            if let Some(v) = nv {
                tri_n[i] = Some(v3_scale(v, sign));
            }
        }
    }

    let mut normal_local = vec![0.0_f64; n * 3];
    let radial_normals = map.is_none() && !aligned && sys.cfg.connection_mode >= 1;
    for i in 0..n {
        let res = match tri_n[i] {
            Some(tn) => {
                let ni = entries[i].node_idx;
                let nm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                q_rotate(q_inv(mat4_extract_rotation_quat(&nm)), tn)
            }
            None => {
                let v2b = [
                    vertex_to_bone[i * 4],
                    vertex_to_bone[i * 4 + 1],
                    vertex_to_bone[i * 4 + 2],
                    vertex_to_bone[i * 4 + 3],
                ];
                q_rotate(q_inv(v2b), ax)
            }
        };
        normal_local[i * 3] = res[0];
        normal_local[i * 3 + 1] = res[1];
        normal_local[i * 3 + 2] = res[2];
    }

    (normal_local, radial_normals)
}

pub(super) fn setup_custom_skinning(
    bone_node_indices: &[usize],
    entries: &[BoneEntryInit],
    rest_world: &[Vec3],
    inv_mass: &[f64],
    vertex_to_bone: &[f64],
    node_mats: &[f32],
) -> Option<BoneCustomSkin> {
    let bone_positions: Vec<Vec3> = bone_node_indices
        .iter()
        .map(|&ni| {
            let m = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
            mat4_position(&m)
        })
        .collect();
    let (idx, w) = custom_skinning_weights(&bone_positions, rest_world, inv_mass)?;

    let n = entries.len();
    let mut pos = vec![0.0; n * 3];
    let mut nor = vec![0.0; n * 3];
    let mut tan = vec![0.0; n * 3];
    for i in 0..n {
        pos[i * 3] = rest_world[i][0];
        pos[i * 3 + 1] = rest_world[i][1];
        pos[i * 3 + 2] = rest_world[i][2];
        let ni = entries[i].node_idx;
        let nm = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
        let v2b_inv = q_inv([
            vertex_to_bone[i * 4],
            vertex_to_bone[i * 4 + 1],
            vertex_to_bone[i * 4 + 2],
            vertex_to_bone[i * 4 + 3],
        ]);
        let qa = q_mul(mat4_extract_rotation_quat(&nm), v2b_inv);
        let up = q_rotate(qa, [0.0, 1.0, 0.0]);
        let fwd = q_rotate(qa, [0.0, 0.0, 1.0]);
        nor[i * 3] = up[0];
        nor[i * 3 + 1] = up[1];
        nor[i * 3 + 2] = up[2];
        tan[i * 3] = fwd[0];
        tan[i * 3 + 1] = fwd[1];
        tan[i * 3 + 2] = fwd[2];
    }
    let rest_inv: Vec<Mat4> = bone_node_indices
        .iter()
        .map(|&ni| {
            let m = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
            mat4_invert(&m)
        })
        .collect();
    let mats = vec![[0.0; 16]; bone_node_indices.len()];

    Some(BoneCustomSkin {
        bone_node_indices: bone_node_indices.to_vec(),
        rest_inv,
        mats,
        idx,
        w,
        pos,
        nor,
        tan,
    })
}
