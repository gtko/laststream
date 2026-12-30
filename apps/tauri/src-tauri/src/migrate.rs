use std::path::PathBuf;

pub fn webview_data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let dir = dirs::data_local_dir()?
            .join("app.laststream.desktop")
            .join("WebView2");
        if !dir.exists() {
            if let Some(old) = dirs::data_local_dir().map(|d| {
                d.join("Programs")
                    .join("Laststream")
                    .join("laststream.exe.WebView2")
            }) {
                if old.is_dir() {
                    let staging = dir.with_extension("import");
                    let _ = std::fs::remove_dir_all(&staging);
                    match copy_dir(&old, &staging).and_then(|()| std::fs::rename(&staging, &dir)) {
                        Ok(()) => eprintln!("Profil de la coque Windows repris."),
                        Err(error) => {
                            let _ = std::fs::remove_dir_all(&staging);
                            eprintln!("Profil de la coque Windows non repris ({error}).");
                        }
                    }
                }
            }
        }
        Some(dir)
    }
    #[cfg(not(windows))]
    None
}

#[cfg(windows)]
fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
