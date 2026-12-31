//! MagicaCloth 2 PBD physics solver (slab-managed WASM C-ABI).

use std::sync::Mutex;

pub mod bending_motion;
pub mod bone_cloth;
pub mod bone_normals;
pub mod bone_setup;
pub mod collider;
pub mod collisions;
pub mod config;
pub mod constraints;
pub mod decode;
pub mod drape;
pub mod geometry;
pub mod inertia;
pub mod math;
pub mod mesh_cloth;
pub mod mesh_deform;
pub mod mesh_normals;
pub mod mesh_setup;
pub mod solver;
pub mod step;
pub mod topology;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_sim;

use bone_cloth::BoneClothSim;
use collider::{ExternalCapsule, PbdCollider};
use config::ClothCreatePayload;
use drape::{ThighLiftState, set_up_magica_drape};
use math::{Quat, Vec3, mat4_from_f32_slice, mat4_scale_x_or_one};
use mesh_cloth::MeshClothSim;

pub struct ClothSim {
    pub node_count: usize,
    pub model_node_idx: usize,
    pub node_mats: Vec<f32>,
    pub colliders: Vec<PbdCollider>,
    pub bone_cloths: Vec<BoneClothSim>,
    pub mesh_cloths: Vec<MeshClothSim>,
    pub drape_lift: Option<ThighLiftState>,
    pub needs_reset: bool,

    // Flat output buffer for all BoneCloths: 8 f32s per bone [px, py, pz, qx, qy, qz, qw, flag]
    pub bone_out: Vec<f32>,

    // External capsules passed per frame: 8 f32s per capsule [ax, ay, az, bx, by, bz, rA, rB]
    pub ext_buf: Vec<f32>,
    pub ext_count: usize,
    ext_parsed: Vec<ExternalCapsule>,

    // Diagnostic snapshot scratch (for `particles()`)
    pub snap_f32: Vec<f32>,
    pub snap_fixed: Vec<u8>,
}

impl ClothSim {
    pub fn from_payload(
        payload: ClothCreatePayload,
        f32_buf: &[f32],
        i32_buf: &[i32],
    ) -> Option<Self> {
        let needed_mats = payload.node_count.checked_mul(16)?;
        let init_mats_slice = payload.init_node_mats.read_f32(f32_buf);
        if init_mats_slice.len() < needed_mats || payload.model_node_idx >= payload.node_count {
            return None;
        }
        for c in &payload.colliders {
            if c.node_idx >= payload.node_count {
                return None;
            }
        }
        if let Some(d) = &payload.drape {
            if d.hips_node_idx >= payload.node_count
                || d.neck_node_idx >= payload.node_count
                || d.left_up_idx >= payload.node_count
                || d.left_knee_idx >= payload.node_count
                || d.right_up_idx >= payload.node_count
                || d.right_knee_idx >= payload.node_count
            {
                return None;
            }
        }
        let node_mats = init_mats_slice[..needed_mats].to_vec();

        let colliders: Vec<PbdCollider> = payload
            .colliders
            .iter()
            .map(PbdCollider::from_init)
            .collect();
        let collider_count = colliders.len();

        let mut bone_cloths = Vec::with_capacity(payload.bone_cloths.len());
        let mut total_bones = 0usize;
        for bc_init in payload.bone_cloths {
            let count = bc_init.entries.len();
            let next_total = total_bones.checked_add(count)?;
            let sim = BoneClothSim::new(
                bc_init,
                total_bones,
                payload.node_count,
                collider_count,
                &node_mats,
                f32_buf,
                i32_buf,
            )?;
            total_bones = next_total;
            bone_cloths.push(sim);
        }
        let bone_out_len = total_bones.checked_mul(8)?;

        let mut mesh_cloths = Vec::with_capacity(payload.mesh_cloths.len());
        for mc_init in payload.mesh_cloths {
            if mc_init.targets.is_empty() {
                continue;
            }
            let sim = MeshClothSim::new(
                mc_init,
                payload.node_count,
                collider_count,
                &node_mats,
                f32_buf,
                i32_buf,
            )?;
            mesh_cloths.push(sim);
        }

        let model_mat = mat4_from_f32_slice(
            &node_mats[payload.model_node_idx * 16..payload.model_node_idx * 16 + 16],
        );
        let build_scale = mat4_scale_x_or_one(&model_mat);
        let has_bones = !bone_cloths.is_empty();

        for b in &mut bone_cloths {
            b.capture_anim(&node_mats);
            let hm = mat4_from_f32_slice(
                &node_mats[b.sys.host_node_idx * 16..b.sys.host_node_idx * 16 + 16],
            );
            b.sys.set_initial_pose(&hm, build_scale * b.body_scale_ratio);
        }
        for m in &mut mesh_cloths {
            m.capture_anim(&node_mats);
            let hm = mat4_from_f32_slice(
                &node_mats[m.sys.host_node_idx * 16..m.sys.host_node_idx * 16 + 16],
            );
            m.sys.set_initial_pose(&hm, build_scale * m.body_scale_ratio);
            m.after_bones = has_bones;
        }

        let mut drape_lift: Option<ThighLiftState> = None;
        if let Some(drape_init) = &payload.drape {
            if !mesh_cloths.is_empty() {
                let mut used = false;
                for m in &mut mesh_cloths {
                    if set_up_magica_drape(
                        payload.model_node_idx,
                        drape_init,
                        &node_mats,
                        &colliders,
                        &mut m.sys,
                    ) {
                        m.capture_build_pose(&node_mats);
                        used = true;
                    }
                }
                if used {
                    drape_lift = Some(ThighLiftState::new(
                        payload.model_node_idx,
                        drape_init,
                        &node_mats,
                    ));
                }
            }
        }

        Some(Self {
            node_count: payload.node_count,
            model_node_idx: payload.model_node_idx,
            node_mats,
            colliders,
            bone_cloths,
            mesh_cloths,
            drape_lift,
            needs_reset: true,
            bone_out: vec![0.0_f32; bone_out_len],
            ext_buf: vec![0.0_f32; 16 * 8],
            ext_count: 0,
            ext_parsed: Vec::with_capacity(16),
            snap_f32: Vec::new(),
            snap_fixed: Vec::new(),
        })
    }

