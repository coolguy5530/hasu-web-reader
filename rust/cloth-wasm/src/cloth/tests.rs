//! Comprehensive unit tests for the MagicaCloth 2 Rust/WASM solver.

use std::f64::consts::{FRAC_PI_2, PI};

use super::collider::{ColliderHistory, PbdCollider};
use super::config::{
    AngleLimitConfig, AngleRestorationConfig, BendingConfig, ClothComponentConfig, ColliderInit,
    CollisionConfig, CurveParam, DistanceConfig, DrapeInit, InertiaConfig, MotionConfig, SliceRef,
    SpringConfig, TetherConfig,
};
use super::drape::{DrapeWeightsState, ThighLiftState, thigh_side};
use super::math::{
    Mat4, QUAT_IDENTITY, Vec3, closest_segments, custom_skinning_weights, mat4_decompose,
    mat4_invert, mat4_mul, q_from_axis_angle, q_from_unit_vectors, q_rotate, q_slerp, v3_dist,
};
use super::solver::PbdParticleSystem;
use super::{
    cloth_bone_out_ptr, cloth_create, cloth_deform_meshes, cloth_destroy, cloth_mesh_out_len,
    cloth_mesh_out_ptr, cloth_node_mats_ptr, cloth_particles_snapshot, cloth_reset,
    cloth_set_external_capsules, cloth_snap_f32_ptr, cloth_snap_fixed_ptr, cloth_step,
};

pub(super) fn mat4_translation(x: f64, y: f64, z: f64) -> [f32; 16] {
    [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        x as f32, y as f32, z as f32, 1.0,
    ]
}

pub(super) fn mat4_rot_x(rad: f64, tx: f64, ty: f64, tz: f64) -> [f32; 16] {
    let c = rad.cos() as f32;
    let s = rad.sin() as f32;
    [
        1.0, 0.0, 0.0, 0.0,
        0.0, c, s, 0.0,
        0.0, -s, c, 0.0,
        tx as f32, ty as f32, tz as f32, 1.0,
    ]
}

pub(super) fn mat4_rot_y(rad: f64, tx: f64, ty: f64, tz: f64) -> [f32; 16] {
    let c = rad.cos() as f32;
    let s = rad.sin() as f32;
    [
        c, 0.0, -s, 0.0,
        0.0, 1.0, 0.0, 0.0,
        s, 0.0, c, 0.0,
        tx as f32, ty as f32, tz as f32, 1.0,
    ]
}

pub(super) fn default_cfg() -> ClothComponentConfig {
    ClothComponentConfig {
        connection_mode: 0,
        rotational_interpolation: 0.5,
        root_rotation: 0.5,
        animation_pose_ratio: 0.5,
        blend_weight: 1.0,
        gravity: 5.0,
        gravity_direction: [0.0, -1.0, 0.0],
        gravity_falloff: 0.0,
        damping: CurveParam { v: 0.05, c: vec![] },
        radius: CurveParam { v: 0.02, c: vec![] },
        inertia: InertiaConfig {
            world: 1.0,
            local: 1.0,
            depth: 0.0,
            centrifugal: 0.0,
            move_limit: None,
            rot_limit: None,
            particle_limit: None,
            teleport_mode: 0,
            teleport_distance: 0.5,
            teleport_rotation: 90.0,
            smoothing: None,
        },
        normal_axis: Some(1),
        stabilization_time: Some(0.0),
        distance: DistanceConfig {
            stiffness: CurveParam { v: 0.9, c: vec![] },
        },
        tether: TetherConfig { compression: 0.6 },
        bending: BendingConfig { stiffness: 0.0 },
        angle_restoration: AngleRestorationConfig {
            enabled: false,
            stiffness: CurveParam { v: 0.2, c: vec![] },
            velocity_attenuation: 0.8,
            gravity_falloff: 0.0,
        },
        angle_limit: AngleLimitConfig {
            enabled: false,
            limit_angle: CurveParam { v: 60.0, c: vec![] },
            stiffness: 1.0,
        },
        motion: MotionConfig {
            use_max_distance: false,
            max_distance: CurveParam { v: 0.2, c: vec![] },
            use_backstop: false,
            backstop_radius: 0.1,
            backstop_distance: CurveParam { v: 0.0, c: vec![] },
            stiffness: 1.0,
        },
        spring: SpringConfig::default(),
        collision: CollisionConfig {
            mode: 1,
            friction: 0.1,
        },
        normal_alignment_mode: 0,
    }
}

