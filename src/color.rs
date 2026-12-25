use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorMetadata {
    pub hex: String,
    pub rgb: String,
    pub hsl: String,
    pub css_var: String,
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: f32,
    pub is_light: bool,
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (u16, u8, u8) {
    let rn = r as f32 / 255.0;
    let gn = g as f32 / 255.0;
    let bn = b as f32 / 255.0;
    let max = rn.max(gn).max(bn);
    let min = rn.min(gn).min(bn);
    let l = (max + min) / 2.0;

    if (max - min).abs() < f32::EPSILON {
        return (0, 0, (l * 100.0).round() as u8);
    }

    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };

    let mut h = if (max - rn).abs() < f32::EPSILON {
        (gn - bn) / d + if gn < bn { 6.0 } else { 0.0 }
    } else if (max - gn).abs() < f32::EPSILON {
        (bn - rn) / d + 2.0
    } else {
        (rn - gn) / d + 4.0
    };
    h /= 6.0;

    (
        (h * 360.0).round() as u16,
        (s * 100.0).round() as u8,
        (l * 100.0).round() as u8,
    )
}

fn hsl_to_rgb(h: f32, s: f32, l: f32) -> (u8, u8, u8) {
    let hn = ((h % 360.0) + 360.0) % 360.0;
    let sn = s.clamp(0.0, 100.0) / 100.0;
    let ln = l.clamp(0.0, 100.0) / 100.0;

    let c = (1.0 - (2.0 * ln - 1.0).abs()) * sn;
    let x = c * (1.0 - ((hn / 60.0) % 2.0 - 1.0).abs());
    let m = ln - c / 2.0;

    let (r1, g1, b1) = if hn < 60.0 {
        (c, x, 0.0)
    } else if hn < 120.0 {
        (x, c, 0.0)
    } else if hn < 180.0 {
        (0.0, c, x)
    } else if hn < 240.0 {
        (0.0, x, c)
    } else if hn < 300.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };

    (
        ((r1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((g1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
        ((b1 + m) * 255.0).round().clamp(0.0, 255.0) as u8,
    )
}

fn build_meta(r: u8, g: u8, b: u8, a: f32) -> ColorMetadata {
    let a = ((a.clamp(0.0, 1.0)) * 1000.0).round() / 1000.0;
    let hex_base = format!("#{r:02X}{g:02X}{b:02X}");
    let hex = if a < 1.0 {
        let ab = (a * 255.0).round().clamp(0.0, 255.0) as u8;
        format!("{hex_base}{ab:02X}")
    } else {
        hex_base
    };
    let rgb = if a < 1.0 {
        format!("rgba({r}, {g}, {b}, {a})")
    } else {
        format!("rgb({r}, {g}, {b})")
    };
    let (h, s, l) = rgb_to_hsl(r, g, b);
    let hsl = if a < 1.0 {
        format!("hsla({h}, {s}%, {l}%, {a})")
    } else {
        format!("hsl({h}, {s}%, {l}%)")
    };
    let lum = (0.299 * r as f32 + 0.587 * g as f32 + 0.114 * b as f32) / 255.0;

    ColorMetadata {
        css_var: format!("--accent-color: {hex};"),
        hex,
        rgb,
        hsl,
        r,
        g,
        b,
        a,
        is_light: lum > 0.62,
    }
}

fn parse_alpha(s: &str) -> Option<f32> {
    let t = s.trim();
    if let Some(pct) = t.strip_suffix('%') {
        let v: f32 = pct.trim().parse().ok()?;
        Some((v / 100.0).clamp(0.0, 1.0))
    } else {
        let v: f32 = t.parse().ok()?;
        Some(v.clamp(0.0, 1.0))
    }
}

fn parse_channel(s: &str) -> Option<u8> {
    let t = s.trim();
    let v = if let Some(pct) = t.strip_suffix('%') {
        let p: f32 = pct.trim().parse().ok()?;
        if !(0.0..=100.0).contains(&p) {
            return None;
        }
        (p / 100.0) * 255.0
    } else {
        let n: f32 = t.parse().ok()?;
        if !(0.0..=255.0).contains(&n) {
            return None;
        }
        n
    };
    Some(v.round().clamp(0.0, 255.0) as u8)
}

pub fn parse_color(input: &str) -> Option<ColorMetadata> {
    let s = input.trim();
    if s.len() < 4 || s.len() > 64 {
        return None;
    }

    // Hex: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
    if let Some(raw) = s.strip_prefix('#') {
        if !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        match raw.len() {
            3 | 4 => {
                let r = u8::from_str_radix(&raw[0..1], 16).ok()? * 17;
                let g = u8::from_str_radix(&raw[1..2], 16).ok()? * 17;
                let b = u8::from_str_radix(&raw[2..3], 16).ok()? * 17;
                let a = if raw.len() == 4 {
                    (u8::from_str_radix(&raw[3..4], 16).ok()? * 17) as f32 / 255.0
                } else {
                    1.0
                };
                return Some(build_meta(r, g, b, a));
            }
            6 | 8 => {
                let r = u8::from_str_radix(&raw[0..2], 16).ok()?;
                let g = u8::from_str_radix(&raw[2..4], 16).ok()?;
                let b = u8::from_str_radix(&raw[4..6], 16).ok()?;
                let a = if raw.len() == 8 {
                    u8::from_str_radix(&raw[6..8], 16).ok()? as f32 / 255.0
                } else {
                    1.0
                };
                return Some(build_meta(r, g, b, a));
            }
            _ => return None,
        }
    }

    let lower = s.to_ascii_lowercase();

    // rgb(...) / rgba(...)
    if (lower.starts_with("rgb(") || lower.starts_with("rgba(")) && lower.ends_with(')') {
        let start = lower.find('(')? + 1;
        let inner = &s[start..s.len() - 1];
        let (main_part, alpha_part) = if let Some((l, r)) = inner.split_once('/') {
            (l, Some(r))
        } else {
            (inner, None)
        };
        let parts: Vec<&str> = main_part
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() == 3 || (parts.len() == 4 && alpha_part.is_none()) {
            let r = parse_channel(parts[0])?;
            let g = parse_channel(parts[1])?;
            let b = parse_channel(parts[2])?;
            let a = if let Some(ap) = alpha_part {
                parse_alpha(ap)?
            } else if parts.len() == 4 {
                parse_alpha(parts[3])?
            } else {
                1.0
            };
            return Some(build_meta(r, g, b, a));
        }
        return None;
    }

    // hsl(...) / hsla(...)
    if (lower.starts_with("hsl(") || lower.starts_with("hsla(")) && lower.ends_with(')') {
        let start = lower.find('(')? + 1;
        let inner = &s[start..s.len() - 1];
        let (main_part, alpha_part) = if let Some((l, r)) = inner.split_once('/') {
            (l, Some(r))
        } else {
            (inner, None)
        };
        let parts: Vec<&str> = main_part
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() == 3 || (parts.len() == 4 && alpha_part.is_none()) {
            let h: f32 = parts[0].trim_end_matches("deg").parse().ok()?;
            let sat: f32 = parts[1].strip_suffix('%')?.parse().ok()?;
            let light: f32 = parts[2].strip_suffix('%')?.parse().ok()?;
            if !(0.0..=100.0).contains(&sat) || !(0.0..=100.0).contains(&light) {
                return None;
            }
            let (r, g, b) = hsl_to_rgb(h, sat, light);
            let a = if let Some(ap) = alpha_part {
                parse_alpha(ap)?
            } else if parts.len() == 4 {
                parse_alpha(parts[3])?
            } else {
                1.0
            };
            return Some(build_meta(r, g, b, a));
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_and_rgba() {
        let c1 = parse_color("#6366f1").unwrap();
        assert_eq!(c1.hex, "#6366F1");
        assert_eq!(c1.rgb, "rgb(99, 102, 241)");

        let c2 = parse_color("rgba(16, 185, 129, 0.5)").unwrap();
        assert_eq!(c2.r, 16);
        assert_eq!(c2.g, 185);
        assert_eq!(c2.b, 129);
        assert_eq!(c2.hex, "#10B98180");

        let c3 = parse_color("hsl(210, 100%, 50%)").unwrap();
        assert_eq!(c3.r, 0);
        assert_eq!(c3.g, 128);
        assert_eq!(c3.b, 255);

        assert!(parse_color("not a color").is_none());
    }
}
