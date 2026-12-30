use std::path::{Path, PathBuf};
use std::sync::OnceLock;

macro_rules! shader {
    ($file:literal) => {
        (
            $file,
            include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../web/src/player/picture/shaders/",
                $file
            )),
        )
    };
}

const SHADERS: &[(&str, &str)] = &[
    shader!("anime4k/Anime4K_Clamp_Highlights.glsl"),
    shader!("anime4k/Anime4K_Restore_CNN_M.glsl"),
    shader!("anime4k/Anime4K_Upscale_CNN_x2_M.glsl"),
    shader!("anime4k/Anime4K_AutoDownscalePre_x2.glsl"),
    shader!("anime4k/Anime4K_AutoDownscalePre_x4.glsl"),
    shader!("anime4k/Anime4K_Upscale_CNN_x2_S.glsl"),
    shader!("Laststream_Film_Denoise.glsl"),
    shader!("Laststream_Film_Sharpen.glsl"),
];

fn chain(profile: &str) -> &'static [&'static str] {
    match profile {
        "anime" => &[
            "anime4k/Anime4K_Clamp_Highlights.glsl",
            "anime4k/Anime4K_Restore_CNN_M.glsl",
            "anime4k/Anime4K_Upscale_CNN_x2_M.glsl",
            "anime4k/Anime4K_AutoDownscalePre_x2.glsl",
            "anime4k/Anime4K_AutoDownscalePre_x4.glsl",
            "anime4k/Anime4K_Upscale_CNN_x2_S.glsl",
        ],
        "film" => &[
            "Laststream_Film_Denoise.glsl",
            "Laststream_Film_Sharpen.glsl",
        ],
        _ => &[],
    }
}

pub fn write_shaders(dir: &Path) -> std::io::Result<()> {
    for (name, body) in SHADERS {
        let path = dir.join(name);
        if std::fs::read_to_string(&path).is_ok_and(|known| known == *body) {
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&path, body)?;
    }
    Ok(())
}

fn shader_dir() -> Option<&'static Path> {
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir =
            std::env::temp_dir().join(format!("laststream-shaders-{}", env!("CARGO_PKG_VERSION")));
        match write_shaders(&dir) {
            Ok(()) => Some(dir),
            Err(error) => {
                eprintln!(
                    "lecteur: shaders d'image non écrits dans {}: {error}",
                    dir.display()
                );
                None
            }
        }
    })
    .as_deref()
}

fn path_list(dir: &Path, files: &[&str]) -> String {
    let separator = if cfg!(windows) { ";" } else { ":" };
    files
        .iter()
        .map(|file| dir.join(file).to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(separator)
}

pub fn mpv_settings(profile: &str) -> Vec<(&'static str, String)> {
    let files = chain(profile);
    let shaders = match (files.is_empty(), shader_dir()) {
        (false, Some(dir)) => path_list(dir, files),
        _ => String::new(),
    };
    let deband = if files.is_empty() { "no" } else { "yes" };
    vec![("glsl-shaders", shaders), ("deband", deband.to_owned())]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_chain_file_is_embedded() {
        for profile in ["anime", "film"] {
            for file in chain(profile) {
                assert!(SHADERS.iter().any(|(name, _)| name == file), "{file}");
            }
        }
        for (name, body) in SHADERS {
            assert!(body.contains("//!HOOK"), "{name}");
        }
    }

    #[test]
    fn original_picture_clears_everything() {
        assert_eq!(
            mpv_settings(""),
            vec![("glsl-shaders", String::new()), ("deband", "no".to_owned())]
        );
    }

    #[test]
    fn profiles_point_to_written_files() {
        let settings = mpv_settings("film");
        assert_eq!(settings[1], ("deband", "yes".to_owned()));
        let separator = if cfg!(windows) { ';' } else { ':' };
        let paths: Vec<&str> = settings[0].1.split(separator).collect();
        assert_eq!(paths.len(), 2);
        for path in paths {
            assert!(Path::new(path).is_file(), "{path}");
        }
    }
}
