//! MeshCloth construction: proxy/selection particles, kNN/BFS topology, and vertex weight binding.

use super::config::MeshClothInit;
use super::math::{
    MAT3_IDENTITY, QUAT_IDENTITY, Vec3, custom_skinning_weights, mat3_mul_vec, mat4_from_f32_slice,
    mat4_invert, mat4_mul, mat4_normal_matrix, mat4_position, mat4_scale_x_or_one,
    mat4_transform_point, v3_dist, v3_dist_sq, v3_normalize, v3_sub,
};
use super::mesh_cloth::{ControlSkinBind, MeshClothSim, MeshTarget};
use super::mesh_normals::compute_proxy_normals;
use super::solver::{EdgeConstraint, PbdParticleSystem, map_proxy};

impl MeshClothSim {
    pub fn new(
        init: MeshClothInit,
        node_count: usize,
        collider_count: usize,
        node_mats: &[f32],
        f32_buf: &[f32],
        i32_buf: &[i32],
    ) -> Option<Self> {
        if init.targets.is_empty() || init.host_node_idx >= node_count {
            return None;
        }
        if init.align_node_idx >= 0 && (init.align_node_idx as usize) >= node_count {
            return None;
        }
        for &ci in &init.collider_indices {
            if ci >= collider_count {
                return None;
            }
        }
        for &ni in &init.skin_bone_node_indices {
            if ni >= node_count {
                return None;
            }
        }
        for t in &init.targets {
            if t.vertex_count == 0 || t.mesh_node_idx >= node_count {
                return None;
            }
            let nb = t.skeleton_bone_node_indices.len();
            if nb == 0 {
                return None;
            }
            for &ni in &t.skeleton_bone_node_indices {
                if ni >= node_count {
                    return None;
                }
            }
            let need_inv = nb.checked_mul(16)?;
            if t.bone_inv_bind_mats.read_f32(f32_buf).len() < need_inv {
                return None;
            }
            let need_pos = t.vertex_count.checked_mul(3)?;
            if t.rest_pos.read_f32(f32_buf).len() < need_pos {
                return None;
            }
            let need_skin = t.vertex_count.checked_mul(4)?;
            let ji_slice = t.skin_indices.read_i32(i32_buf);
            let jw_slice = t.skin_weights.read_f32(f32_buf);
            if ji_slice.len() < need_skin || jw_slice.len() < need_skin {
                return None;
            }
            for &ji in &ji_slice[..need_skin] {
                if ji < 0 || (ji as usize) >= nb {
                    return None;
                }
            }
        }

        let host_mat =
            mat4_from_f32_slice(&node_mats[init.host_node_idx * 16..init.host_node_idx * 16 + 16]);

        let mut rest_world: Vec<Vec3> = Vec::new();
        let mut attrs: Vec<i32> = Vec::new();
        let mut proxy_map: Option<Vec<i32>> = None;

        if let Some(px) = &init.proxy {
            let p_pos = px.pos.read_f32(f32_buf);
            let p_attr = px.attr.read_i32(i32_buf);
            let nv = p_pos.len() / 3;
            let mut map = vec![-1_i32; nv];
            for v in 0..nv {
                if v >= p_attr.len() || p_attr[v] == 0 {
                    continue;
                }
                map[v] = rest_world.len() as i32;
                let wp = mat4_transform_point(
                    &host_mat,
                    [p_pos[v * 3] as f64, p_pos[v * 3 + 1] as f64, p_pos[v * 3 + 2] as f64],
                );
                rest_world.push(wp);
                attrs.push(if (p_attr[v] & 2) != 0 { 2 } else { 1 });
            }
            proxy_map = Some(map);
        } else if let Some(sel) = &init.selection {
            let sp = sel.positions.read_f32(f32_buf);
            let sa = sel.attributes.read_i32(i32_buf);
            let m = sa.len().min(sp.len() / 3);
            for i in 0..m {
                let a = sa[i];
                if a != 1 && a != 2 {
                    continue;
                }
                let wp = mat4_transform_point(
                    &host_mat,
                    [sp[i * 3] as f64, sp[i * 3 + 1] as f64, sp[i * 3 + 2] as f64],
                );
                rest_world.push(wp);
                attrs.push(a);
            }
        }

        let n = rest_world.len();
        let mut sys = PbdParticleSystem::new(n, init.cfg, init.host_node_idx, init.collider_indices);
        for i in 0..n {
            sys.inv_mass[i] = if attrs[i] == 1 { 0.0 } else { 1.0 };
        }

        let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
        let mut nn_dist = vec![0.0_f64; n];
        for i in 0..n {
            let mut best = f64::INFINITY;
            for j in 0..n {
                if i == j {
                    continue;
                }
                let d = v3_dist(rest_world[i], rest_world[j]);
                if d < best {
                    best = d;
                }
            }
            nn_dist[i] = best;
        }
        let mut sorted_nn = nn_dist.clone();
        sorted_nn.sort_by(|a, b| a.total_cmp(b));
        let med_nn = if !sorted_nn.is_empty() && sorted_nn[sorted_nn.len() / 2].is_finite() {
            let v = sorted_nn[sorted_nn.len() / 2];
            if v != 0.0 { v } else { 0.05 }
        } else {
            0.05
        };
        let sel_max_conn = match &init.selection {
            Some(sel) => sel.max_connection_distance,
            None => 0.0,
        };
        let max_edge = (sel_max_conn * 1.35).max(med_nn * 1.9);
        let dist_stiff_v = if sys.cfg.distance.stiffness.v != 0.0 {
            sys.cfg.distance.stiffness.v
        } else {
            0.9
        };
        let dist_stiff = dist_stiff_v.clamp(0.4, 1.0);
        let bend_stiff_v = if sys.cfg.bending.stiffness != 0.0 {
            sys.cfg.bending.stiffness
        } else {
            0.5
        };
        let bend_stiff = (bend_stiff_v * 0.35).clamp(0.0, 0.6);

        let mut edge_seen: Vec<Vec<usize>> = vec![Vec::new(); n];
        let mut add_edge = |sys_edges: &mut Vec<EdgeConstraint>, a: usize, b: usize, stiff: f64, bend: bool| {
            let (lo, hi) = if a < b { (a, b) } else { (b, a) };
            if edge_seen[lo].contains(&hi) {
                return;
            }
            edge_seen[lo].push(hi);
            let len = v3_dist(rest_world[lo], rest_world[hi]);
            if len > 1e-4 {
                sys_edges.push(EdgeConstraint {
                    a: lo,
                    b: hi,
                    rest_len: len,
                    stiffness: stiff,
                    is_parent_child: false,
                    bend,
                });
            }
        };

        if let (Some(px), Some(map)) = (&init.proxy, &proxy_map) {
            let p_edges = px.edges.read_i32(i32_buf);
            let mut k = 0usize;
            while k * 2 + 1 < p_edges.len() {
                let ea = map_proxy(map, p_edges[k * 2]);
                let eb = map_proxy(map, p_edges[k * 2 + 1]);
                k += 1;
                if ea >= 0 && eb >= 0 {
                    add_edge(&mut sys.edges, ea as usize, eb as usize, dist_stiff, false);
                }
            }
            let dist_index = px.dist_index.read_i32(i32_buf);
            let dist_data = px.dist_data.read_i32(i32_buf);
            for (v, &m_idx) in map.iter().enumerate() {
                if m_idx < 0 {
                    continue;
                }
                let i = m_idx as usize;
                let pack = if v < dist_index.len() {
                    dist_index[v] as u32
                } else {
                    0
                };
                let cnt = ((pack >> 20) & 0xfff) as usize;
                let start = (pack & 0xfffff) as usize;
                for k2 in 0..cnt {
                    if start + k2 >= dist_data.len() {
                        break;
                    }
                    let j = map_proxy(map, dist_data[start + k2]);
                    if j >= 0 && j as usize != i && !adj[i].contains(&(j as usize)) {
                        adj[i].push(j as usize);
                    }
                }
            }
            sys.apply_topology(px, map, f32_buf, i32_buf);
        } else {
            for i in 0..n {
                let mut cands: Vec<(usize, f64)> = Vec::new();
                for j in 0..n {
                    if i == j {
                        continue;
                    }
                    let d = v3_dist(rest_world[i], rest_world[j]);
                    if d <= max_edge {
                        cands.push((j, d));
                    }
                }
                cands.sort_by(|a, b| a.1.total_cmp(&b.1));
                for &(j, _) in cands.iter().take(6) {
                    adj[i].push(j);
                    add_edge(&mut sys.edges, i, j, dist_stiff, false);
                }
            }
            if bend_stiff > 0.02 {
                for i in 0..n {
                    for &mid in &adj[i] {
                        for &far in &adj[mid] {
                            if far <= i {
                                continue;
                            }
                            add_edge(&mut sys.edges, i, far, bend_stiff, true);
                        }
                    }
                }
            }
            // BFS from Fixed (1) particles
            let mut dist_hop = vec![-1_i32; n];
            let mut queue: Vec<usize> = Vec::with_capacity(n);
            for i in 0..n {
                if attrs[i] == 1 {
                    dist_hop[i] = 0;
                    sys.root_idx[i] = i as i32;
                    queue.push(i);
                }
            }
            let mut head = 0usize;
            let mut max_hop = 1_i32;
            while head < queue.len() {
                let u = queue[head];
                head += 1;
                for &v in &adj[u] {
                    if dist_hop[v] >= 0 {
                        continue;
                    }
                    dist_hop[v] = dist_hop[u] + 1;
                    if dist_hop[v] > max_hop {
                        max_hop = dist_hop[v];
                    }
                    sys.parent_idx[v] = u as i32;
                    sys.root_idx[v] = sys.root_idx[u];
                    queue.push(v);
                }
            }
            for i in 0..n {
                sys.depth[i] = if dist_hop[i] >= 0 {
                    dist_hop[i] as f64 / max_hop as f64
                } else {
                    1.0
                };
            }
        }

        // Proxy normals (triangles, prebuilt `nor`, runtime `normalAlignment`)
        let proxy_normals = compute_proxy_normals(
            init.proxy.as_ref(),
            proxy_map.as_deref(),
            n,
            sys.cfg.normal_alignment_mode,
            init.align_node_idx,
            &host_mat,
            node_mats,
            f32_buf,
            i32_buf,
        );

        // Bind control particles to nearest rest vertex on target 0
        let t0_init = &init.targets[0];
        let sm_mat = mat4_from_f32_slice(
            &node_mats[t0_init.mesh_node_idx * 16..t0_init.mesh_node_idx * 16 + 16],
        );
        let sm_inv = mat4_invert(&sm_mat);
        let host_to_mesh_normal = mat4_normal_matrix(&mat4_mul(&sm_inv, &host_mat));
        let sm_pos = t0_init.rest_pos.read_f32(f32_buf);
        let sm_norm = t0_init.rest_norm.read_f32(f32_buf);
        let sm_ji = t0_init.skin_indices.read_i32(i32_buf);
        let sm_jw = t0_init.skin_weights.read_f32(f32_buf);
        let vc0 = t0_init.vertex_count;

        let mut sm_world = vec![0.0_f64; vc0 * 3];
        for v in 0..vc0 {
            let wp = mat4_transform_point(
                &sm_mat,
                [sm_pos[v * 3] as f64, sm_pos[v * 3 + 1] as f64, sm_pos[v * 3 + 2] as f64],
            );
            sm_world[v * 3] = wp[0];
            sm_world[v * 3 + 1] = wp[1];
            sm_world[v * 3 + 2] = wp[2];
        }

        let mut control_binds = Vec::with_capacity(n);
        for i in 0..n {
            let rw = rest_world[i];
            let mut best_v = 0usize;
            let mut best_d2 = f64::INFINITY;
            for v in 0..vc0 {
                let dx = sm_world[v * 3] - rw[0];
                let dy = sm_world[v * 3 + 1] - rw[1];
                let dz = sm_world[v * 3 + 2] - rw[2];
                let d2 = dx * dx + dy * dy + dz * dz;
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_v = v;
                }
            }
            let local_p = mat4_transform_point(&sm_inv, rw);
            let local_n = match proxy_normals.as_ref().and_then(|pn| pn[i]) {
                Some(pn) => v3_normalize(mat3_mul_vec(&host_to_mesh_normal, pn)),
                None => {
                    if best_v * 3 + 2 < sm_norm.len() {
                        v3_normalize([
                            sm_norm[best_v * 3] as f64,
                            sm_norm[best_v * 3 + 1] as f64,
                            sm_norm[best_v * 3 + 2] as f64,
                        ])
                    } else {
                        [0.0, 0.0, 1.0]
                    }
                }
            };
            let b4 = best_v * 4;
            control_binds.push(ControlSkinBind {
                j: [
                    sm_ji[b4].max(0) as usize,
                    sm_ji[b4 + 1].max(0) as usize,
                    sm_ji[b4 + 2].max(0) as usize,
                    sm_ji[b4 + 3].max(0) as usize,
                ],
                w: [
                    sm_jw[b4] as f64,
                    sm_jw[b4 + 1] as f64,
                    sm_jw[b4 + 2] as f64,
                    sm_jw[b4 + 3] as f64,
                ],
                rest_local_pos: local_p,
                rest_local_normal: local_n,
                custom: false,
            });
        }

