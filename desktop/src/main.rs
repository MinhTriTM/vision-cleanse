//! VisionCleanse desktop — GPUI (Rust) interface, Python worker backend.
//!
//! Kiến trúc tách lớp: GPUI sở hữu toàn bộ giao diện, Python chạy
//! headless qua `python3 -u -m vision_cleanse.worker` và hai bên nói
//! chuyện bằng JSON-RPC 2.0 NDJSON trên stdin/stdout. Không có cách
//! viết giao diện GPUI bằng Python, nên Python chỉ là worker.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};

use gpui::{
    App, Bounds, Context, FocusHandle, FontWeight, KeyDownEvent, Window, WindowBounds,
    WindowOptions, div, prelude::*, px, rgb, size,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

// ---------------------------------------------------------------------------
// Worker protocol
// ---------------------------------------------------------------------------

enum WorkerEvent {
    Message(Value),
    Error(String),
    Closed,
}

#[derive(Default, Clone)]
struct ScanSummary {
    images_found: Option<i64>,
    to_quarantine: Option<i64>,
    clean: Option<Value>,
    duplicate_groups: Option<i64>,
    label_conflicts: Option<i64>,
}

/// Cài đặt bền vững, lưu JSON cạnh thư mục config của người dùng.
/// Biến môi trường vẫn thắng khi khởi động (tiện demo/CI).
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Settings {
    dataset_root: String,
    phash_threshold: i64,
    dhash_threshold: i64,
    hash_algo: String,
    lang: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            dataset_root: "./dataset".to_string(),
            phash_threshold: 10,
            dhash_threshold: 10,
            hash_algo: "md5".to_string(),
            lang: "vi".to_string(),
        }
    }
}

fn config_path() -> PathBuf {
    if let Ok(path) = std::env::var("VISION_CLEANSE_CONFIG") {
        return PathBuf::from(path);
    }
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")));
    base.unwrap_or_else(|| PathBuf::from("."))
        .join("visioncleanse")
        .join("settings.json")
}

fn load_settings() -> Settings {
    let mut settings = std::fs::read_to_string(config_path())
        .ok()
        .and_then(|text| serde_json::from_str::<Settings>(&text).ok())
        .unwrap_or_default();
    if let Ok(root) = std::env::var("VISION_CLEANSE_DATASET") {
        settings.dataset_root = root;
    }
    settings.phash_threshold = settings.phash_threshold.clamp(0, 64);
    settings.dhash_threshold = settings.dhash_threshold.clamp(0, 64);
    if settings.hash_algo != "sha256" {
        settings.hash_algo = "md5".to_string();
    }
    if !["vi", "en", "zh"].contains(&settings.lang.as_str()) {
        settings.lang = "vi".to_string();
    }
    settings
}

fn save_settings(settings: &Settings) -> Result<PathBuf, String> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Kiểm tra thư mục dataset trước khi quét: tồn tại, là thư mục,
/// và có ít nhất một split train/val/test (hoặc images/<split>).
fn dataset_problem(root: &str) -> Option<String> {
    let path = PathBuf::from(root.trim());
    if root.trim().is_empty() {
        return Some("Chưa nhập đường dẫn dataset.".to_string());
    }
    if !path.exists() {
        return Some(format!("Thư mục không tồn tại: {}", path.display()));
    }
    if !path.is_dir() {
        return Some(format!("Đường dẫn không phải thư mục: {}", path.display()));
    }
    let has_split = ["train", "val", "test"].iter().any(|split| {
        path.join(split).is_dir() || path.join("images").join(split).is_dir()
    });
    if !has_split {
        return Some(
            "Không thấy thư mục split train/val/test (hoặc images/train…) trong dataset."
                .to_string(),
        );
    }
    None
}

const SECTIONS: [&str; 8] = [
    "Tổng quan",
    "Quét dataset",
    "Nhóm trùng lặp",
    "Xung đột nhãn",
    "Sức khỏe",
    "Quarantine",
    "Báo cáo",
    "Cài đặt",
];

const SECTION_IDS: [&str; 8] = [
    "nav-overview",
    "nav-scan",
    "nav-duplicates",
    "nav-conflicts",
    "nav-health",
    "nav-quarantine",
    "nav-reports",
    "nav-settings",
];

