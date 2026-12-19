// PureTidings Desktop - Satellite Extension Local Server & Bridge

#[cfg(not(target_os = "android"))]
mod desktop_impl {
    use std::io::Read;
    use std::sync::atomic::{AtomicUsize, AtomicI64, AtomicBool, Ordering};
    use std::sync::RwLock;
    use std::thread;
    use tauri::{AppHandle, Manager, Emitter};
    use tiny_http::{Server, Response, Header, Method, StatusCode};
    use serde_json::Value;

    const MAX_SATELLITE_BODY_BYTES: u64 = 1024 * 1024;

    #[cfg(target_os = "windows")]
    use std::os::windows::process::CommandExt;

    #[cfg(target_os = "windows")]
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    static SATELLITE_STATE_DATA: RwLock<Option<String>> = RwLock::new(None);
    static SATELLITE_TOTAL_UNREAD: AtomicUsize = AtomicUsize::new(0);
    static SATELLITE_NEXT_FETCH_TIMESTAMP: AtomicI64 = AtomicI64::new(0);
    static SATELLITE_IS_FETCHING: AtomicBool = AtomicBool::new(false);
    static SATELLITE_STATUS_REASON: RwLock<Option<String>> = RwLock::new(None);
    static SATELLITE_SLEEPING_UNTIL: RwLock<Option<String>> = RwLock::new(None);

    #[tauri::command]
    pub fn update_satellite_state(
        state_json: String,
        total_unread: usize,
        next_fetch_timestamp: Option<i64>,
        is_fetching: Option<bool>,
        status_reason: Option<String>,
        sleeping_until: Option<String>,
    ) -> Result<(), String> {
        SATELLITE_TOTAL_UNREAD.store(total_unread, Ordering::Relaxed);
        if let Some(ts) = next_fetch_timestamp {
            SATELLITE_NEXT_FETCH_TIMESTAMP.store(ts, Ordering::Relaxed);
        }
        if let Some(fetching) = is_fetching {
            SATELLITE_IS_FETCHING.store(fetching, Ordering::Relaxed);
        }
        if let Ok(mut lock) = SATELLITE_STATUS_REASON.write() {
            *lock = status_reason;
        }
        if let Ok(mut lock) = SATELLITE_SLEEPING_UNTIL.write() {
            *lock = sleeping_until;
        }
        if let Ok(mut lock) = SATELLITE_STATE_DATA.write() {
            *lock = Some(state_json);
        }
        Ok(())
    }

    #[tauri::command]
    pub fn register_deep_link_protocol() -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            let exe_path = std::env::current_exe().map_err(|e| format!("Failed to get current executable path: {}", e))?;
            let cmd = format!("\"{}\" \"%1\"", exe_path.to_string_lossy());