pub(super) fn push_f32(buf: &mut Vec<f32>, vals: &[f32]) -> SliceRef {
    let off = buf.len();
    buf.extend_from_slice(vals);
    SliceRef { off, len: vals.len() }
}

pub(super) fn push_i32(buf: &mut Vec<i32>, vals: &[i32]) -> SliceRef {
    let off = buf.len();
    buf.extend_from_slice(vals);
    SliceRef { off, len: vals.len() }
}

#[test]
fn math_helpers_and_curves() {
    let m: Mat4 = [
        0.0, 2.0, 0.0, 0.0,
        -2.0, 0.0, 0.0, 0.0,
        0.0, 0.0, 2.0, 0.0,
        3.0, -4.0, 5.0, 1.0,
    ];
    let inv = mat4_invert(&m);
    let prod = mat4_mul(&m, &inv);
    for r in 0..4 {
        for c in 0..4 {
            let expected = if r == c { 1.0 } else { 0.0 };
            assert!((prod[c * 4 + r] - expected).abs() < 1e-9);
        }
    }
    let (pos, q, scale) = mat4_decompose(&m);
    assert!(v3_dist(pos, [3.0, -4.0, 5.0]) < 1e-9);
    assert!(v3_dist(scale, [2.0, 2.0, 2.0]) < 1e-9);
    let rot_x = q_rotate(q, [1.0, 0.0, 0.0]);
    assert!(v3_dist(rot_x, [0.0, 1.0, 0.0]) < 1e-9);

    let half_q = q_slerp(QUAT_IDENTITY, q_from_axis_angle([0.0, 0.0, 1.0], FRAC_PI_2), 0.5);
    let rot_45 = q_rotate(half_q, [1.0, 0.0, 0.0]);
    let s2 = std::f64::consts::FRAC_1_SQRT_2;
    assert!(v3_dist(rot_45, [s2, s2, 0.0]) < 1e-9);

    let opp = q_from_unit_vectors([1.0, 0.0, 0.0], [-1.0, 0.0, 0.0]);
    assert!(v3_dist(q_rotate(opp, [1.0, 0.0, 0.0]), [-1.0, 0.0, 0.0]) < 1e-9);

    let (s, t) = closest_segments([0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.5, 1.0, -1.0], [0.5, 1.0, 1.0]);
    assert!((s - 0.5).abs() < 1e-9 && (t - 0.5).abs() < 1e-9);

    let curve = CurveParam {
        v: 2.0,
        c: vec![0.0, 0.5, 1.0],
    };
    assert!((curve.eval(0.0) - 0.0).abs() < 1e-9);
    assert!((curve.eval(0.5) - 1.0).abs() < 1e-9);
    assert!((curve.eval(0.75) - 1.5).abs() < 1e-9);

    let (idx, w) = custom_skinning_weights(
        &[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0]],
        &[[0.0, 0.0, 0.0], [0.25, 0.0, 0.0]],
        &[0.0, 1.0],
    )
    .unwrap();
    assert_eq!(idx[0], -1);
    assert_eq!(idx[4], 0);
    assert!(w[4] > w[5] && (w[4] + w[5] - 1.0).abs() < 1e-6);
}