const SECTION_DESCRIPTIONS: [&str; 8] = [
    "Ảnh chụp nhanh sức khỏe dataset: số ảnh, ảnh cần cách ly và trạng thái sạch sau lần quét gần nhất.",
    "Chạy quét dry-run qua worker Python. Không file nào bị di chuyển cho tới khi bạn áp dụng quarantine.",
    "Các nhóm ảnh trùng chính xác và gần trùng (pHash/dHash), gồm rò rỉ giữa train/val/test.",
    "Ảnh giống nhau nhưng mang nhãn khác nhau — cần người quyết định nhãn đúng trước khi làm sạch.",
    "Điểm sức khỏe tổng hợp: ảnh hỏng, ảnh trống, ảnh quá nhỏ và mức độ rò rỉ giữa các split.",
    "Danh sách ảnh sẽ bị cách ly và thao tác áp dụng/khôi phục. Mặc định luôn là dry-run.",
    "Báo cáo JSON/HTML và biểu đồ do worker sinh ra sau mỗi lần quét.",
    "Ngưỡng pHash/dHash, thư mục quarantine, ngôn ngữ báo cáo và đường dẫn Python worker.",
];

struct VisionCleanse {
    selected: usize,
    worker_status: String,
    worker_connected: bool,
    worker_version: Option<String>,
    scan_status: String,
    scanning: bool,
    summary: Option<ScanSummary>,
    settings: Settings,
    settings_status: String,
    editing_path: bool,
    focus_handle: FocusHandle,
    python: String,
    next_id: i64,
    ping_id: i64,
    version_id: i64,
    scan_id: Option<i64>,
    cancel_id: Option<i64>,
    last_pong: Instant,
    heartbeat_warned: bool,
    scan_started: Option<Instant>,
    duplicate_rows: Vec<String>,
    conflict_rows: Vec<String>,
    health_rows: Vec<String>,
    quarantine_rows: Vec<String>,
    stdin: Option<ChildStdin>,
    child: Option<Child>,
}

