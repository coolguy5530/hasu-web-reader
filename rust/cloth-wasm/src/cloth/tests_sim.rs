//! End-to-end BoneCloth, MeshCloth, and seated drape simulation unit tests.

use super::config::{
    BoneClothInit, BoneEntryInit, ClothCreatePayload, ColliderInit, DrapeInit, MeshClothInit,
    MeshTargetInit, ProxyInit, SelectionInit, SliceRef,
};
use super::math::QUAT_IDENTITY;
use super::tests::{
    default_cfg, mat4_rot_x, mat4_rot_y, mat4_translation, push_f32, push_i32,
};
use super::ClothSim;

#[test]
fn bone_cloth_gravity_colliders_angle_limit_and_teleport() {
    let mut init_mats = Vec::new();
    init_mats.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0));
    init_mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0));
    init_mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.2));
    init_mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.4));

    let mut cfg = default_cfg();
    cfg.gravity = 9.8;
    cfg.angle_limit.enabled = true;
    cfg.angle_limit.limit_angle.v = 45.0;
    cfg.angle_restoration.enabled = true;
    cfg.angle_restoration.stiffness.v = 0.05;
    cfg.motion.use_max_distance = true;
    cfg.motion.max_distance.v = 0.5;
    cfg.motion.use_backstop = true;
    cfg.motion.backstop_radius = 0.1;
    cfg.motion.backstop_distance.v = 0.02;

    let payload = ClothCreatePayload {
        node_count: 4,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: init_mats.len() },
        colliders: vec![ColliderInit {
            node_idx: 0,
            kind: 2,
            enabled: true,
            center: [0.0, 0.85, 0.0],
            size: [0.0, 0.0, 0.0],
            direction: 1,
            reverse_direction: false,
            radius_separation: false,
            aligned_on_center: true,
            is_leg: false,
        }],
        bone_cloths: vec![BoneClothInit {
            cfg,
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![0],
            chain_count: 1,
            entries: vec![
                BoneEntryInit {
                    node_idx: 1,
                    parent_node_idx: 0,
                    bone_parent: -1,
                    chain_id: 0,
                    chain_depth: 0,
                    rest_local_pos: [0.0, 1.0, 0.0],
                    rest_local_q: QUAT_IDENTITY,
                    parent_driven_by_earlier: false,
                },
                BoneEntryInit {
                    node_idx: 2,
                    parent_node_idx: 1,
                    bone_parent: 0,
                    chain_id: 0,
                    chain_depth: 1,
                    rest_local_pos: [0.0, 0.0, 0.2],
                    rest_local_q: QUAT_IDENTITY,
                    parent_driven_by_earlier: false,
                },
                BoneEntryInit {
                    node_idx: 3,
                    parent_node_idx: 2,
                    bone_parent: 1,
                    chain_id: 0,
                    chain_depth: 2,
                    rest_local_pos: [0.0, 0.0, 0.2],
                    rest_local_q: QUAT_IDENTITY,
                    parent_driven_by_earlier: false,
                },
            ],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: None,
        }],
        mesh_cloths: vec![],
        drape: None,
    };

    let mut sim = ClothSim::from_payload(payload, &init_mats, &[]).unwrap();

    for _ in 0..40 {
        sim.step(1.0 / 60.0);
    }
    let tip_y = sim.bone_cloths[0].sys.disp[2 * 3 + 1];
    assert!(tip_y < 0.99, "expected chain tip to droop, got y={tip_y}");
    assert!(tip_y >= 0.84, "plane collider should hold tip above 0.85, got y={tip_y}");

    assert_eq!(sim.bone_out[7], 1.0);
    assert_eq!(sim.bone_out[8 + 7], 2.0);
    assert_eq!(sim.bone_out[16 + 7], 2.0);
    let q_tip = [
        sim.bone_out[16 + 3] as f64,
        sim.bone_out[16 + 4] as f64,
        sim.bone_out[16 + 5] as f64,
        sim.bone_out[16 + 6] as f64,
    ];
    let q_norm = (q_tip[0] * q_tip[0] + q_tip[1] * q_tip[1] + q_tip[2] * q_tip[2] + q_tip[3] * q_tip[3]).sqrt();
    assert!((q_norm - 1.0).abs() < 1e-4, "bone quaternion not unit: {q_norm}");

    // Teleport host by 5 m
    sim.node_mats[0..16].copy_from_slice(&mat4_translation(5.0, 0.0, 0.0));
    sim.node_mats[16..32].copy_from_slice(&mat4_translation(5.0, 1.0, 0.0));
    sim.node_mats[32..48].copy_from_slice(&mat4_translation(5.0, 1.0, 0.2));
    sim.node_mats[48..64].copy_from_slice(&mat4_translation(5.0, 1.0, 0.4));
    sim.step(1.0 / 60.0);
    let new_tip_x = sim.bone_cloths[0].sys.disp[2 * 3];
    assert!((new_tip_x - 5.0).abs() < 0.05, "teleport failed: x={new_tip_x}");
}

