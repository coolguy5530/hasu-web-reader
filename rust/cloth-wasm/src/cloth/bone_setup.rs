//! BoneCloth construction: selection matching, BoneConnectionMode lateral edges, and proxy override.

use super::bone_cloth::{BoneClothSim, TriangleRotData};
use super::bone_normals::{setup_custom_skinning, setup_normals, setup_triangle_rotations};
use super::config::BoneClothInit;
use super::math::{Vec3, mat4_from_f32_slice, mat4_position, mat4_transform_point, v3_dist, v3_dist_sq};
use super::solver::{EdgeConstraint, PbdParticleSystem};

impl BoneClothSim {
    pub fn new(
        init: BoneClothInit,
        out_offset: usize,
        node_count: usize,
        collider_count: usize,
        node_mats: &[f32],
        f32_buf: &[f32],
        i32_buf: &[i32],
    ) -> Option<Self> {
        if init.host_node_idx >= node_count {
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
        for (i, e) in init.entries.iter().enumerate() {
            if e.node_idx >= node_count {
                return None;
            }
            if e.parent_node_idx >= 0 && (e.parent_node_idx as usize) >= node_count {
                return None;
            }
            if e.bone_parent >= 0 && (e.bone_parent as usize) >= i {
                return None;
            }
        }
        let host_mat = mat4_from_f32_slice(&node_mats[init.host_node_idx * 16..init.host_node_idx * 16 + 16]);
        let n = init.entries.len();

        let mut sel_points: Vec<(Vec3, i32)> = Vec::new();
        if let Some(sel) = &init.selection {
            let sp = sel.positions.read_f32(f32_buf);
            let sa = sel.attributes.read_i32(i32_buf);
            let m = sa.len().min(sp.len() / 3);
            for i in 0..m {
                let p = mat4_transform_point(
                    &host_mat,
                    [sp[i * 3] as f64, sp[i * 3 + 1] as f64, sp[i * 3 + 2] as f64],
                );
                sel_points.push((p, sa[i]));
            }
        }

        let mut chains: Vec<Vec<usize>> = vec![Vec::new(); init.chain_count];
        let mut raw_parents: Vec<i32> = Vec::with_capacity(n);
        let mut raw_roots: Vec<i32> = Vec::with_capacity(n);
        let mut rest_world: Vec<Vec3> = Vec::with_capacity(n);

        for (i, e) in init.entries.iter().enumerate() {
            if e.chain_id < chains.len() {
                chains[e.chain_id].push(i);
            }
            raw_parents.push(e.bone_parent);
            let r = if e.bone_parent < 0 {
                i as i32
            } else {
                raw_roots[e.bone_parent as usize]
            };
            raw_roots.push(r);
            let nm = mat4_from_f32_slice(&node_mats[e.node_idx * 16..e.node_idx * 16 + 16]);
            rest_world.push(mat4_position(&nm));
        }

        let mut sys = PbdParticleSystem::new(n, init.cfg, init.host_node_idx, init.collider_indices);

        let max_depth_by_chain: Vec<usize> = chains
            .iter()
            .map(|ch| {
                ch.iter()
                    .map(|&idx| init.entries[idx].chain_depth)
                    .max()
                    .unwrap_or(1)
                    .max(1)
            })
            .collect();

        for i in 0..n {
            let e = &init.entries[i];
            let p = raw_parents[i];
            sys.parent_idx[i] = p;
            sys.root_idx[i] = raw_roots[i];
            let md = if e.chain_id < max_depth_by_chain.len() {
                max_depth_by_chain[e.chain_id]
            } else {
                1
            };
            sys.depth[i] = e.chain_depth as f64 / md as f64;

            let mut is_fixed = p < 0;
            if !is_fixed && !sel_points.is_empty() {
                let mut best_d2 = f64::INFINITY;
                let mut best_attr = 2;
                for &(sp, attr) in &sel_points {
                    let d2 = v3_dist_sq(rest_world[i], sp);
                    if d2 < best_d2 {
                        best_d2 = d2;
                        best_attr = attr;
                    }
                }
                if best_d2 < 0.025 * 0.025 && (best_attr == 0 || best_attr == 1) {
                    is_fixed = true;
                }
            }
            sys.inv_mass[i] = if is_fixed { 0.0 } else { 1.0 };

            if p >= 0 {
                let len = v3_dist(rest_world[i], rest_world[p as usize]);
                sys.edges.push(EdgeConstraint {
                    a: p as usize,
                    b: i,
                    rest_len: len,
                    stiffness: 1.0,
                    is_parent_child: true,
                    bend: false,
                });
            }
        }

        // Lateral connections for BoneConnectionMode 1..=3
        let cm = sys.cfg.connection_mode;
        let dist_stiff_v = if sys.cfg.distance.stiffness.v != 0.0 {
            sys.cfg.distance.stiffness.v
        } else {
            0.8
        };
        let dist_stiff = dist_stiff_v.clamp(0.2, 1.0);
        if (1..=3).contains(&cm) && chains.len() >= 2 {
            let mut order: Vec<usize> = (0..chains.len()).collect();
            let mut is_loop = cm == 2;
            if cm == 1 {
                let mut active = vec![false; chains.len()];
                let mut left_cnt = 0usize;
                let mut first_ci: Option<usize> = None;
                for ci in 0..chains.len() {
                    if !chains[ci].is_empty() {
                        active[ci] = true;
                        left_cnt += 1;
                        if first_ci.is_none() {
                            first_ci = Some(ci);
                        }
                    }
                }
                order.clear();
                if let Some(first) = first_ci {
                    order.push(first);
                }
                let mut mean_dist = 0.0;
                while left_cnt > 0 && !order.is_empty() {
                    let cur = *order.last().unwrap();
                    if active[cur] {
                        active[cur] = false;
                        left_cnt -= 1;
                    }
                    let cur_p = rest_world[chains[cur][0]];
                    let mut best: Option<usize> = None;
                    let mut best_d = f64::INFINITY;
                    for c in 0..chains.len() {
                        if !active[c] {
                            continue;
                        }
                        let d = v3_dist(cur_p, rest_world[chains[c][0]]);
                        if d < best_d {
                            best_d = d;
                            best = Some(c);
                        }
                    }
                    let best_c = match best {
                        Some(c) => c,
                        None => break,
                    };
                    if mean_dist == 0.0 || best_d < mean_dist * 1.5 {
                        order.push(best_c);
                        mean_dist = if mean_dist == 0.0 {
                            best_d
                        } else {
                            (mean_dist + best_d) * 0.5
                        };
                    } else {
                        order.reverse();
                        mean_dist = 0.0;
                    }
                }
                is_loop = order.len() >= 3
                    && v3_dist(
                        rest_world[chains[order[0]][0]],
                        rest_world[chains[*order.last().unwrap()][0]],
                    ) < mean_dist * 1.5;
            }

            let depth_maps: Vec<Vec<(usize, usize)>> = chains
                .iter()
                .map(|ch| {
                    let mut pairs: Vec<(usize, usize)> = Vec::new();
                    for &idx in ch {
                        let d = init.entries[idx].chain_depth;
                        if !pairs.iter().any(|&(dd, _)| dd == d) {
                            pairs.push((d, idx));
                        }
                    }
                    pairs
                })
                .collect();
            let count_pairs = if is_loop {
                order.len()
            } else {
                order.len().saturating_sub(1)
            };
            for ci in 0..count_pairs {
                let ma = &depth_maps[order[ci]];
                let mb = &depth_maps[order[(ci + 1) % order.len()]];
                for &(d, ia) in ma {
                    if d == 0 {
                        continue;
                    }
                    if let Some(&(_, ib)) = mb.iter().find(|&&(dd, _)| dd == d) {
                        let len = v3_dist(rest_world[ia], rest_world[ib]);
                        if len > 1e-4 {
                            sys.edges.push(EdgeConstraint {
                                a: ia,
                                b: ib,
                                rest_len: len,
                                stiffness: dist_stiff * 0.7,
                                is_parent_child: false,
                                bend: false,
                            });
                        }
                        if let Some(&(_, ib_prev)) = mb.iter().find(|&&(dd, _)| dd == d - 1) {
                            let d_len = v3_dist(rest_world[ia], rest_world[ib_prev]);
                            if d_len > 1e-4 {
                                sys.edges.push(EdgeConstraint {
                                    a: ia,
                                    b: ib_prev,
                                    rest_len: d_len,
                                    stiffness: dist_stiff * 0.35,
                                    is_parent_child: false,
                                    bend: false,
                                });
                            }
                        }
                    }
                }
            }
        }

        // Proxy topology override
        let mut proxy_map: Option<Vec<i32>> = None;
        if let Some(px) = &init.proxy {
            let p_pos = px.pos.read_f32(f32_buf);
            let p_attr = px.attr.read_i32(i32_buf);
            let nv = p_pos.len() / 3;
            let mut map = vec![-1_i32; nv];
            let mut matched = 0usize;
            let mut used = 0usize;
            for v in 0..nv {
                if v >= p_attr.len() || p_attr[v] == 0 {
                    continue;
                }
                used += 1;
                let wp = mat4_transform_point(
                    &host_mat,
                    [p_pos[v * 3] as f64, p_pos[v * 3 + 1] as f64, p_pos[v * 3 + 2] as f64],
                );
                let mut best = -1_i32;
                let mut best_d = 1e-4_f64;
                for i in 0..n {
                    let d = v3_dist_sq(rest_world[i], wp);
                    if d < best_d {
                        best_d = d;
                        best = i as i32;
                    }
                }
                if best >= 0 {
                    map[v] = best;
                    matched += 1;
                }
            }
            if matched == used && used > 0 {
                sys.inv_mass.fill(0.0);
                sys.edges.clear();
                let p_edges = px.edges.read_i32(i32_buf);
                let mut k = 0usize;
                while k * 2 + 1 < p_edges.len() {
                    let ea = p_edges[k * 2];
                    let eb = p_edges[k * 2 + 1];
                    k += 1;
                    if ea < 0 || eb < 0 || (ea as usize) >= nv || (eb as usize) >= nv {
                        continue;
                    }
                    let a = map[ea as usize];
                    let b = map[eb as usize];
                    if a < 0 || b < 0 || a == b {
                        continue;
                    }
                    let au = a as usize;
                    let bu = b as usize;
                    let is_pc = raw_parents[bu] == a || raw_parents[au] == b;
                    sys.edges.push(EdgeConstraint {
                        a: au,
                        b: bu,
                        rest_len: v3_dist(rest_world[au], rest_world[bu]),
                        stiffness: 1.0,
                        is_parent_child: is_pc,
                        bend: false,
                    });
                }
                sys.apply_topology(px, &map, f32_buf, i32_buf);
                proxy_map = Some(map);
            }
        }

        sys.bake_per_particle_curves();

        let mut vertex_to_bone = vec![0.0_f64; n * 4];
        for i in 0..n {
            vertex_to_bone[i * 4 + 3] = 1.0;
        }
        let mut tri_rot: Option<TriangleRotData> = None;
        let mut prebuilt = false;

        if let (Some(px), Some(map)) = (&init.proxy, &proxy_map) {
            let v2t = px.v2t.read_f32(f32_buf);
            if v2t.len() == map.len() * 4 {
                prebuilt = true;
                for (v, &m_idx) in map.iter().enumerate() {
                    if m_idx < 0 {
                        continue;
                    }
                    let i = m_idx as usize;
                    vertex_to_bone[i * 4] = v2t[v * 4] as f64;
                    vertex_to_bone[i * 4 + 1] = -(v2t[v * 4 + 1] as f64);
                    vertex_to_bone[i * 4 + 2] = -(v2t[v * 4 + 2] as f64);
                    vertex_to_bone[i * 4 + 3] = v2t[v * 4 + 3] as f64;
                }
                let tri = px.tri.read_i32(i32_buf);
                let uv = px.uv.read_f32(f32_buf);
                let nadj = px.nadj.read_f32(f32_buf);
                let vtri_index = px.vtri_index.read_i32(i32_buf);
                let vtri_data = px.vtri_data.read_i32(i32_buf);
                let need_uv = map.len().checked_mul(2);
                let need_nadj = map.len().checked_mul(4);
                if tri.len() >= 3
                    && need_uv.is_some_and(|u| uv.len() >= u)
                    && need_nadj.is_some_and(|na| nadj.len() >= na)
                    && !vtri_index.is_empty()
                {
                    tri_rot = Some(setup_triangle_rotations(
                        map, tri, uv, nadj, v2t, vtri_index, vtri_data,
                    ));
                }
            }
        }

        let (normal_local, radial_normals) = setup_normals(
            &sys,
            &init.entries,
            &rest_world,
            if !prebuilt {
                init.proxy.as_ref().map(|p| p.tri.read_i32(i32_buf))
            } else {
                None
            },
            proxy_map.as_deref(),
            if !prebuilt { init.align_node_idx } else { -1 },
            &vertex_to_bone,
            node_mats,
        );

        let skin = if !init.skin_bone_node_indices.is_empty() {
            setup_custom_skinning(
                &init.skin_bone_node_indices,
                &init.entries,
                &rest_world,
                &sys.inv_mass,
                &vertex_to_bone,
                node_mats,
            )
        } else {
            None
        };

        let mut bone_children = vec![Vec::new(); n];
        for i in 0..n {
            if raw_parents[i] >= 0 {
                bone_children[raw_parents[i] as usize].push(i);
            }
        }

        Some(Self {
            sys,
            body_scale_ratio: init.body_scale_ratio,
            entries: init.entries,
            bone_parent: raw_parents,
            bone_children,
            out_offset,
            vertex_to_bone,
            tri_rot,
            normal_local,
            radial_normals,
            skin,
            rot_work: vec![0.0; n * 4],
            rot_set: vec![0; n],
            written_flags: vec![0; n],
        })
    }

}