#[test]
fn colliders_sphere_tapered_capsule_and_plane() {
    let identity: Mat4 = [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.0, 0.0, 0.0, 1.0,
    ];

    // Sphere point & edge
    let mut sphere = PbdCollider::from_init(&ColliderInit {
        node_idx: 0,
        kind: 0,
        enabled: true,
        center: [0.0, 0.0, 0.0],
        size: [0.5, 0.0, 0.0],
        direction: 1,
        reverse_direction: false,
        radius_separation: false,
        aligned_on_center: true,
        is_leg: false,
    });
    sphere.update_world(&identity);
    let (d, out, n) = sphere.detect_point([0.2, 0.0, 0.0], 0.1);
    assert!(d < 0.0);
    assert!((out[0] - 0.6).abs() < 1e-9);
    assert!(v3_dist(n, [1.0, 0.0, 0.0]) < 1e-9);

    let mut seg = [0.2, -0.5, 0.0, 0.2, 0.5, 0.0];
    let (ed, _) = sphere.detect_edge(&mut seg, 0.05, 0.05, 0.05);
    assert!(ed < 0.0);
    assert!(seg[0] > 0.5 && seg[3] > 0.5);

    // Tapered capsule: bottom r=0.1 at y=-0.4, top r=0.3 at y=+0.2
    let mut cap = PbdCollider::from_init(&ColliderInit {
        node_idx: 0,
        kind: 1,
        enabled: true,
        center: [0.0, 0.0, 0.0],
        size: [0.1, 0.3, 1.0],
        direction: 1,
        reverse_direction: false,
        radius_separation: true,
        aligned_on_center: true,
        is_leg: false,
    });
    cap.update_world(&identity);
    assert!((cap.world_ra - 0.1).abs() < 1e-9);
    assert!((cap.world_rb - 0.3).abs() < 1e-9);
    let (d_bot, out_bot, _) = cap.detect_point([0.15, cap.world_a[1], 0.0], 0.0);
    assert!(d_bot > 0.0 && (out_bot[0] - 0.15).abs() < 1e-9);
    let (d_top, out_top, _) = cap.detect_point([0.15, cap.world_b[1], 0.0], 0.0);
    assert!(d_top < 0.0 && (out_top[0] - 0.3).abs() < 1e-6);

    // Edge brushing the wide top of the tapered capsule: pushed outward past 0.30
    let mut cap_seg = [0.28, -0.2, 0.0, 0.28, 0.2, 0.0];
    let (cd, _) = cap.detect_edge(&mut cap_seg, 0.02, 0.02, 0.02);
    assert!(cd < 0.0 && cap_seg[3] > 0.30, "cd={cd}, x1={}", cap_seg[3]);

    // Plane
    let mut plane = PbdCollider::from_init(&ColliderInit {
        node_idx: 0,
        kind: 2,
        enabled: true,
        center: [0.0, 0.0, 0.0],
        size: [0.0, 0.0, 0.0],
        direction: 1,
        reverse_direction: false,
        radius_separation: false,
        aligned_on_center: true,
        is_leg: false,
    });
    plane.update_world(&identity);
    let (pd, pout, pn) = plane.detect_point([0.0, -0.1, 0.0], 0.05);
    assert!(pd < 0.0 && (pout[1] - 0.05).abs() < 1e-9 && v3_dist(pn, [0.0, 1.0, 0.0]) < 1e-9);

    // Jump detection & step interpolation
    let mut hist = ColliderHistory::default();
    sphere.copy_world_to(&mut hist);
    let moved = [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        2.0, 0.0, 0.0, 1.0,
    ];
    sphere.update_world(&moved);
    assert!(sphere.jumped);
    sphere.set_step(0.0, 0.5, Some(&hist), None);
    assert!((sphere.cur_a[0] - 1.0).abs() < 1e-9);
}

#[test]
fn constraints_tether_volume_bending_and_world_inertia() {
    let identity: Mat4 = [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.0, 0.0, 0.0, 1.0,
    ];

    // 4-particle tetrahedron with volume bending constraint (sign == 100) + tether + world inertia
    let mut cfg = default_cfg();
    cfg.gravity = 0.0;
    cfg.bending.stiffness = 0.8;
    cfg.inertia.world = 0.5;
    cfg.inertia.smoothing = Some(0.5);
    cfg.inertia.move_limit = Some(2.0);
    cfg.inertia.rot_limit = Some(180.0);
    cfg.inertia.particle_limit = Some(3.0);
    cfg.inertia.centrifugal = 0.5;
    cfg.stabilization_time = Some(0.05);

    let mut sys = PbdParticleSystem::new(4, cfg, 0, vec![]);
    let pts: [Vec3; 4] = [
        [0.0, 0.0, 0.0],
        [0.2, 0.0, 0.0],
        [0.0, 0.2, 0.0],
        [0.0, 0.0, 0.2],
    ];
    for i in 0..4 {
        sys.anim_pos[i * 3..i * 3 + 3].copy_from_slice(&pts[i]);
        sys.inv_mass[i] = if i == 0 { 0.0 } else { 1.0 };
        sys.parent_idx[i] = if i == 0 { -1 } else { 0 };
        sys.root_idx[i] = 0;
        sys.depth[i] = if i == 0 { 0.0 } else { 1.0 };
    }
    sys.bake_per_particle_curves();
    sys.set_initial_pose(&identity, 1.0);
    sys.bend_pairs = vec![0, 1, 2, 3];
    // Rest volume of (0.2, 0.2, 0.2) tetrahedron in Unity mirrored space = -(0.008 / 6) * 1000
    sys.bend_rest = vec![-(0.008 / 6.0) * 1000.0];
    sys.bend_sign = vec![100];

    let mut cols: Vec<PbdCollider> = vec![];
    // First frame resets & runs steps
    sys.frame(1.0 / 50.0, 1.0, &identity, &mut cols, &[], None);
    // Squish particle 3 inward; volume constraint & tether should push it back out
    sys.pos[3 * 3 + 2] = 0.02;
    let moved_host = [
        0.98, 0.0, 0.198997, 0.0,
        0.0, 1.0, 0.0, 0.0,
        -0.198997, 0.0, 0.98, 0.0,
        0.05, 0.0, 0.0, 1.0,
    ];
    sys.frame(1.0 / 50.0, 1.0, &moved_host, &mut cols, &[], None);
    assert!(sys.pos[3 * 3 + 2] > 0.05, "volume/tether should restore z, got {}", sys.pos[3 * 3 + 2]);
    // Substep cap: huge dt (0.5 s = 25 steps due) caps at 5 steps and stays finite
    sys.frame(0.5, 1.0, &moved_host, &mut cols, &[], None);
    for &p in &sys.disp {
        assert!(p.is_finite());
    }
    // Zero dt follows rigidly without NaN
    let rigid_host = [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.1, 0.0, 0.0, 1.0,
    ];
    sys.frame(0.0, 1.0, &rigid_host, &mut cols, &[], None);
    assert!((sys.disp[0] - sys.anim_pos[0]).abs() < 1e-6);
}