#[test]
fn bone_cloth_automatic_mesh_custom_skinning_and_tri_rotations() {
    let mut f32_buf = Vec::new();
    let mut i32_buf = Vec::new();
    // 3 chains around a circle + 1 custom skinning body bone
    // Nodes: 0 host, 1 body_bone, 2..=7 chain bones (3 chains * 2 bones)
    let mut mats = Vec::new();
    mats.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0)); // 0 host
    mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0)); // 1 body_bone
    let xs = [-0.15, 0.0, 0.15];
    let zs = [0.0, 0.15, 0.0];
    for c in 0..3 {
        mats.extend_from_slice(&mat4_translation(xs[c], 1.0, zs[c]));
        mats.extend_from_slice(&mat4_translation(xs[c], 0.7, zs[c]));
    }
    let init_node_mats = push_f32(&mut f32_buf, &mats);

    let mut entries = Vec::new();
    for c in 0..3 {
        let r_node = 2 + c * 2;
        let c_node = r_node + 1;
        entries.push(BoneEntryInit {
            node_idx: r_node,
            parent_node_idx: 0,
            bone_parent: -1,
            chain_id: c,
            chain_depth: 0,
            rest_local_pos: [xs[c], 1.0, zs[c]],
            rest_local_q: QUAT_IDENTITY,
            parent_driven_by_earlier: false,
        });
        entries.push(BoneEntryInit {
            node_idx: c_node,
            parent_node_idx: r_node as i32,
            bone_parent: (c * 2) as i32,
            chain_id: c,
            chain_depth: 1,
            rest_local_pos: [0.0, -0.3, 0.0],
            rest_local_q: QUAT_IDENTITY,
            parent_driven_by_earlier: false,
        });
    }

    // Build prebuilt proxy with triangle rotation tables (v2t, nadj, uv, vtri)
    let mut px_pos = Vec::new();
    for c in 0..3 {
        px_pos.extend_from_slice(&[xs[c] as f32, 1.0, zs[c] as f32]);
        px_pos.extend_from_slice(&[xs[c] as f32, 0.7, zs[c] as f32]);
    }
    let mut v2t = Vec::new();
    let mut nadj = Vec::new();
    let mut uv = Vec::new();
    for c in 0..3 {
        v2t.extend_from_slice(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
        nadj.extend_from_slice(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
        uv.extend_from_slice(&[c as f32 * 0.5, 0.0, c as f32 * 0.5, 1.0]);
    }
    let proxy = ProxyInit {
        pos: push_f32(&mut f32_buf, &px_pos),
        attr: push_i32(&mut i32_buf, &[1, 2, 1, 2, 1, 2]),
        parent: push_i32(&mut i32_buf, &[-1, 0, -1, 2, -1, 4]),
        depth: push_f32(&mut f32_buf, &[0.0, 1.0, 0.0, 1.0, 0.0, 1.0]),
        root: push_i32(&mut i32_buf, &[0, 0, 2, 2, 4, 4]),
        tri: push_i32(&mut i32_buf, &[0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]),
        edges: push_i32(&mut i32_buf, &[0, 1, 2, 3, 4, 5, 1, 3, 3, 5]),
        base_line_start: push_i32(&mut i32_buf, &[0, 2, 4]),
        base_line_count: push_i32(&mut i32_buf, &[2, 2, 2]),
        base_line_data: push_i32(&mut i32_buf, &[0, 1, 2, 3, 4, 5]),
        dist_index: push_i32(&mut i32_buf, &[0, (1 << 20) | 0, 0, (1 << 20) | 1, 0, (1 << 20) | 2]),
        dist_data: push_i32(&mut i32_buf, &[0, 2, 4]),
        dist_val: push_f32(&mut f32_buf, &[0.3, 0.3, 0.3]),
        bend_pairs: SliceRef::default(),
        bend_rest: SliceRef::default(),
        bend_sign: SliceRef::default(),
        v2t: push_f32(&mut f32_buf, &v2t),
        nadj: push_f32(&mut f32_buf, &nadj),
        uv: push_f32(&mut f32_buf, &uv),
        vtri_index: push_i32(&mut i32_buf, &[
            (2 << 20) | 0,
            (1 << 20) | 2,
            (3 << 20) | 3,
            (3 << 20) | 6,
            (1 << 20) | 9,
            (2 << 20) | 10,
        ]),
        vtri_data: push_i32(&mut i32_buf, &[0, 1, 0, 1, 2, 3, 0, 1, 2, 3, 2, 3]),
        nor: SliceRef::default(),
    };

    let mut cfg = default_cfg();
    cfg.connection_mode = 1; // AutomaticMesh
    cfg.normal_alignment_mode = 1;

    let payload = ClothCreatePayload {
        node_count: 8,
        model_node_idx: 0,
        init_node_mats,
        colliders: vec![],
        bone_cloths: vec![BoneClothInit {
            cfg,
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![],
            chain_count: 3,
            entries,
            skin_bone_node_indices: vec![1],
            align_node_idx: -1,
            selection: None,
            proxy: Some(proxy),
        }],
        mesh_cloths: vec![],
        drape: None,
    };

    let mut sim = ClothSim::from_payload(payload, &f32_buf, &i32_buf).unwrap();
    // Rotate custom skinning bone around Y so moving particles' base pose follows it
    sim.node_mats[16..32].copy_from_slice(&mat4_rot_y(0.4, 0.0, 1.0, 0.0));
    for _ in 0..10 {
        sim.step(1.0 / 60.0);
    }
    for &v in &sim.bone_out {
        assert!(v.is_finite());
    }
    // Custom-skinned moving particle 3 (center hem) should have rotated in X away from 0
    assert!(sim.bone_cloths[0].sys.anim_pos[3 * 3].abs() > 0.02);
}

#[test]
fn mesh_cloth_bending_edge_collision_and_seated_drape() {
    let mut f32_buf: Vec<f32> = Vec::new();
    let mut i32_buf: Vec<i32> = Vec::new();

    let mut mats_raw = Vec::new();
    mats_raw.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0)); // 0 model
    mats_raw.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0)); // 1 hips
    mats_raw.extend_from_slice(&mat4_translation(0.0, 1.5, 0.0)); // 2 neck
    mats_raw.extend_from_slice(&mat4_translation(0.1, 0.95, 0.0)); // 3 l_up
    mats_raw.extend_from_slice(&mat4_translation(0.1, 0.5, 0.0)); // 4 l_knee
    mats_raw.extend_from_slice(&mat4_translation(-0.1, 0.95, 0.0)); // 5 r_up
    mats_raw.extend_from_slice(&mat4_translation(-0.1, 0.5, 0.0)); // 6 r_knee
    mats_raw.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0)); // 7 mesh
    let init_node_mats = push_f32(&mut f32_buf, &mats_raw);

    let p_pos_data: [f32; 18] = [
        -0.12, 0.98, 0.12,
        0.0, 0.98, 0.14,
        0.12, 0.98, 0.12,
        -0.12, 0.72, 0.12,
        0.0, 0.72, 0.14,
        0.12, 0.72, 0.12,
    ];
    let p_attr_data: [i32; 6] = [1, 1, 1, 2, 2, 2];
    let p_parent_data: [i32; 6] = [-1, -1, -1, 0, 1, 2];
    let p_root_data: [i32; 6] = [0, 1, 2, 0, 1, 2];
    let p_depth_data: [f32; 6] = [0.0, 0.0, 0.0, 1.0, 1.0, 1.0];
    let p_tri_data: [i32; 12] = [0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2];
    let p_edges_data: [i32; 14] = [0, 3, 1, 4, 2, 5, 3, 4, 4, 5, 0, 1, 1, 2];
    let dist_index_data: [i32; 6] = [
        0,
        0,
        0,
        (2 << 20) | 0,
        (3 << 20) | 2,
        (2 << 20) | 5,
    ];
    let dist_data_arr: [i32; 7] = [0, 4, 1, 3, 5, 2, 4];
    let dist_val_arr: [f32; 7] = [0.26, -0.122, 0.26, -0.122, -0.122, 0.26, -0.122];
    let bend_pairs_data: [i32; 4] = [0, 5, 1, 4];
    let bend_rest_data: [f32; 1] = [0.0];
    let bend_sign_data: [i32; 1] = [1];

    let proxy = ProxyInit {
        pos: push_f32(&mut f32_buf, &p_pos_data),
        attr: push_i32(&mut i32_buf, &p_attr_data),
        parent: push_i32(&mut i32_buf, &p_parent_data),
        depth: push_f32(&mut f32_buf, &p_depth_data),
        root: push_i32(&mut i32_buf, &p_root_data),
        tri: push_i32(&mut i32_buf, &p_tri_data),
        edges: push_i32(&mut i32_buf, &p_edges_data),
        base_line_start: push_i32(&mut i32_buf, &[0, 2, 4]),
        base_line_count: push_i32(&mut i32_buf, &[2, 2, 2]),
        base_line_data: push_i32(&mut i32_buf, &[0, 3, 1, 4, 2, 5]),
        dist_index: push_i32(&mut i32_buf, &dist_index_data),
        dist_data: push_i32(&mut i32_buf, &dist_data_arr),
        dist_val: push_f32(&mut f32_buf, &dist_val_arr),
        bend_pairs: push_i32(&mut i32_buf, &bend_pairs_data),
        bend_rest: push_f32(&mut f32_buf, &bend_rest_data),
        bend_sign: push_i32(&mut i32_buf, &bend_sign_data),
        v2t: SliceRef::default(),
        nadj: SliceRef::default(),
        uv: SliceRef::default(),
        vtri_index: SliceRef::default(),
        vtri_data: SliceRef::default(),
        nor: SliceRef::default(),
    };

    let hips_inv = mat4_translation(0.0, -1.0, 0.0);
    let skin_idx_data = [0_i32; 24];
    let mut skin_wt_data = [0.0_f32; 24];
    for v in 0..6 {
        skin_wt_data[v * 4] = 1.0;
    }

    let mut cfg = default_cfg();
    cfg.gravity = 9.8;
    cfg.bending.stiffness = 0.5;
    cfg.angle_restoration.enabled = true;
    cfg.angle_restoration.stiffness.v = 0.3;
    cfg.collision.mode = 2; // Edge mode

    let payload = ClothCreatePayload {
        node_count: 8,
        model_node_idx: 0,
        init_node_mats,
        colliders: vec![ColliderInit {
            node_idx: 3,
            kind: 1,
            enabled: true,
            center: [0.0, -0.2, 0.0],
            size: [0.08, 0.06, 0.45],
            direction: 1,
            reverse_direction: false,
            radius_separation: true,
            aligned_on_center: true,
            is_leg: true,
        }],
        bone_cloths: vec![],
        mesh_cloths: vec![MeshClothInit {
            cfg,
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![0],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: Some(SelectionInit {
                max_connection_distance: 0.35,
                positions: SliceRef::default(),
                attributes: SliceRef::default(),
            }),
            proxy: Some(proxy),
            targets: vec![MeshTargetInit {
                mesh_node_idx: 7,
                vertex_count: 6,
                skeleton_bone_node_indices: vec![1],
                bone_inv_bind_mats: push_f32(&mut f32_buf, &hips_inv),
                rest_pos: push_f32(&mut f32_buf, &p_pos_data),
                rest_norm: SliceRef::default(),
                skin_indices: push_i32(&mut i32_buf, &skin_idx_data),
                skin_weights: push_f32(&mut f32_buf, &skin_wt_data),
            }],
        }],
        drape: Some(DrapeInit {
            hips_node_idx: 1,
            neck_node_idx: 2,
            left_up_idx: 3,
            left_knee_idx: 4,
            right_up_idx: 5,
            right_knee_idx: 6,
        }),
    };

    let mut sim = ClothSim::from_payload(payload, &f32_buf, &i32_buf).unwrap();
    assert!(sim.drape_lift.is_some());
    assert!(sim.mesh_cloths[0].sys.drape.is_some());

    // Raise both thighs ~85 degrees forward (seated pose)
    sim.node_mats[4 * 16..5 * 16].copy_from_slice(&mat4_translation(0.1, 0.91, 0.45));
    sim.node_mats[6 * 16..7 * 16].copy_from_slice(&mat4_translation(-0.1, 0.91, 0.45));
    sim.node_mats[3 * 16..4 * 16].copy_from_slice(&mat4_rot_x(-1.45, 0.1, 0.95, 0.0));

    for _ in 0..30 {
        sim.step(1.0 / 60.0);
    }

    assert_eq!(sim.drape_lift.as_ref().unwrap().target, [1.0, 1.0]);
    assert!(sim.mesh_cloths[0].sys.draping);

    let out_pos = &sim.mesh_cloths[0].targets[0].out_pos;
    assert_eq!(out_pos.len(), 18);
    let mut max_diff = 0.0_f32;
    for i in 9..18 {
        assert!(out_pos[i].is_finite());
        let d = (out_pos[i] - p_pos_data[i]).abs();
        if d > max_diff {
            max_diff = d;
        }
    }
    assert!(max_diff > 1e-4, "expected deformed mesh vertices to move, max_diff={max_diff}");

    // Reset should restore mesh out_pos back to rest_pos
    sim.reset();
    assert_eq!(sim.mesh_cloths[0].targets[0].out_pos, p_pos_data);
}