impl VisionCleanse {
    fn new(cx: &mut Context<Self>) -> Self {
        let python = std::env::var("VISION_CLEANSE_PYTHON")
            .unwrap_or_else(|_| "python3".to_string());
        let settings = load_settings();

        let (tx, rx) = channel::<WorkerEvent>();
        let (child, stdin, status) = spawn_worker(&python, tx);

        let mut app = Self {
            selected: 0,
            worker_status: status,
            worker_connected: false,
            worker_version: None,
            scan_status: "Chưa quét lần nào.".to_string(),
            scanning: false,
            summary: None,
            settings,
            settings_status: format!("File cài đặt: {}", config_path().display()),
            editing_path: false,
            focus_handle: cx.focus_handle(),
            python,
            next_id: 1,
            ping_id: 0,
            version_id: 0,
            scan_id: None,
            cancel_id: None,
            last_pong: Instant::now(),
            heartbeat_warned: false,
            scan_started: None,
            duplicate_rows: Vec::new(),
            conflict_rows: Vec::new(),
            health_rows: Vec::new(),
            quarantine_rows: Vec::new(),
            stdin,
            child,
        };

        if app.stdin.is_some() {
            app.ping_id = app.send_request("ping", None);
            app.version_id = app.send_request("version", None);
        }

        // Cầu nối thread đọc stdout -> entity GPUI: poll channel bằng
        // timer của background executor, cập nhật trạng thái rồi notify.
        cx.spawn(async move |this, cx| {
            let mut ticks: u64 = 0;
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(100))
                    .await;
                ticks += 1;
                let mut events = Vec::new();
                while let Ok(event) = rx.try_recv() {
                    events.push(event);
                }
                // Heartbeat mỗi ~5 giây: ping để phân biệt quét lâu
                // với worker treo/chết. Không pong >15 giây thì cảnh báo.
                let heartbeat_due = ticks % 50 == 0;
                if events.is_empty() && !heartbeat_due {
                    continue;
                }
                let alive = this
                    .update(cx, |this, cx| {
                        for event in events {
                            this.handle_event(event);
                        }
                        if heartbeat_due && this.stdin.is_some() {
                            this.ping_id = this.send_request("ping", None);
                            if this.worker_connected
                                && this.last_pong.elapsed() > Duration::from_secs(15)
                                && !this.heartbeat_warned
                            {
                                this.heartbeat_warned = true;
                                this.worker_connected = false;
                                this.worker_status =
                                    "Worker không trả lời heartbeat >15 giây — có thể đã treo.                                      Hãy đóng và mở lại ứng dụng; kiểm tra VISION_CLEANSE_PYTHON."
                                        .to_string();
                            }
                            if this.scanning {
                                if let Some(started) = this.scan_started {
                                    let secs = started.elapsed().as_secs();
                                    if secs >= 30 {
                                        this.scan_status = format!(
                                            "Đang quét… {secs} giây (dataset lớn có thể lâu; bấm Hủy để dừng)"
                                        );
                                    }
                                }
                            }
                        }
                        cx.notify();
                    })
                    .is_ok();
                if !alive {
                    break;
                }
            }
        })
        .detach();

        app
    }

    fn send_request(&mut self, method: &str, params: Option<Value>) -> i64 {
        let id = self.next_id;
        self.next_id += 1;
        let mut request = json!({"jsonrpc": "2.0", "id": id, "method": method});
        if let Some(params) = params {
            request["params"] = params;
        }
        let Some(stdin) = self.stdin.as_mut() else {
            self.worker_status = "Worker chưa chạy — không gửi được yêu cầu.".to_string();
            return id;
        };
        let line = format!("{request}\n");
        if let Err(err) = stdin.write_all(line.as_bytes()).and_then(|_| stdin.flush()) {
            self.worker_connected = false;
            self.worker_status = format!("Không gửi được tới worker: {err}");
        }
        id
    }

    fn start_scan(&mut self) {
        if self.scanning {
            return;
        }
        if self.stdin.is_none() {
            self.scan_status =
                "Worker chưa chạy. Kiểm tra VISION_CLEANSE_PYTHON rồi mở lại ứng dụng."
                    .to_string();
            return;
        }
        if let Some(problem) = dataset_problem(&self.settings.dataset_root) {
            self.scan_status = problem;
            return;
        }
        self.persist_settings();
        self.scanning = true;
        self.scan_started = Some(Instant::now());
        self.scan_status = format!("Đang quét dry-run: {}", self.settings.dataset_root);
        let params = json!({
            "root": self.settings.dataset_root,
            "apply": false,
            "phash_threshold": self.settings.phash_threshold,
            "dhash_threshold": self.settings.dhash_threshold,
            "hash_algo": self.settings.hash_algo,
            "lang": self.settings.lang,
        });
        self.scan_id = Some(self.send_request("scan", Some(params)));
    }

    fn cancel_scan(&mut self) {
        if !self.scanning {
            return;
        }
        self.scan_status = "Đang hủy quét…".to_string();
        self.cancel_id = Some(self.send_request("cancel", None));
    }

    fn persist_settings(&mut self) {
        match save_settings(&self.settings) {
            Ok(path) => {
                self.settings_status = format!("Đã lưu cài đặt: {}", path.display())
            }
            Err(err) => {
                self.settings_status = format!("Không lưu được cài đặt: {err}")
            }
        }
    }

    /// Nhập đường dẫn bằng bàn phím khi đang sửa ô dataset:
    /// ký tự thường nối vào, Backspace xóa, Enter/Escape kết thúc.
    /// (GPUI 0.3 chưa có file picker/text field sẵn trong app này.)
    fn on_key_down(&mut self, event: &KeyDownEvent) {
        if !self.editing_path {
            return;
        }
        let key = event.keystroke.key.as_str();
        match key {
            "backspace" => {
                self.settings.dataset_root.pop();
            }
            "enter" | "escape" | "tab" => {
                self.editing_path = false;
                self.persist_settings();
            }
            _ => {
                if let Some(text) = &event.keystroke.key_char {
                    if !text.chars().any(|c| c.is_control()) {
                        self.settings.dataset_root.push_str(text);
                    }
                }
            }
        }
    }

    fn handle_event(&mut self, event: WorkerEvent) {
        match event {
            WorkerEvent::Error(message) => {
                self.worker_connected = false;
                self.worker_status = message;
            }
            WorkerEvent::Closed => {
                self.worker_connected = false;
                if self.scanning {
                    self.scanning = false;
                    self.scan_started = None;
                    self.scan_status =
                        "Worker dừng giữa chừng khi đang quét (có thể đã crash).                          Mở lại ứng dụng; nếu lặp lại, chạy worker thủ công để xem log:                          python3 -u -m vision_cleanse.worker"
                            .to_string();
                }
                self.worker_status =
                    "Worker đã đóng kết nối. Đóng và mở lại ứng dụng để kết nối lại."
                        .to_string();
                self.stdin = None;
            }
            WorkerEvent::Message(message) => self.handle_message(message),
        }
    }

    fn handle_message(&mut self, message: Value) {
        // Thông báo tiến độ (không có id ở cấp ngoài).
        if message.get("method").and_then(Value::as_str) == Some("progress") {
            let stage = message
                .pointer("/params/stage")
                .and_then(Value::as_str)
                .unwrap_or("");
            self.scan_status = match stage {
                "started" => format!("Worker đang quét: {}", self.settings.dataset_root),
                "finished" => "Worker quét xong, đang nhận kết quả…".to_string(),
                "failed" => "Worker báo quét thất bại.".to_string(),
                "cancelled" => "Đã hủy quét.".to_string(),
                other => format!("Tiến độ worker: {other}"),
            };
            return;
        }

        let id = message.get("id").and_then(Value::as_i64);
        if let Some(error) = message.get("error") {
            let text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("lỗi không rõ");
            let code = error.get("code").and_then(Value::as_i64).unwrap_or(0);
            if id == self.scan_id {
                self.scanning = false;
                self.scan_started = None;
                self.scan_status = match code {
                    -32001 => "Đã hủy quét. Không file nào bị thay đổi (dry-run).".to_string(),
                    -32002 => "Worker đang bận quét việc khác. Hãy hủy hoặc chờ xong.".to_string(),
                    -32602 => format!("Tham số quét không hợp lệ: {text}"),
                    _ => format!("Quét lỗi: {text}"),
                };
            } else {
                self.worker_status = format!("Worker lỗi: {text}");
            }
            return;
        }

        let Some(result) = message.get("result") else {
            return;
        };
        if id == Some(self.ping_id) {
            self.worker_connected = true;
            self.last_pong = Instant::now();
            self.heartbeat_warned = false;
            let busy = result.get("busy").and_then(Value::as_bool).unwrap_or(false);
            self.worker_status = if busy {
                "Worker đã kết nối, đang quét.".to_string()
            } else {
                "Worker đã kết nối (ping OK).".to_string()
            };
        } else if id.is_some() && id == self.cancel_id {
            // Kết quả hủy thật đến qua error -32001 của scan; ở đây chỉ ghi nhận.
            self.scan_status = "Đã gửi yêu cầu hủy tới worker…".to_string();
        } else if id == Some(self.version_id) {
            self.worker_connected = true;
            if let Some(version) = result.get("version").and_then(Value::as_str) {
                self.worker_version = Some(version.to_string());
            }
        } else if id.is_some() && id == self.scan_id {
            self.scanning = false;
            self.scan_started = None;
            self.duplicate_rows = duplicate_rows(result);
            self.conflict_rows = conflict_rows(result);
            self.health_rows = health_rows(result);
            self.quarantine_rows = quarantine_rows(result);
            self.summary = Some(ScanSummary {
                images_found: result.get("images_found").and_then(Value::as_i64),
                to_quarantine: result.get("to_quarantine").and_then(Value::as_i64),
                clean: result.get("clean").cloned(),
                duplicate_groups: result.get("duplicate_groups").and_then(Value::as_i64),
                label_conflicts: result.get("label_conflicts").and_then(Value::as_i64),
            });
            self.scan_status = "Quét dry-run hoàn tất.".to_string();
        }
    }
}

