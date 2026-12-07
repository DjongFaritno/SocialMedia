#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// The Windows preview uses native child WebViews, never iframes.
use duochat_core::{Service, Settings, Side};
use std::{collections::HashSet, fs, path::PathBuf, sync::Mutex};
use tauri::{
    LogicalPosition, LogicalSize, Manager, Webview, WebviewBuilder, WebviewUrl, WindowBuilder,
};
use uuid::Uuid;

struct Store {
    settings: Mutex<Settings>,
    root: PathBuf,
    smoke: bool,
    reports: Mutex<HashSet<String>>,
}
fn local_shell_url(url: &tauri::Url) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && ((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
            || (matches!(url.scheme(), "http" | "https")
                && url.host_str() == Some("tauri.localhost")))
}
fn trusted(caller: &Webview) -> Result<(), String> {
    // Service WebViews have no capability to invoke native account commands.
    if caller.label() != "shell" || !local_shell_url(&caller.url().map_err(|e| e.to_string())?) {
        return Err("Only the local application shell may perform this action".into());
    }
    Ok(())
}
fn label(id: Uuid) -> String {
    format!("account-{id}")
}
fn save(store: &Store, next: &Settings) -> Result<(), String> {
    next.validate()?;
    let pending = store.root.join("settings.pending.json");
    fs::write(
        &pending,
        serde_json::to_vec_pretty(next).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    // std::fs::rename replaces the destination on Windows as well as Unix.
    fs::rename(pending, store.root.join("settings.json")).map_err(|e| e.to_string())
}
fn reconcile(
    app: &tauri::AppHandle,
    settings: &Settings,
    root: &std::path::Path,
) -> Result<(), String> {
    let win = app.get_window("main").ok_or("Window unavailable")?;
    let size = win
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(win.scale_factor().map_err(|e| e.to_string())?);
    let top = 196.0;
    let gap = 8.0;
    let width = ((size.width - gap * 3.0) / 2.0).max(1.0);
    let height = (size.height - top - gap).max(1.0);
    let live: HashSet<_> = settings.live_accounts().map(|a| label(a.id)).collect();
    for (name, view) in app.webviews() {
        if name.starts_with("account-") && !live.contains(&name) {
            view.close().map_err(|e| e.to_string())?;
        }
    }
    for account in settings.live_accounts() {
        let name = label(account.id);
        let view = if let Some(view) = app.get_webview(&name) {
            view
        } else {
            // A UUID-only directory means neither UI input nor websites can pick another profile.
            let profile = root.join("profiles").join(account.id.to_string());
            fs::create_dir_all(&profile).map_err(|e| e.to_string())?;
            let smoke = app.state::<Store>().smoke;
            let url = if smoke {
                WebviewUrl::App("fixture.html".into())
            } else {
                WebviewUrl::External(
                    account
                        .service
                        .url()
                        .parse()
                        .map_err(|_| "Invalid service URL")?,
                )
            };
            let builder = WebviewBuilder::new(&name, url)
                .data_directory(profile)
                .on_navigation(move |url| {
                    url.scheme() == "https" || (smoke && matches!(url.scheme(), "http" | "tauri"))
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            win.add_child(
                builder,
                LogicalPosition::new(gap, top),
                LogicalSize::new(width, height),
            )
            .map_err(|e| e.to_string())?
        };
        if let Some(side) = settings.side(account.id) {
            view.set_position(LogicalPosition::new(
                if side == Side::Left {
                    gap
                } else {
                    width + gap * 2.0
                },
                top,
            ))
            .map_err(|e| e.to_string())?;
            view.set_size(LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
            view.show().map_err(|e| e.to_string())?;
        } else {
            view.hide().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
#[tauri::command]
async fn snapshot(caller: Webview, store: tauri::State<'_, Store>) -> Result<Settings, String> {
    trusted(&caller)?;
    Ok(store
        .settings
        .lock()
        .map_err(|_| "Settings unavailable")?
        .clone())
}
#[tauri::command]
async fn change_account(
    caller: Webview,
    app: tauri::AppHandle,
    store: tauri::State<'_, Store>,
    side: Side,
    id: Uuid,
) -> Result<Settings, String> {
    trusted(&caller)?;
    change(&app, &store, |s| s.select(side, id))
}
#[tauri::command]
async fn keep_active(
    caller: Webview,
    app: tauri::AppHandle,
    store: tauri::State<'_, Store>,
    id: Uuid,
    enabled: bool,
) -> Result<Settings, String> {
    trusted(&caller)?;
    change(&app, &store, |s| s.set_keep_active(id, enabled))
}
#[tauri::command]
async fn add_account(
    caller: Webview,
    app: tauri::AppHandle,
    store: tauri::State<'_, Store>,
    service: Service,
    name: String,
) -> Result<Settings, String> {
    trusted(&caller)?;
    change(&app, &store, |s| s.add(service, name).map(|_| ()))
}
fn change(
    app: &tauri::AppHandle,
    store: &Store,
    update: impl FnOnce(&mut Settings) -> Result<(), String>,
) -> Result<Settings, String> {
    let mut current = store.settings.lock().map_err(|_| "Settings unavailable")?;
    let mut next = current.clone();
    update(&mut next)?;
    save(store, &next)?;
    *current = next;
    reconcile(app, &current, &store.root)?;
    Ok(current.clone())
}
#[tauri::command]
fn reconnect(caller: Webview, app: tauri::AppHandle, id: Uuid) -> Result<(), String> {
    trusted(&caller)?;
    app.get_webview(&label(id))
        .ok_or("Account is paused")?
        .reload()
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn smoke_identity(caller: Webview, store: tauri::State<'_, Store>) -> Result<String, String> {
    if !store.smoke || !caller.label().starts_with("account-") {
        return Err("Smoke mode disabled".into());
    }
    Ok(caller.label().to_string())
}
#[tauri::command]
fn smoke_report(
    caller: Webview,
    app: tauri::AppHandle,
    store: tauri::State<'_, Store>,
    ok: bool,
    error: String,
) -> Result<(), String> {
    if !store.smoke || !caller.label().starts_with("account-") {
        return Err("Smoke mode disabled".into());
    }
    if !ok {
        eprintln!("WebView2 smoke failed: {error}");
        app.exit(1);
        return Ok(());
    }
    let mut reports = store
        .reports
        .lock()
        .map_err(|_| "Smoke state unavailable")?;
    reports.insert(caller.label().to_string());
    if reports.len() == 2 {
        app.exit(0);
    }
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let smoke = std::env::args().any(|arg| arg == "--smoke");
            let root = if smoke {
                std::env::temp_dir().join(format!("duochat-rust-smoke-{}", Uuid::new_v4()))
            } else {
                app.path().app_data_dir()?
            };
            fs::create_dir_all(&root)?;
            let path = root.join("settings.json");
            let settings: Settings = if path.exists() {
                serde_json::from_slice(&fs::read(path)?)?
            } else {
                Settings::default()
            };
            settings.validate().map_err(std::io::Error::other)?;
            let store = Store {
                settings: Mutex::new(settings.clone()),
                root: root.clone(),
                smoke,
                reports: Mutex::new(HashSet::new()),
            };
            save(&store, &settings).map_err(std::io::Error::other)?;
            app.manage(store);
            let win = WindowBuilder::new(app, "main")
                .title("DuoChat Rust Preview — Windows alpha")
                .inner_size(1360.0, 900.0)
                .min_inner_size(1000.0, 650.0)
                .build()?;
            win.add_child(
                WebviewBuilder::new("shell", WebviewUrl::App("index.html".into()))
                    .on_navigation(local_shell_url),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(1360.0, 196.0),
            )?;
            reconcile(app.handle(), &settings, &root).map_err(std::io::Error::other)?;
            let handle = app.handle().clone();
            win.on_window_event(move |event| {
                if matches!(
                    event,
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
                ) {
                    let app = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        if let Some(shell) = app.get_webview("shell") {
                            if let Some(window) = app.get_window("main") {
                                if let (Ok(size), Ok(scale)) =
                                    (window.inner_size(), window.scale_factor())
                                {
                                    let _ = shell.set_size(LogicalSize::new(
                                        size.to_logical::<f64>(scale).width,
                                        196.0,
                                    ));
                                }
                            }
                        }
                        let store = app.state::<Store>();
                        if let Ok(settings) = store.settings.try_lock() {
                            if let Err(error) = reconcile(&app, &settings, &store.root) {
                                eprintln!("Layout: {error}");
                            }
                        };
                    });
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            change_account,
            keep_active,
            add_account,
            reconnect,
            smoke_identity,
            smoke_report
        ])
        .run(tauri::generate_context!())
        .expect("Could not start DuoChat Rust Preview");
}