#[test]
fn thigh_lift_hysteresis_and_drape_weights() {
    assert_eq!(thigh_side(0.0, [0.1, -0.1]), 2);
    assert_eq!(thigh_side(0.08, [0.1, -0.1]), 0);
    assert_eq!(thigh_side(-0.08, [0.1, -0.1]), 1);

    let mut mats = Vec::new();
    mats.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0));
    mats.extend_from_slice(&mat4_translation(0.1, 1.0, 0.0));
    mats.extend_from_slice(&mat4_translation(0.1, 0.5, 0.0));
    mats.extend_from_slice(&mat4_translation(-0.1, 1.0, 0.0));
    mats.extend_from_slice(&mat4_translation(-0.1, 0.5, 0.0));
    let init = DrapeInit {
        hips_node_idx: 0,
        neck_node_idx: 0,
        left_up_idx: 1,
        left_knee_idx: 2,
        right_up_idx: 3,
        right_knee_idx: 4,
    };
    let mut lift = ThighLiftState::new(0, &init, &mats);
    lift.aim(&mats);
    assert_eq!(lift.target, [0.0, 0.0]);

    let ang_80 = 80.0 * PI / 180.0;
    mats[2 * 16..3 * 16].copy_from_slice(&mat4_translation(
        0.1,
        1.0 - 0.5 * ang_80.cos(),
        0.5 * ang_80.sin(),
    ));
    lift.aim(&mats);
    assert_eq!(lift.target, [1.0, 0.0]);

    let ang_68 = 68.0 * PI / 180.0;
    mats[2 * 16..3 * 16].copy_from_slice(&mat4_translation(
        0.1,
        1.0 - 0.5 * ang_68.cos(),
        0.5 * ang_68.sin(),
    ));
    lift.aim(&mats);
    assert_eq!(lift.target, [1.0, 0.0]);

    let ang_50 = 50.0 * PI / 180.0;
    mats[2 * 16..3 * 16].copy_from_slice(&mat4_translation(
        0.1,
        1.0 - 0.5 * ang_50.cos(),
        0.5 * ang_50.sin(),
    ));
    lift.aim(&mats);
    assert_eq!(lift.target, [0.0, 0.0]);

    let mut dw = DrapeWeightsState::default();
    dw.ease(0.2, [1.0, 0.0]);
    assert!((dw.weight[0] - 0.5).abs() < 1e-9);
    assert!((dw.of(2) - 0.5).abs() < 1e-9);
    dw.snap([0.0, 1.0]);
    assert_eq!(dw.weight, [0.0, 1.0]);
}