/// Rút tối đa 50 dòng bảng từ report thật của worker (không bịa số).
fn rows_from(value: Option<&Value>, format: impl Fn(&Value) -> String) -> Vec<String> {
    let Some(items) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut rows: Vec<String> = items.iter().take(50).map(&format).collect();
    if items.len() > 50 {
        rows.push(format!("… và {} dòng nữa (xem report JSON)", items.len() - 50));
    }
    rows
}

fn str_field(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or("—").to_string()
}

fn duplicate_rows(report: &Value) -> Vec<String> {
    rows_from(report.get("groups"), |g| {
        let kept = g.get("kept").and_then(Value::as_array)
            .and_then(|a| a.first()).and_then(Value::as_str).unwrap_or("—");
        let removed = g.get("removed").and_then(Value::as_array)
            .map(|a| a.len()).unwrap_or(0);
        format!(
            "#{} [{}] giữ: {} · loại {} file{}",
            g.get("group_id").and_then(Value::as_i64).unwrap_or(0),
            str_field(g, "method"),
            kept,
            removed,
            if g.get("conflict").and_then(Value::as_bool).unwrap_or(false) {
                " · XUNG ĐỘT NHÃN"
            } else { "" }
        )
    })
}

fn conflict_rows(report: &Value) -> Vec<String> {
    rows_from(report.get("conflicts"), |c| {
        let labels = c.get("labels").and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))
            .unwrap_or_default();
        let files = c.get("files").and_then(Value::as_array)
            .map(|a| a.len()).unwrap_or(0);
        format!(
            "#{} [{}] nhãn: {} · {} file — cần người quyết nhãn đúng",
            c.get("group_id").and_then(Value::as_i64).unwrap_or(0),
            str_field(c, "method"), labels, files
        )
    })
}

fn health_rows(report: &Value) -> Vec<String> {
    let Some(health) = report.get("health") else { return Vec::new() };
    let mut rows = Vec::new();
    if let Some(obj) = health.as_object() {
        for (key, value) in obj {
            match value {
                Value::Array(items) if !items.is_empty() => {
                    rows.push(format!("{key}: {} mục", items.len()));
                    for item in items.iter().take(10) {
                        rows.push(format!("    · {}", item.as_str().unwrap_or(&item.to_string())));
                    }
                }
                Value::Bool(b) => rows.push(format!("{key}: {}", if *b { "đúng" } else { "sai" })),
                Value::Number(n) => rows.push(format!("{key}: {n}")),
                _ => {}
            }
        }
    }
    if let Some(warnings) = report.get("warnings").and_then(Value::as_array) {
        for warning in warnings {
            if let Some(text) = warning.as_str() {
                rows.push(format!("Cảnh báo: {text}"));
            }
        }
    }
    rows.truncate(60);
    rows
}

