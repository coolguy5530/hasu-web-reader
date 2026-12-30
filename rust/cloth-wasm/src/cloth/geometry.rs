//! Matrix inverses, segment proximity, custom skinning weights, and normal alignment.

use super::math::{
    Mat3, Mat4, VEC3_ZERO, Vec3, v3_dist, v3_dot, v3_len_sq, v3_normalize, v3_sub,
};

pub fn mat4_invert(m: &Mat4) -> Mat4 {
    let n11 = m[0];
    let n21 = m[1];
    let n31 = m[2];
    let n41 = m[3];
    let n12 = m[4];
    let n22 = m[5];
    let n32 = m[6];
    let n42 = m[7];
    let n13 = m[8];
    let n23 = m[9];
    let n33 = m[10];
    let n43 = m[11];
    let n14 = m[12];
    let n24 = m[13];
    let n34 = m[14];
    let n44 = m[15];

    let t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43
        - n22 * n34 * n43
        - n23 * n32 * n44
        + n22 * n33 * n44;
    let t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43
        + n12 * n34 * n43
        + n13 * n32 * n44
        - n12 * n33 * n44;
    let t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43
        - n12 * n24 * n43
        - n13 * n22 * n44
        + n12 * n23 * n44;
    let t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33
        + n12 * n24 * n33
        + n13 * n22 * n34
        - n12 * n23 * n34;

    let det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
    if det == 0.0 {
        return [0.0; 16];
    }
    let det_inv = 1.0 / det;

    let mut out = [0.0_f64; 16];
    out[0] = t11 * det_inv;
    out[1] = (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43
        + n21 * n34 * n43
        + n23 * n31 * n44
        - n21 * n33 * n44)
        * det_inv;
    out[2] = (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42
        - n21 * n34 * n42
        - n22 * n31 * n44
        + n21 * n32 * n44)
        * det_inv;
    out[3] = (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42
        + n21 * n33 * n42
        + n22 * n31 * n43
        - n21 * n32 * n43)
        * det_inv;

    out[4] = t12 * det_inv;
    out[5] = (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43
        - n11 * n34 * n43
        - n13 * n31 * n44
        + n11 * n33 * n44)
        * det_inv;
    out[6] = (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42
        + n11 * n34 * n42
        + n12 * n31 * n44
        - n11 * n32 * n44)
        * det_inv;
    out[7] = (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42
        - n11 * n33 * n42
        - n12 * n31 * n43
        + n11 * n32 * n43)
        * det_inv;

    out[8] = t13 * det_inv;
    out[9] = (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43
        + n11 * n24 * n43
        + n13 * n21 * n44
        - n11 * n23 * n44)
        * det_inv;
    out[10] = (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42
        - n11 * n24 * n42
        - n12 * n21 * n44
        + n11 * n22 * n44)
        * det_inv;
    out[11] = (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42
        + n11 * n23 * n42
        + n12 * n21 * n43
        - n11 * n22 * n43)
        * det_inv;

    out[12] = t14 * det_inv;
    out[13] = (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33
        - n11 * n24 * n33
        - n13 * n21 * n34
        + n11 * n23 * n34)
        * det_inv;
    out[14] = (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32
        + n11 * n24 * n32
        + n12 * n21 * n34
        - n11 * n22 * n34)
        * det_inv;
    out[15] = (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32
        - n11 * n23 * n32
        - n12 * n21 * n33
        + n11 * n22 * n33)
        * det_inv;
    out
}

/// Row-major inverse transpose of upper-left 3x3 of a column-major Mat4 (Three.js `getNormalMatrix`).
pub fn mat4_normal_matrix(m: &Mat4) -> Mat3 {
    let m00 = m[0];
    let m01 = m[4];
    let m02 = m[8];
    let m10 = m[1];
    let m11 = m[5];
    let m12 = m[9];
    let m20 = m[2];
    let m21 = m[6];
    let m22 = m[10];

    let c00 = m11 * m22 - m12 * m21;
    let c01 = m12 * m20 - m10 * m22;
    let c02 = m10 * m21 - m11 * m20;
    let det = m00 * c00 + m01 * c01 + m02 * c02;
    if det == 0.0 {
        return [0.0; 9];
    }
    let inv = 1.0 / det;
    let c10 = m02 * m21 - m01 * m22;
    let c11 = m00 * m22 - m02 * m20;
    let c12 = m01 * m20 - m00 * m21;
    let c20 = m01 * m12 - m02 * m11;
    let c21 = m02 * m10 - m00 * m12;
    let c22 = m00 * m11 - m01 * m10;
    // Inverse transpose in row-major order is the cofactor matrix divided by det.
    [
        c00 * inv,
        c01 * inv,
        c02 * inv,
        c10 * inv,
        c11 * inv,
        c12 * inv,
        c20 * inv,
        c21 * inv,
        c22 * inv,
    ]
}