#[test]
fn mesh_cloth_selection_fallback_and_custom_skinning() {
    let mut f32_buf: Vec<f32> = Vec::new();
    let mut i32_buf: Vec<i32> = Vec::new();

    let mut mats = Vec::new();
    mats.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0)); // 0 model/host/mesh
    mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0)); // 1 skeleton/custom bone
    let init_node_mats = push_f32(&mut f32_buf, &mats);

    let sel_pos: [f32; 12] = [
        -0.1, 1.0, 0.0,
        0.1, 1.0, 0.0,
        -0.1, 0.8, 0.0,
        0.1, 0.8, 0.0,
    ];
    let sel_attr: [i32; 4] = [1, 1, 2, 2];
    let norms: [f32; 12] = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
    let inv_bind = mat4_translation(0.0, -1.0, 0.0);
    let skin_idx = [0_i32; 16];
    let mut skin_wt = [0.0_f32; 16];
    for v in 0..4 {
        skin_wt[v * 4] = 1.0;
    }

    let mut cfg = default_cfg();
    cfg.gravity = 9.8;
    cfg.bending.stiffness = 0.5;

    let payload = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats,
        colliders: vec![],
        bone_cloths: vec![],
        mesh_cloths: vec![MeshClothInit {
            cfg,
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![],
            skin_bone_node_indices: vec![1],
            align_node_idx: -1,
            selection: Some(SelectionInit {
                max_connection_distance: 0.3,
                positions: push_f32(&mut f32_buf, &sel_pos),
                attributes: push_i32(&mut i32_buf, &sel_attr),
            }),
            proxy: None,
            targets: vec![MeshTargetInit {
                mesh_node_idx: 0,
                vertex_count: 4,
                skeleton_bone_node_indices: vec![1],
                bone_inv_bind_mats: push_f32(&mut f32_buf, &inv_bind),
                rest_pos: push_f32(&mut f32_buf, &sel_pos),
                rest_norm: push_f32(&mut f32_buf, &norms),
                skin_indices: push_i32(&mut i32_buf, &skin_idx),
                skin_weights: push_f32(&mut f32_buf, &skin_wt),
            }],
        }],
        drape: None,
    };

    let mut sim = ClothSim::from_payload(payload, &f32_buf, &i32_buf).unwrap();
    sim.node_mats[16..32].copy_from_slice(&mat4_translation(0.1, 1.0, 0.0));
    for _ in 0..15 {
        sim.step(1.0 / 60.0);
    }
    for &v in &sim.mesh_cloths[0].targets[0].out_pos {
        assert!(v.is_finite());
    }
}