    pub fn reset(&mut self) {
        self.needs_reset = true;
        for b in &mut self.bone_cloths {
            b.sys.needs_reset = true;
        }
        for m in &mut self.mesh_cloths {
            m.sys.needs_reset = true;
            m.restore_meshes();
        }
    }

    /// Every cloth and collider moved by a rigid motion of the world (`rot`, a turn about the vertical, then `vec`): the
    /// body was put down somewhere else (a seamless doorway's change of space) and its cloth goes on as it was.
    pub fn rebase(&mut self, rot: Quat, vec: Vec3) {
        for c in &mut self.colliders {
            c.rebase(rot, vec);
        }
        for b in &mut self.bone_cloths {
            b.sys.rebase(rot, vec);
        }
        for m in &mut self.mesh_cloths {
            m.rebase(rot, vec);
        }
    }

    pub fn step(&mut self, dt: f64) {
        self.ext_parsed.clear();
        for i in 0..self.ext_count {
            let o = i * 8;
            self.ext_parsed.push(ExternalCapsule {
                a: [
                    self.ext_buf[o] as f64,
                    self.ext_buf[o + 1] as f64,
                    self.ext_buf[o + 2] as f64,
                ],
                b: [
                    self.ext_buf[o + 3] as f64,
                    self.ext_buf[o + 4] as f64,
                    self.ext_buf[o + 5] as f64,
                ],
                r_a: self.ext_buf[o + 6] as f64,
                r_b: self.ext_buf[o + 7] as f64,
            });
        }

        let model_mat = mat4_from_f32_slice(
            &self.node_mats[self.model_node_idx * 16..self.model_node_idx * 16 + 16],
        );
        let scale = mat4_scale_x_or_one(&model_mat);

        if self.needs_reset {
            for c in &mut self.colliders {
                c.reset_prev();
            }
        }
        for c in &mut self.colliders {
            if !c.enabled {
                continue;
            }
            let cm = mat4_from_f32_slice(&self.node_mats[c.node_idx * 16..c.node_idx * 16 + 16]);
            c.update_world(&cm);
        }

        for b in &mut self.bone_cloths {
            b.capture_anim(&self.node_mats);
            if self.needs_reset {
                b.sys.needs_reset = true;
            }
            let hm = mat4_from_f32_slice(
                &self.node_mats[b.sys.host_node_idx * 16..b.sys.host_node_idx * 16 + 16],
            );
            b.sys.check_teleport(&hm, scale * b.body_scale_ratio);
        }
        for m in &mut self.mesh_cloths {
            m.capture_anim(&self.node_mats);
            if self.needs_reset {
                m.sys.needs_reset = true;
            }
            let hm = mat4_from_f32_slice(
                &self.node_mats[m.sys.host_node_idx * 16..m.sys.host_node_idx * 16 + 16],
            );
            if m.sys.check_teleport(&hm, scale * m.body_scale_ratio) {
                m.reset_rotations();
            }
        }
        self.needs_reset = false;

        let drape_targets = match self.drape_lift.as_mut() {
            Some(lift) => {
                lift.aim(&self.node_mats);
                Some(lift.target)
            }
            None => None,
        };

        for b in &mut self.bone_cloths {
            let hm = mat4_from_f32_slice(
                &self.node_mats[b.sys.host_node_idx * 16..b.sys.host_node_idx * 16 + 16],
            );
            b.sys.frame(
                dt,
                scale * b.body_scale_ratio,
                &hm,
                &mut self.colliders,
                &self.ext_parsed,
                None,
            );
        }
        for m in &mut self.mesh_cloths {
            let hm = mat4_from_f32_slice(
                &self.node_mats[m.sys.host_node_idx * 16..m.sys.host_node_idx * 16 + 16],
            );
            m.sys.frame(
                dt,
                scale * m.body_scale_ratio,
                &hm,
                &mut self.colliders,
                &self.ext_parsed,
                drape_targets,
            );
        }
        for c in &mut self.colliders {
            if c.enabled {
                c.set_step(1.0, 1.0, None, None);
            }
        }

        for b in &mut self.bone_cloths {
            b.solve_bones_output(&self.node_mats, &mut self.bone_out);
        }
        for m in &mut self.mesh_cloths {
            let hm = mat4_from_f32_slice(
                &self.node_mats[m.sys.host_node_idx * 16..m.sys.host_node_idx * 16 + 16],
            );
            m.update_rotations(&hm);
        }

        // When no BoneCloth moves skeleton bones, deform all MeshCloth targets in the same WASM call.
        if self.bone_cloths.is_empty() && !self.mesh_cloths.is_empty() {
            self.deform_meshes();
        }
    }

