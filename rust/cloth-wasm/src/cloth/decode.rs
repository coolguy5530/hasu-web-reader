//! Flat binary decoder for `ClothCreatePayload` (matches `src/wasm/clothBridge.ts`).

use super::config::*;

// ---- Flat binary reader (matches `src/wasm/clothBridge.ts` BinWriter) ----------------------------

struct BinReader<'a> {
    f: &'a [f32],
    fi: usize,
    i: &'a [i32],
    ii: usize,
}

impl<'a> BinReader<'a> {
    fn new(f: &'a [f32], i: &'a [i32]) -> Self {
        Self { f, fi: 0, i, ii: 0 }
    }

    fn i32(&mut self) -> Option<i32> {
        let v = *self.i.get(self.ii)?;
        self.ii += 1;
        Some(v)
    }

    fn usize(&mut self) -> Option<usize> {
        let v = self.i32()?;
        if v < 0 {
            return None;
        }
        Some(v as usize)
    }

    fn bool(&mut self) -> Option<bool> {
        Some(self.i32()? != 0)
    }

    fn f64(&mut self) -> Option<f64> {
        let v = *self.f.get(self.fi)?;
        self.fi += 1;
        Some(v as f64)
    }

    fn opt_f64(&mut self) -> Option<Option<f64>> {
        let v = *self.f.get(self.fi)?;
        self.fi += 1;
        if v.is_nan() {
            return Some(None);
        }
        Some(Some(v as f64))
    }

    fn vec3(&mut self) -> Option<[f64; 3]> {
        Some([self.f64()?, self.f64()?, self.f64()?])
    }

    fn quat(&mut self) -> Option<[f64; 4]> {
        Some([self.f64()?, self.f64()?, self.f64()?, self.f64()?])
    }

    fn slice_f32(&mut self) -> Option<SliceRef> {
        let len = self.usize()?;
        let off = self.fi;
        let end = off.checked_add(len)?;
        if end > self.f.len() {
            return None;
        }
        self.fi = end;
        Some(SliceRef { off, len })
    }

    fn slice_i32(&mut self) -> Option<SliceRef> {
        let len = self.usize()?;
        let off = self.ii;
        let end = off.checked_add(len)?;
        if end > self.i.len() {
            return None;
        }
        self.ii = end;
        Some(SliceRef { off, len })
    }

    fn vec_usize(&mut self) -> Option<Vec<usize>> {
        let len = self.usize()?;
        if len > self.i.len() - self.ii {
            return None;
        }
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            out.push(self.usize()?);
        }
        Some(out)
    }

    fn curve(&mut self) -> Option<CurveParam> {
        let v = self.f64()?;
        let len = self.usize()?;
        if len > self.f.len() - self.fi {
            return None;
        }
        let mut c = Vec::with_capacity(len);
        for _ in 0..len {
            c.push(self.f64()?);
        }
        Some(CurveParam { v, c })
    }

    fn component_cfg(&mut self) -> Option<ClothComponentConfig> {
        let connection_mode = self.i32()?;
        let rotational_interpolation = self.f64()?;
        let root_rotation = self.f64()?;
        let animation_pose_ratio = self.f64()?;
        let blend_weight = self.f64()?;
        let gravity = self.f64()?;
        let gravity_direction = self.vec3()?;
        let gravity_falloff = self.f64()?;
        let damping = self.curve()?;
        let radius = self.curve()?;

        let inertia = InertiaConfig {
            world: self.f64()?,
            local: self.f64()?,
            depth: self.f64()?,
            centrifugal: self.f64()?,
            move_limit: self.opt_f64()?,
            rot_limit: self.opt_f64()?,
            particle_limit: self.opt_f64()?,
            teleport_mode: self.i32()?,
            teleport_distance: self.f64()?,
            teleport_rotation: self.f64()?,
            smoothing: self.opt_f64()?,
        };

        let raw_normal_axis = self.i32()?;
        let normal_axis = if raw_normal_axis < 0 {
            None
        } else {
            Some(raw_normal_axis)
        };
        let stabilization_time = self.opt_f64()?;
        let distance = DistanceConfig {
            stiffness: self.curve()?,
        };
        let tether = TetherConfig {
            compression: self.f64()?,
        };
        let bending = BendingConfig {
            stiffness: self.f64()?,
        };
        let angle_restoration = AngleRestorationConfig {
            enabled: self.bool()?,
            stiffness: self.curve()?,
            velocity_attenuation: self.f64()?,
            gravity_falloff: self.f64()?,
        };
        let angle_limit = AngleLimitConfig {
            enabled: self.bool()?,
            limit_angle: self.curve()?,
            stiffness: self.f64()?,
        };
        let motion = MotionConfig {
            use_max_distance: self.bool()?,
            max_distance: self.curve()?,
            use_backstop: self.bool()?,
            backstop_radius: self.f64()?,
            backstop_distance: self.curve()?,
            stiffness: self.f64()?,
        };
        let collision = CollisionConfig {
            mode: self.i32()?,
            friction: self.f64()?,
        };
        let normal_alignment_mode = self.i32()? as u8;

        Some(ClothComponentConfig {
            connection_mode,
            rotational_interpolation,
            root_rotation,
            animation_pose_ratio,
            blend_weight,
            gravity,
            gravity_direction,
            gravity_falloff,
            damping,
            radius,
            inertia,
            normal_axis,
            stabilization_time,
            distance,
            tether,
            bending,
            angle_restoration,
            angle_limit,
            motion,
            spring: SpringConfig::default(),
            collision,
            normal_alignment_mode,
        })
    }

    fn selection(&mut self) -> Option<Option<SelectionInit>> {
        if !self.bool()? {
            return Some(None);
        }
        Some(Some(SelectionInit {
            max_connection_distance: self.f64()?,
            positions: self.slice_f32()?,
            attributes: self.slice_i32()?,
        }))
    }

    fn proxy(&mut self) -> Option<Option<ProxyInit>> {
        if !self.bool()? {
            return Some(None);
        }
        Some(Some(ProxyInit {
            pos: self.slice_f32()?,
            attr: self.slice_i32()?,
            parent: self.slice_i32()?,
            depth: self.slice_f32()?,
            root: self.slice_i32()?,
            tri: self.slice_i32()?,
            edges: self.slice_i32()?,
            base_line_start: self.slice_i32()?,
            base_line_count: self.slice_i32()?,
            base_line_data: self.slice_i32()?,
            dist_index: self.slice_i32()?,
            dist_data: self.slice_i32()?,
            dist_val: self.slice_f32()?,
            bend_pairs: self.slice_i32()?,
            bend_rest: self.slice_f32()?,
            bend_sign: self.slice_i32()?,
            v2t: self.slice_f32()?,
            nadj: self.slice_f32()?,
            uv: self.slice_f32()?,
            vtri_index: self.slice_i32()?,
            vtri_data: self.slice_i32()?,
            nor: self.slice_f32()?,
        }))
    }
}