/// A three-bone chain hanging off a host with a plane collider under it (the first test's).
fn swinging_chain() -> ClothSim {
    let mut init_mats = Vec::new();
    for p in [[0.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 1.0, 0.2], [0.0, 1.0, 0.4]] {
        init_mats.extend_from_slice(&mat4_translation(p[0], p[1], p[2]));
    }
    let mut cfg = default_cfg();
    cfg.gravity = 9.8;
    let entry = |node_idx: usize, parent: i32, bone_parent: i32, depth: usize, rest: [f64; 3]| BoneEntryInit {
        node_idx,
        parent_node_idx: parent,
        bone_parent,
        chain_id: 0,
        chain_depth: depth,
        rest_local_pos: rest,
        rest_local_q: QUAT_IDENTITY,
        parent_driven_by_earlier: false,
    };
    let payload = ClothCreatePayload {
        node_count: 4,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: init_mats.len() },
        colliders: vec![ColliderInit {
            node_idx: 0,
            kind: 2,
            enabled: true,
            center: [0.0, 0.85, 0.0],
            size: [0.0, 0.0, 0.0],
            direction: 1,
            reverse_direction: false,
            radius_separation: false,
            aligned_on_center: true,
            is_leg: false,
        }],
        bone_cloths: vec![BoneClothInit {
            cfg,
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![0],
            chain_count: 1,
            entries: vec![
                entry(1, 0, -1, 0, [0.0, 1.0, 0.0]),
                entry(2, 1, 0, 1, [0.0, 0.0, 0.2]),
                entry(3, 2, 1, 2, [0.0, 0.0, 0.2]),
            ],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: None,
        }],
        mesh_cloths: vec![],
        drape: None,
    };
    ClothSim::from_payload(payload, &init_mats, &[]).unwrap()
}