    pub fn deform_meshes(&mut self) {
        for m in &mut self.mesh_cloths {
            m.deform_meshes(&self.node_mats);
        }
    }

    pub fn snapshot_particles(&mut self, is_mesh: bool, sim_idx: usize) -> usize {
        let sys = if is_mesh {
            match self.mesh_cloths.get(sim_idx) {
                Some(m) => &m.sys,
                None => return 0,
            }
        } else {
            match self.bone_cloths.get(sim_idx) {
                Some(b) => &b.sys,
                None => return 0,
            }
        };
        let n = sys.count;
        self.snap_f32.clear();
        self.snap_f32.reserve(n * 13);
        for &v in &sys.disp {
            self.snap_f32.push(v as f32);
        }
        for &v in &sys.anim_pos {
            self.snap_f32.push(v as f32);
        }
        for &v in &sys.anim_rot {
            self.snap_f32.push(v as f32);
        }
        for &v in &sys.anim_normal {
            self.snap_f32.push(v as f32);
        }
        self.snap_fixed.clear();
        self.snap_fixed.reserve(n);
        for &w in &sys.inv_mass {
            self.snap_fixed.push(if w == 0.0 { 1 } else { 0 });
        }
        n
    }
}

// ---- Global slab & WASM C-ABI exports ------------------------------------------------------------

struct SlabSlot {
    generation: u16,
    item: Option<ClothSim>,
}

static SLAB: Mutex<Vec<SlabSlot>> = Mutex::new(Vec::new());

#[inline]
fn next_generation(g: u16) -> u16 {
    let n = g.wrapping_add(1);
    if n == 0 { 1 } else { n }
}

#[inline]
fn pack_handle(generation: u16, idx: usize) -> Option<u32> {
    if generation == 0 || idx >= u16::MAX as usize {
        return None;
    }
    Some(((generation as u32) << 16) | ((idx + 1) as u32))
}

#[inline]
fn unpack_handle(handle: u32) -> Option<(u16, usize)> {
    let slot_id = (handle & 0xFFFF) as usize;
    let generation = (handle >> 16) as u16;
    if slot_id == 0 || generation == 0 {
        return None;
    }
    Some((generation, slot_id - 1))
}

