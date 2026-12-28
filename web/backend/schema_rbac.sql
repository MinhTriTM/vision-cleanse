-- =====================================================================
-- VisionCleanse — SQL Schema Phân quyền (RBAC + ACL + Audit Log)
-- Chạy sau schema_users.sql và schema_datasets.sql.
-- Tương thích SQLite (dùng trực tiếp với Python sqlite3) và dễ chuyển
-- sang PostgreSQL / MySQL.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 1. Bảng vai trò: roles
CREATE TABLE IF NOT EXISTS roles (
    id          TEXT PRIMARY KEY,               -- 'user' | 'moderator' | 'admin'
    name        TEXT NOT NULL,                  -- Tên hiển thị tiếng Việt
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Bảng quyền chi tiết: permissions
CREATE TABLE IF NOT EXISTS permissions (
    code        TEXT PRIMARY KEY,               -- vd: 'dataset:scan', 'user:manage'
    module      TEXT NOT NULL,                  -- 'dataset' | 'quarantine' | 'community' | 'user' | 'system'
    description TEXT NOT NULL DEFAULT ''
);

-- 3. Ánh xạ vai trò -> quyền (Role-Permission many-to-many)
CREATE TABLE IF NOT EXISTS role_permissions (
    role_id         TEXT NOT NULL,
    permission_code TEXT NOT NULL,
    PRIMARY KEY (role_id, permission_code),
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    FOREIGN KEY (permission_code) REFERENCES permissions(code) ON DELETE CASCADE
);

-- 4. Ánh xạ người dùng -> vai trò (hỗ trợ 1 user nhiều vai trò)
CREATE TABLE IF NOT EXISTS user_roles (
    user_id     TEXT NOT NULL,
    role_id     TEXT NOT NULL,
    assigned_by TEXT,                           -- user_id người cấp quyền
    assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, role_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
);

-- 5. Phân quyền cấp tài nguyên trên từng dataset (ACL cho dataset riêng tư / nhóm)
CREATE TABLE IF NOT EXISTS dataset_access (
    dataset_id   TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    access_level TEXT NOT NULL CHECK (access_level IN ('viewer', 'editor', 'owner')),
    granted_by   TEXT,
    granted_at   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (dataset_id, user_id),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
);

-- 6. Nhật ký kiểm toán (Audit log cho thao tác nhạy cảm)
CREATE TABLE IF NOT EXISTS audit_logs (
    id          TEXT PRIMARY KEY,
    actor_id    TEXT,
    action      TEXT NOT NULL,                  -- vd: 'role:assign', 'quarantine:apply', 'quarantine:restore'
    target_type TEXT NOT NULL,                  -- 'user' | 'dataset' | 'quarantine' | 'setting'
    target_id   TEXT,
    detail_json TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Chỉ mục tối ưu kiểm tra quyền & tra cứu log
CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON role_permissions(role_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_user       ON user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_dataset_access_user   ON dataset_access(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor      ON audit_logs(actor_id, created_at DESC);

-- =====================================================================
-- Dữ liệu mẫu: vai trò, quyền và ánh xạ RBAC
-- =====================================================================

INSERT OR IGNORE INTO roles (id, name, description) VALUES
('user',      'Người dùng',     'Upload, quét Dry-run, xem và lưu dataset của mình hoặc công khai.'),
('moderator', 'Kiểm duyệt viên','Duyệt dataset/preset cộng đồng và hỗ trợ rà soát xung đột nhãn.'),
('admin',     'Quản trị viên',  'Toàn quyền quản lý người dùng, phân quyền, dataset và hệ thống.');

INSERT OR IGNORE INTO permissions (code, module, description) VALUES
('dataset:view',               'dataset',    'Xem danh sách và chi tiết dataset'),
('dataset:create',             'dataset',    'Tạo / upload dataset mới'),
('dataset:scan',               'dataset',    'Chạy quét trùng lặp & sức khỏe (Dry-run)'),
('dataset:edit_own',           'dataset',    'Sửa metadata / nhãn dataset do mình sở hữu'),
('dataset:edit_any',           'dataset',    'Sửa bất kỳ dataset nào'),
('dataset:delete_any',         'dataset',    'Xóa (soft-delete) bất kỳ dataset nào'),
('quarantine:apply',           'quarantine', 'Áp dụng chuyển file trùng vào quarantine'),
('quarantine:restore',         'quarantine', 'Khôi phục file từ quarantine (Undo manifest)'),
('community:publish',          'community',  'Đăng dataset hoặc preset lên Cộng đồng'),
('community:moderate',         'community',  'Duyệt / ẩn dataset hoặc preset trên Cộng đồng'),
('user:manage',                'user',       'Quản lý tài khoản và cấp/thu hồi vai trò'),
('system:settings',            'system',     'Thay đổi cấu hình hệ thống & xem audit log');

-- Quyền cho USER
INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES
('user', 'dataset:view'),
('user', 'dataset:create'),
('user', 'dataset:scan'),
('user', 'dataset:edit_own'),
('user', 'quarantine:apply'),
('user', 'quarantine:restore'),
('user', 'community:publish');

-- Quyền cho MODERATOR (kế thừa user + duyệt cộng đồng & sửa dataset)
INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES
('moderator', 'dataset:view'),
('moderator', 'dataset:create'),
('moderator', 'dataset:scan'),
('moderator', 'dataset:edit_own'),
('moderator', 'dataset:edit_any'),
('moderator', 'quarantine:apply'),
('moderator', 'quarantine:restore'),
('moderator', 'community:publish'),
('moderator', 'community:moderate');

-- Quyền cho ADMIN (toàn quyền)
INSERT OR IGNORE INTO role_permissions (role_id, permission_code)
SELECT 'admin', code FROM permissions;

-- Gán vai trò cho 2 user mẫu từ schema_users.sql
INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by) VALUES
('local',       'user',  'u-admin-001'),
('u-admin-001', 'admin', 'u-admin-001');

-- Gán quyền truy cập mẫu trên dataset
INSERT OR IGNORE INTO dataset_access (dataset_id, user_id, access_level, granted_by) VALUES
('sample-vn-traffic',      'local',       'viewer', 'u-admin-001'),
('sample-rice-leaf',       'local',       'viewer', 'u-admin-001'),
('sample-crowdhuman-mini', 'u-admin-001', 'owner',  'u-admin-001');

-- Truy vấn mẫu: kiểm tra user 'local' có quyền 'quarantine:apply' không
-- SELECT COUNT(1) AS has_permission
-- FROM user_roles ur
-- JOIN role_permissions rp ON rp.role_id = ur.role_id
-- WHERE ur.user_id = 'local' AND rp.permission_code = 'quarantine:apply';