/// The chain's nodes at frame `f` (the host swinging along x), each turned `yaw` about y and moved by `t`.
fn swing_mats(sim: &mut ClothSim, f: usize, yaw: f64, t: [f64; 3]) {
    let x = 0.3 * (f as f64 * 0.25).sin();
    let (c, s) = (yaw.cos(), yaw.sin());
    for (k, p) in [[x, 0.0, 0.0], [x, 1.0, 0.0], [x, 1.0, 0.2], [x, 1.0, 0.4]].iter().enumerate() {
        let m = mat4_rot_y(yaw, c * p[0] + s * p[2] + t[0], p[1] + t[1], -s * p[0] + c * p[2] + t[2]);
        sim.node_mats[k * 16..k * 16 + 16].copy_from_slice(&m);
    }
}

#[test]
fn rebase_carries_the_cloth_with_a_rigid_move_of_the_world() {
    let mut a = swinging_chain();
    let mut b = swinging_chain();
    for f in 0..30 {
        swing_mats(&mut a, f, 0.0, [0.0, 0.0, 0.0]);
        swing_mats(&mut b, f, 0.0, [0.0, 0.0, 0.0]);
        a.step(1.0 / 60.0);
        b.step(1.0 / 60.0);
    }
    // b's world turned a quarter round and moved: the cloth with it, mid-swing
    let (yaw, t) = (std::f64::consts::FRAC_PI_2, [3.0, 0.5, -2.0]);
    b.rebase([0.0, (yaw / 2.0).sin(), 0.0, (yaw / 2.0).cos()], t);
    for f in 30..50 {
        swing_mats(&mut a, f, 0.0, [0.0, 0.0, 0.0]);
        swing_mats(&mut b, f, yaw, t);
        a.step(1.0 / 60.0);
        b.step(1.0 / 60.0);
    }
    let (pa, pb) = (&a.bone_cloths[0].sys.disp, &b.bone_cloths[0].sys.disp);
    let (c, s) = (yaw.cos(), yaw.sin());
    for i in 0..pa.len() / 3 {
        let (x, y, z) = (pa[i * 3], pa[i * 3 + 1], pa[i * 3 + 2]);
        let want = [c * x + s * z + t[0], y + t[1], -s * x + c * z + t[2]];
        for k in 0..3 {
            assert!((pb[i * 3 + k] - want[k]).abs() < 1e-4, "particle {i} axis {k}: {} vs {}", pb[i * 3 + k], want[k]);
        }
    }
    // and it was swinging, not at rest: a reset would have put the tip straight below the host
    let (hx, tip_x) = (0.3 * (49.0_f64 * 0.25).sin(), pa[2 * 3]);
    assert!((tip_x - hx).abs() > 1e-3, "the chain should lag its host mid-swing");
}