fn with_sim<R>(handle: u32, f: impl FnOnce(&mut ClothSim) -> R) -> Option<R> {
    let (generation, idx) = unpack_handle(handle)?;
    let mut guard = SLAB.lock().unwrap_or_else(|e| e.into_inner());
    let slot = guard.get_mut(idx)?;
    if slot.generation != generation {
        return None;
    }
    let sim = slot.item.as_mut()?;
    Some(f(sim))
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_create(
    f32_ptr: *const f32,
    f32_len: usize,
    i32_ptr: *const i32,
    i32_len: usize,
) -> u32 {
    let f32_buf = if f32_len > 0 && !f32_ptr.is_null() {
        unsafe { std::slice::from_raw_parts(f32_ptr, f32_len) }
    } else {
        &[]
    };
    let i32_buf = if i32_len > 0 && !i32_ptr.is_null() {
        unsafe { std::slice::from_raw_parts(i32_ptr, i32_len) }
    } else {
        &[]
    };
    let payload = match ClothCreatePayload::decode(f32_buf, i32_buf) {
        Some(p) => p,
        None => return 0,
    };

    let sim = match ClothSim::from_payload(payload, f32_buf, i32_buf) {
        Some(s) => s,
        None => return 0,
    };

    let mut guard = SLAB.lock().unwrap_or_else(|e| e.into_inner());
    for (idx, slot) in guard.iter_mut().enumerate() {
        if slot.item.is_none() {
            let Some(handle) = pack_handle(slot.generation, idx) else {
                return 0;
            };
            slot.item = Some(sim);
            return handle;
        }
    }
    let idx = guard.len();
    let Some(handle) = pack_handle(1, idx) else {
        return 0;
    };
    guard.push(SlabSlot {
        generation: 1,
        item: Some(sim),
    });
    handle
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_destroy(handle: u32) {
    let Some((generation, idx)) = unpack_handle(handle) else {
        return;
    };
    let mut guard = SLAB.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(slot) = guard.get_mut(idx) {
        if slot.generation == generation && slot.item.is_some() {
            slot.item = None;
            slot.generation = next_generation(slot.generation);
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_reset(handle: u32) {
    with_sim(handle, |sim| sim.reset());
}

/// ClothSim::rebase: the rotation as a quaternion (x, y, z, w), then the translation.
#[unsafe(no_mangle)]
pub extern "C" fn cloth_rebase(handle: u32, qx: f64, qy: f64, qz: f64, qw: f64, tx: f64, ty: f64, tz: f64) {
    with_sim(handle, |sim| sim.rebase([qx, qy, qz, qw], [tx, ty, tz]));
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_node_mats_ptr(handle: u32) -> *mut f32 {
    with_sim(handle, |sim| sim.node_mats.as_mut_ptr()).unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_set_external_capsules(handle: u32, count: usize) -> *mut f32 {
    with_sim(handle, |sim| {
        if count == 0 {
            sim.ext_count = 0;
            return std::ptr::null_mut();
        }
        let Some(needed) = count.checked_mul(8) else {
            sim.ext_count = 0;
            return std::ptr::null_mut();
        };
        if sim.ext_buf.len() < needed {
            sim.ext_buf.resize(needed, 0.0);
        }
        sim.ext_count = count;
        sim.ext_buf.as_mut_ptr()
    })
    .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_step(handle: u32, dt: f64) {
    // f64 as the TS solver adds it up: an f32 dt (1/60 as 0.016666668) moves the 50 Hz steps' boundaries over a song
    with_sim(handle, |sim| sim.step(dt));
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_deform_meshes(handle: u32) {
    with_sim(handle, |sim| sim.deform_meshes());
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_bone_out_ptr(handle: u32) -> *const f32 {
    with_sim(handle, |sim| sim.bone_out.as_ptr()).unwrap_or(std::ptr::null())
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_mesh_out_ptr(
    handle: u32,
    mesh_idx: usize,
    target_idx: usize,
) -> *const f32 {
    with_sim(handle, |sim| {
        sim.mesh_cloths
            .get(mesh_idx)
            .and_then(|m| m.targets.get(target_idx))
            .map(|t| t.out_pos.as_ptr())
            .unwrap_or(std::ptr::null())
    })
    .unwrap_or(std::ptr::null())
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_mesh_out_len(
    handle: u32,
    mesh_idx: usize,
    target_idx: usize,
) -> usize {
    with_sim(handle, |sim| {
        sim.mesh_cloths
            .get(mesh_idx)
            .and_then(|m| m.targets.get(target_idx))
            .map(|t| t.out_pos.len())
            .unwrap_or(0)
    })
    .unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_particles_snapshot(
    handle: u32,
    is_mesh: u32,
    sim_idx: usize,
) -> usize {
    with_sim(handle, |sim| sim.snapshot_particles(is_mesh != 0, sim_idx)).unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_snap_f32_ptr(handle: u32) -> *const f32 {
    with_sim(handle, |sim| sim.snap_f32.as_ptr()).unwrap_or(std::ptr::null())
}

#[unsafe(no_mangle)]
pub extern "C" fn cloth_snap_fixed_ptr(handle: u32) -> *const u8 {
    with_sim(handle, |sim| sim.snap_fixed.as_ptr()).unwrap_or(std::ptr::null())
}
