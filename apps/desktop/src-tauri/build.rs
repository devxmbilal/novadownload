use std::path::Path;

fn main() {
    // tauri.conf.json bundles the built browser extension
    // (../../extension/dist/{chrome,firefox}) as installer resources, and
    // tauri-build fails the whole build if those paths don't exist. In a
    // fresh checkout they don't: dist/ is gitignored and only created by
    // the extension build (which beforeBuildCommand / the release workflow
    // run before packaging). That broke `cargo test` in CI, which checks
    // out the repo and runs cargo without building the extension first.
    //
    // Create empty placeholder directories so plain cargo builds/tests work
    // from a fresh clone. Real release builds populate them first, and
    // get_extension_paths reports the extension as missing until
    // manifest.json actually exists, so an empty placeholder is never
    // mistaken for a built extension.
    for browser in ["chrome", "firefox"] {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../extension/dist")
            .join(browser);
        if !dir.exists() {
            let _ = std::fs::create_dir_all(&dir);
        }
        // Re-run when the extension is (re)built so resources are re-copied.
        println!("cargo:rerun-if-changed={}", dir.display());
    }

    tauri_build::build()
}