#[test]
fn c_abi_slab_lifecycle_external_capsule_and_snapshot() {
    let mut f: Vec<f32> = Vec::new();
    let mut i: Vec<i32> = Vec::new();
    let push_curve = |f: &mut Vec<f32>, i: &mut Vec<i32>, v: f32| {
        f.push(v);
        i.push(0); // 0 knots
    };

    // nodeCount, modelNodeIdx, initNodeMats
    i.push(3);
    i.push(0);
    i.push(48);
    f.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0));
    f.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0));
    f.extend_from_slice(&mat4_translation(0.0, 0.7, 0.0));
    // 0 colliders
    i.push(0);
    // 1 bone cloth
    i.push(1);
    // component_cfg
    i.push(0); // connection_mode
    f.extend_from_slice(&[0.5, 0.5, 0.5, 1.0, 5.0]); // rotInterp, rootRot, animPose, blend, gravity
    f.extend_from_slice(&[0.0, -1.0, 0.0, 0.0]); // gravityDir, gravityFalloff
    push_curve(&mut f, &mut i, 0.05); // damping
    push_curve(&mut f, &mut i, 0.02); // radius
    // inertia: world, local, depth, centrifugal, moveLimit(NaN), rotLimit(NaN), particleLimit(NaN)
    f.extend_from_slice(&[1.0, 1.0, 0.0, 0.0, f32::NAN, f32::NAN, f32::NAN]);
    i.push(0); // teleportMode
    f.extend_from_slice(&[0.5, 90.0, f32::NAN]); // teleportDist, teleportRot, smoothing(NaN)
    i.push(1); // normalAxis
    f.push(0.0); // stabilizationTime
    push_curve(&mut f, &mut i, 0.9); // distance.stiffness
    f.push(0.6); // tether.compression
    f.push(0.0); // bending.stiffness
    i.push(0); // angleRestoration.enabled
    push_curve(&mut f, &mut i, 0.0); // angleRestoration.stiffness
    f.extend_from_slice(&[0.8, 0.0]); // velAttn, gravFalloff
    i.push(0); // angleLimit.enabled
    push_curve(&mut f, &mut i, 60.0); // limitAngle
    f.push(1.0); // angleLimit.stiffness
    i.push(0); // useMaxDistance
    push_curve(&mut f, &mut i, 0.2); // maxDistance
    i.push(0); // useBackstop
    f.push(0.1); // backstopRadius
    push_curve(&mut f, &mut i, 0.0); // backstopDistance
    f.push(1.0); // motion.stiffness
    i.push(1); // collision.mode
    f.push(0.1); // collision.friction
    i.push(0); // normalAlignmentMode

    // BoneCloth body
    i.push(0); // hostNodeIdx
    f.push(1.0); // bodyScaleRatio
    i.push(0); // 0 collider indices
    i.push(1); // chainCount
    i.push(2); // 2 entries
    // entry 0
    i.extend_from_slice(&[1, 0, -1, 0, 0, 0]);
    f.extend_from_slice(&[0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]);
    // entry 1
    i.extend_from_slice(&[2, 1, 0, 0, 1, 0]);
    f.extend_from_slice(&[0.0, -0.3, 0.0, 0.0, 0.0, 0.0, 1.0]);
    i.push(0); // 0 skin bones
    i.push(-1); // alignNodeIdx
    i.push(0); // no selection
    i.push(0); // no proxy
    i.push(0); // 0 mesh cloths
    i.push(0); // no drape

    let handle = cloth_create(f.as_ptr(), f.len(), i.as_ptr(), i.len());
    assert!(handle > 0);
    assert!(!cloth_node_mats_ptr(handle).is_null());
    assert!(!cloth_bone_out_ptr(handle).is_null());
    assert_eq!(cloth_mesh_out_len(handle, 0, 0), 0);
    assert!(cloth_mesh_out_ptr(handle, 0, 0).is_null());

    let ext_ptr = cloth_set_external_capsules(handle, 1);
    assert!(!ext_ptr.is_null());
    unsafe {
        let ext = std::slice::from_raw_parts_mut(ext_ptr, 8);
        ext.copy_from_slice(&[0.05, 0.6, 0.0, 0.05, 0.8, 0.0, 0.2, 0.2]);
    }
    for _ in 0..10 {
        cloth_step(handle, 1.0 / 60.0);
    }

    let snap_n = cloth_particles_snapshot(handle, 0, 0);
    assert_eq!(snap_n, 2);
    let snap_f32 = unsafe { std::slice::from_raw_parts(cloth_snap_f32_ptr(handle), snap_n * 13) };
    let snap_fixed = unsafe { std::slice::from_raw_parts(cloth_snap_fixed_ptr(handle), snap_n) };
    assert_eq!(snap_fixed, &[1, 0]);
    assert!(snap_f32[3] < -0.1, "external capsule should push particle in -X, got x={}", snap_f32[3]);

    cloth_deform_meshes(handle);
    cloth_reset(handle);
    cloth_set_external_capsules(handle, 0);
    cloth_step(handle, 0.0);
    cloth_destroy(handle);

    assert!(cloth_node_mats_ptr(handle).is_null());
    assert!(cloth_node_mats_ptr(0).is_null());
    assert!(cloth_node_mats_ptr(1).is_null());

    // Generation-tagged handle prevents stale handle reuse/destroy aliasing.
    let h2 = cloth_create(f.as_ptr(), f.len(), i.as_ptr(), i.len());
    assert_ne!(h2, 0);
    assert_ne!(h2, handle);
    assert_eq!(h2 & 0xFFFF, handle & 0xFFFF);
    assert!(cloth_node_mats_ptr(handle).is_null());
    cloth_destroy(handle); // Stale destroy must not free h2.
    assert!(!cloth_node_mats_ptr(h2).is_null());
    cloth_destroy(h2);
    assert!(cloth_node_mats_ptr(h2).is_null());
}

