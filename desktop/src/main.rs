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
use std::time::Duration;

use gpui::{
    App, Bounds, Context, FontWeight, Window, WindowBounds, WindowOptions, div, prelude::*, px,
    rgb, size,
};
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
    dataset_root: String,
    python: String,
    next_id: i64,
    ping_id: i64,
    version_id: i64,
    scan_id: Option<i64>,
    stdin: Option<ChildStdin>,
    _child: Option<Child>,
}

impl VisionCleanse {
    fn new(cx: &mut Context<Self>) -> Self {
        let python = std::env::var("VISION_CLEANSE_PYTHON")
            .unwrap_or_else(|_| "python3".to_string());
        let dataset_root = std::env::var("VISION_CLEANSE_DATASET")
            .unwrap_or_else(|_| "./dataset".to_string());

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
            dataset_root,
            python,
            next_id: 1,
            ping_id: 0,
            version_id: 0,
            scan_id: None,
            stdin,
            _child: child,
        };

        if app.stdin.is_some() {
            app.ping_id = app.send_request("ping", None);
            app.version_id = app.send_request("version", None);
        }

        // Cầu nối thread đọc stdout -> entity GPUI: poll channel bằng
        // timer của background executor, cập nhật trạng thái rồi notify.
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(100))
                    .await;
                let mut events = Vec::new();
                while let Ok(event) = rx.try_recv() {
                    events.push(event);
                }
                if events.is_empty() {
                    continue;
                }
                let alive = this
                    .update(cx, |this, cx| {
                        for event in events {
                            this.handle_event(event);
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
        self.scanning = true;
        self.scan_status = format!("Đang quét dry-run: {}", self.dataset_root);
        let root = self.dataset_root.clone();
        self.scan_id = Some(self.send_request(
            "scan",
            Some(json!({"root": root, "apply": false})),
        ));
    }

    fn handle_event(&mut self, event: WorkerEvent) {
        match event {
            WorkerEvent::Error(message) => {
                self.worker_connected = false;
                self.worker_status = message;
            }
            WorkerEvent::Closed => {
                self.worker_connected = false;
                self.scanning = false;
                self.worker_status = "Worker đã đóng kết nối.".to_string();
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
                "started" => format!("Worker đang quét: {}", self.dataset_root),
                "finished" => "Worker quét xong, đang nhận kết quả…".to_string(),
                "failed" => "Worker báo quét thất bại.".to_string(),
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
            if id == self.scan_id {
                self.scanning = false;
                self.scan_status = format!("Quét lỗi: {text}");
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
            self.worker_status = "Worker đã kết nối (ping OK).".to_string();
        } else if id == Some(self.version_id) {
            self.worker_connected = true;
            if let Some(version) = result.get("version").and_then(Value::as_str) {
                self.worker_version = Some(version.to_string());
            }
        } else if id.is_some() && id == self.scan_id {
            self.scanning = false;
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

    fn scan_button(&self, cx: &mut Context<Self>) -> gpui::Stateful<gpui::Div> {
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
            .bg(rgb(TEAL))
            .text_color(rgb(0xffffff))
            .font_weight(FontWeight::BOLD)
            .cursor_pointer()
            .hover(|style| style.bg(rgb(TEAL_DARK)))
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
                            .child("Quét dataset"),
                    )
                    .child(
                        div()
                            .text_size(px(13.))
                            .text_color(rgb(MUTED))
                            .child(format!(
                                "Thư mục dataset: {} (đổi bằng biến môi trường VISION_CLEANSE_DATASET)",
                                self.dataset_root
                            )),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(14.))
                            .child(self.scan_button(cx))
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .text_color(rgb(MUTED))
                                    .child(self.scan_status.clone()),
                            ),
                    ),
            );
        } else if self.selected == 7 {
            body = body.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .p(px(18.))
                    .rounded(px(16.))
                    .bg(rgb(CARD_BG))
                    .child(format!("Python worker: {} -u -m vision_cleanse.worker", self.python))
                    .child(format!("Thư mục dataset: {}", self.dataset_root))
                    .child(
                        "Biến môi trường: VISION_CLEANSE_PYTHON (lệnh Python), \
                         VISION_CLEANSE_DATASET (thư mục dataset mặc định)."
                            .to_string(),
                    ),
            );
        } else {
            let hint = if self.summary.is_some() {
                "Số liệu ở các thẻ phía trên lấy từ lần quét dry-run gần nhất. \
                 Danh sách chi tiết từng nhóm/file sẽ hiện tại đây ở bản tiếp theo."
            } else {
                "Chưa có dữ liệu. Vào mục Quét dataset và bấm Quét thử để worker phân tích dataset."
            };
            body = body.child(
                div()
                    .p(px(18.))
                    .rounded(px(16.))
                    .bg(rgb(CARD_BG))
                    .text_size(px(14.))
                    .text_color(rgb(MUTED))
                    .child(hint),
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