            let _ = std::process::Command::new("reg")
                .args(["add", "HKCU\\Software\\Classes\\puretidings", "/ve", "/d", "URL:PureTidings Protocol", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            let _ = std::process::Command::new("reg")
                .args(["add", "HKCU\\Software\\Classes\\puretidings", "/v", "URL Protocol", "/d", "", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            let _ = std::process::Command::new("reg")
                .args(["add", "HKCU\\Software\\Classes\\puretidings\\shell\\open\\command", "/ve", "/d", &cmd, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }

        #[cfg(target_os = "linux")]
        {
            // 1. Resolve permanent executable path (AppImage or system install)
            let exe_path: std::path::PathBuf = if let Ok(appimage) = std::env::var("APPIMAGE") {
                let p = std::path::PathBuf::from(&appimage);
                if p.exists() {
                    p
                } else if let Ok(current) = std::env::current_exe() {
                    current
                } else {
                    std::path::PathBuf::from(&appimage)
                }
            } else if let Ok(current) = std::env::current_exe() {
                let s = current.to_string_lossy();
                if s.starts_with("/tmp/.mount_") {
                    if std::path::Path::new("/usr/bin/puretidings").exists() {
                        std::path::PathBuf::from("/usr/bin/puretidings")
                    } else {
                        current
                    }
                } else {
                    current
                }
            } else {
                std::path::PathBuf::from("puretidings")
            };

            if let Ok(home) = std::env::var("HOME") {
                let apps_dir = std::path::PathBuf::from(&home).join(".local/share/applications");
                let _ = std::fs::create_dir_all(&apps_dir);
                let desktop_file = apps_dir.join("puretidings.desktop");

                // When installed via system .deb (/usr/share/applications/PureTidings.desktop), avoid writing a shadowed
                // local puretidings.desktop entry that breaks ChromeOS garcon launcher after reboot.
                let sys_desktop = std::path::Path::new("/usr/share/applications/PureTidings.desktop");
                let exe_str = exe_path.to_string_lossy();
                let is_system_deb = sys_desktop.exists() && exe_str.starts_with("/usr/bin/");
                let target_desktop_id = if is_system_deb {
                    if desktop_file.exists() {
                        let _ = std::fs::remove_file(&desktop_file);
                    }
                    "PureTidings.desktop"
                } else {
                    // Only quote Exec path when it contains whitespace (ChromeOS garcon rejects quoted paths without spaces)
                    let exec_cmd = if exe_str.contains(' ') {
                        format!("\"{}\"", exe_str)
                    } else {
                        exe_str.to_string()
                    };
                    let desktop_entry = format!(
                        "[Desktop Entry]\n\
                        Type=Application\n\
                        Name=PureTidings\n\
                        Comment=PureTidings Desktop RSS Reader & Knowledge Base\n\
                        Exec={} %u\n\
                        Icon=puretidings\n\
                        Terminal=false\n\
                        Categories=Network;News;\n\
                        MimeType=x-scheme-handler/puretidings;\n\
                        StartupWMClass=puretidings\n",
                        exec_cmd
                    );
                    let _ = std::fs::write(&desktop_file, desktop_entry);
                    "puretidings.desktop"
                };

                // Update ~/.config/mimeapps.list
                let config_dir = std::path::PathBuf::from(&home).join(".config");
                let _ = std::fs::create_dir_all(&config_dir);
                let mimeapps_path = config_dir.join("mimeapps.list");

                let mut content = std::fs::read_to_string(&mimeapps_path).unwrap_or_default();
                let scheme_entry = format!("x-scheme-handler/puretidings={};", target_desktop_id);

                let mut modified = false;
                for section in &["[Default Applications]", "[Added Associations]"] {
                    if !content.contains(section) {
                        content.push_str(&format!("\n{}\n", section));
                        modified = true;
                    }
                    if let Some(pos) = content.find(section) {
                        let after_section = &content[pos + section.len()..];
                        let next_section = after_section.find('[').unwrap_or(after_section.len());
                        let section_body = &after_section[..next_section];
                        if !section_body.contains("x-scheme-handler/puretidings") {
                            let insert_pos = pos + section.len();
                            content.insert_str(insert_pos, &format!("\n{}", scheme_entry));
                            modified = true;
                        }
                    }
                }
                if modified {
                    let _ = std::fs::write(&mimeapps_path, content);
                }

                // Register with system tools
                let _ = std::process::Command::new("xdg-mime")
                    .args(["default", target_desktop_id, "x-scheme-handler/puretidings"])
                    .output();

                let _ = std::process::Command::new("update-desktop-database")
                    .arg(&apps_dir)
                    .output();
            }
        }

        Ok(())
    }

    #[tauri::command]
    pub fn get_satellite_status() -> Result<Value, String> {
        let unread = SATELLITE_TOTAL_UNREAD.load(Ordering::Relaxed);
        let next_fetch = SATELLITE_NEXT_FETCH_TIMESTAMP.load(Ordering::Relaxed);
        let is_fetching = SATELLITE_IS_FETCHING.load(Ordering::Relaxed);
        let reason = SATELLITE_STATUS_REASON.read().ok().and_then(|l| l.clone());
        let sleeping_until = SATELLITE_SLEEPING_UNTIL.read().ok().and_then(|l| l.clone());

        Ok(serde_json::json!({
            "running": true,
            "port": 41789,
            "totalUnread": unread,
            "nextFetchTimestamp": next_fetch,
            "isFetching": is_fetching,
            "statusReason": reason,
            "sleepingUntil": sleeping_until
        }))
    }

    fn find_manifest_recursively(dir: &std::path::Path, max_depth: usize) -> Option<std::path::PathBuf> {
        if max_depth == 0 { return None; }
        if dir.join("manifest.json").exists() {
            return Some(dir.to_path_buf());
        }
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Some(found) = find_manifest_recursively(&path, max_depth - 1) {
                        return Some(found);
                    }
                }
            }
        }
        None
    }

    #[tauri::command]
    pub fn prepare_satellite_extension(app: AppHandle) -> Result<String, String> {
        let app_data_dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir());
        let target_dir = app_data_dir.join("satellite-extension");
        let _ = std::fs::create_dir_all(&target_dir);

        // Find candidate source directory
        let mut candidates = Vec::new();
        if let Ok(res_dir) = app.path().resource_dir() {
            candidates.push(res_dir.join("_up_").join("satellite-extension"));
            candidates.push(res_dir.join("satellite-extension"));
            candidates.push(res_dir.clone());
        }
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                candidates.push(exe_dir.join("_up_").join("satellite-extension"));
                candidates.push(exe_dir.join("satellite-extension"));
            }
        }
        candidates.push(std::path::PathBuf::from("satellite-extension"));
        candidates.push(std::path::PathBuf::from("../satellite-extension"));
        candidates.push(std::path::PathBuf::from("../puretidings-extension-satellite"));
        candidates.push(std::path::PathBuf::from("../../puretidings-extension-satellite"));
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("satellite-extension"));
            candidates.push(cwd.join("_up_").join("satellite-extension"));
            candidates.push(cwd.join("../puretidings-extension-satellite"));
        }

        let mut found_src = None;
        for c in &candidates {
            if c.exists() && c.join("manifest.json").exists() {
                found_src = Some(c.clone());
                break;
            }
        }

        // Recursive search fallback in resource dir and exe dir
        if found_src.is_none() {
            if let Ok(res_dir) = app.path().resource_dir() {
                found_src = find_manifest_recursively(&res_dir, 4);
            }
        }
        if found_src.is_none() {
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(exe_dir) = exe_path.parent() {
                    found_src = find_manifest_recursively(exe_dir, 4);
                }
            }
        }

        if let Some(src) = found_src {
            // Copy files from src to target_dir
            if let Ok(entries) = std::fs::read_dir(&src) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        if let Some(fname) = path.file_name() {
                            let dest = target_dir.join(fname);
                            let _ = std::fs::copy(&path, &dest);
                        }
                    }
                }
            }
        }

        if !target_dir.join("manifest.json").exists() {
            return Err("Manifest file could not be found in the installation files.".to_string());
        }

        // Open target folder in OS file manager (Explorer on Windows, xdg-open on Linux)
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("explorer")
                .arg(&target_dir)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
        #[cfg(target_os = "linux")]
        {
            let _ = std::process::Command::new("xdg-open")
                .arg(&target_dir)
                .spawn();
        }

        Ok(target_dir.to_string_lossy().to_string())
    }

    #[tauri::command]
    pub fn open_browser_extensions_page() -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            // Silently launch Chrome, Edge, or Brave directly without triggering the Windows Store prompt
            let candidate_paths = [
                r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            ];

            let mut launched = false;
            for path in &candidate_paths {
                if std::path::Path::new(path).exists() {
                    let target_url = if path.contains("msedge") {
                        "edge://extensions"
                    } else {
                        "chrome://extensions"
                    };
                    let _ = std::process::Command::new(path)
                        .arg(target_url)
                        .creation_flags(CREATE_NO_WINDOW)
                        .spawn();
                    launched = true;
                    break;
                }
            }

            if !launched {
                if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
                    let chrome_user = format!(r"{}\Google\Chrome\Application\chrome.exe", local_app_data);
                    if std::path::Path::new(&chrome_user).exists() {
                        let _ = std::process::Command::new(&chrome_user)
                            .arg("chrome://extensions")
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                    }
                }
            }
        }
        #[cfg(target_os = "linux")]
        {
            let _ = std::process::Command::new("google-chrome")
                .arg("chrome://extensions")
                .spawn();
        }
        Ok(())
    }

    fn is_allowed_host(request: &tiny_http::Request) -> bool {
        for h in request.headers() {
            if h.field.equiv("Host") {
                let host = h.value.as_str().trim().to_ascii_lowercase();
                return host == "127.0.0.1:41789"
                    || host == "localhost:41789"
                    || host == "127.0.0.1"
                    || host == "localhost";
            }
        }
        true
    }

    fn is_trusted_origin(origin: &str) -> bool {
        let lower = origin.trim().to_ascii_lowercase();
        lower.starts_with("chrome-extension://")
            || lower.starts_with("moz-extension://")
            || lower == "tauri://localhost"
            || lower == "http://tauri.localhost"
            || lower == "https://tauri.localhost"
            || lower == "http://127.0.0.1:41789"
            || lower == "http://localhost:41789"
    }

    fn validate_origin(request: &tiny_http::Request) -> Result<Option<String>, ()> {
        for h in request.headers() {
            if h.field.equiv("Origin") {
                let orig = h.value.as_str().trim();
                if is_trusted_origin(orig) {
                    return Ok(Some(orig.to_string()));
                }
                return Err(());
            }
        }
        Ok(None)
    }

    fn has_satellite_client_auth(request: &tiny_http::Request, trusted_origin: Option<&str>) -> bool {
        if trusted_origin.is_some() {
            return true;
        }
        for h in request.headers() {
            if h.field.equiv("X-PureTidings-Satellite") || h.field.equiv("x-satellite-token") {
                return !h.value.as_str().trim().is_empty();
            }
        }
        false
    }

    fn build_cors_headers(allowed_origin: Option<&str>) -> Vec<Header> {
        let mut headers = vec![
            Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET, POST, OPTIONS"[..]).unwrap(),
            Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Content-Type, Authorization, x-satellite-token, X-PureTidings-Satellite"[..]).unwrap(),
            Header::from_bytes(&b"Vary"[..], &b"Origin"[..]).unwrap(),
            Header::from_bytes(&b"Content-Type"[..], &b"application/json; charset=utf-8"[..]).unwrap(),
        ];
        if let Some(origin) = allowed_origin {
            if let Ok(h) = Header::from_bytes(&b"Access-Control-Allow-Origin"[..], origin.as_bytes()) {
                headers.push(h);
            }
        }
        headers
    }

    fn read_bounded_json_body(request: &mut tiny_http::Request) -> Result<String, (u16, &'static str)> {
        let mut buf = Vec::new();
        if request
            .as_reader()
            .take(MAX_SATELLITE_BODY_BYTES + 1)
            .read_to_end(&mut buf)
            .is_err()
        {
            return Err((400, "Failed to read request body"));
        }
        if (buf.len() as u64) > MAX_SATELLITE_BODY_BYTES {
            return Err((413, "Payload Too Large"));
        }
        let body_str = String::from_utf8(buf).map_err(|_| (400, "Invalid UTF-8 body"))?;
        let trimmed = body_str.trim();
        if trimmed.is_empty() {
            return Ok("{}".to_string());
        }
        serde_json::from_str::<Value>(trimmed).map_err(|_| (400, "Invalid JSON payload"))?;
        Ok(body_str)
    }

    fn send_json_error(request: tiny_http::Request, status: u16, msg: &str, allowed_origin: Option<&str>) {
        let mut resp = Response::from_string(serde_json::json!({ "error": msg }).to_string())
            .with_status_code(StatusCode(status));
        for h in build_cors_headers(allowed_origin) {
            resp.add_header(h);
        }
        let _ = request.respond(resp);
    }

    fn focus_desktop_window(app: &AppHandle) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    pub fn start_satellite_server(app: AppHandle) {
        thread::spawn(move || {
            let server = match Server::http("127.0.0.1:41789") {
                Ok(s) => {
                    println!("[PureTidings Satellite Server] Listening on http://127.0.0.1:41789");
                    s
                }
                Err(e) => {
                    eprintln!("[PureTidings Satellite Server] Failed to bind to 127.0.0.1:41789: {}", e);
                    return;
                }
            };

            for mut request in server.incoming_requests() {
                if !is_allowed_host(&request) {
                    send_json_error(request, 403, "Forbidden Host", None);
                    continue;
                }

                let url_path = request.url().to_string();
                let method = request.method().clone();
                let path = url_path.split('?').next().unwrap_or(&url_path);

                let allowed_origin = match validate_origin(&request) {
                    Ok(orig) => orig,
                    Err(_) => {
                        send_json_error(request, 403, "Forbidden Origin", None);
                        continue;
                    }
                };

                // Handle CORS Preflight
                if method == Method::Options {
                    let mut resp = Response::empty(StatusCode(200));
                    for h in build_cors_headers(allowed_origin.as_deref()) {
                        resp.add_header(h);
                    }
                    let _ = request.respond(resp);
                    continue;
                }

                // Require trusted extension/app Origin or explicit client header on all API endpoints
                if path.starts_with("/api/") && !has_satellite_client_auth(&request, allowed_origin.as_deref()) {
                    send_json_error(request, 403, "Unauthorized Satellite client", allowed_origin.as_deref());
                    continue;
                }

                match (method, path) {
                    (Method::Get, "/youtube-embed") => {
                        let video_id = url_path
                            .split('?')
                            .nth(1)
                            .and_then(|query| {
                                query.split('&').find_map(|param| {
                                    let mut parts = param.splitn(2, '=');
                                    if parts.next() == Some("v") {
                                        parts.next()
                                    } else {
                                        None
                                    }
                                })
                            })
                            .unwrap_or("")
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                            .collect::<String>();

                        let html = format!(
                            r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <title>YouTube Player</title>
  <style>
    * {{ margin: 0; padding: 0; box-sizing: border-box; }}
    html, body {{ width: 100%; height: 100%; background: #000; overflow: hidden; }}
    iframe {{ width: 100%; height: 100%; border: none; display: block; }}
  </style>
</head>
<body>
  <iframe id="yt-player"
    src="https://www.youtube-nocookie.com/embed/{video_id}?enablejsapi=1&autoplay=1&rel=0&modestbranding=1"
    title="YouTube video player"
    frameborder="0"
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    referrerpolicy="strict-origin-when-cross-origin"
    allowfullscreen>
  </iframe>
  <script>
    window.addEventListener('message', function(event) {{
      var iframe = document.getElementById('yt-player');
      if (iframe && iframe.contentWindow && event.data) {{
        iframe.contentWindow.postMessage(event.data, 'https://www.youtube-nocookie.com');
      }}
    }});
  </script>
</body>
</html>"#,
                            video_id = video_id
                        );

                        let mut resp = Response::from_string(html);
                        resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..]).unwrap());
                        resp.add_header(Header::from_bytes(&b"Content-Security-Policy"[..], &b"frame-ancestors tauri://localhost http://tauri.localhost https://tauri.localhost http://127.0.0.1:* http://localhost:*"[..]).unwrap());
                        let _ = request.respond(resp);
                    }

                    (Method::Get, "/api/status") => {
                        let unread = SATELLITE_TOTAL_UNREAD.load(Ordering::Relaxed);
                        let next_fetch = SATELLITE_NEXT_FETCH_TIMESTAMP.load(Ordering::Relaxed);
                        let is_fetching = SATELLITE_IS_FETCHING.load(Ordering::Relaxed);
                        let reason = SATELLITE_STATUS_REASON.read().ok().and_then(|l| l.clone());
                        let sleeping_until = SATELLITE_SLEEPING_UNTIL.read().ok().and_then(|l| l.clone());

                        let body = serde_json::json!({
                            "ok": true,
                            "version": env!("CARGO_PKG_VERSION"),
                            "totalUnread": unread,
                            "appRunning": true,
                            "nextFetchTimestamp": next_fetch,
                            "isFetching": is_fetching,
                            "statusReason": reason,
                            "sleepingUntil": sleeping_until
                        }).to_string();

                        let mut resp = Response::from_string(body);
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Get, "/api/data") => {
                        let data_str = {
                            if let Ok(lock) = SATELLITE_STATE_DATA.read() {
                                lock.clone()
                            } else {
                                None
                            }
                        };

                        let body = data_str.unwrap_or_else(|| {
                            serde_json::json!({
                                "feedTree": [],
                                "allPosts": {},
                                "unreadCounts": {},
                                "readLinks": [],
                                "favoritedLinks": [],
                                "rules": [],
                                "darkMode": true
                            }).to_string()
                        });

                        let mut resp = Response::from_string(body);
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/mark-read") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        let _ = app.emit("satellite_mark_read", body_str);

                        let unread = SATELLITE_TOTAL_UNREAD.load(Ordering::Relaxed);
                        let resp_body = serde_json::json!({
                            "success": true,
                            "totalUnread": unread
                        }).to_string();

                        let mut resp = Response::from_string(resp_body);
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/toggle-favorite") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        let _ = app.emit("satellite_toggle_favorite", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/toggle-summary") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        let _ = app.emit("satellite_toggle_summary", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/open-article") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        focus_desktop_window(&app);
                        let _ = app.emit("satellite_open_article", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/summarize-url") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        focus_desktop_window(&app);
                        let _ = app.emit("satellite_summarize_url", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/open-feed") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        focus_desktop_window(&app);
                        let _ = app.emit("satellite_open_feed", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/refresh") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        let _ = app.emit("satellite_refresh", body_str);

                        let unread = SATELLITE_TOTAL_UNREAD.load(Ordering::Relaxed);
                        let resp_body = serde_json::json!({
                            "success": true,
                            "totalUnread": unread
                        }).to_string();

                        let mut resp = Response::from_string(resp_body);
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/add-feed") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        let _ = app.emit("satellite_add_feed", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/open-view") => {
                        let body_str = match read_bounded_json_body(&mut request) {
                            Ok(b) => b,
                            Err((code, msg)) => {
                                send_json_error(request, code, msg, allowed_origin.as_deref());
                                continue;
                            }
                        };

                        focus_desktop_window(&app);
                        let _ = app.emit("satellite_open_view", body_str);

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    (Method::Post, "/api/open-settings") => {
                        focus_desktop_window(&app);
                        let _ = app.emit("satellite_open_settings", ());

                        let mut resp = Response::from_string(serde_json::json!({ "success": true }).to_string());
                        for h in build_cors_headers(allowed_origin.as_deref()) {
                            resp.add_header(h);
                        }
                        let _ = request.respond(resp);
                    }

                    _ => {
                        send_json_error(request, 404, "Not Found", allowed_origin.as_deref());
                    }
                }
            }
        });
    }
}

#[cfg(not(target_os = "android"))]
pub use desktop_impl::*;

#[cfg(target_os = "android")]
use serde_json::Value;

#[cfg(target_os = "android")]
#[tauri::command]
pub fn update_satellite_state(
    _state_json: String,
    _total_unread: usize,
    _next_fetch_timestamp: Option<i64>,
    _is_fetching: Option<bool>,
    _status_reason: Option<String>,
    _sleeping_until: Option<String>,
) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn register_deep_link_protocol() -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn get_satellite_status() -> Result<Value, String> {
    Ok(serde_json::json!({
        "running": false,
        "port": 41789,
        "totalUnread": 0,
        "android": true
    }))
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn prepare_satellite_extension(_app: tauri::AppHandle) -> Result<String, String> {
    Ok(String::new())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn open_browser_extensions_page() -> Result<(), String> {
    Ok(())
}