impl ClothCreatePayload {
    pub fn decode(f32_buf: &[f32], i32_buf: &[i32]) -> Option<Self> {
        let mut r = BinReader::new(f32_buf, i32_buf);
        let node_count = r.usize()?;
        let model_node_idx = r.usize()?;
        let init_node_mats = r.slice_f32()?;

        let col_count = r.usize()?;
        if col_count > r.i.len() - r.ii {
            return None;
        }
        let mut colliders = Vec::with_capacity(col_count);
        for _ in 0..col_count {
            colliders.push(ColliderInit {
                node_idx: r.usize()?,
                kind: r.i32()? as u8,
                enabled: r.bool()?,
                center: r.vec3()?,
                size: r.vec3()?,
                direction: r.i32()? as u8,
                reverse_direction: r.bool()?,
                radius_separation: r.bool()?,
                aligned_on_center: r.bool()?,
                is_leg: r.bool()?,
            });
        }

        let bone_count = r.usize()?;
        if bone_count > r.i.len() - r.ii {
            return None;
        }
        let mut bone_cloths = Vec::with_capacity(bone_count);
        for _ in 0..bone_count {
            let cfg = r.component_cfg()?;
            let host_node_idx = r.usize()?;
            let body_scale_ratio = r.f64()?;
            let collider_indices = r.vec_usize()?;
            let chain_count = r.usize()?;
            let entry_count = r.usize()?;
            if entry_count > r.i.len() - r.ii {
                return None;
            }
            let mut entries = Vec::with_capacity(entry_count);
            for _ in 0..entry_count {
                entries.push(BoneEntryInit {
                    node_idx: r.usize()?,
                    parent_node_idx: r.i32()?,
                    bone_parent: r.i32()?,
                    chain_id: r.usize()?,
                    chain_depth: r.usize()?,
                    rest_local_pos: r.vec3()?,
                    rest_local_q: r.quat()?,
                    parent_driven_by_earlier: r.bool()?,
                });
            }
            let skin_bone_node_indices = r.vec_usize()?;
            let align_node_idx = r.i32()?;
            let selection = r.selection()?;
            let proxy = r.proxy()?;
            bone_cloths.push(BoneClothInit {
                cfg,
                host_node_idx,
                body_scale_ratio,
                collider_indices,
                chain_count,
                entries,
                skin_bone_node_indices,
                align_node_idx,
                selection,
                proxy,
            });
        }

        let mesh_count = r.usize()?;
        if mesh_count > r.i.len() - r.ii {
            return None;
        }
        let mut mesh_cloths = Vec::with_capacity(mesh_count);
        for _ in 0..mesh_count {
            let cfg = r.component_cfg()?;
            let host_node_idx = r.usize()?;
            let body_scale_ratio = r.f64()?;
            let collider_indices = r.vec_usize()?;
            let skin_bone_node_indices = r.vec_usize()?;
            let align_node_idx = r.i32()?;
            let selection = r.selection()?;
            let proxy = r.proxy()?;
            let target_count = r.usize()?;
            if target_count > r.i.len() - r.ii {
                return None;
            }
            let mut targets = Vec::with_capacity(target_count);
            for _ in 0..target_count {
                targets.push(MeshTargetInit {
                    mesh_node_idx: r.usize()?,
                    vertex_count: r.usize()?,
                    skeleton_bone_node_indices: r.vec_usize()?,
                    bone_inv_bind_mats: r.slice_f32()?,
                    rest_pos: r.slice_f32()?,
                    rest_norm: r.slice_f32()?,
                    skin_indices: r.slice_i32()?,
                    skin_weights: r.slice_f32()?,
                });
            }
            mesh_cloths.push(MeshClothInit {
                cfg,
                host_node_idx,
                body_scale_ratio,
                collider_indices,
                skin_bone_node_indices,
                align_node_idx,
                selection,
                proxy,
                targets,
            });
        }

        let drape = if r.bool()? {
            Some(DrapeInit {
                hips_node_idx: r.usize()?,
                neck_node_idx: r.usize()?,
                left_up_idx: r.usize()?,
                left_knee_idx: r.usize()?,
                right_up_idx: r.usize()?,
                right_knee_idx: r.usize()?,
            })
        } else {
            None
        };

        Some(Self {
            node_count,
            model_node_idx,
            init_node_mats,
            colliders,
            bone_cloths,
            mesh_cloths,
            drape,
        })
    }
}