/// Closest parameters `(s, t)` on segments `p0-p1` and `q0-q1`.
pub fn closest_segments(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3) -> (f64, f64) {
    let d1 = v3_sub(p1, p0);
    let d2 = v3_sub(q1, q0);
    let r = v3_sub(p0, q0);
    let a = v3_len_sq(d1);
    let e = v3_len_sq(d2);
    let f = v3_dot(d2, r);
    if a <= 1e-12 && e <= 1e-12 {
        return (0.0, 0.0);
    }
    if a <= 1e-12 {
        return (0.0, (f / e).clamp(0.0, 1.0));
    }
    let c = v3_dot(d1, r);
    if e <= 1e-12 {
        return ((-c / a).clamp(0.0, 1.0), 0.0);
    }
    let b = v3_dot(d1, d2);
    let denom = a * e - b * b;
    let mut s = if denom > 1e-12 {
        ((b * f - c * e) / denom).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let mut t = (b * s + f) / e;
    if t < 0.0 {
        t = 0.0;
        s = (-c / a).clamp(0.0, 1.0);
    } else if t > 1.0 {
        t = 1.0;
        s = ((b - c) / a).clamp(0.0, 1.0);
    }
    (s, t)
}

/// Parameter in `[0, 1]` of the point on segment `a-b` closest to `p`.
#[inline]
pub fn segment_param(p: Vec3, a: Vec3, b: Vec3) -> f64 {
    let ab = v3_sub(b, a);
    let ab2 = v3_len_sq(ab);
    if ab2 <= 1e-12 {
        return 0.0;
    }
    (v3_dot(v3_sub(p, a), ab) / ab2).clamp(0.0, 1.0)
}

/// MagicaCloth's V2 custom skinning weights: up to 4 nearest bones per moving particle.
pub fn custom_skinning_weights(
    bone_positions: &[Vec3],
    rest_world: &[Vec3],
    inv_mass: &[f64],
) -> Option<(Vec<i32>, Vec<f64>)> {
    let n = rest_world.len();
    let mut idx = vec![-1_i32; n * 4];
    let mut w = vec![0.0_f64; n * 4];
    let mut any = false;

    for i in 0..n {
        if inv_mass[i] == 0.0 {
            continue;
        }
        let mut cost = [-1.0_f64; 4];
        let mut item = [0_i32; 4];
        for (k, &bp) in bone_positions.iter().enumerate() {
            let d = v3_dist(rest_world[i], bp);
            if cost[3] >= 0.0 && d > cost[3] {
                continue;
            }
            for j in 0..4 {
                if cost[j] < 0.0 {
                    cost[j] = d;
                    item[j] = k as i32;
                    break;
                }
                if d < cost[j] {
                    let mut m = 2_isize;
                    while m >= j as isize {
                        let mu = m as usize;
                        cost[mu + 1] = cost[mu];
                        item[mu + 1] = item[mu];
                        m -= 1;
                    }
                    cost[j] = d;
                    item[j] = k as i32;
                    break;
                }
            }
        }
        let mut cnt = 0usize;
        for c in cost {
            if c >= 0.0 {
                cnt += 1;
            }
        }
        if cnt == 0 {
            continue;
        }
        let min_c = cost[0] * 0.6;
        for c in cost.iter_mut().take(cnt) {
            let diff = *c - min_c;
            *c = diff * diff;
        }
        if cost[0] < 1e-8 {
            idx[i * 4] = item[0];
            w[i * 4] = 1.0;
        } else {
            let mut sum = 0.0;
            for &c in cost.iter().take(cnt) {
                sum += 1.0 / c;
            }
            let mut kept = 0.0;
            for j in 0..cnt {
                let wj = (1.0 / cost[j]) / sum;
                if wj < 0.001 {
                    continue;
                }
                idx[i * 4 + j] = item[j];
                w[i * 4 + j] = wj;
                kept += wj;
            }
            if kept > 0.0 {
                for j in 0..4 {
                    w[i * 4 + j] /= kept;
                }
            }
        }
        any = true;
    }

    if any {
        return Some((idx, w));
    }
    None
}

/// MagicaCloth's runtime normal alignment (mode 1 box center or mode 2 explicit center).
pub fn alignment_normals(
    points: &[Vec3],
    center: Option<Vec3>,
    moving: &[bool],
    edge_pairs: &[usize],
) -> Vec<Option<Vec3>> {
    let c = match center {
        Some(v) => v,
        None => {
            let mut near = vec![false; points.len()];
            let mut k = 0usize;
            while k + 1 < edge_pairs.len() {
                let a = edge_pairs[k];
                let b = edge_pairs[k + 1];
                if a < points.len() && b < points.len() {
                    if moving[b] {
                        near[a] = true;
                    }
                    if moving[a] {
                        near[b] = true;
                    }
                }
                k += 2;
            }
            let mut min_p = [f64::INFINITY; 3];
            let mut max_p = [f64::NEG_INFINITY; 3];
            let mut has_any = false;
            for i in 0..points.len() {
                if moving[i] || near[i] {
                    has_any = true;
                    for a in 0..3 {
                        if points[i][a] < min_p[a] {
                            min_p[a] = points[i][a];
                        }
                        if points[i][a] > max_p[a] {
                            max_p[a] = points[i][a];
                        }
                    }
                }
            }
            if has_any {
                [
                    (min_p[0] + max_p[0]) * 0.5,
                    (min_p[1] + max_p[1]) * 0.5,
                    (min_p[2] + max_p[2]) * 0.5,
                ]
            } else {
                VEC3_ZERO
            }
        }
    };
    points
        .iter()
        .map(|&p| {
            let r = v3_sub(p, c);
            if v3_len_sq(r) > 1e-16 {
                return Some(v3_normalize(r));
            }
            None
        })
        .collect()
}
