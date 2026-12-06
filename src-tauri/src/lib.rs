use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use url::Url;

struct BackendProcess(Mutex<Option<Child>>);

fn find_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(38421)
}

fn resolve_server_bundle_dir(app: &tauri::App) -> Option<PathBuf> {
    let resource_dir = app.path().resource_dir().ok()?;
    for candidate in [resource_dir.join("server-bundle"), resource_dir] {
        if candidate.join("server.cjs").exists() {
            return Some(candidate);
        }
    }
    None
}

fn spawn_offline_backend(bundle_dir: &PathBuf, app_data_dir: &PathBuf, port: u16) -> Option<Child> {
    let node_name = if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    };
    let node_bin = bundle_dir.join(node_name);
    if !node_bin.exists() {
        return None;
    }

    let mut cmd = Command::new(node_bin);
    cmd.arg("server.cjs")
        .current_dir(bundle_dir)
        .env("NODE_ENV", "production")
        .env("MAMO_DESKTOP", "1")
        .env("PORT", port.to_string())
        .env("MAMO_DIST_DIR", bundle_dir.join("dist"))
        .env("MAMO_DATA_DIR", app_data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().ok()
}

fn wait_for_backend(port: u16) -> bool {
    for _ in 0..80 {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(BackendProcess(Mutex::new(None)))
        .setup(|app| {
            // Ensure app data directory exists inside user AppData (never inside Program Files)
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("mamo-hardware"));
            let _ = std::fs::create_dir_all(&app_data);
            std::env::set_var("MAMO_DATA_DIR", &app_data);

            let target_url = if cfg!(debug_assertions) {
                WebviewUrl::App("index.html".into())
            } else if let Some(bundle_dir) = resolve_server_bundle_dir(app) {
                let port = find_free_port();
                if let Some(child) = spawn_offline_backend(&bundle_dir, &app_data, port) {
                    if let Ok(mut guard) = app.state::<BackendProcess>().0.lock() {
                        *guard = Some(child);
                    }
                    wait_for_backend(port);
                }
                let parsed = Url::parse(&format!("http://127.0.0.1:{}", port))
                    .expect("valid local server URL");
                WebviewUrl::External(parsed)
            } else {
                WebviewUrl::App("index.html".into())
            };

            WebviewWindowBuilder::new(app, "main", target_url)
                .title("MAMO HARDWARE — متجر خردوات المامو")
                .inner_size(1366.0, 840.0)
                .min_inner_size(1024.0, 700.0)
                .resizable(true)
                .center()
                .build()?;

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MAMO HARDWARE desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<BackendProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        }
    });
}