fn quarantine_rows(report: &Value) -> Vec<String> {
    rows_from(report.get("removals"), |r| {
        format!(
            "{} ({}) → giữ bản {} · {}",
            str_field(r, "path"), str_field(r, "split"),
            str_field(r, "kept_path"), str_field(r, "reason")
        )
    })
}

impl Drop for VisionCleanse {
    /// Đóng app: gửi shutdown để worker hủy scan và thoát sạch,
    /// chờ tối đa ~2 giây rồi mới kill — không để process mồ côi.
    fn drop(&mut self) {
        if let Some(stdin) = self.stdin.as_mut() {
            let _ = stdin.write_all(
                b"{\"jsonrpc\":\"2.0\",\"id\":999999,\"method\":\"shutdown\"}\n",
            );
            let _ = stdin.flush();
        }
        self.stdin = None;
        if let Some(child) = self.child.as_mut() {
            for _ in 0..20 {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                    Err(_) => return,
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Tìm thư mục `src/` của repo (chứa `vision_cleanse/worker.py`) quanh
/// thư mục làm việc và vị trí file thực thi, để chạy dev không cần cài
/// package. Khi đã `pip install vision-cleanse` thì không cần nữa.
fn dev_pythonpath() -> Option<PathBuf> {
    let mut starts: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            starts.push(dir.to_path_buf());
        }
    }
    for start in starts {
        for ancestor in start.ancestors() {
            for candidate in [ancestor.join("src"), ancestor.to_path_buf()] {
                if candidate.join("vision_cleanse/worker.py").is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn spawn_worker(
    python: &str,
    tx: Sender<WorkerEvent>,
) -> (Option<Child>, Option<ChildStdin>, String) {
    let mut command = Command::new(python);
    command
        .args(["-u", "-m", "vision_cleanse.worker"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        // stderr của worker là kênh chẩn đoán, để nguyên ra terminal.
        .stderr(Stdio::inherit());
    if let Some(src) = dev_pythonpath() {
        let mut paths = vec![src];
        if let Some(existing) = std::env::var_os("PYTHONPATH") {
            paths.extend(std::env::split_paths(&existing));
        }
        if let Ok(joined) = std::env::join_paths(paths) {
            command.env("PYTHONPATH", joined);
        }
    }

    match command.spawn() {
        Ok(mut child) => {
            let stdin = child.stdin.take();
            if let Some(stdout) = child.stdout.take() {
                let tx_reader = tx.clone();
                std::thread::spawn(move || {
                    let reader = BufReader::new(stdout);
                    for line in reader.lines() {
                        match line {
                            Ok(line) if line.trim().is_empty() => continue,
                            Ok(line) => match serde_json::from_str::<Value>(&line) {
                                Ok(value) => {
                                    if tx_reader.send(WorkerEvent::Message(value)).is_err() {
                                        return;
                                    }
                                }
                                Err(err) => {
                                    let _ = tx_reader.send(WorkerEvent::Error(format!(
                                        "Worker gửi dòng không phải JSON: {err}"
                                    )));
                                }
                            },
                            Err(err) => {
                                let _ = tx_reader.send(WorkerEvent::Error(format!(
                                    "Đọc stdout của worker lỗi: {err}"
                                )));
                                break;
                            }
                        }
                    }
                    let _ = tx_reader.send(WorkerEvent::Closed);
                });
            }
            (
                Some(child),
                stdin,
                format!("Đang kết nối worker: {python} -u -m vision_cleanse.worker"),
            )
        }
        Err(err) => (
            None,
            None,
            format!("Không chạy được worker ({python} -u -m vision_cleanse.worker): {err}"),
        ),
    }
}

// ---------------------------------------------------------------------------
// Giao diện
// ---------------------------------------------------------------------------

const TEAL: u32 = 0x0d9488;
const TEAL_DARK: u32 = 0x0f766e;
const TEAL_SOFT: u32 = 0xccfbf1;
const INK: u32 = 0x134e4a;
const MUTED: u32 = 0x5f7370;
const PAGE_BG: u32 = 0xf0fdfa;
const CARD_BG: u32 = 0xffffff;

fn stat_card(label: &str, value: String) -> gpui::Div {
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .flex_1()
        .p(px(16.))
        .rounded(px(14.))
        .bg(rgb(CARD_BG))
        .child(
            div()
                .text_size(px(12.))
                .text_color(rgb(MUTED))
                .child(label.to_string()),
        )
        .child(
            div()
                .text_size(px(26.))
                .font_weight(FontWeight::BOLD)
                .text_color(rgb(TEAL_DARK))
                .child(value),
        )
}

fn clean_label(clean: &Option<Value>) -> String {
    match clean {
        Some(Value::Bool(true)) => "Sạch".to_string(),
        Some(Value::Bool(false)) => "Chưa sạch".to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => other.to_string(),
        None => "—".to_string(),
    }
}

fn number_label(value: Option<i64>) -> String {
    value.map(|n| n.to_string()).unwrap_or_else(|| "—".to_string())
}

impl VisionCleanse {
    fn summary_cards(&self) -> gpui::Div {
        let summary = self.summary.clone().unwrap_or_default();
        div()
            .flex()
            .flex_row()
            .gap(px(12.))
            .child(stat_card("Ảnh tìm thấy", number_label(summary.images_found)))
            .child(stat_card(
                "Cần quarantine",
                number_label(summary.to_quarantine),
            ))
            .child(stat_card("Trạng thái sạch", clean_label(&summary.clean)))
            .child(stat_card(
                "Nhóm trùng lặp",
                number_label(summary.duplicate_groups),
            ))
            .child(stat_card(
                "Xung đột nhãn",
                number_label(summary.label_conflicts),
            ))
    }

    fn small_button(
        &self,
        id: &'static str,
        label: String,
        cx: &mut Context<Self>,
        action: impl Fn(&mut Self) + 'static,
    ) -> gpui::Stateful<gpui::Div> {
        div()
            .id(id)
            .px(px(12.))
            .py(px(7.))
            .rounded(px(10.))
            .bg(rgb(TEAL_SOFT))
            .text_color(rgb(TEAL_DARK))
            .text_size(px(13.))
            .font_weight(FontWeight::BOLD)
            .cursor_pointer()
            .hover(|style| style.bg(rgb(0x99f6e4)))
            .on_click(cx.listener(move |this, _event, _window, cx| {
                action(this);
                cx.notify();
            }))
            .child(label)
    }

    fn rows_table(&self, title: &str, rows: &[String], empty: &str) -> gpui::Div {
        let mut card = div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .p(px(18.))
            .rounded(px(16.))
            .bg(rgb(CARD_BG))
            .child(
                div()
                    .font_weight(FontWeight::BOLD)
                    .text_color(rgb(INK))
                    .child(format!("{title} ({})", rows.len())),
            );
        if rows.is_empty() {
            card = card.child(
                div().text_size(px(13.)).text_color(rgb(MUTED)).child(empty.to_string()),
            );
        }
        for row in rows {
            card = card.child(
                div()
                    .text_size(px(12.))
                    .text_color(rgb(INK))
                    .px(px(10.))
                    .py(px(6.))
                    .rounded(px(8.))
                    .bg(rgb(PAGE_BG))
                    .child(row.clone()),
            );
        }
        card
    }

    fn scan_button(&self, cx: &mut Context<Self>) -> gpui::Stateful<gpui::Div> {
        let disabled = self.scanning || dataset_problem(&self.settings.dataset_root).is_some();
        let label = if self.scanning {
            "Đang quét…"
        } else {
            "Quét thử (dry-run)"
        };
        div()
            .id("scan-button")
            .flex()
            .items_center()
            .justify_center()
            .px(px(18.))
            .py(px(10.))
            .rounded(px(12.))
            .bg(rgb(if disabled { 0x9ca3af } else { TEAL }))
            .text_color(rgb(0xffffff))
            .font_weight(FontWeight::BOLD)
            .when(!disabled, |style| style.cursor_pointer())
            .when(!disabled, |style| style.hover(|s| s.bg(rgb(TEAL_DARK))))
            .on_click(cx.listener(|this, _event, _window, cx| {
                this.start_scan();
                cx.notify();
            }))
            .child(label)
    }

    fn content(&self, cx: &mut Context<Self>) -> gpui::Div {
        let title = SECTIONS[self.selected];
        let description = SECTION_DESCRIPTIONS[self.selected];

        let mut body = div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(6.))
                    .child(
                        div()
                            .text_size(px(28.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(rgb(INK))
                            .child(title),
                    )
                    .child(
                        div()
                            .text_size(px(14.))
                            .text_color(rgb(MUTED))
                            .child(description),
                    ),
            )
            .child(self.summary_cards());

        // Thẻ hành động: hiện ở Tổng quan và Quét dataset.
        if self.selected == 0 || self.selected == 1 {
            let problem = dataset_problem(&self.settings.dataset_root);
            let path_label = if self.editing_path {
                format!("{}▌ (Enter để xong)", self.settings.dataset_root)
            } else {
                self.settings.dataset_root.clone()
            };
            let mut actions = div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(14.))
                .child(self.scan_button(cx));
            if self.scanning {
                actions = actions.child(self.small_button(
                    "cancel-button",
                    "Hủy quét".to_string(),
                    cx,
                    |this| this.cancel_scan(),
                ));
            }
            actions = actions.child(
                div()
                    .text_size(px(13.))
                    .text_color(rgb(MUTED))
                    .child(self.scan_status.clone()),
            );
            body = body.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .p(px(18.))
                    .rounded(px(16.))
                    .bg(rgb(CARD_BG))
                    .child(
                        div()
                            .font_weight(FontWeight::BOLD)
                            .text_color(rgb(INK))
                            .child("Quét dataset (dry-run, không di chuyển file)"),
                    )
                    .child(
                        div()
                            .text_size(px(13.))
                            .text_color(rgb(MUTED))
                            .child("Bấm vào ô dưới để sửa đường dẫn dataset, gõ rồi Enter:"),
                    )
                    .child(
                        div()
                            .id("dataset-path")
                            .px(px(12.))
                            .py(px(10.))
                            .rounded(px(10.))
                            .bg(rgb(PAGE_BG))
                            .text_size(px(13.))
                            .text_color(rgb(INK))
                            .cursor_pointer()
                            .when(self.editing_path, |style| {
                                style.bg(rgb(TEAL_SOFT))
                            })
                            .on_click(cx.listener(|this, _event, window, cx| {
                                this.editing_path = true;
                                window.focus(&this.focus_handle, cx);
                                cx.notify();
                            }))
                            .child(path_label),
                    )
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(rgb(if problem.is_some() {
                                0xdc2626
                            } else {
                                0x16a34a
                            }))
                            .child(problem.unwrap_or_else(|| {
                                "Dataset hợp lệ: có thư mục split để quét.".to_string()
                            })),
                    )
                    .child(actions),
            );
        } else if self.selected == 2 {
            body = body.child(self.rows_table(
                "Nhóm trùng lặp",
                &self.duplicate_rows,
                "Chưa có dữ liệu. Quét dry-run trước để xem nhóm trùng lặp.",
            ));
        } else if self.selected == 3 {
            body = body.child(self.rows_table(
                "Xung đột nhãn",
                &self.conflict_rows,
                "Không có xung đột nhãn trong lần quét gần nhất (hoặc chưa quét).",
            ));
        } else if self.selected == 4 {
            body = body.child(self.rows_table(
                "Sức khỏe dataset",
                &self.health_rows,
                "Chưa có dữ liệu sức khỏe. Quét dry-run trước.",
            ));
        } else if self.selected == 5 {
            body = body.child(self.rows_table(
                "Sẽ quarantine (dry-run, chưa di chuyển)",
                &self.quarantine_rows,
                "Không file nào bị đánh dấu quarantine trong lần quét gần nhất.",
            ));
        } else if self.selected == 6 {
            body = body.child(self.rows_table(
                "Báo cáo lần quét gần nhất",
                &self.health_rows,
                "Chưa có báo cáo. Quét dry-run trước; report JSON đầy đủ qua CLI --report-dir.",
            ));
        } else if self.selected == 7 {
            let s = &self.settings;
            body = body.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .p(px(18.))
                    .rounded(px(16.))
                    .bg(rgb(CARD_BG))
                    .child(
                        div().font_weight(FontWeight::BOLD).text_color(rgb(INK))
                            .child("Cài đặt quét (lưu tự động)"),
                    )
                    .child(format!("Dataset: {}", s.dataset_root))
                    .child(
                        div().flex().flex_row().items_center().gap(px(10.))
                            .child(div().text_size(px(13.)).child(format!(
                                "Ngưỡng pHash: {}", s.phash_threshold)))
                            .child(self.small_button("phash-minus", "−".into(), cx, |this| {
                                this.settings.phash_threshold =
                                    (this.settings.phash_threshold - 1).clamp(0, 64);
                                this.persist_settings();
                            }))
                            .child(self.small_button("phash-plus", "+".into(), cx, |this| {
                                this.settings.phash_threshold =
                                    (this.settings.phash_threshold + 1).clamp(0, 64);
                                this.persist_settings();
                            })),
                    )
                    .child(
                        div().flex().flex_row().items_center().gap(px(10.))
                            .child(div().text_size(px(13.)).child(format!(
                                "Ngưỡng dHash: {}", s.dhash_threshold)))
                            .child(self.small_button("dhash-minus", "−".into(), cx, |this| {
                                this.settings.dhash_threshold =
                                    (this.settings.dhash_threshold - 1).clamp(0, 64);
                                this.persist_settings();
                            }))
                            .child(self.small_button("dhash-plus", "+".into(), cx, |this| {
                                this.settings.dhash_threshold =
                                    (this.settings.dhash_threshold + 1).clamp(0, 64);
                                this.persist_settings();
                            })),
                    )
                    .child(
                        div().flex().flex_row().items_center().gap(px(10.))
                            .child(self.small_button(
                                "hash-toggle",
                                format!("Hash chính xác: {}", s.hash_algo),
                                cx,
                                |this| {
                                    this.settings.hash_algo =
                                        if this.settings.hash_algo == "md5" {
                                            "sha256".into()
                                        } else {
                                            "md5".into()
                                        };
                                    this.persist_settings();
                                },
                            ))
                            .child(self.small_button(
                                "lang-cycle",
                                format!("Ngôn ngữ báo cáo: {}", s.lang),
                                cx,
                                |this| {
                                    this.settings.lang = match this.settings.lang.as_str() {
                                        "vi" => "en".into(),
                                        "en" => "zh".into(),
                                        _ => "vi".into(),
                                    };
                                    this.persist_settings();
                                },
                            ))
                            .child(self.small_button(
                                "settings-save",
                                "Lưu cài đặt".into(),
                                cx,
                                |this| this.persist_settings(),
                            )),
                    )
                    .child(
                        div().text_size(px(12.)).text_color(rgb(MUTED))
                            .child(self.settings_status.clone()),
                    )
                    .child(
                        div().text_size(px(12.)).text_color(rgb(MUTED)).child(format!(
                            "Python worker: {} -u -m vision_cleanse.worker · \
                             Biến môi trường: VISION_CLEANSE_PYTHON, VISION_CLEANSE_DATASET, \
                             VISION_CLEANSE_CONFIG",
                            self.python
                        )),
                    ),
            );
        }

        body
    }
}

impl Render for VisionCleanse {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut sidebar = div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .w(px(248.))
            .h_full()
            .p(px(18.))
            .bg(rgb(0xffffff))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .pb(px(14.))
                    .child(
                        div()
                            .text_size(px(22.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(rgb(TEAL_DARK))
                            .child("VisionCleanse"),
                    )
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(rgb(MUTED))
                            .child("Làm sạch dataset thị giác máy tính"),
                    ),
            );

        for (index, label) in SECTIONS.iter().enumerate() {
            let active = index == self.selected;
            sidebar = sidebar.child(
                div()
                    .id(SECTION_IDS[index])
                    .flex()
                    .items_center()
                    .px(px(14.))
                    .py(px(10.))
                    .rounded(px(12.))
                    .cursor_pointer()
                    .when(active, |style| {
                        style.bg(rgb(TEAL_SOFT)).text_color(rgb(TEAL_DARK))
                    })
                    .when(!active, |style| style.text_color(rgb(INK)))
                    .hover(|style| style.bg(rgb(PAGE_BG)))
                    .on_click(cx.listener(move |this, _event, _window, cx| {
                        this.selected = index;
                        cx.notify();
                    }))
                    .child(
                        div()
                            .font_weight(if active {
                                FontWeight::BOLD
                            } else {
                                FontWeight::NORMAL
                            })
                            .child(*label),
                    ),
            );
        }

        let status_dot = if self.worker_connected {
            0x16a34a
        } else {
            0xdc2626
        };
        let version_text = self
            .worker_version
            .as_ref()
            .map(|v| format!("Worker v{v} · "))
            .unwrap_or_default();
        sidebar = sidebar.child(div().flex_1()).child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .p(px(12.))
                .rounded(px(12.))
                .bg(rgb(PAGE_BG))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .child(div().w(px(10.)).h(px(10.)).rounded(px(5.)).bg(rgb(status_dot)))
                        .child(
                            div()
                                .text_size(px(12.))
                                .font_weight(FontWeight::BOLD)
                                .text_color(rgb(INK))
                                .child(if self.worker_connected {
                                    "Worker đã kết nối"
                                } else {
                                    "Worker chưa kết nối"
                                }),
                        ),
                )
                .child(
                    div()
                        .text_size(px(11.))
                        .text_color(rgb(MUTED))
                        .child(format!("{version_text}{}", self.worker_status)),
                ),
        );

        div()
            .id("root")
            .track_focus(&self.focus_handle)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _window, cx| {
                this.on_key_down(event);
                cx.notify();
            }))
            .flex()
            .flex_row()
            .size_full()
            .bg(rgb(PAGE_BG))
            .text_color(rgb(INK))
            .child(sidebar)
            .child(
                div()
                    .id("content")
                    .flex_1()
                    .h_full()
                    .p(px(24.))
                    .overflow_y_scroll()
                    .child(self.content(cx)),
            )
    }
}

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(1280.), px(800.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            |_window, cx| cx.new(VisionCleanse::new),
        )
        .detach();
        cx.activate(true);
    });
}
