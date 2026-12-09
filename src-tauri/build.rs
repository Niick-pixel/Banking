fn main() {
    // The Google client for "Sign in with Google" is baked in at build time (release workflow secrets).
    println!("cargo:rerun-if-env-changed=NORTHSTAR_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=NORTHSTAR_GOOGLE_CLIENT_SECRET");
    tauri_build::build()
}
