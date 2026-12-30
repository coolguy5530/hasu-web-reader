//! 3D math primitives matching Three.js column-major `Matrix4` and `xyzw` `Quaternion` conventions.

pub type Vec3 = [f64; 3];
pub type Quat = [f64; 4];
pub type Mat4 = [f64; 16];
pub type Mat3 = [f64; 9];

pub const VEC3_ZERO: Vec3 = [0.0, 0.0, 0.0];
pub const QUAT_IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];
pub const MAT3_IDENTITY: Mat3 = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

#[inline]
pub fn js_sign(x: f64) -> f64 {
    if x > 0.0 {
        return 1.0;
    }
    if x < 0.0 {
        return -1.0;
    }
    0.0
}

#[inline]
pub fn v3_add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

#[inline]
pub fn v3_sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
pub fn v3_scale(a: Vec3, s: f64) -> Vec3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

#[inline]
pub fn v3_lerp(a: Vec3, b: Vec3, t: f64) -> Vec3 {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

#[inline]
pub fn v3_dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
pub fn v3_cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[inline]
pub fn v3_len_sq(a: Vec3) -> f64 {
    a[0] * a[0] + a[1] * a[1] + a[2] * a[2]
}

#[inline]
pub fn v3_len(a: Vec3) -> f64 {
    v3_len_sq(a).sqrt()
}

#[inline]
pub fn v3_dist_sq(a: Vec3, b: Vec3) -> f64 {
    v3_len_sq(v3_sub(a, b))
}

#[inline]
pub fn v3_dist(a: Vec3, b: Vec3) -> f64 {
    v3_dist_sq(a, b).sqrt()
}

#[inline]
pub fn v3_normalize(a: Vec3) -> Vec3 {
    let l = v3_len(a);
    if l > 0.0 {
        return [a[0] / l, a[1] / l, a[2] / l];
    }
    VEC3_ZERO
}

#[inline]
pub fn q_mul(a: Quat, b: Quat) -> Quat {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

#[inline]
pub fn q_inv(q: Quat) -> Quat {
    [-q[0], -q[1], -q[2], q[3]]
}

#[inline]
pub fn q_normalize(q: Quat) -> Quat {
    let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if l > 0.0 {
        return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
    }
    QUAT_IDENTITY
}

/// Exact match for Three.js `Vector3.applyQuaternion`.
#[inline]
pub fn q_rotate(q: Quat, v: Vec3) -> Vec3 {
    let x = v[0];
    let y = v[1];
    let z = v[2];
    let qx = q[0];
    let qy = q[1];
    let qz = q[2];
    let qw = q[3];
    let ix = qw * x + qy * z - qz * y;
    let iy = qw * y + qz * x - qx * z;
    let iz = qw * z + qx * y - qy * x;
    let iw = -qx * x - qy * y - qz * z;
    [
        ix * qw + iw * -qx + iy * -qz - iz * -qy,
        iy * qw + iw * -qy + iz * -qx - ix * -qz,
        iz * qw + iw * -qz + ix * -qy - iy * -qx,
    ]
}

/// Shortest-path spherical interpolation matching Three.js `Quaternion.slerp`.
pub fn q_slerp(a: Quat, b: Quat, t: f64) -> Quat {
    if t <= 0.0 {
        return a;
    }
    if t >= 1.0 {
        return b;
    }
    let mut bx = b[0];
    let mut by = b[1];
    let mut bz = b[2];
    let mut bw = b[3];
    let mut cos_half = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if cos_half < 0.0 {
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
        cos_half = -cos_half;
    }
    if cos_half >= 1.0 {
        return a;
    }
    let sqr_sin_half = 1.0 - cos_half * cos_half;
    if sqr_sin_half <= f64::EPSILON {
        let s = 1.0 - t;
        return q_normalize([
            s * a[0] + t * bx,
            s * a[1] + t * by,
            s * a[2] + t * bz,
            s * a[3] + t * bw,
        ]);
    }
    let sin_half = sqr_sin_half.sqrt();
    let half_theta = sin_half.atan2(cos_half);
    let ratio_a = ((1.0 - t) * half_theta).sin() / sin_half;
    let ratio_b = (t * half_theta).sin() / sin_half;
    [
        a[0] * ratio_a + bx * ratio_b,
        a[1] * ratio_a + by * ratio_b,
        a[2] * ratio_a + bz * ratio_b,
        a[3] * ratio_a + bw * ratio_b,
    ]
}

#[inline]
pub fn q_angle_to(a: Quat, b: Quat) -> f64 {
    let d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
        .abs()
        .clamp(0.0, 1.0);
    2.0 * d.acos()
}

/// Shortest rotation from unit vector `from` to unit vector `to`, matching Three.js `setFromUnitVectors`.
pub fn q_from_unit_vectors(from: Vec3, to: Vec3) -> Quat {
    let r = v3_dot(from, to) + 1.0;
    if r < f64::EPSILON {
        if from[0].abs() > from[2].abs() {
            return q_normalize([-from[1], from[0], 0.0, 0.0]);
        }
        return q_normalize([0.0, -from[2], from[1], 0.0]);
    }
    let c = v3_cross(from, to);
    q_normalize([c[0], c[1], c[2], r])
}

#[inline]
pub fn q_from_axis_angle(axis: Vec3, angle: f64) -> Quat {
    let half = angle * 0.5;
    let s = half.sin();
    [axis[0] * s, axis[1] * s, axis[2] * s, half.cos()]
}

#[inline]
pub fn from_to_scaled(a: Vec3, b: Vec3, t: f64) -> Quat {
    let q = q_from_unit_vectors(a, b);
    if t < 1.0 {
        return q_slerp(q, QUAT_IDENTITY, 1.0 - t);
    }
    q
}

/// glTF <-> Unity rotation mirror across X.
#[inline]
pub fn mirror_q(q: Quat) -> Quat {
    [q[0], -q[1], -q[2], q[3]]
}

/// Row-major 3x3 rotation matrix from unit quaternion (matching `cloth.ts` `rotationMatrix`).
pub fn mat3_from_quat(q: Quat) -> Mat3 {
    let x = q[0];
    let y = q[1];
    let z = q[2];
    let w = q[3];
    let x2 = x + x;
    let y2 = y + y;
    let z2 = z + z;
    let xx = x * x2;
    let xy = x * y2;
    let xz = x * z2;
    let yy = y * y2;
    let yz = y * z2;
    let zz = z * z2;
    let wx = w * x2;
    let wy = w * y2;
    let wz = w * z2;
    [
        1.0 - (yy + zz),
        xy - wz,
        xz + wy,
        xy + wz,
        1.0 - (xx + zz),
        yz - wx,
        xz - wy,
        yz + wx,
        1.0 - (xx + yy),
    ]
}

/// Builds a quaternion from a pure 3x3 rotation matrix given in row-major order.
pub fn q_from_rot_mat3(
    m11: f64,
    m12: f64,
    m13: f64,
    m21: f64,
    m22: f64,
    m23: f64,
    m31: f64,
    m32: f64,
    m33: f64,
) -> Quat {
    let trace = m11 + m22 + m33;
    if trace > 0.0 {
        let s = 0.5 / (trace + 1.0).sqrt();
        return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
    }
    if m11 > m22 && m11 > m33 {
        let s = 2.0 * (1.0 + m11 - m22 - m33).sqrt();
        return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
    }
    if m22 > m33 {
        let s = 2.0 * (1.0 + m22 - m11 - m33).sqrt();
        return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
    }
    let s = 2.0 * (1.0 + m33 - m11 - m22).sqrt();
    [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s]
}

/// Quaternion from orthonormal columns `x`, `y`, `z` (matching Three.js `makeBasis(x, y, z)`).
#[inline]
pub fn q_from_basis(x: Vec3, y: Vec3, z: Vec3) -> Quat {
    q_from_rot_mat3(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2])
}

#[inline]
pub fn mat4_from_f32_slice(slice: &[f32]) -> Mat4 {
    let mut m = [0.0_f64; 16];
    for i in 0..16 {
        m[i] = slice[i] as f64;
    }
    m
}

#[inline]
pub fn mat4_position(m: &Mat4) -> Vec3 {
    [m[12], m[13], m[14]]
}

#[inline]
pub fn mat4_scale(m: &Mat4) -> Vec3 {
    [
        (m[0] * m[0] + m[1] * m[1] + m[2] * m[2]).sqrt(),
        (m[4] * m[4] + m[5] * m[5] + m[6] * m[6]).sqrt(),
        (m[8] * m[8] + m[9] * m[9] + m[10] * m[10]).sqrt(),
    ]
}

#[inline]
pub fn mat4_scale_x_or_one(m: &Mat4) -> f64 {
    let sx = (m[0] * m[0] + m[1] * m[1] + m[2] * m[2]).sqrt();
    if sx != 0.0 {
        return sx;
    }
    1.0
}

#[inline]
pub fn mat4_transform_point(m: &Mat4, p: Vec3) -> Vec3 {
    let x = p[0];
    let y = p[1];
    let z = p[2];
    let w = m[3] * x + m[7] * y + m[11] * z + m[15];
    let inv_w = if w != 0.0 { 1.0 / w } else { 1.0 };
    [
        (m[0] * x + m[4] * y + m[8] * z + m[12]) * inv_w,
        (m[1] * x + m[5] * y + m[9] * z + m[13]) * inv_w,
        (m[2] * x + m[6] * y + m[10] * z + m[14]) * inv_w,
    ]
}

/// Applies upper-left 3x3 of a column-major Mat4 to a direction vector.
#[inline]
pub fn mat4_transform_upper3(m: &Mat4, v: Vec3) -> Vec3 {
    [
        m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
        m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
        m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
    ]
}

/// Applies a row-major 3x3 matrix to a vector.
#[inline]
pub fn mat3_mul_vec(m: &Mat3, v: Vec3) -> Vec3 {
    [
        m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
        m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
        m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ]
}

/// Extracts rotation quaternion from a column-major Mat4 (Three.js `extractRotation` + `setFromRotationMatrix`).
pub fn mat4_extract_rotation_quat(m: &Mat4) -> Quat {
    let [sx, sy, sz] = mat4_scale(m);
    let ix = if sx != 0.0 { 1.0 / sx } else { 0.0 };
    let iy = if sy != 0.0 { 1.0 / sy } else { 0.0 };
    let iz = if sz != 0.0 { 1.0 / sz } else { 0.0 };
    q_from_rot_mat3(
        m[0] * ix,
        m[4] * iy,
        m[8] * iz,
        m[1] * ix,
        m[5] * iy,
        m[9] * iz,
        m[2] * ix,
        m[6] * iy,
        m[10] * iz,
    )
}

/// Decomposes a column-major Mat4 matching Three.js `Matrix4.decompose`.
pub fn mat4_decompose(m: &Mat4) -> (Vec3, Quat, Vec3) {
    let mut sx = (m[0] * m[0] + m[1] * m[1] + m[2] * m[2]).sqrt();
    let sy = (m[4] * m[4] + m[5] * m[5] + m[6] * m[6]).sqrt();
    let sz = (m[8] * m[8] + m[9] * m[9] + m[10] * m[10]).sqrt();
    let det = m[0] * (m[5] * m[10] - m[9] * m[6])
        - m[4] * (m[1] * m[10] - m[9] * m[2])
        + m[8] * (m[1] * m[6] - m[5] * m[2]);
    if det < 0.0 {
        sx = -sx;
    }
    let ix = if sx != 0.0 { 1.0 / sx } else { 0.0 };
    let iy = if sy != 0.0 { 1.0 / sy } else { 0.0 };
    let iz = if sz != 0.0 { 1.0 / sz } else { 0.0 };
    let q = q_from_rot_mat3(
        m[0] * ix,
        m[4] * iy,
        m[8] * iz,
        m[1] * ix,
        m[5] * iy,
        m[9] * iz,
        m[2] * ix,
        m[6] * iy,
        m[10] * iz,
    );
    ([m[12], m[13], m[14]], q, [sx, sy, sz])
}

/// Column-major 4x4 matrix multiplication `a * b`.
pub fn mat4_mul(a: &Mat4, b: &Mat4) -> Mat4 {
    let mut out = [0.0_f64; 16];
    for col in 0..4 {
        let c = col * 4;
        let b0 = b[c];
        let b1 = b[c + 1];
        let b2 = b[c + 2];
        let b3 = b[c + 3];
        out[c] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        out[c + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        out[c + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        out[c + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    out
}

/// Column-major 4x4 matrix inverse (returns zero matrix if singular, matching Three.js).

pub use super::geometry::*;