#[test]
fn cloth_validation_rejects_oob_indices_empty_mesh_and_short_proxy_tables() {
    use super::config::{
        BoneClothInit, BoneEntryInit, ClothCreatePayload, ColliderInit, DrapeInit, MeshClothInit,
        MeshTargetInit, ProxyInit, SliceRef,
    };
    use super::math::QUAT_IDENTITY;
    use super::ClothSim;

    let mut mats = Vec::new();
    mats.extend_from_slice(&mat4_translation(0.0, 0.0, 0.0));
    mats.extend_from_slice(&mat4_translation(0.0, 1.0, 0.0));

    // Overflowing node_count * 16.
    let overflow_payload = ClothCreatePayload {
        node_count: usize::MAX / 8,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![],
        bone_cloths: vec![],
        mesh_cloths: vec![],
        drape: None,
    };
    assert!(ClothSim::from_payload(overflow_payload, &mats, &[]).is_none());

    // OOB collider node_idx.
    let bad_collider = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![ColliderInit {
            node_idx: 5,
            kind: 0,
            enabled: true,
            center: [0.0; 3],
            size: [0.1, 0.1, 0.1],
            direction: 1,
            reverse_direction: false,
            radius_separation: false,
            aligned_on_center: true,
            is_leg: false,
        }],
        bone_cloths: vec![],
        mesh_cloths: vec![],
        drape: None,
    };
    assert!(ClothSim::from_payload(bad_collider, &mats, &[]).is_none());

    // OOB drape node index.
    let bad_drape = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![],
        bone_cloths: vec![],
        mesh_cloths: vec![],
        drape: Some(DrapeInit {
            hips_node_idx: 0,
            neck_node_idx: 1,
            left_up_idx: 0,
            left_knee_idx: 9,
            right_up_idx: 0,
            right_knee_idx: 1,
        }),
    };
    assert!(ClothSim::from_payload(bad_drape, &mats, &[]).is_none());

    // OOB collider_indices and forward bone_parent on BoneCloth.
    let bad_bone = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![],
        bone_cloths: vec![BoneClothInit {
            cfg: default_cfg(),
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![0],
            chain_count: 1,
            entries: vec![BoneEntryInit {
                node_idx: 1,
                parent_node_idx: 0,
                bone_parent: 0,
                chain_id: 0,
                chain_depth: 0,
                rest_local_pos: [0.0, 1.0, 0.0],
                rest_local_q: QUAT_IDENTITY,
                parent_driven_by_earlier: false,
            }],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: None,
        }],
        mesh_cloths: vec![],
        drape: None,
    };
    assert!(ClothSim::from_payload(bad_bone, &mats, &[]).is_none());

    // MeshCloth with vertex_count == 0 and OOB skin_indices.
    let mut f32_buf = mats.clone();
    let mut i32_buf = Vec::new();
    let inv_bind = push_f32(&mut f32_buf, &mat4_translation(0.0, 0.0, 0.0));
    let rest_pos = push_f32(&mut f32_buf, &[0.0, 1.0, 0.0, 0.1, 1.0, 0.0, 0.0, 0.8, 0.0]);
    let bad_skin_idx = push_i32(&mut i32_buf, &[0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
    let skin_wt = push_f32(&mut f32_buf, &[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]);

    let zero_verts = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![],
        bone_cloths: vec![],
        mesh_cloths: vec![MeshClothInit {
            cfg: default_cfg(),
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: None,
            targets: vec![MeshTargetInit {
                mesh_node_idx: 0,
                vertex_count: 0,
                skeleton_bone_node_indices: vec![1],
                bone_inv_bind_mats: inv_bind,
                rest_pos,
                rest_norm: SliceRef::default(),
                skin_indices: bad_skin_idx,
                skin_weights: skin_wt,
            }],
        }],
        drape: None,
    };
    assert!(ClothSim::from_payload(zero_verts, &f32_buf, &i32_buf).is_none());

    let oob_skin = ClothCreatePayload {
        node_count: 2,
        model_node_idx: 0,
        init_node_mats: SliceRef { off: 0, len: mats.len() },
        colliders: vec![],
        bone_cloths: vec![],
        mesh_cloths: vec![MeshClothInit {
            cfg: default_cfg(),
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: None,
            targets: vec![MeshTargetInit {
                mesh_node_idx: 0,
                vertex_count: 3,
                skeleton_bone_node_indices: vec![1],
                bone_inv_bind_mats: inv_bind,
                rest_pos,
                rest_norm: SliceRef::default(),
                skin_indices: bad_skin_idx,
                skin_weights: skin_wt,
            }],
        }],
        drape: None,
    };
    assert!(ClothSim::from_payload(oob_skin, &f32_buf, &i32_buf).is_none());

    // BoneCloth proxy with truncated uv and nadj slices must not panic.
    let mut bf = mats.clone();
    let mut bi = Vec::new();
    let short_proxy = ProxyInit {
        pos: push_f32(&mut bf, &[0.0, 1.0, 0.0, 0.0, 0.8, 0.0]),
        attr: push_i32(&mut bi, &[1, 2]),
        parent: push_i32(&mut bi, &[-1, 0]),
        depth: push_f32(&mut bf, &[0.0, 1.0]),
        root: push_i32(&mut bi, &[0, 0]),
        tri: push_i32(&mut bi, &[0, 1, 0]),
        edges: push_i32(&mut bi, &[0, 1]),
        base_line_start: push_i32(&mut bi, &[0]),
        base_line_count: push_i32(&mut bi, &[2]),
        base_line_data: push_i32(&mut bi, &[0, 1]),
        dist_index: push_i32(&mut bi, &[0, (1 << 20) | 0]),
        dist_data: push_i32(&mut bi, &[0]),
        dist_val: push_f32(&mut bf, &[0.2]),
        bend_pairs: SliceRef::default(),
        bend_rest: SliceRef::default(),
        bend_sign: SliceRef::default(),
        v2t: push_f32(&mut bf, &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]),
        nadj: push_f32(&mut bf, &[0.0, 0.0]), // too short (< 2 * 4)
        uv: push_f32(&mut bf, &[0.0]),        // too short (< 2 * 2)
        vtri_index: push_i32(&mut bi, &[(1 << 20) | 0, 0]),
        vtri_data: push_i32(&mut bi, &[0]),
        nor: SliceRef::default(),
    };
    let mut mats3 = mats.clone();
    mats3.extend_from_slice(&mat4_translation(0.0, 0.8, 0.0));
    let init_m3 = push_f32(&mut bf, &mats3);
    let short_tri_payload = ClothCreatePayload {
        node_count: 3,
        model_node_idx: 0,
        init_node_mats: init_m3,
        colliders: vec![],
        bone_cloths: vec![BoneClothInit {
            cfg: default_cfg(),
            host_node_idx: 0,
            body_scale_ratio: 1.0,
            collider_indices: vec![],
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
                    rest_local_pos: [0.0, -0.2, 0.0],
                    rest_local_q: QUAT_IDENTITY,
                    parent_driven_by_earlier: false,
                },
            ],
            skin_bone_node_indices: vec![],
            align_node_idx: -1,
            selection: None,
            proxy: Some(short_proxy),
        }],
        mesh_cloths: vec![],
        drape: None,
    };
    let mut sim = ClothSim::from_payload(short_tri_payload, &bf, &bi).expect("should skip short tri_rot");
    assert!(sim.bone_cloths[0].tri_rot.is_none());
    sim.step(1.0 / 60.0);
}
