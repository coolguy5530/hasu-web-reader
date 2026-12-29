//! Proxy and edge-list topology builders for `PbdParticleSystem`.

use super::config::ProxyInit;
use super::solver::{PbdParticleSystem, map_proxy};

impl PbdParticleSystem {
    pub fn apply_topology(&mut self, px: &ProxyInit, map: &[i32], f32_buf: &[f32], i32_buf: &[i32]) {
        let n = self.count;
        let attr = px.attr.read_i32(i32_buf);
        let parent = px.parent.read_i32(i32_buf);
        let root = px.root.read_i32(i32_buf);
        let depth = px.depth.read_f32(f32_buf);

        let mut fixed = vec![0_u8; n];
        for (v, &m_idx) in map.iter().enumerate() {
            if m_idx >= 0 {
                let a = if v < attr.len() { attr[v] } else { 0 };
                if (a & 2) == 0 {
                    fixed[m_idx as usize] = 1;
                }
            }
        }
        for (v, &m_idx) in map.iter().enumerate() {
            if m_idx < 0 {
                continue;
            }
            let i = m_idx as usize;
            let a = if v < attr.len() { attr[v] } else { 0 };
            self.inv_mass[i] = if fixed[i] != 0 { 0.0 } else { 1.0 };
            if (a & 8) != 0 {
                self.no_motion[i] = 1;
            }
            let pv = if v < parent.len() { parent[v] } else { -1 };
            let rv = if v < root.len() { root[v] } else { -1 };
            let p = map_proxy(map, pv);
            let r = map_proxy(map, rv);
            if p != i as i32 {
                self.parent_idx[i] = p;
            }
            if r != i as i32 || fixed[i] != 0 {
                self.root_idx[i] = r;
            }
            self.depth[i] = if fixed[i] != 0 {
                0.0
            } else if v < depth.len() {
                depth[v] as f64
            } else {
                0.0
            };
        }

        // Distance links CSR
        let dist_index = px.dist_index.read_i32(i32_buf);
        let dist_data = px.dist_data.read_i32(i32_buf);
        let dist_val = px.dist_val.read_f32(f32_buf);
        let mut lists: Vec<Vec<(usize, f64, bool)>> = vec![Vec::new(); n];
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
            for k in 0..cnt {
                if start + k >= dist_data.len() || start + k >= dist_val.len() {
                    break;
                }
                let j = map_proxy(map, dist_data[start + k]);
                if j < 0 || j as usize == i {
                    continue;
                }
                let d = dist_val[start + k] as f64;
                lists[i].push((j as usize, d.abs(), d >= 0.0));
            }
        }
        let mut start = vec![0usize; n + 1];
        for i in 0..n {
            start[i + 1] = start[i] + lists[i].len();
        }
        let total = start[n];
        self.n_idx = vec![0; total];
        self.n_rest = vec![0.0; total];
        self.n_vertical = vec![0; total];
        for i in 0..n {
            for (k, &(j, rest, vert)) in lists[i].iter().enumerate() {
                let idx = start[i] + k;
                self.n_idx[idx] = j;
                self.n_rest[idx] = rest;
                self.n_vertical[idx] = if vert { 1 } else { 0 };
            }
        }
        self.n_start = start;
        self.link_rest = vec![0.0; total];
        self.topology_built = true;

        // Bending pairs
        let bp = px.bend_pairs.read_i32(i32_buf);
        let br = px.bend_rest.read_f32(f32_buf);
        let bs = px.bend_sign.read_i32(i32_buf);
        self.bend_pairs.clear();
        self.bend_rest.clear();
        self.bend_sign.clear();
        let np = (bp.len() / 4).min(br.len()).min(bs.len());
        for k in 0..np {
            let q0 = map_proxy(map, bp[k * 4]);
            let q1 = map_proxy(map, bp[k * 4 + 1]);
            let q2 = map_proxy(map, bp[k * 4 + 2]);
            let q3 = map_proxy(map, bp[k * 4 + 3]);
            if q0 < 0 || q1 < 0 || q2 < 0 || q3 < 0 {
                continue;
            }
            if q0 == q1 || q0 == q2 || q0 == q3 || q1 == q2 || q1 == q3 || q2 == q3 {
                continue;
            }
            self.bend_pairs.extend_from_slice(&[q0, q1, q2, q3]);
            self.bend_rest.push(br[k] as f64);
            self.bend_sign.push(bs[k] as i8);
        }