        // Custom skinning
        let mut custom_bone_node_indices = Vec::new();
        let mut custom_rest_inv = Vec::new();
        let mut custom_mats = Vec::new();
        let mut custom_turn = Vec::new();
        let mut custom_p = vec![0_u8; n];
        let mut custom_build_scale = 1.0;

        if !init.skin_bone_node_indices.is_empty() {
            let bone_pos: Vec<Vec3> = init
                .skin_bone_node_indices
                .iter()
                .map(|&ni| {
                    let m = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                    mat4_position(&m)
                })
                .collect();
            if let Some((sw_idx, sw_w)) =
                custom_skinning_weights(&bone_pos, &rest_world, &sys.inv_mass)
            {
                let mesh_to_world_normal = mat4_normal_matrix(&sm_mat);
                for i in 0..n {
                    if sw_idx[i * 4] < 0 {
                        continue;
                    }
                    let cb = &mut control_binds[i];
                    cb.j = [
                        sw_idx[i * 4].max(0) as usize,
                        sw_idx[i * 4 + 1].max(0) as usize,
                        sw_idx[i * 4 + 2].max(0) as usize,
                        sw_idx[i * 4 + 3].max(0) as usize,
                    ];
                    cb.w = [
                        sw_w[i * 4],
                        sw_w[i * 4 + 1],
                        sw_w[i * 4 + 2],
                        sw_w[i * 4 + 3],
                    ];
                    cb.rest_local_pos = rest_world[i];
                    cb.rest_local_normal =
                        v3_normalize(mat3_mul_vec(&mesh_to_world_normal, cb.rest_local_normal));
                    cb.custom = true;
                    custom_p[i] = 1;
                }
                custom_build_scale = mat4_scale_x_or_one(&host_mat);
                custom_rest_inv = init
                    .skin_bone_node_indices
                    .iter()
                    .map(|&ni| {
                        let m = mat4_from_f32_slice(&node_mats[ni * 16..ni * 16 + 16]);
                        mat4_invert(&m)
                    })
                    .collect();
                custom_mats = vec![0.0; init.skin_bone_node_indices.len() * 16];
                custom_turn = vec![0.0; n * 9];
                for i in 0..n {
                    custom_turn[i * 9..i * 9 + 9].copy_from_slice(&MAT3_IDENTITY);
                }
                custom_bone_node_indices = init.skin_bone_node_indices;
            }
        }

