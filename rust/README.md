# DuoChat Rust — Windows preview

Experimental 3.0.0-alpha.1; not a replacement for stable 2.0.8.

The desktop host is Rust/Tauri 2, using Windows WebView2 instead of shipping
Electron's Chromium runtime. The HTML/CSS/JS shell remains deliberately small.
Service pages still consume browser memory: Rust alone does not guarantee lower
total RAM. This preview has **not** established a memory reduction yet.

## Implemented

- Two native child WebViews (not iframes), account switching and panel swapping.
- UUID-specific persistent WebView2 data directories, including multiple accounts
  of one provider. Separate app identifier and data from Electron.
- Master `keepActive` policy: switching accounts closes inactive views unless the
  saved setting explicitly keeps them running. No confirmation prompt.
- Account selection, add account, manual reload and persistent settings.
- Status distinguishes displayed/background/paused, without claiming login or
  connection health.
- Rust account policy tests, including deferred notification routing while locked.
  The notification and lock **desktop integrations are not implemented yet**.
- Local-shell-only native commands, HTTPS service navigation and blocked popups.
  Some OAuth workflows that need popup windows will not work in this preview.

## Run on Windows

Install Rust stable, Microsoft C++ Build Tools (Desktop development with C++) and
Microsoft Edge WebView2 Runtime. Then, from the repository root:

```powershell
cargo test --manifest-path rust/Cargo.toml -p duochat-core --locked
cargo run --manifest-path rust/Cargo.toml -p duochat-rust-preview --locked
cargo build --manifest-path rust/Cargo.toml -p duochat-rust-preview --release --locked
```

The EXE is `rust/target/release/duochat-rust-preview.exe`. WebView2 must already
be installed; there is no installer/runtime bootstrapper yet. The dedicated
GitHub Actions workflow builds a Windows artifact without publishing a release.

Profiles and settings live under Tauri's app data directory for
`com.duochat.rust-preview`. Login again in the preview. Never copy raw Electron
cookies, encryption keys or partition directories into WebView2. Invalid settings
fail startup instead of silently replacing existing accounts.

## Remaining migration gates

1. Verify real WhatsApp/Telegram login, persistence after restart, uploads,
   downloads, call permissions and provider login popups on Windows.
2. Port privacy lock, biometric unlock and blur before using sensitive accounts.
3. Integrate native notifications with account routing and connection health UI.
4. Verify video fullscreen, Escape, DPI changes, resizing and multiple monitors.
5. Add single-instance handling, updater, settings import (metadata only),
   accessibility/i18n parity, installer signing and rollback.
6. Measure against 2.0.8 on the same Windows device: cold start, full process-tree
   private working set, CPU, and disk footprint. Include WebView2 subprocesses
   and distinguish shared WebView2 installation from the app's own footprint.
   Compare identical accounts/content after 60 seconds idle, one video, and a
   switch with keepActive on/off. Report three runs and their median.

macOS/Linux are not supported by this preview. In particular, WebKit profile,
media and service compatibility must be verified before enabling those builds.

## Validation

Core tests run without a desktop/WebView dependency. Windows CI additionally
compiles the desktop and runs `--smoke` against local fixtures to verify native
WebView startup, isolated storage and denial of service-to-native account calls.
This does not prove compatibility with real provider accounts or performance.