        // Base lines & chain order
        let bl_start = px.base_line_start.read_i32(i32_buf);
        let bl_count = px.base_line_count.read_i32(i32_buf);
        let bl_data = px.base_line_data.read_i32(i32_buf);
        let mut order = Vec::with_capacity(n);
        let mut seen = vec![0_u8; n];
        let mut lines = Vec::with_capacity(bl_start.len());
        let nb = bl_start.len().min(bl_count.len());
        for b in 0..nb {
            let st = bl_start[b].max(0) as usize;
            let cnt = bl_count[b].max(0) as usize;
            let mut line = Vec::with_capacity(cnt);
            for k in 0..cnt {
                if st + k >= bl_data.len() {
                    break;
                }
                let i = map_proxy(map, bl_data[st + k]);
                if i < 0 {
                    continue;
                }
                let iu = i as usize;
                line.push(iu);
                if seen[iu] == 0 {
                    seen[iu] = 1;
                    order.push(iu);
                }
            }
            lines.push(line);
        }
        for i in 0..n {
            if seen[i] == 0 {
                order.push(i);
            }
        }
        self.base_lines = Some(lines);
        self.order = order;
        self.from_proxy = true;
        self.bake_per_particle_curves();
    }

    pub fn build_topology(&mut self) {
        if self.from_proxy {
            return;
        }
        let n = self.count;
        let mut lists: Vec<Vec<(usize, f64, bool)>> = vec![Vec::new(); n];
        let native = if self.init_scale != 0.0 {
            1.0 / self.init_scale
        } else {
            1.0
        };
        for e in &self.edges {
            if e.bend {
                continue;
            }
            let vertical = e.is_parent_child
                || self.parent_idx[e.b] == e.a as i32
                || self.parent_idx[e.a] == e.b as i32;
            lists[e.a].push((e.b, e.rest_len * native, vertical));
            lists[e.b].push((e.a, e.rest_len * native, vertical));
        }
        let mut start = vec![0usize; n + 1];
        for i in 0..n {
            start[i + 1] = start[i] + lists[i].len();
        }
        let total = start[n];
        self.n_idx = vec![0; total];
        self.n_rest = vec![0.0; total];
        self.n_vertical = vec![0; total];
        for i in 0..n {
            for (k, &(j, rest, vert)) in lists[i].iter().enumerate() {
                let idx = start[i] + k;
                self.n_idx[idx] = j;
                self.n_rest[idx] = rest;
                self.n_vertical[idx] = if vert { 1 } else { 0 };
            }
        }
        self.n_start = start;
        self.link_rest = vec![0.0; total];
        self.topology_built = true;

        self.compute_depth_and_roots();

        let mut level = vec![-1_i32; n];
        for i in 0..n {
            compute_level(i, &self.parent_idx, &mut level);
        }
        let mut idx: Vec<usize> = (0..n).collect();
        idx.sort_by_key(|&i| level[i]);
        self.order = idx;
    }

    fn compute_depth_and_roots(&mut self) {
        let mut len = vec![0.0_f64; self.count];
        let mut max_len = 0.0_f64;
        for i in 0..self.count {
            let mut root = -1_i32;
            let mut total = 0.0;
            if self.inv_mass[i] != 0.0 {
                let mut c = i;
                let mut p = self.parent_idx[c];
                let mut guard = 0usize;
                while p >= 0 && p as usize != c && guard < 4096 {
                    guard += 1;
                    let pu = p as usize;
                    let dx = self.anim_pos[c * 3] - self.anim_pos[pu * 3];
                    let dy = self.anim_pos[c * 3 + 1] - self.anim_pos[pu * 3 + 1];
                    let dz = self.anim_pos[c * 3 + 2] - self.anim_pos[pu * 3 + 2];
                    total += (dx * dx + dy * dy + dz * dz).sqrt();
                    root = p;
                    if self.inv_mass[pu] == 0.0 {
                        break;
                    }
                    c = pu;
                    p = self.parent_idx[c];
                }
            }
            self.root_idx[i] = root;
            len[i] = total;
            if total > max_len {
                max_len = total;
            }
        }
        if max_len > 1e-8 {
            for i in 0..self.count {
                self.depth[i] = (len[i] / max_len).min(1.0);
            }
        }
        self.bake_per_particle_curves();
    }
}

fn compute_level(i: usize, parent_idx: &[i32], level: &mut [i32]) -> i32 {
    if level[i] >= 0 {
        return level[i];
    }
    let p = parent_idx[i];
    level[i] = 0;
    let lv = if p < 0 || p as usize == i || (p as usize) >= parent_idx.len() {
        0
    } else {
        compute_level(p as usize, parent_idx, level) + 1
    };
    level[i] = lv;
    lv
}
