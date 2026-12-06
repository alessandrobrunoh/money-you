//! A tiny deterministic pseudo-random generator, so demo data is identical on every run without a `rand` dependency.

/// 64-bit linear congruential generator (Knuth's MMIX constants).
pub struct Lcg(u64);

impl Lcg {
    /// Seeded from a label (FNV-1a hash), so each instrument gets its own repeatable stream.
    pub fn from_label(label: &str) -> Self {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for byte in label.bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
        Self(hash)
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        self.0
    }

    /// Uniform in `[0, 1)`, from the 53 high bits (the low bits of an LCG are weak).
    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Zero-mean noise with unit variance (uniform on `[-√3, √3]`).
    pub fn noise(&mut self) -> f64 {
        (self.unit() * 2.0 - 1.0) * 3f64.sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::Lcg;

    #[test]
    fn deterministic_and_bounded() {
        let a: Vec<f64> = {
            let mut r = Lcg::from_label("VWCE");
            (0..100).map(|_| r.unit()).collect()
        };
        let b: Vec<f64> = {
            let mut r = Lcg::from_label("VWCE");
            (0..100).map(|_| r.unit()).collect()
        };
        assert_eq!(a, b);
        assert!(a.iter().all(|v| (0.0..1.0).contains(v)));
        let mut other = Lcg::from_label("BTC");
        assert_ne!(a[0], other.unit());
        let mean: f64 = {
            let mut r = Lcg::from_label("x");
            (0..10_000).map(|_| r.noise()).sum::<f64>() / 10_000.0
        };
        assert!(mean.abs() < 0.05);
    }
}
