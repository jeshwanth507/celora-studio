use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

const KEYRING_SERVICE: &str = "com.celora.studio.desktop";
const KEYRING_USER: &str = "celora_bearer_token";
const MAX_LOCAL_IMAGE_BYTES: u64 = 45 * 1024 * 1024;

struct PendingFiles(Mutex<Vec<String>>);

#[derive(Serialize)]
struct LocalImagePayload {
    name: String,
    mime: String,
    base64: String,
    path: String,
}

#[derive(Serialize, Deserialize, Default)]
struct DesktopPrefs {
    last_export_dir: Option<String>,
}

#[derive(Serialize, Clone)]
struct AuthCallbackPayload {
    token: String,
    state: String,
}

fn is_supported_image_path(path: &Path) -> bool {
    match path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()) {
        Some(ext) => matches!(
            ext.as_str(),
            "jpg" | "jpeg" | "png" | "webp" | "bmp" | "gif" | "avif"
        ),
        None => false,
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("avif") => "image/avif",
        _ => "image/jpeg",
    }
}

fn extract_image_args<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter()
        .filter(|a| !a.starts_with('-'))
        .filter(|a| {
            let p = Path::new(a);
            p.is_file() && is_supported_image_path(p)
        })
        .collect()
}

fn prefs_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("prefs.json"))
}

fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn get_pending_files(state: State<'_, PendingFiles>) -> Vec<String> {
    match state.0.lock() {
        Ok(mut guard) => std::mem::take(&mut *guard),
        Err(_) => Vec::new(),
    }
}

#[tauri::command]
fn read_local_image(path: String) -> Result<LocalImagePayload, String> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("File not found.".into());
    }
    if !is_supported_image_path(p) {
        return Err("Unsupported image format.".into());
    }
    let meta = fs::metadata(p).map_err(|e| e.to_string())?;
    if meta.len() > MAX_LOCAL_IMAGE_BYTES {
        return Err("Image exceeds 45 MB safety limit.".into());
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("photo.jpg")
        .to_string();
    Ok(LocalImagePayload {
        name,
        mime: mime_for_path(p).to_string(),
        base64: BASE64.encode(&bytes),
        path,
    })
}

#[tauri::command]
fn write_export_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, &bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_last_export_dir(app: AppHandle) -> Option<String> {
    let p = prefs_file_path(&app).ok()?;
    let raw = fs::read_to_string(p).ok()?;
    let prefs: DesktopPrefs = serde_json::from_str(&raw).ok()?;
    prefs.last_export_dir.filter(|d| Path::new(d).is_dir())
}

#[tauri::command]
fn set_last_export_dir(app: AppHandle, dir: String) -> Result<(), String> {
    let p = prefs_file_path(&app)?;
    let prefs = DesktopPrefs {
        last_export_dir: if dir.trim().is_empty() { None } else { Some(dir) },
    };
    let raw = serde_json::to_string_pretty(&prefs).map_err(|e| e.to_string())?;
    fs::write(p, raw).map_err(|e| e.to_string())
}

#[tauri::command]
fn cred_get_token() -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(tok) if !tok.trim().is_empty() => Ok(Some(tok)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn cred_set_token(token: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    entry.set_password(&token).map_err(|e| e.to_string())
}

#[tauri::command]
fn cred_delete_token() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("");
        let v = it.next().unwrap_or("");
        if k == key {
            return Some(percent_decode(v));
        }
    }
    None
}

/// Starts a short-lived loopback HTTP server on 127.0.0.1:<ephemeral_port>
/// so system-browser OAuth / login can return Celora's Bearer token safely.
#[tauri::command]
fn start_desktop_auth_loopback(app: AppHandle, expected_state: String) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;

    std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + Duration::from_secs(180);
        while std::time::Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 8192];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or("");
                    let path_part = first_line.split_whitespace().nth(1).unwrap_or("/");
                    let query = path_part.splitn(2, '?').nth(1).unwrap_or("");
                    let token = parse_query_param(query, "token").unwrap_or_default();
                    let state = parse_query_param(query, "state").unwrap_or_default();

                    let valid = !token.is_empty() && !expected_state.is_empty() && state == expected_state;
                    let html = if valid {
                        "<!doctype html><html><head><meta charset='utf-8'><title>Celora Studio</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF8F3;color:#08090B;font-family:system-ui,sans-serif}.card{background:#fff;border:1px solid rgba(8,9,11,.12);border-radius:18px;padding:28px 32px;text-align:center;max-width:380px}.badge{display:inline-block;background:#08090B;color:#CDF22B;font-weight:800;padding:4px 12px;border-radius:999px;font-size:12px;margin-bottom:12px}</style></head><body><div class='card'><div class='badge'>CELORA STUDIO</div><h2 style='margin:0 0 8px'>Signed in!</h2><p style='margin:0;color:#5C6055'>You can close this browser tab and return to Celora Studio.</p></div></body></html>"
                    } else {
                        "<!doctype html><html><head><meta charset='utf-8'><title>Celora Studio</title></head><body style='font-family:system-ui;padding:40px;text-align:center'><h2>Sign-in could not be verified</h2><p>Please return to Celora Studio and try again.</p></body></html>"
                    };

                    let resp = format!(
                        "HTTP/1.1 {} OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        if valid { "200" } else { "400" },
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();

                    if valid {
                        let _ = app.emit("celora://auth-callback", AuthCallbackPayload { token, state });
                        focus_main_window(&app);
                        break;
                    }
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(120));
                }
                Err(_) => break,
            }
        }
    });

    Ok(port)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_files = extract_image_args(std::env::args().skip(1));

    let mut builder = tauri::Builder::default();

    // CRITICAL: tauri-plugin-single-instance MUST be registered first.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            focus_main_window(app);
            let files = extract_image_args(args.into_iter().skip(1));
            if !files.is_empty() {
                let _ = app.emit("celora://open-files", files);
            }
        }));
    }

    builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .manage(PendingFiles(Mutex::new(initial_files)))
        .invoke_handler(tauri::generate_handler![
            get_pending_files,
            read_local_image,
            write_export_file,
            get_last_export_dir,
            set_last_export_dir,
            cred_get_token,
            cred_set_token,
            cred_delete_token,
            start_desktop_auth_loopback,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Celora Studio desktop");
}