        // Bind target meshes
        let influence_cutoff = max_edge * 1.8;
        let influence_cutoff2 = influence_cutoff * influence_cutoff;
        let mut vd2 = vec![0.0_f64; n];
        let mut targets = Vec::with_capacity(init.targets.len());

        for t_init in init.targets {
            let mesh_mat = mat4_from_f32_slice(
                &node_mats[t_init.mesh_node_idx * 16..t_init.mesh_node_idx * 16 + 16],
            );
            let rest_pos_slice = t_init.rest_pos.read_f32(f32_buf);
            let skin_idx_slice = t_init.skin_indices.read_i32(i32_buf);
            let skin_wt_slice = t_init.skin_weights.read_f32(f32_buf);
            let inv_bind_slice = t_init.bone_inv_bind_mats.read_f32(f32_buf);
            let vc = t_init.vertex_count;

            let mut active_verts = Vec::new();
            let mut w_start = vec![0usize];
            let mut w_idx = Vec::new();
            let mut w_val = Vec::new();

            for v in 0..vc {
                let wp = mat4_transform_point(
                    &mesh_mat,
                    [
                        rest_pos_slice[v * 3] as f64,
                        rest_pos_slice[v * 3 + 1] as f64,
                        rest_pos_slice[v * 3 + 2] as f64,
                    ],
                );
                let mut near_d2 = [f64::INFINITY; 4];
                for p in 0..n {
                    let dd = v3_dist_sq(wp, rest_world[p]);
                    vd2[p] = dd;
                    if dd >= near_d2[3] {
                        continue;
                    }
                    let mut k = 3usize;
                    while k > 0 && near_d2[k - 1] > dd {
                        near_d2[k] = near_d2[k - 1];
                        k -= 1;
                    }
                    near_d2[k] = dd;
                }
                if near_d2[0] > influence_cutoff2 {
                    continue;
                }
                let ref_d2 = if near_d2[3].is_finite() {
                    near_d2[3]
                } else {
                    near_d2[0]
                };
                let r2 = 2.56 * ref_d2 + 1e-10;
                let start = w_idx.len();
                let mut wsum = 0.0;
                let mut any_movable = false;
                for p in 0..n {
                    let q = vd2[p] / r2;
                    if q >= 1.0 {
                        continue;
                    }
                    let omq = 1.0 - q;
                    let w = omq * omq * omq;
                    w_idx.push(p);
                    w_val.push(w);
                    wsum += w;
                    if attrs[p] == 2 {
                        any_movable = true;
                    }
                }
                if !any_movable || wsum <= 0.0 {
                    w_idx.truncate(start);
                    w_val.truncate(start);
                    continue;
                }
                for val in w_val.iter_mut().skip(start) {
                    *val /= wsum;
                }
                active_verts.push(v);
                w_start.push(w_idx.len());
            }

            let mut skin_bone = vec![0usize; active_verts.len() * 4];
            let mut skin_w = vec![0.0_f64; active_verts.len() * 4];
            for (k, &v) in active_verts.iter().enumerate() {
                for c in 0..4 {
                    skin_bone[k * 4 + c] = (skin_idx_slice[v * 4 + c].max(0) as usize) * 16;
                    skin_w[k * 4 + c] = skin_wt_slice[v * 4 + c] as f64;
                }
            }

            let w_off = if !custom_bone_node_indices.is_empty() {
                let mut off = vec![0.0_f64; w_idx.len() * 3];
                for (k, &v) in active_verts.iter().enumerate() {
                    let wp = mat4_transform_point(
                        &mesh_mat,
                        [
                            rest_pos_slice[v * 3] as f64,
                            rest_pos_slice[v * 3 + 1] as f64,
                            rest_pos_slice[v * 3 + 2] as f64,
                        ],
                    );
                    for c in w_start[k]..w_start[k + 1] {
                        let p = w_idx[c];
                        if custom_p[p] != 0 {
                            let d = v3_sub(wp, rest_world[p]);
                            off[c * 3] = d[0];
                            off[c * 3 + 1] = d[1];
                            off[c * 3 + 2] = d[2];
                        }
                    }
                }
                Some(off)
            } else {
                None
            };

            let nb = t_init.skeleton_bone_node_indices.len();
            let mut bone_inv_bind_mats = Vec::with_capacity(nb);
            for b in 0..nb {
                bone_inv_bind_mats.push(mat4_from_f32_slice(&inv_bind_slice[b * 16..b * 16 + 16]));
            }
            let rest_pos = rest_pos_slice[..vc * 3].to_vec();
            let out_pos = rest_pos.clone();

            targets.push(MeshTarget {
                skeleton_bone_node_indices: t_init.skeleton_bone_node_indices,
                bone_inv_bind_mats,
                bone_mats: vec![0.0; nb * 16],
                rest_pos,
                out_pos,
                active_verts,
                skin_bone,
                skin_w,
                w_start,
                w_idx,
                w_val,
                w_off,
                build_off: None,
                can_drape: None,
            });
        }

        sys.bake_per_particle_curves();

        let mut rot = vec![0.0_f64; n * 4];
        for i in 0..n {
            rot[i * 4 + 3] = 1.0;
        }

        Some(Self {
            sys,
            body_scale_ratio: init.body_scale_ratio,
            after_bones: false,
            control_binds,
            targets,
            adj,
            rot,
            rot_mat: vec![0.0; n * 9],
            build_pos: None,
            rot_b: None,
            rot_mat_b: Vec::new(),
            host_build_rot: QUAT_IDENTITY,
            host_build_scale: 1.0,
            seed_b: false,
            custom_bone_node_indices,
            custom_rest_inv,
            custom_mats,
            custom_turn,
            custom_p,
            custom_build_scale,
            custom_scale: 1.0,
        })
    }

}
